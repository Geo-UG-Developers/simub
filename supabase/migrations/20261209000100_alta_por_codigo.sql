-- Alta: el Admin. registra el CORREO de la persona al crear la cuenta; al «Crear mi cuenta» la persona escribe
-- ese mismo correo + el código (con o sin guion, mayúsculas o minúsculas). Correo + código = candado.
-- Registros viejos sin correo: su número de elemento + código.
alter table personal add column if not exists email text;

create or replace function _alta_validar(p_email text, p_codigo text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p personal; a altas_pendientes; c text := upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'));
  u text := lower(trim(coalesce(p_email, ''))); es_correo boolean;
begin
  es_correo := u ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
  select * into a from altas_pendientes where codigo_hash = encode(digest(c, 'sha256'), 'hex') for update;
  if a.personal_id is null then
    -- código equivocado: cuenta el intento contra la persona escrita (si existe)
    update altas_pendientes set intentos = intentos + 1 where personal_id = (select id from personal
      where activo and (lower(trim(email)) = u or (numero is not null and lower(numero) = u)) limit 1);
    return jsonb_build_object('ok', false);
  end if;
  if a.vence < now() or a.intentos >= 5 then return jsonb_build_object('ok', false, 'motivo', 'vencido'); end if;
  select * into p from personal where id = a.personal_id and activo;
  if p.id is null then return jsonb_build_object('ok', false); end if;
  if exists (select 1 from miembros_panel where personal_id = p.id) then return jsonb_build_object('ok', false, 'motivo', 'ya_tiene_cuenta'); end if;
  -- El candado es el CORREO que registró el Admin. + el código. Sólo los registros sin correo (anteriores) usan el número.
  if (coalesce(p.email, '') <> '' and lower(trim(p.email)) = u)
     or (coalesce(p.email, '') = '' and p.numero is not null and lower(p.numero) = u) then
    return jsonb_build_object('ok', true, 'personal_id', p.id, 'nombre', p.nombre, 'cargo', p.cargo, 'rol', a.rol, 'correo', _correo_cuenta(p));
  end if;
  update altas_pendientes set intentos = intentos + 1 where personal_id = p.id;
  return jsonb_build_object('ok', false, 'motivo', case when es_correo then 'correo_distinto' else 'numero_distinto' end);
end $$;

-- Al completar el alta, el correo que eligió la persona queda en su ficha del personal.
create or replace function _alta_completar(p_user uuid, p_personal int) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare p personal; r rol_panel; correo text;
begin
  select * into p from personal where id = p_personal;
  select rol into r from altas_pendientes where personal_id = p.id;
  if r is null then raise exception 'sin_codigo'; end if;
  select lower(email) into correo from auth.users where id = p_user;
  if coalesce(p.email, '') = '' and correo is not null and correo not like '%@cuentas.simubgto.com.mx' then
    update personal set email = correo where id = p.id;
  end if;
  insert into miembros_panel (user_id, rol, nombre, cargo, personal_id, tipos)
    values (p_user, r, p.nombre, p.cargo, p.id, case when cardinality(p.tipos) > 0 then p.tipos else
      case r when 'admin' then '{admin}'::text[] when 'coordinador' then '{coordinador}'::text[] when 'guardia' then '{cabinero}'::text[] else '{elemento}'::text[] end end);
  delete from altas_pendientes where personal_id = p.id;
  insert into auditoria (user_id, quien, accion, tabla, registro, detalle)
    values (p_user, p.nombre, 'cuenta_autoalta', 'miembros_panel', p_user::text, jsonb_build_object('nombre', p.nombre, 'rol', r));
end $$;

-- Nueva cuenta / Editar: ahora con correo opcional.
drop function if exists cuenta_guardar(int, text, text, text, text, text[]);
create or replace function cuenta_guardar(p_personal int, p_numero text, p_nombre text, p_celular text, p_guardia text, p_tipos text[], p_correo text default null) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare id_ int := p_personal; t text[]; m miembros_panel; num text := nullif(upper(trim(coalesce(p_numero, ''))), '');
  cor text := nullif(lower(trim(coalesce(p_correo, ''))), '');
begin
  if not (es_admin() or es_super()) then raise exception 'solo_admin' using errcode = '42501'; end if;
  select array_agg(distinct x) into t from unnest(coalesce(p_tipos, '{}')) x where x in ('elemento', 'cabinero', 'coordinador', 'admin');
  if coalesce(trim(p_nombre), '') = '' or t is null then raise exception 'datos'; end if;
  if num is not null and num !~ '^[A-Z0-9-]{1,12}$' then raise exception 'numero'; end if;
  if (cor is null and p_personal is null) or (cor is not null and cor !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then raise exception 'correo'; end if;
  if num is not null and exists (select 1 from personal where upper(numero) = num and id is distinct from id_) then raise exception 'numero_repetido'; end if;
  if cor is not null and exists (select 1 from personal where lower(trim(email)) = cor and id is distinct from id_) then raise exception 'correo_repetido'; end if;
  if id_ is null then
    insert into personal (nombre, numero, telefono, guardia, tipos, email, cargo, activo)
      values (trim(p_nombre), num, nullif(regexp_replace(coalesce(p_celular, ''), '\D', '', 'g'), ''), nullif(trim(coalesce(p_guardia, '')), ''), t, cor,
        case when 'elemento' = any(t) and cardinality(t) = 1 then 'Elemento' else null end, true)
      returning id into id_;
  else
    update personal set nombre = trim(p_nombre), numero = num, telefono = coalesce(nullif(regexp_replace(coalesce(p_celular, ''), '\D', '', 'g'), ''), telefono),
      guardia = nullif(trim(coalesce(p_guardia, '')), ''), tipos = t,
      email = case when exists (select 1 from miembros_panel where personal_id = id_) then email else coalesce(cor, email) end
    where id = id_;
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
revoke execute on function cuenta_guardar(int, text, text, text, text, text[], text) from public, anon;
grant execute on function cuenta_guardar(int, text, text, text, text, text[], text) to authenticated;

-- La lista de Personal y cuentas también muestra el correo.
create or replace function cuentas_personal() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'personal_id', p.id, 'numero', p.numero, 'nombre', p.nombre, 'celular', p.telefono, 'guardia', p.guardia, 'cargo', p.cargo, 'correo', p.email,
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

-- Borrar un registro que todavía NO tiene cuenta (se equivocaron al darlo de alta): se borra la persona y su código.
-- Las cuentas ya activadas no se borran aquí: se suspenden o se les restablece la huella.
create or replace function cuenta_borrar_pendiente(p_personal int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare p personal;
begin
  if not (es_admin() or es_super()) then raise exception 'solo_admin' using errcode = '42501'; end if;
  select * into p from personal where id = p_personal;
  if p.id is null then raise exception 'no_existe'; end if;
  if exists (select 1 from miembros_panel where personal_id = p.id) then raise exception 'ya_tiene_cuenta'; end if;
  delete from altas_pendientes where personal_id = p.id;
  begin
    delete from personal where id = p.id;
  exception when foreign_key_violation then
    update personal set activo = false, tipos = '{}', numero = null where id = p.id;   -- aparece en registros viejos: se da de baja
  end;
  perform auditar('cuenta_pendiente_borrada', 'personal', p.id::text, jsonb_build_object('nombre', p.nombre, 'numero', p.numero));
  return jsonb_build_object('ok', true);
end $$;

-- Cancelar el código vigente (se entregó mal o se perdió). Después se puede generar otro.
create or replace function cuenta_cancelar_codigo(p_personal int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not (es_admin() or es_super()) then raise exception 'solo_admin' using errcode = '42501'; end if;
  delete from altas_pendientes where personal_id = p_personal;
  perform auditar('alta_codigo_cancelado', 'personal', p_personal::text, '{}'::jsonb);
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function cuenta_borrar_pendiente(int), cuenta_cancelar_codigo(int) from public, anon;
grant execute on function cuenta_borrar_pendiente(int), cuenta_cancelar_codigo(int) to authenticated;

-- El código se muestra junto con el correo que es su candado.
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
    'usuario', coalesce(p.numero, p.email), 'nombre', p.nombre, 'correo', nullif(p.email, ''));
end $$;
