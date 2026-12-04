import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ruleLiquidity,
  ruleVolumeSpike,
  rulePriceGap,
  ruleMomentum,
  ruleFeeEfficiency,
  scorePool,
  scoreAll,
  median,
} from "../src/scoring.js";

const pool = (overrides = {}) => ({
  address: "0xaaa",
  pair: "USDC / WETH",
  feeTierPct: 0.05,
  baseTokenPriceUsd: 1.0,
  liquidityUsd: 2_000_000,
  volumeUsd: { m5: 0, h1: 100_000, h6: 0, h24: 1_200_000 },
  priceChangePct: { m5: 0, h1: 0.5, h6: 0, h24: 0 },
  ...overrides,
});

test("liquidity tiers award the documented points", () => {
  assert.equal(ruleLiquidity(pool({ liquidityUsd: 6_000_000 })).score, 25);
  assert.equal(ruleLiquidity(pool({ liquidityUsd: 1_500_000 })).score, 20);
  assert.equal(ruleLiquidity(pool({ liquidityUsd: 300_000 })).score, 12);
  assert.equal(ruleLiquidity(pool({ liquidityUsd: 60_000 })).score, 5);
  assert.equal(ruleLiquidity(pool({ liquidityUsd: 10_000 })).score, 0);
  assert.equal(ruleLiquidity(pool({ liquidityUsd: 0 })).score, 0);
});

test("volume spike compares 1h volume to the hourly baseline", () => {
  // baseline = 1.2M/24 = 50k per hour
  assert.equal(ruleVolumeSpike(pool({ volumeUsd: { h1: 160_000, h24: 1_200_000 } })).score, 25); // 3.2×
  assert.equal(ruleVolumeSpike(pool({ volumeUsd: { h1: 110_000, h24: 1_200_000 } })).score, 18); // 2.2×
  assert.equal(ruleVolumeSpike(pool({ volumeUsd: { h1: 70_000, h24: 1_200_000 } })).score, 10); // 1.4×
  assert.equal(ruleVolumeSpike(pool({ volumeUsd: { h1: 40_000, h24: 1_200_000 } })).score, 5); // 0.8×
  assert.equal(ruleVolumeSpike(pool({ volumeUsd: { h1: 10_000, h24: 1_200_000 } })).score, 0); // 0.2×
  assert.equal(ruleVolumeSpike(pool({ volumeUsd: { h1: 0, h24: 0 } })).score, 0); // no baseline
});

test("price gap rewards small deviations, distrusts huge ones", () => {
  const peers = [
    pool({ address: "0xb1", baseTokenPriceUsd: 1.0 }),
    pool({ address: "0xb2", baseTokenPriceUsd: 1.0 }),
  ];
  assert.equal(rulePriceGap(pool({ baseTokenPriceUsd: 1.005 }), peers).score, 20); // +0.5%
  assert.equal(rulePriceGap(pool({ baseTokenPriceUsd: 1.02 }), peers).score, 12); // +2%
  assert.equal(rulePriceGap(pool({ baseTokenPriceUsd: 1.0005 }), peers).score, 8); // +0.05%
  assert.equal(rulePriceGap(pool({ baseTokenPriceUsd: 1.05 }), peers).score, 4); // +5% suspicious
  assert.equal(rulePriceGap(pool({ baseTokenPriceUsd: 1.0 }), []).score, 0); // no peers
});

test("momentum band refuses vertical moves and dumps", () => {
  const at = (h1) => ruleMomentum(pool({ priceChangePct: { h1 } })).score;
  assert.equal(at(1.0), 15);
  assert.equal(at(0), 15);
  assert.equal(at(-0.2), 9);
  assert.equal(at(3), 6);
  assert.equal(at(8), 0);
  assert.equal(at(-2), 3);
  assert.equal(at(-6), 0);
});

test("fee efficiency annualises the fee yield", () => {
  // 1.2M vol × 0.05% fee = $600/day on $2M → 10.95% APR → 7 pts
  assert.equal(ruleFeeEfficiency(pool()).score, 7);
  // thin liquidity, same volume → very high APR → 15 pts
  assert.equal(ruleFeeEfficiency(pool({ liquidityUsd: 100_000 })).score, 15);
  assert.equal(ruleFeeEfficiency(pool({ liquidityUsd: 0 })).score, 0);
  assert.equal(ruleFeeEfficiency(pool({ feeTierPct: null })).score, 0);
});

test("scorePool sums rules and every rule explains itself", () => {
  const peers = [pool({ address: "0xb1" }), pool({ address: "0xb2" })];
  const s = scorePool(pool({ baseTokenPriceUsd: 1.004 }), peers);
  assert.equal(s.maxTotal, 100);
  assert.equal(s.rules.length, 5);
  assert.equal(s.total, s.rules.reduce((a, r) => a + r.score, 0));
  for (const r of s.rules) {
    assert.ok(r.reason.length > 10, `${r.rule} must explain itself`);
    assert.ok(r.score >= 0 && r.score <= r.maxScore);
  }
});

test("scoreAll ranks pools best-first", () => {
  const strong = pool({ address: "0xstrong", liquidityUsd: 8_000_000 });
  const weak = pool({ address: "0xweak", liquidityUsd: 5_000, volumeUsd: { h1: 1, h24: 24 } });
  const ranked = scoreAll([weak, strong]);
  assert.equal(ranked[0].pool, "0xstrong");
  assert.ok(ranked[0].total > ranked[1].total);
});

test("median handles odd/even/empty inputs", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
  assert.equal(median([NaN, undefined]), null);
});
