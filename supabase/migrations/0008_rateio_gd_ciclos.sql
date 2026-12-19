-- Módulo Rateio GD (estilo base): cada rateio calculado e salvo pelo analista, por competência.
-- Lê os dados que o robô guardou da base (0007) e grava aqui o resultado do motor (Rust/wasm).
create table if not exists rateio_gd_ciclos (
  id bigint generated always as identity primary key,
  competencia date not null,
  metodo text not null,
  fonte text not null,
  params jsonb not null,
  kpis jsonb not null,
  resultado jsonb not null,
  usinas integer not null default 0,
  ucs integer not null default 0,
  criado_por text,
  criado_em timestamptz not null default now()
);
create index if not exists rateio_gd_ciclos_comp on rateio_gd_ciclos (competencia desc, criado_em desc);

alter table rateio_gd_ciclos enable row level security;
revoke all on rateio_gd_ciclos from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'aferi_app') then
    grant select, insert, delete on rateio_gd_ciclos to aferi_app;
  end if;
end $$;
