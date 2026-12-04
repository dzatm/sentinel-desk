/**
 * Sentinel Desk — scoring engine.
 *
 * Five transparent rules, each worth a fixed slice of 100 points. Every rule
 * returns { rule, score, maxScore, reason } so any decision the agent makes
 * can be re-derived by a human reading the audit log. No black boxes, no
 * ML weights: the numbers below ARE the strategy.
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const fmtUsd = (v) =>
  v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}k` : `$${v.toFixed(0)}`;

/** Rule 1 — Liquidity depth (25 pts). Deep pools fill cleanly and resist manipulation. */
export function ruleLiquidity(pool) {
  const liq = pool.liquidityUsd ?? 0;
  let score = 0;
  if (liq >= 5_000_000) score = 25;
  else if (liq >= 1_000_000) score = 20;
  else if (liq >= 250_000) score = 12;
  else if (liq >= 50_000) score = 5;
  return {
    rule: "liquidity_depth",
    score,
    maxScore: 25,
    reason: `pool reserve ${fmtUsd(liq)} (tiers: ≥$5M=25, ≥$1M=20, ≥$250k=12, ≥$50k=5)`,
  };
}

/** Rule 2 — Volume spike (25 pts). Last hour vs the pool's own hourly baseline. */
export function ruleVolumeSpike(pool) {
  const h1 = pool.volumeUsd?.h1 ?? 0;
  const baseline = (pool.volumeUsd?.h24 ?? 0) / 24;
  if (baseline <= 0) {
    return { rule: "volume_spike", score: 0, maxScore: 25, reason: "no 24h volume baseline" };
  }
  const ratio = h1 / baseline;
  let score = 0;
  if (ratio >= 3) score = 25;
  else if (ratio >= 2) score = 18;
  else if (ratio >= 1.25) score = 10;
  else if (ratio >= 0.75) score = 5;
  return {
    rule: "volume_spike",
    score,
    maxScore: 25,
    reason: `1h volume ${fmtUsd(h1)} is ${ratio.toFixed(2)}× the hourly baseline ${fmtUsd(baseline)}`,
  };
}

/** Median of a numeric array (null when empty). */
export function median(values) {
  const xs = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!xs.length) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
}

/**
 * Rule 3 — Price gap vs same-pair median (20 pts).
 * A small gap (0.1–1%) is a tradeable inefficiency; a huge gap (>3%) usually
 * means a stale or broken pool, so it scores less, not more.
 */
export function rulePriceGap(pool, peerPools) {
  const peers = (peerPools ?? []).filter(
    (p) => p.pair === pool.pair && p.address !== pool.address && p.baseTokenPriceUsd > 0
  );
  const ref = median(peers.map((p) => p.baseTokenPriceUsd));
  if (ref === null || !(pool.baseTokenPriceUsd > 0)) {
    return {
      rule: "price_gap",
      score: 0,
      maxScore: 20,
      reason: `no same-pair reference price (${peers.length} peer pool(s))`,
    };
  }
  const gapPct = ((pool.baseTokenPriceUsd - ref) / ref) * 100;
  const abs = Math.abs(gapPct);
  let score = 0;
  if (abs >= 0.1 && abs <= 1) score = 20;
  else if (abs > 1 && abs <= 3) score = 12;
  else if (abs > 0.03 && abs < 0.1) score = 8;
  else if (abs > 3) score = 4;
  return {
    rule: "price_gap",
    score,
    maxScore: 20,
    reason: `base price $${pool.baseTokenPriceUsd.toFixed(6)} vs same-pair median $${ref.toFixed(6)} = ${gapPct >= 0 ? "+" : ""}${gapPct.toFixed(3)}% (${peers.length} peer(s))`,
  };
}

/** Rule 4 — Momentum band (15 pts). Rewards calm drift, refuses vertical moves and dumps. */
export function ruleMomentum(pool) {
  const h1 = pool.priceChangePct?.h1;
  if (!Number.isFinite(h1)) {
    return { rule: "momentum_band", score: 0, maxScore: 15, reason: "no 1h price change data" };
  }
  let score = 0;
  let band;
  if (h1 >= 0 && h1 <= 2) { score = 15; band = "calm positive drift"; }
  else if (h1 > -0.5 && h1 < 0) { score = 9; band = "near-flat"; }
  else if (h1 > 2 && h1 <= 5) { score = 6; band = "extended, chase risk"; }
  else if (h1 > 5) { score = 0; band = "vertical move, do not chase"; }
  else if (h1 >= -3) { score = 3; band = "soft downtrend"; }
  else { score = 0; band = "dumping, do not catch"; }
  return {
    rule: "momentum_band",
    score,
    maxScore: 15,
    reason: `1h price change ${h1 >= 0 ? "+" : ""}${h1.toFixed(2)}% → ${band}`,
  };
}

/** Rule 5 — Fee efficiency (15 pts). Annualised fee yield the pool actually generates. */
export function ruleFeeEfficiency(pool) {
  const liq = pool.liquidityUsd ?? 0;
  const vol24 = pool.volumeUsd?.h24 ?? 0;
  const feePct = pool.feeTierPct;
  if (liq <= 0 || !Number.isFinite(feePct)) {
    return { rule: "fee_efficiency", score: 0, maxScore: 15, reason: "missing liquidity or fee tier" };
  }
  const aprPct = ((vol24 * (feePct / 100)) / liq) * 365 * 100;
  let score = 0;
  if (aprPct >= 50) score = 15;
  else if (aprPct >= 25) score = 11;
  else if (aprPct >= 10) score = 7;
  else if (aprPct >= 3) score = 3;
  return {
    rule: "fee_efficiency",
    score,
    maxScore: 15,
    reason: `fee APR proxy ${aprPct.toFixed(1)}% (24h vol ${fmtUsd(vol24)} × ${feePct}% fee ÷ ${fmtUsd(liq)} liquidity, annualised)`,
  };
}

/**
 * Score one pool against the full snapshot (peers are needed for the
 * price-gap rule). Returns the total plus every rule's verdict.
 */
export function scorePool(pool, allPools) {
  const rules = [
    ruleLiquidity(pool),
    ruleVolumeSpike(pool),
    rulePriceGap(pool, allPools),
    ruleMomentum(pool),
    ruleFeeEfficiency(pool),
  ];
  const total = rules.reduce((s, r) => s + r.score, 0);
  const maxTotal = rules.reduce((s, r) => s + r.maxScore, 0);
  return { pool: pool.address, pair: pool.pair, total, maxTotal, rules };
}

/** Score every pool in a snapshot, best first. */
export function scoreAll(pools) {
  return pools.map((p) => scorePool(p, pools)).sort((a, b) => b.total - a.total);
}

export { clamp };
