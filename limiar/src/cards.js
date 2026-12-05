// Limiar: Três Altares. Elenco, altares e textos.
// Cada personagem: custo (energia), força e no máximo uma habilidade curta.
// "Ao revelar" acontece uma vez, quando a carta vira. "Sempre" vale enquanto ela estiver no altar.

export const SEITAS = {
  C: { id: "C", name: "Caos", cult: "Seita de Brasília", color: "#a98be6", blurb: "Atrapalha o outro lado: tira força, empurra e confunde." },
  K: { id: "K", name: "Carne", cult: "Seita da Ilha Ducie", color: "#e0525f", blurb: "Força bruta e sacrifício: destrói para crescer." },
  D: { id: "D", name: "Devoção", cult: "Seita de São Romão", color: "#e2b04e", blurb: "Protege e fortalece os aliados no mesmo altar." },
};
export const RARITY_NAME = { comum: "Comum", incomum: "Incomum", rara: "Rara", lendaria: "Lendária" };

const STYLE = "Painterly dark fantasy digital illustration, dramatic rim light, head-and-shoulders portrait, centered, dark misty background, no text, no border, no frame";
const PAL = { C: "violet and cold blue palette", K: "blood red and bone palette", D: "warm candle gold palette" };

// k: tipo de habilidade (o motor implementa cada uma); n: número usado no texto
const LIST = [
  // ---------------------------------------------------------------- Caos
  { id: "agente", name: "Agente Secreto", s: "C", cost: 1, pow: 2, rarity: "comum", text: "", art: "a stern government secret agent in a black suit and dark sunglasses, earpiece, Brasília modernist building behind" },
  { id: "operador", name: "Operador", s: "C", cost: 1, pow: 1, rarity: "comum", k: "draw", n: 1, text: "Ao revelar: compre 1 carta.", art: "a nervous young radio operator with headphones, glowing violet screens reflecting on glasses" },
  { id: "hacker", name: "Hacker do Planalto", s: "C", cost: 2, pow: 2, rarity: "comum", k: "weakenStrongest", n: 2, text: "Ao revelar: o inimigo mais forte aqui perde 2.", art: "a hooded hacker with a cracked smartphone glowing violet, neon code symbols floating" },
  { id: "delegado", name: "Delegado Nogueira", s: "C", cost: 3, pow: 4, rarity: "incomum", k: "weakenAll", n: 1, text: "Ao revelar: todos os inimigos aqui perdem 1.", art: "a tough middle-aged police chief with a mustache and a worn leather jacket, badge glinting" },
  { id: "arquivista", name: "César, o Arquivista", s: "C", cost: 3, pow: 2, rarity: "incomum", k: "energy", n: 2, text: "Ao revelar: +2 de energia no próximo turno.", art: "an old archivist with round spectacles holding a glowing secret folder, dusty shelves" },
  { id: "informante", name: "Karina, a Informante", s: "C", cost: 2, pow: 3, rarity: "rara", k: "auraEnemy", n: 1, text: "Sempre: inimigos aqui têm −1.", art: "a sly woman journalist with short dark hair holding a microphone, violet sigils on her neck" },
  { id: "voz", name: "Voz do Mensageiro", s: "C", cost: 4, pow: 5, rarity: "rara", k: "pushStrongest", text: "Ao revelar: empurra o inimigo mais forte daqui para outro altar.", art: "a gaunt prophet whose mouth emits violet smoke shaped like whispers, eyes glowing white" },
  { id: "censora", name: "A Censora", s: "C", cost: 5, pow: 6, rarity: "rara", k: "halveStrongest", text: "Ao revelar: o inimigo mais forte aqui perde metade da força.", art: "an elegant severe woman in a high-collar violet coat, black tape across a book she holds" },
  { id: "vortice", name: "O Vórtice", s: "C", cost: 6, pow: 7, rarity: "lendaria", k: "weakenEverywhere", n: 2, text: "Ao revelar: todos os inimigos, em todos os altares, perdem 2.", art: "a humanoid made of a swirling violet vortex of storm and glass shards, faint face at the center" },
  { id: "mensageiro", name: "O Mensageiro", s: "C", cost: 6, pow: 9, rarity: "lendaria", k: "auraSeita", n: 1, text: "Sempre: seus outros personagens de Caos têm +1.", art: "a towering faceless entity in a long violet cloak with a halo of floating eyes" },
  // ---------------------------------------------------------------- Carne
  { id: "passageiro", name: "Náufrago", s: "K", cost: 1, pow: 2, rarity: "comum", k: "lonely", n: 2, text: "Ao revelar: se estiver sozinho aqui, +2.", art: "a shipwreck survivor with torn clothes and a sunburnt face, stormy sea behind" },
  { id: "sobrevivente", name: "Sobrevivente", s: "K", cost: 2, pow: 3, rarity: "comum", text: "", art: "a scarred island survivor woman with a bone necklace and red war paint" },
  { id: "faca", name: "Rapaz da Faca", s: "K", cost: 2, pow: 1, rarity: "comum", k: "eatWeakest", n: 1, text: "Ao revelar: destrói seu aliado mais fraco aqui e ganha a força dele +1.", art: "a feral young man with a rusty knife and a wild grin, red light from below" },
  { id: "gestante", name: "Alexandra", s: "K", cost: 3, pow: 3, rarity: "incomum", k: "spawn", text: "Ao revelar: cria uma Cria (2 de força) em outro altar.", art: "a pale pregnant woman in a white dress stained red, calm eerie smile, red moon" },
  { id: "besta", name: "A Besta", s: "K", cost: 4, pow: 7, rarity: "incomum", text: "", art: "a hulking horned beast with matted fur and glowing red eyes, steam from its nostrils" },
  { id: "bestial", name: "JC Bestial", s: "K", cost: 5, pow: 10, rarity: "incomum", k: "hurtAllies", n: 1, text: "Ao revelar: seus outros aliados aqui perdem 1.", art: "a muscular man mid-transformation into a wolf beast, torn shirt, red veins glowing" },
  { id: "assassino", name: "O Assassino", s: "K", cost: 3, pow: 2, rarity: "rara", k: "killWeakest", text: "Ao revelar: destrói o inimigo mais fraco aqui.", art: "a masked killer in a red raincoat holding a machete, rain and fog" },
  { id: "ritualista", name: "Ritualista de Sangue", s: "K", cost: 4, pow: 3, rarity: "rara", k: "bloodPower", n: 2, text: "Sempre: +2 para cada aliado seu destruído nesta partida.", art: "a ritualist priest with blood painted symbols on his bald head, holding a bone dagger" },
  { id: "devorador", name: "O Devorador", s: "K", cost: 5, pow: 4, rarity: "lendaria", k: "devour", n: 3, text: "Ao revelar: destrói seus outros aliados aqui e ganha +3 por cada um.", art: "a grotesque giant with an enormous jagged mouth, red smoke, chains around its neck" },
  { id: "algoz", name: "O Algoz", s: "K", cost: 6, pow: 11, rarity: "lendaria", k: "randomKill", text: "Ao revelar: destrói outro personagem qualquer daqui, ao acaso.", art: "a towering executioner with a horned iron helmet and a huge cleaver, red embers" },
  // ---------------------------------------------------------------- Devoção
  { id: "fiel", name: "Fiel de São Romão", s: "D", cost: 1, pow: 2, rarity: "comum", text: "", art: "a humble village believer holding a rosary and a candle, simple brown clothes" },
  { id: "coruja", name: "Coruja Vigia", s: "D", cost: 1, pow: 1, rarity: "comum", k: "owl", text: "Ao revelar: cria outra Coruja (1 de força) em outro altar.", art: "a wise barn owl with golden glowing eyes perched on a candle-lit chapel bell" },
  { id: "beata", name: "Dona Beata", s: "D", cost: 2, pow: 2, rarity: "comum", k: "blessWeakest", n: 2, text: "Ao revelar: seu aliado mais fraco aqui ganha +2.", art: "an old devout woman with a lace veil praying with closed eyes, golden light" },
  { id: "padre", name: "Padre Reverendo", s: "D", cost: 3, pow: 3, rarity: "incomum", k: "auraAllies", n: 1, text: "Sempre: seus outros aliados aqui têm +1.", art: "a kind gray-haired priest in a cassock raising a glowing golden cross" },
  { id: "vigilante", name: "Jackson, o Vigilante", s: "D", cost: 3, pow: 4, rarity: "incomum", k: "blessAll", n: 1, text: "Ao revelar: seus outros aliados aqui ganham +1.", art: "a watchful young man with a lantern and a hunting coat on a church tower at night" },
  { id: "profeta", name: "Daniel, o Profeta", s: "D", cost: 4, pow: 5, rarity: "incomum", k: "crowd", n: 3, text: "Ao revelar: se você tiver 3 ou mais aliados aqui, +3.", art: "a bearded prophet with wild eyes and a golden glowing scroll, wind in his hair" },
  { id: "curandeira", name: "Roberta, a Curandeira", s: "D", cost: 2, pow: 1, rarity: "rara", k: "blessEverywhere", n: 1, text: "Ao revelar: todos os seus aliados, em todos os altares, ganham +1.", art: "a gentle herbalist woman with flowers in her hair and glowing golden hands" },
  { id: "guardia", name: "Guardiã da Vigília", s: "D", cost: 4, pow: 4, rarity: "rara", k: "full", n: 4, text: "Sempre: +4 se você tiver 4 personagens aqui.", art: "a knight woman in golden armor holding a tall candle-lit halberd, serene" },
  { id: "selo", name: "Douglas, Guardião do Selo", s: "D", cost: 5, pow: 6, rarity: "rara", k: "shield", text: "Sempre: seus aliados aqui não perdem força nem são destruídos.", art: "a giant bearded guardian holding a glowing golden seal shield, stone chapel" },
  { id: "vigia", name: "O Vigia", s: "D", cost: 6, pow: 8, rarity: "lendaria", k: "auraSeita", n: 1, text: "Sempre: seus outros personagens de Devoção têm +1.", art: "a colossal winged angelic watcher with many golden eyes on its wings, soft halo" },
];
// criados por habilidades (não vão para o baralho nem para pacotes)
const TOKENS = [
  { id: "cria", name: "Cria", s: "K", cost: 0, pow: 2, token: true, text: "", art: "a small pale creepy creature child with red eyes crawling in fog" },
  { id: "coruja2", name: "Coruja", s: "D", cost: 0, pow: 1, token: true, text: "", art: "a small barn owl with golden glowing eyes flying through night mist" },
];

export const CARDS = [...LIST, ...TOKENS].map((c) => ({ ...c, prompt: `${STYLE}. ${c.art}, ${PAL[c.s]}.` }));
export const DEFS = Object.fromEntries(CARDS.map((c) => [c.id, c]));
export const POOL = LIST; // cartas colecionáveis
DEFS.coruja2.artId = "coruja";

// Altares: 3 sorteados por partida, todos visíveis desde o início.
export const ALTARS = [
  { id: "planalto", name: "Palácio do Planalto", text: "Caos aqui: +1.", k: "seita", s: "C", art: "a dark modernist presidential palace at night with violet lightning and fog" },
  { id: "ilha", name: "Ilha Ducie", text: "Carne aqui: +1.", k: "seita", s: "K", art: "a remote rocky island under a blood red moon with a shipwreck on the shore" },
  { id: "igreja", name: "Igreja de São Romão", text: "Devoção aqui: +1.", k: "seita", s: "D", art: "a small baroque village church glowing with candlelight in the night fog" },
  { id: "floresta", name: "Floresta Antiga", text: "Custo 1 ou 2: +1.", k: "cheap", art: "an ancient misty rainforest with giant roots and floating golden spores" },
  { id: "cemiterio", name: "Cemitério", text: "Custo 5 ou 6: +2.", k: "big", art: "an old foggy graveyard with leaning crosses and a huge stone angel" },
  { id: "ruinas", name: "Ruínas do Limiar", text: "Só 2 por lado.", k: "small", art: "crumbling triangular stone ruins with a cracked glowing portal" },
  { id: "torre", name: "Torre de Rádio", text: "Fecha após o turno 4.", k: "closes", art: "a rusty radio tower on a hill with violet static lightning in a storm" },
  { id: "lago", name: "Lago Escuro", text: "Sem efeito.", k: "none", art: "a still black lake reflecting a full moon with mist over the water" },
].map((a) => ({ ...a, prompt: `Painterly dark fantasy landscape illustration, wide cinematic view, ${a.art}, moody atmosphere, no text, no people.` }));
export const ALTAR = Object.fromEntries(ALTARS.map((a) => [a.id, a]));

// Baralhos iniciais (12 cartas, só comuns e incomuns, que todo mundo tem).
export const STARTERS = {
  C: { name: "Brasília", cards: ["agente", "operador", "hacker", "delegado", "arquivista", "fiel", "coruja", "beata", "sobrevivente", "passageiro", "besta", "vigilante"] },
  K: { name: "Ilha Ducie", cards: ["passageiro", "sobrevivente", "faca", "gestante", "besta", "bestial", "agente", "fiel", "beata", "hacker", "delegado", "profeta"] },
  D: { name: "São Romão", cards: ["fiel", "coruja", "beata", "padre", "vigilante", "profeta", "agente", "operador", "passageiro", "sobrevivente", "besta", "delegado"] },
};
export const DECK_SIZE = 12;
export const isStarter = (id) => ["comum", "incomum"].includes(DEFS[id]?.rarity) && !DEFS[id]?.token;
