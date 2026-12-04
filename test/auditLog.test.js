import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { logEvent, readLog, summariseLog } from "../src/auditLog.js";

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sentinel-test-"));
  return path.join(dir, "audit.jsonl");
}

test("logEvent appends timestamped JSONL entries", () => {
  const file = tmpFile();
  const e1 = logEvent("run_started", 1, { threshold: 60 }, { file });
  const e2 = logEvent("paper_trade", 1, { action: "BUY", fill: { notionalUsd: 250 } }, { file });

  assert.equal(e1.type, "run_started");
  assert.equal(e1.run, 1);
  assert.ok(!Number.isNaN(Date.parse(e1.ts)), "timestamp must be ISO-parseable");
  assert.equal(e2.action, "BUY");

  const lines = fs.readFileSync(file, "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[1]).fill.notionalUsd, 250);
});

test("readLog round-trips entries and tolerates a missing file", () => {
  const file = tmpFile();
  assert.deepEqual(readLog({ file }), []);

  logEvent("score_evaluation", 7, { pool: "0xabc", total: 72, rules: [{ rule: "liquidity_depth", score: 20 }] }, { file });
  const entries = readLog({ file });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].total, 72);
  assert.equal(entries[0].rules[0].rule, "liquidity_depth");
});

test("summariseLog counts events by type", () => {
  const file = tmpFile();
  logEvent("run_started", 1, {}, { file });
  logEvent("paper_trade", 1, {}, { file });
  logEvent("paper_trade", 1, {}, { file });
  logEvent("run_completed", 1, {}, { file });
  assert.deepEqual(summariseLog(readLog({ file })), {
    run_started: 1,
    paper_trade: 2,
    run_completed: 1,
  });
});

test("log file stays valid JSONL across many appends", () => {
  const file = tmpFile();
  for (let i = 0; i < 50; i++) logEvent("pool_snapshot", i, { poolsFetched: i }, { file });
  const entries = readLog({ file });
  assert.equal(entries.length, 50);
  assert.equal(entries[49].poolsFetched, 49);
});
