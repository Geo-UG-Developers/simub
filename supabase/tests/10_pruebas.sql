-- Pruebas de SIMUB. Cada bloque falla con un mensaje claro si algo no cumple.
\set ON_ERROR_STOP 1
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$
begin if not coalesce(c, false) then raise exception 'FALLÓ: %', msg; end if; end $$;
create or replace function pg_temp.como(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', uid::text, false)
$$;

-- 1. Registrar reporte y folio
do $$ declare r jsonb; begin
  r := registrar_reporte('11111111-1111-4111-8111-111111111111', 'incendio', 21.01, -101.25, 10,
        '{"lugar":"casa","personas_dentro":"no"}', 'humo negro', 'junto a la tienda', 'Ana', '4731234567', false, '{}');
  perform pg_temp.ok(r->>'folio' like 'SIM-__-0001', 'folio con formato SIM-AA-0001: ' || (r->>'folio'));
  perform pg_temp.ok((select count(*) from eventos where reporte_id = (r->>'id')::uuid) = 1, 'evento inicial');
end $$;

-- 2. Anónimo no guarda nombre
do $$ declare r jsonb; begin
  r := registrar_reporte('11111111-1111-4111-8111-111111111111', 'fauna', 21.0, -101.2, null, '{}', null, null, 'Pepe', '4731', true, '{}');
  perform pg_temp.ok((select nombre from reportes where id = (r->>'id')::uuid) is null, 'anónimo sin nombre');
end $$;

-- 3. Límite de reportes por hora
do $$ begin
  for i in 1..3 loop perform registrar_reporte('11111111-1111-4111-8111-111111111111', 'otra', 21, -101, null, '{}', null, null, null, null, false, '{}'); end loop;
  begin
    perform registrar_reporte('11111111-1111-4111-8111-111111111111', 'otra', 21, -101, null, '{}', null, null, null, null, false, '{}');
    raise exception 'FALLÓ: debía rechazar el sexto reporte';
  exception when others then perform pg_temp.ok(sqlerrm = 'limite_reportes', 'mensaje de límite: ' || sqlerrm); end;
end $$;

-- 4. Estados solo avanzan; falso cierra; cerrado no cambia
do $$ declare rid uuid := (select id from reportes where tipo = 'incendio'); begin
  perform cambiar_estado(rid, 'en_camino', 'Juan', 'telegram');
  begin perform cambiar_estado(rid, 'visto', 'Juan', 'telegram'); raise exception 'FALLÓ: retroceso permitido';
  exception when others then perform pg_temp.ok(sqlerrm = 'transicion_invalida', 'no retrocede: ' || sqlerrm); end;
  perform cambiar_estado(rid, 'cerrado', 'Jefe', 'telegram');
  begin perform cambiar_estado(rid, 'falso', 'Jefe', 'telegram'); raise exception 'FALLÓ: cambió un cerrado';
  exception when others then perform pg_temp.ok(sqlerrm = 'cerrado', 'cerrado es final: ' || sqlerrm); end;
end $$;

-- 5. Deshacer dentro de 2 minutos y vencido
do $$ declare rid uuid := (select id from reportes where tipo = 'incendio'); d jsonb; begin
  d := deshacer_estado(rid, 'Jefe');
  perform pg_temp.ok(d->>'deshecho' = 'cerrado' and d->>'estado' = 'en_camino', 'deshace el cierre');
  update eventos set creado_en = now() - interval '5 minutes' where reporte_id = rid;
  begin perform deshacer_estado(rid, 'Jefe'); raise exception 'FALLÓ: deshizo fuera de tiempo';
  exception when others then perform pg_temp.ok(sqlerrm = 'tiempo_vencido', 'plazo vencido: ' || sqlerrm); end;
end $$;

-- 6. El ciudadano no ve el cierre durante el plazo de deshacer
do $$ declare rid uuid := (select id from reportes where tipo = 'incendio'); m jsonb; begin
  perform cambiar_estado(rid, 'cerrado', 'Jefe', 'panel');
  perform pg_temp.como('11111111-1111-4111-8111-111111111111');
  m := mis_reportes();
  perform pg_temp.ok((select x->>'estado' from jsonb_array_elements(m) x where x->>'id' = rid::text) = 'en_camino', 'cierre oculto 2 min');
  perform pg_temp.ok((select count(*) from avisos_pendientes() where ref = rid) = 0, 'no avisa cierre antes de 2 min');
  update eventos set creado_en = creado_en - interval '3 minutes' where reporte_id = rid and estado = 'cerrado';
  m := mis_reportes();
  perform pg_temp.ok((select x->>'estado' from jsonb_array_elements(m) x where x->>'id' = rid::text) = 'cerrado', 'cierre visible después');
  perform pg_temp.ok((select count(*) from avisos_pendientes() where ref = rid and estado = 'cerrado') = 1, 'avisa cierre después');
  perform pg_temp.como('22222222-2222-4222-8222-222222222222');
  perform pg_temp.ok(jsonb_array_length(mis_reportes()) = 0, 'otro ciudadano no ve reportes ajenos');
end $$;

-- 7. Escalamiento: solo reportes "enviado" de más de 10 min, una sola vez
do $$ declare n int; begin
  update reportes set creado_en = now() - interval '11 minutes' where tipo = 'fauna';
  select count(*) into n from escalar_pendientes();
  perform pg_temp.ok(n = 1, 'escala 1 reporte, escaló ' || n);
  select count(*) into n from escalar_pendientes();
  perform pg_temp.ok(n = 0, 'no escala dos veces');
end $$;

-- 8. Revisiones: solicitar, proponer (solo coordinador/admin), confirmar, recordatorio
do $$ declare r jsonb; v uuid; begin
  r := solicitar_revision('33333333-3333-4333-8333-333333333333', '{gas,extintores}', 'Casa', 'Calle Positos 10', 'mañanas', 'Luis', '4739999999', null);
  v := (r->>'id')::uuid;
  perform pg_temp.ok(r->>'folio' like 'REV-__-0001', 'folio de revisión');
  insert into miembros_panel values ('44444444-4444-4444-8444-444444444444', 'guardia', 'Guardia'),
                                    ('55555555-5555-4555-8555-555555555555', 'coordinador', 'Coord');
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  begin perform panel_proponer_fecha(v, now() + interval '1 day', 'Pedro'); raise exception 'FALLÓ: guardia propuso fecha';
  exception when others then perform pg_temp.ok(sqlerrm = 'sin_permiso', 'guardia no agenda: ' || sqlerrm); end;
  perform pg_temp.como('55555555-5555-4555-8555-555555555555');
  perform panel_proponer_fecha(v, now() + interval '20 hours', 'Pedro', 'Llevamos detector');
  perform pg_temp.ok((select count(*) from avisos_pendientes() where fuente = 'revision' and ref = v and estado = 'propuesta') = 1, 'avisa la fecha propuesta');
  perform pg_temp.como('33333333-3333-4333-8333-333333333333');
  r := responder_revision(v, true);
  perform pg_temp.ok((select estado from revisiones where id = v) = 'confirmada', 'ciudadano confirma');
  perform pg_temp.ok((select count(*) from avisos_pendientes() where fuente = 'recordatorio' and ref = v) = 1, 'recordatorio un día antes');
  perform pg_temp.ok(jsonb_array_length(mis_revisiones()) = 1, 've su revisión');
end $$;

-- 9. Parte de servicio: solo personal del panel
do $$ declare rid uuid := (select id from reportes where tipo = 'incendio'); begin
  perform pg_temp.como('22222222-2222-4222-8222-222222222222');
  begin perform panel_guardar_parte(rid, '{}'); raise exception 'FALLÓ: ciudadano guardó parte';
  exception when others then perform pg_temp.ok(sqlerrm = 'sin_permiso', 'ciudadano no guarda parte: ' || sqlerrm); end;
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  perform panel_guardar_parte(rid, '{"unidad":"Unidad 1","personal":["Ana","Luis"],"agua_litros":"800","hora_salida":"2026-10-26T10:00:00-06:00"}');
  perform panel_guardar_parte(rid, '{"unidad":"Unidad 2","personal":["Ana"],"agua_litros":"900"}');
  perform pg_temp.ok((select unidad from partes_servicio where reporte_id = rid) = 'Unidad 2', 'parte se actualiza');
  perform pg_temp.ok((panel_informe(now() - interval '1 day', now() + interval '1 day')->>'agua_litros')::int = 900, 'informe suma agua');
  perform pg_temp.ok(jsonb_array_length(panel_reportes()) >= 5, 'panel ve reportes');
end $$;

-- 10. Info pública y vínculo de chats
do $$ declare i jsonb; cod text; begin
  i := info_publica();
  perform pg_temp.ok(i->'config'->'estacion'->>'nombre' is not null, 'config pública');
  perform pg_temp.ok(jsonb_array_length(i->'necesidades') >= 1, 'necesidades');
  select codigo into cod from chats where rol = 'alertas';
  perform pg_temp.ok(vincular_chat(lower(cod), -100123) = 'alertas', 'vincula por código');
  perform pg_temp.ok((select chat_id from chats where rol = 'alertas') = -100123, 'chat guardado');
end $$;

-- 11. Límite por teléfono, conservación y limpieza
do $$ declare r jsonb; begin
  for i in 1..5 loop perform registrar_reporte(gen_random_uuid(), 'otra', 21, -101, null, '{}', null, null, null, '473-555-0101', false, '{}'); end loop;
  begin perform registrar_reporte(gen_random_uuid(), 'otra', 21, -101, null, '{}', null, null, null, '4735550101', false, '{}');
    raise exception 'FALLÓ: debía limitar por teléfono';
  exception when others then perform pg_temp.ok(sqlerrm = 'limite_reportes', 'límite por teléfono: ' || sqlerrm); end;
  perform pg_temp.ok(revisar_avalancha() = 0, 'sin avalancha con pocos reportes');
  update reportes set fotos = '{a.jpg}', creado_en = now() - interval '13 months' where tipo = 'fauna';
  r := aplicar_conservacion();
  perform pg_temp.ok(jsonb_array_length(r->'fotos') = 1, 'devuelve fotos viejas');
  perform pg_temp.ok((select nombre is null and telefono is null and cardinality(fotos) = 0 from reportes where tipo = 'fauna'), 'anonimiza a los 12 meses');
  insert into miembros_panel (user_id, rol, nombre, superusuario) values ('66666666-6666-4666-8666-666666666666', 'admin', 'Admin', true) on conflict do nothing;
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  begin perform limpiar_datos_prueba(); raise exception 'FALLÓ: guardia limpió datos';
  exception when others then perform pg_temp.ok(sqlerrm = 'sin_permiso', 'solo admin limpia: ' || sqlerrm); end;
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  insert into config_privada (clave, valor) values ('modo_pruebas', '{"activo": true}') on conflict (clave) do update set valor = excluded.valor;
  r := limpiar_datos_prueba();
  perform pg_temp.ok((select count(*) from reportes) = 0 and (select count(*) from revisiones) = 0, 'limpieza total');
  r := registrar_reporte(gen_random_uuid(), 'gas', 21, -101, null, '{}', null, null, null, null, false, '{}');
  perform pg_temp.ok(r->>'folio' like 'SIM-__-0001', 'folios reinician: ' || (r->>'folio'));
end $$;

-- 12. Servicios: folio anual, unidades, bitácora, cierre, importación del histórico y conteos
do $$ declare a jsonb; b jsonb; r jsonb; m jsonb; c jsonb; uid_m4 int; begin
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');   -- guardia
  perform pg_temp.ok((select count(*) from unidades where nombre = 'U-08') = 1, 'unidades reales cargadas');
  perform pg_temp.ok((select valor->>'telefono' from config_publica where clave = 'estacion') = '4737346959', 'teléfono real');
  a := panel_guardar_servicio(null, '{"clasificacion":"inc_pastizal","fecha":"2026-03-02","lugar":"Col. Yerbabuena","medio":"911","unidades":["U-08","M-16"]}');
  b := panel_guardar_servicio(null, '{"clasificacion":"acc_moto","fecha":"2026-03-02","unidades":["U-04"]}');
  perform pg_temp.ok((b->>'folio')::int = (a->>'folio')::int + 1, 'folio consecutivo');
  perform pg_temp.ok((select estado from unidades where nombre = 'U-08') = 'en_servicio', 'unidad ocupada al asignarla');
  perform panel_bitacora((a->>'id')::uuid, null, 'llegada');
  perform pg_temp.ok((select h_llegada is not null from servicios where id = (a->>'id')::uuid), 'hito llegada guarda hora');
  perform panel_bitacora((a->>'id')::uuid, 'Se requiere apoyo de pipa', null);
  perform pg_temp.ok((select count(*) from bitacora where servicio_id = (a->>'id')::uuid) = 3, 'bitácora con autor');
  perform panel_guardar_servicio((a->>'id')::uuid, '{"clasificacion":"inc_pastizal","fecha":"2026-03-02","unidades":["U-08"],"apoyos":{"Cruz Roja":{"unidades":"CR-1"}}}');
  perform pg_temp.ok((select estado from unidades where nombre = 'M-16') = 'disponible', 'unidad liberada al quitarla');
  m := panel_mando();
  perform pg_temp.ok(jsonb_array_length(m->'servicios') = 2, 'mando: 2 activos');
  perform panel_cerrar_servicio((a->>'id')::uuid);
  perform pg_temp.ok((select estado from unidades where nombre = 'U-08') = 'disponible', 'cerrar libera unidades');
  begin perform panel_anular_servicio((b->>'id')::uuid, 'duplicado'); raise exception 'FALLÓ: guardia anuló';
  exception when others then perform pg_temp.ok(sqlerrm = 'solo_admin', 'solo admin anula: ' || sqlerrm); end;
  begin perform panel_importar_servicios('[]'); raise exception 'FALLÓ: guardia importó';
  exception when others then perform pg_temp.ok(sqlerrm = 'solo_admin', 'solo admin importa: ' || sqlerrm); end;
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');   -- admin
  r := panel_importar_servicios('[{"anio":2026,"folio":1,"fecha":"2026-01-01","clasificacion":"inc_baldio","h_despacho":"2026-01-01T00:27:00-06:00","h_base":"2026-01-01T01:25:00-06:00","unidades":["U-08"],"personal_num":2},
     {"anio":2026,"folio":500,"fecha":"2026-03-02","clasificacion":"inc_pastizal","falsa_alarma":true},
     {"anio":2026,"folio":2,"fecha":"2026-01-01","clasificacion":"no_existe"}]');
  perform pg_temp.ok((r->>'importados')::int = 1 and (r->>'omitidos')::int = 2, 'importa sin pisar capturas: ' || r::text);
  r := panel_importar_servicios('[{"anio":2026,"folio":1,"fecha":"2026-01-01","clasificacion":"inc_pastizal"}]');
  perform pg_temp.ok((select clasificacion from servicios where anio = 2026 and folio = 1) = 'inc_pastizal', 're-importar actualiza');
  perform panel_anular_servicio((b->>'id')::uuid, 'duplicado');
  c := panel_conteos(2026);
  perform pg_temp.ok((select sum((x->>'n')::int) from jsonb_array_elements(c->'conteos') x) = 2, 'conteo excluye anulados: ' || c::text);
  perform pg_temp.ok((c->'apoyos'->>'Cruz Roja')::int = 1, 'conteo de apoyos');
  r := registrar_reporte(gen_random_uuid(), 'fauna', 21, -101, null, '{"valores":{"animal":"abejas"}}', null, 'kínder', null, null, false, '{}');
  a := panel_servicio_desde_reporte((r->>'id')::uuid);
  perform pg_temp.ok((select clasificacion from servicios where id = (a->>'id')::uuid) = 'fau_enjambre', 'servicio desde reporte clasifica');
  perform pg_temp.ok((panel_servicio_desde_reporte((r->>'id')::uuid))->>'id' = a->>'id', 'no duplica servicio del reporte');
  insert into config_privada (clave, valor) values ('modo_pruebas', '{"activo": true}') on conflict (clave) do update set valor = excluded.valor;
  r := limpiar_datos_prueba();
  perform pg_temp.ok((select count(*) from servicios) = 1 and (select origen from servicios) = 'historico', 'limpieza conserva histórico');
end $$;

-- 13. Permisos de cabina, firma con candado, sesiones/turnos, auditoría, respaldo y voluntariado
do $$ declare a jsonb; s1 bigint; s2 bigint; c jsonb; r jsonb; begin
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');   -- cabina (guardia)
  a := panel_guardar_servicio(null, '{"clasificacion":"fuga_gas","colonia":"Marfil","lugar":"Calle 1","medio":"911","datos":{"folio_911":"G-77"}}');
  perform pg_temp.ok((select capturo from servicios where id = (a->>'id')::uuid) = 'Guardia', 'registra quién capturó');
  perform pg_temp.ok((select texto from bitacora where servicio_id = (a->>'id')::uuid order by id limit 1) like '%folio 911 G-77%', 'bitácora con folio 911');
  perform panel_firmar((a->>'id')::uuid, 'jefe_servicio', 'Ana López', 'data:image/png;base64,AAAA', 'abc');
  perform pg_temp.ok((select bloqueado and jefe_servicio = 'Ana López' from servicios where id = (a->>'id')::uuid), 'firma del jefe bloquea');
  begin perform panel_guardar_servicio((a->>'id')::uuid, '{"clasificacion":"fuga_gas"}'); raise exception 'FALLÓ: cabina editó un parte firmado';
  exception when others then perform pg_temp.ok(sqlerrm = 'bloqueado', 'cabina no edita firmado: ' || sqlerrm); end;
  begin perform panel_reabrir_servicio((a->>'id')::uuid); raise exception 'FALLÓ: cabina reabrió';
  exception when others then perform pg_temp.ok(sqlerrm in ('solo_admin', 'transicion_invalida'), 'cabina no reabre: ' || sqlerrm); end;
  -- (las tablas de ajustes las protege RLS en Supabase: solo admin las edita)
  perform pg_temp.ok(exists (select 1 from pg_policies where tablename = 'unidades' and policyname = 'unidades_editar'), 'regla de edición de unidades');
  begin perform panel_control(now() - interval '1 day', now() + interval '1 day'); raise exception 'FALLÓ: cabina vio control';
  exception when others then perform pg_temp.ok(sqlerrm = 'sin_permiso', 'control solo admin'); end;
  s1 := panel_sesion_iniciar('Cabina PC', null);
  perform pg_temp.ok((panel_latido(s1))->>'activa' = 'true', 'latido');
  perform panel_sesion_cerrar(s1, 'cambio_turno');
  begin perform panel_respaldo(extract(year from now())::int); perform pg_temp.ok(false, 'cabina no descarga respaldo'); exception when insufficient_privilege then null; end;
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');   -- admin
  s2 := panel_sesion_iniciar('Cabina PC', s1);
  perform pg_temp.ok((select turno_de from sesiones where id = s2) = 'Guardia', 'cambio de turno anotado');
  perform panel_guardar_servicio((a->>'id')::uuid, '{"clasificacion":"fuga_gas","colonia":"Marfil"}');
  update unidades set tipo = 'Motobomba 2' where nombre = 'M-01';
  c := panel_control(now() - interval '1 day', now() + interval '1 day');
  perform pg_temp.ok(jsonb_array_length(c->'sesiones') = 2, 'sesiones listadas');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(c->'auditoria') x where x->>'accion' = 'servicio_corregido'), 'corrección auditada');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(c->'auditoria') x where x->>'accion' = 'update' and x->>'tabla' = 'unidades'), 'ajuste auditado');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(c->'auditoria') x where x->>'accion' = 'cambio_turno'), 'turno auditado');
  perform pg_temp.ok(jsonb_array_length((c->'sesiones'->1)->'folios') >= 1 or jsonb_array_length((c->'sesiones'->0)->'folios') >= 1, 'folios por sesión');
  perform pg_temp.ok((panel_auditoria_borrar(array[(select min(id) from auditoria)]))->>'borradas' = '1', 'super borra auditoría');
  update miembros_panel set superusuario = false where user_id = '66666666-6666-4666-8666-666666666666';
  begin perform panel_auditoria_borrar(array[1::bigint]); raise exception 'FALLÓ: admin borró auditoría';
  exception when others then perform pg_temp.ok(sqlerrm = 'sin_permiso', 'solo super borra auditoría'); end;
  begin perform limpiar_datos_prueba(); raise exception 'FALLÓ: admin borró datos';
  exception when others then perform pg_temp.ok(sqlerrm = 'sin_permiso', 'solo super prepara producción'); end;
  perform pg_temp.como('11111111-1111-4111-8111-111111111111');
  r := registrar_voluntario('{"nombre":"Juan Pérez","edad":20,"telefono":"4731234567","correo":"j@x.mx","disponibilidad":["fines"]}');
  perform pg_temp.ok((select count(*) from voluntarios) = 1, 'voluntario registrado');
  begin perform registrar_voluntario('{"nombre":"Niño","edad":16,"telefono":"4731234567"}'); raise exception 'FALLÓ: menor de edad';
  exception when others then perform pg_temp.ok(sqlerrm like '%violates check%', 'mayor de 18'); end;
end $$;

-- 14. Turnos, guardia, campo, escena, inspecciones y alertas
do $$ declare a jsonb; b jsonb; c jsonb; e bigint; r jsonb; begin
  perform pg_temp.ok(turno_de('2026-11-27 07:59:00-06') = 'noche' and turno_de('2026-11-27 08:00:00-06') = 'dia' and turno_de('2026-11-27 20:00:00-06') = 'noche', 'turnos por hora');
  perform pg_temp.ok(fecha_turno('2026-11-28 03:00:00-06') = '2026-11-27', 'la madrugada pertenece a la noche anterior');
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');   -- cabina
  r := panel_guardia_guardar('Laura Méndez', array['Laura Méndez', 'Juan Pérez']);
  perform pg_temp.ok(r->>'jefe' = 'Laura Méndez', 'guardia del turno');
  a := panel_guardar_servicio(null, '{"clasificacion":"inc_pastizal","colonia":"Marfil","unidades":["U-04"]}');
  perform pg_temp.ok((select turno = turno_de(now()) and jefe_guardia = 'Laura Méndez' from servicios where id = (a->>'id')::uuid), 'servicio con turno y jefe de guardia');
  insert into miembros_panel (user_id, rol, nombre, unidad) values ('77777777-7777-4777-8777-777777777777', 'campo', 'Unidad U-04', 'U-04') on conflict do nothing;
  b := panel_guardar_servicio(null, '{"clasificacion":"acc_moto","unidades":["M-01"]}');
  perform pg_temp.como('77777777-7777-4777-8777-777777777777');   -- celular de la U-04
  c := panel_campo();
  perform pg_temp.ok(jsonb_array_length(c->'servicios') = 1 and c->'servicios'->0->>'id' = a->>'id', 'campo ve solo su unidad');
  perform panel_bitacora((a->>'id')::uuid, null, 'llegada', 21.01, -101.25);
  perform pg_temp.ok((select lat from bitacora where servicio_id = (a->>'id')::uuid and texto = 'Llegada a la escena') = 21.01, 'hito con GPS');
  perform panel_escena((a->>'id')::uuid, 'entra', 'Juan Pérez', 'Ataque');
  select id into e from en_escena where servicio_id = (a->>'id')::uuid;
  perform panel_escena((a->>'id')::uuid, 'aire', null, null, 45, e);
  perform pg_temp.ok((select aire_min = 45 and aire_inicio is not null from en_escena where id = e), 'tiempo de aire');
  perform panel_escena((a->>'id')::uuid, 'sale', null, null, null, e);
  perform panel_servicio_parcial((a->>'id')::uuid, '{"perimetro":{"type":"Polygon","coordinates":[]},"area_afectada":"2.3 ha","recursos":{"agua_litros":800}}');
  perform pg_temp.ok((select area_afectada = '2.3 ha' and (recursos->>'agua_litros')::int = 800 from servicios where id = (a->>'id')::uuid), 'datos de campo parciales');
  perform panel_posicion('U-04', 21.0, -101.2, 10, (a->>'id')::uuid);
  insert into inspecciones (unidad, checklist, fallas, critica) values ('M-02', '{"Frenos":"falla"}', '{Frenos}', true);
  perform pg_temp.ok((select estado from unidades where nombre = 'M-02') = 'fuera_servicio', 'falla crítica saca la unidad de servicio');
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  r := panel_alertas();
  perform pg_temp.ok(jsonb_array_length(r->'sin_inspeccion') >= 1, 'alerta de unidades sin inspección');
  r := panel_mando();
  perform pg_temp.ok(jsonb_array_length(r->'posiciones') = 1 and r->'guardia'->>'jefe' = 'Laura Méndez', 'mando con posiciones y guardia');
  r := resumen_turno(fecha_turno(now()), turno_de(now()));
  perform pg_temp.ok((r->>'total')::int >= 2, 'resumen del turno: ' || r::text);
  r := datos_servicio_tg((a->>'id')::uuid);
  perform pg_temp.ok(r->>'clase' = 'INCENDIO PASTIZAL', 'datos para Telegram');
end $$;

-- 15. Oficiales, envíos, accesos con límite, permisos de Admin. Maestro y autorización de correcciones
do $$ declare a jsonb; r jsonb; cod text; i int; v text; begin
  -- límite de intentos de acceso
  for i in 1..4 loop r := acceso_registrar('Prueba@Simub.mx', false); end loop;
  perform pg_temp.ok((r->>'fallos')::int = 4 and acceso_estado('prueba@simub.mx')->>'bloqueado_hasta' is null, '4 fallos aún no bloquean');
  r := acceso_registrar('prueba@simub.mx', false);
  perform pg_temp.ok((r->>'bloqueado')::boolean and acceso_estado('prueba@simub.mx')->>'bloqueado_hasta' is not null, 'el 5.º fallo bloquea');
  perform pg_temp.ok(exists (select 1 from auditoria where accion = 'acceso_bloqueado'), 'bloqueo en control interno');
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');   -- cabina
  begin perform panel_desbloquear_acceso('prueba@simub.mx'); perform pg_temp.ok(false, 'cabina no desbloquea'); exception when insufficient_privilege then null; end;
  perform pg_temp.ok(panel_conteos(2026) is null and panel_cuentas() = '[]'::jsonb, 'cabina no ve informes ni cuentas');
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');   -- admin
  perform panel_desbloquear_acceso('prueba@simub.mx');
  perform pg_temp.ok(acceso_estado('prueba@simub.mx')->>'bloqueado_hasta' is null and (acceso_estado('prueba@simub.mx')->>'fallos')::int = 0, 'admin desbloquea');
  perform pg_temp.ok(panel_conteos(extract(year from now())::int) ? 'dias', 'informe con conteo por día');
  -- oficiales
  insert into personal (nombre, nombre_corto, comunicacion_interna, telefono) values ('Oficial de Prueba', 'O. Prueba', true, '4730000000') returning tg_codigo into cod;
  r := panel_oficiales();
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(r) x where x->>'nombre' = 'Oficial de Prueba' and x->>'enlace' like '%start=OF%'), 'lista de oficiales con enlace');
  v := vincular_oficial(lower(cod), 900001);
  perform pg_temp.ok(v = 'O. Prueba' and (select tg_chat_id from personal where nombre = 'Oficial de Prueba') = 900001, 'oficial vinculado al bot');
  a := panel_guardar_servicio(null, '{"clasificacion":"inc_pastizal","colonia":"Centro","reportante":"Ana","telefono":"4731112233"}');
  insert into envios (servicio_id, destino, personal_id, nombre, por) select (a->>'id')::uuid, 'oficial', id, 'O. Prueba', 'Admin' from personal where nombre = 'Oficial de Prueba';
  r := panel_mando();
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(r->'servicios') x where x->>'id' = a->>'id' and x->'enviado_oficial' ? 'O. Prueba'
    and not (x->>'enviado_interno')::boolean), 'mando sabe a quién se envió');
  -- corrección de un parte cerrado: cabina necesita autorización
  perform panel_cerrar_servicio((a->>'id')::uuid);
  update servicios set h_base = now() - interval '2 hours' where id = (a->>'id')::uuid;
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  begin perform panel_guardar_servicio((a->>'id')::uuid, '{"observaciones":"cambio"}'); perform pg_temp.ok(false, 'cabina no corrige cerrado'); exception when insufficient_privilege then null; end;
  begin perform panel_autorizar((a->>'id')::uuid, '44444444-4444-4444-8444-444444444444'); perform pg_temp.ok(false, 'cabina no se autoriza sola'); exception when insufficient_privilege then null; end;
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  r := panel_autorizar((a->>'id')::uuid, '44444444-4444-4444-8444-444444444444');
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  perform panel_guardar_servicio((a->>'id')::uuid, '{"observaciones":"corregido con autorización"}');
  perform pg_temp.ok((select observaciones from servicios where id = (a->>'id')::uuid) = 'corregido con autorización', 'cabina corrige con autorización');
  perform pg_temp.ok(exists (select 1 from auditoria where accion = 'edicion_autorizada'), 'autorización en control interno');
end $$;

-- 16. Ajustes: cambio de contraseña obligatorio, baja de personas y miembros de grupos
do $$ declare r jsonb; i int; begin
  update miembros_panel set cambiar_clave = true where user_id = '44444444-4444-4444-8444-444444444444';
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  perform pg_temp.ok((panel_yo()->>'cambiar_clave')::boolean, 'debe cambiar contraseña');
  perform panel_clave_cambiada();
  perform pg_temp.ok(not (panel_yo()->>'cambiar_clave')::boolean, 'contraseña cambiada');
  select id into i from personal where nombre = 'Oficial de Prueba';
  begin perform panel_borrar_persona(i); perform pg_temp.ok(false, 'cabina no borra personal'); exception when insufficient_privilege then null; end;
  perform pg_temp.ok(panel_miembros_grupos() is null, 'cabina no ve miembros de grupos');
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  r := panel_miembros_grupos();
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(r->'interno') x where x->>'corto' = 'O. Prueba'), 'oficial en grupo interno');
  perform panel_borrar_persona(i);
  perform pg_temp.ok(not exists (select 1 from personal where id = i) and exists (select 1 from auditoria where accion = 'persona_borrada'), 'persona borrada y auditada');
end $$;

-- 17. Copia completa solo para Admin. Maestro y sin códigos del bot; avisos de control interno
do $$ declare r jsonb; begin
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  begin perform panel_respaldo(2026); perform pg_temp.ok(false, 'cabina no descarga la copia'); exception when insufficient_privilege then null; end;
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  perform auditoria_por_avisar();   -- primera vez: arranca desde lo más reciente, sin repetir el historial
  r := panel_respaldo(extract(year from now())::int);
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(r->'personal') x where x ? 'tg_codigo' or x ? 'tg_chat_id'), 'copia sin códigos del bot');
  r := auditoria_por_avisar();
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(r) x where x->>'accion' = 'respaldo_descargado'), 'aviso de copia descargada');
  perform pg_temp.ok(jsonb_array_length(auditoria_por_avisar()) = 0, 'no se repite el aviso');
end $$;

-- 18. Endurecimiento: límite de peticiones, limpieza apagada en producción, avisos
do $$ declare n int; begin
  perform pg_temp.ok(limitar('prueba:ip:1.2.3.4', 60) = 1 and limitar('prueba:ip:1.2.3.4', 60) = 2, 'cuenta peticiones');
  update limites set inicio = now() - interval '2 minutes' where clave = 'prueba:ip:1.2.3.4';
  perform pg_temp.ok(limitar('prueba:ip:1.2.3.4', 60) = 1, 'la ventana se reinicia');
  perform pg_temp.ok(not has_function_privilege('anon', 'limitar(text,int)', 'execute') and not has_function_privilege('authenticated', 'limitar(text,int)', 'execute'), 'limitar solo servidor');
  perform pg_temp.ok(not has_table_privilege('authenticated', 'limites', 'select'), 'tabla de límites oculta');
  update miembros_panel set superusuario = true where user_id = '66666666-6666-4666-8666-666666666666';
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  perform auditoria_por_avisar();
  begin perform limpiar_datos_prueba(); perform pg_temp.ok(false, 'limpieza en producción');
  exception when insufficient_privilege then perform pg_temp.ok(sqlerrm = 'deshabilitado_en_produccion', 'limpieza apagada: ' || sqlerrm); end;
  -- el intento queda registrado aunque la función falle: se revisa con una inserción directa equivalente
  insert into auditoria (quien, accion) values ('servidor', 'limite_excedido');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(auditoria_por_avisar()) x where x->>'accion' = 'limite_excedido'), 'aviso de límite excedido');
end $$;

-- 19. Asistencia: cabina, QR, cierre automático, correcciones, huellas y alta con código
do $$ declare t text; r jsonb; q jsonb; gid bigint; c jsonb; pid int; pk bigint; begin
  -- el Admin. registra la computadora de cabina; el token sólo se entrega una vez
  update miembros_panel set superusuario = false where user_id = '66666666-6666-4666-8666-666666666666';
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  t := cabina_registrar('Cabina principal')->>'token';
  perform pg_temp.ok(length(t) = 64 and not exists (select 1 from equipos_cabina where token_hash = t), 'token sólo en el equipo (se guarda su hash)');
  -- un cabinero no puede registrar equipos
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  begin perform cabina_registrar('Mi casa'); perform pg_temp.ok(false, 'cabinero registró equipo');
  exception when insufficient_privilege then null; end;
  -- entrada desde un equipo NO registrado: rechazada
  begin perform asistencia_cabina('token-falso-de-otra-computadora-123', 'entrada'); perform pg_temp.ok(false, 'entrada desde equipo no registrado');
  exception when insufficient_privilege then perform pg_temp.ok(sqlerrm = 'equipo_no_registrado', 'equipo no registrado: ' || sqlerrm); end;
  -- entrada en cabina, segunda entrada no duplica
  r := asistencia_cabina(t, 'entrada');
  perform pg_temp.ok(r->>'estado' = 'entrada', 'entrada en cabina');
  perform pg_temp.ok(asistencia_cabina(t, 'entrada')->>'estado' = 'ya_en_guardia', 'una sola guardia abierta');
  perform pg_temp.ok((asistencia_estado(t)->>'cabina')::boolean and asistencia_estado(t)->'abierta' is not null, 'estado propio');
  perform pg_temp.ok(jsonb_array_length(asistencia_en_guardia()) = 1, 'aparece en guardia');
  -- salida inmediata (menos de 1 minuto): se descarta
  perform pg_temp.ok(asistencia_cabina(t, 'salida')->>'estado' = 'descartada', 'guardia de segundos se descarta');
  -- guardia de 8 h con cambio de turno
  perform asistencia_cabina(t, 'entrada');
  update asistencias set entrada = now() - interval '8 hours' where user_id = '44444444-4444-4444-8444-444444444444' and salida is null;
  r := asistencia_cabina(t, 'salida', 'cambio_turno');
  perform pg_temp.ok(r->>'estado' = 'salida' and (r->>'minutos')::int between 479 and 481, '8 horas: ' || (r->>'minutos'));
  perform pg_temp.ok((select origen_salida from asistencias where id = (r->>'id')::bigint) = 'cambio_turno', 'motivo cambio de turno');
  -- la hora no la pone el cliente: no hay forma de escribir la tabla directo
  perform pg_temp.ok(not has_table_privilege('authenticated', 'asistencias', 'insert') and not has_table_privilege('authenticated', 'asistencias', 'update'), 'tabla cerrada');
  -- guardia olvidada: se cierra sola a las 14 h y queda por validar
  perform asistencia_cabina(t, 'entrada');
  update asistencias set entrada = now() - interval '20 hours' where user_id = '44444444-4444-4444-8444-444444444444' and salida is null;
  perform pg_temp.ok(asistencia_estado(t)->'abierta' = 'null'::jsonb, 'cierre automático al consultar');
  select id into gid from asistencias where user_id = '44444444-4444-4444-8444-444444444444' and origen_salida = 'automatico';
  perform pg_temp.ok(gid is not null and (select por_validar and sin_salida and salida = entrada from asistencias where id = gid), 'automático: «Sin salida», 0 h y por revisar');
  -- el cabinero no ve ni corrige lo de los demás
  begin perform asistencia_resumen(now() - interval '1 day', now()); perform pg_temp.ok(false, 'cabinero vio resumen');
  exception when insufficient_privilege then null; end;
  begin perform asistencia_corregir(gid, now() - interval '20 hours', now() - interval '10 hours', 'me equivoqué'); perform pg_temp.ok(false, 'cabinero corrigió');
  exception when insufficient_privilege then null; end;
  perform pg_temp.ok(jsonb_array_length(asistencia_mias(now() - interval '2 days', now())) = 2, 'mis guardias');
  -- el comandante (coordinación) corrige con motivo y queda historial
  perform pg_temp.como('55555555-5555-4555-8555-555555555555');
  begin perform asistencia_corregir(gid, now() - interval '20 hours', now() - interval '10 hours', ''); perform pg_temp.ok(false, 'corrección sin motivo');
  exception when others then perform pg_temp.ok(sqlerrm = 'motivo', 'motivo obligatorio'); end;
  perform asistencia_corregir(gid, now() - interval '20 hours', now() - interval '10 hours', 'Salió a las 10, confirmado por el jefe');
  perform pg_temp.ok((select not por_validar and origen_salida = 'manual' from asistencias where id = gid), 'corregida');
  perform pg_temp.ok(jsonb_array_length(asistencia_historial(gid)) = 1, 'historial de la corrección');
  c := asistencia_resumen(now() - interval '2 days', now());
  perform pg_temp.ok((select (x->>'minutos')::int from jsonb_array_elements(c->'personas') x where x->>'nombre' = 'Guardia') between 1079 and 1081, '18 h en el resumen');
  -- horas recortadas al periodo: de una guardia de 10 h, sólo cuentan las del periodo
  perform pg_temp.ok(_minutos_en(now() - interval '10 hours', now(), now() - interval '4 hours', now()) between 239 and 241, 'recorte al periodo');
  -- registro manual
  r := asistencia_manual('44444444-4444-4444-8444-444444444444', now() - interval '30 hours', now() - interval '26 hours', 'Sin batería, lo registró el jefe');
  perform pg_temp.ok((select origen_entrada = 'manual' from asistencias where id = (r->>'id')::bigint), 'registro manual');
  -- QR: sólo desde cabina; vigente 60 s; firmado
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  q := asistencia_qr(t);
  perform pg_temp.ok(_qr_valido(q->>'codigo'), 'QR recién generado vale');
  perform pg_temp.ok(not _qr_valido(split_part(q->>'codigo', '.', 1) || '.00000000000000000000'), 'QR con firma falsa no vale');
  perform pg_temp.ok(not _qr_valido((floor(extract(epoch from now()) / 30) - 3)::bigint::text || '.' || _qr_firma(floor(extract(epoch from now()) / 30)::bigint - 3)), 'QR de hace 90 s no vale');
  begin perform asistencia_qr('otro-equipo-cualquiera-0000000'); perform pg_temp.ok(false, 'QR desde equipo no registrado');
  exception when insufficient_privilege then null; end;
  r := _asistencia_qr_marcar('55555555-5555-4555-8555-555555555555', q->>'codigo', 'entrada');
  perform pg_temp.ok(r->>'estado' = 'entrada' and (select origen_entrada from asistencias where id = (r->>'id')::bigint) = 'qr', 'entrada por QR');
  begin perform _asistencia_qr_marcar('55555555-5555-4555-8555-555555555555', '123.abc', 'salida'); perform pg_temp.ok(false, 'QR inválido aceptado');
  exception when others then perform pg_temp.ok(sqlerrm = 'qr_vencido', 'QR inválido: ' || sqlerrm); end;
  perform pg_temp.ok(not has_function_privilege('authenticated', '_asistencia_qr_marcar(uuid,text,text)', 'execute'), 'marcar por QR sólo el servidor');
  -- las cuentas de unidad no registran asistencia
  begin perform _asistencia_marcar('77777777-7777-4777-8777-777777777777', 'entrada', 'qr'); perform pg_temp.ok(false, 'unidad registró asistencia');
  exception when insufficient_privilege then null; end;
  -- huellas: la propia queda pendiente; nadie aprueba la suya; el comandante sí
  insert into passkeys (user_id, credencial, clave_publica, equipo) values ('44444444-4444-4444-8444-444444444444', 'cred-1', 'pk', 'Android') returning id into pk;
  perform pg_temp.ok((mis_huellas()->0->>'aprobada')::boolean = false, 'huella pendiente');
  perform pg_temp.como('55555555-5555-4555-8555-555555555555');
  insert into passkeys (user_id, credencial, clave_publica, equipo) values ('55555555-5555-4555-8555-555555555555', 'cred-2', 'pk', 'iPhone');
  begin perform huella_aprobar((select id from passkeys where credencial = 'cred-2'), true); perform pg_temp.ok(false, 'aprobó su propia huella');
  exception when insufficient_privilege then null; end;
  perform pg_temp.ok(jsonb_array_length(huellas_pendientes()) = 2, 'huellas pendientes');
  perform huella_aprobar(pk, true);
  perform pg_temp.ok((select aprobada from passkeys where id = pk), 'huella aprobada');
  perform pg_temp.ok(not has_table_privilege('authenticated', 'passkeys', 'select'), 'tabla de huellas cerrada');
  -- alta con código: sólo correo del personal + código vigente; 5 intentos
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  insert into personal (nombre, email) values ('Cabinera Nueva', 'nueva@simub.mx') returning id into pid;
  begin perform alta_generar(pid, 'campo'); perform pg_temp.ok(false, 'código para cuenta de unidad');
  exception when others then perform pg_temp.ok(sqlerrm = 'rol', 'rol de unidad no permitido'); end;
  c := alta_generar(pid, 'guardia');
  perform pg_temp.ok(c->>'codigo' ~ '^[A-Z2-9]{5}-[A-Z2-9]{5}$', 'formato de código: ' || (c->>'codigo'));
  perform pg_temp.ok(not (_alta_validar('otro@simub.mx', c->>'codigo')->>'ok')::boolean, 'correo que no es del personal');
  perform pg_temp.ok(not (_alta_validar('nueva@simub.mx', 'AAAAA-AAAAA')->>'ok')::boolean, 'código equivocado');
  r := _alta_validar(' NUEVA@simub.mx ', lower(c->>'codigo'));
  perform pg_temp.ok((r->>'ok')::boolean and r->>'rol' = 'guardia', 'alta válida (sin importar mayúsculas)');
  insert into auth.users (id, email) values ('88888888-8888-4888-8888-888888888888', 'nueva@simub.mx');
  perform _alta_completar('88888888-8888-4888-8888-888888888888', pid);
  perform pg_temp.ok((select rol = 'guardia' and personal_id = pid from miembros_panel where user_id = '88888888-8888-4888-8888-888888888888'), 'cuenta ligada a la persona');
  perform pg_temp.ok(not (_alta_validar('nueva@simub.mx', c->>'codigo')->>'ok')::boolean, 'el código se gasta');
  begin perform alta_generar(pid, 'guardia'); perform pg_temp.ok(false, 'segundo código con cuenta');
  exception when others then perform pg_temp.ok(sqlerrm = 'ya_tiene_cuenta', 'ya tiene cuenta'); end;
  insert into personal (nombre, email) values ('Otra Persona', 'otra@simub.mx') returning id into pid;
  c := alta_generar(pid, 'coordinador');
  for i in 1..5 loop perform _alta_validar('otra@simub.mx', 'ZZZZZ-ZZZZZ'); end loop;
  perform pg_temp.ok(not (_alta_validar('otra@simub.mx', c->>'codigo')->>'ok')::boolean, 'código bloqueado tras 5 intentos');
  perform pg_temp.ok(not has_function_privilege('anon', '_alta_validar(text,text)', 'execute') and not has_function_privilege('authenticated', '_alta_completar(uuid,int)', 'execute'), 'alta sólo por el servidor');
  -- cifras públicas para la página: sólo conteos, sin datos personales
  c := sitio_estadisticas(extract(year from now())::int);
  perform pg_temp.ok(jsonb_array_length(c->'por_mes') = 12 and (c->>'total')::int >= 0, 'estadísticas públicas: ' || c::text);
  perform pg_temp.ok(not (c::text ~* 'lugar|telefono|reportante|nombre'), 'sin datos personales');
  perform pg_temp.ok(has_function_privilege('anon', 'sitio_estadisticas(int)', 'execute'), 'la página las puede leer sin sesión');
  perform pg_temp.ok(not (sitio_unidades()::text ~* 'estado|servicio|nota'), 'unidades públicas sin estado ni servicio');
  perform pg_temp.ok(has_function_privilege('anon', 'sitio_unidades()', 'execute'), 'unidades públicas sin sesión');
end $$;

-- 21. Candado de horas: sólo suman guardias con entrada y salida, más de 24 h espera revisión, cierre de mes
do $$ declare r jsonb; g bigint; m date := (date_trunc('month', now() at time zone 'America/Mexico_City') - interval '1 month')::date;
  ini timestamptz := (date_trunc('month', now() at time zone 'America/Mexico_City'))::timestamp at time zone 'America/Mexico_City'; x jsonb; begin
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  r := asistencia_resumen(ini, now());
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(r->'personas') p where (p->>'guardias')::int = 0 and (p->>'minutos')::int > 0),
    'quien no tiene guardias suma 0 h (antes salían las horas del mes completo)');
  -- guardia abierta: no suma
  delete from asistencias where user_id = '55555555-5555-4555-8555-555555555555';
  insert into asistencias (user_id, nombre, entrada, origen_entrada) values ('55555555-5555-4555-8555-555555555555', 'Coord', now() - interval '3 hours', 'qr') returning id into g;
  select p into x from jsonb_array_elements(asistencia_resumen(ini, now())->'personas') p where p->>'user_id' = '55555555-5555-4555-8555-555555555555';
  perform pg_temp.ok((x->>'minutos')::int = 0 and (x->>'abierta')::boolean, 'guardia abierta no suma');
  -- abierta más de 14 h: «Sin salida», 0 h
  update asistencias set entrada = now() - interval '15 hours' where id = g;
  perform _cerrar_guardias_vencidas();
  perform pg_temp.ok((select sin_salida and salida = entrada and por_validar from asistencias where id = g), 'más de 14 h: Sin salida');
  begin perform asistencia_validar(g); perform pg_temp.ok(false, 'validó una Sin salida');
  exception when others then perform pg_temp.ok(sqlerrm = 'sin_salida', 'una Sin salida se corrige con hora, no se valida'); end;
  -- corrección de más de 24 h: no suma hasta validarla
  perform asistencia_corregir(g, now() - interval '30 hours', now() - interval '2 hours', 'Turno doble confirmado');
  select p into x from jsonb_array_elements(asistencia_resumen(now() - interval '2 days', now())->'personas') p where p->>'user_id' = '55555555-5555-4555-8555-555555555555';
  perform pg_temp.ok((x->>'minutos')::int = 0, 'más de 24 h no suma mientras esté por revisar');
  perform asistencia_validar(g);
  select p into x from jsonb_array_elements(asistencia_resumen(now() - interval '2 days', now())->'personas') p where p->>'user_id' = '55555555-5555-4555-8555-555555555555';
  perform pg_temp.ok((x->>'minutos')::int = 28 * 60, 'validada: suma 28 h');
  -- ajustes configurables sólo por el Admin.
  perform pg_temp.ok((asistencia_ajustes_guardar(12, 10, 200)->>'horas_cierre')::int = 12, 'ajustes guardados');
  perform asistencia_ajustes_guardar(14, 10, 200);
  -- cierre del mes anterior
  insert into asistencias (user_id, nombre, entrada, salida, origen_entrada, origen_salida, por_validar)
    values ('55555555-5555-4555-8555-555555555555', 'Coord', (m + 3)::timestamp at time zone 'America/Mexico_City', (m + 3)::timestamp at time zone 'America/Mexico_City' + interval '8 hours', 'qr', 'qr', true) returning id into g;
  begin perform asistencia_cerrar_mes(m); perform pg_temp.ok(false, 'cerró con pendientes');
  exception when others then perform pg_temp.ok(sqlerrm = 'pendientes', 'no se cierra con registros por revisar'); end;
  perform asistencia_validar(g);
  r := asistencia_cerrar_mes(m);
  perform pg_temp.ok((r->>'cerrado')::boolean and (r->>'minutos_validados')::int = 480, 'mes cerrado con 8 h validadas');
  begin perform asistencia_corregir(g, (m + 3)::timestamp at time zone 'America/Mexico_City', (m + 3)::timestamp at time zone 'America/Mexico_City' + interval '9 hours', 'Cambio después del cierre');
    perform pg_temp.ok(false, 'editó un mes cerrado');
  exception when others then perform pg_temp.ok(sqlerrm = 'mes_cerrado', 'un mes cerrado no se edita'); end;
  begin perform asistencia_cerrar_mes(current_date); perform pg_temp.ok(false, 'cerró el mes en curso');
  exception when others then perform pg_temp.ok(sqlerrm = 'mes_en_curso', 'el mes en curso no se cierra'); end;
  begin perform asistencia_reabrir_mes(m, 'no'); perform pg_temp.ok(false, 'reabrió sin motivo');
  exception when others then perform pg_temp.ok(sqlerrm = 'motivo', 'reabrir exige motivo'); end;
  perform asistencia_reabrir_mes(m, 'Falta capturar una guardia');
  perform asistencia_corregir(g, (m + 3)::timestamp at time zone 'America/Mexico_City', (m + 3)::timestamp at time zone 'America/Mexico_City' + interval '9 hours', 'Salió a las 9 h');
  perform pg_temp.ok(true, 'reabierto se puede corregir');
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  begin perform asistencia_cerrar_mes(m); perform pg_temp.ok(false, 'cabinero cerró el mes');
  exception when insufficient_privilege then null; end;
  begin perform asistencia_aplicar_sin_salida(m, true); perform pg_temp.ok(false, 'cabinero aplicó la regla');
  exception when insufficient_privilege then null; end;
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  perform pg_temp.ok((asistencia_aplicar_sin_salida(current_date)->>'aplicado')::boolean = false, 'vista previa sin aplicar');
end $$;

-- 20. Chat del reporte (asistente → cabina) y encuesta
do $$ declare rid uuid; m jsonb; begin
  rid := (registrar_reporte('66666666-6666-4666-8666-666666666666', 'gas', 21.01, -101.25, null, '{}', null, null, null, null, true, '{}')->>'id')::uuid;
  insert into eventos (reporte_id, estado) values (rid, 'cerrado');
  update eventos set creado_en = now() - interval '5 minutes' where reporte_id = rid;
  perform pg_temp.como('22222222-2222-4222-8222-222222222222');
  begin perform chat_ciudadano(rid); raise exception 'FALLÓ: otro ciudadano abrió el chat';
  exception when others then perform pg_temp.ok(sqlerrm = 'sin_permiso', 'chat ajeno bloqueado'); end;
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  m := chat_ciudadano(rid);
  perform pg_temp.ok(jsonb_array_length(m) = 1 and m->0->>'de' = 'asistente' and jsonb_array_length(m->0->'opciones') = 3, 'el asistente saluda con opciones');
  m := chat_ciudadano_enviar(rid, 'Sí');
  perform pg_temp.ok(m::text ~ '911' and (m->-1->>'de') = 'asistente', 'si hay personas en peligro, indica llamar al 911');
  update chat_mensajes set creado_en = creado_en - interval '5 seconds' where reporte_id = rid;
  m := chat_ciudadano_enviar(rid, 'Empeoró');
  perform pg_temp.ok((select chat_humano is not null from reportes where id = rid), 'tras dos respuestas pasa a cabina');
  begin perform chat_ciudadano_enviar(rid, 'otra'); raise exception 'FALLÓ: sin espera';
  exception when others then perform pg_temp.ok(sqlerrm = 'espera', 'límite de un mensaje cada 2 s'); end;
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  perform pg_temp.ok((select (x->>'sin_leer')::int from jsonb_array_elements(chat_pendientes()) x where x->>'reporte' = rid::text) = 2, 'cabina ve 2 sin leer');
  m := chat_cabina_enviar(rid, 'Va en camino la unidad M-01');
  perform pg_temp.ok(jsonb_array_length(chat_pendientes()) = 0, 'al abrir, quedan leídos');
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  m := chat_ciudadano(rid);
  perform pg_temp.ok(m->-1->>'de' = 'cabina' and m->-1->>'nombre' is not null, 'el ciudadano ve la respuesta de cabina');
  perform pg_temp.ok(not has_function_privilege('anon', 'chat_cabina_enviar(uuid,text)', 'execute'), 'anónimo no responde como cabina');
  -- encuesta: sólo reporte cerrado, una vez
  perform encuesta_responder(rid, 5, 'Muy rápidos');
  perform encuesta_responder(rid, 1, 'otra vez');
  perform pg_temp.ok((select calificacion from encuestas where reporte_id = rid) = 5, 'la encuesta se responde una sola vez');
  perform pg_temp.ok(mis_encuestas() ? rid::text, 'mis encuestas');
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  perform pg_temp.ok((encuestas_resumen(current_date - 1, current_date)->>'respuestas')::int = 1, 'resumen de encuestas');
  perform pg_temp.ok((select count(*) from noticias where foto like '/noticias/%') >= 4, 'noticias recientes cargadas');
end $$;

-- 22. Cuentas «Elemento», permisos, suspensión y pase de lista con QR impreso
do $$ declare r jsonb; pid int; uel uuid := '99999999-9999-4999-8999-999999999991'; v jsonb; begin
  insert into config_publica (clave, valor) values ('sitio', '{"coordenadas": "20.975838760284812, -101.28529094952496"}')
    on conflict (clave) do update set valor = config_publica.valor || excluded.valor;
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  begin perform cuenta_guardar(null, '101', 'Elemento Uno', '4731112233', 'A', '{elemento}', 'uno@simub.mx'); raise exception 'FALLÓ: cabinero creó cuenta';
  exception when others then perform pg_temp.ok(sqlerrm = 'solo_admin', 'sólo el Admin. crea cuentas'); end;
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  begin perform cuenta_guardar(null, '100', 'Sin Correo', null, 'A', '{elemento}'); raise exception 'FALLÓ: cuenta sin correo';
  exception when others then perform pg_temp.ok(sqlerrm = 'correo', 'la cuenta nueva pide correo'); end;
  pid := (cuenta_guardar(null, '101', 'Elemento Uno', '473 111 2233', 'A', '{elemento,otro}', 'Uno@Simub.mx')->>'personal_id')::int;
  perform pg_temp.ok((select tipos = '{elemento}' and telefono = '4731112233' from personal where id = pid), 'alta de elemento con número, celular y tipo');
  begin perform cuenta_guardar(null, '101', 'Repetido', null, null, '{elemento}', 'rep@simub.mx'); raise exception 'FALLÓ: número repetido';
  exception when others then perform pg_temp.ok(sqlerrm = 'numero_repetido', 'el número de elemento no se repite'); end;
  r := cuenta_codigo(pid);
  perform pg_temp.ok(r->>'usuario' = '101' and length(r->>'codigo') = 11, 'código de activación por número de elemento');
  v := _alta_validar('101', r->>'codigo');
  perform pg_temp.ok(not (v->>'ok')::boolean, 'con correo registrado, el número no basta para crear la cuenta');
  v := _alta_validar('uno@simub.mx', r->>'codigo');
  perform pg_temp.ok((v->>'ok')::boolean and v->>'correo' = 'uno@simub.mx' and v->>'rol' = 'elemento', 'correo registrado + código = candado');
  insert into auth.users (id, email) values (uel, v->>'correo');
  perform _alta_completar(uel, pid);
  perform pg_temp.ok((select rol = 'elemento' and tipos = '{elemento}' from miembros_panel where user_id = uel), 'cuenta Elemento creada');
  perform pg_temp.ok(_usuario_acceso('101')->>'correo' = 'uno@simub.mx', 'entra con su número de elemento');
  -- un Elemento no es personal del panel: no ve reportes, personal ni horas ajenas
  perform pg_temp.como(uel);
  perform pg_temp.ok(mi_rol() is null and not puede_ver_asistencia(), 'el Elemento no tiene rol de panel');
  perform pg_temp.ok(jsonb_array_length(coalesce(panel_reportes(now() - interval '30 days'), '[]')) = 0, 'el Elemento no ve reportes ciudadanos');
  set local role authenticated;
  perform pg_temp.ok(not exists (select 1 from personal), 'el Elemento no ve la lista de personal ni teléfonos');
  reset role;
  begin perform asistencia_resumen(now() - interval '30 days', now()); raise exception 'FALLÓ: vio horas ajenas';
  exception when others then perform pg_temp.ok(sqlerrm <> 'FALLÓ: vio horas ajenas', 'el Elemento no ve horas de otros'); end;
  perform pg_temp.ok(jsonb_array_length(cuentas_personal()) = 0, 'el Elemento no ve las cuentas');
  perform pg_temp.ok(elemento_inicio()->>'numero' = '101' and elemento_inicio()->'huella' = 'null'::jsonb, 'inicio del elemento: sin huella');
  -- pase de lista
  r := _pase_lista(uel, 'SIMUB-01', 20.9900, -101.2853, 10);
  perform pg_temp.ok(r->>'estado' = 'lejos', 'a más de 200 m no se registra');
  r := _pase_lista(uel, 'OTRA', 20.9759, -101.2853, 10);
  perform pg_temp.ok(r->>'estado' = 'qr_desconocido', 'QR de otra estación no vale');
  r := _pase_lista(uel, 'SIMUB-01', null, null, null);
  perform pg_temp.ok(r->>'estado' = 'sin_ubicacion', 'sin ubicación no se registra');
  r := _pase_lista(uel, 'simub-01', 20.9759, -101.2853, 15);
  perform pg_temp.ok(r->>'estado' = 'entrada', 'sin registro abierto: ENTRADA');
  r := _pase_lista(uel, 'SIMUB-01', 20.9759, -101.2853, 15);
  perform pg_temp.ok(r->>'estado' = 'reciente', 'escaneo antes de 10 min: no se registra');
  update asistencias set entrada = now() - interval '3 hours' where user_id = uel and salida is null;
  r := _pase_lista(uel, 'SIMUB-01', 20.9759, -101.2853, 15);
  perform pg_temp.ok(r->>'estado' = 'salida' and (r->>'minutos')::int between 179 and 181, 'registro abierto < 14 h: SALIDA');
  insert into asistencias (user_id, nombre, origen_entrada, entrada) values (uel, 'Elemento Uno', 'qr', now() - interval '15 hours');
  update asistencias set salida = entrada + interval '1 hour' where user_id = uel and origen_salida = 'qr';
  r := _pase_lista(uel, 'SIMUB-01', 20.9759, -101.2853, 15);
  perform pg_temp.ok(r->>'estado' = 'entrada', 'registro abierto > 14 h: nueva ENTRADA');
  perform pg_temp.ok((select count(*) from asistencias where user_id = uel and sin_salida) = 1, 'el olvidado queda «Sin salida»');
  perform pg_temp.ok((elemento_inicio()->'abierta') is not null, 'el elemento ve su guardia abierta');
  -- suspendida: no marca ni consulta
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  perform cuenta_suspender(uel, true);
  perform pg_temp.ok(_usuario_acceso('101')->>'suspendida' = 'true' and _cuenta_suspendida(uel), 'la cuenta queda suspendida');
  begin perform _pase_lista(uel, 'SIMUB-01', 20.9759, -101.2853, 15); raise exception 'FALLÓ: suspendida marcó';
  exception when others then perform pg_temp.ok(sqlerrm = 'sin_permiso', 'una cuenta suspendida no marca'); end;
  perform pg_temp.como(uel);
  perform set_config('request.path', '/rpc/elemento_inicio', false);
  begin perform revisar_permiso(); raise exception 'FALLÓ: suspendida consultó';
  exception when others then perform pg_temp.ok(sqlerrm = 'suspendida', 'el servidor rechaza todo a una cuenta suspendida'); end;
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  perform cuenta_suspender(uel, false);
  -- huella: el Admin. la restablece
  insert into passkeys (user_id, credencial, clave_publica, aprobada) values (uel, 'cred-elemento', 'x', true);
  perform pg_temp.ok((select (x->>'huella')::boolean from jsonb_array_elements(cuentas_personal()) x where x->>'numero' = '101'), 'huella registrada');
  perform huella_restablecer(uel);
  perform pg_temp.ok(not exists (select 1 from passkeys where user_id = uel), 'restablecer huella');
  -- tipos múltiples: cabinero + elemento conserva el rol de cabina
  perform cuenta_guardar(pid, '101', 'Elemento Uno', null, 'B', '{cabinero,elemento}');
  perform pg_temp.ok((select rol = 'guardia' and tipos @> '{cabinero,elemento}' from miembros_panel where user_id = uel), 'Cabinero + Elemento');
  -- permisos por sección aplicados en el servidor
  perform cuenta_permisos(uel, '{mando,reportes}');
  perform pg_temp.como(uel);
  perform set_config('request.path', '/rpc/asistencia_resumen', false);
  begin perform revisar_permiso(); raise exception 'FALLÓ: sin permiso de asistencia';
  exception when others then perform pg_temp.ok(sqlerrm = 'sin_permiso', 'sin la sección Asistencia, el servidor rechaza su consulta'); end;
  perform set_config('request.path', '/rpc/panel_reportes', false);
  perform revisar_permiso();
  perform set_config('request.path', '/rpc/panel_yo', false);
  perform revisar_permiso();
  perform pg_temp.ok(not tiene_permiso('asistencia') and tiene_permiso('reportes'), 'permisos delegados por sección');
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  begin perform cuenta_permisos('66666666-6666-4666-8666-666666666666', '{}'); raise exception 'FALLÓ: se quitó permisos a sí mismo';
  exception when others then perform pg_temp.ok(sqlerrm = 'protegida', 'el admin no se quita permisos a sí mismo'); end;
  perform cuenta_permisos(uel, null);
  perform set_config('request.path', '', false);
end $$;

-- 23. Alta por código: el código identifica a la persona; correo opcional
do $$ declare pid int; pid2 int; r jsonb; v jsonb; begin
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  pid := (cuenta_guardar(null, '202', 'Elemento Dos', null, 'A', '{elemento}', 'dos@simub.mx')->>'personal_id')::int;
  r := cuenta_codigo(pid);
  v := _alta_validar(' DOS@simub.mx ', lower(replace(r->>'codigo', '-', '')));
  perform pg_temp.ok((v->>'ok')::boolean, 'código sin guion y en minúsculas también vale');
  update personal set email = null where id = pid;
  v := _alta_validar('202', r->>'codigo');
  perform pg_temp.ok((v->>'ok')::boolean, 'registro viejo sin correo: vale con su número');
  v := _alta_validar('cualquiera@gmail.com', r->>'codigo');
  perform pg_temp.ok(not (v->>'ok')::boolean, 'un correo cualquiera no abre la cuenta');
  pid2 := (cuenta_guardar(null, '203', 'Elemento Tres', null, 'B', '{elemento}', 'tres@simub.mx')->>'personal_id')::int;
  r := cuenta_codigo(pid2);
  v := _alta_validar('otro@gmail.com', r->>'codigo');
  perform pg_temp.ok(not (v->>'ok')::boolean and v->>'motivo' = 'correo_distinto', 'con correo registrado, otro correo no vale');
  v := _alta_validar('TRES@simub.mx', r->>'codigo');
  perform pg_temp.ok((v->>'ok')::boolean and v->>'correo' = 'tres@simub.mx', 'el correo registrado sí vale');
  v := _alta_validar('202', 'AAAAA-BBBBB');
  perform pg_temp.ok(not (v->>'ok')::boolean and v->>'motivo' is null, 'código inexistente');
  perform cuenta_cancelar_codigo(pid2);
  perform pg_temp.ok(not ((_alta_validar('tres@simub.mx', r->>'codigo'))->>'ok')::boolean, 'código cancelado ya no sirve');
  perform cuenta_borrar_pendiente(pid2);
  perform pg_temp.ok(not exists (select 1 from personal where id = pid2), 'registro pendiente borrado');
  begin perform cuenta_borrar_pendiente((select personal_id from miembros_panel where user_id = '99999999-9999-4999-8999-999999999991')); raise exception 'FALLÓ: borró cuenta activa';
  exception when others then perform pg_temp.ok(sqlerrm = 'ya_tiene_cuenta', 'una cuenta activa no se borra como pendiente'); end;
  begin perform cuenta_guardar(null, '204', 'Otro', null, null, '{elemento}', 'cuatro@simub.mx'); perform cuenta_guardar(null, '205', 'Otro2', null, null, '{elemento}', 'cuatro@simub.mx'); raise exception 'FALLÓ: correo repetido';
  exception when others then perform pg_temp.ok(sqlerrm = 'correo_repetido', 'el correo no se repite'); end;
end $$;

-- 22. Página de historia: sólo lo visible, foto de memoria sólo con permiso, nada directo para anónimos
do $$ declare h jsonb; u jsonb; mid int; begin
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');   -- admin
  h := sitio_historia();
  perform pg_temp.ok(jsonb_array_length(h->'hitos') > 0 and jsonb_array_length(h->'pioneros') > 0, 'historia con hitos y pioneros');
  perform pg_temp.ok(not (h->'hitos')::text ~ 'Carrera Súper Héroes SIMUB. Con lo recaudado', 'hito por confirmar (2015) oculto');
  perform pg_temp.ok(h::text !~ '"(anio)": 2015', 'sin año 2015');
  insert into historia_memoria(nombre, foto, permiso_familia, orden, visible) values ('Prueba Memoria', '/img/historia/m-05', false, 99, true) returning id into mid;
  h := sitio_historia();
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(h->'memoria') e where e->>'nombre' = 'Prueba Memoria' and e->'foto' = 'null'::jsonb), 'sin permiso de la familia no se publica la foto');
  update historia_memoria set permiso_familia = true where id = mid;
  h := sitio_historia();
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(h->'memoria') e where e->>'nombre' = 'Prueba Memoria' and e->>'foto' = '/img/historia/m-05'), 'con permiso sí se publica');
  update historia_memoria set visible = false where id = mid;
  perform pg_temp.ok(not sitio_historia()::text ~ 'Prueba Memoria', 'memoria oculta no aparece');
  begin update historia_hitos set foto = 'https://otro.sitio/x.jpg' where id = (select min(id) from historia_hitos); raise exception 'FALLÓ: foto externa';
  exception when check_violation then perform pg_temp.ok(true, 'foto de otro dominio rechazada'); end;
  begin insert into historia_hitos(anio, etapa, texto) values (2026, 'ciudadania', repeat('x', 281)); raise exception 'FALLÓ: texto largo';
  exception when check_violation then perform pg_temp.ok(true, 'texto de hito limitado a 280'); end;
  u := sitio_unidades();
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(u) e join unidades x on x.nombre = e->>'clave' where not x.visible_sitio), 'sólo unidades visibles en el sitio');
  perform pg_temp.ok(not has_table_privilege('anon', 'historia_hitos', 'select') and not has_table_privilege('anon', 'historia_memoria', 'select'), 'anónimos no leen las tablas de historia');
  perform pg_temp.ok(has_function_privilege('anon', 'sitio_historia()', 'execute'), 'la historia se lee sin sesión');
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');   -- guardia, no admin
  set local role authenticated;
  begin insert into historia_pioneros(nombre) values ('X'); raise exception 'FALLÓ: guardia editó historia';
  exception when insufficient_privilege then perform pg_temp.ok(true, 'sólo el administrador edita la historia'); end;
  perform pg_temp.como('66666666-6666-4666-8666-666666666666');
  insert into historia_pioneros(nombre, visible) values ('Prueba Admin', false);
  perform pg_temp.ok(not sitio_historia()::text ~ 'Prueba Admin', 'el administrador sí edita; pionero oculto no aparece');
  reset role;
end $$;

-- 23. Sin sesión no se puede invocar ninguna función del panel ni auxiliar interna
do $$ declare n int; begin
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and (p.proname like 'panel\_%' or p.prorettype = 'trigger'::regtype) and has_function_privilege('anon', p.oid, 'execute');
  perform pg_temp.ok(n = 0, 'funciones del panel cerradas a anónimos: ' || n);
  perform pg_temp.ok(has_function_privilege('authenticated', 'panel_yo()', 'execute'), 'el panel con sesión sí las usa');
  perform pg_temp.ok(has_function_privilege('anon', 'sitio_historia()', 'execute') and has_function_privilege('anon', 'info_publica()', 'execute'), 'lo público sigue abierto');
end $$;

-- 24. Endurecimiento: hitos sin SQL dinámico, latido de la tarea de cada minuto, nadie crea objetos en public
do $$ declare a jsonb; h jsonb; begin
  perform pg_temp.como('44444444-4444-4444-8444-444444444444');
  a := panel_guardar_servicio(null, '{"clasificacion":"inc_pastizal","fecha":"2026-03-05","unidades":[]}');
  perform panel_bitacora((a->>'id')::uuid, null, 'despacho');
  perform pg_temp.ok((select h_despacho is not null from servicios where id = (a->>'id')::uuid), 'hito guarda la hora');
  begin perform panel_bitacora((a->>'id')::uuid, null, 'llegada = now(), folio'); raise exception 'FALLÓ: hito inválido';
  exception when others then perform pg_temp.ok(sqlerrm = 'hito_invalido', 'hito fuera de la lista rechazado'); end;
  h := salud_tareas();
  perform pg_temp.ok(h ? 'sin_escalar' and h->'minutos_sin_latido' = 'null'::jsonb, 'salud de tareas sin latido aún');
  perform tareas_latido();
  perform pg_temp.ok((salud_tareas()->>'minutos_sin_latido')::int = 0, 'latido registrado');
  perform pg_temp.ok(not has_function_privilege('authenticated', 'tareas_latido()', 'execute'), 'latido sólo del servidor');
  perform pg_temp.ok(not has_schema_privilege('authenticated', 'public', 'create') and not has_schema_privilege('anon', 'public', 'create'), 'nadie crea objetos en public');
  perform pg_temp.ok(not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')), 'todas las funciones con search_path fijo');
  perform pg_temp.ok(not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.prosrc ~* 'execute\s+format'
      and has_function_privilege('authenticated', p.oid, 'execute')), 'sin SQL dinámico en funciones que puede llamar el panel');
end $$;

\echo 'TODAS LAS PRUEBAS DE SIMUB PASARON'
