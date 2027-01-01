/**
 * Prova de que a planilha importada não deixa rastro. Usa o app inteiro com dado pessoal FALSO (CPF, e-mail,
 * telefone, nomes), numa janela InPrivate como a que o RateioGD.exe abre, e depois vasculha a tela, os arquivos exportados,
 * a memória da página, a rede, o endereço, o armazenamento e os arquivos do perfil do navegador no disco. Uma janela comum,
 * no fim, serve de controle. Roda a cada versão, no Windows, com o RateioGD.exe aberto.
 *
 *   node desktop/teste-lgpd.mjs [http://127.0.0.1:47391]
 *   CANAL=msedge usa o Edge instalado, NAVEGADOR=caminho usa outro executável; PLAYWRIGHT=caminho escolhe o pacote do Playwright.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { achar, rastro } from "./rastro.mjs";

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
const PESSOAL = ["529.982.247-25", "52998224725", "111.444.777-35", "11144477735", "canario@exemplo.com.br", "98765-4321", "98765 4321", "529 982 247 25", "Maria Canario da Silva", "Joao Canario Pereira", "PEREIRA, JOAO CANARIO", "Travessa do Canario"];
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
ucs[6][1] = "PEREIRA, JOAO CANARIO"; // com o sobrenome na frente
ucs[8][1] = "LOJA 21 98765 4321"; // telefone e CPF escritos com espaço
ucs[9][1] = "LOJA 529 982 247 25";
ucs[5][0] = "7770001.000.000-04 Maria Canario da Silva"; // nome junto da instalação: fica só o número
ucs[7][6] = "Joao Canario Pereira"; // UC de pessoa física: CPF no lugar do CNPJ
ucs[7][7] = "111.444.777-35";
const excel = (name, abas) => {
  const wb = XLSX.utils.book_new();
  for (const [aba, linhas] of Object.entries(abas)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(linhas), aba);
  return { name, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(XLSX.write(wb, { type: "array", bookType: "xlsx" })) };
};
const arquivo = excel("Carteira Maria Canario da Silva.xlsx", { Usinas: usinas, UCs: ucs });
/** Base de faturas do mês, de onde saem as UCs novas: uma de empresa, duas com dado pessoal no apelido e uma de pessoa física. */
const faturas = excel("Faturas Joao Canario Pereira.xlsx", { Planilha1: [
  ["UC", "Endereço ID", "Concessionária", "Mês de Referência", "Classe Tarifária", "kWh Total", "Razão Social", "CPF/CNPJ", "E-mail", "Endereço", "Telefone"],
  ...[["LOJA CANARINHO NOVA"], ["Maria Canario da Silva"], ["LOJA 21 98765 4321"], ["CASA", "Joao Canario Pereira", "111.444.777-35"]].map(([apelido, titular = "ALFA S.A.", doc = "12.345.678/0001-95"], k) =>
    [`77700019${k}`, apelido, "ENEL RJ", "11/2026", "Trifásico", 1100, titular, doc, "canario@exemplo.com.br", "Travessa do Canario 9", "(21) 98765-4321"]),
] });
/** Export da base como sai de lá: só as UCs, em texto do Windows, com cabeçalho em cima. */
const exportBase = {
  name: "Export Maria Canario da Silva.csv", mimeType: "text/csv", buffer: Buffer.from([
    "Unidade Rateio GD emitido por canario@exemplo.com.br", "",
    "Nome da Usina;ID da Unidade;N° de Instalação;Apelido da Unidade;Subgrupo;% do Rateio;Saldo kWh;Consumo Compensável kWh;Telefone",
    "#1 - ALFA ENEL RJ UFV CANARINHO UM;1;77700010;LOJA CANARINHO;B3;60,00;1.200,00;900,00;(21) 98765-4321",
    "#1 - ALFA ENEL RJ UFV CANARINHO UM;2;77700011;Maria Canario da Silva;B3;40,00;0,00;700,00;",
    "#2 - Joao Canario Pereira;3;77700012;529.982.247-25;B3;100,00;0,00;500,00;",
  ].join("\r\n"), "latin1"),
};

/** Todos os textos de um .xlsx (o arquivo é compactado: não dá para procurar nos bytes). */
const textoXlsx = (bytes) => {
  const w = XLSX.read(bytes);
  return w.SheetNames.map((n) => `${n}\n${XLSX.utils.sheet_to_csv(w.Sheets[n])}`).join("\n");
};
/** Tudo o que há dentro de um .zip, com o nome de cada arquivo; as planilhas e os e-mails em Word dentro dele também são abertos, com as propriedades. */
const textoZip = (bytes) => {
  const z = XLSX.CFB.read(bytes, { type: "buffer" });
  return z.FullPaths.map((nome, i) => {
    const dentro = Buffer.from(z.FileIndex[i].content || []);
    return `${nome}\n${/\.(xlsx|docx)$/.test(nome) ? textoZip(dentro) : dentro.toString("utf8")}`;
  }).join("\n");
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
/** Tudo o que o navegador inteiro acessa, inclusive o que ele chama por conta própria. */
const registro = (pasta) => `${pasta}.rede.json`;
const abrir = (pasta, ...args) => {
  const navegador = process.env.NAVEGADOR ? { executablePath: process.env.NAVEGADOR } : { channel: process.env.CANAL || "chromium" };
  return chromium.launchPersistentContext(pasta, { headless: true, ...navegador, viewport: { width: 1440, height: 900 }, args: [`--log-net-log=${registro(pasta)}`, ...args] });
};
/** Procura nos arquivos do perfil do navegador, já fechado, e apaga o perfil. */
const noDisco = (pasta, termos) => {
  const r = rastro(pasta, termos);
  rmSync(pasta, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return r;
};
/** Corretor e tradutor on-line do navegador mandam para a nuvem o texto da tela e o que se digita: não podem ser chamados. */
const conferirNuvem = (pasta, janela) => {
  const enderecos = [...new Set([...readFileSync(registro(pasta), "utf8").matchAll(/"url":"(https?:[^"]+)"/g)].map((m) => m[1]))];
  rmSync(registro(pasta), { force: true });
  conferir(enderecos.some((u) => u.startsWith(base)), `controle: o registro de rede enxerga os pedidos da página (${janela})`);
  const paraNuvem = enderecos.filter((u) => /editor\.svc|writingassistance|translat|spell/i.test(u) || achar(decodeURIComponent(u), [...PESSOAL, ...CARTEIRA]).length);
  conferir(!paraNuvem.length, `corretor e tradutor on-line do navegador não são chamados (${janela})`, paraNuvem.map((u) => u.slice(0, 80)).slice(0, 3).join(" · "));
};
const perfil = mkdtempSync(join(tmpdir(), "rgd-lgpd-"));
const ctx = await abrir(perfil, "--inprivate", "--incognito");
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

// 0) export da base, só com as UCs: o app pede os dados das usinas e monta a planilha delas, tudo sem dado pessoal
// o Playwright não acompanha download em janela InPrivate: pega o arquivo no momento em que a página o entrega
await p.evaluate(() => {
  const criar = URL.createObjectURL;
  URL.createObjectURL = (b) => ((window.exportado = b), criar.call(URL, b));
});
const baixar = async (...botoes) => {
  for (const b of botoes) await p.click(b);
  await p.waitForFunction(() => window.exportado, null, { timeout: 30_000 });
  return Buffer.from(await p.evaluate(async () => {
    const b = new Uint8Array(await window.exportado.arrayBuffer());
    window.exportado = null;
    return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  }), "hex");
};
// título desconhecido: o app oferece as colunas do arquivo, com um número de exemplo, e nem o CPF que está nelas nem o nome aparecem
const [titulos, ...linhas] = ucs, codigo = (i) => (i ? 52998224725 : "Maria Canario da Silva");
await p.setInputFiles("#fileInput", excel("carteira.xlsx", { Usinas: usinas, UCs: [["Matrícula", ...titulos.slice(1), "Código"], ...linhas.map((l, i) => [...l, codigo(i)])] }));
await p.waitForSelector("#recusaModal select", { timeout: 30_000 });
const opcoes = await p.$$eval("#recusaModal option", (o) => o.map((x) => x.textContent)), nasOpcoes = achar((await p.content()) + (await textosDaMemoria()), PESSOAL);
conferir(opcoes.join() === "Escolha…,Matrícula,Código" && !nasOpcoes.length, "coluna a escolher: opções sem dado pessoal, nem na memória", [...opcoes, ...nasOpcoes].join(" · "));
await p.click("#recusaFechar");
await p.setInputFiles("#fileInput", exportBase);
await p.waitForSelector("#recusaModal.open", { timeout: 30_000 });
const aviso = await p.innerText("#recusaModal");
conferir(/Faltam os dados das usinas/.test(aviso) && /CANARINHO UM/.test(aviso) && /1 usina fica de fora/.test(aviso), "export da base: pede os dados das usinas", aviso.slice(0, 120));
const montada = textoXlsx(await baixar("#recusaModal .recusa-acoes .primary"));
const noAviso = achar((await p.content()) + montada, PESSOAL);
conferir(!noAviso.length && /CANARINHO UM/.test(montada), "aviso e planilha das usinas sem dado pessoal", noAviso.join(" · "));
const esperando = achar(await textosDaMemoria(), [...PESSOAL, "7770001", "CANARINHO UM"]);
conferir(esperando.join() === "CANARINHO UM", "enquanto espera as usinas, só o nome delas na memória: nenhuma UC nem dado pessoal", esperando.join(" · "));
await p.setInputFiles("#fileInput", excel("Usinas Joao Canario Pereira.xlsx", { Usinas: [["Usina", "Contratada", "Gerada média"], ["ALFA ENEL RJ UFV CANARINHO UM", 2000, 1800]] }));
await p.waitForFunction(() => document.querySelector("#dataBadge")?.textContent.trim() === "Importado", null, { timeout: 30_000 }).catch(() => {});
await ir("validacao");
const juntos = await p.content();
conferir(/usina com nome de pessoa: 1 UC/.test(juntos) && !achar(juntos, PESSOAL).length, "export e usinas juntos: calcula, e a usina com nome de pessoa fica de fora", achar(juntos, PESSOAL).join(" · "));
await ir("vigente");
const foto = await p.innerText("#content"), naFoto = achar((await p.content()) + (await baixar("#btnExportar", '[data-exp="json"]')).toString("utf8"), PESSOAL);
conferir(/usina com nome de pessoa/.test(foto) && /CANARINHO UM/.test(foto) && !naFoto.length, "foto vigente e JSON: a usina com nome de pessoa aparece sem o nome", naFoto.join(" · "));

await p.setInputFiles("#fileInput", [arquivo, faturas]);
await p.waitForTimeout(2500);
const toast = (await p.textContent("#toast")).trim();
conferir((await p.textContent("#dataBadge")).trim() === "Importado" && /2 usinas, 22 linhas/.test(toast), "planilha importada, com 3 UCs novas da base de faturas", toast);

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
await p.fill("#fQ", "CANARINHO 03");
await p.press("#fQ", "Tab"); // sai do campo antes de o filtro rodar: não pode perder o que foi digitado
await p.waitForTimeout(500);
conferir((await p.locator("#gridWrap tbody tr").count()) === 1, "busca por UC filtra a tabela", await p.innerText("#pager"));
await p.selectOption("#fUsina", { label: "UFV CANARINHO UM" });
await p.click("#fQ");
await p.keyboard.type(" 7770001", { delay: 20 });
await p.press("#fQ", "Enter");
await p.waitForTimeout(500);
await p.evaluate(() => (location.hash = "#/home"));
await p.waitForSelector("#buscaModulo");
await p.click("#buscaModulo");
await p.keyboard.type("CANARINHO", { delay: 20 });
await p.press("#buscaModulo", "Enter");
await p.waitForTimeout(500);
conferir(!naTela.size, "tela sem dado pessoal (11 abas, usina e busca)", [...naTela].slice(0, 4).join(" · "));

// 2) auditoria: diz o que descartou e aponta a UC de pessoa física
await ir("validacao");
const validacao = await p.innerText("#content");
conferir(/LGPD/.test(validacao), "auditoria LGPD aparece na Validação");
conferir(/pessoa física/i.test(validacao) && /linha 8/.test(validacao), "UC de pessoa física apontada (linha 8) e fora do cálculo");
conferir(["CPF/CNPJ", "E-mail", "Endereço", "Responsável"].every((t) => validacao.includes(t)), "colunas com dado pessoal listadas como descartadas");
conferir(/3 de 4 UCs podem entrar; fora, 1 de pessoa física/.test(validacao), "base de faturas: a UC de pessoa física não entra, só é contada");

// 3) exportações: a pessoa guarda o que quiser, sem dado pessoal
const nosArquivos = new Set();
for (const [tipo, ler] of Object.entries({ pacote: textoZip, planilha: textoXlsx, distribuidora: textoXlsx, json: String })) {
  const texto = ler(await baixar("#btnExportar", `[data-exp="${tipo}"]`));
  achar(texto, PESSOAL).forEach((t) => nosArquivos.add(`${t} em ${tipo}`));
  if (!achar(texto, ["7770001"]).length) nosArquivos.add(`${tipo} saiu sem as UCs`);
  if (tipo === "pacote" && !["UFV CANARINHO UM - rateio", "UFV CANARINHO DOIS - rateio", "- e-mail 20", "Controle do rateio", "Assunto: Novo rateio GD"].every((t) => texto.includes(t))) nosArquivos.add("faltou planilha ou e-mail no pacote");
}
conferir(!nosArquivos.size, "pacote do mês (planilhas e e-mails), planilha única, lista da distribuidora e JSON sem dado pessoal", [...nosArquivos].slice(0, 4).join(" · "));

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

// 8) disco: na janela InPrivate não fica nada, nem o endereço do aplicativo
const endereco = new URL(base).host;
const inprivate = noDisco(perfil, [...PESSOAL, ...CARTEIRA, endereco]);
conferir(!inprivate.achados.length, `nada nos ${inprivate.arquivos} arquivos do perfil do navegador, nem o endereço do aplicativo`, inprivate.achados.slice(0, 6).join(" · "));

conferirNuvem(perfil, "InPrivate");

// 9) janela comum (o site, ou empresa que bloqueia o InPrivate): serve de controle, porque nela o navegador grava e o corretor on-line atua
const marcador = "MARCADOR-QUE-DEVE-APARECER-NO-DISCO";
const frase = "CANARINHO nao exite aqui"; // com erro: o corretor não liga para uma palavra só
const comum = mkdtempSync(join(tmpdir(), "rgd-comum-"));
const ctx2 = await abrir(comum);
const q = ctx2.pages()[0] || (await ctx2.newPage());
await q.goto(`${base}/#/rateio/analise`, { waitUntil: "domcontentloaded" });
await q.waitForSelector("#fQ", { timeout: 60_000 });
await q.evaluate((m) => localStorage.setItem("controle-do-teste", m), marcador);
await q.waitForTimeout(3000);
await q.click("#fQ");
await q.keyboard.type(frase, { delay: 20 });
await q.press("#fQ", "Tab");
const semCursor = await q.inputValue("#fQ");
await q.click("#fQ");
conferir(semCursor === "" && (await q.inputValue("#fQ")) === frase, "a busca esvazia o campo quando o cursor sai (o Edge o guardaria no disco) e devolve o texto quando volta");
await q.keyboard.type(" mesmo", { delay: 20 });
await q.waitForTimeout(6000);
await ctx2.close();
const gravado = noDisco(comum, [endereco, marcador]).achados.join(" · ");
conferir(gravado.includes(endereco) && gravado.includes(marcador), "controle: a busca no disco enxerga o que a janela comum grava");
conferirNuvem(comum, "janela comum");

console.log(falhas ? `\n${falhas} falha(s)` : "\nLGPD: tudo certo");
process.exit(falhas ? 1 : 0);
