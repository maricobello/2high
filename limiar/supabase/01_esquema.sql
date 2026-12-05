-- Iniciativa Limiar online: contas por apelido, coleção, pacotes, salas, partidas e ranking.
-- Toda escrita passa por funções (security definer) que conferem quem está chamando.

create table public.cards (
  id text primary key,
  name text not null,
  deck text not null,
  type text not null,
  rarity text check (rarity in ('comum', 'incomum', 'rara', 'lendaria')),
  starter_qty int not null default 0
);

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  nick text not null unique check (char_length(nick) between 3 and 16 and nick ~ '^[A-Za-z0-9_À-ÿ]+$'),
  elo int not null default 1000,
  wins int not null default 0,
  losses int not null default 0,
  ranked_games int not null default 0,
  pack_tokens int not null default 3,
  pack_clock timestamptz not null default now(),
  packs_opened int not null default 0,
  created_at timestamptz not null default now()
);

create table public.collection (
  user_id uuid not null references public.profiles on delete cascade,
  card_id text not null references public.cards,
  qty int not null default 0,
  foil int not null default 0,
  primary key (user_id, card_id)
);

create table public.decks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.pack_log (
  id bigserial primary key,
  user_id uuid not null references public.profiles on delete cascade,
  cards jsonb not null,
  opened_at timestamptz not null default now()
);

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  kind text not null check (kind in ('friend', 'ranked')),
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'done', 'disputed', 'cancelled')),
  seed bigint not null,
  goal int not null default 5,
  p0 uuid references public.profiles,
  p1 uuid references public.profiles,
  nick0 text, nick1 text,
  elo0 int, elo1 int,
  deck0 jsonb, deck1 jsonb,
  report0 int, report1 int,
  winner int,
  elo_delta int,
  seen0 timestamptz default now(),
  seen1 timestamptz default now(),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index on public.matches (status, kind);

create table public.moves (
  match_id uuid not null references public.matches on delete cascade,
  seq int not null,
  player int not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  primary key (match_id, seq)
);

create table public.queue (
  user_id uuid primary key references public.profiles on delete cascade,
  deck jsonb not null,
  elo int not null,
  goal int not null default 5,
  match_id uuid,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- RLS
alter table public.cards enable row level security;
alter table public.profiles enable row level security;
alter table public.collection enable row level security;
alter table public.decks enable row level security;
alter table public.pack_log enable row level security;
alter table public.matches enable row level security;
alter table public.moves enable row level security;
alter table public.queue enable row level security;

create policy "cartas públicas" on public.cards for select using (true);
create policy "perfis públicos" on public.profiles for select using (true);
create policy "coleção própria" on public.collection for select using (user_id = auth.uid());
create policy "baralhos próprios" on public.decks for select using (user_id = auth.uid());
create policy "apaga baralho próprio" on public.decks for delete using (user_id = auth.uid());
create policy "pacotes próprios" on public.pack_log for select using (user_id = auth.uid());
create policy "partidas dos participantes" on public.matches for select using (auth.uid() in (p0, p1));
create policy "jogadas dos participantes" on public.moves for select using (
  exists (select 1 from public.matches m where m.id = match_id and auth.uid() in (m.p0, m.p1))
);

alter publication supabase_realtime add table public.moves, public.matches;

-- ---------------------------------------------------------------- perfil
create or replace function public.ensure_profile(p_nick text)
returns public.profiles language plpgsql security definer set search_path = public as $$
declare r public.profiles;
begin
  if auth.uid() is null then raise exception 'sem sessão'; end if;
  select * into r from profiles where id = auth.uid();
  if found then return r; end if;
  if exists (select 1 from profiles where lower(nick) = lower(trim(p_nick))) then
    raise exception 'apelido em uso';
  end if;
  insert into profiles (id, nick) values (auth.uid(), trim(p_nick)) returning * into r;
  return r;
end $$;

-- ---------------------------------------------------------------- pacotes
create or replace function public.refresh_packs(p_uid uuid)
returns public.profiles language plpgsql security definer set search_path = public as $$
declare r public.profiles; n int;
begin
  select * into r from profiles where id = p_uid for update;
  n := floor(extract(epoch from (now() - r.pack_clock)) / 7200);
  if r.pack_tokens >= 3 then
    update profiles set pack_clock = now() where id = p_uid returning * into r;
  elsif n > 0 then
    update profiles set
      pack_tokens = least(3, pack_tokens + n),
      pack_clock = case when pack_tokens + n >= 3 then now() else pack_clock + n * interval '2 hours' end
    where id = p_uid returning * into r;
  end if;
  return r;
end $$;
revoke execute on function public.refresh_packs(uuid) from public, anon, authenticated;

create or replace function public.pack_status()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.profiles;
begin
  r := refresh_packs(auth.uid());
  return jsonb_build_object('tokens', r.pack_tokens, 'max', 3,
    'next_at', case when r.pack_tokens < 3 then r.pack_clock + interval '2 hours' end, 'now', now());
end $$;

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
    if i < 3 then
      rar := case when roll < 0.62 then 'comum' when roll < 0.92 then 'incomum' when roll < 0.99 then 'rara' else 'lendaria' end;
    else
      rar := case when roll < 0.55 then 'incomum' when roll < 0.90 then 'rara' else 'lendaria' end;
    end if;
    select id into cid from cards where rarity = rar order by random() limit 1;
    is_foil := random() < 0.06;
    was_new := not exists (select 1 from collection where user_id = auth.uid() and card_id = cid and qty > 0)
      and (select starter_qty from cards where id = cid) = 0;
    insert into collection (user_id, card_id, qty, foil) values (auth.uid(), cid, 1, case when is_foil then 1 else 0 end)
    on conflict (user_id, card_id) do update set qty = collection.qty + 1, foil = collection.foil + case when is_foil then 1 else 0 end;
    out := out || jsonb_build_object('id', cid, 'rarity', rar, 'foil', is_foil, 'new', was_new);
  end loop;
  insert into pack_log (user_id, cards) values (auth.uid(), out);
  return out;
end $$;

-- ---------------------------------------------------------------- baralhos
create or replace function public.check_deck(p_uid uuid, p_deck jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare bad text; nmain int; nmats int;
begin
  nmain := jsonb_array_length(p_deck->'main');
  nmats := jsonb_array_length(p_deck->'mats');
  if nmain <> 43 or nmats <> 16 then raise exception 'baralho com tamanho inválido'; end if;
  if not exists (select 1 from cards where id = p_deck->>'grand' and type = 'grand') then raise exception 'grande ritual inválido'; end if;
  select u.id into bad
  from (
    select value as id, count(*) as n
    from (select jsonb_array_elements_text(p_deck->'main') as value union all select jsonb_array_elements_text(p_deck->'mats')) x
    group by value
  ) u
  left join cards c on c.id = u.id
  left join collection col on col.user_id = p_uid and col.card_id = u.id
  where c.id is null or u.n > 3 or u.n > c.starter_qty + coalesce(col.qty, 0)
  limit 1;
  if found then raise exception 'carta não disponível: %', coalesce(bad, '?'); end if;
end $$;
revoke execute on function public.check_deck(uuid, jsonb) from public, anon, authenticated;

create or replace function public.save_deck(p_id uuid, p_name text, p_data jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if auth.uid() is null then raise exception 'sem sessão'; end if;
  perform check_deck(auth.uid(), p_data);
  if p_id is not null and exists (select 1 from decks where id = p_id and user_id = auth.uid()) then
    update decks set name = p_name, data = p_data, updated_at = now() where id = p_id returning id into rid;
  else
    if (select count(*) from decks where user_id = auth.uid()) >= 20 then raise exception 'limite de 20 baralhos'; end if;
    insert into decks (user_id, name, data) values (auth.uid(), p_name, p_data) returning id into rid;
  end if;
  return rid;
end $$;

-- ---------------------------------------------------------------- salas e fila
create or replace function public.create_room(p_deck jsonb, p_goal int default 5)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.profiles; m public.matches; c text; i int;
begin
  if auth.uid() is null then raise exception 'sem sessão'; end if;
  perform check_deck(auth.uid(), p_deck);
  select * into r from profiles where id = auth.uid();
  update matches set status = 'cancelled' where p0 = auth.uid() and status = 'waiting';
  loop
    c := '';
    for i in 1..5 loop
      c := c || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1);
    end loop;
    exit when not exists (select 1 from matches where code = c and status in ('waiting', 'playing'));
  end loop;
  insert into matches (code, kind, seed, goal, p0, nick0, elo0, deck0)
  values (c, 'friend', floor(random() * 2147483647), case when p_goal = 7 then 7 else 5 end, auth.uid(), r.nick, r.elo, p_deck)
  returning * into m;
  return jsonb_build_object('id', m.id, 'code', m.code);
end $$;

create or replace function public.join_room(p_code text, p_deck jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.profiles; m public.matches;
begin
  if auth.uid() is null then raise exception 'sem sessão'; end if;
  perform check_deck(auth.uid(), p_deck);
  select * into r from profiles where id = auth.uid();
  select * into m from matches where code = upper(trim(p_code)) and status = 'waiting' for update;
  if not found then raise exception 'sala não encontrada'; end if;
  if m.p0 = auth.uid() then raise exception 'esta sala é sua: envie o código ao seu amigo'; end if;
  update matches set p1 = auth.uid(), nick1 = r.nick, elo1 = r.elo, deck1 = p_deck, status = 'playing', seen0 = now(), seen1 = now()
  where id = m.id;
  return m.id;
end $$;

create or replace function public.queue_ranked(p_deck jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.profiles; q public.queue; mid uuid;
begin
  if auth.uid() is null then raise exception 'sem sessão'; end if;
  perform check_deck(auth.uid(), p_deck);
  select * into r from profiles where id = auth.uid();
  delete from queue where created_at < now() - interval '30 seconds' and match_id is null;
  select * into q from queue where user_id <> auth.uid() and match_id is null
    order by abs(elo - r.elo), created_at limit 1 for update skip locked;
  if found then
    insert into matches (kind, status, seed, goal, p0, nick0, elo0, deck0, p1, nick1, elo1, deck1)
    select 'ranked', 'playing', floor(random() * 2147483647), 5, q.user_id, p.nick, p.elo, q.deck, auth.uid(), r.nick, r.elo, p_deck
    from profiles p where p.id = q.user_id
    returning id into mid;
    update queue set match_id = mid where user_id = q.user_id;
    delete from queue where user_id = auth.uid();
    return mid;
  end if;
  insert into queue (user_id, deck, elo) values (auth.uid(), p_deck, r.elo)
  on conflict (user_id) do update set deck = excluded.deck, elo = excluded.elo, match_id = null, created_at = now();
  return null;
end $$;

create or replace function public.poll_queue()
returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid;
begin
  select match_id into mid from queue where user_id = auth.uid();
  if mid is not null then delete from queue where user_id = auth.uid(); end if;
  update queue set created_at = now() where user_id = auth.uid();
  return mid;
end $$;

create or replace function public.leave_queue()
returns void language sql security definer set search_path = public as $$
  delete from queue where user_id = auth.uid() and match_id is null;
$$;

-- ---------------------------------------------------------------- jogadas
create or replace function public.push_move(p_match uuid, p_seq int, p_payload jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare m public.matches; me int; nxt int;
begin
  select * into m from matches where id = p_match;
  if not found or m.status <> 'playing' then raise exception 'partida encerrada'; end if;
  me := case when auth.uid() = m.p0 then 0 when auth.uid() = m.p1 then 1 else null end;
  if me is null then raise exception 'você não está nesta partida'; end if;
  select coalesce(max(seq), -1) + 1 into nxt from moves where match_id = p_match;
  if p_seq <> nxt then raise exception 'fora de ordem: esperado %', nxt; end if;
  insert into moves (match_id, seq, player, payload) values (p_match, p_seq, me, p_payload);
  if me = 0 then update matches set seen0 = now() where id = p_match;
  else update matches set seen1 = now() where id = p_match; end if;
end $$;

create or replace function public.heartbeat(p_match uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.matches;
begin
  update matches set seen0 = case when p0 = auth.uid() then now() else seen0 end,
                     seen1 = case when p1 = auth.uid() then now() else seen1 end
  where id = p_match and auth.uid() in (p0, p1) returning * into m;
  return jsonb_build_object('status', m.status, 'seen0', m.seen0, 'seen1', m.seen1, 'now', now(), 'winner', m.winner);
end $$;

-- ---------------------------------------------------------------- resultado e ranking
create or replace function public.finalize_match(p_match uuid, p_winner int)
returns void language plpgsql security definer set search_path = public as $$
declare m public.matches; ea float; delta int; wid uuid; lid uuid;
begin
  select * into m from matches where id = p_match for update;
  if m.status <> 'playing' then return; end if;
  wid := case when p_winner = 0 then m.p0 else m.p1 end;
  lid := case when p_winner = 0 then m.p1 else m.p0 end;
  delta := 0;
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
  if m.status = 'playing' then
    if me = 0 then update matches set report0 = p_winner where id = p_match returning * into m;
    else update matches set report1 = p_winner where id = p_match returning * into m; end if;
    -- quem admite a derrota encerra na hora; vitória precisa da confirmação do outro lado
    if p_winner <> me or (m.report0 is not null and m.report0 = m.report1) then
      perform finalize_match(p_match, p_winner);
    elsif m.report0 is not null and m.report1 is not null and m.report0 <> m.report1 then
      update matches set status = 'disputed', finished_at = now() where id = p_match;
    end if;
  end if;
  select * into m from matches where id = p_match;
  return jsonb_build_object('status', m.status, 'winner', m.winner, 'elo_delta', m.elo_delta);
end $$;

create or replace function public.claim_abandon(p_match uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.matches; me int; other_seen timestamptz;
begin
  select * into m from matches where id = p_match;
  me := case when auth.uid() = m.p0 then 0 when auth.uid() = m.p1 then 1 else null end;
  if me is null or m.status <> 'playing' then raise exception 'indisponível'; end if;
  other_seen := case when me = 0 then m.seen1 else m.seen0 end;
  if other_seen > now() - interval '90 seconds' then raise exception 'o adversário ainda está conectado'; end if;
  perform finalize_match(p_match, me);
  return jsonb_build_object('status', 'done', 'winner', me);
end $$;

create or replace view public.leaderboard with (security_invoker = true) as
  select nick, elo, wins, losses, ranked_games from public.profiles where ranked_games > 0 order by elo desc limit 100;
