// Teste de fumaça no navegador: entra offline, joga contra a máquina clicando
// como uma pessoa, abre coleção, baralhos, ranking e regras. Gera prints em tests/prints/.
// Uso: npm run build && node tests/smoke.mjs [segundos de partida]
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const { chromium, devices } = createRequire(import.meta.url)("playwright");

const root = fileURLToPath(new URL("..", import.meta.url));
const out = join(root, "tests/prints");
await mkdir(out, { recursive: true });
const html = await readFile(join(root, "dist/index.html"));
const server = createServer((req, res) => { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(html); }).listen(0);
const url = `http://localhost:${server.address().port}/`;
const PLAY_SECS = +(process.argv[2] || 60);

const browser = await chromium.launch();
const errors = [];

async function playFor(page, secs, tag) {
  const end = Date.now() + secs * 1000;
  let shots = 0, actions = 0, shotGame = false;
  page.setDefaultTimeout(2500);
  while (Date.now() < end) {
    try { if (await step()) return { over: true, actions }; }
    catch (e) { if (!/Timeout|detached|not attached|intercepts|outside/.test(e.message)) throw e; await page.waitForTimeout(150); }
  }
  page.setDefaultTimeout(30000);
  return { over: false, actions };

  async function step() {
    if (await page.locator(".result").count()) return true;
    const pr = page.locator("#prompt:not([hidden]) .pr-in");
    if (await pr.count()) {
      const opt = pr.locator("[data-opt]");
      const ids = await opt.evaluateAll((els) => els.map((e) => e.dataset.opt));
      if (ids.includes("first")) await pr.locator('[data-opt="first"]').click();
      else if (ids.includes("no")) await pr.locator('[data-opt="no"]').click();
      else if (ids.includes("ok")) await pr.locator('[data-opt="ok"]').click();
      else if (ids.includes("__ok")) {
        const ok = pr.locator('[data-opt="__ok"]');
        let guard = 0;
        while (await ok.isDisabled() && guard < ids.length) {
          const cand = pr.locator(".po:not(.on)").nth(0);
          if (!(await cand.count())) break;
          await cand.click();
          guard++;
        }
        if (await ok.isDisabled() && ids.includes("__skip")) await pr.locator('[data-opt="__skip"]').click();
        else if (!(await ok.isDisabled())) await ok.click();
        else await pr.locator(".po").first().click();
      } else if (ids.length) await opt.first().click();
      actions++;
      await page.waitForTimeout(120);
      return;
    }
    if (await page.locator("#insp:not([hidden])").count()) {
      const acts = page.locator("#insp .insp-acts .btn");
      if (await acts.count()) {
        if (shots === 0) { await page.screenshot({ path: join(out, `${tag}-inspetor.png`) }); shots++; }
        await acts.first().click();
      } else await page.locator('#insp [data-act="close-insp"]').click();
      actions++;
      await page.waitForTimeout(150);
      return;
    }
    if (await page.locator(".actbar.targeting").count()) {
      const t = page.locator(".match .tgt").first();
      if (await t.count()) await t.click({ force: true }); else await page.locator('[data-act="cancel-target"]').click();
      actions++;
      return;
    }
    const pass = page.locator('.actbar [data-act="pass"]:not([disabled])');
    if (await pass.count()) {
      const grand = page.locator('[data-act="grand"]');
      if (await grand.count()) { await grand.click(); return; }
      const playable = page.locator(".match .playable");
      const n = await playable.count();
      if (n && Math.random() < 0.85) {
        await playable.nth(Math.floor(Math.random() * n)).click({ force: true });
        await page.waitForTimeout(150);
        if (!(await page.locator("#insp:not([hidden])").count())) await pass.click().catch(() => {});
      } else await pass.click().catch(() => {});
      actions++;
      if (actions >= 12 && !shotGame && !(await page.locator(".banner, .showcase:not([hidden]), .modal").count())) { shotGame = true; await page.waitForTimeout(400); await page.screenshot({ path: join(out, `${tag}-partida.png`) }); }
      return;
    }
    await page.waitForTimeout(200);
  }
}

for (const [tag, ctxOpts] of [["pc", { viewport: { width: 1366, height: 820 }, deviceScaleFactor: 1 }], ["cel", { ...devices["iPhone 13"] }]]) {
  const ctx = await browser.newContext({ ...ctxOpts, reducedMotion: "no-preference" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`[${tag}] ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/supabase|Failed to load|ERR_|401|403|422/.test(m.text())) errors.push(`[${tag}] console: ${m.text()}`); });
  await page.goto(url);
  await page.waitForSelector(".nick, .home", { timeout: 15000 });
  await page.screenshot({ path: join(out, `${tag}-entrada.png`) });
  // tentativa online (o login anônimo pode estar desligado no servidor)
  await page.fill("#nick", "teste_" + Math.floor(Math.random() * 1e5));
  await page.click("#nickf button[type=submit]");
  await page.waitForSelector(".home, .nick .err:not(:empty)", { timeout: 20000 });
  const online = await page.locator(".home").count();
  if (!online) {
    await page.screenshot({ path: join(out, `${tag}-entrada-erro.png`) });
    await page.click('[data-go="offline"]');
  }
  await page.waitForSelector(".home");
  await page.screenshot({ path: join(out, `${tag}-inicio.png`), fullPage: true });

  for (const [go, name] of [["collection", "colecao"], ["decksScreen", "baralhos"], ["ranking", "ranking"], ["rules", "regras"]]) {
    await page.click(`.subnav [data-go="${go}"]`);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(out, `${tag}-${name}.png`) });
    if (go === "decksScreen") {
      await page.click("[data-copy]");
      await page.waitForSelector(".builder");
      await page.locator("#bpool .cslot").first().click();
      await page.screenshot({ path: join(out, `${tag}-montagem.png`) });
      if (tag === "cel") { await page.click('[data-tab="deck"]'); await page.screenshot({ path: join(out, `${tag}-montagem-lista.png`) }); }
      await page.click(".tb-back");
      await page.waitForSelector(".decks");
    }
    await page.click(".tb-back");
    await page.waitForSelector(".home");
  }

  await page.click('[data-go="playAI"]');
  await page.waitForSelector(".deckpick");
  await page.screenshot({ path: join(out, `${tag}-escolher-baralho.png`) });
  await page.click(".deckpick [data-ok]");
  await page.waitForSelector(".match");
  const r = await playFor(page, PLAY_SECS, tag);
  await page.screenshot({ path: join(out, `${tag}-${r.over ? "resultado" : "partida-final"}.png`) });
  console.log(`[${tag}] online=${!!online} ações=${r.actions} terminou=${r.over}`);
  await ctx.close();
}

await browser.close();
server.close();
if (errors.length) { console.log("ERROS:\n" + [...new Set(errors)].join("\n")); process.exit(1); }
console.log("ok, sem erros de página");
