/**
 * Sentinel Desk — audit log.
 *
 * Append-only JSONL: one JSON object per line, each with a UTC timestamp,
 * an event type, the run it belongs to, and the full payload (pool snapshot,
 * rule evaluations, fill reports). This file is the product's centrepiece:
 * every decision the agent takes can be replayed and re-derived from it.
 *
 * Events: run_started · pool_snapshot · score_evaluation · paper_trade ·
 *         position_review · run_completed · error
 */

import fs from "node:fs";
import path from "node:path";
import { CONFIG, auditLogPath } from "./config.js";

export function ensureDataDir() {
  fs.mkdirSync(CONFIG.dataDir, { recursive: true });
}

/** Append one event to the audit log. Returns the written entry. */
export function logEvent(type, runId, payload = {}, { file = auditLogPath() } = {}) {
  ensureDataDir();
  const entry = { ts: new Date().toISOString(), run: runId, type, ...payload };
  fs.appendFileSync(file, JSON.stringify(entry) + "\n", "utf8");
  return entry;
}

/** Read and parse the whole audit log (missing file → empty array). */
export function readLog({ file = auditLogPath() } = {}) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
}

/** Count events by type — used by the CLI summary and tests. */
export function summariseLog(entries) {
  const byType = {};
  for (const e of entries) byType[e.type] = (byType[e.type] ?? 0) + 1;
  return byType;
}

/** Persist / restore the paper portfolio between runs. */
export function savePortfolio(portfolio, { file = path.join(CONFIG.dataDir, "portfolio.json") } = {}) {
  ensureDataDir();
  fs.writeFileSync(file, JSON.stringify(portfolio, null, 2) + "\n", "utf8");
}

export function loadPortfolio({ file = path.join(CONFIG.dataDir, "portfolio.json") } = {}) {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}
