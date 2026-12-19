-- SIMUB · Endurecimiento tras la auditoría del 19 dic 2026.

-- 1) Nadie salvo el dueño crea objetos en el esquema public (evita que un usuario "sembrara" una función
--    u operador con el mismo nombre que usa una función security definer).
revoke create on schema public from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke create on schema public from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke create on schema public from authenticated'; end if;
end $$;

-- 2) Hitos sin SQL dinámico: cada hito actualiza su columna con CASE (antes: execute format('h_%s') con lista blanca).
create or replace function panel_bitacora(p_servicio uuid, p_texto text, p_hito text default null,
  p_lat double precision default null, p_lon double precision default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_txt text := nullif(trim(p_texto), ''); s servicios%rowtype;
begin
  if mi_rol() is null then raise exception 'sin_permiso' using errcode = '42501'; end if;
  select * into s from servicios where id = p_servicio for update;
  if not found then raise exception 'no_existe' using errcode = 'P0002'; end if;
  if p_hito is not null then
    if p_hito not in ('despacho', 'llegada', 'disponible', 'base') then raise exception 'hito_invalido' using errcode = '22023'; end if;
    update servicios set
      h_despacho   = case when p_hito = 'despacho'   then coalesce(h_despacho, now())   else h_despacho end,
      h_llegada    = case when p_hito = 'llegada'    then coalesce(h_llegada, now())    else h_llegada end,
      h_disponible = case when p_hito = 'disponible' then coalesce(h_disponible, now()) else h_disponible end,
      h_base       = case when p_hito = 'base'       then coalesce(h_base, now())       else h_base end,
      actualizado_en = now()
    where id = p_servicio;
    v_txt := coalesce(v_txt, case p_hito when 'despacho' then 'Despacho de unidad(es)' when 'llegada' then 'Llegada a la escena'
                                         when 'disponible' then 'Unidad disponible' else 'Llegada a la base' end);
  end if;
  if v_txt is null then raise exception 'texto_vacio' using errcode = '22023'; end if;
  insert into bitacora (servicio_id, texto, autor, lat, lon) values (p_servicio, left(v_txt, 1000), quien_soy(), p_lat, p_lon);
  return jsonb_build_object('ok', true);
end $$;

-- 2b) Toda función propia de public con search_path fijo (las security definer ya lo tenían; faltaban 19 auxiliares
--     normales, que el Database Linter marca como «function_search_path_mutable»). No toca funciones de extensiones.
do $$ declare f record; begin
  for f in select p.oid::regprocedure as firma from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
             and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
             and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
  loop
    execute format('alter function %s set search_path = public, extensions', f.firma);
  end loop;
end $$;

-- 3) Latido de la tarea de cada minuto (escalamiento a los 10 min). La revisión de salud lo vigila.
create or replace function tareas_latido() returns void
language sql security definer set search_path = public, extensions as $$
  insert into config_privada (clave, valor) values ('tareas_latido', jsonb_build_object('en', now()))
  on conflict (clave) do update set valor = excluded.valor
$$;
revoke execute on function tareas_latido() from public, anon, authenticated;

create or replace function salud_tareas() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object(
    'minutos_sin_latido', (select round(extract(epoch from now() - (valor->>'en')::timestamptz) / 60)
                             from config_privada where clave = 'tareas_latido'),
    'sin_escalar', (select count(*) from reportes where estado = 'enviado' and escalado_en is null
                      and creado_en < now() - make_interval(mins => cfg_minutos_escalar() + 10)
                      and creado_en > now() - interval '1 day'))
$$;
revoke execute on function salud_tareas() from public, anon, authenticated;
