/**
 * O navegador abre várias conexões de uma vez para baixar a página e as deixa abertas: todas precisam de resposta na hora.
 * Uma sem resposta deixa o aplicativo parado em "Carregando…". E pedido malfeito não pode derrubar o aplicativo.
 * Roda a cada versão, no Windows, com o RateioGD.exe aberto.
 *
 *   node desktop/teste-servidor.mjs [porta]
 */
import { connect } from "node:net";

const porta = Number(process.argv[2]) || 47391;
/** Conexões ao mesmo tempo: o navegador usa 6; uma a mais por rodada, para chegarem sempre mais do que na anterior. */
const DE = 6;
const ATE = 60;
const ARQUIVO = "/rateio-gd/planilha.js";

/** Abre a conexão, faz o pedido e diz se o arquivo veio inteiro. A conexão continua aberta. */
const pedir = (caminho = ARQUIVO) => {
  const conexao = connect(porta, "127.0.0.1");
  const veio = new Promise((ok) => {
    let recebido = "";
    const prazo = setTimeout(() => ok(false), 3000);
    const fim = (r) => (clearTimeout(prazo), ok(r));
    conexao.on("error", () => fim(false));
    conexao.setEncoding("latin1").on("data", (parte) => {
      recebido += parte;
      const [cabecalho, corpo] = recebido.split(/\r\n\r\n([^]*)/);
      const tamanho = Number(/content-length: (\d+)/i.exec(cabecalho)?.[1]);
      if (corpo !== undefined && corpo.length >= tamanho) fim(cabecalho.startsWith("HTTP/1.1 200") && corpo.length === tamanho);
    });
  });
  conexao.write(`GET ${caminho} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n`);
  return { conexao, veio };
};

const presas = [];
for (let n = DE; n <= ATE && presas.length < 5; n++) {
  const pedidos = Array.from({ length: n }, pedir);
  const faltaram = (await Promise.all(pedidos.map((p) => p.veio))).filter((ok) => !ok).length;
  if (faltaram) presas.push(`${faltaram} de ${n}`);
  pedidos.forEach((p) => p.conexao.destroy());
}
console.log(presas.length ? `FALHA conexões sem resposta: ${presas.join(", ")}` : `OK    de ${DE} a ${ATE} conexões ao mesmo tempo, todas respondidas`);

for (const caminho of ["/%", "/%2", "/%aé", "/../../Cargo.toml"]) await pedir(caminho).veio;
const segue = await pedir().veio;
console.log(segue ? "OK    pedido malfeito não derruba o aplicativo" : "FALHA pedido malfeito derrubou o aplicativo");
process.exit(presas.length || !segue ? 1 : 0);
