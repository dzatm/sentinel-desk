/**
 * Sentinel Desk — configuration.
 *
 * Everything the agent watches and every threshold it uses lives here, in
 * plain data, so a reviewer can read the strategy without reading the code.
 * Environment variables override the defaults (see .env.example).
 */

import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const CONFIG = {
  // Where audit logs + paper portfolio state are written.
  dataDir: process.env.SENTINEL_DATA_DIR
    ? path.resolve(process.env.SENTINEL_DATA_DIR)
    : path.join(ROOT, "data"),

  // Chain + venue the watcher reads. Public, keyless endpoints.
  chain: "eth",
  dex: "uniswap_v3",
  geckoTerminalBase: "https://api.geckoterminal.com/api/v2",

  // Uniswap Trading API (official). Key-gated: free key from
  // https://developer.uniswap.org. Used only to fetch real quotes for the
  // audit trail; never used to send transactions.
  tradingApiBase: "https://trade-api.gateway.uniswap.org/v1",
  uniswapApiKey: process.env.UNISWAP_API_KEY || null,

  // Pool watchlist: pair names (as GeckoTerminal renders them, e.g.
  // "USDC / WETH 0.05%") the agent is allowed to consider. An empty list
  // means "consider every pool on the first page of the DEX listing".
  watchlistPairs: ["USDC / WETH", "WETH / USDT", "WBTC / WETH", "WETH / DAI", "USDC / USDT"],

  // Paper portfolio: virtual cash, per-trade notional, risk limits.
  paper: {
    startingCashUsd: 10_000,
    notionalUsd: Number(process.env.SENTINEL_NOTIONAL_USD || 250),
    maxOpenPositions: 4,
    takeProfitPct: 5,
    stopLossPct: -3,
    maxHoldRuns: 12,
  },

  // A pool must score at least this (out of 100) before the agent trades it.
  scoreThreshold: Number(process.env.SENTINEL_SCORE_THRESHOLD || 60),

  // Slippage model for paper fills: base bps + impact scaled by trade size
  // relative to pool liquidity. Deliberately pessimistic.
  slippage: { baseBps: 5, impactBpsPerPctOfLiquidity: 40, capBps: 150 },

  // How many pools to pull per snapshot page.
  poolsPerPage: 20,
};

export function auditLogPath() {
  return path.join(CONFIG.dataDir, "audit.jsonl");
}

export function portfolioPath() {
  return path.join(CONFIG.dataDir, "portfolio.json");
}
