/* One-time settings upload page for moving to this server. Run by deploy/env-upload.sh (as root).
   GET  /upload-<token>  → a page with one text box: paste the Render .env, press Save
   POST /upload-<token>  → saved to a private temp file, imported by deploy/import-env.sh (settings + data copy), then this stops.
   Listens on 127.0.0.1 only (Caddy forwards the one secret path). Works once, then exits. */
"use strict";
const http = require("http"), fs = require("fs"), { spawn } = require("child_process");
const TOKEN = process.env.UPLOAD_TOKEN, PORT = 3099, PATH = "/upload-" + TOKEN;
if (!TOKEN || TOKEN.length < 24) { console.error("no token"); process.exit(1); }
const page = (body) => `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Move settings</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:760px;margin:30px auto;padding:0 16px;color:#14213D}textarea{width:100%;height:320px;font:13px ui-monospace,monospace;border:1px solid #ccd;border-radius:8px;padding:10px;-webkit-text-security:disc}button{margin-top:12px;background:#14213D;color:#fff;border:0;border-radius:10px;padding:12px 22px;font-size:16px;cursor:pointer}pre{background:#F4F6FA;padding:12px;border-radius:8px;white-space:pre-wrap}</style></head><body>${body}</body></html>`;
let done = false;
http.createServer((req, res) => {
  if (!req.url.startsWith(PATH)) { res.writeHead(404); return res.end(); }
  if (done) { res.writeHead(410, { "content-type": "text/html" }); return res.end(page("<h2>Already used</h2><p>This page works once and is closed now.</p>")); }
  if (req.method === "GET") { res.writeHead(200, { "content-type": "text/html", "cache-control": "no-store" }); return res.end(page(`<h2>Move the settings to the new server</h2><p>In Render open <b>AG → Environment → Export</b>, open the downloaded file, copy everything and paste it here. The text is hidden with dots. Press <b>Save and copy the data</b>. This takes about a minute; keep the page open.</p><form method="post"><textarea name="env" required autofocus placeholder="Paste here"></textarea><br><button>Save and copy the data</button></form>`)); }
  if (req.method !== "POST") { res.writeHead(405); return res.end(); }
  let b = ""; req.on("data", d => { b += d; if (b.length > 200000) req.destroy(); });
  req.on("end", () => {
    const env = new URLSearchParams(b).get("env") || "";
    if (!/^[A-Z_][A-Z0-9_]*=/m.test(env)) { res.writeHead(400, { "content-type": "text/html" }); return res.end(page("<h2>That doesn't look like the settings file</h2><p>Go back and paste the whole .env text (lines like NAME=value).</p>")); }
    done = true;
    const f = "/root/render.env." + process.pid; fs.writeFileSync(f, env, { mode: 0o600 });
    const p = spawn("bash", ["/opt/absel/app/deploy/import-env.sh", f], { stdio: ["ignore", "pipe", "pipe"] });
    let out = ""; p.stdout.on("data", d => out += d); p.stderr.on("data", d => out += d);
    p.on("close", code => {
      try { fs.unlinkSync(f); } catch (e) { /* import deleted it */ }
      const safe = out.replace(/postgres(ql)?:\/\/\S+/g, "[database address hidden]");
      res.writeHead(200, { "content-type": "text/html" });
      res.end(page(`<h2>${code === 0 ? "✔ Done" : "✖ Something went wrong"}</h2><pre>${safe.replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]))}</pre><p>You can close this page and tell Claude.</p>`));
      console.log("import finished with code " + code); setTimeout(() => process.exit(0), 1000);
    });
  });
}).listen(PORT, "127.0.0.1", () => console.log("upload page ready"));
setTimeout(() => { console.log("closed after 60 minutes"); process.exit(0); }, 3600000).unref();
