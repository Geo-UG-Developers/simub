-- SIMUB · Página «Nuestra historia» (simubgto.com.mx/historia/) y unidades con foto en la portada.
-- Todo se edita desde el panel (sólo Administrador). El sitio sólo lee lo marcado como visible,
-- con dos funciones públicas de sólo lectura: sitio_historia() y sitio_unidades().
-- Las fotos son de la carpeta del sitio (/img/historia/<nombre>, en 800 y 1600 px WebP)
-- o las que sube el administrador al bucket público «sitio».

-- ------------------------------------------------------------ fotos permitidas
-- Sólo dos orígenes: así nadie puede meter una dirección cualquiera en la página pública.
create or replace function foto_sitio_valida(f text) returns boolean
language sql immutable as $$
  select f is null
      or f ~ '^/img/historia/[a-z0-9-]{1,60}$'
      or f ~ '^https://mgvlvqhnnfhaytjkrtqj\.supabase\.co/storage/v1/object/public/sitio/[A-Za-z0-9/_.-]{1,200}$'
$$;

-- ------------------------------------------------------------ unidades en la página
alter table unidades
  add column if not exists nombre_publico text check (char_length(nombre_publico) <= 60),
  add column if not exists anio_servicio int check (anio_servicio between 1950 and 2100),
  add column if not exists como_llego text check (char_length(como_llego) <= 200),
  add column if not exists foto text check (foto_sitio_valida(foto)),
  add column if not exists visible_sitio boolean not null default false,
  add column if not exists orden_sitio int not null default 100;

-- ------------------------------------------------------------ historia
create table if not exists historia_hitos (
  id             serial primary key,
  anio           int not null check (anio between 1990 and 2100),
  etapa          text not null check (etapa in ('municipal', 'asociacion', 'ciudadania')),
  texto          text not null check (char_length(texto) between 1 and 280),
  foto           text check (foto_sitio_valida(foto)),
  pie_foto       text check (char_length(pie_foto) <= 160),
  orden          int not null default 0,
  visible        boolean not null default true,
  actualizado_en timestamptz not null default now()
);
create table if not exists historia_pioneros (
  id       serial primary key,
  nombre   text not null check (char_length(nombre) between 1 and 120),
  orden    int not null default 0,
  visible  boolean not null default true
);
create table if not exists historia_memoria (
  id               serial primary key,
  nombre           text not null check (char_length(nombre) between 1 and 120),
  foto             text check (foto_sitio_valida(foto)),
  permiso_familia  boolean not null default false,   -- sin permiso de la familia, la foto no se publica
  orden            int not null default 0,
  visible          boolean not null default true
);

-- Sólo el Administrador (o el desarrollador) los lee y edita desde el panel; el público, sólo por las funciones.
do $$
declare t text;
begin
  foreach t in array array['historia_hitos', 'historia_pioneros', 'historia_memoria'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public, anon', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
    execute format('drop policy if exists %1$s_admin on %1$I', t);
    execute format('create policy %1$s_admin on %1$I for all to authenticated using (es_admin() or es_super()) with check (es_admin() or es_super())', t);
  end loop;
end $$;
grant usage, select on sequence historia_hitos_id_seq, historia_pioneros_id_seq, historia_memoria_id_seq to authenticated;

-- ------------------------------------------------------------ lectura pública
create or replace function sitio_historia() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select jsonb_build_object(
    'hitos', coalesce((select jsonb_agg(jsonb_build_object('anio', anio, 'etapa', etapa, 'texto', texto, 'foto', foto, 'pie', pie_foto) order by anio, orden, id)
                       from historia_hitos where visible), '[]'),
    'pioneros', coalesce((select jsonb_agg(nombre order by orden, id) from historia_pioneros where visible), '[]'),
    'memoria', coalesce((select jsonb_agg(jsonb_build_object('nombre', nombre, 'foto', case when permiso_familia then foto end) order by orden, id)
                         from historia_memoria where visible), '[]'))
$$;
revoke execute on function sitio_historia() from public;
grant execute on function sitio_historia() to anon, authenticated;

-- Unidades para la portada: sólo las marcadas como visibles, con su foto, año y cómo llegaron
-- (nunca su estado operativo ni a qué servicio van).
create or replace function sitio_unidades() returns jsonb
language sql stable security definer set search_path = public, extensions as $$
  select coalesce(jsonb_agg(jsonb_build_object('clave', nombre, 'tipo', tipo, 'nombre', coalesce(nombre_publico, nombre),
    'anio', anio_servicio, 'como_llego', como_llego, 'foto', foto, 'activa', activa) order by orden_sitio, anio_servicio nulls last, nombre), '[]')
  from unidades where visible_sitio
$$;
revoke execute on function sitio_unidades() from public;
grant execute on function sitio_unidades() to anon, authenticated;

-- ------------------------------------------------------------ bucket de fotos del sitio (público, sólo imágenes)
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('sitio', 'sitio', true, 3145728, array['image/webp', 'image/jpeg', 'image/png'])
    on conflict (id) do update set public = true, file_size_limit = 3145728, allowed_mime_types = array['image/webp', 'image/jpeg', 'image/png'];
    execute 'drop policy if exists sitio_subir on storage.objects';
    execute $p$ create policy sitio_subir on storage.objects for insert to authenticated with check (bucket_id = 'sitio' and (public.es_admin() or public.es_super())) $p$;
    execute 'drop policy if exists sitio_cambiar on storage.objects';
    execute $p$ create policy sitio_cambiar on storage.objects for update to authenticated using (bucket_id = 'sitio' and (public.es_admin() or public.es_super())) $p$;
    execute 'drop policy if exists sitio_borrar on storage.objects';
    execute $p$ create policy sitio_borrar on storage.objects for delete to authenticated using (bucket_id = 'sitio' and (public.es_admin() or public.es_super())) $p$;
  end if;
end $$;

-- ------------------------------------------------------------ contenido inicial
-- Lo marcado «por confirmar» entra oculto; se activa en el panel cuando el Com. Iztayul lo confirme.
-- Sin nombres de funcionarios: sólo instituciones (proceso electoral 2026–2027).
insert into historia_hitos (anio, etapa, texto, foto, pie_foto, orden, visible)
select * from (values
  (2007, 'municipal', 'Se crea el Sistema Municipal de Bomberos. Empieza con 35 voluntarios y cierra el año con 85. La primera base está dentro de la Policía Municipal. El primer camión lo presta Bomberos Silao y dos voluntarios ponen sus camionetas. En diciembre llega la Máquina 01.', null, null, 1, true),
  (2008, 'municipal', 'Iztayul Zamudio es nombrado comandante en jefe. El municipio abre doce plazas de bombero. Con el Patronato de Bomberos llegan dos cisternas en comodato y una camioneta.', null, null, 1, true),
  (2009, 'municipal', 'Llega la Máquina 05 como donación y se compra la Máquina 06.', '/img/historia/m-05', 'La Máquina 05 en una calle del centro.', 1, true),
  (2010, 'asociacion', 'Nace Bomberos SIMUB Voluntarios, A.C. La base se muda bajo las gradas del Auditorio Yerbabuena. Jorge Manuel Zendejas Quezada asume la comandancia.', '/img/historia/base-yerbabuena', 'La base bajo las gradas del Auditorio Yerbabuena.', 1, true),
  (2012, 'asociacion', 'Llegan equipo europeo especializado y una camioneta.', null, null, 1, true),
  (2015, 'asociacion', 'Primera Carrera Súper Héroes SIMUB. Con lo recaudado se compran 40 chaquetones y pantalones estructurales.', null, null, 1, false),
  (2016, 'asociacion', 'Iztayul Zamudio regresa a la comandancia.', null, null, 1, true),
  (2017, 'ciudadania', 'Se actualiza la asociación y Enrique Rocha Chía asume la presidencia.', null, null, 1, true),
  (2018, 'ciudadania', 'Se compra la Máquina 02 con lo recaudado en la Carrera Súper Héroes.', '/img/historia/m-02', 'La Máquina 02 de noche, en el centro.', 1, true),
  (2019, 'ciudadania', 'Llega en comodato la Unidad 08.', null, null, 1, true),
  (2022, 'ciudadania', 'Alianza con Hero Saver. Llega una motocicleta de primera respuesta.', null, null, 1, true),
  (2023, 'ciudadania', 'Se termina la primera etapa de la estación, con apoyo del Ayuntamiento.', null, null, 1, true),
  (2024, 'ciudadania', 'Llegan dos unidades del Gobierno del Estado, una cuatrimoto forestal y el camión escalera.', '/img/historia/e-15', 'El camión escalera en el centro.', 1, true),
  (2025, 'ciudadania', 'Se incorpora la Máquina 16.', '/img/historia/m-16-noche', 'La Máquina 16 en un servicio nocturno.', 1, true),
  (2026, 'ciudadania', 'Llega un simulador de Flash Over para entrenar.', null, null, 1, true)
) v(anio, etapa, texto, foto, pie_foto, orden, visible)
where not exists (select 1 from historia_hitos);

insert into historia_pioneros (nombre, orden)
select n, o from unnest(array['Mayor Miguel Hernández', 'Rafael Iztayul Zamudio Hernández', 'Enrique Rocha Chía', 'Luis Saucedo', 'René Barrón Lara',
  'Miguel Ángel Villalpando', 'Heriberto Vázquez Jasso', 'Jorge Manuel Zendejas Quezada', 'Luis Manuel Hernández Gallardo', 'Rogelio Salcedo Miranda']) with ordinality x(n, o)
where not exists (select 1 from historia_pioneros);

insert into historia_memoria (nombre, orden)
select n, o from unnest(array['René Barrón Lara', 'Francisco Mata', 'Miguel Hernández']) with ordinality x(n, o)
where not exists (select 1 from historia_memoria);

-- Unidades de la portada (se identifican por su clave). Sin el dato de cómo llegaron, quedan ocultas.
update unidades u set nombre_publico = v.nom, anio_servicio = v.anio, como_llego = v.como, foto = v.foto, visible_sitio = v.vis, orden_sitio = v.ord
from (values
  ('M-05', 'Máquina 05', 2009, 'Llegó como donación.', '/img/historia/m-05', true, 1),
  ('M-02', 'Máquina 02', 2018, 'Comprada con lo recaudado en la Carrera Súper Héroes SIMUB.', '/img/historia/m-02', true, 2),
  ('E-15', 'Camión escalera', 2024, null, '/img/historia/e-15', false, 3),
  ('M-16', 'Máquina 16', 2025, null, '/img/historia/m-16', false, 4),
  ('R-13', 'Rescate 13', null, null, '/img/historia/r-13', false, 5),
  ('U-09', 'Utilitario 09', null, null, '/img/historia/u-09', false, 6)
) v(clave, nom, anio, como, foto, vis, ord)
where u.nombre = v.clave and u.anio_servicio is null and u.foto is null;

-- Fundación: sólo «2007», sin día, hasta confirmar si fue el 27 de agosto o el 4 de septiembre.
update config_publica set actualizado_en = now(),
  valor = jsonb_set(valor, '{historia}', to_jsonb(regexp_replace(valor->>'historia', 'Desde el \d{1,2} de [a-z]+ de 2007', 'Desde 2007')))
where clave = 'sitio' and valor->>'historia' ~ 'Desde el \d{1,2} de [a-z]+ de 2007';
update config_publica set actualizado_en = now(),
  valor = jsonb_set(valor, '{fundacion}', '"2007"')
where clave = 'estacion' and valor ? 'fundacion' and valor->>'fundacion' ~ '2007' and valor->>'fundacion' <> '2007';
update config_publica set actualizado_en = now(),
  valor = jsonb_set(valor, '{quienes_somos}', to_jsonb(regexp_replace(valor->>'quienes_somos', 'Desde el \d{1,2} de [a-z]+ de 2007', 'Desde 2007')))
where clave = 'estacion' and valor->>'quienes_somos' ~ 'Desde el \d{1,2} de [a-z]+ de 2007';
