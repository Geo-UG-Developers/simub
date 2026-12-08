-- Cuentas «Elemento», tipos múltiples por cuenta, permisos por sección del menú, cuentas suspendidas
-- y pase de lista con el QR impreso de la estación (huella + ubicación validada en el servidor).
--
-- Reglas:
--  · Sólo el Admin. Maestro crea cuentas: da de alta a la persona (número, nombre, celular, guardia, tipos)
--    y le entrega un código de activación de un solo uso.
--  · Un Elemento NO es personal del panel: mi_rol() le devuelve null, así que no ve reportes ciudadanos,
--    servicios, personal ni teléfonos. Sólo ve lo suyo (huella, pase de lista, sus horas).
--  · Cuenta suspendida: no entra, no marca y el servidor rechaza cualquier consulta.
--  · Permisos por sección: si el Admin. los define para una cuenta, el servidor rechaza (antes de cada
--    consulta) los recursos de las secciones que no tiene. Sin permisos definidos = los de su rol.

-- ------------------------------------------------------------ columnas nuevas
alter table personal add column if not exists numero text;
alter table personal add column if not exists guardia text;
alter table personal add column if not exists tipos text[] not null default '{}';
create unique index if not exists personal_numero_uq on personal (upper(numero)) where numero is not null;

alter table miembros_panel add column if not exists suspendida boolean not null default false;
alter table miembros_panel add column if not exists permisos text[];          -- null = los de su rol
alter table miembros_panel add column if not exists tipos text[] not null default '{}';

-- Las cuentas que ya existían conservan su tipo.
update miembros_panel set tipos = case rol when 'admin' then '{admin}'::text[] when 'coordinador' then '{coordinador}'::text[]
  when 'guardia' then '{cabinero}'::text[] when 'campo' then '{campo}'::text[] else '{elemento}'::text[] end
where tipos = '{}';

alter table retos_webauthn drop constraint if exists retos_webauthn_tipo_check;
alter table retos_webauthn add constraint retos_webauthn_tipo_check check (tipo in ('registro', 'uso', 'acceso'));

-- ------------------------------------------------------------ quién es quién
-- Personal del panel (no Elemento, no suspendido). Todo lo que ya pedía mi_rol() deja fuera a los Elementos.
create or replace function mi_rol() returns rol_panel
language sql stable security definer set search_path = public, extensions as $$
  select rol from miembros_panel where user_id = auth.uid() and not suspendida and rol <> 'elemento'
$$;
create or replace function es_admin() returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce((select rol = 'admin' and not suspendida from miembros_panel where user_id = auth.uid()), false)
$$;
create or replace function es_super() returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce((select superusuario and not suspendida from miembros_panel where user_id = auth.uid()), false)
$$;
create or replace function puede_ver_asistencia() returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce((select (rol in ('admin', 'coordinador') or superusuario) and not suspendida from miembros_panel where user_id = auth.uid()), false)
$$;
create or replace function _cuenta_de_persona(p_user uuid) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from miembros_panel where user_id = p_user and unidad is null and rol <> 'campo' and not suspendida)
$$;

-- Rol principal a partir de los tipos marcados (el de más alcance).
create or replace function _rol_de_tipos(p_tipos text[]) returns rol_panel
language sql immutable as $$
  select case when 'admin' = any(p_tipos) then 'admin'::rol_panel when 'coordinador' = any(p_tipos) then 'coordinador'::rol_panel
    when 'cabinero' = any(p_tipos) then 'guardia'::rol_panel when 'campo' = any(p_tipos) then 'campo'::rol_panel else 'elemento'::rol_panel end
$$;

-- Secciones del menú de cada rol (las mismas que muestra el panel).
create or replace function _permisos_base(p_rol rol_panel) returns text[]
language sql immutable as $$
  select case p_rol
    when 'admin' then '{mando,captura,guardia,reportes,servicios,unidades,mapa,forestal,herramientas,agenda,asistencia,informe,capacitacion,voluntarios,control,ajustes}'::text[]
    when 'coordinador' then '{mando,captura,guardia,reportes,servicios,unidades,mapa,forestal,herramientas,agenda,asistencia,capacitacion}'::text[]
    when 'guardia' then '{mando,captura,guardia,reportes,servicios,unidades,mapa,forestal,herramientas,agenda,asistencia}'::text[]
    when 'campo' then '{campo,unidades,mapa,herramientas}'::text[]
    else '{}'::text[] end
$$;

create or replace function mis_permisos() returns text[]
language sql stable security definer set search_path = public, extensions as $$
  select case when m.suspendida then '{}'::text[] when m.superusuario then _permisos_base('admin')
    else coalesce(m.permisos, _permisos_base(m.rol)) end
  from miembros_panel m where m.user_id = auth.uid()
$$;
create or replace function tiene_permiso(p_seccion text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(p_seccion = any(mis_permisos()), false)
$$;

-- ------------------------------------------------------------ permisos aplicados en el servidor
-- Qué recursos (funciones o tablas) pertenecen a cada sección. Un recurso puede servir a varias.
create table if not exists permisos_recursos (patron text not null, seccion text not null, primary key (patron, seccion));
alter table permisos_recursos enable row level security;
revoke all on permisos_recursos from anon, authenticated;
insert into permisos_recursos (patron, seccion) values
  ('panel_reportes', 'reportes'), ('panel_reportes', 'mando'), ('panel_reportes', 'guardia'),
  ('panel_detalle', 'reportes'), ('panel_detalle', 'mando'), ('panel_detalle', 'guardia'),
  ('chat\_cabina%', 'reportes'), ('chat\_cabina%', 'mando'), ('chat\_cabina%', 'guardia'),
  ('panel_informe%', 'informe'), ('panel_conteos', 'informe'), ('panel_horas', 'informe'), ('encuestas_resumen', 'informe'),
  ('panel_voluntario%', 'voluntarios'),
  ('panel_control', 'control'), ('panel_auditoria_borrar', 'control'),
  ('asistencia_estado', 'asistencia'), ('asistencia_resumen', 'asistencia'), ('asistencia_corregir', 'asistencia'),
  ('asistencia_validar', 'asistencia'), ('asistencia_manual', 'asistencia'), ('asistencia_historial', 'asistencia'),
  ('asistencia_cerrar_mes', 'asistencia'), ('asistencia_reabrir_mes', 'asistencia'), ('asistencia_aplicar_sin_salida', 'asistencia'),
  ('asistencia_mes_estado', 'asistencia'), ('huellas_pendientes', 'asistencia'), ('huella_aprobar', 'asistencia'),
  ('capacitaciones', 'capacitacion'),
  ('panel_importar_servicios', 'servicios'), ('panel_guardar_firms', 'forestal'),
  ('panel_revisiones', 'agenda'), ('panel_revisiones', 'mando'), ('panel_proponer_fecha', 'agenda'), ('panel_cerrar_revision', 'agenda')
on conflict do nothing;

-- PostgREST la llama antes de cada consulta del panel o de la app (pgrst.db_pre_request).
create or replace function revisar_permiso() returns void
language plpgsql stable security definer set search_path = public, extensions as $$
declare m miembros_panel; r text; permitidas text[];
begin
  if auth.uid() is null then return; end if;
  select * into m from miembros_panel where user_id = auth.uid();
  if m.user_id is null then return; end if;   -- ciudadanos: sin cambios
  r := regexp_replace(coalesce(current_setting('request.path', true), ''), '^.*/', '');
  if m.suspendida then
    if r = 'panel_yo' then return; end if;
    raise exception 'suspendida' using errcode = '42501';
  end if;
  if m.permisos is null or m.superusuario then return; end if;
  permitidas := m.permisos;
  if exists (select 1 from permisos_recursos p where r like p.patron)
     and not exists (select 1 from permisos_recursos p where r like p.patron and p.seccion = any(permitidas)) then
    raise exception 'sin_permiso' using errcode = '42501';
  end if;
end $$;
grant execute on function revisar_permiso() to anon, authenticated;
do $$ begin
  execute 'alter role authenticator set pgrst.db_pre_request to ''public.revisar_permiso''';
  notify pgrst, 'reload config';
exception when others then raise notice 'pgrst.db_pre_request no configurado: %', sqlerrm;
end $$;

-- ------------------------------------------------------------ quién soy (panel)
create or replace function panel_yo() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object('rol', m.rol, 'nombre', coalesce(m.nombre, ''), 'cargo', m.cargo, 'super', m.superusuario, 'unidad', m.unidad,
    'cambiar_clave', m.cambiar_clave, 'suspendida', m.suspendida, 'tipos', m.tipos, 'permisos', mis_permisos(),
    'numero', p.numero, 'guardia', p.guardia,
    'huella', exists (select 1 from passkeys k where k.user_id = m.user_id and k.aprobada),
    'alertas_vinculado', exists (select 1 from chats where rol = 'alertas' and chat_id is not null))
  from miembros_panel m left join personal p on p.id = m.personal_id where m.user_id = auth.uid()
$$;

-- ------------------------------------------------------------ Personal y cuentas (Admin. Maestro)
create or replace function cuentas_personal() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'personal_id', p.id, 'numero', p.numero, 'nombre', p.nombre, 'celular', p.telefono, 'guardia', p.guardia, 'cargo', p.cargo,
      'tipos', coalesce(nullif(m.tipos, '{}'), p.tipos), 'user_id', m.user_id, 'rol', m.rol, 'superusuario', coalesce(m.superusuario, false),
      'permisos', m.permisos, 'permisos_base', _permisos_base(coalesce(m.rol, _rol_de_tipos(p.tipos))),
      'huella', exists (select 1 from passkeys k where k.user_id = m.user_id and k.aprobada),
      'suspendida', coalesce(m.suspendida, false),
      'codigo_vence', (select a.vence from altas_pendientes a where a.personal_id = p.id and a.vence > now()),
      'ultimo_acceso', (select u.last_sign_in_at from auth.users u where u.id = m.user_id))
    order by nullif(regexp_replace(coalesce(p.numero, ''), '\D', '', 'g'), '')::numeric nulls last, p.nombre), '[]')
  from personal p left join miembros_panel m on m.personal_id = p.id
  where p.activo and (cardinality(p.tipos) > 0 or m.user_id is not null) and (es_admin() or es_super())
$$;

-- Alta o cambio de una persona con cuenta. Si todavía no tiene cuenta, el código se genera aparte (cuenta_codigo).
create or replace function cuenta_guardar(p_personal int, p_numero text, p_nombre text, p_celular text, p_guardia text, p_tipos text[]) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare id_ int := p_personal; t text[]; m miembros_panel; num text := nullif(upper(trim(coalesce(p_numero, ''))), '');
begin
  if not (es_admin() or es_super()) then raise exception 'solo_admin' using errcode = '42501'; end if;
  select array_agg(distinct x) into t from unnest(coalesce(p_tipos, '{}')) x where x in ('elemento', 'cabinero', 'coordinador', 'admin');
  if coalesce(trim(p_nombre), '') = '' or t is null then raise exception 'datos'; end if;
  if num is not null and num !~ '^[A-Z0-9-]{1,12}$' then raise exception 'numero'; end if;
  if num is not null and exists (select 1 from personal where upper(numero) = num and id is distinct from id_) then raise exception 'numero_repetido'; end if;
  if id_ is null then
    insert into personal (nombre, numero, telefono, guardia, tipos, cargo, activo)
      values (trim(p_nombre), num, nullif(regexp_replace(coalesce(p_celular, ''), '\D', '', 'g'), ''), nullif(trim(coalesce(p_guardia, '')), ''), t,
        case when 'elemento' = any(t) and cardinality(t) = 1 then 'Elemento' else null end, true)
      returning id into id_;
  else
    update personal set nombre = trim(p_nombre), numero = num, telefono = coalesce(nullif(regexp_replace(coalesce(p_celular, ''), '\D', '', 'g'), ''), telefono),
      guardia = nullif(trim(coalesce(p_guardia, '')), ''), tipos = t where id = id_;
    if not found then raise exception 'no_existe'; end if;
  end if;
  select * into m from miembros_panel where personal_id = id_;
  if m.user_id is not null then
    if m.superusuario and not es_super() then raise exception 'protegida' using errcode = '42501'; end if;
    update miembros_panel set tipos = t, rol = _rol_de_tipos(t), nombre = trim(p_nombre) where user_id = m.user_id;
  end if;
  perform auditar(case when p_personal is null then 'cuenta_alta' else 'cuenta_cambiada' end, 'personal', id_::text,
    jsonb_build_object('nombre', p_nombre, 'numero', num, 'tipos', t));
  return jsonb_build_object('personal_id', id_, 'tiene_cuenta', m.user_id is not null);
end $$;

-- Código de activación de un solo uso (vence en 7 días). La persona entra con su número de elemento (o correo).
create or replace function cuenta_codigo(p_personal int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p personal; c text; alfabeto text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; b bytea := gen_random_bytes(10);
begin
  if not (es_admin() or es_super()) then raise exception 'solo_admin' using errcode = '42501'; end if;
  select * into p from personal where id = p_personal;
  if p.id is null or not p.activo then raise exception 'no_existe'; end if;
  if p.numero is null and coalesce(p.email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'sin_usuario'; end if;
  if exists (select 1 from miembros_panel where personal_id = p.id) then raise exception 'ya_tiene_cuenta'; end if;
  if cardinality(p.tipos) = 0 then raise exception 'sin_tipo'; end if;
  c := ''; for i in 0..9 loop c := c || substr(alfabeto, 1 + (get_byte(b, i) % 32), 1); end loop;
  insert into altas_pendientes (personal_id, rol, codigo_hash, vence, creado_por)
    values (p.id, _rol_de_tipos(p.tipos), encode(digest(c, 'sha256'), 'hex'), now() + interval '7 days', quien_soy())
    on conflict (personal_id) do update set rol = excluded.rol, codigo_hash = excluded.codigo_hash, vence = excluded.vence, intentos = 0,
      creado_por = excluded.creado_por, creado_en = now();
  perform auditar('alta_codigo', 'personal', p.id::text, jsonb_build_object('nombre', p.nombre, 'tipos', p.tipos));
  return jsonb_build_object('codigo', substr(c, 1, 5) || '-' || substr(c, 6, 5), 'vence', now() + interval '7 days',
    'usuario', coalesce(p.numero, p.email), 'nombre', p.nombre);
end $$;

-- Las cuentas viejas (por correo) siguen funcionando con alta_generar; ahora también vale con número.
create or replace function alta_generar(p_personal int, p_rol rol_panel) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_rol is null or p_rol = 'campo' then raise exception 'rol'; end if;
  update personal set tipos = case p_rol when 'admin' then '{admin}'::text[] when 'coordinador' then '{coordinador}'::text[]
    when 'guardia' then '{cabinero}'::text[] else '{elemento}'::text[] end
  where id = p_personal and cardinality(tipos) = 0 and (es_admin() or es_super());
  return cuenta_codigo(p_personal) - 'usuario' - 'nombre' || jsonb_build_object('correo', (select email from personal where id = p_personal));
end $$;

create or replace function cuenta_suspender(p_user uuid, p_suspender boolean) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare m miembros_panel;
begin
  if not (es_admin() or es_super()) then raise exception 'solo_admin' using errcode = '42501'; end if;
  select * into m from miembros_panel where user_id = p_user;
  if m.user_id is null then raise exception 'no_existe'; end if;
  if m.superusuario or p_user = auth.uid() then raise exception 'protegida' using errcode = '42501'; end if;
  update miembros_panel set suspendida = coalesce(p_suspender, true) where user_id = p_user;
  perform auditar(case when p_suspender then 'cuenta_suspendida' else 'cuenta_reactivada' end, 'miembros_panel', p_user::text, jsonb_build_object('nombre', m.nombre));
  return jsonb_build_object('ok', true);
end $$;

-- null = vuelve a los permisos de su rol.
create or replace function cuenta_permisos(p_user uuid, p_permisos text[]) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare m miembros_panel; v text[];
begin
  if not (es_admin() or es_super()) then raise exception 'solo_admin' using errcode = '42501'; end if;
  select * into m from miembros_panel where user_id = p_user;
  if m.user_id is null then raise exception 'no_existe'; end if;
  if m.superusuario or p_user = auth.uid() then raise exception 'protegida' using errcode = '42501'; end if;
  if p_permisos is not null then
    select coalesce(array_agg(distinct x), '{}') into v from unnest(p_permisos) x where x = any(_permisos_base('admin') || '{campo}'::text[]);
  end if;
  update miembros_panel set permisos = v where user_id = p_user;
  perform auditar('cuenta_permisos', 'miembros_panel', p_user::text, jsonb_build_object('nombre', m.nombre, 'permisos', v));
  return jsonb_build_object('ok', true, 'permisos', v);
end $$;

-- Restablecer huella: borra las del teléfono anterior; la persona registra la de su celular nuevo.
create or replace function huella_restablecer(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  if not (es_admin() or es_super()) then raise exception 'solo_admin' using errcode = '42501'; end if;
  delete from passkeys where user_id = p_user;
  get diagnostics n = row_count;
  perform auditar('huella_restablecida', 'passkeys', p_user::text, jsonb_build_object('borradas', n,
    'nombre', (select nombre from miembros_panel where user_id = p_user)));
  return jsonb_build_object('ok', true, 'borradas', n);
end $$;

-- ------------------------------------------------------------ alta con número de elemento
alter table altas_pendientes add column if not exists tipos text[];

create or replace function _correo_cuenta(p personal) returns text
language sql immutable as $$
  select coalesce(nullif(lower(trim(p.email)), ''), 'e' || lower(regexp_replace(p.numero, '[^A-Za-z0-9]', '', 'g')) || '@cuentas.simubgto.com.mx')
$$;

create or replace function _alta_validar(p_email text, p_codigo text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p personal; a altas_pendientes; c text := upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'));
  u text := lower(trim(coalesce(p_email, '')));
begin
  select * into p from personal where activo and (lower(trim(email)) = u or (numero is not null and lower(numero) = u)) limit 1;
  if p.id is null then return jsonb_build_object('ok', false); end if;
  select * into a from altas_pendientes where personal_id = p.id for update;
  if a.personal_id is null or a.vence < now() or a.intentos >= 5 then return jsonb_build_object('ok', false); end if;
  if a.codigo_hash <> encode(digest(c, 'sha256'), 'hex') then
    update altas_pendientes set intentos = intentos + 1 where personal_id = p.id;
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from miembros_panel where personal_id = p.id) then return jsonb_build_object('ok', false, 'motivo', 'ya_tiene_cuenta'); end if;
  return jsonb_build_object('ok', true, 'personal_id', p.id, 'nombre', p.nombre, 'cargo', p.cargo, 'rol', a.rol, 'correo', _correo_cuenta(p));
end $$;

create or replace function _alta_completar(p_user uuid, p_personal int) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare p personal; r rol_panel;
begin
  select * into p from personal where id = p_personal;
  select rol into r from altas_pendientes where personal_id = p.id;
  if r is null then raise exception 'sin_codigo'; end if;
  insert into miembros_panel (user_id, rol, nombre, cargo, personal_id, tipos)
    values (p_user, r, p.nombre, p.cargo, p.id, case when cardinality(p.tipos) > 0 then p.tipos else
      case r when 'admin' then '{admin}'::text[] when 'coordinador' then '{coordinador}'::text[] when 'guardia' then '{cabinero}'::text[] else '{elemento}'::text[] end end);
  delete from altas_pendientes where personal_id = p.id;
  insert into auditoria (user_id, quien, accion, tabla, registro, detalle)
    values (p_user, p.nombre, 'cuenta_autoalta', 'miembros_panel', p_user::text, jsonb_build_object('nombre', p.nombre, 'rol', r));
end $$;

-- Inicio de sesión con número de elemento: el servidor (función acceso) traduce el número al usuario interno.
create or replace function _usuario_acceso(p_usuario text) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object('correo', coalesce(
      (select u.email from personal p join miembros_panel m on m.personal_id = p.id join auth.users u on u.id = m.user_id
        where p.numero is not null and lower(p.numero) = lower(trim(p_usuario)) limit 1),
      lower(trim(p_usuario))),
    'suspendida', coalesce((select m.suspendida from auth.users u join miembros_panel m on m.user_id = u.id
      where lower(u.email) = lower(trim(p_usuario)) or u.id = (select m2.user_id from personal p join miembros_panel m2 on m2.personal_id = p.id
        where p.numero is not null and lower(p.numero) = lower(trim(p_usuario)) limit 1) limit 1), false))
$$;
create or replace function _usuario_id(p_correo text) returns uuid
language sql stable security definer set search_path = public, extensions as $$
  select id from auth.users where lower(email) = lower(trim(p_correo)) limit 1
$$;
create or replace function _cuenta_suspendida(p_user uuid) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce((select suspendida from miembros_panel where user_id = p_user), false)
$$;

-- ------------------------------------------------------------ pase de lista con el QR impreso
-- Distancia en metros entre dos puntos (haversine).
create or replace function _metros(lat1 float8, lon1 float8, lat2 float8, lon2 float8) returns float8
language sql immutable as $$
  select 2 * 6371000 * asin(sqrt(power(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lon2 - lon1) / 2), 2)))
$$;

create or replace function _estacion_punto() returns float8[]
language plpgsql stable security definer set search_path = public, extensions as $$
declare t text; a text[];
begin
  select valor->>'coordenadas' into t from config_publica where clave = 'sitio';
  a := regexp_match(coalesce(t, ''), '(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)');
  if a is null then return null; end if;
  return array[a[1]::float8, a[2]::float8];
end $$;

-- El servidor decide entrada o salida. La ubicación sólo se usa para validar la distancia; no se guarda.
create or replace function _pase_lista(p_user uuid, p_estacion text, p_lat float8, p_lon float8, p_precision float8) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare aj asistencia_ajustes := _aj(); m miembros_panel; a asistencias; ult timestamptz; pt float8[]; d float8; previa bigint;
  ini timestamptz := date_trunc('month', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City'; horas numeric;
begin
  select * into m from miembros_panel where user_id = p_user;
  if m.user_id is null or m.suspendida or not _cuenta_de_persona(p_user) then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if upper(coalesce(p_estacion, '')) <> upper(aj.estacion) then return jsonb_build_object('estado', 'qr_desconocido'); end if;
  pt := _estacion_punto();
  if pt is null then return jsonb_build_object('estado', 'sin_estacion'); end if;
  if p_lat is null or p_lon is null then return jsonb_build_object('estado', 'sin_ubicacion'); end if;
  -- Tolerancia por la imprecisión del GPS, hasta 50 m.
  d := _metros(pt[1], pt[2], p_lat, p_lon);
  if d - least(greatest(coalesce(p_precision, 0), 0), 50) > aj.radio_m then
    return jsonb_build_object('estado', 'lejos', 'metros', round(d)::int, 'radio', aj.radio_m);
  end if;
  perform _cerrar_guardias_vencidas();
  select greatest(max(entrada), max(salida)) into ult from asistencias where user_id = p_user and not coalesce(sin_salida, false);
  if ult is not null and now() - ult < make_interval(mins => aj.minutos_rescaneo) then
    return jsonb_build_object('estado', 'reciente', 'ultimo', ult, 'minutos', aj.minutos_rescaneo);
  end if;
  select * into a from asistencias where user_id = p_user and salida is null order by entrada desc limit 1;
  if a.id is not null and now() - a.entrada > make_interval(hours => aj.horas_cierre) then
    update asistencias set salida = entrada, sin_salida = true, por_validar = true, origen_salida = 'automatico',
      nota = trim(coalesce(nota, '') || ' Sin salida: no marcó salida en ' || aj.horas_cierre || ' h.') where id = a.id;
    previa := a.id; a := null;
  end if;
  if a.id is null then
    insert into asistencias (user_id, nombre, rol, origen_entrada, registrado_por)
      values (p_user, coalesce(nullif(m.nombre, ''), 'Sin nombre'), m.rol::text, 'qr', coalesce(nullif(m.nombre, ''), 'QR'))
      returning * into a;
    return jsonb_build_object('estado', 'entrada', 'id', a.id, 'entrada', a.entrada, 'cerrada_sin_salida', previa, 'metros', round(d)::int);
  end if;
  update asistencias set salida = now(), origen_salida = 'qr' where id = a.id returning * into a;
  select coalesce(sum(_minutos_guardia(x.entrada, x.salida, x.sin_salida, x.por_validar, ini, now())), 0) / 60.0 into horas
    from asistencias x where x.user_id = p_user and x.entrada < now() and coalesce(x.salida, now()) > ini;
  return jsonb_build_object('estado', 'salida', 'id', a.id, 'entrada', a.entrada, 'salida', a.salida,
    'minutos', _minutos_en(a.entrada, a.salida, a.entrada, a.salida), 'horas_mes', round(horas, 1), 'metros', round(d)::int);
end $$;

-- ------------------------------------------------------------ vista del Elemento (sólo lo suyo)
create or replace function elemento_inicio() returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare m miembros_panel; p personal; ini timestamptz := date_trunc('month', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City';
begin
  select * into m from miembros_panel where user_id = auth.uid();
  if m.user_id is null or m.suspendida then raise exception 'sin_permiso' using errcode = '42501'; end if;
  select * into p from personal where id = m.personal_id;
  return jsonb_build_object(
    'nombre', m.nombre, 'numero', p.numero, 'guardia', p.guardia, 'tipos', m.tipos, 'estacion', (_aj()).estacion,
    'huella', coalesce((select jsonb_build_object('equipo', equipo, 'desde', creada_en, 'aprobada', aprobada) from passkeys
      where user_id = m.user_id order by aprobada desc, creada_en desc limit 1), 'null'::jsonb),
    'abierta', (select jsonb_build_object('id', id, 'entrada', entrada) from asistencias where user_id = m.user_id and salida is null order by entrada desc limit 1),
    'horas_mes', (select round(coalesce(sum(_minutos_guardia(x.entrada, x.salida, x.sin_salida, x.por_validar, ini, now())), 0) / 60.0, 1)
      from asistencias x where x.user_id = m.user_id and x.entrada < now() and coalesce(x.salida, now()) > ini),
    'guardias_mes', (select count(*) from asistencias x where x.user_id = m.user_id and x.entrada >= ini),
    'ultimas', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'entrada', x.entrada, 'salida', x.salida, 'sin_salida', x.sin_salida,
        'por_validar', x.por_validar, 'manual', x.origen_entrada = 'manual' or x.origen_salida = 'manual',
        'minutos', _minutos_guardia(x.entrada, x.salida, x.sin_salida, x.por_validar, x.entrada, coalesce(x.salida, now()))) order by x.entrada desc)
      from (select * from asistencias where user_id = m.user_id order by entrada desc limit 12) x), '[]'));
end $$;

-- ------------------------------------------------------------ permisos de ejecución
revoke execute on function _rol_de_tipos(text[]), _permisos_base(rol_panel), _correo_cuenta(personal), _usuario_acceso(text), _cuenta_suspendida(uuid), _usuario_id(text),
  _metros(float8, float8, float8, float8), _estacion_punto(), _pase_lista(uuid, text, float8, float8, float8) from public, anon, authenticated;
grant execute on function _usuario_acceso(text), _cuenta_suspendida(uuid), _usuario_id(text), _pase_lista(uuid, text, float8, float8, float8) to service_role;
revoke execute on function mis_permisos(), tiene_permiso(text), cuentas_personal(), cuenta_guardar(int, text, text, text, text, text[]), cuenta_codigo(int),
  cuenta_suspender(uuid, boolean), cuenta_permisos(uuid, text[]), huella_restablecer(uuid), elemento_inicio() from public, anon;
grant execute on function mis_permisos(), tiene_permiso(text), cuentas_personal(), cuenta_guardar(int, text, text, text, text, text[]), cuenta_codigo(int),
  cuenta_suspender(uuid, boolean), cuenta_permisos(uuid, text[]), huella_restablecer(uuid), elemento_inicio() to authenticated;
