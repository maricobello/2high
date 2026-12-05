-- Casual: busca automática de adversário, sem pontos de ranking.
-- Revanche: depois de jogar com um amigo, "Jogar de novo" abre uma sala ligada à partida anterior
-- e o amigo entra nela sem digitar código.

alter table public.matches drop constraint if exists matches_kind_check;
alter table public.matches add constraint matches_kind_check check (kind in ('friend', 'ranked', 'casual'));
alter table public.matches add column if not exists rematch_of uuid;
create index if not exists matches_rematch on public.matches (rematch_of) where rematch_of is not null;
alter table public.queue add column if not exists kind text not null default 'ranked';

-- fila: só junta jogadores do mesmo tipo (ranqueada perto do Elo; casual por ordem de chegada)
create or replace function public.queue_match(p_deck jsonb, p_kind text default 'ranked')
returns uuid language plpgsql security definer set search_path = public as $$
declare r public.profiles; q public.queue; mid uuid; k text;
begin
  if auth.uid() is null then raise exception 'sem sessão'; end if;
  k := case when p_kind = 'casual' then 'casual' else 'ranked' end;
  perform check_deck(auth.uid(), p_deck);
  select * into r from profiles where id = auth.uid();
  delete from queue where created_at < now() - interval '30 seconds' and match_id is null;
  select * into q from queue where user_id <> auth.uid() and match_id is null and kind = k
    order by case when k = 'ranked' then abs(elo - r.elo) else 0 end, created_at limit 1 for update skip locked;
  if found then
    insert into matches (kind, status, seed, goal, p0, nick0, elo0, deck0, p1, nick1, elo1, deck1)
    select k, 'playing', floor(random() * 2147483647), 5, q.user_id, p.nick, p.elo, q.deck, auth.uid(), r.nick, r.elo, p_deck
    from profiles p where p.id = q.user_id
    returning id into mid;
    update queue set match_id = mid where user_id = q.user_id;
    delete from queue where user_id = auth.uid();
    return mid;
  end if;
  insert into queue (user_id, deck, elo, kind) values (auth.uid(), p_deck, r.elo, k)
  on conflict (user_id) do update set deck = excluded.deck, elo = excluded.elo, kind = excluded.kind, match_id = null, created_at = now();
  return null;
end $$;

create or replace function public.queue_ranked(p_deck jsonb)
returns uuid language sql security definer set search_path = public as $$
  select public.queue_match(p_deck, 'ranked');
$$;

-- revanche: o primeiro a pedir cria a sala; o segundo entra nela. Cada um usa o baralho da partida anterior.
create or replace function public.rematch(p_match uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m public.matches; x public.matches; me int; r public.profiles; mydeck jsonb; c text; i int; nid uuid;
begin
  if auth.uid() is null then raise exception 'sem sessão'; end if;
  select * into m from matches where id = p_match for update;
  me := case when auth.uid() = m.p0 then 0 when auth.uid() = m.p1 then 1 else null end;
  if me is null then raise exception 'você não está nesta partida'; end if;
  if m.kind <> 'friend' then raise exception 'revanche só em partidas entre amigos'; end if;
  if m.status in ('waiting', 'playing') then raise exception 'a partida ainda não terminou'; end if;
  mydeck := case when me = 0 then m.deck0 else m.deck1 end;
  perform check_deck(auth.uid(), mydeck);
  select * into r from profiles where id = auth.uid();
  select * into x from matches where rematch_of = p_match and status in ('waiting', 'playing') order by created_at desc limit 1 for update;
  if found then
    if x.status = 'playing' then return jsonb_build_object('id', x.id, 'status', 'playing'); end if;
    if x.p0 = auth.uid() then return jsonb_build_object('id', x.id, 'code', x.code, 'status', 'waiting'); end if;
    update matches set p1 = auth.uid(), nick1 = r.nick, elo1 = r.elo, deck1 = mydeck, status = 'playing', seen0 = now(), seen1 = now()
    where id = x.id;
    return jsonb_build_object('id', x.id, 'status', 'playing');
  end if;
  update matches set status = 'cancelled' where p0 = auth.uid() and status = 'waiting';
  loop
    c := '';
    for i in 1..5 loop
      c := c || substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1);
    end loop;
    exit when not exists (select 1 from matches where code = c and status in ('waiting', 'playing'));
  end loop;
  insert into matches (code, kind, seed, goal, p0, nick0, elo0, deck0, rematch_of)
  values (c, 'friend', floor(random() * 2147483647), 5, auth.uid(), r.nick, r.elo, mydeck, p_match)
  returning id into nid;
  return jsonb_build_object('id', nid, 'code', c, 'status', 'waiting');
end $$;

-- revanche pedida pelo adversário e ainda esperando (para a tela de resultado e o início)
create or replace function public.pending_rematch(p_match uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x public.matches;
begin
  if auth.uid() is null then return null; end if;
  select n.* into x from matches n join matches o on o.id = n.rematch_of
  where n.status = 'waiting' and n.p0 <> auth.uid() and auth.uid() in (o.p0, o.p1)
    and (p_match is null or o.id = p_match) and n.created_at > now() - interval '15 minutes'
  order by n.created_at desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('id', x.id, 'of', x.rematch_of, 'nick', x.nick0);
end $$;

-- desistir de uma sala que ainda ninguém entrou
create or replace function public.cancel_room(p_match uuid)
returns void language sql security definer set search_path = public as $$
  update matches set status = 'cancelled' where id = p_match and p0 = auth.uid() and status = 'waiting';
$$;
