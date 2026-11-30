-- SIMUB · Endurecimiento (revisión de seguridad del 30-nov-2026)
--  1. Límite de peticiones por IP / usuario para las funciones del servidor (tabla «limites», solo servidor).
--  2. La limpieza de datos de prueba queda apagada en producción (se enciende sólo a propósito y sólo el desarrollador).
--  3. Límites de tamaño y tipo de archivo de los buckets, forzados aunque el bucket ya existiera.
--  4. Más acciones sensibles avisan por Telegram al Admin. Maestro (cuentas creadas, límites excedidos, limpieza).

-- ------------------------------------------------------------ 1. límite de peticiones
create table if not exists limites (
  clave   text primary key,          -- p. ej. «acceso:ip:1.2.3.4», «panel:usr:<uuid>»
  inicio  timestamptz not null default now(),
  n       int not null default 0
);
alter table limites enable row level security;     -- sin políticas: nadie la lee desde el navegador
revoke all on limites from public, anon, authenticated;

-- Cuenta una petición en la ventana y devuelve cuántas van (la función del servidor decide si rebasa).
create or replace function limitar(p_clave text, p_segundos int) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare v int;
begin
  insert into limites (clave, inicio, n) values (left(p_clave, 200), now(), 1)
  on conflict (clave) do update set
    n      = case when limites.inicio < now() - make_interval(secs => p_segundos) then 1 else limites.n + 1 end,
    inicio = case when limites.inicio < now() - make_interval(secs => p_segundos) then now() else limites.inicio end
  returning n into v;
  if random() < 0.01 then delete from limites where inicio < now() - interval '1 day'; end if;
  return v;
end $$;
revoke execute on function limitar(text, int) from public, anon, authenticated;

-- ------------------------------------------------------------ 2. limpieza apagada en producción
-- Para encenderla (sólo antes de una demostración o en un proyecto de pruebas):
--   insert into config_privada (clave, valor) values ('modo_pruebas', '{"activo": true}')
--   on conflict (clave) do update set valor = excluded.valor;
create or replace function limpiar_datos_prueba() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_fotos text[]; n_rep int; n_rev int; n_srv int;
begin
  if not es_super() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if coalesce((select (valor->>'activo')::boolean from config_privada where clave = 'modo_pruebas'), false) is not true then
    -- (el intento lo registra la función «panel» del servidor: aquí se desharía junto con el error)
    raise exception 'deshabilitado_en_produccion' using errcode = '42501';
  end if;
  select coalesce(array_agg(f), '{}') into v_fotos from (select unnest(r.fotos) f from reportes r) x;
  select count(*) into n_rep from reportes;
  select count(*) into n_rev from revisiones;
  select count(*) into n_srv from servicios where origen <> 'historico';
  update unidades set estado = 'disponible', servicio_id = null, nota = null, actualizado_en = now();
  delete from servicios where origen <> 'historico';
  delete from reportes;
  delete from revisiones;
  delete from noticias where texto like '%[Ejemplo]%';
  delete from tg_borradores;
  perform setval('folio_reporte', 1, false);
  perform setval('folio_revision', 1, false);
  -- se apaga sola después de usarse
  update config_privada set valor = '{"activo": false}' where clave = 'modo_pruebas';
  return jsonb_build_object('reportes', n_rep, 'revisiones', n_rev, 'servicios', n_srv, 'fotos', to_jsonb(v_fotos));
end $$;
revoke execute on function limpiar_datos_prueba() from public, anon;
grant execute on function limpiar_datos_prueba() to authenticated;

-- ------------------------------------------------------------ 3. buckets: tamaño y tipo forzados
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    update storage.buckets set public = false, file_size_limit = 3145728,
      allowed_mime_types = array['image/jpeg', 'image/webp', 'image/png'] where id = 'fotos';
    update storage.buckets set file_size_limit = 5242880,
      allowed_mime_types = array['image/jpeg', 'image/webp', 'image/png'] where id = 'noticias';
    update storage.buckets set public = false, file_size_limit = 26214400,
      allowed_mime_types = array['image/jpeg', 'image/webp', 'image/png', 'video/mp4', 'video/quicktime', 'video/webm'] where id = 'evidencias';
  end if;
end $$;

-- ------------------------------------------------------------ 4. más avisos de control interno
create or replace function auditoria_por_avisar() returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_ult bigint; r jsonb;
begin
  select coalesce((valor->>'id')::bigint, (select coalesce(max(id), 0) from auditoria)) into v_ult from config_privada where clave = 'aviso_auditoria';
  if v_ult is null then select coalesce(max(id), 0) into v_ult from auditoria; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'quien', quien, 'accion', accion, 'registro', registro, 'en', en) order by id), '[]') into r
  from auditoria where id > v_ult and accion in ('respaldo_descargado', 'cuenta_borrada', 'cuenta_cambiada', 'cuenta_creada', 'auditoria_borrada',
    'persona_borrada', 'edicion_autorizada', 'acceso_desbloqueado', 'limite_excedido', 'limpieza_bloqueada', 'cuenta_protegida');
  insert into config_privada (clave, valor) values ('aviso_auditoria', jsonb_build_object('id', greatest(v_ult, coalesce((select max(id) from auditoria), 0))))
  on conflict (clave) do update set valor = excluded.valor;
  return r;
end $$;
revoke execute on function auditoria_por_avisar() from public, anon, authenticated;
