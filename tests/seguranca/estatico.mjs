// Checagem estática de segurança (roda no CI, sem navegador e sem rede):
// 1) toda página tem Content-Security-Policy e o hash de cada <script> embutido confere;
// 2) nenhum segredo no código que vai para o navegador (service_role, sb_secret_, chaves privadas, JWT, token Asaas);
// 3) nenhum manipulador de evento embutido (onclick= etc.) nem eval/new Function no front.
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
let fail = 0; const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) fail++; };
const PAGES = readdirSync(".").filter(f => f.endsWith(".html"));
for (const f of PAGES) {
  const s = readFileSync(f, "utf8");
  const m = s.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  ok(!!m, f + ": tem Content-Security-Policy");
  if (!m) continue;
  const csp = m[1];
  ok(/object-src 'none'/.test(csp) && /base-uri 'self'/.test(csp) && /form-action 'self'/.test(csp), f + ": CSP bloqueia object/base/form externos");
  ok(!/script-src[^;]*'unsafe-(inline|eval)'/.test(csp), f + ": CSP não libera script embutido nem eval");
  const inline = [...s.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(x => x[1]);
  inline.forEach((code, i) => {
    const h = "'sha256-" + createHash("sha256").update(code, "utf8").digest("base64") + "'";
    ok(csp.includes(h), f + ": hash do script embutido #" + (i + 1) + " está na CSP " + h);
  });
}
const FRONT = ["sw.js", ...PAGES, ...readdirSync("js").filter(f => f.endsWith(".js")).map(f => "js/" + f)];
const SECRET = [/sb_secret_[A-Za-z0-9_-]{16,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\$aact_[A-Za-z0-9]/, /AIza[0-9A-Za-z_-]{35}/, /ghp_[A-Za-z0-9]{30,}/];
for (const f of FRONT) {
  const s = readFileSync(f, "utf8");
  const hit = SECRET.find(r => r.test(s));
  // JWT embutido só é aceito se for a chave pública (role anon); service_role nunca.
  for (const j of s.match(/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g) || []) {
    let role = ""; try { role = JSON.parse(Buffer.from(j.split(".")[1], "base64url").toString()).role || ""; } catch (e) { role = "?"; }
    if (role !== "anon") ok(false, f + ": JWT embutido com role " + role);
  }
  if (hit) ok(false, f + ": possível segredo no front (" + hit + ")");
  const ev = s.match(/\beval\s*\(|new Function\s*\(/);
  if (ev) ok(false, f + ": usa eval/new Function");
  const inl = s.match(/<[a-z][^<>]*\son(click|change|input|load|error|submit|mouseover|focus|blur|keydown|keyup)\s*=/i);
  if (inl) ok(false, f + ": manipulador de evento embutido no HTML: " + inl[0].slice(0, 80));
}
ok(true, FRONT.length + " arquivos do front sem segredos, eval ou onclick= embutido (se nada falhou acima)");
console.log(fail ? `\n${fail} falha(s)` : "\nSEGURANÇA ESTÁTICA OK");
process.exit(fail ? 1 : 0);
