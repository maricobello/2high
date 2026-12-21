-- Módulo Rateio GD: cadastros duplicados na base (mesma UC com rateio > 0 em mais de uma usina).
-- A ferramenta só aponta e acompanha: a correção é feita pela equipe na base. A rotina diária
-- registra quando a duplicidade apareceu, quando foi vista pela última vez e quando sumiu da foto (corrigida).
create table if not exists rateio_duplicidades (
  empresa text not null default 'ALFA',
  chave text not null,              -- instalação só com dígitos, sem zeros à esquerda
  instalacao text not null,         -- grafia exibida
  usinas jsonb not null,            -- [{id, nome, pct}] na última foto em que apareceu
  competencia date not null,        -- foto em que foi vista pela última vez
  primeira_vez timestamptz not null default now(),
  ultima_vez timestamptz not null default now(),
  corrigida_em timestamptz,
  primary key (empresa, chave)
);

alter table rateio_duplicidades enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on rateio_duplicidades from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'aferi_app') then
    grant select, insert, update, delete on rateio_duplicidades to aferi_app;
  end if;
end $$;
