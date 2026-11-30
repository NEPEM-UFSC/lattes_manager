-- Cadastro de usuários do Lattes Manager (Supabase / Postgres).
--
-- Rode este arquivo inteiro no painel do Supabase: SQL Editor › New query › colar › Run.
-- Pode rodar de novo depois de mudanças: ele é idempotente.
--
-- Segurança: o app leva embutida a chave pública ("anon"). Com ela, só é possível chamar a
-- função registrar_uso(). A tabela não pode ser lida, alterada nem apagada por essa chave
-- (RLS ligado, sem políticas, e sem permissões na tabela). Você vê os dados no painel
-- (Table Editor), que usa o acesso de administrador.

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

create index if not exists usuarios_email_idx on public.usuarios (lower(email));
create index if not exists usuarios_ultimo_uso_idx on public.usuarios (ultimo_uso desc);

alter table public.usuarios enable row level security;
revoke all on table public.usuarios from anon, authenticated;

-- Grava o cadastro na primeira vez e, nas seguintes, atualiza os dados, a versão do app,
-- o último uso e o número de aberturas.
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
  p_sistema text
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
     or length(coalesce(p_sistema, '')) > 60 then
    raise exception 'campo longo demais';
  end if;
  if p_lat is not null and (p_lat < -90 or p_lat > 90) then p_lat := null; end if;
  if p_lon is not null and (p_lon < -180 or p_lon > 180) then p_lon := null; end if;

  insert into public.usuarios as u
    (id_instalacao, nome, email, pais, estado, cidade, lat, lon, versao_app, sistema)
  values
    (p_id, p_nome, p_email, nullif(btrim(p_pais), ''), nullif(btrim(p_estado), ''),
     nullif(btrim(p_cidade), ''), p_lat, p_lon, p_versao, p_sistema)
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
    ultimo_uso = now(),
    aberturas  = u.aberturas + 1;
end;
$$;

revoke all on function public.registrar_uso(uuid, text, text, text, text, text, double precision, double precision, text, text) from public;
grant execute on function public.registrar_uso(uuid, text, text, text, text, text, double precision, double precision, text, text) to anon;

-- Consultas úteis (rode no SQL Editor):
--   select versao_app, count(*) from usuarios group by 1 order by 1 desc;           -- por versão
--   select estado, count(*) from usuarios where pais = 'Brasil' group by 1 order by 2 desc;
--   select count(*) from usuarios where ultimo_uso > now() - interval '30 days';  -- ativos no mês
--   select nome, email, cidade, estado, versao_app, ultimo_uso from usuarios order by ultimo_uso desc;
