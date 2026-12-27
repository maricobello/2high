import { describe, expect, it } from "vitest";
import { cnpjValido, colunaPessoal, cpfValido, dadosPessoais, documento, nomeSeguro, titularPessoa } from "../public/rateio-gd/lgpd.js";
import { ErroPlanilha, lerJson, lerPlanilha } from "../public/rateio-gd/planilha.js";
import { entradaDoBanco } from "@/modules/rateio-gd/banco";
import { competenciaAnterior } from "@/modules/rateio-gd/simulado";

// Auditor LGPD da importação: o que é dado de pessoa natural não chega ao cálculo nem à tela.
// CPFs, CNPJs, nomes e telefones são fictícios (os de teste que todo mundo usa).

describe("auditor LGPD: documentos", () => {
  it("CPF: confere os dois dígitos, com ou sem pontuação", () => {
    for (const v of ["529.982.247-25", "52998224725", "111.444.777-35"]) expect(cpfValido(v)).toBe(true);
    for (const v of ["529.982.247-26", "111.111.111-11", "5299822472", ""]) expect(cpfValido(v)).toBe(false);
  });

  it("CNPJ: numérico e alfanumérico (emitido desde julho de 2026)", () => {
    for (const v of ["12.345.678/0001-95", "12345678000195", "12.ABC.345/01DE-35", "12abc34501de35"]) expect(cnpjValido(v)).toBe(true);
    for (const v of ["12.345.678/0001-96", "12.ABC.345/01DE-36", "00.000.000/0000-00", "12345678"]) expect(cnpjValido(v)).toBe(false);
  });

  it("do CNPJ fica só a raiz: filiais da mesma empresa são o mesmo titular", () => {
    expect(documento("12.345.678/0001-95")).toEqual({ tipo: "cnpj", raiz: "12345678" });
    expect(documento("12.345.678/0002-76")).toEqual({ tipo: "cnpj", raiz: "12345678" });
    expect(documento("12.ABC.345/01DE-35")).toEqual({ tipo: "cnpj", raiz: "12ABC345" });
    expect(documento("12345678")).toEqual({ tipo: "cnpj", raiz: "12345678" });
    expect(documento("12.345.678")).toEqual({ tipo: "cnpj", raiz: "12345678" });
    expect(documento("12ABC345")).toEqual({ tipo: "cnpj", raiz: "12ABC345" });
    expect(documento("ALFA S.A. - CNPJ 12.345.678/0001-95")).toEqual({ tipo: "cnpj", raiz: "12345678" });
  });

  it("o Excel come o zero à esquerda: CNPJ, raiz e CPF guardados como número são reconhecidos", () => {
    expect(documento(2345678000131)).toEqual({ tipo: "cnpj", raiz: "02345678" });
    expect(documento(2345678)).toEqual({ tipo: "cnpj", raiz: "02345678" });
    expect(documento(1234567890)).toEqual({ tipo: "cpf" }); // 012.345.678-90
  });

  it("CPF inteiro ou mascarado é pessoa física; nome, vazio e código não são documento", () => {
    for (const v of ["529.982.247-25", 52998224725, "***.982.247-**", "529.982.247-00", "Fulano 529.982.247-25"]) expect(documento(v)).toEqual({ tipo: "cpf" });
    for (const v of ["ALFA S.A.", "", "-", 0, "isento", "UC 12"]) expect(documento(v)).toBeNull();
  });

  it("CPF com zeros até 14 dígitos (exportação de sistema) não passa por CNPJ", () => {
    expect(documento("00052998224725")).toEqual({ tipo: "cpf" });
    expect(documento("00012345000165")).toEqual({ tipo: "cnpj", raiz: "00012345" });
    expect(documento("00.012.345/0001-65")).toEqual({ tipo: "cnpj", raiz: "00012345" });
  });

  it("número sem pontuação no meio do texto também conta", () => {
    for (const v of ["CPF 52998224725", "Fulano 52998224725", "CPF: 529982247-25"]) expect(documento(v)).toEqual({ tipo: "cpf" });
    expect(documento("ALFA S.A. 12345678000195")).toEqual({ tipo: "cnpj", raiz: "12345678" });
  });

  it("CNPJ e CPF na mesma célula: o titular é a empresa", () => {
    expect(documento("ALFA S.A. 12.345.678/0001-95 (resp. 529.982.247-25)")).toEqual({ tipo: "cnpj", raiz: "12345678" });
    expect(documento("Resp. 529.982.247-25, ALFA S.A. 12345678000195")).toEqual({ tipo: "cnpj", raiz: "12345678" });
  });

  it("campo preenchido só com zeros não confere ninguém", () => {
    for (const v of ["00.000.000/0000-00", "00000000000000", "000.000.000-00", "00000000000"]) expect(documento(v)).toBeNull();
  });
});

describe("auditor LGPD: dado pessoal em texto", () => {
  it.each([
    ["CPF 529.982.247-25", "CPF"],
    ["loja centro 529.982.247-25", "CPF"],
    ["cpf: 52998224725", "CPF"],
    ["fulano@exemplo.com.br", "e-mail"],
    ["(21) 98765-4321", "telefone"],
    ["Loja 2 - 21 98765-4321", "telefone"],
    ["98765-4321", "telefone"],
    ["tel. 2345-6789", "telefone"],
    ["zap 21987654321", "telefone"],
    ["Cel.: 21 9 8765 4321", "telefone"],
    ["(21) 9 8765-4321", "telefone"],
    ["(021) 98765.4321", "telefone"],
    ["Loja 2 21 98765 4321", "telefone"],
    ["21 987654321", "telefone"],
    ["21-98765-4321", "telefone"],
    ["21.98765.4321", "telefone"],
    ["21 9 8765-4321", "telefone"],
    ["21 2345-6789", "telefone"], // fixo
    ["+5521987654321", "telefone"],
    ["55 21 98765-4321", "telefone"],
    ["98765 4321", "telefone"],
    ["9 8765-4321", "telefone"],
    ["529982247-25", "CPF"],
    ["529 982 247 25", "CPF"],
    ["529.982.247/25", "CPF"],
    ["529.982.24725", "CPF"],
    ["CPF/MF 52998224725", "CPF"],
    ["CPF do dono: 111.111.111-11", "CPF"], // com a palavra, nem precisa fechar o dígito
    ["RG 12.345.678-9", "documento"],
    ["cnh nº 12345678901", "documento"],
    ["fulano@exemplo", "e-mail"],
  ])("%s → %s", (texto, tipo) => {
    expect(dadosPessoais(texto)).toEqual([tipo]);
  });

  it.each([
    "21.736.015-01", // instalação
    "532.554.042-98", // instalação que parece CPF, mas os dígitos não fecham
    "2.532.554.042-98",
    "2.529.982.247-25", // CPF válido só como pedaço de um número maior
    "52998224725", // onze dígitos soltos: pode ser instalação; só com a palavra CPF
    "Loja 1234-5678",
    "Loja 2345-6789", // sem DDD, quatro e quatro também é código
    "35 12345678",
    "12 3456 7890",
    "2026 1234 5678",
    "20 98765 4321", // 20 não é DDD
    "21987654321", // onze dígitos juntos: pode ser instalação
    "medidor 98765-4321-0",
    "1.529.982.247-25",
    "529982247-26", // o dígito não fecha
    "12.345.678/0001-95", // CNPJ
    "LOJA RG 1234",
    "LOJA @ CENTRO",
    "-22.98765 -43.21043",
    "export 20261127 143055",
    "01/12/2026",
    "jan–nov/26",
    "20040-002",
    "ALF110_UFV - Chapada Viva 4 (0,50%)",
  ])("não é dado pessoal: %s", (texto) => {
    expect(dadosPessoais(texto, { nome: true })).toEqual([]);
  });

  it.each([
    "Maria Aparecida da Silva",
    "JOSE CARLOS PEREIRA",
    "João Souza",
    "MARIA A SILVA",
    "Dra. Ana Paula Ferreira",
    "Casa da Maria Souza Santos",
    "José Carlos Pereira 02",
    "Contato: Ana",
    "resp. João",
    "falar c/ João",
    "prop. Maria",
    "Carlos de Oliveira Júnior",
    "SOUZA, JOAO", // sobrenome na frente
    "Silva, Maria Aparecida da",
    "ALVES,FRANCISCO",
    "Canário, João Carlos",
    "Loja 3, Souza, João",
  ])("parece nome de pessoa: %s", (texto) => {
    expect(dadosPessoais(texto, { nome: true })).toEqual(["nome"]);
    expect(dadosPessoais(texto)).toEqual([]); // nome só é procurado onde ele costuma aparecer
  });

  it.each([
    "João Pessoa",
    "Miguel Pereira",
    "João Pessoa Centro",
    "Luís Eduardo Magalhães",
    "Vera Cruz",
    "São José dos Campos",
    "Santa Maria Madalena",
    "Rua Maria José da Silva 120",
    "Av. Carlos Pereira",
    "Loja Carlos Gomes",
    "Escola Municipal José Carlos Pereira",
    "Shopping Santa Maria",
    "UFV Santa Rita 2",
    "Vila Nova",
    "Bela Vista",
    "Matriz",
    "ALFA S.A.",
    "Condomínio Ana Paula Ferreira",
    "Santos, SP",
    "Barra, Rio de Janeiro",
    "Campinas, José Bonifácio", // cidade, lugar com nome de pessoa
    "Loja Centro, Souza",
    "Rua Souza, Maria da Graça",
    "UFV Oliveira, Carlos Chagas",
  ])("lugar ou empresa, não pessoa: %s", (texto) => {
    expect(dadosPessoais(texto, { nome: true })).toEqual([]);
  });
});

describe("auditor LGPD: titular", () => {
  it.each(["José Carlos Pereira", "Francisco Alves", "Maria Xanadu", "Sr. João Souza", "Espólio de João Souza", "SOUZA, JOAO", "Oliveira Santos, José", "SILVA, Sr. JOAO"])("pessoa: %s", (t) => {
    expect(titularPessoa(t)).toBe(true);
  });
  it.each(["ALFA S.A.", "Marisa Lojas S/A", "Marisa S A", "José Carlos Pereira ME", "Helena Comércio de Alimentos Ltda", "Hospital Carlos Chagas", "Matriz", "João", "", "Marcia Presentes", "Ricardo Calçados", "Souza, Pereira Advogados", "Silva & Filhos, Ltda", "Comercial Souza, João e Cia", "Souza, João Ltda", "ALFA, Vitória"])("empresa ou sem como saber: %s", (t) => {
    expect(titularPessoa(t)).toBe(false);
  });
});

describe("auditor LGPD: títulos de coluna", () => {
  it.each(["CPF", "CPF/CNPJ", "RG", "E-mail", "Email do gestor", "Telefone", "Celular", "Contato", "Endereço", "CEP", "Bairro", "Titular", "Nome do titular", "Responsável", "Locador", "Data de nascimento", "Chave Pix"])("pessoal: %s", (t) => {
    expect(colunaPessoal(t)).toBe(true);
  });
  it.each(["Instalação", "Saldo", "Subgrupo", "Município", "UF", "Observação", "Data da leitura", "Medidor", "Contratada", "Demanda contratada", "Unidade consumidora", "Categoria", "Percentual"])("não pessoal: %s", (t) => {
    expect(colunaPessoal(t)).toBe(false);
  });
});

// ---------------------------------------------------------------- planilha inteira
type Celula = string | number | boolean;
type Aba = Celula[][];
const COMP = "2026-11";
const CNPJ = "12.345.678/0001-95";
const usinas = (): Aba => [
  ["id", "nome", "distribuidora", "contratada", "gerada media"],
  [101, "Usina Um", "ENEL RJ", 1000, 900],
  [102, "Usina Dois", "LIGHT", 2000, 1800],
];
const ucs = (): Aba => [
  ["instalacao", "usina", "rateio atual", "saldo", "consumo compensavel"],
  ["11.111-1", 101, 60, 5000, 400],
  ["22.222-2", 101, 40, 0, 300],
  ["33.333-3", 102, 70, 0, 900],
  ["44.444-4", 102, 30, 0, 500],
];
const com = (aba: Aba, titulo: string, valores: Celula[]): Aba => aba.map((l, i) => [...l, i === 0 ? titulo : (valores[i - 1] ?? "")]);
const ler = (u: Aba = usinas(), c: Aba = ucs()) => lerPlanilha([{ nome: "carteira.xlsx", abas: [{ nome: "Usinas", matriz: u }, { nome: "UCs", matriz: c }] }], COMP);
type Lida = ReturnType<typeof ler>;
const item = (r: Lida, codigo: string) => r.conferencia.find((c) => c.codigo === codigo);

describe("auditor LGPD: planilha", () => {
  it("coluna com dado pessoal é descartada e listada; o resto do que não é usado segue como informação", () => {
    let c = com(ucs(), "E-mail", ["fulano@exemplo.com.br"]);
    c = com(c, "Endereço", ["Travessa do Teste 9"]);
    c = com(c, "Medidor", ["M-1"]);
    const r = ler(com(usinas(), "Telefone", ["(21) 98765-4321"]), c);
    expect(item(r, "L02")).toMatchObject({ severidade: "info", detalhe: expect.stringMatching(/Usinas: Telefone.*UCs: E-mail, Endereço/) });
    expect(item(r, "P07")?.detalhe).toBe("UCs: Medidor");
    expect(JSON.stringify(r)).not.toMatch(/fulano|Travessa|98765/);
  });

  it("dado pessoal no apelido é ocultado, com a coluna, a linha e o motivo", () => {
    const r = ler(usinas(), com(ucs(), "Apelido", ["Loja 1", "Maria Aparecida da Silva", "Loja 3 fulano@exemplo.com.br", "João Pessoa Centro"]));
    expect(r.ucs.map((u) => u.apelido)).toEqual(["Loja 1", "", "", "João Pessoa Centro"]);
    expect(item(r, "L03")).toMatchObject({ severidade: "alerta", detalhe: expect.stringMatching(/UCs, Apelido: linhas 3, 4 \(nome, e-mail\)/) });
    expect(JSON.stringify(r)).not.toMatch(/Maria|fulano/);
  });

  it("coluna em que muita célula parece nome de pessoa sai inteira", () => {
    const linhas = Array.from({ length: 10 }, (_, i): Celula[] => [`1${i}.000-0`, 101, 10, 0, 100]);
    const nomes = ["Maria da Silva", "José Pereira", "Ana Souza", "Zulbrano Xanadu", "Loja 5", "Loja 6", "Loja 7", "Loja 8", "Loja 9", "Loja 10"];
    const r = ler(usinas(), com([ucs()[0], ...linhas], "Nome", nomes));
    expect(r.ucs.every((u) => u.apelido === "")).toBe(true);
    expect(item(r, "L03")?.detalhe).toMatch(/UCs, Nome: coluna inteira \(3 de 10 parecem nome de pessoa\)/);
  });

  it("nome de pessoa na usina vira um nome neutro e as UCs continuam ligadas a ela", () => {
    const u = usinas().map((l, i) => (i === 1 ? ["", "Maria Aparecida da Silva", ...l.slice(2)] : l));
    const c = ucs().map((l) => (l[1] === 101 ? [l[0], "Maria Aparecida da Silva", ...l.slice(2)] : l));
    const r = ler(u, c);
    expect(r.usinas.map((x) => x.nome)).toEqual(["Usina 1", "Usina Dois"]);
    expect(r.ucs.filter((x) => x.usinaId === r.usinas[0].id)).toHaveLength(2);
    expect(JSON.stringify(r)).not.toMatch(/Maria/);
  });

  it("UC de pessoa física (CPF) fica fora do cálculo e bloqueia, com a linha e sem o número", () => {
    const r = ler(com(usinas(), "CNPJ", [CNPJ, CNPJ]), com(ucs(), "CPF/CNPJ", [CNPJ, "529.982.247-25", 12345678000195, "***.982.247-**"]));
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["11.111-1", "33.333-3"]);
    expect(item(r, "L01")).toMatchObject({ severidade: "erro", detalhe: "UCs: linhas 3, 5 (CPF)" });
    expect(JSON.stringify(r)).not.toMatch(/22\.222-2|44\.444-4|982/);
  });

  it("rateio em fração é convertido antes de tirar a UC de pessoa física", () => {
    const c = com(ucs().map((l, i) => (i ? [...l.slice(0, 2), Number(l[2]) / 100, ...l.slice(3)] : l)), "CPF", ["", "529.982.247-25", "", ""]);
    expect(ler(usinas(), c).ucs.map((u) => u.pctAtual)).toEqual([60, 70, 30]);
  });

  it("titular com nome de pessoa e sem CNPJ também é pessoa física; com CNPJ, é empresa", () => {
    const c = com(com(ucs(), "Titular", ["ALFA S.A.", "José Carlos Pereira", "José Carlos Pereira", "Francisco Alves"]), "CNPJ", [CNPJ, "", CNPJ, ""]);
    const r = ler(usinas(), c);
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["11.111-1", "33.333-3"]);
    expect(item(r, "L01")?.detalhe).toBe("UCs: linhas 3, 5 (nome no titular)");
    expect(JSON.stringify(r)).not.toMatch(/Pereira|Francisco/);
  });

  it("a UC tem um titular só: se uma linha mostra que é pessoa física, as outras linhas dela saem também", () => {
    const linhas = [...ucs(), ["222222", 102, 5, 0, 300], ["33333-3", 101, 5, 0, 900]];
    const r = ler(usinas(), com(linhas, "CPF/CNPJ", [CNPJ, "529.982.247-25", "", "", "", CNPJ]));
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["11.111-1", "33.333-3", "44.444-4", "33.333-3"]);
    expect(item(r, "L01")?.detalhe).toBe("UCs: linhas 3, 6 (CPF, mesma UC)");
  });

  it("linha com CNPJ não sai por causa de outra com nome de pessoa", () => {
    const r = ler(usinas(), com(com([...ucs(), ["222222", 102, 5, 0, 300]], "Titular", ["", "José Carlos Pereira", "", "", ""]), "CNPJ", ["", "", "", "", CNPJ]));
    expect(r.ucs.map((u) => [u.instalacao, u.usinaId])).toEqual([["11.111-1", "101"], ["33.333-3", "102"], ["44.444-4", "102"], ["222222", "102"]]);
  });

  it("número de instalação com cara de telefone ou CPF fica inteiro: ali é instalação", () => {
    const numeros = ["21 98765 4321", "21.98765.4322", "98765 4321", "529 982 247 25", "(21) 2345-6789"];
    const linhas = [ucs()[0], ...numeros.map((n, i) => [n, 101, 20, i, 100])];
    const r = ler(usinas(), linhas);
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["21 98765 4321", "21.98765.4322", "98765 4321", "529 982 247 25", "(21) 2345-6789"]);
    expect(item(r, "L03")).toBeUndefined();
  });

  it("cliente da UC é o titular dela", () => {
    const r = ler(usinas(), com(com(ucs(), "Cliente", ["ALFA S.A.", "José Carlos Pereira", "ALFA S.A.", ""]), "Documento do cliente", ["", "", CNPJ, "529.982.247-25"]));
    expect(r.ucs.map((u) => [u.instalacao, u.titularCnpjRaiz])).toEqual([["11.111-1", ""], ["33.333-3", "12345678"]]);
    expect(item(r, "L01")?.detalhe).toBe("UCs: linhas 3, 5 (nome no titular, CPF)");
  });

  it("com Nome e Apelido na planilha, vale o Apelido, em qualquer ordem: o Nome é descartado", () => {
    const linhas = ucs().map((l, i) => [i ? "José Carlos Pereira" : "Nome", ...l, i ? `Loja ${i}` : "Apelido"]);
    const r = ler(usinas(), linhas);
    expect(r.ucs.map((u) => u.apelido)).toEqual(["Loja 1", "Loja 2", "Loja 3", "Loja 4"]);
    expect(item(r, "L02")?.detalhe).toBe("UCs: Nome");
    expect(JSON.stringify(r)).not.toMatch(/Pereira/);
  });

  it("o documento do responsável não faz a UC ser de pessoa física", () => {
    const r = ler(usinas(), com(ucs(), "CPF do responsável", ["529.982.247-25", "529.982.247-25", "529.982.247-25", "529.982.247-25"]));
    expect(r.ucs).toHaveLength(4);
    expect(item(r, "L01")).toBeUndefined();
    expect(item(r, "L02")?.detalhe).toMatch(/CPF do responsável/);
  });

  it("usina de pessoa física sai com as UCs dela", () => {
    const r = ler(com(usinas(), "CNPJ", ["529.982.247-25", CNPJ]));
    expect(r.usinas.map((u) => u.nome)).toEqual(["Usina Dois"]);
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["33.333-3", "44.444-4"]);
    expect(item(r, "L01")?.detalhe).toBe("Usinas: linha 2 (CPF) · UCs: linhas 2, 3 (usina de pessoa física)");
  });

  it("guarda só a raiz do CNPJ, dos dois lados", () => {
    const r = ler(com(usinas(), "CNPJ", [CNPJ, 2345678000131]), com(ucs(), "CNPJ", ["12.345.678/0002-76", "12345678", "", "ALFA S.A."]));
    expect(r.usinas.map((u) => u.titularCnpjRaiz)).toEqual(["12345678", "02345678"]);
    expect(r.ucs.map((u) => u.titularCnpjRaiz)).toEqual(["12345678", "12345678", "", ""]);
    expect(JSON.stringify(r)).not.toMatch(/0001-95|0002-76/);
  });

  it("CNPJ da distribuidora não é o do titular da UC", () => {
    const r = ler(usinas(), com(ucs(), "CNPJ da distribuidora", [CNPJ, CNPJ, CNPJ, CNPJ]));
    expect(r.ucs.map((u) => u.titularCnpjRaiz)).toEqual(["", "", "", ""]);
  });

  it("planilha só com UC de pessoa física é recusada, dizendo por quê", () => {
    expect(() => ler(usinas(), com(ucs(), "CPF", Array(4).fill("529.982.247-25")))).toThrow(/pessoa física/);
    expect(() => ler(com(usinas(), "CPF", Array(2).fill("529.982.247-25")))).toThrow(/pessoa física/);
  });

  it("UC apontando para uma usina que não está na planilha: nome de pessoa não aparece", () => {
    const c = ucs();
    c[1][1] = "Maria Aparecida da Silva";
    c[2][1] = "Usina Nove";
    const r = ler(usinas(), c);
    expect(r.ucs.map((u) => u.instalacao)).toEqual(["33.333-3", "44.444-4"]);
    expect(item(r, "P11")?.detalhe).toBe("usina com nome de pessoa: 1 UC, Usina Nove: 1 UC");
    expect(JSON.stringify(r)).not.toMatch(/Maria/);
  });

  it("diz em quantas UCs o titular foi conferido como empresa", () => {
    expect(item(ler(), "L04")).toMatchObject({ severidade: "info", detalhe: expect.stringMatching(/não traz CPF nem CNPJ/) });
    expect(item(ler(usinas(), com(ucs(), "CNPJ", [CNPJ, CNPJ, CNPJ, ""])), "L04")?.detalhe).toMatch(/1 de 4 UCs/);
    const todas = ler(usinas(), com(ucs(), "CNPJ", [CNPJ, CNPJ, CNPJ, CNPJ]));
    expect(item(todas, "L04")).toBeUndefined();
    expect(item(todas, "L00")).toMatchObject({ severidade: "ok", detalhe: "titular com CNPJ: 4 UCs" });
  });

  it("resume a auditoria em números para o cartão da tela", () => {
    let c = com(ucs(), "Apelido", ["Loja 1", "Maria da Silva", "Loja 3", "Loja 4"]);
    c = com(c, "CPF/CNPJ", [CNPJ, CNPJ, CNPJ, "529.982.247-25"]);
    c = com(c, "E-mail", ["fulano@exemplo.com.br"]);
    expect(ler(usinas(), c).auditoria).toEqual({ colunas: 2, ocultos: 1, fisicas: 1, titularConferido: 3, ucs: 3 });
    expect(ler().auditoria).toEqual({ colunas: 0, ocultos: 0, fisicas: 0, titularConferido: 0, ucs: 4 });
  });

  it("o exemplo de valor inválido não expõe nome nem documento", () => {
    const c = ucs();
    c[1][3] = "ver com Maria";
    c[2][3] = "529.982.247-25";
    c[3][3] = "#N/A";
    const r = ler(usinas(), c);
    expect(item(r, "P01")?.detalhe).toBe("UCs, saldo: linhas 2, 3, 4 (#N/A)");
    expect(JSON.stringify(r)).not.toMatch(/Maria|982/);
  });

  it("instalação com nome junto fica só com o número", () => {
    const c = ucs();
    c[1][0] = "11.111-1 Maria da Silva";
    const r = ler(usinas(), c);
    expect(r.ucs[0].instalacao).toBe("11.111-1");
    expect(JSON.stringify(r)).not.toMatch(/Maria/);
  });

  it("planilha recusada não mostra dado de pessoa como se fosse título de coluna", () => {
    const semTitulos: Aba = [["Maria da Silva", "529.982.247-25", "fulano@exemplo.com.br", 10], ["José Pereira", "111.444.777-35", "", 20]];
    let erro: unknown;
    try {
      ler(usinas(), semTitulos);
    } catch (e) {
      erro = e;
    }
    expect(erro).toBeInstanceOf(ErroPlanilha);
    expect(JSON.stringify([(erro as ErroPlanilha).semUso, (erro as ErroPlanilha).message])).not.toMatch(/Maria|982|fulano|Pereira/);
  });
});

describe("auditor LGPD: JSON", () => {
  const entrada = () => ({
    competencia: COMP,
    observacao: "falar com Maria da Silva",
    usinas: [
      { id: "Maria da Silva", nome: "Maria da Silva", distribuidora: "ENEL RJ", contratadaKwhMes: 1000, geradaMediaKwh: 900, titularCnpjRaiz: "12345678", telefone: "(21) 98765-4321" },
      { id: "usina-1", nome: "Usina Dois", distribuidora: "ENEL RJ", contratadaKwhMes: 1000, geradaMediaKwh: 900, titularCnpjRaiz: "12ABC345" },
    ],
    ucs: [
      { instalacao: "11.111-1", usinaId: "Maria da Silva", apelido: "Loja 1", pctAtual: 0.6, saldoKwh: 0, compensavelKwhMes: 400, titularCnpjRaiz: "12345678", emailContato: "fulano@exemplo.com.br" },
      { instalacao: "22.222-2", usinaId: "Maria da Silva", apelido: "José Carlos Pereira", pctAtual: 0.2, saldoKwh: 0, compensavelKwhMes: 300 },
      { instalacao: "33.333-3", usinaId: "usina-1", apelido: "Loja 3", pctAtual: 20, saldoKwh: 0, compensavelKwhMes: 300, titularCnpjRaiz: "52998224725" },
    ],
    params: { metodo: "classico", cargaMinima: 0.9, responsavel: "Maria da Silva" },
    conferencia: [
      { codigo: "P01", descricao: "mexido", severidade: "ok", detalhe: "UCs, saldo: linha 2 (Maria da Silva)", fonte: "" },
      { codigo: "L03", descricao: "mexido", severidade: "alerta", detalhe: "UCs, Apelido: linha 7 (nome)", fonte: "" },
      { codigo: "X99", descricao: "Maria da Silva", severidade: "erro", detalhe: "", fonte: "" },
    ],
    auditoria: { colunas: 2, ocultos: 1, fisicas: 0, titularConferido: 9, ucs: 9, contato: "Maria da Silva" },
  });

  it("passa pela mesma auditoria: só os campos do cálculo entram, sem dado pessoal", () => {
    const e = lerJson(JSON.stringify(entrada()));
    expect(e.usinas.map((u) => u.nome)).toEqual(["Usina 1", "Usina Dois"]);
    expect(new Set(e.usinas.map((u) => u.id)).size).toBe(2);
    expect(e.usinas[1]).toMatchObject({ id: "usina-1", contratadaKwhMes: 1000, titularCnpjRaiz: "12ABC345" });
    expect(e.ucs.map((u) => [u.instalacao, u.apelido, u.usinaId === e.usinas[0].id])).toEqual([["11.111-1", "Loja 1", true], ["22.222-2", "", true]]);
    expect(e.params).toEqual({ metodo: "classico", cargaMinima: 0.9 });
    expect(JSON.stringify(e)).not.toMatch(/Maria|Pereira|fulano|98765|982247/);
  });

  it("o rateio do JSON já está em percentual: soma menor que 1 não é fração", () => {
    expect(lerJson(JSON.stringify(entrada())).ucs.map((u) => u.pctAtual)).toEqual([0.6, 0.2]);
  });

  it("o que a auditoria anterior achou continua valendo, com o texto do próprio app", () => {
    const e = lerJson(JSON.stringify(entrada()));
    const um = (codigo: string) => e.conferencia.find((c) => c.codigo === codigo);
    expect(um("P01")).toMatchObject({ severidade: "erro", detalhe: "UCs, saldo: linha 2" });
    expect(um("L03")).toMatchObject({ severidade: "alerta", detalhe: expect.stringMatching(/^UCs, Apelido: linha 7 \(nome\) · Usinas, nome: item 1 \(nome\) · UCs, apelido: item 2 \(nome\)$/) });
    expect(um("L01")?.detalhe).toBe("UCs: item 3 (CPF)");
    expect(um("L02")?.detalhe).toBe("Usinas: telefone · UCs: emailContato");
    expect(um("X99")).toBeUndefined();
    expect(e.auditoria).toEqual({ colunas: 4, ocultos: 3, fisicas: 1, titularConferido: 1, ucs: 2 });
  });

  it("reimportar o que o app exportou não muda nada", () => {
    const daPlanilha = ler(com(usinas(), "CNPJ", [CNPJ, "12.ABC.345/01DE-35"]), com(com(ucs(), "CPF/CNPJ", [CNPJ, "529.982.247-25", CNPJ, ""]), "Apelido", ["Loja 1", "Loja 2", "Maria da Silva", "Loja 4"]));
    const volta = lerJson(JSON.stringify({ kpis: {}, entrada: { competencia: COMP, ...daPlanilha, params: { metodo: "otimizado" } } }));
    expect(volta).toEqual({ competencia: COMP, ...daPlanilha, params: { metodo: "otimizado" } });
  });

  it("a carteira simulada exportada em JSON volta inteira: nada dela parece dado pessoal", async () => {
    for (const empresa of ["ALFA", "BETA"]) {
      const { entrada } = await entradaDoBanco(competenciaAnterior(), empresa);
      const arquivo = JSON.stringify({ entrada: { ...entrada, params: { metodo: "personalizado", horizontePorUsina: true } } });
      const antes = JSON.parse(arquivo).entrada, volta = lerJson(arquivo);
      expect(antes.ucs.length).toBeGreaterThan(100);
      expect(volta.usinas).toEqual(antes.usinas);
      expect(volta.ucs).toEqual(antes.ucs);
      expect(volta.params).toEqual({ metodo: "personalizado", horizontePorUsina: true });
      expect(volta.conferencia.filter((c) => c.severidade === "erro" || c.severidade === "alerta")).toEqual([]);
    }
  });
});

describe("auditor LGPD: nome do arquivo", () => {
  it.each([
    ["Rateio ABC out-26.xlsx", "Rateio ABC out-26.xlsx"],
    ["rateio_João_Pessoa_11_2026.xlsx", "rateio_João_Pessoa_11_2026.xlsx"],
    ["Maria Aparecida da Silva.xlsx", "planilha.xlsx"],
    ["rateio_jose_carlos_pereira.JSON", "planilha.JSON"],
    ["rateio_maria_da_silva.xlsx", "planilha.xlsx"],
    ["Rateio-Joao-Souza-out26.xlsx", "planilha.xlsx"],
    ["Carteira Maria Canario da Silva out-26.xlsx", "planilha.xlsx"],
    ["529.982.247-25.xlsx", "planilha.xlsx"],
    ["52998224725.xlsx", "planilha.xlsx"],
    ["Rateio Miguel Pereira out-26.xlsx", "Rateio Miguel Pereira out-26.xlsx"], // município
    ["Rateio Vitória (2).xlsx", "Rateio Vitória (2).xlsx"],
    ["Usina Santa Rosa.xlsx", "Usina Santa Rosa.xlsx"],
    ["Rateio João Pessoa e Campina Grande.xlsx", "Rateio João Pessoa e Campina Grande.xlsx"],
    ["semextensao", "semextensao"],
  ])("%s → %s", (arquivo, esperado) => {
    expect(nomeSeguro(arquivo)).toBe(esperado);
  });
});
