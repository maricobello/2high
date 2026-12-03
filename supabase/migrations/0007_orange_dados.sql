-- Dados lidos do Orange System (somente leitura), por usina e competência.
-- O robô grava aqui o que consulta; nada é enviado de volta ao Orange.

-- Usinas do login do Orange
create table if not exists orange_usinas (
  id_usina integer primary key,
  nome text not null,
  apelido text,
  distribuidora text,
  atualizado_em timestamptz not null default now()
);

-- Energia da usina por mês (bloco Energia da Gestão de Usinas): injetada, estimada (contrato), compensada
create table if not exists orange_energia_mensal (
  id_usina integer not null,
  competencia date not null, -- 1º dia do mês
  injetada_kwh numeric,
  estimada_kwh numeric,
  compensada_kwh numeric,
  atualizado_em timestamptz not null default now(),
  primary key (id_usina, competencia)
);

-- UCs do rateio por competência (tela Unidade Rateio GD): percentual, saldo de créditos e consumo
create table if not exists orange_rateio_uc (
  id_usina integer not null,
  competencia date not null,
  instalacao text not null, -- só dígitos
  instalacao_formatada text,
  id_unidade text,
  apelido text,
  subgrupo text,
  percentual numeric,
  saldo_kwh numeric,
  consumo_compensavel_medio_kwh numeric,
  consumo_compensado_medio_kwh numeric,
  consumo_compensavel_mes_kwh numeric,
  energia_total_consumida_kwh numeric,
  rs_kwh numeric,
  atualizado_em timestamptz not null default now(),
  primary key (id_usina, competencia, instalacao)
);
create index if not exists orange_rateio_uc_instalacao_idx on orange_rateio_uc (instalacao, competencia);

-- Relatório Gerencial da usina por competência (versão aprovada quando houver): totais de consumo e R$
create table if not exists orange_relatorio_gerencial (
  id_usina integer not null,
  competencia date not null,
  versao_id text,
  aprovado boolean not null default false,
  aprovado_em text,
  ucs integer,
  consumo_kwh numeric,
  compensado_kwh numeric,
  saldo_kwh numeric,
  custo_cativo_rs numeric,
  fatura_recebida_rs numeric,
  custo_gd_rs numeric,
  economia_rs numeric,
  somas jsonb,
  atualizado_em timestamptz not null default now(),
  primary key (id_usina, competencia)
);

alter table orange_usinas enable row level security;
alter table orange_energia_mensal enable row level security;
alter table orange_rateio_uc enable row level security;
alter table orange_relatorio_gerencial enable row level security;
revoke all on orange_usinas, orange_energia_mensal, orange_rateio_uc, orange_relatorio_gerencial from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'aferi_app') then
    grant select, insert, update, delete on orange_usinas, orange_energia_mensal, orange_rateio_uc, orange_relatorio_gerencial to aferi_app;
  end if;
end $$;
