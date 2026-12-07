-- Chat del reporte (asistente automático primero, después una persona de cabina), encuesta de atención
-- y noticias recientes publicadas por la corporación.

-- ================================================================ chat
alter table reportes add column if not exists chat_humano timestamptz;   -- cuándo el asistente pasó el chat a cabina

create table if not exists chat_mensajes (
  id         bigserial primary key,
  reporte_id uuid not null references reportes(id) on delete cascade,
  de         text not null check (de in ('ciudadano', 'asistente', 'cabina')),
  texto      text not null check (length(texto) between 1 and 600),
  opciones   jsonb,                                   -- respuestas rápidas que ofrece el asistente
  autor      uuid,                                    -- quién de cabina respondió
  nombre     text,                                    -- nombre visible de quien respondió en cabina
  creado_en  timestamptz not null default now(),
  leido_en   timestamptz                              -- cuándo lo vio cabina (sólo mensajes del ciudadano)
);
create index if not exists chat_mensajes_rep on chat_mensajes (reporte_id, id);
alter table chat_mensajes enable row level security;
revoke all on chat_mensajes from anon, authenticated;

-- Preguntas del asistente, en orden. La última pasa el chat a cabina.
create or replace function _chat_asistente(p_reporte uuid, p_paso int, p_respuesta text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if p_paso = 0 then
    insert into chat_mensajes (reporte_id, de, texto, opciones) values (p_reporte, 'asistente',
      'Hola. Soy el asistente de SIMUB y voy a reunir algunos datos para la cabina. ¿Hay personas en peligro en este momento?',
      '["Sí", "No", "No sé"]');
  elsif p_paso = 1 then
    if p_respuesta = 'Sí' then
      insert into chat_mensajes (reporte_id, de, texto) values (p_reporte, 'asistente',
        'Si hay personas en peligro, llama al 911 ahora; es el medio más rápido. Este chat sigue abierto para la cabina.');
    end if;
    insert into chat_mensajes (reporte_id, de, texto, opciones) values (p_reporte, 'asistente',
      '¿Cómo está la situación desde que enviaste el reporte?', '["Sigue igual", "Empeoró", "Ya terminó"]');
  elsif p_paso = 2 then
    update reportes set chat_humano = now() where id = p_reporte and chat_humano is null;
    insert into chat_mensajes (reporte_id, de, texto) values (p_reporte, 'asistente',
      'Gracias. Ya pasé tu chat a la cabina de SIMUB; una persona te responderá aquí. Puedes escribir lo que necesites agregar.');
  end if;
end $$;
revoke execute on function _chat_asistente(uuid, int, text) from public, anon, authenticated;

/** El ciudadano abre el chat de su reporte: si está vacío, el asistente saluda. Devuelve los mensajes. */
create or replace function chat_ciudadano(p_reporte uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from reportes where id = p_reporte and autor = auth.uid()) then
    raise exception 'sin_permiso' using errcode = '42501';
  end if;
  if not exists (select 1 from chat_mensajes where reporte_id = p_reporte) then perform _chat_asistente(p_reporte, 0, null); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'de', de, 'texto', texto, 'opciones', opciones,
            'nombre', case when de = 'cabina' then coalesce(nombre, 'Cabina SIMUB') end, 'en', creado_en) order by id), '[]')
          from chat_mensajes where reporte_id = p_reporte);
end $$;

/** El ciudadano escribe. Límite: 60 mensajes por reporte y uno cada 2 segundos. */
create or replace function chat_ciudadano_enviar(p_reporte uuid, p_texto text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_txt text := left(btrim(coalesce(p_texto, '')), 600); v_n int; v_ult timestamptz; v_humano timestamptz;
begin
  select chat_humano into v_humano from reportes where id = p_reporte and autor = auth.uid();
  if not found then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if v_txt = '' then raise exception 'vacio' using errcode = '22023'; end if;
  select count(*), max(creado_en) into v_n, v_ult from chat_mensajes where reporte_id = p_reporte and de = 'ciudadano';
  if v_n >= 60 then raise exception 'limite' using errcode = '54000'; end if;
  if v_ult > now() - interval '2 seconds' then raise exception 'espera' using errcode = '54000'; end if;
  insert into chat_mensajes (reporte_id, de, texto) values (p_reporte, 'ciudadano', v_txt);
  if v_humano is null then perform _chat_asistente(p_reporte, v_n + 1, v_txt); end if;
  return chat_ciudadano(p_reporte);
end $$;
grant execute on function chat_ciudadano(uuid), chat_ciudadano_enviar(uuid, text) to authenticated;

/** Cabina: mensajes de un reporte (marca como leídos los del ciudadano). */
create or replace function chat_cabina(p_reporte uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if mi_rol() is null then raise exception 'sin_permiso' using errcode = '42501'; end if;
  update chat_mensajes set leido_en = now() where reporte_id = p_reporte and de = 'ciudadano' and leido_en is null;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'de', de, 'texto', texto, 'nombre', nombre, 'en', creado_en) order by id), '[]')
          from chat_mensajes where reporte_id = p_reporte);
end $$;
create or replace function chat_cabina_enviar(p_reporte uuid, p_texto text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare v_txt text := left(btrim(coalesce(p_texto, '')), 600);
begin
  if mi_rol() is null or mi_rol() = 'campo' then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if v_txt = '' then raise exception 'vacio' using errcode = '22023'; end if;
  if not exists (select 1 from reportes where id = p_reporte) then raise exception 'no_existe' using errcode = 'P0002'; end if;
  update reportes set chat_humano = coalesce(chat_humano, now()) where id = p_reporte;
  insert into chat_mensajes (reporte_id, de, texto, autor, nombre) values (p_reporte, 'cabina', v_txt, auth.uid(), quien_soy());
  return chat_cabina(p_reporte);
end $$;
/** Cabina: reportes con mensajes del ciudadano sin leer (para el aviso en el panel). */
create or replace function chat_pendientes() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select case when mi_rol() is null then '[]'::jsonb else coalesce((select jsonb_agg(jsonb_build_object('reporte', r.id, 'folio', r.folio, 'sin_leer', c.n, 'ultimo', c.ult) order by c.ult desc)
    from (select reporte_id, count(*) n, max(creado_en) ult from chat_mensajes where de = 'ciudadano' and leido_en is null group by reporte_id) c
    join reportes r on r.id = c.reporte_id), '[]') end
$$;
revoke execute on function chat_cabina(uuid), chat_cabina_enviar(uuid, text), chat_pendientes() from public, anon;
grant execute on function chat_cabina(uuid), chat_cabina_enviar(uuid, text), chat_pendientes() to authenticated;

-- ================================================================ encuesta
create table if not exists encuestas (
  reporte_id   uuid primary key references reportes(id) on delete cascade,
  calificacion smallint not null check (calificacion between 1 and 5),
  comentario   text check (length(comentario) <= 400),
  creada_en    timestamptz not null default now()
);
alter table encuestas enable row level security;
revoke all on encuestas from anon, authenticated;

/** El ciudadano califica su reporte una sola vez, cuando ya está cerrado. */
create or replace function encuesta_responder(p_reporte uuid, p_calificacion int, p_comentario text default null) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from reportes where id = p_reporte and autor = auth.uid()) then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if not exists (select 1 from eventos where reporte_id = p_reporte and estado = 'cerrado') then raise exception 'no_cerrado' using errcode = '22023'; end if;
  if p_calificacion not between 1 and 5 then raise exception 'calificacion' using errcode = '22023'; end if;
  insert into encuestas (reporte_id, calificacion, comentario) values (p_reporte, p_calificacion, nullif(left(btrim(coalesce(p_comentario, '')), 400), ''))
  on conflict (reporte_id) do nothing;
end $$;
create or replace function mis_encuestas() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(e.reporte_id), '[]') from encuestas e join reportes r on r.id = e.reporte_id where r.autor = auth.uid()
$$;
grant execute on function encuesta_responder(uuid, int, text), mis_encuestas() to authenticated;

/** Panel: calificación de un reporte y resumen del periodo. */
create or replace function encuesta_de(p_reporte uuid) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select case when mi_rol() is null then null else
    (select jsonb_build_object('calificacion', calificacion, 'comentario', comentario, 'en', creada_en) from encuestas where reporte_id = p_reporte) end
$$;
create or replace function encuestas_resumen(p_desde date, p_hasta date) returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select case when mi_rol() is null then null else (select jsonb_build_object('respuestas', count(*), 'promedio', round(avg(calificacion), 2),
    'por_estrella', jsonb_build_array(count(*) filter (where calificacion = 1), count(*) filter (where calificacion = 2), count(*) filter (where calificacion = 3),
                                      count(*) filter (where calificacion = 4), count(*) filter (where calificacion = 5)))
    from encuestas where creada_en >= p_desde and creada_en < p_hasta + 1) end
$$;
revoke execute on function encuesta_de(uuid), encuestas_resumen(date, date) from public, anon;
grant execute on function encuesta_de(uuid), encuestas_resumen(date, date) to authenticated;

-- ================================================================ noticias recientes
-- Las fotos se sirven desde la propia app (/noticias/…); el campo foto admite una ruta que empieza con «/».
-- avisada_en = now(): son noticias pasadas, no se manda aviso a los teléfonos.
insert into noticias (categoria, titulo, texto, foto, destacada, autor, publicada_en, avisada_en)
select v.*, now() from (values
  ('evento', 'Desfile conmemorativo del 20 de noviembre',
   'Elementos de Bomberos SIMUB Voluntarios participaron en el tradicional desfile por las calles de Guanajuato, en conmemoración del Aniversario de la Revolución Mexicana. Agradecemos el cariño y el respaldo de la ciudadanía que nos acompaña en cada paso.',
   '/noticias/desfile-2026.jpg', true, 'SIMUB', timestamptz '2026-11-16 20:21-06'),
  ('evento', 'Graduación de la Academia SIMUB 2026',
   'La graduación de la Academia SIMUB 2026 marca el cierre de una etapa de formación y el inicio de nuevas responsabilidades. A todas y todos los graduados, ¡muchas felicidades por este importante paso!',
   '/noticias/graduacion-2026.jpg', false, 'SIMUB', timestamptz '2026-11-15 21:00-06'),
  ('evento', 'Altar de muertos en la estación',
   'Te compartimos el altar de muertos de Bomberos SIMUB Voluntarios. Míralo en nuestro Facebook: https://www.facebook.com/reel/2335932507228905',
   null, false, 'SIMUB', timestamptz '2026-11-02 12:00-06'),
  ('evento', 'Práctica de comportamiento del fuego (CFBT)',
   'Como parte de la capacitación continua, integrantes de SIMUB realizaron una práctica de CFBT sobre el comportamiento del fuego en espacios confinados: observación del fuego, lectura de las condiciones del incendio y respuesta ante los fenómenos que pueden presentarse durante una emergencia.',
   '/noticias/cfbt-2026.jpg', false, 'SIMUB', timestamptz '2026-08-31 12:00-06'),
  ('evento', 'Día Nacional del Bombero',
   'Con una ceremonia en la estación reconocimos la entrega del personal administrativo, de nuestros bomberos activos, de la Brigada Juvenil Lobos SIMUB y de nuestros bomberos veteranos, con la presencia de autoridades municipales, familiares e invitados. Bomberos SIMUB Voluntarios: Honor, Valor y Servicio.',
   '/noticias/dia-bombero-2026.jpg', false, 'SIMUB', timestamptz '2026-08-22 12:00-06')
) as v(categoria, titulo, texto, foto, destacada, autor, publicada_en)
where not exists (select 1 from noticias n where n.titulo = v.titulo);
