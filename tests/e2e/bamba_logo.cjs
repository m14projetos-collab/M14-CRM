// Teste de navegador: logo oficial da Bamba no menu, na troca de nicho e no link direto ?nicho=bamba.
// Modo local (sem banco). Rode: node tests/e2e/bamba_logo.cjs   (SHOTS=pasta para salvar as prévias)
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8807, BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = process.env.SHOTS || require("os").tmpdir() + "/m14-previas-bamba-logo/"; require("fs").mkdirSync(SHOTS, { recursive: true });
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };

(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br/, r => r.abort());
  await ctx.addInitScript(() => { try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const page = await ctx.newPage();
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge/.test(m.text())) errors.push("console: " + m.text()); });
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.M14.state)));
  const imgOk = sel => page.evaluate(s => { const i = document.querySelector(s); return !!(i && i.complete && i.naturalWidth > 0); }, sel);

  // 0. abre em outro nicho
  await page.goto(BASE);
  await page.evaluate(() => { localStorage.setItem("m14_crm_v1", JSON.stringify({ activeNiche: "restaurantes", accounts: [], activities: [] })); });
  await page.reload(); await page.waitForTimeout(300);
  ok((await S()).activeNiche === "restaurantes", "começa no nicho Restaurantes");
  ok(await page.locator("#nicheMark img").count() === 0, "nicho sem logo mostra as 2 letras");

  // 1. troca de nicho: card da Bamba com o logo oficial
  await page.click("#nichePill"); await page.waitForTimeout(150);
  ok(await page.locator('.niche-card[data-niche="bamba"] .ws-mark.niche-logo img').count() === 1, "card da Bamba na troca de nicho tem o logo");
  ok(await imgOk('.niche-card[data-niche="bamba"] img'), "logo da Bamba carrega (arquivo existe)");
  ok(await page.locator('.niche-card[data-niche="restaurantes"] .ws-mark img').count() === 0, "outros nichos continuam com as letras");
  await page.screenshot({ path: SHOTS + "01-troca-de-nicho.png" });
  await page.click('.niche-card[data-niche="bamba"]'); await page.waitForTimeout(250);
  ok((await S()).activeNiche === "bamba", "clicar no card ativa a Bamba");
  ok(await page.locator("#nicheMark.has-logo.niche-logo img").count() === 1 && await imgOk("#nicheMark img"), "menu lateral mostra o logo da Bamba");
  const bg = await page.evaluate(() => getComputedStyle(document.querySelector("#nicheMark")).backgroundColor);
  ok(bg === "rgb(0, 31, 95)", "fundo do selo no azul-marinho da Bamba: " + bg);
  await page.screenshot({ path: SHOTS + "02-menu-bamba.png" });

  // 2. volta para outro nicho: letras voltam
  await page.click("#nichePill"); await page.waitForTimeout(150);
  await page.click('.niche-card[data-niche="restaurantes"]'); await page.waitForTimeout(250);
  ok(await page.locator("#nicheMark img").count() === 0 && (await page.textContent("#nicheMark")).trim().length === 2, "ao sair da Bamba o selo volta às letras");

  // 3. link direto ?nicho=bamba#rota
  await page.goto(BASE + "?nicho=bamba#rota"); await page.waitForTimeout(400);
  ok((await S()).activeNiche === "bamba", "link ?nicho=bamba abre direto na Bamba");
  ok(await page.locator("#view h1").textContent() === "Rota de visitas", "link com #rota abre a Rota de visitas");
  ok(!page.url().includes("nicho="), "parâmetro some da barra de endereço: " + page.url());
  await page.goto(BASE + "?nicho=inexistente"); await page.waitForTimeout(300);
  ok((await S()).activeNiche === "bamba", "nicho inexistente no link é ignorado");

  // 4. Estúdio de nichos também mostra o logo
  await page.evaluate(() => { location.hash = "nichos"; }); await page.waitForTimeout(250);
  ok(await page.locator('.niche-card[data-edit="bamba"] img').count() === 1, "Estúdio de nichos mostra o logo da Bamba");

  // 5. logo de nicho só aceita arquivo do próprio app
  const safe = await page.evaluate(async () => { const m = await import("./js/niches.js"); return [m.hydrateNiche({ name: "x", logo: "javascript:alert(1)" }).logo, m.hydrateNiche({ name: "x", logo: "https://evil.example/x.png" }).logo, m.hydrateNiche({ name: "x", logo: "icons/bamba-logo.png" }).logo]; });
  ok(safe[0] === "" && safe[1] === "" && safe[2] === "icons/bamba-logo.png", "logo de nicho restrito a icons/: " + JSON.stringify(safe));

  // 6. celular
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await mob.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await mob.addInitScript(() => { try { sessionStorage.setItem("m14_gate_skip", "1"); } catch (e) {} });
  const mp = await mob.newPage(); await mp.goto(BASE + "?nicho=bamba"); await mp.waitForTimeout(400);
  await mp.click("#btnMenu"); await mp.waitForTimeout(250);
  ok(await mp.locator("#nicheMark img").isVisible(), "celular: logo visível no menu");
  await mp.screenshot({ path: SHOTS + "03-celular-menu.png" });

  ok(errors.length === 0, "sem erros no console: " + errors.join(" || "));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
