-- Cadastro de usuários do Lattes Manager (Supabase / Postgres).
--
-- Rode este arquivo inteiro no painel do Supabase: SQL Editor › New query › colar › Run.
-- Pode rodar de novo depois de mudanças: ele é idempotente.
--
-- Segurança: o app leva embutida a chave pública ("anon"). Com ela, só é possível chamar a
-- função registrar_uso(). A tabela não pode ser lida, alterada nem apagada por essa chave
-- (RLS ligado, sem políticas, e sem permissões na tabela). Você vê os dados no painel
-- (Table Editor), que usa o acesso de administrador. A chave também chama
-- estatisticas_publicas(), que devolve só totais (painel Sobre › Usuários).

create table if not exists public.usuarios (
  id_instalacao uuid primary key,
  nome          text not null,
  email         text not null,
  pais          text,
  estado        text,
  cidade        text,
  lat           double precision,
  lon           double precision,
  versao_app    text,
  sistema       text,
  primeiro_uso  timestamptz not null default now(),
  ultimo_uso    timestamptz not null default now(),
  aberturas     integer not null default 1
);

-- Categoria e instituição (incluídas no cadastro depois da 1.7.1). "add column if not exists" mantém as linhas
-- antigas, que ficam com estes campos vazios até o usuário completar o cadastro.
alter table public.usuarios add column if not exists categoria         text;
alter table public.usuarios add column if not exists categoria_outra   text;
alter table public.usuarios add column if not exists instituicao       text;
alter table public.usuarios add column if not exists instituicao_sigla text;
alter table public.usuarios add column if not exists instituicao_id    text;

create index if not exists usuarios_email_idx on public.usuarios (lower(email));
create index if not exists usuarios_ultimo_uso_idx on public.usuarios (ultimo_uso desc);

alter table public.usuarios enable row level security;
revoke all on table public.usuarios from anon, authenticated;

-- Dias de uso: uma linha por instalação por dia (preenchida por registrar_uso). Mesma proteção
-- da tabela usuarios: a chave pública não lê nem grava aqui diretamente.
create table if not exists public.uso_diario (
  dia           date not null,
  id_instalacao uuid not null,
  primary key (dia, id_instalacao)
);

alter table public.uso_diario enable row level security;
revoke all on table public.uso_diario from anon, authenticated;

-- Grava o cadastro na primeira vez e, nas seguintes, atualiza os dados, a versão do app,
-- o último uso e o número de aberturas.
--
-- Versões do app até a 1.7.1 chamam sem os parâmetros de categoria e instituição: eles têm
-- valor padrão (null), e então os valores já gravados são mantidos. A versão antiga da função
-- (só com os 10 parâmetros) é removida, senão o Postgres ficaria com duas e a chamada seria ambígua.
drop function if exists public.registrar_uso(uuid, text, text, text, text, text, double precision, double precision, text, text);

create or replace function public.registrar_uso(
  p_id      uuid,
  p_nome    text,
  p_email   text,
  p_pais    text,
  p_estado  text,
  p_cidade  text,
  p_lat     double precision,
  p_lon     double precision,
  p_versao  text,
  p_sistema text,
  p_categoria         text default null,
  p_categoria_outra   text default null,
  p_instituicao       text default null,
  p_instituicao_sigla text default null,
  p_instituicao_id    text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  p_nome  := btrim(coalesce(p_nome, ''));
  p_email := lower(btrim(coalesce(p_email, '')));
  if p_id is null then
    raise exception 'id_instalacao obrigatório';
  end if;
  if length(p_nome) < 2 or length(p_nome) > 200 then
    raise exception 'nome inválido';
  end if;
  if length(p_email) > 200 or p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'e-mail inválido';
  end if;
  if length(coalesce(p_pais, '')) > 100 or length(coalesce(p_estado, '')) > 100
     or length(coalesce(p_cidade, '')) > 150 or length(coalesce(p_versao, '')) > 30
     or length(coalesce(p_sistema, '')) > 60 or length(coalesce(p_categoria, '')) > 40
     or length(coalesce(p_categoria_outra, '')) > 100 or length(coalesce(p_instituicao, '')) > 250
     or length(coalesce(p_instituicao_sigla, '')) > 40 or length(coalesce(p_instituicao_id, '')) > 40 then
    raise exception 'campo longo demais';
  end if;
  p_categoria := nullif(lower(btrim(p_categoria)), '');
  if p_categoria is not null and p_categoria not in
     ('graduacao', 'mestrado', 'doutorado', 'posdoc', 'professor_superior', 'professor_basica',
      'pesquisador', 'tecnico', 'outra') then
    raise exception 'categoria inválida';
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then p_lat := null; end if;
  if p_lon is not null and (p_lon < -180 or p_lon > 180) then p_lon := null; end if;

  insert into public.usuarios as u
    (id_instalacao, nome, email, pais, estado, cidade, lat, lon, versao_app, sistema,
     categoria, categoria_outra, instituicao, instituicao_sigla, instituicao_id)
  values
    (p_id, p_nome, p_email, nullif(btrim(p_pais), ''), nullif(btrim(p_estado), ''),
     nullif(btrim(p_cidade), ''), p_lat, p_lon, p_versao, p_sistema,
     p_categoria, nullif(btrim(p_categoria_outra), ''), nullif(btrim(p_instituicao), ''),
     nullif(btrim(p_instituicao_sigla), ''), nullif(btrim(p_instituicao_id), ''))
  on conflict (id_instalacao) do update set
    nome       = excluded.nome,
    email      = excluded.email,
    pais       = excluded.pais,
    estado     = excluded.estado,
    cidade     = excluded.cidade,
    lat        = excluded.lat,
    lon        = excluded.lon,
    versao_app = excluded.versao_app,
    sistema    = excluded.sistema,
    -- chamada sem categoria/instituição (app antigo): mantém o que já estava gravado
    categoria         = case when p_categoria is null then u.categoria else excluded.categoria end,
    categoria_outra   = case when p_categoria is null then u.categoria_outra else excluded.categoria_outra end,
    instituicao       = case when p_instituicao is null then u.instituicao else excluded.instituicao end,
    instituicao_sigla = case when p_instituicao is null then u.instituicao_sigla else excluded.instituicao_sigla end,
    instituicao_id    = case when p_instituicao is null then u.instituicao_id else excluded.instituicao_id end,
    ultimo_uso = now(),
    aberturas  = u.aberturas + 1;

  -- uma linha por instalação por dia de uso (para ativos por dia e por mês)
  insert into public.uso_diario (dia, id_instalacao)
  values ((now() at time zone 'America/Sao_Paulo')::date, p_id)
  on conflict do nothing;
end;
$$;

revoke all on function public.registrar_uso(uuid, text, text, text, text, text, double precision, double precision, text, text, text, text, text, text, text) from public;
grant execute on function public.registrar_uso(uuid, text, text, text, text, text, double precision, double precision, text, text, text, text, text, text, text) to anon;

-- Estatísticas públicas para o painel Sobre › Usuários do app. Devolve só números agregados:
-- nenhum nome, e-mail, cidade ou coordenada sai daqui. Estados e países com menos de 3 usuários
-- vêm com n = null (o app mostra "1–2"), para que ninguém seja identificado pela localização.
-- Instituições (por_instituicao) só aparecem com 3 ou mais usuários, e só as 15 maiores.
-- Cidades (por_cidade, com a coordenada do município no IBGE) só aparecem com 2 ou mais usuários.
create or replace function public.estatisticas_publicas()
returns json
language sql
stable
security definer
set search_path = public
as $$
  with
    hoje as (select (now() at time zone 'America/Sao_Paulo')::date as d),
    u as (
      select *,
             (primeiro_uso at time zone 'America/Sao_Paulo')::date as dia_cad,
             lower(coalesce(pais, '')) in ('brasil', 'brazil') as br
      from usuarios
    )
  select json_build_object(
    'total',        (select count(*) from u),
    'ativos_hoje',  (select count(*) from u, hoje where (ultimo_uso at time zone 'America/Sao_Paulo')::date = hoje.d),
    'ativos_7d',    (select count(*) from u where ultimo_uso > now() - interval '7 days'),
    'ativos_30d',   (select count(*) from u where ultimo_uso > now() - interval '30 days'),
    'novos_hoje',   (select count(*) from u, hoje where dia_cad = hoje.d),
    'novos_7d',     (select count(*) from u where primeiro_uso > now() - interval '7 days'),
    'novos_30d',    (select count(*) from u where primeiro_uso > now() - interval '30 days'),
    'aberturas',    (select coalesce(sum(aberturas), 0) from u),
    'n_estados',    (select count(distinct estado) from u where br and estado is not null),
    'n_paises',     (select count(distinct lower(pais)) from u where pais is not null),
    'n_cidades',    (select count(distinct (lower(pais), lower(coalesce(estado, '')), lower(cidade))) from u where cidade is not null),
    'por_estado',   (select coalesce(json_agg(json_build_object('uf', estado, 'n', case when n >= 3 then n end) order by n desc), '[]')
                       from (select upper(estado) as estado, count(*) as n from u where br and estado is not null group by 1) t),
    'por_pais',     (select coalesce(json_agg(json_build_object('pais', pais, 'n', case when n >= 3 then n end) order by n desc), '[]')
                       from (select min(case when br then 'Brasil' else pais end) as pais, count(*) as n
                             from u where pais is not null group by lower(case when br then 'Brasil' else pais end)) t),
    'por_cidade',   (select coalesce(json_agg(json_build_object('cidade', cidade, 'uf', uf, 'lat', lat, 'lon', lon, 'n', n) order by n desc), '[]')
                       from (select min(cidade) as cidade, upper(estado) as uf,
                                    round(avg(lat)::numeric, 3) as lat, round(avg(lon)::numeric, 3) as lon, count(*) as n
                             from u where br and cidade is not null and estado is not null and lat is not null and lon is not null
                             group by lower(cidade), upper(estado)
                             having count(*) >= 2) t),
    'por_versao',   (select coalesce(json_agg(json_build_object('versao', versao_app, 'n', n) order by n desc), '[]')
                       from (select coalesce(versao_app, '?') as versao_app, count(*) as n from u group by 1) t),
    'por_categoria', (select coalesce(json_agg(json_build_object('categoria', categoria, 'n', n) order by n desc), '[]')
                       from (select coalesce(categoria, '?') as categoria, count(*) as n from u group by 1) t),
    'por_instituicao', (select coalesce(json_agg(json_build_object('instituicao', nome, 'sigla', sigla, 'n', n) order by n desc), '[]')
                       from (select min(instituicao) as nome, min(instituicao_sigla) as sigla, count(*) as n
                             from u where instituicao is not null
                             group by coalesce(instituicao_id, lower(instituicao))
                             having count(*) >= 3
                             order by 3 desc limit 15) t),
    'por_sistema',  (select coalesce(json_agg(json_build_object('sistema', s, 'n', n) order by n desc), '[]')
                       from (select coalesce(split_part(sistema, ' ', 1), '?') as s, count(*) as n from u group by 1) t),
    'novos_por_mes', (select coalesce(json_agg(json_build_object('mes', mes, 'n', n) order by mes), '[]')
                       from (select to_char(date_trunc('month', dia_cad), 'YYYY-MM') as mes, count(*) as n
                             from u where primeiro_uso > now() - interval '24 months' group by 1) t),
    'ativos_por_dia', (select coalesce(json_agg(json_build_object('dia', dia, 'n', n) order by dia), '[]')
                       from (select dia, count(*) as n from uso_diario, hoje
                             where dia > hoje.d - 60 group by dia) t),
    'atualizado_em', now()
  );
$$;

revoke all on function public.estatisticas_publicas() from public;
grant execute on function public.estatisticas_publicas() to anon;

-- Consultas úteis (rode no SQL Editor):
--   select versao_app, count(*) from usuarios group by 1 order by 1 desc;           -- por versão
--   select estado, count(*) from usuarios where pais = 'Brasil' group by 1 order by 2 desc;
--   select count(*) from usuarios where ultimo_uso > now() - interval '30 days';  -- ativos no mês
--   select nome, email, cidade, estado, versao_app, ultimo_uso from usuarios order by ultimo_uso desc;
--   select categoria, count(*) from usuarios group by 1 order by 2 desc;               -- por categoria
--   select instituicao, count(*) from usuarios group by 1 order by 2 desc;             -- por instituição
