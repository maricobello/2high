-- Três Altares: novas cartas, baralhos de 12 diferentes, jogadas por turno e empate.
-- As cartas antigas deixam de existir: coleções, baralhos e partidas abertas são zerados.

update public.matches set status = 'cancelled' where status in ('waiting', 'playing');
delete from public.queue;
delete from public.decks;
delete from public.collection;
delete from public.cards;

-- jogadas: uma por jogador por turno
alter table public.moves add column if not exists t int;
create unique index if not exists moves_player_turn on public.moves (match_id, player, t);

create or replace function public.push_play(p_match uuid, p_t int, p_payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare m public.matches; me int; nxt int;
begin
  select * into m from matches where id = p_match for update;
  if not found or m.status <> 'playing' then raise exception 'partida encerrada'; end if;
  me := case when auth.uid() = m.p0 then 0 when auth.uid() = m.p1 then 1 else null end;
  if me is null then raise exception 'você não está nesta partida'; end if;
  if p_t < 1 or p_t > 6 then raise exception 'turno inválido'; end if;
  if exists (select 1 from moves where match_id = p_match and player = me and t = p_t) then raise exception 'jogada já enviada'; end if;
  select coalesce(max(seq), -1) + 1 into nxt from moves where match_id = p_match;
  insert into moves (match_id, seq, player, t, payload) values (p_match, nxt, me, p_t, p_payload);
  if me = 0 then update matches set seen0 = now() where id = p_match;
  else update matches set seen1 = now() where id = p_match; end if;
end $$;
revoke execute on function public.push_move(uuid, int, jsonb) from public, anon, authenticated;

-- baralho: 12 cartas diferentes, todas disponíveis para o jogador
create or replace function public.check_deck(p_uid uuid, p_deck jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare bad text; n int; nd int;
begin
  if jsonb_typeof(p_deck->'cards') <> 'array' then raise exception 'baralho inválido'; end if;
  select count(*), count(distinct value) into n, nd from jsonb_array_elements_text(p_deck->'cards');
  if n <> 12 or nd <> 12 then raise exception 'o baralho precisa de 12 cartas diferentes'; end if;
  select x.value into bad
  from jsonb_array_elements_text(p_deck->'cards') x
  left join cards c on c.id = x.value
  left join collection col on col.user_id = p_uid and col.card_id = x.value
  where c.id is null or c.starter_qty + coalesce(col.qty, 0) < 1
  limit 1;
  if found then raise exception 'carta não disponível: %', coalesce(bad, '?'); end if;
end $$;
revoke execute on function public.check_deck(uuid, jsonb) from public, anon, authenticated;

-- pacote: 3 cartas; dentro da raridade sorteada, prefere as que o jogador ainda não tem
create or replace function public.open_pack()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.profiles; out jsonb := '[]'::jsonb; i int; roll float; rar text; cid text; is_foil bool; was_new bool;
begin
  if auth.uid() is null then raise exception 'sem sessão'; end if;
  r := refresh_packs(auth.uid());
  if r.pack_tokens < 1 then raise exception 'sem pacotes'; end if;
  update profiles set pack_tokens = pack_tokens - 1, packs_opened = packs_opened + 1,
    pack_clock = case when pack_tokens >= 3 then now() else pack_clock end
  where id = auth.uid();
  for i in 1..3 loop
    roll := random();
    if i = 1 then
      rar := case when roll < 0.30 then 'comum' when roll < 0.60 then 'incomum' when roll < 0.95 then 'rara' else 'lendaria' end;
    elsif i = 2 then
      rar := case when roll < 0.85 then 'rara' else 'lendaria' end;
    else
      rar := case when roll < 0.70 then 'rara' else 'lendaria' end;
    end if;
    select c.id into cid from cards c
      left join collection col on col.user_id = auth.uid() and col.card_id = c.id
      where c.rarity = rar
      order by (c.starter_qty + coalesce(col.qty, 0) > 0), random() limit 1;
    is_foil := random() < 0.08;
    was_new := not exists (select 1 from collection where user_id = auth.uid() and card_id = cid and qty > 0)
      and (select starter_qty from cards where id = cid) = 0;
    insert into collection (user_id, card_id, qty, foil) values (auth.uid(), cid, 1, case when is_foil then 1 else 0 end)
    on conflict (user_id, card_id) do update set qty = collection.qty + 1, foil = collection.foil + case when is_foil then 1 else 0 end;
    out := out || jsonb_build_object('id', cid, 'rarity', rar, 'foil', is_foil, 'new', was_new);
  end loop;
  insert into pack_log (user_id, cards) values (auth.uid(), out);
  return out;
end $$;

-- resultado com empate (p_winner = -1): sem pontos, sem pacote
create or replace function public.finalize_match(p_match uuid, p_winner int)
returns void language plpgsql security definer set search_path = public as $$
declare m public.matches; ea float; delta int; wid uuid; lid uuid;
begin
  select * into m from matches where id = p_match for update;
  if m.status <> 'playing' then return; end if;
  delta := 0;
  if p_winner = -1 then
    if m.kind = 'ranked' then update profiles set ranked_games = ranked_games + 1 where id in (m.p0, m.p1); end if;
    update matches set status = 'done', winner = -1, elo_delta = 0, finished_at = now() where id = p_match;
    return;
  end if;
  wid := case when p_winner = 0 then m.p0 else m.p1 end;
  lid := case when p_winner = 0 then m.p1 else m.p0 end;
  if m.kind = 'ranked' then
    ea := 1.0 / (1 + power(10, ((select elo from profiles where id = lid) - (select elo from profiles where id = wid)) / 400.0));
    delta := greatest(4, round(32 * (1 - ea)));
    update profiles set elo = elo + delta, wins = wins + 1, ranked_games = ranked_games + 1,
      pack_tokens = least(pack_tokens + 1, 5) where id = wid;
    update profiles set elo = greatest(100, elo - delta), losses = losses + 1, ranked_games = ranked_games + 1 where id = lid;
  else
    update profiles set wins = wins + 1 where id = wid;
    update profiles set losses = losses + 1 where id = lid;
  end if;
  update matches set status = 'done', winner = p_winner, elo_delta = delta, finished_at = now() where id = p_match;
end $$;
revoke execute on function public.finalize_match(uuid, int) from public, anon, authenticated;

create or replace function public.report_result(p_match uuid, p_winner int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.matches; me int;
begin
  select * into m from matches where id = p_match for update;
  if not found then raise exception 'partida não encontrada'; end if;
  me := case when auth.uid() = m.p0 then 0 when auth.uid() = m.p1 then 1 else null end;
  if me is null then raise exception 'você não está nesta partida'; end if;
  if p_winner not in (-1, 0, 1) then raise exception 'resultado inválido'; end if;
  if m.status = 'playing' then
    if me = 0 then update matches set report0 = p_winner where id = p_match returning * into m;
    else update matches set report1 = p_winner where id = p_match returning * into m; end if;
    -- admitir a derrota encerra na hora; vitória e empate precisam dos dois lados
    if (p_winner >= 0 and p_winner <> me) or (m.report0 is not null and m.report0 = m.report1) then
      perform finalize_match(p_match, p_winner);
    elsif m.report0 is not null and m.report1 is not null and m.report0 <> m.report1 then
      update matches set status = 'disputed', finished_at = now() where id = p_match;
    end if;
  end if;
  select * into m from matches where id = p_match;
  return jsonb_build_object('status', m.status, 'winner', m.winner, 'elo_delta', m.elo_delta);
end $$;
insert into public.cards (id, name, deck, type, rarity, starter_qty) values
('agente', 'Agente Secreto', 'C', 'personagem', 'comum', 1),
('operador', 'Operador', 'C', 'personagem', 'comum', 1),
('hacker', 'Hacker do Planalto', 'C', 'personagem', 'comum', 1),
('delegado', 'Delegado Nogueira', 'C', 'personagem', 'incomum', 1),
('arquivista', 'César, o Arquivista', 'C', 'personagem', 'incomum', 1),
('informante', 'Karina, a Informante', 'C', 'personagem', 'rara', 0),
('voz', 'Voz do Mensageiro', 'C', 'personagem', 'rara', 0),
('censora', 'A Censora', 'C', 'personagem', 'rara', 0),
('vortice', 'O Vórtice', 'C', 'personagem', 'lendaria', 0),
('mensageiro', 'O Mensageiro', 'C', 'personagem', 'lendaria', 0),
('passageiro', 'Náufrago', 'K', 'personagem', 'comum', 1),
('sobrevivente', 'Sobrevivente', 'K', 'personagem', 'comum', 1),
('faca', 'Rapaz da Faca', 'K', 'personagem', 'comum', 1),
('gestante', 'Alexandra', 'K', 'personagem', 'incomum', 1),
('besta', 'A Besta', 'K', 'personagem', 'incomum', 1),
('bestial', 'JC Bestial', 'K', 'personagem', 'incomum', 1),
('assassino', 'O Assassino', 'K', 'personagem', 'rara', 0),
('ritualista', 'Ritualista de Sangue', 'K', 'personagem', 'rara', 0),
('devorador', 'O Devorador', 'K', 'personagem', 'lendaria', 0),
('algoz', 'O Algoz', 'K', 'personagem', 'lendaria', 0),
('fiel', 'Fiel de São Romão', 'D', 'personagem', 'comum', 1),
('coruja', 'Coruja Vigia', 'D', 'personagem', 'comum', 1),
('beata', 'Dona Beata', 'D', 'personagem', 'comum', 1),
('padre', 'Padre Reverendo', 'D', 'personagem', 'incomum', 1),
('vigilante', 'Jackson, o Vigilante', 'D', 'personagem', 'incomum', 1),
('profeta', 'Daniel, o Profeta', 'D', 'personagem', 'incomum', 1),
('curandeira', 'Roberta, a Curandeira', 'D', 'personagem', 'rara', 0),
('guardia', 'Guardiã da Vigília', 'D', 'personagem', 'rara', 0),
('selo', 'Douglas, Guardião do Selo', 'D', 'personagem', 'rara', 0),
('vigia', 'O Vigia', 'D', 'personagem', 'lendaria', 0)
on conflict (id) do update set name = excluded.name, deck = excluded.deck, type = excluded.type, rarity = excluded.rarity, starter_qty = excluded.starter_qty;
