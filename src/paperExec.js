/**
 * Sentinel Desk — paper execution engine.
 *
 * Simulates swaps against pool snapshots. There is deliberately NO wallet,
 * NO private key handling and NO transaction submission anywhere in this
 * codebase: fills are arithmetic over public pool data, with the pool's fee
 * tier and a pessimistic slippage model applied so paper results stay honest.
 *
 * Testnet note: the intended live path (documented, intentionally not wired
 * up) would swap this module's `simulateFill` for a Uniswap Trading API
 * /swap call signed by a dedicated testnet wallet. Keeping execution
 * simulated is a safety choice for this hackathon build, not a limitation
 * of the API.
 */

import { CONFIG } from "./config.js";

export function newPortfolio() {
  return {
    cashUsd: CONFIG.paper.startingCashUsd,
    positions: [], // { id, pool, pair, entryPriceUsd, qtyBase, notionalUsd, openedRun, feesPaidUsd }
    realisedPnlUsd: 0,
    trades: 0,
    nextId: 1,
  };
}

/**
 * Slippage for a fill, in basis points: a flat base plus market impact
 * proportional to trade size as a share of pool liquidity, capped.
 */
export function slippageBps(notionalUsd, liquidityUsd) {
  const { baseBps, impactBpsPerPctOfLiquidity, capBps } = CONFIG.slippage;
  const sharePct = liquidityUsd > 0 ? (notionalUsd / liquidityUsd) * 100 : 100;
  return Math.min(capBps, baseBps + sharePct * impactBpsPerPctOfLiquidity);
}

/**
 * Simulate buying the pool's base token with `notionalUsd` of paper cash.
 * Applies the pool fee tier (taken off the input) and slippage (worse price).
 * Returns the position plus a fill report for the audit log.
 */
export function simulateBuy(portfolio, pool, notionalUsd, runId) {
  const feePct = pool.feeTierPct ?? 0.3;
  const feeUsd = notionalUsd * (feePct / 100);
  const slipBps = slippageBps(notionalUsd, pool.liquidityUsd);
  const execPrice = pool.baseTokenPriceUsd * (1 + slipBps / 10_000);
  const qtyBase = (notionalUsd - feeUsd) / execPrice;

  const position = {
    id: portfolio.nextId++,
    pool: pool.address,
    pair: pool.pair,
    entryPriceUsd: execPrice,
    spotPriceUsd: pool.baseTokenPriceUsd,
    qtyBase,
    notionalUsd,
    feesPaidUsd: feeUsd,
    openedRun: runId,
  };
  portfolio.cashUsd -= notionalUsd;
  portfolio.positions.push(position);
  portfolio.trades += 1;

  return {
    position,
    fill: {
      side: "BUY",
      notionalUsd,
      feeTierPct: feePct,
      feeUsd,
      slippageBps: slipBps,
      spotPriceUsd: pool.baseTokenPriceUsd,
      execPriceUsd: execPrice,
      qtyBase,
    },
  };
}

/**
 * Simulate selling a whole position back at the pool's current price,
 * again net of fee + slippage. Returns realised P&L and the fill report.
 */
export function simulateSell(portfolio, position, pool, runId) {
  const feePct = pool.feeTierPct ?? 0.3;
  const grossUsd = position.qtyBase * pool.baseTokenPriceUsd;
  const slipBps = slippageBps(grossUsd, pool.liquidityUsd);
  const execPrice = pool.baseTokenPriceUsd * (1 - slipBps / 10_000);
  const proceedsGross = position.qtyBase * execPrice;
  const feeUsd = proceedsGross * (feePct / 100);
  const proceedsUsd = proceedsGross - feeUsd;
  const pnlUsd = proceedsUsd - position.notionalUsd;

  portfolio.cashUsd += proceedsUsd;
  portfolio.realisedPnlUsd += pnlUsd;
  portfolio.positions = portfolio.positions.filter((p) => p.id !== position.id);
  portfolio.trades += 1;

  return {
    pnlUsd,
    fill: {
      side: "SELL",
      positionId: position.id,
      qtyBase: position.qtyBase,
      feeTierPct: feePct,
      feeUsd,
      slippageBps: slipBps,
      spotPriceUsd: pool.baseTokenPriceUsd,
      execPriceUsd: execPrice,
      proceedsUsd,
      pnlUsd,
      closedRun: runId,
    },
  };
}

/** Mark-to-market value of one position at the pool's current price. */
export function markPosition(position, pool) {
  const valueUsd = position.qtyBase * pool.baseTokenPriceUsd;
  const pnlUsd = valueUsd - position.notionalUsd;
  return { valueUsd, pnlUsd, pnlPct: (pnlUsd / position.notionalUsd) * 100 };
}

/**
 * Exit discipline: take profit, stop loss, or max holding period.
 * Returns { exit: bool, reason } — the reason goes into the audit log.
 */
export function shouldExit(position, pool, runId) {
  const { pnlPct } = markPosition(position, pool);
  const heldRuns = runId - position.openedRun;
  if (pnlPct >= CONFIG.paper.takeProfitPct)
    return { exit: true, reason: `take-profit: ${pnlPct.toFixed(2)}% ≥ +${CONFIG.paper.takeProfitPct}%` };
  if (pnlPct <= CONFIG.paper.stopLossPct)
    return { exit: true, reason: `stop-loss: ${pnlPct.toFixed(2)}% ≤ ${CONFIG.paper.stopLossPct}%` };
  if (heldRuns >= CONFIG.paper.maxHoldRuns)
    return { exit: true, reason: `max hold: ${heldRuns} runs ≥ ${CONFIG.paper.maxHoldRuns}` };
  return { exit: false, reason: `holding: ${pnlPct.toFixed(2)}%, ${heldRuns} run(s) held` };
}

/** Portfolio summary for logs and the CLI. */
export function summarise(portfolio, poolsByAddress) {
  let openValueUsd = 0;
  for (const pos of portfolio.positions) {
    const pool = poolsByAddress.get(pos.pool);
    if (pool) openValueUsd += markPosition(pos, pool).valueUsd;
  }
  const equityUsd = portfolio.cashUsd + openValueUsd;
  return {
    cashUsd: round2(portfolio.cashUsd),
    openPositions: portfolio.positions.length,
    openValueUsd: round2(openValueUsd),
    equityUsd: round2(equityUsd),
    realisedPnlUsd: round2(portfolio.realisedPnlUsd),
    totalPnlUsd: round2(equityUsd - CONFIG.paper.startingCashUsd),
    trades: portfolio.trades,
  };
}

const round2 = (v) => Math.round(v * 100) / 100;
