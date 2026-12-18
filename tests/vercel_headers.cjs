// Serve _site/ com os cabeçalhos de vercel.json (como a Vercel faria) e confere no Chromium:
// o app abre, nenhum cabeçalho bloqueia recurso próprio, e o site NÃO abre dentro de iframe.
// Uso: sh scripts/vercel_build.sh && node tests/vercel_headers.cjs
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const ROOT = path.resolve(__dirname, "..");
const SITE = path.join(ROOT, "_site");
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
const PORT = Number(process.env.PORT || 8850), EVIL = PORT + 1;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".sql": "text/plain; charset=utf-8", ".py": "text/plain; charset=utf-8", ".sh": "text/plain; charset=utf-8", ".ico": "image/x-icon", ".woff2": "font/woff2" };
function toRe(src) { return new RegExp("^" + src.replace(/\(\.\*\)/g, "(.*)").replace(/\./g, "\\.").replace(/\\\.\*/g, ".*") + "$"); }
function headersFor(p) { const h = {}; for (const r of cfg.headers || []) if (toRe(r.source).test(p)) for (const x of r.headers) h[x.key] = x.value; return h; }
let ok = 0, fail = 0;
const check = (c, m) => { if (c) { ok++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p.endsWith("/")) p += "index.html";
  const f = path.join(SITE, p);
  if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("404"); }
  res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream", ...headersFor(p) });
  fs.createReadStream(f).pipe(res);
}).listen(PORT);
const evil = http.createServer((req, res) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end(`<iframe id="f" src="http://127.0.0.1:${PORT}/" width="800" height="600"></iframe>`); }).listen(EVIL);
(async () => {
  const browser = await chromium.launch();
  try {
    check(fs.existsSync(path.join(SITE, "index.html")), "_site/index.html montado");
    for (const bad of ["tests", "docs", "AGENTS.md", "node_modules", ".github", "vercel.json"]) check(!fs.existsSync(path.join(SITE, bad)), `${bad} fora do site publicado`);
    const ctx = await browser.newContext({ serviceWorkers: "block" });
    if (process.env.INIT) await ctx.addInitScript(process.env.INIT);
    await ctx.route(u => !/^http:\/\/127\.0\.0\.1/.test(String(u)), r => r.abort());
    const page = await ctx.newPage();
    const csp = []; page.on("console", m => { if (/Content Security Policy|Refused to/i.test(m.text())) csp.push(m.text()); });
    const errs = []; page.on("pageerror", e => errs.push(String(e)));
    const resp = await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "load" });
    const h = resp.headers();
    check(/frame-ancestors 'none'/.test(h["content-security-policy"] || ""), "cabeçalho CSP com frame-ancestors 'none'");
    check(h["x-frame-options"] === "DENY", "X-Frame-Options DENY");
    check(h["x-content-type-options"] === "nosniff", "nosniff");
    check(/max-age=\d+/.test(h["strict-transport-security"] || ""), "HSTS");
    await page.waitForTimeout(2500);
    const bodyLen = await page.evaluate(() => document.body.innerText.length);
    check(bodyLen > 200, `app renderizou (${bodyLen} caracteres)`);
    const own = csp.filter(t => /127\.0\.0\.1|'self'|inline/i.test(t) && !/frame-ancestors/.test(t));
    check(own.length === 0, "nenhum bloqueio de CSP em recurso próprio" + (own.length ? ": " + own.slice(0, 2).join(" | ") : ""));
    check(errs.length === 0, "sem erro de JavaScript" + (errs.length ? ": " + errs.slice(0, 2).join(" | ") : ""));
    const sw = await page.request.get(`http://127.0.0.1:${PORT}/sw.js`);
    check(/no-cache/.test(sw.headers()["cache-control"] || ""), "sw.js sem cache (atualização chega na hora)");
    const p2 = await ctx.newPage();
    await p2.goto(`http://127.0.0.1:${EVIL}/`, { waitUntil: "load" }); await p2.waitForTimeout(1500);
    const fr = p2.frames().find(f => f !== p2.mainFrame());
    let inner = ""; try { inner = fr ? await fr.evaluate(() => document.body ? document.body.innerText : "") : ""; } catch (e) { inner = ""; }
    check(inner.length < 100, "site recusa abrir dentro de outro site (iframe)");
  } finally { await browser.close(); srv.close(); evil.close(); }
  console.log(`\n${ok} ok, ${fail} falha(s)`); process.exit(fail ? 1 : 0);
})();
