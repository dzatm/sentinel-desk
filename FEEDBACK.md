# Uniswap API — Developer Experience Feedback

**Project:** Sentinel Desk (ETHGlobal Agentic Markets, Uniswap Foundation track)
**What we built:** an autonomous agent that watches Uniswap v3 pools, scores
them with transparent rules, paper-trades, and logs every decision. The
Trading API is used read-only (quotes as audit evidence); pool state comes
from a public mirror. This file is honest feedback from that build.

## What worked well

- **The Trading API's quote-first design fits agents.** A single
  `POST /v1/quote` with `tokenIn`/`tokenOut`/`amount`/`type` is exactly the
  shape an autonomous agent wants: ask "what would this swap return?" before
  deciding. Our client wraps it in ~40 lines and attaches the response to the
  audit log as decision evidence.
- **Free API keys.** Zero-cost access lowers the barrier for hackathon teams
  and indie builders — no billing setup before the first call.
- **Chain coverage in one API.** `tokenInChainId`/`tokenOutChainId` as
  first-class fields makes multi-chain agents straightforward to extend.

## Friction we actually hit

1. **Key-gating blocks the very first call.** Every Trading API endpoint,
   including read-only quotes, requires an API key from
   developer.uniswap.org (email signup). In an automated/agent build
   environment we could not complete that signup, so our demo had to ship
   with a key slot (`UNISWAP_API_KEY`) plus a fallback path. A **keyless
   read-only tier** (rate-limited quotes, or an instant "try it" key issued
   without email verification) would let hackathon teams and agent
   frameworks integrate in minutes instead of stalling at signup.

2. **No official keyless pool-state endpoint.** Our agent needs pool
   *analytics* — price, liquidity reserve, volume windows, price-change
   windows — for many pools at once. The Trading API is swap-centric and
   doesn't expose pool discovery/state; the historical answer (The Graph
   hosted subgraphs) is deprecated. We ended up reading pool state from
   GeckoTerminal's public API and reserving the Trading API for quotes.
   A **`GET /pools` (or `/pool-stats`) read endpoint** in the Trading API —
   even a thin one: address, pair, fee tier, price, TVL, 24h volume — would
   make the official stack sufficient for market-monitoring agents like
   ours, instead of pushing builders to third-party mirrors.

3. **Opaque failure surface without a key.** When no/invalid key is present,
   responses don't clearly distinguish "key missing" from "key invalid" from
   "endpoint not found" in a machine-readable way. Structured error codes
   (e.g. `{"error":"missing_api_key"}`) would help agents degrade gracefully
   and log *why* — our audit trail currently has to record our own guess.

4. **Quotes require a `swapper` address.** For read-only price discovery
   (agents evaluating opportunities before any wallet exists), being forced
   to supply a swapper — we used the zero address — is a small but real
   papercut. Making `swapper` optional for quotes (defaulting to a
   simulation account) would match how agents actually use the endpoint.

## What we'd love to see next

- A **keyless, rate-limited read tier** for quotes + pool stats (agents and
  hackathons first, keys for higher limits).
- **Pool analytics in the Trading API**: list pools by pair/chain with TVL,
  volume windows and price-change windows — the exact fields market agents
  score on.
- **Machine-readable error codes** across the API.
- An official **agent quickstart**: "quote → decide → swap on testnet" in one
  page, including a testnet faucet pointer, so agent builders can go from
  zero to a signed testnet swap in an afternoon.

## Summary

The Trading API's core design (quote-first, multi-chain, free keys) is
genuinely agent-friendly. The two gaps that shaped our architecture were
key-gated first contact and the absence of official pool-state reads — both
fixable, and both would convert "Uniswap API + third-party mirror" builds
like ours into "Uniswap API only" builds.
