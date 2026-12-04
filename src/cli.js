/**
 * Sentinel Desk — audit log CLI.
 *
 *   node src/cli.js            # summary + every decision, readable
 *   node src/cli.js --trades   # paper trades only
 *   node src/cli.js --run 3    # one run only
 */

import { readLog, summariseLog } from "./auditLog.js";

const args = process.argv.slice(2);
const tradesOnly = args.includes("--trades");
const runFilter = args.includes("--run") ? Number(args[args.indexOf("--run") + 1]) : null;

const entries = readLog();
if (!entries.length) {
  console.log("Audit log is empty. Run the agent first: npm start");
  process.exit(0);
}

const byType = summariseLog(entries);
console.log(`Audit log: ${entries.length} events`, byType);
console.log("─".repeat(72));

for (const e of entries) {
  if (runFilter !== null && e.run !== runFilter) continue;
  const when = e.ts.replace("T", " ").slice(0, 19);
  switch (e.type) {
    case "run_started":
      console.log(`\n[${when}] ▶ run ${e.run} started (threshold ${e.scoreThreshold}, Trading API key ${e.tradingApiKeyConfigured ? "yes" : "no"})`);
      break;
    case "pool_snapshot":
      console.log(`[${when}]   snapshot: ${e.poolsFetched} pools fetched, ${e.poolsOnWatchlist} on watchlist`);
      break;
    case "score_evaluation":
      if (tradesOnly) break;
      console.log(
        `[${when}]   score ${e.pair} (${e.pool.slice(0, 10)}…): ${e.total}/${e.maxTotal} → ${e.decision}`
      );
      for (const r of e.rules) console.log(`             · ${r.rule} ${r.score}/${r.maxScore} — ${r.reason}`);
      break;
    case "paper_trade":
      console.log(
        `[${when}]   PAPER ${e.action} ${e.pair}: ${e.reason}` +
          (e.fill
            ? ` | $${e.fill.notionalUsd ?? e.fill.proceedsUsd?.toFixed(2)} @ $${e.fill.execPriceUsd?.toFixed(6)} (fee $${e.fill.feeUsd?.toFixed(2)}, slip ${e.fill.slippageBps?.toFixed(1)}bps)` +
              (e.fill.pnlUsd !== undefined ? ` P&L $${e.fill.pnlUsd.toFixed(2)}` : "")
            : "")
      );
      break;
    case "position_review":
      if (tradesOnly) break;
      console.log(`[${when}]   hold #${e.positionId} ${e.pair}: ${e.reason}`);
      break;
    case "run_completed":
      console.log(
        `[${when}] ■ run ${e.run} done: equity $${e.portfolio.equityUsd} (P&L $${e.portfolio.totalPnlUsd}), ${e.portfolio.openPositions} open, ${e.portfolio.trades} trades`
      );
      break;
    case "error":
      console.log(`[${when}] ✗ error in run ${e.run}: ${e.message}`);
      break;
  }
}
