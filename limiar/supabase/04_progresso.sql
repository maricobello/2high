-- Progresso: XP e nível (cada nível dá 1 pacote), sequência de vitórias e
-- primeira vitória do dia (+1 pacote). O servidor decide quanto XP cada partida vale.
alter table public.profiles add column if not exists xp int not null default 0;
alter table public.profiles add column if not exists level int not null default 1;
alter table public.profiles add column if not exists streak int not null default 0;
alter table public.profiles add column if not exists best_streak int not null default 0;
alter table public.profiles add column if not exists daily_win_on date;
alter table public.profiles add column if not exists last_xp_at timestamptz;
alter table public.matches add column if not exists xp0 boolean not null default false;
alter table public.matches add column if not exists xp1 boolean not null default false;

-- p_mode: 'ai' (treino) ou 'online' (p_match obrigatório). p_result: 1 venceu, 0 empate, -1 perdeu.
create or replace function public.grant_xp(p_mode text, p_result int, p_match uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.profiles; m public.matches; me int; gain int; res int; daily bool := false; ups int := 0; need int;
begin
  if auth.uid() is null then raise exception 'sem sessão'; end if;
  select * into r from profiles where id = auth.uid() for update;
  if not found then raise exception 'sem perfil'; end if;
  if p_mode = 'online' then
    select * into m from matches where id = p_match for update;
    me := case when auth.uid() = m.p0 then 0 when auth.uid() = m.p1 then 1 else null end;
    if me is null or m.status <> 'done' then raise exception 'partida ainda não terminou'; end if;
    if (me = 0 and m.xp0) or (me = 1 and m.xp1) then raise exception 'xp já recebido'; end if;
    if me = 0 then update matches set xp0 = true where id = p_match; else update matches set xp1 = true where id = p_match; end if;
    res := case when m.winner = -1 then 0 when m.winner = me then 1 else -1 end;
    gain := case res when 1 then 50 when 0 then 30 else 20 end;
  else
    if r.last_xp_at is not null and r.last_xp_at > now() - interval '75 seconds' then raise exception 'cedo demais'; end if;
    res := greatest(-1, least(1, coalesce(p_result, -1)));
    gain := case res when 1 then 25 when 0 then 15 else 10 end;
  end if;
  if res = 1 then
    r.streak := r.streak + 1;
    gain := gain + least(25, 5 * (r.streak - 1));
    if r.daily_win_on is null or r.daily_win_on < current_date then
      daily := true;
      r.daily_win_on := current_date;
      r.pack_tokens := least(9, r.pack_tokens + 1);
    end if;
  else
    r.streak := 0;
  end if;
  r.best_streak := greatest(r.best_streak, r.streak);
  r.xp := r.xp + gain;
  loop
    need := 100 + 20 * (r.level - 1);
    exit when r.xp < need;
    r.xp := r.xp - need;
    r.level := r.level + 1;
    ups := ups + 1;
    r.pack_tokens := least(9, r.pack_tokens + 1);
  end loop;
  update profiles set xp = r.xp, level = r.level, streak = r.streak, best_streak = r.best_streak,
    daily_win_on = r.daily_win_on, pack_tokens = r.pack_tokens, last_xp_at = now()
  where id = auth.uid();
  return jsonb_build_object('gain', gain, 'xp', r.xp, 'level', r.level, 'need', 100 + 20 * (r.level - 1),
    'levels', ups, 'daily', daily, 'streak', r.streak, 'result', res);
end $$;

create or replace function public.pack_status()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.profiles;
begin
  r := refresh_packs(auth.uid());
  return jsonb_build_object('tokens', r.pack_tokens, 'max', 3,
    'next_at', case when r.pack_tokens < 3 then r.pack_clock + interval '2 hours' end, 'now', now());
end $$;
