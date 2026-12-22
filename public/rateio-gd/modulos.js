// Módulos da casca do protótipo (agrupadores e módulos da home, todos fictícios) e ícones
// desenhados aqui (SVG próprio, estilo plano e colorido).

export const MODULO_NOVO = 'Rateio Inteligente GD';

export const GRUPOS = [["Cadastros",["Cadastro de Usinas","Cadastro de Contratos","Cadastro de Tarifas"]],["G.D",["Gestão de Usinas de GD","Faturas de GD","Relatório de Geração",MODULO_NOVO]],["Gestão",["Acompanhamento de Projetos"]],["Outros",["Configurações Gerais"]]];

export const FAVORITOS = [MODULO_NOVO, 'Gestão de Usinas de GD', 'Faturas de GD', 'Relatório de Geração'];

export const slug = (n) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ------------------------------------------------------------------ ícones dos cards (viewBox 120)
const circulo = (cor, sombra, miolo) => `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="56" fill="${cor}"/><path d="M60 4a56 56 0 0 1 0 112z" fill="${sombra}" opacity=".35"/>${miolo}</svg>`;
const solto = (miolo) => `<svg viewBox="0 0 120 120" aria-hidden="true">${miolo}</svg>`;
const AZ = ['#3d8fd6', '#2a6fb0'], ESC = ['#334a5e', '#22333f'], CIANO = ['#1aa0e0', '#1176b0'];

const ICONES = {
  documento: () => circulo(...AZ, '<rect x="36" y="28" width="44" height="58" rx="4" fill="#fff"/><path d="M44 42h28M44 52h28M44 62h20" stroke="#3d8fd6" stroke-width="4" stroke-linecap="round"/><path d="M70 74l14-24 6 4-14 24-8 3z" fill="#fff" stroke="#2a6fb0" stroke-width="2"/>'),
  bandeira: () => circulo(...ESC, '<rect x="40" y="28" width="5" height="62" fill="#e9eef2"/><path d="M45 30h36l-8 12 8 12H45z" fill="#e2574c"/><rect x="34" y="88" width="18" height="5" rx="2" fill="#e9eef2"/>'),
  pessoa: () => circulo('#1e88e5', '#1565c0', '<circle cx="60" cy="46" r="16" fill="#fff"/><path d="M30 92c2-18 14-26 30-26s28 8 30 26z" fill="#fff"/>'),
  predio: () => circulo('#1e9be8', '#1272b8', '<rect x="46" y="30" width="28" height="60" fill="#fff"/><rect x="30" y="52" width="16" height="38" fill="#fff"/><rect x="74" y="48" width="16" height="42" fill="#fff"/><g fill="#1e9be8"><rect x="52" y="38" width="6" height="6"/><rect x="62" y="38" width="6" height="6"/><rect x="52" y="50" width="6" height="6"/><rect x="62" y="50" width="6" height="6"/><rect x="52" y="62" width="6" height="6"/><rect x="62" y="62" width="6" height="6"/><rect x="34" y="60" width="4" height="4"/><rect x="40" y="60" width="4" height="4"/><rect x="78" y="56" width="4" height="4"/><rect x="84" y="56" width="4" height="4"/></g>'),
  fatura: () => circulo('#2b6cb8', '#1d4f8c', '<rect x="36" y="26" width="42" height="60" rx="3" fill="#fff"/><rect x="36" y="26" width="42" height="9" fill="#f2a52b"/><text x="45" y="66" font-size="24" font-weight="700" fill="#f2a52b" font-family="Arial">$</text><path d="M58 50h12M58 58h12M58 66h8" stroke="#9aa9bb" stroke-width="3"/><path d="M62 78l8 8 18-20" stroke="#f08a24" stroke-width="7" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  usinaSolar: () => solto('<circle cx="86" cy="30" r="9" fill="#f9dd4a"/><g stroke="#f9dd4a" stroke-width="3" stroke-linecap="round"><path d="M86 12v6M86 42v6M68 30h6M98 30h6M73 17l4 4M95 39l4 4M73 43l4-4M95 21l4-4"/></g><g stroke="#e8885a" stroke-width="7" stroke-linecap="round"><path d="M14 62l34 16M38 60l34 16M62 58l34 16"/></g><g stroke="#46c8e8" stroke-width="4"><path d="M28 72v26M52 70v28M76 68v30M20 98h66"/></g>'),
  maos: () => solto('<path d="M64 18l-14 26h12l-6 24 22-32H64l8-18z" fill="#3fe0c6" stroke="#20b59e" stroke-width="3" stroke-linejoin="round"/><path d="M22 54l10 30 20 16M98 54l-10 30-20 16" stroke="#2a4fd6" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M32 84c4-8 10-10 18-6M88 84c-4-8-10-10-18-6" stroke="#2a4fd6" stroke-width="5" fill="none" stroke-linecap="round"/>'),
  relatorio: () => solto('<rect x="24" y="22" width="60" height="80" rx="5" fill="#2c3e50"/><rect x="30" y="30" width="48" height="66" fill="#e9f1f8"/><rect x="42" y="16" width="24" height="12" rx="4" fill="#e2574c"/><g fill="#55c35a"><rect x="35" y="38" width="8" height="8"/><rect x="35" y="52" width="8" height="8"/><rect x="35" y="66" width="8" height="8"/></g><path d="M48 42h20M48 56h20M48 70h14" stroke="#2c3e50" stroke-width="3"/><circle cx="84" cy="80" r="22" fill="#f9c623" stroke="#2c3e50" stroke-width="4"/><path d="M86 66l-8 16h8l-4 12 10-16h-8z" fill="#2c3e50"/>'),
  rede: () => solto('<rect x="46" y="18" width="28" height="40" fill="#fff" stroke="#3a3a3a" stroke-width="4"/><g fill="#3a3a3a"><rect x="52" y="26" width="6" height="6"/><rect x="62" y="26" width="6" height="6"/><rect x="52" y="38" width="6" height="6"/><rect x="62" y="38" width="6" height="6"/></g><path d="M30 30v14M90 30v14M30 30h8M90 30h-8" stroke="#55b84a" stroke-width="4" fill="none"/><path d="M16 84l14-14 14 14v18H16zM76 84l14-14 14 14v18H76z" fill="#fff" stroke="#3a3a3a" stroke-width="4" stroke-linejoin="round"/><rect x="25" y="88" width="10" height="14" fill="#f08a24"/><rect x="85" y="88" width="10" height="14" fill="#f08a24"/><path d="M44 92h32" stroke="#55b84a" stroke-width="4"/>'),
  rateio: () => solto('<circle cx="60" cy="60" r="50" fill="#fff4ea" stroke="#f6811b" stroke-width="3"/><path d="M60 60V12A48 48 0 0 1 103 82z" fill="#f6811b"/><path d="M60 60l43 22A48 48 0 0 1 32 99z" fill="#3d8fd6"/><path d="M60 60L32 99A48 48 0 0 1 60 12z" fill="#55b84a"/><circle cx="60" cy="60" r="18" fill="#fff"/><path d="M63 47l-10 15h8l-4 12 11-16h-8z" fill="#f6811b"/>'),
  grafico: () => solto('<rect x="18" y="98" width="86" height="4" fill="#c7ced6"/><rect x="24" y="66" width="14" height="32" rx="2" fill="#3d8fd6"/><rect x="44" y="50" width="14" height="48" rx="2" fill="#e84a8a"/><rect x="64" y="34" width="14" height="64" rx="2" fill="#2ec4b6"/><rect x="84" y="20" width="14" height="78" rx="2" fill="#2a6fd6"/>'),
  dinheiro: () => solto('<path d="M44 34h32l-6-12H50z" fill="#c98a4b"/><path d="M40 36c-14 14-20 30-18 44 2 16 14 22 38 22s36-6 38-22c2-14-4-30-18-44z" fill="#e0a868"/><circle cx="60" cy="72" r="16" fill="#f6c94a"/><text x="53" y="80" font-size="22" font-weight="700" fill="#a8641d" font-family="Arial">$</text>'),
  raio: () => solto('<circle cx="60" cy="60" r="46" fill="#fff" stroke="#3a4a8c" stroke-width="7"/><path d="M66 24L42 64h16l-6 32 26-44H62z" fill="#f08a24"/>'),
  engrenagem: () => solto('<g fill="#5b6470"><circle cx="60" cy="60" r="30"/><g>' + [0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<rect x="54" y="14" width="12" height="18" rx="2" transform="rotate(${a} 60 60)"/>`).join('') + '</g></g><circle cx="60" cy="60" r="13" fill="#e9eef2"/>'),
  gota: () => circulo('#29b6f6', '#0288d1', '<path d="M60 26c12 18 22 30 22 44a22 22 0 0 1-44 0c0-14 10-26 22-44z" fill="#fff"/>'),
  chama: () => circulo('#ef6c00', '#bf4f00', '<path d="M60 24c4 16 22 22 22 44a22 22 0 0 1-44 0c0-12 8-18 10-28 4 8 8 10 10 10-2-10 0-18 2-26z" fill="#fff"/><path d="M60 62c6 6 10 10 10 16a10 10 0 0 1-20 0c0-6 4-10 10-16z" fill="#ffb74d"/>'),
  importar: () => solto('<rect x="22" y="56" width="76" height="44" rx="6" fill="#f6b04a"/><rect x="22" y="56" width="76" height="12" fill="#e8922a"/><path d="M60 16v42M44 42l16 16 16-16" stroke="#e2574c" stroke-width="8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  lupa: () => solto('<rect x="22" y="18" width="56" height="74" rx="4" fill="#e9f1f8" stroke="#9fb3c8" stroke-width="3"/><path d="M32 34h36M32 44h36M32 54h22" stroke="#9fb3c8" stroke-width="4"/><circle cx="72" cy="72" r="18" fill="#fff" stroke="#f08a24" stroke-width="6"/><path d="M85 85l16 16" stroke="#f08a24" stroke-width="8" stroke-linecap="round"/>'),
  monitor: () => solto('<rect x="14" y="20" width="92" height="62" rx="5" fill="#2c3e50"/><rect x="20" y="26" width="80" height="50" fill="#e9f1f8"/><rect x="28" y="52" width="10" height="18" fill="#3d8fd6"/><rect x="44" y="42" width="10" height="28" fill="#e2574c"/><rect x="60" y="34" width="10" height="36" fill="#f6b04a"/><rect x="76" y="46" width="10" height="24" fill="#55b84a"/><rect x="52" y="82" width="16" height="12" fill="#2c3e50"/><rect x="38" y="94" width="44" height="6" rx="3" fill="#2c3e50"/>'),
  info: () => solto('<text x="8" y="74" font-size="34" font-family="Arial" fill="#8cc63f">info</text><text x="66" y="74" font-size="34" font-family="Arial" fill="#2e3192">PLD</text>'),
};

const REGRAS = [
  [/^Rateio Inteligente/i, 'rateio'],
  [/Cadastro de Contratos\/Usinas|Dashboard de (Usinas|Telhado)|Gera[cç][aã]o GD|^Gera[cç][aã]o$|Autoprodu/i, 'usinaSolar'],
  [/Gest[aã]o de Usinas/i, 'maos'],
  [/Relat[oó]rio Gerencial|Gerencial GD|Extra[cç][aã]o/i, 'relatorio'],
  [/Unidade Rateio|Rateio de Despesas|Otimiza[cç][aã]o de Rateio|Consumo de Rateio/i, 'rede'],
  [/PLD/i, 'info'],
  [/Bandeira/i, 'bandeira'],
  [/Usu[aá]rios|Agentes|Investidor|Fornecedor|Clientes/i, 'pessoa'],
  [/Empresas|Unidades/i, 'predio'],
  [/Fatura|Tarifa|TUSD|Pagamento|Faturamento/i, 'fatura'],
  [/[AÁ]gua/i, 'gota'],
  [/G[aá]s/i, 'chama'],
  [/Financeiro|Or[cç]amento|Garantia|Comissionamento|Despesas|Pre[cç]o|Leil[aã]o|BuyEnergy|PricePoint|Proposta|Break Even/i, 'dinheiro'],
  [/Dashboard|Ranking|Balan[cç]o|Acompanhamento|Vis[aã]o Consolidada|Posi[cç][aã]o|Uso do Sistema|Dispers[aã]o/i, 'grafico'],
  [/Importa|XML|Integra[cç][aã]o/i, 'importar'],
  [/Configura|Credenciais|Layout|A[cç][oõ]es Manuais|Telemetria|Regra/i, 'engrenagem'],
  [/Consumo|Medi[cç][aã]o|SCDE|Lastro|Cargas|Energ/i, 'raio'],
  [/Contrat|CCEAR|Modula|Sazonal|Contabiliza|PROINFA|Reajuste|CliqCCEE|SigaCCEE|Fechamento/i, 'documento'],
  [/Consulta|Avalia[cç][aã]o|Atividades|Servi[cç]os|Tickets|Projetos|[IÍ]ndices|Landing/i, 'lupa'],
];
export function iconeCard(nome) {
  const r = REGRAS.find(([re]) => re.test(nome));
  return ICONES[r ? r[1] : 'monitor']();
}

// ------------------------------------------------------------------ ícones da barra lateral (30px)
const PEQ = {
  'Favoritos': '<path d="M15 2l4 8.5 9 1-6.8 6.1 1.9 9L15 22l-8.1 4.6 1.9-9L2 11.5l9-1z" fill="#f9c623" stroke="#c99a10" stroke-width="1.2"/>',
  'Cadastros': '<rect x="5" y="3" width="17" height="23" rx="2" fill="#e9f1f8" stroke="#3d8fd6" stroke-width="2"/><circle cx="13.5" cy="11" r="3.5" fill="#3d8fd6"/><path d="M8 21c1-4 3-5 5.5-5s4.5 1 5.5 5" fill="#3d8fd6"/><path d="M22 18l5-5 2 2-5 5-3 1z" fill="#f08a24"/>',
  'Procurement': '<path d="M3 5h4l3 14h14l3-10H9" stroke="#e2574c" stroke-width="2.4" fill="none" stroke-linejoin="round"/><circle cx="12" cy="24" r="2.4" fill="#2c3e50"/><circle cx="22" cy="24" r="2.4" fill="#2c3e50"/>',
  'Consumo': '<circle cx="15" cy="15" r="12" fill="#fff" stroke="#3a4a8c" stroke-width="2.4"/><path d="M16 5l-6 11h5l-2 9 7-12h-5z" fill="#f08a24"/>',
  'Geração': '<circle cx="21" cy="8" r="4" fill="#f9dd4a"/><path d="M3 18l9 4M10 17l9 4M17 16l9 4" stroke="#e8885a" stroke-width="2.6" stroke-linecap="round"/><path d="M7 21v7M14 20v8M21 19v9M4 28h20" stroke="#46c8e8" stroke-width="1.6"/>',
  'Gestão': '<rect x="3" y="9" width="24" height="17" rx="2" fill="#8d6e63"/><rect x="10" y="4" width="10" height="6" rx="1.5" fill="none" stroke="#5d4037" stroke-width="2"/><rect x="3" y="14" width="24" height="3" fill="#6d4c41"/><rect x="13" y="13" width="4" height="5" rx="1" fill="#f9c623"/>',
  'G.D': '<path d="M16 2l-4 8h4l-2 7 7-10h-4l2-5z" fill="#3fe0c6" stroke="#20b59e" stroke-width="1"/><path d="M4 14l3 9 6 5M26 14l-3 9-6 5" stroke="#2a4fd6" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  'Orçamento': '<path d="M11 6h8l-2-3h-4z" fill="#c98a4b"/><path d="M10 7c-4 4-6 9-5 13 1 5 4 7 10 7s9-2 10-7c1-4-1-9-5-13z" fill="#e0a868"/><text x="11" y="23" font-size="11" font-weight="700" fill="#a8641d" font-family="Arial">$</text>',
  'Relatórios': '<rect x="3" y="4" width="24" height="17" rx="2" fill="#2c3e50"/><rect x="5" y="6" width="20" height="13" fill="#e9f1f8"/><rect x="7" y="12" width="3" height="5" fill="#3d8fd6"/><rect x="12" y="9" width="3" height="8" fill="#e2574c"/><rect x="17" y="11" width="3" height="6" fill="#f6b04a"/><rect x="12" y="21" width="6" height="4" fill="#2c3e50"/><rect x="9" y="25" width="12" height="2" fill="#2c3e50"/>',
  'Importações': '<rect x="4" y="15" width="22" height="12" rx="2" fill="#f6b04a"/><path d="M15 3v13M10 11l5 5 5-5" stroke="#e2574c" stroke-width="2.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  'Outros': '<g fill="#5b6470"><circle cx="15" cy="15" r="8"/>' + [0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<rect x="13" y="3" width="4" height="6" rx="1" transform="rotate(${a} 15 15)"/>`).join('') + '</g><circle cx="15" cy="15" r="3.5" fill="#e9eef2"/>',
  'Gestão de Faturas': '<rect x="6" y="3" width="18" height="24" rx="2" fill="#e9f1f8" stroke="#9fb3c8" stroke-width="1.6"/><path d="M10 10h10M10 14h10M10 18h6" stroke="#9fb3c8" stroke-width="1.6"/><circle cx="21" cy="21" r="5" fill="none" stroke="#f08a24" stroke-width="2.2"/><path d="M24.5 24.5l3.5 3.5" stroke="#f08a24" stroke-width="2.6" stroke-linecap="round"/>',
};
export const iconeGrupo = (g) => `<svg viewBox="0 0 30 30" width="30" height="30" aria-hidden="true">${PEQ[g] || PEQ['Outros']}</svg>`;

// ------------------------------------------------------------------ ícones do topo (estilo Font Awesome)
export const ICO = {
  grade: '<svg viewBox="0 0 16 16" width="16" height="16"><g fill="currentColor"><rect x="1" y="1" width="4" height="4" rx=".6"/><rect x="6" y="1" width="4" height="4" rx=".6"/><rect x="11" y="1" width="4" height="4" rx=".6"/><rect x="1" y="6" width="4" height="4" rx=".6"/><rect x="6" y="6" width="4" height="4" rx=".6"/><rect x="11" y="6" width="4" height="4" rx=".6"/><rect x="1" y="11" width="4" height="4" rx=".6"/><rect x="6" y="11" width="4" height="4" rx=".6"/><rect x="11" y="11" width="4" height="4" rx=".6"/></g></svg>',
  usuarioEngrenagem: '<svg viewBox="0 0 20 16" width="20" height="16"><circle cx="7" cy="4.5" r="3.5" fill="currentColor"/><path d="M0 15c0-4 3-6 7-6 1.5 0 2.8.3 3.8.9-.5.8-.8 1.8-.8 2.8 0 .8.2 1.6.5 2.3z" fill="currentColor"/><circle cx="15" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M15 7.5v1.5M15 15v1.5M10.5 12H12M18 12h1.5" stroke="currentColor" stroke-width="1.6"/></svg>',
  calendario: '<svg viewBox="0 0 16 16" width="24" height="24"><rect x="1" y="2.5" width="14" height="12.5" rx="1.5" fill="currentColor"/><rect x="4" y=".5" width="2" height="3.5" rx=".8" fill="currentColor"/><rect x="10" y=".5" width="2" height="3.5" rx=".8" fill="currentColor"/><rect x="2.5" y="6" width="11" height="7.5" fill="#fff" opacity=".0"/></svg>',
  calendarioGrade: '<svg viewBox="0 0 16 16" width="24" height="24"><rect x="1" y="2.5" width="14" height="12.5" rx="1.5" fill="currentColor"/><rect x="4" y=".5" width="2" height="3.5" rx=".8" fill="currentColor"/><rect x="10" y=".5" width="2" height="3.5" rx=".8" fill="currentColor"/><g fill="#fff"><rect x="3" y="7" width="2" height="2"/><rect x="7" y="7" width="2" height="2"/><rect x="11" y="7" width="2" height="2"/><rect x="3" y="11" width="2" height="2"/><rect x="7" y="11" width="2" height="2"/><rect x="11" y="11" width="2" height="2"/></g></svg>',
  lupa: '<svg viewBox="0 0 16 16" width="12" height="12"><circle cx="6.5" cy="6.5" r="4.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M10 10l4.5 4.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  sino: '<svg viewBox="0 0 16 16" width="26" height="26"><path d="M8 1.5a1 1 0 0 1 1 1v.6c2.3.5 4 2.5 4 4.9v3l1.5 1.8v.7h-13V13L3 11V8c0-2.4 1.7-4.4 4-4.9v-.6a1 1 0 0 1 1-1zM6.3 14.5h3.4a1.7 1.7 0 0 1-3.4 0z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>',
  avatar: '<svg viewBox="0 0 32 32" width="34" height="34"><circle cx="16" cy="16" r="15" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="16" cy="12.5" r="5.5" fill="currentColor"/><path d="M6.5 25.5c2-4.5 5.5-6.5 9.5-6.5s7.5 2 9.5 6.5A14 14 0 0 1 16 30a14 14 0 0 1-9.5-4.5z" fill="currentColor"/></svg>',
  estrela: '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M8 1.2l2 4.2 4.6.6-3.4 3.2.9 4.6L8 11.6l-4.1 2.2.9-4.6L1.4 6l4.6-.6z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
  estrelaCheia: '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M8 1.2l2 4.2 4.6.6-3.4 3.2.9 4.6L8 11.6l-4.1 2.2.9-4.6L1.4 6l4.6-.6z" fill="currentColor"/></svg>',
};
