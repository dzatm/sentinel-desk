/**
 * Sentinel Desk — tiny static server for the audit-log viewer.
 *
 * Serves public/index.html and the live audit log at /audit.jsonl so the
 * page can render every decision. Zero dependencies (node:http only).
 *
 *   npm run serve        → http://localhost:8787
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG, auditLogPath } from "./config.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PORT || 8787);

const server = http.createServer((req, res) => {
  if (req.url === "/" || req.url === "/index.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(fs.readFileSync(path.join(ROOT, "public", "index.html")));
  } else if (req.url === "/audit.jsonl") {
    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8" });
    res.end(fs.existsSync(auditLogPath()) ? fs.readFileSync(auditLogPath()) : "");
  } else if (req.url === "/portfolio.json") {
    const p = path.join(CONFIG.dataDir, "portfolio.json");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(fs.existsSync(p) ? fs.readFileSync(p) : "{}");
  } else {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  }
});

server.listen(PORT, () => console.log(`Sentinel Desk viewer: http://localhost:${PORT}`));
