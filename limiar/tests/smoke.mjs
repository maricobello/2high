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
const server = createServer(async (req, res) => {
  const p = new URL(req.url, "http://x").pathname;
  if (p.startsWith("/art/")) {
    try { const b = await readFile(join(root, "dist", p.replace(/\.\./g, ""))); res.writeHead(200, { "content-type": "image/webp" }); return res.end(b); }
    catch { res.writeHead(404); return res.end(); }
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(html);
}).listen(0);
const url = `http://localhost:${server.address().port}/`;
const PLAY_SECS = +(process.argv[2] || 90);

const browser = await chromium.launch();
const errors = [];

async function playFor(page, secs, tag) {
  const end = Date.now() + secs * 1000;
  let turns = 0, shot = false;
  page.setDefaultTimeout(2500);
  while (Date.now() < end) {
    try {
      if (await page.locator(".result").count()) return { over: true, turns };
      const co = page.locator(".coach [data-co=next]");
      if (await co.count()) {
        if (!shot) { await page.screenshot({ path: join(out, `${tag}-tutorial.png`) }); }
        await co.click(); await page.waitForTimeout(150); continue;
      }
      const go = page.locator('.mt-bar [data-act="go"]:not([disabled])');
      if (!(await go.count())) { await page.waitForTimeout(200); continue; }
      for (let k = 0; k < 4; k++) {
        const hc = page.locator(".mt-hand .hc:not(.cant)");
        const n = await hc.count();
        if (!n) break;
        await hc.nth(Math.floor(Math.random() * n)).click();
        const alts = page.locator(".alt.can");
        const m = await alts.count();
        if (!m) break;
        await alts.nth(Math.floor(Math.random() * m)).locator(".side.me").click({ force: true });
        await page.waitForTimeout(120);
      }
      turns++;
      if (turns === 3 && !shot) { shot = true; await page.screenshot({ path: join(out, `${tag}-partida.png`) }); }
      await go.click();
      await page.waitForTimeout(900);
      if (turns === 2) await page.screenshot({ path: join(out, `${tag}-revelando.png`) });
    } catch (e) { if (!/Timeout|detached|not attached|intercepts|outside/.test(e.message)) throw e; await page.waitForTimeout(150); }
  }
  page.setDefaultTimeout(30000);
  return { over: false, turns };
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
  await page.click('.nk-tabs [data-mode="signup"]');
  await page.fill("#nick", "teste_" + Math.floor(Math.random() * 1e5));
  await page.fill("#pass", "senha-teste-123");
  await page.screenshot({ path: join(out, `${tag}-criar-conta.png`) });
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
      await page.locator("#bpool .cslot").nth(14).click();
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
  await page.waitForSelector(".mt");
  const r = await playFor(page, PLAY_SECS, tag);
  if (r.over) await page.waitForTimeout(3500);
  await page.screenshot({ path: join(out, `${tag}-${r.over ? "resultado" : "partida-final"}.png`) });
  console.log(`[${tag}] online=${!!online} turnos=${r.turns} terminou=${r.over}`);
  await ctx.close();
}

await browser.close();
server.close();
if (errors.length) { console.log("ERROS:\n" + [...new Set(errors)].join("\n")); process.exit(1); }
console.log("ok, sem erros de página");
