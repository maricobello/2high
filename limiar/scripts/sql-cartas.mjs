// Gera o INSERT da tabela cards a partir de src/cards.js (rode após mudar cartas).
import { ALL_CARDS } from "../src/cards.js";
const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
const rows = ALL_CARDS.map((d) => `(${q(d.id)}, ${q(d.name)}, ${q(d.deck)}, ${q(d.type)}, ${d.rarity ? q(d.rarity) : "null"}, ${d.qty})`);
console.log(`insert into public.cards (id, name, deck, type, rarity, starter_qty) values\n${rows.join(",\n")}\non conflict (id) do update set name = excluded.name, deck = excluded.deck, type = excluded.type, rarity = excluded.rarity, starter_qty = excluded.starter_qty;`);
