// SIMUB · Mejoras de accesibilidad comunes a la app ciudadana y al panel (Web Interface Guidelines).
// Las pantallas se dibujan con innerHTML, así que todo se aplica con un MutationObserver
// y sin tocar la lógica de cada pantalla.

const ID_MAIN = 'contenido-principal';

/** Enlace «Saltar al contenido»: el primer Tab lleva directo al <main>, sin recorrer menú y cabecera. */
function enlaceSaltar() {
  if (document.querySelector('.saltar')) return;
  const a = document.createElement('a');
  a.className = 'saltar'; a.href = `#${ID_MAIN}`; a.textContent = 'Saltar al contenido';
  document.body.prepend(a);
}

/** El <main> visible recibe un id fijo y puede recibir foco (sin respetar el id que ya tenga). */
function marcarMain() {
  const m = document.querySelector<HTMLElement>('main');
  if (!m) return;
  if (!m.id) m.id = ID_MAIN;
  if (!m.hasAttribute('tabindex')) m.tabIndex = -1;
  const enlace = document.querySelector<HTMLAnchorElement>('.saltar');
  if (!enlace) return;
  enlace.href = `#${m.id}`;
  // Las rutas usan el «#»: no se cambia la dirección, solo se mueve el foco al contenido.
  enlace.onclick = (e) => { e.preventDefault(); m.focus(); m.scrollIntoView({ block: 'start' }); };
}

/** Imágenes: decodificación asíncrona siempre; carga diferida solo para fotos de contenido
 *  (noticias, evidencias, reportes). Escudos y logotipos se cargan de inmediato. */
const CONTENIDO = '#fotos img, figure img, .noticia img, .noticia-dest img, .articulo img, .foto img';
function ajustarImagenes(raiz: ParentNode) {
  raiz.querySelectorAll<HTMLImageElement>('img:not([decoding])').forEach((img) => { img.decoding = 'async'; });
  raiz.querySelectorAll<HTMLImageElement>(CONTENIDO).forEach((img) => {
    if (!img.hasAttribute('loading')) img.loading = 'lazy';
  });
}

/** Mientras un formulario manda datos, se marca como ocupado para lectores de pantalla. */
function formulariosOcupados() {
  document.addEventListener('submit', (e) => {
    const f = e.target as HTMLFormElement;
    f.setAttribute('aria-busy', 'true');
    setTimeout(() => f.removeAttribute('aria-busy'), 8000);
  }, true);
}

let pendiente = false;
function revisar() {
  if (pendiente) return;
  pendiente = true;
  requestAnimationFrame(() => { pendiente = false; marcarMain(); ajustarImagenes(document); });
}

export function iniciarAccesibilidad() {
  enlaceSaltar();
  revisar();
  formulariosOcupados();
  const raiz = document.getElementById('app') ?? document.body;
  new MutationObserver(revisar).observe(raiz, { childList: true, subtree: true });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciarAccesibilidad);
else iniciarAccesibilidad();
