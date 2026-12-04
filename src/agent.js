/**
 * Sentinel Desk — agent loop.
 *
 * One run = one full decision cycle:
 *   1. snapshot the watchlist pools (public data, keyless)
 *   2. score every pool with the transparent rule set
 *   3. review open paper positions (take-profit / stop-loss / max-hold)
 *   4. open new paper positions for pools that clear the score threshold
 *      (optionally enriching the audit trail with a real Uniswap Trading
 *      API quote when UNISWAP_API_KEY is configured)
 *   5. log EVERYTHING to the JSONL audit trail
 *
 * Usage:
 *   node src/agent.js                 # one run
 *   node src/agent.js --runs 5 --interval 30   # 5 runs, 30s apart
 */

import { CONFIG } from "./config.js";
import { fetchPools, applyWatchlist, fetchTradingApiQuote } from "./uniswapClient.js";
import { scoreAll } from "./scoring.js";
import {
  newPortfolio,
  simulateBuy,
  simulateSell,
  shouldExit,
  markPosition,
  summarise,
} from "./paperExec.js";
import { logEvent, savePortfolio, loadPortfolio } from "./auditLog.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const args = { runs: 1, intervalSec: 0 };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--runs") args.runs = Math.max(1, Number(argv[++i]) || 1);
    if (argv[i] === "--interval") args.intervalSec = Math.max(0, Number(argv[++i]) || 0);
  }
  return args;
}

async function runOnce(runId, portfolio) {
  logEvent("run_started", runId, {
    chain: CONFIG.chain,
    dex: CONFIG.dex,
    watchlist: CONFIG.watchlistPairs,
    scoreThreshold: CONFIG.scoreThreshold,
    tradingApiKeyConfigured: Boolean(CONFIG.uniswapApiKey),
  });

  // 1) Snapshot
  const allPools = await fetchPools();
  const pools = applyWatchlist(allPools);
  const poolsByAddress = new Map(allPools.map((p) => [p.address, p]));
  logEvent("pool_snapshot", runId, {
    source: "geckoterminal-public",
    poolsFetched: allPools.length,
    poolsOnWatchlist: pools.length,
    pools: pools.map((p) => ({
      address: p.address,
      pair: p.pair,
      feeTierPct: p.feeTierPct,
      baseTokenPriceUsd: p.baseTokenPriceUsd,
      liquidityUsd: p.liquidityUsd,
      volumeH1Usd: p.volumeUsd.h1,
      volumeH24Usd: p.volumeUsd.h24,
      priceChangeH1Pct: p.priceChangePct.h1,
    })),
  });

  // 2) Score (peers from the full snapshot feed the price-gap rule)
  const scored = scoreAll(pools.length ? pools : allPools);
  for (const s of scored) {
    logEvent("score_evaluation", runId, {
      pool: s.pool,
      pair: s.pair,
      total: s.total,
      maxTotal: s.maxTotal,
      threshold: CONFIG.scoreThreshold,
      decision: s.total >= CONFIG.scoreThreshold ? "ELIGIBLE" : "skip",
      rules: s.rules,
    });
  }

  // 3) Review open positions
  for (const position of [...portfolio.positions]) {
    const pool = poolsByAddress.get(position.pool);
    if (!pool) {
      logEvent("position_review", runId, {
        positionId: position.id,
        pool: position.pool,
        action: "hold",
        reason: "pool not in current snapshot; cannot mark",
      });
      continue;
    }
    const verdict = shouldExit(position, pool, runId);
    const mark = markPosition(position, pool);
    if (verdict.exit) {
      const { fill } = simulateSell(portfolio, position, pool, runId);
      logEvent("paper_trade", runId, {
        action: "SELL",
        reason: verdict.reason,
        pool: pool.address,
        pair: pool.pair,
        fill,
      });
    } else {
      logEvent("position_review", runId, {
        positionId: position.id,
        pool: position.pool,
        pair: position.pair,
        action: "hold",
        reason: verdict.reason,
        mark: { valueUsd: mark.valueUsd, pnlPct: mark.pnlPct },
      });
    }
  }

  // 4) Open new positions for eligible pools
  const heldPools = new Set(portfolio.positions.map((p) => p.pool));
  for (const s of scored) {
    if (s.total < CONFIG.scoreThreshold) continue;
    if (portfolio.positions.length >= CONFIG.paper.maxOpenPositions) break;
    if (heldPools.has(s.pool)) continue;
    if (portfolio.cashUsd < CONFIG.paper.notionalUsd) break;

    const pool = poolsByAddress.get(s.pool);
    if (!pool) continue;

    // Optional enrichment: a real Uniswap Trading API quote, logged as
    // evidence. Absence of a key is recorded, never fatal.
    const quoteResult = await fetchTradingApiQuote({
      tokenIn: "0xA0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", // USDC
      tokenOut: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", // WETH
      amount: String(Math.round(CONFIG.paper.notionalUsd * 1e6)),
    });

    const { position, fill } = simulateBuy(portfolio, pool, CONFIG.paper.notionalUsd, runId);
    logEvent("paper_trade", runId, {
      action: "BUY",
      reason: `score ${s.total}/${s.maxTotal} ≥ threshold ${CONFIG.scoreThreshold}`,
      pool: pool.address,
      pair: pool.pair,
      score: s.total,
      rules: s.rules,
      tradingApiQuote: quoteResult.ok
        ? { source: "uniswap-trading-api", quote: quoteResult.quote }
        : { source: "unavailable", reason: quoteResult.reason },
      fill,
      positionId: position.id,
    });
    heldPools.add(s.pool);
  }

  // 5) Wrap up
  savePortfolio(portfolio);
  const summary = summarise(portfolio, poolsByAddress);
  logEvent("run_completed", runId, { portfolio: summary });
  return summary;
}

async function main() {
  const { runs, intervalSec } = parseArgs(process.argv);
  const portfolio = loadPortfolio() ?? newPortfolio();
  const startRun = (portfolio.lastRunId ?? 0) + 1;

  console.log(
    `Sentinel Desk — paper mode. ${runs} run(s), threshold ${CONFIG.scoreThreshold}, ` +
      `Trading API key ${CONFIG.uniswapApiKey ? "configured" : "not set (public-data fallback)"}.`
  );

  for (let i = 0; i < runs; i++) {
    const runId = startRun + i;
    try {
      const summary = await runOnce(runId, portfolio);
      portfolio.lastRunId = runId;
      savePortfolio(portfolio);
      console.log(
        `run ${runId}: equity $${summary.equityUsd} (P&L $${summary.totalPnlUsd}), ` +
          `${summary.openPositions} open, ${summary.trades} paper trades total`
      );
    } catch (err) {
      logEvent("error", runId, { message: err.message });
      console.error(`run ${runId} failed: ${err.message}`);
    }
    if (i < runs - 1 && intervalSec > 0) await sleep(intervalSec * 1000);
  }
  console.log(`Audit log: ${CONFIG.dataDir}/audit.jsonl`);
}

main();
