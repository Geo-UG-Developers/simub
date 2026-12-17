// SIMUB · Ajustes › Página web. Lo que se publica en simubgto.com.mx/historia/ y en «Nuestras unidades» de la portada.
// Sólo Administrador (la base lo vuelve a revisar). El sitio sólo lee lo marcado como visible; la foto de
// «En memoria» se publica sólo con el permiso de la familia.
import { I } from '../iconos';
import { actualizar, dbp, insertar, tabla } from './datos';
import type { Ctx } from './mando';

type Cajon = (titulo: string, html: string) => { f: HTMLElement; cerrar: () => void };
type Confirmar = (titulo: string, texto: string, boton: string, alAceptar: () => Promise<void>) => void;
export interface Ayudas { cajon: Cajon; confirmar: Confirmar; esc: (t: unknown) => string }

interface Hito { id: number; anio: number; etapa: string; texto: string; foto: string | null; pie_foto: string | null; orden: number; visible: boolean }
interface UnidadSitio { id: number; nombre: string; tipo: string | null; activa: boolean; nombre_publico: string | null; anio_servicio: number | null;
  como_llego: string | null; foto: string | null; visible_sitio: boolean; orden_sitio: number }
interface Pionero { id: number; nombre: string; orden: number; visible: boolean }
interface Memoria { id: number; nombre: string; foto: string | null; permiso_familia: boolean; orden: number; visible: boolean }

const ETAPAS: [string, string][] = [['municipal', '2007–2009 · Sistema Municipal de Bomberos'], ['asociacion', '2010–2016 · Nace la asociación civil'],
  ['ciudadania', '2017 a hoy · Crecer con la ciudadanía']];
const SITIO = 'https://simubgto.com.mx';

/** Dirección de la miniatura: las fotos de la carpeta del sitio se guardan sin tamaño ni extensión. */
const miniatura = (f: string | null) => !f ? '' : f.startsWith('/img/') ? `${SITIO}${f}-800.webp` : f;

/** Reduce la foto en el navegador (WebP, máximo 1600 px de ancho) y la sube al bucket público «sitio». */
async function subirFoto(archivo: File): Promise<string> {
  if (!/^image\/(jpeg|png|webp)$/.test(archivo.type)) throw new Error('formato');
  const img = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  const k = Math.min(1, 1600 / img.width);
  const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
  cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height);
  const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/webp', 0.8));
  if (!blob) throw new Error('foto');
  const ruta = `historia/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webp`;
  const { error } = await dbp.storage.from('sitio').upload(ruta, blob, { contentType: 'image/webp', upsert: false });
  if (error) throw new Error(error.message);
  return dbp.storage.from('sitio').getPublicUrl(ruta).data.publicUrl;
}

/** Campo de foto: muestra la actual, deja subir otra o quitarla. Devuelve una función que da el valor final. */
function campoFoto(f: HTMLElement, actual: string | null, esc: Ayudas['esc']) {
  let valor = actual;
  const caja = f.querySelector<HTMLElement>('[data-foto]')!;
  const pinta = () => {
    caja.innerHTML = `${valor ? `<img src="${esc(miniatura(valor))}" alt="" class="sit-mini" loading="lazy">` : '<span class="tenue chica">Sin foto</span>'}
      <label class="btn chico">Subir foto<input type="file" accept="image/jpeg,image/png,image/webp" hidden></label>
      ${valor ? '<button type="button" class="btn chico" data-quitar>Quitar foto</button>' : ''}<small class="tenue chica" data-est></small>`;
    caja.querySelector('[data-quitar]')?.addEventListener('click', () => { valor = null; pinta(); });
    caja.querySelector<HTMLInputElement>('input[type=file]')!.addEventListener('change', async (e) => {
      const a = (e.target as HTMLInputElement).files?.[0]; if (!a) return;
      const est = caja.querySelector<HTMLElement>('[data-est]')!; est.textContent = 'Subiendo…';
      try { valor = await subirFoto(a); pinta(); } catch { est.textContent = 'No se subió. Usa JPG, PNG o WebP de menos de 3 MB.'; }
    });
  };
  pinta();
  return () => valor;
}

const num = (v: FormDataEntryValue | null) => { const t = String(v ?? '').trim(); return t === '' ? null : Number(t); };
const txt = (v: FormDataEntryValue | null) => { const t = String(v ?? '').trim(); return t === '' ? null : t; };

export async function pintarSitio(c: Ctx, cont: HTMLElement, refrescar: () => void, { cajon, confirmar, esc }: Ayudas) {
  const [hitos, unidades, pioneros, memoria] = await Promise.all([
    tabla<Hito>('historia_hitos', 'anio'), tabla<UnidadSitio>('unidades', 'nombre'), tabla<Pionero>('historia_pioneros', 'orden'), tabla<Memoria>('historia_memoria', 'orden')]);
  const ojo = (v: boolean) => v ? '<em class="pill p-verde">Visible</em>' : '<em class="pill p-gris">Oculto</em>';
  const mini = (f: string | null) => f ? `<img src="${esc(miniatura(f))}" alt="" class="sit-mini" loading="lazy">` : '';
  const uOrden = unidades.slice().sort((a, b) => Number(b.visible_sitio) - Number(a.visible_sitio) || a.orden_sitio - b.orden_sitio || a.nombre.localeCompare(b.nombre));

  cont.innerHTML = `<section class="tarjeta"><h3>Página web: historia y unidades</h3>
      <p class="tenue chica">Esto se publica en <a href="${SITIO}/historia/" target="_blank" rel="noopener">simubgto.com.mx/historia</a> y en «Nuestras unidades» de la portada.
        Sólo aparece lo que está <b>Visible</b>. Lo que esté «por confirmar» déjalo oculto. No pongas nombres de funcionarios: sólo instituciones.</p></section>
    <section class="tarjeta"><div class="aj-barra"><h3>Línea del tiempo (${hitos.filter((h) => h.visible).length} de ${hitos.length} visibles)</h3>
        <button class="btn primario" data-nuevo-hito>${I.mas(16)} Nuevo hito</button></div>
      ${ETAPAS.map(([k, t]) => `<h4 class="sit-etapa">${t}</h4><ul class="cat">${hitos.filter((h) => h.etapa === k).sort((a, b) => a.anio - b.anio || a.orden - b.orden).map((h) => `
        <li class="${h.visible ? '' : 'inactivo'}"><span class="sit-fila">${mini(h.foto)}<span><b>${h.anio}</b> ${esc(h.texto)} ${ojo(h.visible)}</span></span>
          <span><button class="btn chico" data-hito="${h.id}">Editar</button></span></li>`).join('') || '<li class="tenue">Sin hitos.</li>'}</ul>`).join('')}</section>
    <section class="tarjeta"><h3>Unidades en la portada (${unidades.filter((u) => u.visible_sitio).length} de ${unidades.length} visibles)</h3>
      <p class="tenue chica">Cada tarjeta muestra foto, «En servicio desde», nombre y cómo llegó. Las altas de unidades se hacen en Catálogos › Unidades.</p>
      <ul class="cat">${uOrden.map((u) => `<li class="${u.visible_sitio ? '' : 'inactivo'}"><span class="sit-fila">${mini(u.foto)}<span><b>${esc(u.nombre_publico || u.nombre)}</b>
          <small>${esc(u.nombre)}${u.anio_servicio ? ` · desde ${u.anio_servicio}` : ''}${u.activa ? '' : ' · fuera de servicio'}</small> ${ojo(u.visible_sitio)}</span></span>
        <span><button class="btn chico" data-unidad="${u.id}">Editar</button></span></li>`).join('')}</ul></section>
    <section class="tarjeta"><div class="aj-barra"><h3>Pioneros</h3><button class="btn primario" data-nuevo-pionero>${I.mas(16)} Agregar</button></div>
      <p class="tenue chica">Sólo nombres, en el orden indicado.</p>
      <ul class="cat">${pioneros.map((p) => `<li class="${p.visible ? '' : 'inactivo'}"><span>${esc(p.nombre)} <small>orden ${p.orden}</small> ${ojo(p.visible)}</span>
        <span><button class="btn chico" data-pionero="${p.id}">Editar</button></span></li>`).join('') || '<li class="tenue">Sin nombres.</li>'}</ul></section>
    <section class="tarjeta"><div class="aj-barra"><h3>En memoria</h3><button class="btn primario" data-nueva-memoria>${I.mas(16)} Agregar</button></div>
      <p class="tenue chica">La foto sólo se publica si está marcado «Permiso de la familia».</p>
      <ul class="cat">${memoria.map((m) => `<li class="${m.visible ? '' : 'inactivo'}"><span class="sit-fila">${mini(m.foto)}<span>${esc(m.nombre)}
          ${m.foto ? (m.permiso_familia ? '<em class="pill p-verde">Foto con permiso</em>' : '<em class="pill p-dorado">Foto sin permiso: no se publica</em>') : ''} ${ojo(m.visible)}</span></span>
        <span><button class="btn chico" data-memoria="${m.id}">Editar</button></span></li>`).join('') || '<li class="tenue">Sin nombres.</li>'}</ul></section>`;

  /** Guarda y avisa; si algo falla, deja el formulario abierto. */
  const guardar = async (b: HTMLButtonElement, cerrar: () => void, fn: () => Promise<void>) => {
    b.disabled = true;
    try { await fn(); cerrar(); c.aviso('Guardado. La página lo muestra al recargar.'); refrescar(); }
    catch { b.disabled = false; c.aviso('No se guardó. Revisa los datos y el internet.', true); }
  };
  const borrar = (f: HTMLElement, cerrar: () => void, tabla_: string, id: number, nombre: string) =>
    f.querySelector('[data-borrar]')?.addEventListener('click', () => { cerrar(); confirmar('Borrar', `¿Borrar «${esc(nombre)}»? No se puede deshacer. Si sólo quieres que no salga, desmarca «Visible».`, 'Borrar',
      async () => { const { error } = await dbp.from(tabla_).delete().eq('id', id); if (error) { c.aviso('No se borró.', true); throw error; } c.aviso('Borrado.'); refrescar(); }); });
  const pieForm = (x: unknown) => `<div class="fila-btn"><button class="btn primario" type="submit">Guardar</button><button class="btn" type="button" data-x>Cancelar</button>
    ${x ? '<button class="btn rojo" type="button" data-borrar>Borrar</button>' : ''}</div>`;

  // ---------------- hitos
  const formHito = (h?: Hito) => {
    const { f, cerrar } = cajon(h ? `Hito ${h.anio}` : 'Nuevo hito', `<form class="bloque">
      <div class="rejilla-2"><label>Año<input name="anio" type="number" min="1990" max="2100" required value="${h?.anio ?? new Date().getFullYear()}"></label>
        <label>Etapa<select name="etapa">${ETAPAS.map(([k, t]) => `<option value="${k}" ${h?.etapa === k || (!h && k === 'ciudadania') ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
      <label>Texto <small class="tenue" data-cuenta></small><textarea name="texto" rows="4" maxlength="280" required>${esc(h?.texto ?? '')}</textarea></label>
      <div class="sit-foto" data-foto></div>
      <label>Pie de foto<input name="pie_foto" maxlength="160" placeholder="Qué se ve y dónde" value="${esc(h?.pie_foto ?? '')}"></label>
      <div class="rejilla-2"><label>Orden en el año<input name="orden" type="number" value="${h?.orden ?? 0}"></label>
        <label class="fila-check"><input type="checkbox" name="visible" ${h ? (h.visible ? 'checked' : '') : ''}> Visible en la página</label></div>
      ${pieForm(h)}</form>`);
    const ta = f.querySelector<HTMLTextAreaElement>('textarea')!, cuenta = f.querySelector<HTMLElement>('[data-cuenta]')!;
    const contar = () => { cuenta.textContent = `${ta.value.length}/280`; }; ta.addEventListener('input', contar); contar();
    const foto = campoFoto(f, h?.foto ?? null, esc);
    borrar(f, cerrar, 'historia_hitos', h?.id ?? 0, String(h?.anio ?? ''));
    f.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault(); const d = new FormData(e.target as HTMLFormElement);
      const fila = { anio: num(d.get('anio')), etapa: String(d.get('etapa')), texto: String(d.get('texto')).trim(), foto: foto(), pie_foto: txt(d.get('pie_foto')),
        orden: num(d.get('orden')) ?? 0, visible: d.get('visible') === 'on', actualizado_en: new Date().toISOString() };
      guardar(f.querySelector<HTMLButtonElement>('[type=submit]')!, cerrar, () => h ? actualizar('historia_hitos', h.id, fila) : insertar('historia_hitos', fila));
    });
  };
  cont.querySelector('[data-nuevo-hito]')!.addEventListener('click', () => formHito());
  cont.querySelectorAll<HTMLButtonElement>('[data-hito]').forEach((b) => b.addEventListener('click', () => formHito(hitos.find((h) => h.id === Number(b.dataset.hito)))));

  // ---------------- unidades
  cont.querySelectorAll<HTMLButtonElement>('[data-unidad]').forEach((b) => b.addEventListener('click', () => {
    const u = unidades.find((x) => x.id === Number(b.dataset.unidad))!;
    const { f, cerrar } = cajon(`Unidad ${esc(u.nombre)} en la página`, `<form class="bloque">
      <div class="rejilla-2"><label>Nombre en la página<input name="nombre_publico" maxlength="60" placeholder="Ej. Máquina 05" value="${esc(u.nombre_publico ?? '')}"></label>
        <label>En servicio desde (año)<input name="anio_servicio" type="number" min="1950" max="2100" value="${u.anio_servicio ?? ''}"></label></div>
      <label>Cómo llegó (una línea)<input name="como_llego" maxlength="200" placeholder="Ej. Llegó como donación." value="${esc(u.como_llego ?? '')}"></label>
      <div class="sit-foto" data-foto></div>
      <div class="rejilla-2"><label>Orden en la portada<input name="orden_sitio" type="number" value="${u.orden_sitio}"></label>
        <span><label class="fila-check"><input type="checkbox" name="activa" ${u.activa ? 'checked' : ''}> En servicio</label>
        <label class="fila-check"><input type="checkbox" name="visible_sitio" ${u.visible_sitio ? 'checked' : ''}> Visible en la portada</label></span></div>
      ${pieForm(null)}</form>`);
    const foto = campoFoto(f, u.foto, esc);
    f.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault(); const d = new FormData(e.target as HTMLFormElement);
      guardar(f.querySelector<HTMLButtonElement>('[type=submit]')!, cerrar, () => actualizar('unidades', u.id, {
        nombre_publico: txt(d.get('nombre_publico')), anio_servicio: num(d.get('anio_servicio')), como_llego: txt(d.get('como_llego')), foto: foto(),
        orden_sitio: num(d.get('orden_sitio')) ?? 100, activa: d.get('activa') === 'on', visible_sitio: d.get('visible_sitio') === 'on' }));
    });
  }));

  // ---------------- pioneros
  const formPionero = (p?: Pionero) => {
    const { f, cerrar } = cajon(p ? 'Editar pionero' : 'Agregar pionero', `<form class="bloque">
      <label>Nombre<input name="nombre" maxlength="120" required value="${esc(p?.nombre ?? '')}"></label>
      <div class="rejilla-2"><label>Orden<input name="orden" type="number" value="${p?.orden ?? (pioneros.length + 1) * 10}"></label>
        <label class="fila-check"><input type="checkbox" name="visible" ${!p || p.visible ? 'checked' : ''}> Visible</label></div>${pieForm(p)}</form>`);
    borrar(f, cerrar, 'historia_pioneros', p?.id ?? 0, p?.nombre ?? '');
    f.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault(); const d = new FormData(e.target as HTMLFormElement);
      const fila = { nombre: String(d.get('nombre')).trim(), orden: num(d.get('orden')) ?? 0, visible: d.get('visible') === 'on' };
      guardar(f.querySelector<HTMLButtonElement>('[type=submit]')!, cerrar, () => p ? actualizar('historia_pioneros', p.id, fila) : insertar('historia_pioneros', fila));
    });
  };
  cont.querySelector('[data-nuevo-pionero]')!.addEventListener('click', () => formPionero());
  cont.querySelectorAll<HTMLButtonElement>('[data-pionero]').forEach((b) => b.addEventListener('click', () => formPionero(pioneros.find((x) => x.id === Number(b.dataset.pionero)))));

  // ---------------- en memoria
  const formMemoria = (m?: Memoria) => {
    const { f, cerrar } = cajon(m ? 'Editar · En memoria' : 'Agregar · En memoria', `<form class="bloque">
      <label>Nombre<input name="nombre" maxlength="120" required value="${esc(m?.nombre ?? '')}"></label>
      <div class="sit-foto" data-foto></div>
      <label class="fila-check"><input type="checkbox" name="permiso_familia" ${m?.permiso_familia ? 'checked' : ''}> Permiso de la familia para publicar la foto</label>
      <p class="tenue chica">Sin este permiso la foto se guarda aquí, pero no aparece en la página.</p>
      <div class="rejilla-2"><label>Orden<input name="orden" type="number" value="${m?.orden ?? (memoria.length + 1) * 10}"></label>
        <label class="fila-check"><input type="checkbox" name="visible" ${!m || m.visible ? 'checked' : ''}> Visible</label></div>${pieForm(m)}</form>`);
    const foto = campoFoto(f, m?.foto ?? null, esc);
    borrar(f, cerrar, 'historia_memoria', m?.id ?? 0, m?.nombre ?? '');
    f.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault(); const d = new FormData(e.target as HTMLFormElement);
      const fila = { nombre: String(d.get('nombre')).trim(), foto: foto(), permiso_familia: d.get('permiso_familia') === 'on', orden: num(d.get('orden')) ?? 0, visible: d.get('visible') === 'on' };
      guardar(f.querySelector<HTMLButtonElement>('[type=submit]')!, cerrar, () => m ? actualizar('historia_memoria', m.id, fila) : insertar('historia_memoria', fila));
    });
  };
  cont.querySelector('[data-nueva-memoria]')!.addEventListener('click', () => formMemoria());
  cont.querySelectorAll<HTMLButtonElement>('[data-memoria]').forEach((b) => b.addEventListener('click', () => formMemoria(memoria.find((x) => x.id === Number(b.dataset.memoria)))));
}
