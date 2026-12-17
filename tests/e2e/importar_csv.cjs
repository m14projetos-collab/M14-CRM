// Teste de navegador: importação de CSV com mapeamento de colunas e prévia na Carteira. Fixtures genéricas.
const { chromium } = require("playwright");
const { spawn } = require("child_process");
const PORT = 8824, BASE = `http://127.0.0.1:${PORT}/`;
let pass = 0, fail = 0; const errors = [];
const ok = (c, m) => { if (c) { pass++; console.log("ok  ", m); } else { fail++; console.log("FAIL", m); } };
(async () => {
  const srv = spawn("python3", ["-m", "http.server", String(PORT), "--bind", "127.0.0.1", "--directory", require("path").resolve(__dirname, "../..")], { stdio: "ignore" });
  await new Promise(r => setTimeout(r, 800));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|ibge\.gov\.br|jsdelivr|supabase\.co/, r => r.abort());
  const page = await ctx.newPage();
  page.on("console", m => { if (m.type() === "error" && !/fonts|Failed to load resource|ibge|net::/.test(m.text())) errors.push("console: " + m.text()); });
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  const go = async v => { await page.evaluate(v => { location.hash = v; }, v); await page.waitForTimeout(300); };
  const count = () => page.evaluate(async () => (await import("/js/store.js")).nicheAccounts().length);
  await page.goto(BASE + "?nicho=restaurantes"); await page.waitForTimeout(700);
  await go("contas");
  const n0 = await count();

  // cabeçalhos com nomes que o app NÃO reconhece sozinho
  const csv = "Estabelecimento;Contato Principal;Whats;Bairro Atendido;Obs\nCafé Exemplo Um;Ana;(21) 99999-0001;Centro;nota 1\nBar Exemplo Dois;Beto;(21) 99999-0002;Centro;nota 2\nCafé Exemplo Um;Ana;(21) 99999-0001;Centro;repetido\n";
  await page.click("#btnImpCsv"); await page.waitForTimeout(150);
  await page.setInputFiles("#imFile", { name: "lista.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.waitForTimeout(300);
  ok(await page.locator("[data-imf]").count() > 5, "mostra um seletor de coluna para cada campo");
  ok(await page.locator("#imGo").isDisabled(), "sem a coluna de nome não deixa importar");
  await page.selectOption("#im_name", { label: "Estabelecimento" }); await page.waitForTimeout(250);
  ok(await page.locator("#imGo").isEnabled(), "com o nome mapeado libera o botão");
  await page.selectOption("#im_phone", { label: "Whats" }); await page.selectOption("#im_contact_name", { label: "Contato Principal" });
  await page.selectOption("#im_notes", { label: "Obs" }); await page.waitForTimeout(250);
  const prev = await page.locator("#imPrev").textContent();
  ok(/2\s*novos/.test(prev) || /\b2\b.*novos/.test(prev), "prévia conta os novos: " + prev.slice(0, 60));
  ok(await page.locator("#imPrev tbody tr").count() === 2 && (await page.locator("#imPrev").textContent()).includes("Café Exemplo Um"), "prévia lista as linhas como serão salvas");
  ok(await count() === n0, "a prévia não grava nada");
  await page.click("#imGo"); await page.waitForTimeout(400);
  ok(await count() === n0 + 2, "importa só os novos (a linha repetida no próprio arquivo fica de fora)");
  const acc = await page.evaluate(async () => { const s = await import("/js/store.js"); return s.nicheAccounts().find(a => a.name === "Bar Exemplo Dois"); });
  ok(!!acc && acc.phone === "(21) 99999-0002" && acc.contact_name === "Beto" && /nota 2/.test(acc.notes || ""), "campos mapeados chegam na conta");

  // segunda importação do mesmo arquivo: duplicados por telefone? (nicho sem pf só dedupe por CNPJ; confere que o fluxo não quebra)
  await page.click("#btnImpCsv"); await page.waitForTimeout(150);
  await page.setInputFiles("#imFile", { name: "lista.csv", mimeType: "text/csv", buffer: Buffer.from("nome;cnpj\nEmpresa Sem Cnpj Valido;11111111111111\n") });
  await page.waitForTimeout(300);
  ok(/inválido|inv/i.test(await page.locator("#imPrev").textContent()), "CNPJ inválido aparece na prévia");
  ok(await page.locator("#imGo").isDisabled(), "nada para importar mantém o botão desligado");
  await page.click(".modal [data-close]"); await page.waitForTimeout(150);

  // texto com HTML no cabeçalho não vira marcação
  await page.click("#btnImpCsv"); await page.waitForTimeout(150);
  await page.setInputFiles("#imFile", { name: "x.csv", mimeType: "text/csv", buffer: Buffer.from("nome;<img src=x onerror=window.__xss=1>\nLinha;a\n") });
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => !window.__xss) && await page.locator("#imMap img").count() === 0, "cabeçalho com HTML é mostrado como texto");
  await page.click(".modal [data-close]");

  ok(errors.length === 0, "sem erros no console" + (errors.length ? ": " + errors.join(" | ") : ""));
  console.log(`\n${pass} ok, ${fail} falhas`);
  await browser.close(); srv.kill();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
