/**
 * Sentinel Desk — Uniswap data client.
 *
 * Two data paths:
 *
 * 1. Public pool data (default, keyless): GeckoTerminal's public API mirrors
 *    Uniswap v3 pool state — price, liquidity reserve (USD), volume windows
 *    and price-change windows — with no API key. This is what makes the demo
 *    runnable by anyone, anywhere, with zero setup.
 *
 * 2. Official Uniswap Trading API (opportunistic): when UNISWAP_API_KEY is
 *    set, paper swaps first request a real quote from
 *    trade-api.gateway.uniswap.org and attach it to the audit log. The quote
 *    is evidence, not execution: this client contains no signing code and
 *    never submits a transaction. If the key is absent or the call fails,
 *    the agent falls back to path 1 plus local fee-tier math, and the audit
 *    log records which path produced each decision.
 */

import { CONFIG } from "./config.js";

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Parse "USDC / WETH 0.05%" into { pair: "USDC / WETH", feeTierPct: 0.05 }. */
export function parsePoolName(name) {
  const m = String(name || "").match(/^(.*?)\s+([\d.]+)%\s*$/);
  if (!m) return { pair: String(name || "").trim(), feeTierPct: null };
  return { pair: m[1].trim(), feeTierPct: Number(m[2]) };
}

/** Normalise one GeckoTerminal pool object into the agent's snapshot shape. */
export function normalizePool(raw) {
  const a = raw?.attributes ?? {};
  const { pair, feeTierPct } = parsePoolName(a.name);
  return {
    address: a.address,
    name: a.name,
    pair,
    feeTierPct,
    baseTokenPriceUsd: num(a.base_token_price_usd),
    quoteTokenPriceUsd: num(a.quote_token_price_usd),
    baseInQuote: num(a.base_token_price_quote_token),
    liquidityUsd: num(a.reserve_in_usd),
    volumeUsd: {
      m5: num(a.volume_usd?.m5),
      h1: num(a.volume_usd?.h1),
      h6: num(a.volume_usd?.h6),
      h24: num(a.volume_usd?.h24),
    },
    priceChangePct: {
      m5: num(a.price_change_percentage?.m5),
      h1: num(a.price_change_percentage?.h1),
      h6: num(a.price_change_percentage?.h6),
      h24: num(a.price_change_percentage?.h24),
    },
    txns24h: num(a.transactions?.h24?.buys) + num(a.transactions?.h24?.sells),
    baseTokenId: raw?.relationships?.base_token?.data?.id ?? null,
    quoteTokenId: raw?.relationships?.quote_token?.data?.id ?? null,
  };
}

/**
 * Fetch a page of Uniswap v3 pools on Ethereum from the public endpoint.
 * Returns normalised snapshots, newest data first (API order).
 */
export async function fetchPools({ page = 1, fetchImpl = fetch } = {}) {
  const url =
    `${CONFIG.geckoTerminalBase}/networks/${CONFIG.chain}/dexes/${CONFIG.dex}/pools` +
    `?page=${page}&include=base_token,quote_token`;
  const res = await fetchImpl(url, { headers: { accept: "application/json" } });
  if (!res.ok) {
    throw new Error(`pool data request failed: HTTP ${res.status} ${res.statusText}`);
  }
  const body = await res.json();
  const pools = (body.data ?? []).map(normalizePool).filter((p) => p.address);
  return pools.slice(0, CONFIG.poolsPerPage);
}

/** Keep only watchlist pairs (empty watchlist = keep everything). */
export function applyWatchlist(pools, watchlist = CONFIG.watchlistPairs) {
  if (!watchlist?.length) return pools;
  return pools.filter((p) => watchlist.some((w) => p.pair === w));
}

/**
 * Ask the official Uniswap Trading API for a quote (read-only).
 *
 * Returns { ok: true, quote } on success, or { ok: false, reason } when no
 * key is configured or the request fails. Never throws: quoting is an
 * enrichment step, and the audit log records the outcome either way.
 */
export async function fetchTradingApiQuote(
  { tokenIn, tokenOut, amount, tokenInChainId = 1, tokenOutChainId = 1 },
  { fetchImpl = fetch, apiKey = CONFIG.uniswapApiKey } = {}
) {
  if (!apiKey) return { ok: false, reason: "UNISWAP_API_KEY not configured" };
  try {
    const res = await fetchImpl(`${CONFIG.tradingApiBase}/quote`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
      },
      body: JSON.stringify({
        tokenIn,
        tokenOut,
        amount: String(amount),
        type: "EXACT_INPUT",
        tokenInChainId,
        tokenOutChainId,
        // Quotes need a swapper address; the zero address is used because
        // Sentinel Desk never signs or submits anything.
        swapper: "0x0000000000000000000000000000000000000000",
      }),
    });
    if (!res.ok) return { ok: false, reason: `Trading API HTTP ${res.status}` };
    return { ok: true, quote: await res.json() };
  } catch (err) {
    return { ok: false, reason: `Trading API request error: ${err.message}` };
  }
}
