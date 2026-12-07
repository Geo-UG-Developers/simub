-- =====================================================================================
-- Asistencia: entrada y salida de guardia, horas de servicio, equipos de cabina,
-- código QR de la estación, huellas (passkeys) y alta de cuenta con código.
--
-- Reglas:
--  · La hora siempre la pone el servidor (now()), nunca el teléfono.
--  · Una sola guardia abierta por persona.
--  · En cabina: la entrada vale sólo desde una computadora registrada como «equipo de cabina».
--  · Fuera de cabina: QR vigente de la estación + huella aprobada (lo verifica la función «huella»).
--  · Guardias olvidadas se cierran solas a las 14 h y quedan «por validar».
--  · Las correcciones sólo las hace Admin. o Coordinación, con motivo y historial.
-- =====================================================================================

-- ------------------------------------------------------------ personal ↔ cuenta
alter table miembros_panel add column if not exists personal_id int references personal(id) on delete set null;
create unique index if not exists miembros_personal_unico on miembros_panel (personal_id) where personal_id is not null;

-- Quién puede ver y corregir las horas de todos (comandante: Admin. o Coordinación).
create or replace function puede_ver_asistencia() returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce((select rol in ('admin', 'coordinador') or superusuario from miembros_panel where user_id = auth.uid()), false)
$$;
-- Cuentas que registran asistencia: personas, no unidades (las tabletas a bordo se comparten).
create or replace function _cuenta_de_persona(p_user uuid) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from miembros_panel where user_id = p_user and unidad is null and rol <> 'campo')
$$;

-- ------------------------------------------------------------ secretos del servidor
create table if not exists secretos (nombre text primary key, valor text not null, creado_en timestamptz not null default now());
alter table secretos enable row level security;
revoke all on secretos from anon, authenticated;
insert into secretos (nombre, valor) values ('qr_estacion', encode(gen_random_bytes(32), 'hex')) on conflict do nothing;

-- ------------------------------------------------------------ equipos de cabina
create table if not exists equipos_cabina (
  id          serial primary key,
  nombre      text not null,
  token_hash  text not null unique,          -- sha256 del token que guarda sólo esa computadora
  alta_por    text,
  alta_en     timestamptz not null default now(),
  ultimo_uso  timestamptz,
  activo      boolean not null default true
);
alter table equipos_cabina enable row level security;
revoke all on equipos_cabina from anon, authenticated;

create or replace function _equipo_de(p_token text) returns int
language sql stable security definer set search_path = public, extensions as $$
  select id from equipos_cabina where activo and p_token is not null and length(p_token) between 20 and 200
    and token_hash = encode(digest(p_token, 'sha256'), 'hex')
$$;

-- ------------------------------------------------------------ guardias (asistencias)
create table if not exists asistencias (
  id              bigserial primary key,
  user_id         uuid not null,
  nombre          text not null,
  rol             text,
  entrada         timestamptz not null default now(),
  salida          timestamptz,
  origen_entrada  text not null check (origen_entrada in ('cabina', 'qr', 'manual')),
  origen_salida   text check (origen_salida in ('cabina', 'cambio_turno', 'cierre', 'qr', 'manual', 'automatico')),
  equipo_id       int references equipos_cabina(id) on delete set null,
  por_validar     boolean not null default false,
  nota            text,
  registrado_por  text,
  corregido_por   text,
  corregido_en    timestamptz,
  check (salida is null or salida > entrada)
);
create unique index if not exists asistencias_una_abierta on asistencias (user_id) where salida is null;
create index if not exists asistencias_entrada_idx on asistencias (entrada desc);
alter table asistencias enable row level security;
revoke all on asistencias from anon, authenticated;

create table if not exists asistencias_historial (
  id             bigserial primary key,
  asistencia_id  bigint not null references asistencias(id) on delete cascade,
  en             timestamptz not null default now(),
  quien          text,
  motivo         text not null,
  antes          jsonb,
  despues        jsonb
);
alter table asistencias_historial enable row level security;
revoke all on asistencias_historial from anon, authenticated;

-- Minutos de una guardia que caen dentro de un periodo.
create or replace function _minutos_en(p_ent timestamptz, p_sal timestamptz, p_desde timestamptz, p_hasta timestamptz) returns int
language sql immutable as $$
  select greatest(0, round(extract(epoch from (least(coalesce(p_sal, now()), p_hasta) - greatest(p_ent, p_desde))) / 60))::int
$$;

-- Guardias olvidadas: se cierran a las 14 h. La salida es la última actividad conocida en el panel
-- dentro de la guardia o, si no hay, 12 h después de la entrada. Quedan «por validar».
create or replace function _cerrar_guardias_vencidas() returns int
language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  update asistencias a set
    salida = greatest(a.entrada + interval '1 minute', coalesce(
      (select max(s.latido) from sesiones s where s.user_id = a.user_id and s.latido > a.entrada and s.latido <= a.entrada + interval '14 hours'),
      a.entrada + interval '12 hours')),
    origen_salida = 'automatico', por_validar = true
  where a.salida is null and a.entrada < now() - interval '14 hours';
  get diagnostics n = row_count;
  return n;
end $$;

-- Abre o cierra la guardia de una persona. Uso interno (cabina, QR o manual ya validados).
create or replace function _asistencia_marcar(p_user uuid, p_tipo text, p_origen text, p_equipo int default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare m miembros_panel; a asistencias;
begin
  if p_tipo not in ('entrada', 'salida') then raise exception 'datos'; end if;
  perform _cerrar_guardias_vencidas();
  select * into m from miembros_panel where user_id = p_user;
  if m.user_id is null or not _cuenta_de_persona(p_user) then raise exception 'sin_permiso' using errcode = '42501'; end if;
  select * into a from asistencias where user_id = p_user and salida is null;
  if p_tipo = 'entrada' then
    if a.id is not null then return jsonb_build_object('estado', 'ya_en_guardia', 'id', a.id, 'entrada', a.entrada); end if;
    insert into asistencias (user_id, nombre, rol, origen_entrada, equipo_id, registrado_por)
      values (p_user, coalesce(nullif(m.nombre, ''), 'Sin nombre'), m.rol::text, case when p_origen = 'qr' then 'qr' when p_origen = 'manual' then 'manual' else 'cabina' end, p_equipo, coalesce(nullif(m.nombre, ''), 'servidor'))
      returning * into a;
    return jsonb_build_object('estado', 'entrada', 'id', a.id, 'entrada', a.entrada);
  end if;
  if a.id is null then return jsonb_build_object('estado', 'sin_guardia'); end if;
  -- una guardia de menos de un minuto (entró y salió por error) no se guarda
  if now() - a.entrada < interval '1 minute' then
    delete from asistencias where id = a.id;
    return jsonb_build_object('estado', 'descartada');
  end if;
  update asistencias set salida = now(), origen_salida = p_origen where id = a.id returning * into a;
  return jsonb_build_object('estado', 'salida', 'id', a.id, 'entrada', a.entrada, 'salida', a.salida,
    'minutos', _minutos_en(a.entrada, a.salida, a.entrada, a.salida));
end $$;

-- ------------------------------------------------------------ cabina
-- Registrar esta computadora como equipo de cabina (Admin.). Devuelve el token UNA sola vez.
create or replace function cabina_registrar(p_nombre text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare t text := encode(gen_random_bytes(32), 'hex'); i int;
begin
  if not es_admin() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if coalesce(trim(p_nombre), '') = '' then raise exception 'datos'; end if;
  insert into equipos_cabina (nombre, token_hash, alta_por) values (left(trim(p_nombre), 60), encode(digest(t, 'sha256'), 'hex'), quien_soy()) returning id into i;
  perform auditar('cabina_registrada', 'equipos_cabina', i::text, jsonb_build_object('nombre', p_nombre));
  return jsonb_build_object('id', i, 'token', t);
end $$;

create or replace function cabina_listar() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'nombre', nombre, 'alta_por', alta_por, 'alta_en', alta_en, 'ultimo_uso', ultimo_uso) order by id), '[]')
  from equipos_cabina where activo and es_admin()
$$;

create or replace function cabina_baja(p_id int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not es_admin() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  update equipos_cabina set activo = false where id = p_id;
  perform auditar('cabina_baja', 'equipos_cabina', p_id::text, null);
  return jsonb_build_object('ok', found);
end $$;

-- Entrada o salida desde la computadora de cabina (sin huella: la persona ya entró con su contraseña
-- en un equipo de la estación).
create or replace function asistencia_cabina(p_token text, p_tipo text, p_motivo text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare e int := _equipo_de(p_token); r jsonb;
begin
  if auth.uid() is null then raise exception 'sesion' using errcode = '42501'; end if;
  if e is null then raise exception 'equipo_no_registrado' using errcode = '42501'; end if;
  if mi_rol() not in ('guardia', 'coordinador', 'admin') then raise exception 'sin_permiso' using errcode = '42501'; end if;
  update equipos_cabina set ultimo_uso = now() where id = e;
  r := _asistencia_marcar(auth.uid(), p_tipo, case when p_tipo = 'salida' and p_motivo in ('cambio_turno', 'cierre') then p_motivo else 'cabina' end, e);
  return r;
end $$;

-- ------------------------------------------------------------ QR de la estación
-- Código que cambia cada 30 s. Sólo lo pide una computadora de cabina registrada.
create or replace function _qr_firma(p_ventana bigint) returns text
language sql stable security definer set search_path = public, extensions as $$
  select left(encode(hmac('simub-qr|' || p_ventana::text, (select valor from secretos where nombre = 'qr_estacion'), 'sha256'), 'hex'), 20)
$$;
create or replace function asistencia_qr(p_token text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v bigint := floor(extract(epoch from now()) / 30);
begin
  if _equipo_de(p_token) is null then raise exception 'equipo_no_registrado' using errcode = '42501'; end if;
  if mi_rol() not in ('guardia', 'coordinador', 'admin') then raise exception 'sin_permiso' using errcode = '42501'; end if;
  return jsonb_build_object('codigo', v::text || '.' || _qr_firma(v), 'vence', to_timestamp((v + 1) * 30));
end $$;
-- Vigente: la ventana actual o la anterior (hasta 60 s), para que nadie quede fuera por segundos.
create or replace function _qr_valido(p_codigo text) returns boolean
language plpgsql stable security definer set search_path = public, extensions as $$
declare v bigint; ahora bigint := floor(extract(epoch from now()) / 30); f text;
begin
  if p_codigo is null or p_codigo !~ '^[0-9]{6,12}\.[0-9a-f]{20}$' then return false; end if;
  v := split_part(p_codigo, '.', 1)::bigint; f := split_part(p_codigo, '.', 2);
  return v in (ahora, ahora - 1) and f = _qr_firma(v);
end $$;
-- La llama la función «huella» después de verificar la huella de la persona.
create or replace function _asistencia_qr_marcar(p_user uuid, p_codigo text, p_tipo text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not _qr_valido(p_codigo) then raise exception 'qr_vencido'; end if;
  return _asistencia_marcar(p_user, p_tipo, 'qr');
end $$;

-- ------------------------------------------------------------ huellas (passkeys)
create table if not exists passkeys (
  id            bigserial primary key,
  user_id       uuid not null,
  credencial    text not null unique,     -- id de la credencial (base64url)
  clave_publica text not null,            -- clave pública COSE (base64url); la huella nunca sale del teléfono
  contador      bigint not null default 0,
  transportes   text[] not null default '{}',
  equipo        text,
  aprobada      boolean not null default false,
  aprobada_por  text,
  aprobada_en   timestamptz,
  creada_en     timestamptz not null default now(),
  ultimo_uso    timestamptz
);
create index if not exists passkeys_user_idx on passkeys (user_id);
alter table passkeys enable row level security;
revoke all on passkeys from anon, authenticated;

create table if not exists retos_webauthn (
  user_id  uuid not null,
  tipo     text not null check (tipo in ('registro', 'uso')),
  reto     text not null,
  vence    timestamptz not null,
  primary key (user_id, tipo)
);
alter table retos_webauthn enable row level security;
revoke all on retos_webauthn from anon, authenticated;

create or replace function mis_huellas() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'equipo', equipo, 'aprobada', aprobada, 'aprobada_por', aprobada_por,
    'creada_en', creada_en, 'ultimo_uso', ultimo_uso) order by creada_en desc), '[]')
  from passkeys where user_id = auth.uid()
$$;

create or replace function huellas_pendientes() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nombre', coalesce(m.nombre, '(sin cuenta)'), 'equipo', p.equipo, 'creada_en', p.creada_en)
    order by p.creada_en), '[]')
  from passkeys p left join miembros_panel m on m.user_id = p.user_id
  where not p.aprobada and puede_ver_asistencia()
$$;

-- Aprobar (o rechazar y borrar) una huella. Se hace en persona: el jefe confirma que el dueño
-- de la cuenta es quien la registró. Nadie aprueba su propia huella.
create or replace function huella_aprobar(p_id bigint, p_aprobar boolean) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p passkeys;
begin
  if not puede_ver_asistencia() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  select * into p from passkeys where id = p_id;
  if p.id is null then raise exception 'no_existe'; end if;
  if p.user_id = auth.uid() and not es_super() then raise exception 'propia' using errcode = '42501'; end if;
  if p_aprobar then
    update passkeys set aprobada = true, aprobada_por = quien_soy(), aprobada_en = now() where id = p_id;
  else
    delete from passkeys where id = p_id;
  end if;
  perform auditar(case when p_aprobar then 'huella_aprobada' else 'huella_rechazada' end, 'passkeys', p_id::text,
    jsonb_build_object('de', (select nombre from miembros_panel where user_id = p.user_id)));
  return jsonb_build_object('ok', true);
end $$;

create or replace function huella_borrar(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  delete from passkeys where id = p_id and (user_id = auth.uid() or puede_ver_asistencia());
  if found then perform auditar('huella_borrada', 'passkeys', p_id::text, null); end if;
  return jsonb_build_object('ok', found);
end $$;

-- ------------------------------------------------------------ consultas
-- Estado propio: guardia abierta, si este equipo es de cabina, huellas y horas del mes.
create or replace function asistencia_estado(p_token text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a asistencias; ini timestamptz := date_trunc('month', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City';
begin
  if auth.uid() is null then raise exception 'sesion' using errcode = '42501'; end if;
  perform _cerrar_guardias_vencidas();
  select * into a from asistencias where user_id = auth.uid() and salida is null;
  return jsonb_build_object(
    'aplica', _cuenta_de_persona(auth.uid()),
    'abierta', case when a.id is null then null else jsonb_build_object('id', a.id, 'entrada', a.entrada, 'origen', a.origen_entrada) end,
    'cabina', _equipo_de(p_token) is not null,
    'huellas', (select count(*) from passkeys where user_id = auth.uid() and aprobada),
    'huellas_pendientes', (select count(*) from passkeys where user_id = auth.uid() and not aprobada),
    'minutos_mes', (select coalesce(sum(_minutos_en(entrada, salida, ini, now())), 0) from asistencias where user_id = auth.uid() and coalesce(salida, now()) > ini));
end $$;

create or replace function asistencia_mias(p_desde timestamptz, p_hasta timestamptz) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'entrada', entrada, 'salida', salida, 'origen_entrada', origen_entrada,
      'origen_salida', origen_salida, 'por_validar', por_validar, 'nota', nota,
      'minutos', _minutos_en(entrada, salida, p_desde, p_hasta)) order by entrada desc), '[]')
  from asistencias where user_id = auth.uid() and entrada < p_hasta and coalesce(salida, now()) > p_desde
$$;

-- Quién está de guardia ahora (para el pase de lista y el centro de mando).
create or replace function asistencia_en_guardia() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('nombre', nombre, 'rol', rol, 'entrada', entrada, 'origen', origen_entrada) order by entrada), '[]')
  from asistencias where salida is null and mi_rol() is not null and entrada > now() - interval '14 hours'
$$;

-- Resumen para el comandante: por persona y el detalle de cada guardia en el periodo.
create or replace function asistencia_resumen(p_desde timestamptz, p_hasta timestamptz) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not puede_ver_asistencia() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  perform _cerrar_guardias_vencidas();
  return jsonb_build_object(
    'personas', coalesce((select jsonb_agg(x order by x->>'nombre') from (
        select jsonb_build_object('user_id', m.user_id, 'nombre', coalesce(nullif(m.nombre, ''), '(sin nombre)'), 'rol', m.rol,
          'minutos', coalesce(sum(_minutos_en(a.entrada, a.salida, p_desde, p_hasta)), 0),
          'guardias', count(a.id),
          'mas_larga', coalesce(max(_minutos_en(a.entrada, a.salida, a.entrada, coalesce(a.salida, now()))), 0),
          'por_validar', count(a.id) filter (where a.por_validar),
          'abierta', bool_or(a.salida is null),
          'huellas', (select count(*) from passkeys p where p.user_id = m.user_id and p.aprobada)) x
        from miembros_panel m
        left join asistencias a on a.user_id = m.user_id and a.entrada < p_hasta and coalesce(a.salida, now()) > p_desde
        where m.unidad is null and m.rol <> 'campo'
        group by m.user_id, m.nombre, m.rol) z), '[]'),
    'guardias', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'user_id', a.user_id, 'nombre', a.nombre, 'entrada', a.entrada, 'salida', a.salida,
        'origen_entrada', a.origen_entrada, 'origen_salida', a.origen_salida, 'por_validar', a.por_validar, 'nota', a.nota,
        'corregido_por', a.corregido_por, 'equipo', (select nombre from equipos_cabina e where e.id = a.equipo_id),
        'minutos', _minutos_en(a.entrada, a.salida, p_desde, p_hasta)) order by a.entrada desc)
      from asistencias a where a.entrada < p_hasta and coalesce(a.salida, now()) > p_desde), '[]'));
end $$;

-- Corrección del comandante (con motivo obligatorio e historial).
create or replace function asistencia_corregir(p_id bigint, p_entrada timestamptz, p_salida timestamptz, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a asistencias; d asistencias;
begin
  if not puede_ver_asistencia() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if coalesce(length(trim(p_motivo)), 0) < 5 then raise exception 'motivo'; end if;
  if p_entrada is null or (p_salida is not null and p_salida <= p_entrada) or p_entrada > now() + interval '5 minutes' then raise exception 'horas'; end if;
  select * into a from asistencias where id = p_id for update;
  if a.id is null then raise exception 'no_existe'; end if;
  update asistencias set entrada = p_entrada, salida = p_salida,
    origen_salida = case when p_salida is null then null when a.salida is null or p_salida <> a.salida then 'manual' else a.origen_salida end,
    por_validar = false, corregido_por = quien_soy(), corregido_en = now()
  where id = p_id returning * into d;
  insert into asistencias_historial (asistencia_id, quien, motivo, antes, despues)
    values (p_id, quien_soy(), trim(p_motivo), jsonb_build_object('entrada', a.entrada, 'salida', a.salida), jsonb_build_object('entrada', d.entrada, 'salida', d.salida));
  perform auditar('asistencia_corregida', 'asistencias', p_id::text, jsonb_build_object('de', a.nombre, 'motivo', trim(p_motivo)));
  return jsonb_build_object('ok', true);
end $$;

-- Validar sin cambiar horas (por ejemplo, un cierre automático que sí fue correcto).
create or replace function asistencia_validar(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not puede_ver_asistencia() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  update asistencias set por_validar = false, corregido_por = quien_soy(), corregido_en = now() where id = p_id and por_validar;
  if found then
    insert into asistencias_historial (asistencia_id, quien, motivo) values (p_id, quien_soy(), 'validada sin cambios');
  end if;
  return jsonb_build_object('ok', found);
end $$;

-- Registro manual (sin celular, batería agotada…): lo hace el comandante y queda marcado.
create or replace function asistencia_manual(p_user uuid, p_entrada timestamptz, p_salida timestamptz, p_nota text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare m miembros_panel; i bigint;
begin
  if not puede_ver_asistencia() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  select * into m from miembros_panel where user_id = p_user;
  if m.user_id is null or not _cuenta_de_persona(p_user) then raise exception 'no_existe'; end if;
  if p_entrada is null or (p_salida is not null and p_salida <= p_entrada) or p_entrada > now() + interval '5 minutes' then raise exception 'horas'; end if;
  if coalesce(length(trim(p_nota)), 0) < 5 then raise exception 'motivo'; end if;
  if p_salida is null and exists (select 1 from asistencias where user_id = p_user and salida is null) then raise exception 'ya_en_guardia'; end if;
  insert into asistencias (user_id, nombre, rol, entrada, salida, origen_entrada, origen_salida, nota, registrado_por)
    values (p_user, coalesce(nullif(m.nombre, ''), 'Sin nombre'), m.rol::text, p_entrada, p_salida, 'manual', case when p_salida is null then null else 'manual' end, trim(p_nota), quien_soy())
    returning id into i;
  perform auditar('asistencia_manual', 'asistencias', i::text, jsonb_build_object('de', m.nombre, 'nota', trim(p_nota)));
  return jsonb_build_object('ok', true, 'id', i);
end $$;

create or replace function asistencia_historial(p_id bigint) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('en', en, 'quien', quien, 'motivo', motivo, 'antes', antes, 'despues', despues) order by en desc), '[]')
  from asistencias_historial where asistencia_id = p_id and puede_ver_asistencia()
$$;

-- ------------------------------------------------------------ alta de cuenta con código
-- El Admin. genera un código de un solo uso para una persona del personal que tenga correo.
-- Con ese código y su correo, la persona crea su cuenta (función «alta»). Sin código no hay cuenta:
-- así nadie puede apropiarse de una cuenta sólo por conocer el correo de alguien.
create table if not exists altas_pendientes (
  personal_id  int primary key references personal(id) on delete cascade,
  rol          rol_panel not null,        -- lo elige el Admin. al generar el código
  codigo_hash  text not null,
  vence        timestamptz not null,
  intentos     int not null default 0,
  creado_por   text,
  creado_en    timestamptz not null default now()
);
alter table altas_pendientes enable row level security;
revoke all on altas_pendientes from anon, authenticated;

create or replace function alta_generar(p_personal int, p_rol rol_panel) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p personal; c text; alfabeto text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; b bytea := gen_random_bytes(10);
begin
  if not es_admin() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  select * into p from personal where id = p_personal;
  if p.id is null or not p.activo then raise exception 'no_existe'; end if;
  if coalesce(p.email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'sin_correo'; end if;
  if exists (select 1 from miembros_panel where personal_id = p.id) then raise exception 'ya_tiene_cuenta'; end if;
  if p_rol is null or p_rol = 'campo' then raise exception 'rol'; end if;   -- las cuentas de unidad las crea el Admin. a mano
  c := ''; for i in 0..9 loop c := c || substr(alfabeto, 1 + (get_byte(b, i) % 32), 1); end loop;
  insert into altas_pendientes (personal_id, rol, codigo_hash, vence, creado_por)
    values (p.id, p_rol, encode(digest(c, 'sha256'), 'hex'), now() + interval '7 days', quien_soy())
    on conflict (personal_id) do update set rol = excluded.rol, codigo_hash = excluded.codigo_hash, vence = excluded.vence, intentos = 0, creado_por = excluded.creado_por, creado_en = now();
  perform auditar('alta_codigo', 'personal', p.id::text, jsonb_build_object('nombre', p.nombre, 'rol', p_rol));
  return jsonb_build_object('codigo', substr(c, 1, 5) || '-' || substr(c, 6, 5), 'vence', now() + interval '7 days', 'correo', p.email);
end $$;

-- Personal con correo y sin cuenta (para generar códigos) y el estado de sus códigos.
create or replace function alta_personal() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nombre', p.nombre, 'cargo', p.cargo, 'email', p.email,
      'cuenta', exists (select 1 from miembros_panel m where m.personal_id = p.id),
      'codigo_vence', (select vence from altas_pendientes a where a.personal_id = p.id and a.vence > now() and a.intentos < 5),
      'codigo_rol', (select rol from altas_pendientes a where a.personal_id = p.id and a.vence > now() and a.intentos < 5)) order by p.nombre), '[]')
  from personal p where p.activo and es_admin()
$$;

-- Validación del alta (sólo el servidor). Correo del personal + código vigente; 5 intentos por código.
create or replace function _alta_validar(p_email text, p_codigo text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p personal; a altas_pendientes; c text := upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  select * into p from personal where activo and lower(trim(email)) = lower(trim(p_email)) limit 1;
  if p.id is null then return jsonb_build_object('ok', false); end if;
  select * into a from altas_pendientes where personal_id = p.id for update;
  if a.personal_id is null or a.vence < now() or a.intentos >= 5 then return jsonb_build_object('ok', false); end if;
  if a.codigo_hash <> encode(digest(c, 'sha256'), 'hex') then
    update altas_pendientes set intentos = intentos + 1 where personal_id = p.id;
    return jsonb_build_object('ok', false);
  end if;
  if exists (select 1 from miembros_panel where personal_id = p.id) then return jsonb_build_object('ok', false, 'motivo', 'ya_tiene_cuenta'); end if;
  return jsonb_build_object('ok', true, 'personal_id', p.id, 'nombre', p.nombre, 'cargo', p.cargo, 'rol', a.rol);
end $$;

-- Tras crear el usuario en Auth: liga la cuenta con la persona y gasta el código.
create or replace function _alta_completar(p_user uuid, p_personal int) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare p personal; r rol_panel;
begin
  select * into p from personal where id = p_personal;
  select rol into r from altas_pendientes where personal_id = p.id;
  if r is null then raise exception 'sin_codigo'; end if;
  insert into miembros_panel (user_id, rol, nombre, cargo, personal_id) values (p_user, r, p.nombre, p.cargo, p.id);
  delete from altas_pendientes where personal_id = p.id;
  insert into auditoria (user_id, quien, accion, tabla, registro, detalle)
    values (p_user, p.nombre, 'cuenta_autoalta', 'miembros_panel', p_user::text, jsonb_build_object('nombre', p.nombre, 'rol', r));
end $$;

-- ------------------------------------------------------------ permisos
revoke execute on function _cuenta_de_persona(uuid), _equipo_de(text), _cerrar_guardias_vencidas(), _asistencia_marcar(uuid, text, text, int),
  _qr_firma(bigint), _qr_valido(text), _asistencia_qr_marcar(uuid, text, text), _alta_validar(text, text), _alta_completar(uuid, int)
  from public, anon, authenticated;
grant execute on function _asistencia_qr_marcar(uuid, text, text), _alta_validar(text, text), _alta_completar(uuid, int) to service_role;
revoke execute on function puede_ver_asistencia(), cabina_registrar(text), cabina_listar(), cabina_baja(int), asistencia_cabina(text, text, text),
  asistencia_qr(text), mis_huellas(), huellas_pendientes(), huella_aprobar(bigint, boolean), huella_borrar(bigint), asistencia_estado(text),
  asistencia_mias(timestamptz, timestamptz), asistencia_en_guardia(), asistencia_resumen(timestamptz, timestamptz),
  asistencia_corregir(bigint, timestamptz, timestamptz, text), asistencia_validar(bigint), asistencia_manual(uuid, timestamptz, timestamptz, text),
  asistencia_historial(bigint), alta_generar(int, rol_panel), alta_personal()
  from public, anon;
grant execute on function puede_ver_asistencia(), cabina_registrar(text), cabina_listar(), cabina_baja(int), asistencia_cabina(text, text, text),
  asistencia_qr(text), mis_huellas(), huellas_pendientes(), huella_aprobar(bigint, boolean), huella_borrar(bigint), asistencia_estado(text),
  asistencia_mias(timestamptz, timestamptz), asistencia_en_guardia(), asistencia_resumen(timestamptz, timestamptz),
  asistencia_corregir(bigint, timestamptz, timestamptz, text), asistencia_validar(bigint), asistencia_manual(uuid, timestamptz, timestamptz, text),
  asistencia_historial(bigint), alta_generar(int, rol_panel), alta_personal()
  to authenticated;

-- ------------------------------------------------------------ página institucional (simubgto.com.mx)
-- Cifras públicas de servicios: sólo conteos por mes y por familia, sin lugares, nombres ni teléfonos.
-- No cuenta servicios anulados ni falsas alarmas.
create or replace function sitio_estadisticas(p_anio int) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  with s as (
    select extract(month from v.fecha)::int mes,
      case when c.grupo in ('Incendios', 'Fuga de gas') then 'fuego'
           when c.grupo in ('Accidentes', 'Rescates', 'Caídas') then 'rescate'
           when c.grupo = 'Pacientes' then 'prehospital'
           when c.grupo = 'Control de fauna' then 'fauna'
           else 'otros' end familia,
      case when v.h_llegada > v.h_despacho and v.h_llegada - v.h_despacho < interval '3 hours'
           then extract(epoch from v.h_llegada - v.h_despacho) / 60 end min_llegada
    from servicios v join catalogo_servicios c on c.id = v.clasificacion
    where v.anio = p_anio and v.estado <> 'anulado' and not v.falsa_alarma and c.grupo <> 'Falsa alarma')
  select jsonb_build_object(
    'anio', p_anio,
    'total', (select count(*) from s),
    'por_mes', (select jsonb_agg(coalesce((select count(*) from s where s.mes = m), 0) order by m) from generate_series(1, 12) m),
    'por_familia', coalesce((select jsonb_object_agg(familia, n) from (select familia, count(*) n from s group by familia) f), '{}'),
    'mediana_llegada_min', (select round(percentile_cont(0.5) within group (order by min_llegada))::int from s where min_llegada is not null),
    'actualizado', now())
  where p_anio between 2000 and 2100
$$;
revoke execute on function sitio_estadisticas(int) from public;
grant execute on function sitio_estadisticas(int) to anon, authenticated;

-- Unidades para la página institucional: sólo clave y tipo de las activas (nunca su estado ni a qué servicio van).
create or replace function sitio_unidades() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('clave', nombre, 'tipo', tipo) order by nombre), '[]') from unidades where activa
$$;
revoke execute on function sitio_unidades() from public;
grant execute on function sitio_unidades() to anon, authenticated;

-- Página institucional entre los botones de redes (los perfiles ya vienen del formulario de SIMUB).
update config_publica set actualizado_en = now(), valor = jsonb_set(valor, '{redes}', coalesce(valor->'redes', '{}') || '{"web": "https://simubgto.com.mx"}')
where clave = 'estacion';
