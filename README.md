# 🛡 Sentinel Desk

**An autonomous, fully auditable paper-trading agent for Uniswap pools.**
Built for **ETHGlobal Agentic Markets** — Uniswap Foundation track ("Best Uniswap API integration").

Sentinel Desk watches a list of Uniswap v3 pools, scores each one with a
transparent five-rule engine, and paper-trades the pools that clear the bar.
Every snapshot, every rule verdict, and every simulated fill is written to an
append-only JSONL **audit log** — the log is the demo: you can replay any
decision the agent ever made and re-derive it from the data it saw.

> **Safety by construction:** paper trading only. There is no wallet code, no
> private-key handling, and no transaction submission anywhere in this repo.
> The Uniswap Trading API is used read-only (quotes as audit evidence), never
> to execute.

## How it works

```
┌────────────────┐   ┌────────────────┐   ┌────────────────┐   ┌────────────────┐
│  Pool watcher  │──▶│ Scoring engine │──▶│ Paper executor │──▶│   Audit log    │
│ public pool    │   │ 5 rules, each  │   │ fee + slippage │   │ JSONL, every   │
│ data (keyless) │   │ with a reason  │   │ simulated fills│   │ decision kept  │
└────────────────┘   └────────────────┘   └────────────────┘   └────────────────┘
        │                                                              ▲
        └── optional: Uniswap Trading API quote (read-only) ───────────┘
```

### 1. Pool watcher (`src/uniswapClient.js`)
- **Default (keyless):** GeckoTerminal's public API mirrors Uniswap v3 pool
  state — price, liquidity reserve, volume windows, price-change windows.
  Anyone can run the demo with zero setup.
- **Official Uniswap Trading API (opportunistic):** when `UNISWAP_API_KEY` is
  set (free key from [developer.uniswap.org](https://developer.uniswap.org)),
  each paper trade first requests a real quote from
  `trade-api.gateway.uniswap.org/v1/quote` and attaches it to the audit log.
  Without a key, the log records `"UNISWAP_API_KEY not configured"` and the
  agent proceeds on public data + local fee math. See `FEEDBACK.md` for why
  this two-path design exists.

### 2. Scoring engine (`src/scoring.js`)
Five rules, 100 points total, every verdict carries a human-readable reason:

| Rule | Max | What it measures |
|---|---|---|
| `liquidity_depth` | 25 | Pool reserve in USD (tiered: ≥$5M → 25 …) |
| `volume_spike` | 25 | Last-hour volume vs the pool's own hourly baseline |
| `price_gap` | 20 | Pool price vs same-pair median (0.1–1% gap = tradeable; >3% = distrusted) |
| `momentum_band` | 15 | 1h price change — calm drift scores, vertical moves & dumps don't |
| `fee_efficiency` | 15 | Annualised fee yield: 24h volume × fee tier ÷ liquidity |

Pools scoring **≥ 60** (configurable) become eligible for a paper position.

### 3. Paper executor (`src/paperExec.js`)
- Virtual portfolio: $10,000 paper cash, $250 per position, max 4 open.
- Fills apply the pool's real fee tier plus a pessimistic slippage model
  (base 5 bps + impact scaled by trade share of liquidity, capped 150 bps).
- Exit discipline: take-profit +5%, stop-loss −3%, max hold 12 runs.
- **Testnet path (documented, intentionally not wired):** the live version
  would replace `simulateFill` with a Trading API `/swap` call signed by a
  dedicated testnet wallet. Keeping execution simulated is a deliberate
  safety choice for this build.

### 4. Audit log (`src/auditLog.js`, `data/audit.jsonl`)
One JSON object per line: `run_started`, `pool_snapshot`,
`score_evaluation` (with all five rule verdicts), `paper_trade` (fill report
+ the score that caused it), `position_review`, `run_completed`. Read it
three ways: raw file, CLI (`npm run log`), or web viewer (`npm run serve`).

## Quickstart

Requires Node.js ≥ 20. **Zero dependencies** — nothing to install.

```bash
git clone https://github.com/dzatm/sentinel-desk
cd sentinel-desk

npm test        # 24 tests: scoring rules, paper fills, audit log, API client
npm start       # one decision cycle against live Uniswap pool data
npm run demo    # three cycles, 20s apart
npm run log     # read the audit trail in your terminal
npm run serve   # web viewer at http://localhost:8787
```

Optional: `cp .env.example .env` and set `UNISWAP_API_KEY` to enrich the
audit trail with real Trading API quotes. Configuration (watchlist,
thresholds, risk limits) lives in `src/config.js` as plain data.

## Demo walkthrough

1. `npm run demo` — watch three decision cycles run against live pools.
2. `npm run log` — read the trail: e.g. *"USDC / WETH scored 74/100 →
   ELIGIBLE"* followed by the five rule reasons, then the paper BUY fill.
3. `npm run serve` — open the viewer to see the same trail as cards.
4. Change a threshold in `src/config.js` (e.g. `scoreThreshold: 80`), re-run,
   and watch the agent's behaviour change — every difference is in the log.

A committed sample of real output is in `data/audit.jsonl` (3 runs,
45 events, 4 paper positions opened against live pools on 2026-12-04).

## Project layout

```
src/config.js         watchlist, thresholds, risk limits (plain data)
src/uniswapClient.js  pool data + Trading API quote client (graceful fallback)
src/scoring.js        the five-rule scoring engine
src/paperExec.js      simulated fills, exits, portfolio math
src/auditLog.js       JSONL writer/reader + portfolio persistence
src/agent.js          the decision loop
src/cli.js            terminal audit-log reader
src/server.js         static server for the web viewer
public/index.html     audit-log viewer UI
test/                 node:test suites (24 tests)
FEEDBACK.md           Uniswap API developer-experience feedback (track requirement)
```

## License

MIT — see `package.json`. Built by angga Ramadan (dzatm) with AI agent
collaborator "Neng" for ETHGlobal Agentic Markets, December 2026.
