import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parsePoolName,
  normalizePool,
  applyWatchlist,
  fetchTradingApiQuote,
} from "../src/uniswapClient.js";

test("parsePoolName splits pair and fee tier", () => {
  assert.deepEqual(parsePoolName("USDC / WETH 0.05%"), { pair: "USDC / WETH", feeTierPct: 0.05 });
  assert.deepEqual(parsePoolName("WETH / USDT 0.3%"), { pair: "WETH / USDT", feeTierPct: 0.3 });
  assert.deepEqual(parsePoolName("NoFee"), { pair: "NoFee", feeTierPct: null });
});

test("normalizePool maps API strings to numbers with safe defaults", () => {
  const p = normalizePool({
    attributes: {
      address: "0xabc",
      name: "USDC / WETH 0.01%",
      base_token_price_usd: "0.9998",
      quote_token_price_usd: "1575.6",
      base_token_price_quote_token: "0.000635",
      reserve_in_usd: "4443720.2987",
      volume_usd: { h1: "989218.08", h24: "41465446.59" },
      price_change_percentage: { h1: "-0.074", h24: "0.559" },
      transactions: { h24: { buys: 8359, sells: 10525 } },
    },
    relationships: {
      base_token: { data: { id: "eth_0xa0b8" } },
      quote_token: { data: { id: "eth_0xc02a" } },
    },
  });
  assert.equal(p.pair, "USDC / WETH");
  assert.equal(p.feeTierPct, 0.01);
  assert.ok(Math.abs(p.baseTokenPriceUsd - 0.9998) < 1e-9);
  assert.equal(p.liquidityUsd, 4443720.2987);
  assert.equal(p.txns24h, 18884);
  assert.equal(p.baseTokenId, "eth_0xa0b8");

  const empty = normalizePool({});
  assert.equal(empty.liquidityUsd, 0);
  assert.equal(empty.volumeUsd.h24, 0);
});

test("applyWatchlist filters by exact pair name", () => {
  const pools = [{ pair: "USDC / WETH" }, { pair: "PEPE / WETH" }, { pair: "WBTC / WETH" }];
  assert.equal(applyWatchlist(pools, ["USDC / WETH", "WBTC / WETH"]).length, 2);
  assert.equal(applyWatchlist(pools, []).length, 3, "empty watchlist keeps everything");
});

test("Trading API quote degrades gracefully without a key", async () => {
  const r = await fetchTradingApiQuote(
    { tokenIn: "0x1", tokenOut: "0x2", amount: "1000" },
    { apiKey: null }
  );
  assert.equal(r.ok, false);
  assert.match(r.reason, /not configured/);
});

test("Trading API quote sends the key header and parses the response", async () => {
  let seenHeaders;
  const fakeFetch = async (url, opts) => {
    seenHeaders = opts.headers;
    assert.match(url, /trade-api\.gateway\.uniswap\.org\/v1\/quote$/);
    return { ok: true, json: async () => ({ quote: { output: { amount: "999" } } }) };
  };
  const r = await fetchTradingApiQuote(
    { tokenIn: "0x1", tokenOut: "0x2", amount: "1000" },
    { apiKey: "test-key", fetchImpl: fakeFetch }
  );
  assert.equal(r.ok, true);
  assert.equal(seenHeaders["x-api-key"], "test-key");
  assert.equal(r.quote.quote.output.amount, "999");
});

test("Trading API quote reports HTTP failures instead of throwing", async () => {
  const fakeFetch = async () => ({ ok: false, status: 401 });
  const r = await fetchTradingApiQuote(
    { tokenIn: "0x1", tokenOut: "0x2", amount: "1000" },
    { apiKey: "bad", fetchImpl: fakeFetch }
  );
  assert.equal(r.ok, false);
  assert.match(r.reason, /401/);
});
