-- Dados de GD lidos do Orange System (somente leitura no Orange), por competência.
-- competencia = primeiro dia do mês. Uma linha por usina/mês (geração) ou usina/mês/UC (rateio, faturas).

create table if not exists orange_usinas (
  id_usina integer primary key,
  nome text not null,
  apelido text,
  distribuidora text,
  atualizado_em timestamptz not null default now()
);

-- Bloco Energia da Gestão de Usinas de GD (kWh por mês).
create table if not exists orange_geracao (
  id_usina integer not null references orange_usinas(id_usina) on delete cascade,
  competencia date not null,
  injetada_kwh numeric,
  estimada_kwh numeric,
  compensada_kwh numeric,
  atualizado_em timestamptz not null default now(),
  primary key (id_usina, competencia)
);

-- Unidade Rateio GD: percentual, médias e saldo de créditos de cada UC.
create table if not exists orange_rateio (
  id_usina integer not null references orange_usinas(id_usina) on delete cascade,
  competencia date not null,
  instalacao text not null,
  id_unidade text,
  apelido text,
  subgrupo text,
  percentual numeric,
  saldo_kwh numeric,
  compensavel_kwh numeric,
  compensado_kwh numeric,
  rs_kwh numeric,
  atualizado_em timestamptz not null default now(),
  primary key (id_usina, competencia, instalacao)
);

-- Relatório Gerencial: consumo, compensação e valores da fatura de cada UC.
create table if not exists orange_faturas (
  id_usina integer not null references orange_usinas(id_usina) on delete cascade,
  competencia date not null,
  instalacao text not null,
  instalacao_antiga text,
  apelido text,
  cliente text,
  modelo integer,
  percentual numeric,
  consumo_kwh numeric,
  compensado_kwh numeric,
  saldo_mensal_kwh numeric,
  tarifa_cativo numeric,
  custo_cativo_rs numeric,
  fatura_recebida_rs numeric,
  custo_gd_rs numeric,
  economia_rs numeric,
  atualizado_em timestamptz not null default now(),
  primary key (id_usina, competencia, instalacao)
);

create index if not exists orange_geracao_comp_idx on orange_geracao (competencia);
create index if not exists orange_rateio_comp_idx on orange_rateio (competencia);
create index if not exists orange_faturas_comp_idx on orange_faturas (competencia);

-- Saldo de créditos por UC e competência (vem da Unidade Rateio GD).
create or replace view orange_saldo_creditos with (security_invoker = true) as
  select id_usina, competencia, instalacao, apelido, saldo_kwh, atualizado_em from orange_rateio;

alter table orange_usinas enable row level security;
alter table orange_geracao enable row level security;
alter table orange_rateio enable row level security;
alter table orange_faturas enable row level security;
revoke all on orange_usinas, orange_geracao, orange_rateio, orange_faturas, orange_saldo_creditos from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'aferi_app') then
    grant select, insert, update, delete on orange_usinas, orange_geracao, orange_rateio, orange_faturas to aferi_app;
    grant select on orange_saldo_creditos to aferi_app;
  end if;
end $$;
