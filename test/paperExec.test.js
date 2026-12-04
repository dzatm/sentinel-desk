import { test } from "node:test";
import assert from "node:assert/strict";
import {
  newPortfolio,
  simulateBuy,
  simulateSell,
  slippageBps,
  markPosition,
  shouldExit,
  summarise,
} from "../src/paperExec.js";

const pool = (overrides = {}) => ({
  address: "0xpool1",
  pair: "USDC / WETH",
  feeTierPct: 0.05,
  baseTokenPriceUsd: 1.0,
  liquidityUsd: 2_000_000,
  ...overrides,
});

test("buy deducts cash, applies fee + slippage, opens a position", () => {
  const pf = newPortfolio();
  const { position, fill } = simulateBuy(pf, pool(), 250, 1);

  assert.equal(pf.cashUsd, 10_000 - 250);
  assert.equal(pf.positions.length, 1);
  assert.equal(fill.side, "BUY");
  assert.ok(Math.abs(fill.feeUsd - 250 * 0.0005) < 1e-9, "0.05% fee on $250");
  assert.ok(fill.execPriceUsd > fill.spotPriceUsd, "slippage makes buys pricier");
  // qty = (250 - fee) / execPrice
  assert.ok(Math.abs(position.qtyBase - (250 - fill.feeUsd) / fill.execPriceUsd) < 1e-9);
});

test("sell returns proceeds net of fee/slippage and realises P&L", () => {
  const pf = newPortfolio();
  const { position } = simulateBuy(pf, pool(), 250, 1);
  const { pnlUsd, fill } = simulateSell(pf, position, pool({ baseTokenPriceUsd: 1.10 }), 2);

  assert.equal(pf.positions.length, 0);
  assert.ok(pnlUsd > 0, "price up 10% → profit despite fees");
  assert.ok(Math.abs(pf.cashUsd - (10_000 - 250 + fill.proceedsUsd)) < 1e-6);
  assert.ok(Math.abs(pf.realisedPnlUsd - pnlUsd) < 1e-9);
});

test("round trip at flat price loses only fees + slippage", () => {
  const pf = newPortfolio();
  const { position } = simulateBuy(pf, pool(), 250, 1);
  const { pnlUsd } = simulateSell(pf, position, pool(), 2);
  assert.ok(pnlUsd < 0, "flat price → small loss");
  assert.ok(pnlUsd > -2, `loss should be tiny (fees+slippage only), got ${pnlUsd}`);
});

test("slippage grows with trade share of liquidity and is capped", () => {
  const small = slippageBps(250, 2_000_000);
  const big = slippageBps(250_000, 2_000_000);
  assert.ok(big > small);
  assert.ok(slippageBps(10_000_000, 1_000) <= 150, "cap at 150bps");
  assert.ok(small >= 5, "at least the base 5bps");
});

test("exit discipline: take-profit, stop-loss, max-hold, hold", () => {
  const pf = newPortfolio();
  const { position } = simulateBuy(pf, pool(), 250, 1);

  assert.equal(shouldExit(position, pool({ baseTokenPriceUsd: 1.06 }), 2).exit, true, "+6% → TP");
  assert.equal(shouldExit(position, pool({ baseTokenPriceUsd: 0.96 }), 2).exit, true, "-4% → SL");
  assert.equal(shouldExit(position, pool(), 20).exit, true, "held 19 runs → max hold");
  assert.equal(shouldExit(position, pool({ baseTokenPriceUsd: 1.01 }), 3).exit, false, "+1% → hold");
});

test("mark-to-market and portfolio summary are consistent", () => {
  const pf = newPortfolio();
  const { position } = simulateBuy(pf, pool(), 250, 1);
  const mark = markPosition(position, pool({ baseTokenPriceUsd: 1.02 }));
  // +2% spot move minus entry fee (0.05%) and slippage (~0.06%) ≈ +1.89%
  assert.ok(mark.pnlPct > 1.8 && mark.pnlPct < 2.0, `got ${mark.pnlPct}`);

  const s = summarise(pf, new Map([["0xpool1", pool({ baseTokenPriceUsd: 1.02 })]]));
  assert.equal(s.openPositions, 1);
  assert.equal(s.cashUsd, 9_750);
  assert.ok(Math.abs(s.equityUsd - (s.cashUsd + s.openValueUsd)) < 0.01);
  assert.ok(s.totalPnlUsd > 0);
});
