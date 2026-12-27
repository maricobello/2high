/**
 * Prova de que a planilha importada não deixa rastro. Usa o app inteiro com dado pessoal FALSO (CPF, e-mail,
 * telefone, nomes) e depois vasculha a tela, os arquivos exportados, a memória da página, a rede, o endereço, o
 * armazenamento e os arquivos do perfil do navegador no disco. Roda a cada versão, no Windows, com o RateioGD.exe aberto.
 *
 *   node desktop/teste-lgpd.mjs [http://127.0.0.1:47391]
 *   CANAL=msedge usa o Edge instalado; PLAYWRIGHT=caminho escolhe o pacote do Playwright.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { chromium } = await import(process.env.PLAYWRIGHT || "playwright-core");
const XLSX = createRequire(import.meta.url)("../public/rateio-gd/vendor/xlsx.full.min.js");
const base = process.argv[2] || "http://127.0.0.1:47391";
let falhas = 0;
const conferir = (ok, texto, detalhe = "") => {
  if (!ok) falhas++;
  console.log(`${ok ? "OK   " : "FALHA"} ${texto}${ok || !detalhe ? "" : `: ${detalhe}`}`);
};

// ---------------------------------------------------------------- planilha falsa
/** Dado pessoal: não pode aparecer em lugar nenhum depois da importação, nem na tela. */
const PESSOAL = ["529.982.247-25", "52998224725", "111.444.777-35", "11144477735", "canario@exemplo.com.br", "98765-4321", "Maria Canario da Silva", "Joao Canario Pereira", "Travessa do Canario"];
/** Dado da carteira (instalação, usina, apelido): aparece na tela e no que a pessoa exporta, e em mais nenhum lugar. */
const CARTEIRA = ["7770001", "CANARINHO"];
const usinas = [["Usina", "Distribuidora", "Contratada", "Gerada média", "Telefone"]];
const ucs = [["Nº instalação", "Apelido", "Usina", "Rateio atual", "Saldo", "Consumo compensável", "Titular", "CPF/CNPJ", "E-mail", "Endereço", "Responsável", "CPF do responsável"]];
for (const [i, nome] of ["UFV CANARINHO UM", "UFV CANARINHO DOIS"].entries()) {
  usinas.push([nome, "ENEL RJ", 12000, 11000, "(21) 98765-4321"]);
  for (let k = 0; k < 10; k++)
    ucs.push([`7770001${i}${k}`, `LOJA CANARINHO ${i}${k}`, nome, 10, k * 300, 1000, "ALFA S.A.", "12.345.678/0001-95", "canario@exemplo.com.br", "Travessa do Canario 9", "Maria Canario da Silva", "529.982.247-25"]);
}
ucs[4][1] = "Maria Canario da Silva"; // nome de pessoa no apelido
ucs[7][6] = "Joao Canario Pereira"; // UC de pessoa física: CPF no lugar do CNPJ
ucs[7][7] = "111.444.777-35";
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(usinas), "Usinas");
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ucs), "UCs");
const arquivo = { name: "Carteira Maria Canario da Silva.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(XLSX.write(wb, { type: "array", bookType: "xlsx" })) };

const achar = (texto, termos) => termos.filter((t) => texto.toLowerCase().includes(t.toLowerCase()));
/** Todos os textos de um .xlsx (o arquivo é compactado: não dá para procurar nos bytes). */
const textoXlsx = (bytes) => {
  const w = XLSX.read(bytes);
  return w.SheetNames.map((n) => `${n}\n${XLSX.utils.sheet_to_csv(w.Sheets[n])}`).join("\n");
};

/** Todos os textos guardados na memória da página, depois de o navegador limpar o que ninguém usa mais. */
const textosDaMemoria = async () => {
  const cdp = await ctx.newCDPSession(p), partes = [];
  cdp.on("HeapProfiler.addHeapSnapshotChunk", ({ chunk }) => partes.push(chunk));
  for (let i = 0; i < 3; i++) await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  await cdp.detach();
  return JSON.parse(partes.join("")).strings.join("\n");
};

// ---------------------------------------------------------------- uso do app
const perfil = mkdtempSync(join(tmpdir(), "rgd-lgpd-"));
const ctx = await chromium.launchPersistentContext(perfil, { headless: true, channel: process.env.CANAL || undefined, viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const pedidos = [];
ctx.on("request", (r) => pedidos.push({ url: r.url(), corpo: r.postData() || "" }));
const p = ctx.pages()[0] || (await ctx.newPage());
const erros = [];
p.on("pageerror", (e) => erros.push(e.message));
const enderecos = new Set();
p.on("framenavigated", (f) => enderecos.add(f.url()));
const ir = async (aba) => {
  await p.evaluate((h) => (location.hash = h), `#/rateio/${aba}`);
  await p.waitForTimeout(500);
  enderecos.add(p.url());
};
await p.goto(`${base}/#/rateio/visao`, { waitUntil: "domcontentloaded" });
await p.waitForSelector(".tabs", { timeout: 60_000 });
await p.waitForTimeout(800);
await p.setInputFiles("#fileInput", arquivo);
await p.waitForTimeout(2500);
conferir((await p.textContent("#dataBadge")).trim() === "Importado", "planilha importada", (await p.textContent("#toast")).trim());

// 1) tela: nenhum dado pessoal, em nenhuma aba
const naTela = new Set();
for (const aba of ["visao", "vigente", "usinas", "analise", "projecao", "agressoras", "previsao", "concessoes", "validacao", "duplicados", "dados"]) {
  await ir(aba);
  achar(await p.content(), PESSOAL).forEach((t) => naTela.add(`${t} em ${aba}`));
}
await ir("usinas");
await p.click("#content tr[data-usina]");
await p.waitForTimeout(500);
enderecos.add(p.url());
achar(await p.content(), PESSOAL).forEach((t) => naTela.add(`${t} na usina`));
await p.fill("#buscaQ", "7770001");
await p.waitForTimeout(400);
achar(await p.content(), PESSOAL).forEach((t) => naTela.add(`${t} na busca`));
await ir("analise");
await p.fill("#fQ", "CANARINHO 03").catch(() => {});
await p.waitForTimeout(500);
conferir(!naTela.size, "tela sem dado pessoal (11 abas, usina e busca)", [...naTela].slice(0, 4).join(" · "));

// 2) auditoria: diz o que descartou e aponta a UC de pessoa física
await ir("validacao");
const validacao = await p.innerText("#content");
conferir(/LGPD/.test(validacao), "auditoria LGPD aparece na Validação");
conferir(/pessoa física/i.test(validacao) && /linha 8/.test(validacao), "UC de pessoa física apontada (linha 8) e fora do cálculo");
conferir(["CPF/CNPJ", "E-mail", "Endereço", "Responsável"].every((t) => validacao.includes(t)), "colunas com dado pessoal listadas como descartadas");

// 3) exportações: a pessoa guarda o que quiser, sem dado pessoal
const nosArquivos = new Set();
for (const tipo of ["planilha", "distribuidora", "json"]) {
  await p.click("#btnExportar");
  const [d] = await Promise.all([p.waitForEvent("download", { timeout: 30_000 }), p.click(`[data-exp="${tipo}"]`)]);
  const bytes = readFileSync(await d.path());
  const texto = tipo === "json" ? bytes.toString("utf8") : textoXlsx(bytes);
  achar(texto, PESSOAL).forEach((t) => nosArquivos.add(`${t} em ${tipo}`));
  if (!achar(texto, ["7770001"]).length) nosArquivos.add(`${tipo} saiu sem as UCs`);
}
conferir(!nosArquivos.size, "Excel, lista da distribuidora e JSON sem dado pessoal", [...nosArquivos].slice(0, 4).join(" · "));

// 4) Salvar não grava planilha importada
p.on("dialog", (d) => d.accept());
await p.click("#btnSalvar", { force: true }).catch(() => {});
await p.waitForTimeout(800);
const guardado = await p.evaluate(async () => {
  const partes = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), document.cookie, JSON.stringify(history.state)];
  for (const { name } of (await indexedDB.databases?.()) || []) partes.push(`IndexedDB ${name}`);
  for (const c of await caches.keys()) partes.push(`cache ${c}`, ...(await (await caches.open(c)).keys()).map((r) => r.url));
  return partes.join("\n");
});
const noArmazenamento = achar(guardado, [...PESSOAL, ...CARTEIRA]);
conferir(!noArmazenamento.length, "nada no armazenamento do navegador, nem depois de clicar em Salvar", noArmazenamento.join(" · "));

// 5) rede: só o próprio computador, e nenhum pedido leva dado da planilha
const fora = pedidos.filter((r) => /^https?:/.test(r.url) && new URL(r.url).origin !== base).map((r) => r.url);
conferir(!fora.length, `nenhum pedido para fora do computador (${pedidos.length} pedidos)`, fora.slice(0, 3).join(" · "));
const nosPedidos = pedidos.filter((r) => achar(decodeURIComponent(r.url) + r.corpo, [...PESSOAL, ...CARTEIRA]).length).map((r) => r.url);
conferir(!nosPedidos.length, "nenhum pedido leva dado da planilha", nosPedidos.slice(0, 3).join(" · "));
const tentativas = await p.evaluate(async () => {
  const barrados = [];
  document.addEventListener("securitypolicyviolation", (e) => barrados.push(e.effectiveDirective));
  await fetch("https://example.com/?teste=1").catch(() => {});
  new Image().src = "https://example.com/teste.png";
  navigator.sendBeacon("https://example.com/teste", "x");
  await new Promise((ok) => setTimeout(ok, 500));
  return barrados;
});
conferir(tentativas.includes("connect-src") && tentativas.includes("img-src"), "o navegador barra envio para fora (política de segurança da página)", `barrados: ${tentativas.join(", ") || "nenhum"}`);

// 6) endereço (vai para o histórico do navegador)
const noEndereco = [...enderecos].filter((u) => achar(decodeURIComponent(u), [...PESSOAL, ...CARTEIRA]).length);
conferir(!noEndereco.length, "endereço da página sem dado da planilha", noEndereco.slice(0, 2).join(" · "));

// 7) memória: nada pessoal com a planilha aberta; nada da planilha depois de "Apagar agora"
await p.evaluate(() => localStorage.setItem("controle-do-teste", "MARCADOR-QUE-DEVE-APARECER-NO-DISCO"));
const aberta = await textosDaMemoria();
conferir(achar(aberta, CARTEIRA).length === CARTEIRA.length, "controle: a busca na memória enxerga a planilha aberta");
conferir(!achar(aberta, PESSOAL).length, "memória da página sem dado pessoal, com a planilha aberta", achar(aberta, PESSOAL).join(" · "));
await ir("validacao");
await p.click("#btnApagar");
await p.waitForFunction(() => /^Foto/.test(document.querySelector("#dataBadge")?.textContent || ""), null, { timeout: 60_000 });
await p.waitForTimeout(1500);
const apagada = achar(await textosDaMemoria(), [...PESSOAL, ...CARTEIRA]);
conferir(!apagada.length, "Apagar agora tira a planilha inteira da memória", apagada.join(" · "));
conferir(!erros.length, "nenhum erro de script", erros.slice(0, 2).join(" · "));
await p.waitForTimeout(6000); // o navegador grava o armazenamento e o histórico em intervalos
await ctx.close();

// 8) disco: procura nos arquivos do perfil do navegador, já fechado
const noDisco = new Map();
let arquivos = 0;
let controle = false;
(function varrer(pasta) {
  for (const nome of readdirSync(pasta)) {
    const c = join(pasta, nome);
    let s;
    try { s = statSync(c); } catch { continue; }
    if (s.isDirectory()) { varrer(c); continue; }
    let bytes;
    try { bytes = readFileSync(c); } catch { continue; }
    arquivos++;
    const textos = [bytes.toString("latin1"), bytes.toString("utf16le"), bytes.subarray(1).toString("utf16le")];
    if (textos.some((t) => t.includes("MARCADOR-QUE-DEVE-APARECER-NO-DISCO"))) controle = true;
    for (const t of textos) achar(t, [...PESSOAL, ...CARTEIRA]).forEach((x) => noDisco.set(`${x} em ${c.slice(perfil.length + 1)}`, 1));
  }
})(perfil);
conferir(controle, "controle: a busca no disco enxerga o que o navegador grava");
conferir(!noDisco.size, `nada nos ${arquivos} arquivos do perfil do navegador`, [...noDisco.keys()].slice(0, 6).join(" · "));
rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });

console.log(falhas ? `\n${falhas} falha(s)` : "\nLGPD: tudo certo");
process.exit(falhas ? 1 : 0);
