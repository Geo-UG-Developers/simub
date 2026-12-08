-- Candado de horas de asistencia.
-- Antes: en el resumen del mes, quien NO tenía guardias aparecía con las horas «del 1.º del mes hasta ahora»
-- (la entrada nula se tomaba como el inicio del periodo y la salida nula como «ahora»). Además, una guardia
-- abierta sumaba horas hasta el momento de la consulta.
-- Ahora:
--  · sólo suman las guardias con entrada Y salida;
--  · una guardia de más de 24 h no suma mientras esté «por validar» (la revisa el jefe de turno);
--  · una entrada abierta más de N horas (14 por omisión) se cierra sola como «Sin salida», con 0 h;
--  · el administrador cierra el mes; un mes cerrado no se edita (sólo se reabre con motivo);
--  · los límites del mes se calculan en America/Mexico_City.

-- ------------------------------------------------------------ ajustes (configurables en el panel)
create table if not exists asistencia_ajustes (
  id                 int primary key default 1 check (id = 1),
  horas_cierre       int not null default 14 check (horas_cierre between 4 and 24),
  minutos_rescaneo   int not null default 10 check (minutos_rescaneo between 1 and 60),
  radio_m            int not null default 200 check (radio_m between 50 and 2000),
  estacion           text not null default 'SIMUB-01',
  actualizado_por    text,
  actualizado_en     timestamptz default now()
);
insert into asistencia_ajustes (id) values (1) on conflict do nothing;
alter table asistencia_ajustes enable row level security;
revoke all on asistencia_ajustes from anon, authenticated;

create or replace function _aj() returns asistencia_ajustes language sql stable security definer set search_path = public as $$ select * from asistencia_ajustes where id = 1 $$;
revoke execute on function _aj() from public, anon, authenticated;

create or replace function asistencia_ajustes_leer() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select case when mi_rol() is null then null else to_jsonb(a) - 'id' end from asistencia_ajustes a where id = 1
$$;
create or replace function asistencia_ajustes_guardar(p_horas int, p_minutos int, p_radio int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not es_admin() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  update asistencia_ajustes set horas_cierre = p_horas, minutos_rescaneo = p_minutos, radio_m = p_radio, actualizado_por = quien_soy(), actualizado_en = now() where id = 1;
  perform auditar('asistencia_ajustes', 'asistencia_ajustes', '1', jsonb_build_object('horas', p_horas, 'minutos', p_minutos, 'radio', p_radio));
  return asistencia_ajustes_leer();
end $$;
revoke execute on function asistencia_ajustes_leer(), asistencia_ajustes_guardar(int, int, int) from public, anon;
grant execute on function asistencia_ajustes_leer(), asistencia_ajustes_guardar(int, int, int) to authenticated;

-- ------------------------------------------------------------ «Sin salida»
alter table asistencias add column if not exists sin_salida boolean not null default false;
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'asistencias'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%salida > entrada%' loop
    execute format('alter table asistencias drop constraint %I', c);
  end loop;
end $$;
alter table asistencias add constraint asistencias_horas_ok check (salida is null or salida >= entrada);

-- Minutos que cuenta una guardia dentro de un periodo.
create or replace function _minutos_guardia(p_ent timestamptz, p_sal timestamptz, p_sin_salida boolean, p_por_validar boolean,
                                            p_desde timestamptz, p_hasta timestamptz) returns int
language sql immutable as $$
  select case
    when p_ent is null or p_sal is null or p_sin_salida then 0                       -- sin salida no suma
    when p_sal - p_ent > interval '24 hours' and p_por_validar then 0               -- más de 24 h: espera revisión
    else greatest(0, round(extract(epoch from (least(p_sal, p_hasta) - greatest(p_ent, p_desde))) / 60))::int end
$$;
-- La anterior queda segura para quien la siga usando: sin entrada o sin salida, 0.
create or replace function _minutos_en(p_ent timestamptz, p_sal timestamptz, p_desde timestamptz, p_hasta timestamptz) returns int
language sql immutable as $$
  select case when p_ent is null or p_sal is null then 0
    else greatest(0, round(extract(epoch from (least(p_sal, p_hasta) - greatest(p_ent, p_desde))) / 60))::int end
$$;

-- Entradas abiertas más de N horas: se cierran como «Sin salida» (0 h) y quedan por revisar.
create or replace function _cerrar_guardias_vencidas() returns int
language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  update asistencias a set salida = a.entrada, sin_salida = true, origen_salida = 'automatico', por_validar = true,
    nota = concat_ws(' · ', nullif(a.nota, ''), 'Sin salida: cerrada automáticamente')
  where a.salida is null and a.entrada < now() - make_interval(hours => (_aj()).horas_cierre);
  get diagnostics n = row_count;
  return n;
end $$;

-- ------------------------------------------------------------ cierre de mes
create table if not exists asistencia_meses (
  mes          date primary key,              -- primer día del mes
  cerrado      boolean not null default true,
  cerrado_por  text, cerrado_en timestamptz,
  reabierto_por text, reabierto_en timestamptz, motivo_reapertura text
);
alter table asistencia_meses enable row level security;
revoke all on asistencia_meses from anon, authenticated;

create or replace function _mes_de(p timestamptz) returns date language sql immutable as $$ select date_trunc('month', p at time zone 'America/Mexico_City')::date $$;
create or replace function _mes_cerrado(p timestamptz) returns boolean language sql stable security definer set search_path = public as $$
  select p is not null and exists (select 1 from asistencia_meses where mes = _mes_de(p) and cerrado)
$$;
-- Un mes cerrado no se edita: ni correcciones, ni validaciones, ni registros nuevos, ni borrados.
create or replace function _asistencias_candado() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and _mes_cerrado(old.entrada) then raise exception 'mes_cerrado' using errcode = '42501'; end if;
  if tg_op in ('INSERT', 'UPDATE') and _mes_cerrado(new.entrada) then raise exception 'mes_cerrado' using errcode = '42501'; end if;
  return coalesce(new, old);
end $$;
drop trigger if exists asistencias_candado on asistencias;
create trigger asistencias_candado before insert or update or delete on asistencias for each row execute function _asistencias_candado();

/** Estado del mes (p_mes = cualquier día del mes): pendientes por revisar y si está cerrado. */
create or replace function asistencia_mes_estado(p_mes date) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare ini timestamptz := (date_trunc('month', p_mes)::timestamp) at time zone 'America/Mexico_City';
        fin timestamptz := ((date_trunc('month', p_mes) + interval '1 month')::timestamp) at time zone 'America/Mexico_City'; m asistencia_meses;
begin
  if not puede_ver_asistencia() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  select * into m from asistencia_meses where mes = date_trunc('month', p_mes)::date;
  return jsonb_build_object('mes', date_trunc('month', p_mes)::date, 'cerrado', coalesce(m.cerrado, false), 'cerrado_por', m.cerrado_por, 'cerrado_en', m.cerrado_en,
    'reabierto_por', m.reabierto_por, 'reabierto_en', m.reabierto_en, 'motivo_reapertura', m.motivo_reapertura,
    'abiertas', (select count(*) from asistencias where salida is null and entrada >= ini and entrada < fin),
    'por_validar', (select count(*) from asistencias where por_validar and entrada >= ini and entrada < fin),
    'sin_salida', (select count(*) from asistencias where sin_salida and entrada >= ini and entrada < fin),
    'minutos_validados', (select coalesce(sum(_minutos_guardia(entrada, salida, sin_salida, por_validar, ini, fin)), 0) from asistencias where not por_validar and entrada < fin and coalesce(salida, entrada) >= ini));
end $$;

create or replace function asistencia_cerrar_mes(p_mes date) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare e jsonb;
begin
  if not es_admin() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if date_trunc('month', p_mes) >= date_trunc('month', (now() at time zone 'America/Mexico_City')) then raise exception 'mes_en_curso'; end if;
  perform _cerrar_guardias_vencidas();
  e := asistencia_mes_estado(p_mes);
  if (e->>'abiertas')::int > 0 or (e->>'por_validar')::int > 0 then raise exception 'pendientes'; end if;
  insert into asistencia_meses (mes, cerrado, cerrado_por, cerrado_en) values (date_trunc('month', p_mes)::date, true, quien_soy(), now())
  on conflict (mes) do update set cerrado = true, cerrado_por = quien_soy(), cerrado_en = now();
  perform auditar('asistencia_mes_cerrado', 'asistencia_meses', date_trunc('month', p_mes)::date::text, null);
  return asistencia_mes_estado(p_mes);
end $$;

create or replace function asistencia_reabrir_mes(p_mes date, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not es_admin() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if coalesce(length(trim(p_motivo)), 0) < 5 then raise exception 'motivo'; end if;
  update asistencia_meses set cerrado = false, reabierto_por = quien_soy(), reabierto_en = now(), motivo_reapertura = trim(p_motivo)
  where mes = date_trunc('month', p_mes)::date and cerrado;
  if not found then raise exception 'no_cerrado'; end if;
  perform auditar('asistencia_mes_reabierto', 'asistencia_meses', date_trunc('month', p_mes)::date::text, jsonb_build_object('motivo', trim(p_motivo)));
  return asistencia_mes_estado(p_mes);
end $$;
revoke execute on function asistencia_mes_estado(date), asistencia_cerrar_mes(date), asistencia_reabrir_mes(date, text) from public, anon;
grant execute on function asistencia_mes_estado(date), asistencia_cerrar_mes(date), asistencia_reabrir_mes(date, text) to authenticated;

-- ------------------------------------------------------------ correcciones con la regla nueva
create or replace function asistencia_corregir(p_id bigint, p_entrada timestamptz, p_salida timestamptz, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare a asistencias; d asistencias;
begin
  if not puede_ver_asistencia() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if coalesce(length(trim(p_motivo)), 0) < 5 then raise exception 'motivo'; end if;
  if p_entrada is null or p_salida is null or p_salida <= p_entrada or p_salida > now() + interval '5 minutes' then raise exception 'horas'; end if;
  select * into a from asistencias where id = p_id for update;
  if a.id is null then raise exception 'no_existe'; end if;
  update asistencias set entrada = p_entrada, salida = p_salida, sin_salida = false,
    origen_salida = case when a.salida is null or p_salida <> a.salida or a.sin_salida then 'manual' else a.origen_salida end,
    por_validar = (p_salida - p_entrada > interval '24 hours'),           -- más de 24 h sigue esperando revisión
    corregido_por = quien_soy(), corregido_en = now()
  where id = p_id returning * into d;
  insert into asistencias_historial (asistencia_id, quien, motivo, antes, despues)
    values (p_id, quien_soy(), trim(p_motivo), jsonb_build_object('entrada', a.entrada, 'salida', case when a.sin_salida then null else a.salida end, 'sin_salida', a.sin_salida),
            jsonb_build_object('entrada', d.entrada, 'salida', d.salida));
  perform auditar('asistencia_corregida', 'asistencias', p_id::text, jsonb_build_object('de', a.nombre, 'motivo', trim(p_motivo)));
  return jsonb_build_object('ok', true, 'por_validar', d.por_validar);
end $$;

-- Validar sin cambiar horas. Una «Sin salida» no se valida: se corrige con hora y motivo.
create or replace function asistencia_validar(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not puede_ver_asistencia() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if exists (select 1 from asistencias where id = p_id and sin_salida) then raise exception 'sin_salida'; end if;
  update asistencias set por_validar = false, corregido_por = quien_soy(), corregido_en = now() where id = p_id and por_validar;
  if found then insert into asistencias_historial (asistencia_id, quien, motivo) values (p_id, quien_soy(), 'validada sin cambios'); end if;
  return jsonb_build_object('ok', found);
end $$;

-- Aplicar la regla nueva a un mes: las guardias que el sistema anterior cerró con una salida estimada
-- pasan a «Sin salida» (0 h). Con p_aplicar = false sólo cuenta cuántas son.
create or replace function asistencia_aplicar_sin_salida(p_mes date, p_aplicar boolean default false) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare ini timestamptz := (date_trunc('month', p_mes)::timestamp) at time zone 'America/Mexico_City';
        fin timestamptz := ((date_trunc('month', p_mes) + interval '1 month')::timestamp) at time zone 'America/Mexico_City'; n int; ab int;
begin
  if not es_admin() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  select count(*) into ab from asistencias where salida is null and entrada >= ini and entrada < fin and entrada < now() - make_interval(hours => (_aj()).horas_cierre);
  select count(*) into n from asistencias where origen_salida = 'automatico' and not sin_salida and por_validar and entrada >= ini and entrada < fin;
  if p_aplicar then
    perform _cerrar_guardias_vencidas();
    update asistencias set salida = entrada, sin_salida = true, nota = concat_ws(' · ', nullif(nota, ''), 'Sin salida: regla nueva aplicada')
    where origen_salida = 'automatico' and not sin_salida and por_validar and entrada >= ini and entrada < fin;
    perform auditar('asistencia_regla_sin_salida', 'asistencias', p_mes::text, jsonb_build_object('estimadas', n, 'abiertas', ab));
  end if;
  return jsonb_build_object('abiertas_vencidas', ab, 'cerradas_con_estimacion', n, 'aplicado', p_aplicar);
end $$;
revoke execute on function asistencia_aplicar_sin_salida(date, boolean) from public, anon;
grant execute on function asistencia_aplicar_sin_salida(date, boolean) to authenticated;

-- ------------------------------------------------------------ consultas que suman horas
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
    'minutos_mes', (select coalesce(sum(_minutos_guardia(entrada, salida, sin_salida, por_validar, ini, now())), 0) from asistencias where user_id = auth.uid() and coalesce(salida, now()) > ini));
end $$;

create or replace function asistencia_mias(p_desde timestamptz, p_hasta timestamptz) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'entrada', entrada, 'salida', salida, 'origen_entrada', origen_entrada,
      'origen_salida', origen_salida, 'por_validar', por_validar, 'nota', nota,
      'sin_salida', sin_salida, 'minutos', _minutos_guardia(entrada, salida, sin_salida, por_validar, p_desde, p_hasta)) order by entrada desc), '[]')
  from asistencias where user_id = auth.uid() and entrada < p_hasta and coalesce(salida, now()) > p_desde
$$;

create or replace function asistencia_resumen(p_desde timestamptz, p_hasta timestamptz) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not puede_ver_asistencia() then raise exception 'sin_permiso' using errcode = '42501'; end if;
  perform _cerrar_guardias_vencidas();
  return jsonb_build_object(
    'personas', coalesce((select jsonb_agg(x order by x->>'nombre') from (
        select jsonb_build_object('user_id', m.user_id, 'nombre', coalesce(nullif(m.nombre, ''), '(sin nombre)'), 'rol', m.rol,
          'minutos', coalesce(sum(_minutos_guardia(a.entrada, a.salida, a.sin_salida, a.por_validar, p_desde, p_hasta)), 0),
          'guardias', count(a.id),
          'mas_larga', coalesce(max(_minutos_guardia(a.entrada, a.salida, a.sin_salida, false, a.entrada, a.salida)), 0),
          'por_validar', count(a.id) filter (where a.por_validar),
          'sin_salida', count(a.id) filter (where a.sin_salida),
          'abierta', bool_or(a.salida is null),
          'huellas', (select count(*) from passkeys p where p.user_id = m.user_id and p.aprobada)) x
        from miembros_panel m
        left join asistencias a on a.user_id = m.user_id and a.entrada < p_hasta and coalesce(a.salida, now()) > p_desde
        where m.unidad is null and m.rol <> 'campo'
        group by m.user_id, m.nombre, m.rol) z), '[]'),
    'guardias', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'user_id', a.user_id, 'nombre', a.nombre, 'entrada', a.entrada, 'salida', a.salida,
        'origen_entrada', a.origen_entrada, 'origen_salida', a.origen_salida, 'por_validar', a.por_validar, 'nota', a.nota,
        'corregido_por', a.corregido_por, 'equipo', (select nombre from equipos_cabina e where e.id = a.equipo_id),
        'sin_salida', a.sin_salida, 'minutos', _minutos_guardia(a.entrada, a.salida, a.sin_salida, a.por_validar, p_desde, p_hasta)) order by a.entrada desc)
      from asistencias a where a.entrada < p_hasta and coalesce(a.salida, now()) > p_desde), '[]'));
end $$;
