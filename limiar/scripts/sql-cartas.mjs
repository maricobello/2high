// Gera o INSERT da tabela cards a partir de src/cards.js (rode após mudar cartas).
import { POOL, isStarter } from "../src/cards.js";
const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
const rows = POOL.map((d) => `(${q(d.id)}, ${q(d.name)}, ${q(d.s)}, 'personagem', ${q(d.rarity)}, ${isStarter(d.id) ? 1 : 0})`);
console.log(`insert into public.cards (id, name, deck, type, rarity, starter_qty) values\n${rows.join(",\n")}\non conflict (id) do update set name = excluded.name, deck = excluded.deck, type = excluded.type, rarity = excluded.rarity, starter_qty = excluded.starter_qty;`);
