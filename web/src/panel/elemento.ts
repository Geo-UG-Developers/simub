// Vista del Elemento (celular) y pase de lista con el QR impreso de la estación.
//  · El Elemento sólo ve lo suyo: su huella, su pase de lista, sus horas y herramientas.
//  · Pase de lista: QR fijo → sesión → huella (si falta, se registra) → huella + ubicación → el servidor decide
//    ENTRADA o SALIDA (10 min entre escaneos, 14 h máximo, 200 m de la estación).
import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { rpc } from './datos';
import { funcion, hm, msj } from './asistencia';

const BASE = import.meta.env.BASE_URL;
const ZONA = 'America/Mexico_City';
const esc = (t: unknown) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const hora = (f?: string | null) => f ? new Date(f).toLocaleTimeString('es-MX', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hour12: false }) : '';
const dia = (f: string) => new Date(f).toLocaleDateString('es-MX', { timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long' });
const mesTxt = () => new Date().toLocaleDateString('es-MX', { timeZone: ZONA, month: 'long' });
type OpUso = Parameters<typeof startAuthentication>[0]['optionsJSON'];
type OpReg = Parameters<typeof startRegistration>[0]['optionsJSON'];

export interface Inicio {
  nombre: string; numero: string | null; guardia: string | null; tipos: string[]; estacion: string;
  huella: { equipo: string | null; desde: string; aprobada: boolean } | null;
  abierta: { id: number; entrada: string } | null; horas_mes: number; guardias_mes: number;
  ultimas: { id: number; entrada: string; salida: string | null; sin_salida: boolean; por_validar: boolean; manual: boolean; minutos: number }[];
}
const inicio = () => rpc<Inicio>('elemento_inicio');

const IC = {
  inicio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
  guardia: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  herramientas: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/></svg>',
  perfil: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>',
  huella: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 11v3M8.5 6.5A6 6 0 0 1 18 11v2M6 10a6 6 0 0 1 .7-2.8M6 14v-3M9 18c1-1.5 1.5-3.5 1.5-5.5a1.5 1.5 0 0 1 3 0c0 3-.7 5.5-2 7.5M15.5 17c.3-1 .5-2.3.5-3.5"/></svg>',
};

const HERRAMIENTAS: { t: string; d: string; href?: string }[] = [
  { t: 'Revisión de unidad', d: 'Lista de revisión al recibir la guardia' },
  { t: 'Novedades del turno', d: 'Lo que dejó la guardia anterior' },
  { t: 'Parte de servicio', d: 'Sólo los partes donde participaste' },
  { t: 'Capacitación', d: 'Tus cursos y horas de capacitación' },
  { t: 'Hidrantes', d: 'Ubicación y estado de los hidrantes' },
  { t: 'Equipo y ERA', d: 'Revisión del equipo de respiración' },
  { t: 'Guías rápidas', d: 'Primeros auxilios ilustrados', href: `${BASE}#/auxilios` },
  { t: 'Directorio', d: 'Teléfonos de emergencia', href: 'tel:911' },
];

// ================================================================ vista del Elemento
export async function vistaElemento(raiz: HTMLElement, salir: () => void, pestana = 'inicio') {
  document.body.classList.add('modo-elemento');
  const pest = ['inicio', 'guardia', 'herramientas', 'perfil'].includes(pestana) ? pestana : 'inicio';
  raiz.innerHTML = `<div class="el-app">
    <header class="el-cab"><img src="${BASE}escudo-192.png" alt="" width="36" height="36"><div><b>SIMUB</b><span id="el-quien">Cargando…</span></div></header>
    <main class="el-cuerpo" id="el-cuerpo"><p class="tenue">Cargando…</p></main>
    <nav class="el-nav" aria-label="Menú">${(['inicio', 'guardia', 'herramientas', 'perfil'] as const).map((k) =>
      `<a href="#e/${k}" class="${k === pest ? 'on' : ''}" ${k === pest ? 'aria-current="page"' : ''}>${IC[k]}<span>${{ inicio: 'Inicio', guardia: 'Guardia', herramientas: 'Herramientas', perfil: 'Perfil' }[k]}</span></a>`).join('')}</nav>
  </div>`;
  let d: Inicio;
  try { d = await inicio(); } catch (e) {
    document.getElementById('el-cuerpo')!.innerHTML = `<p class="error-txt">${esc(msj(e))}</p><button class="btn" id="el-salir">Cerrar sesión</button>`;
    document.getElementById('el-salir')!.addEventListener('click', salir); return;
  }
  document.getElementById('el-quien')!.textContent = `${d.nombre}${d.numero ? ` · Núm. ${d.numero}` : ''}`;
  const cuerpo = document.getElementById('el-cuerpo')!;
  const huellaOk = Boolean(d.huella?.aprobada);
  const tarjetaHuella = huellaOk
    ? `<section class="el-tarjeta el-huella ok">${IC.huella}<div><b>Huella registrada</b><span>${esc(d.huella!.equipo ?? 'Este celular')} · desde el ${esc(dia(d.huella!.desde))}</span></div></section>`
    : `<section class="el-tarjeta el-huella pend">${IC.huella}<div><b>Huella pendiente</b><span>Regístrala en este celular para poder pasar lista.</span></div>
        <button class="btn primario" id="el-reg">Registrar huella</button></section>`;
  const estado = d.abierta
    ? `<p class="el-estado on"><i aria-hidden="true"></i>En la estación desde las ${hora(d.abierta.entrada)} · lleva ${hm((Date.now() - new Date(d.abierta.entrada).getTime()) / 60000)}</p>`
    : '<p class="el-estado"><i aria-hidden="true"></i>Fuera de guardia</p>';
  const botonPase = `<button class="btn el-pase" id="el-pase" ${huellaOk ? '' : 'disabled'}>${IC.huella} Pase de lista</button>
    ${huellaOk ? '<p class="tenue chica el-centro">Escanea el QR de la estación o toca el botón estando en la estación.</p>' : '<p class="tenue chica el-centro">El pase de lista se activa cuando registres tu huella.</p>'}`;
  const herramientas = (lim?: number) => `<ul class="el-herr">${HERRAMIENTAS.slice(0, lim).map((h) => h.href
    ? `<li><a href="${esc(h.href)}" ${h.href.startsWith('http') || h.href.startsWith(BASE) ? 'target="_blank" rel="noopener"' : ''}><b>${esc(h.t)}</b><span>${esc(h.d)}</span></a></li>`
    : `<li class="prox"><div><b>${esc(h.t)}</b><span>${esc(h.d)}</span></div><em>Próximamente</em></li>`).join('')}</ul>`;
  const lista = d.ultimas.length ? `<ul class="el-lista">${d.ultimas.map((g) => `<li>
      <div><b>${esc(dia(g.entrada))}</b><span>${hora(g.entrada)} – ${g.sin_salida ? 'sin salida' : g.salida ? hora(g.salida) : 'en curso'}</span></div>
      <div class="el-der"><b>${g.sin_salida ? '0 h' : hm(g.minutos)}</b>
        ${g.sin_salida ? '<em class="pill p-rojo">Sin salida</em>' : g.por_validar ? '<em class="pill p-dorado">Por revisar</em>' : ''}${g.manual ? '<em class="pill p-gris">Capturado a mano</em>' : ''}</div></li>`).join('')}</ul>`
    : '<p class="tenue">Todavía no tienes guardias registradas.</p>';

  if (pest === 'inicio') {
    cuerpo.innerHTML = `${tarjetaHuella}${estado}${botonPase}
      <section class="el-tarjeta el-horas"><span>Mis horas</span><b>${String(d.horas_mes).replace('.', ',')}</b><span>este mes de ${esc(mesTxt())} · ${d.guardias_mes} guardia(s)</span></section>
      <h2 class="el-tit">Herramientas</h2>${herramientas(4)}<a class="el-mas" href="#e/herramientas">Ver todas</a>`;
  } else if (pest === 'guardia') {
    cuerpo.innerHTML = `${estado}${botonPase}<h2 class="el-tit">Mis guardias</h2>${lista}
      <p class="tenue chica">Si olvidaste marcar la salida, la guardia queda «Sin salida» con 0 h. Avisa al jefe de turno para que la corrija.</p>`;
  } else if (pest === 'herramientas') {
    cuerpo.innerHTML = `<h2 class="el-tit">Herramientas</h2>${herramientas()}`;
  } else {
    const TIPO: Record<string, string> = { elemento: 'Elemento', cabinero: 'Cabinero', coordinador: 'Admin.', admin: 'Admin. Maestro' };
    cuerpo.innerHTML = `<section class="el-tarjeta el-perfil"><b>${esc(d.nombre)}</b>
        <dl><dt>Número</dt><dd>${esc(d.numero ?? '—')}</dd><dt>Guardia</dt><dd>${esc(d.guardia ?? '—')}</dd>
          <dt>Tipo de cuenta</dt><dd>${d.tipos.map((t) => esc(TIPO[t] ?? t)).join(' + ')}</dd></dl></section>
      ${tarjetaHuella}
      <p class="tenue chica">Tu huella no sale de tu teléfono: SIMUB sólo guarda una llave que tu celular firma. Tu ubicación sólo se revisa en el momento del pase de lista y no se guarda.
        Si cambias de celular, pide al administrador que restablezca tu huella.</p>
      <button class="btn" id="el-salir">Cerrar sesión</button>`;
    document.getElementById('el-salir')!.addEventListener('click', salir);
  }
  document.getElementById('el-reg')?.addEventListener('click', () => registrarHuella(() => vistaElemento(raiz, salir, pest)));
  document.getElementById('el-pase')?.addEventListener('click', () => pantallaPase(raiz, d.estacion, () => vistaElemento(raiz, salir, pest)));
}

// ================================================================ huella
function aviso(t: string, error = false) {
  const n = document.createElement('div'); n.className = `toast ${error ? 'error' : ''}`; n.setAttribute('role', 'status'); n.textContent = t;
  document.body.append(n); window.setTimeout(() => n.remove(), 5000);
}
/** Registra la huella de este celular. El reto se pide ANTES y la huella se lanza al tocar (Safari lo exige). */
export function registrarHuella(alTerminar: () => void) {
  if (!browserSupportsWebAuthn()) { aviso('Este navegador no permite usar la huella. Usa Chrome (Android) o Safari (iPhone) actualizados.', true); return; }
  const fondo = document.createElement('div'); fondo.className = 'el-hoja-fondo';
  fondo.innerHTML = `<div class="el-hoja" role="dialog" aria-modal="true" aria-labelledby="el-h-t"><h2 id="el-h-t">Registrar tu huella</h2>
    <p>Tu teléfono te pedirá la huella, la cara o el PIN con que lo desbloqueas. La huella no sale de tu teléfono.</p>
    <button class="btn primario" id="el-h-ok" disabled>Preparando…</button><button class="btn" id="el-h-no">Cancelar</button><p class="chica" id="el-h-msg" role="status"></p></div>`;
  document.body.append(fondo);
  const ok = fondo.querySelector<HTMLButtonElement>('#el-h-ok')!, m = fondo.querySelector<HTMLElement>('#el-h-msg')!;
  const cerrar = () => { fondo.remove(); alTerminar(); };
  fondo.querySelector('#el-h-no')!.addEventListener('click', cerrar);
  funcion('huella', { accion: 'registro_opciones' }).then((r) => {
    ok.disabled = false; ok.textContent = 'Registrar con mi huella'; ok.focus();
    ok.addEventListener('click', async () => {
      ok.disabled = true; ok.textContent = 'Esperando tu huella…';
      try {
        const respuesta = await startRegistration({ optionsJSON: r.opciones as OpReg });
        const equipo = /iPhone|iPad/i.test(navigator.userAgent) ? 'iPhone' : /Android/i.test(navigator.userAgent) ? 'Android' : 'Computadora';
        await funcion('huella', { accion: 'registro', respuesta, equipo });
        aviso('Huella registrada. Ya puedes pasar lista.'); cerrar();
      } catch (err) {
        const t = err instanceof Error ? err.message : '';
        m.className = 'error-txt'; m.textContent = /NotAllowed|cancel|abort/i.test(t) ? 'Se canceló el registro.' : /InvalidState|excluded/i.test(t) ? 'Esa huella ya estaba registrada.' : msj(err);
        ok.disabled = false; ok.textContent = 'Intentar de nuevo';
      }
    }, { once: false });
  }).catch((err) => { ok.hidden = true; m.className = 'error-txt'; m.textContent = msj(err); });
}

// ================================================================ pase de lista
interface Resultado { estado: string; entrada?: string; salida?: string; minutos?: number; horas_mes?: number; metros?: number; radio?: number; cerrada_sin_salida?: number | null; ultimo?: string }

/** Pantalla de pase de lista: ubicación primero, después la huella con un toque y el servidor decide entrada o salida. */
export async function pantallaPase(raiz: HTMLElement, estacion: string, volver: () => void) {
  document.body.classList.add('modo-elemento');
  raiz.innerHTML = `<main class="el-pase-pant"><header class="el-cab"><img src="${BASE}escudo-192.png" alt="" width="36" height="36"><div><b>SIMUB</b><span>Pase de lista · ${esc(estacion)}</span></div></header>
    <div class="el-pase-caja" id="pa-caja"><p class="tenue">Revisando tu huella…</p></div></main>`;
  const caja = document.getElementById('pa-caja')!;
  const botonVolver = '<button class="btn" id="pa-volver">Volver</button>';
  const alVolver = () => document.getElementById('pa-volver')?.addEventListener('click', volver);
  if (!browserSupportsWebAuthn()) { caja.innerHTML = `<p class="error-txt">Este navegador no permite usar la huella. Usa Chrome (Android) o Safari (iPhone).</p>${botonVolver}`; alVolver(); return; }
  const huellas = await rpc<{ aprobada: boolean }[]>('mis_huellas').catch(() => []);
  if (!huellas.some((h) => h.aprobada)) {
    caja.innerHTML = `<div class="el-paso"><span>1</span><div><b>Registra tu huella</b><p>Es la primera vez en este celular. Después podrás pasar lista.</p></div></div>
      <button class="btn primario el-pase" id="pa-reg">Registrar mi huella</button>${botonVolver}`;
    alVolver();
    document.getElementById('pa-reg')!.addEventListener('click', () => registrarHuella(() => pantallaPase(raiz, estacion, volver)));
    return;
  }
  caja.innerHTML = `<p class="el-gps" id="pa-gps">Obteniendo tu ubicación…</p>
    <button class="btn el-pase" id="pa-ok" disabled>${IC.huella} Preparando…</button>
    <p class="tenue chica el-centro">Tu ubicación sólo se usa para confirmar que estás en la estación. No se guarda.</p>${botonVolver}`;
  alVolver();
  const b = document.getElementById('pa-ok') as HTMLButtonElement, gps = document.getElementById('pa-gps')!;
  let pos: GeolocationPosition | null = null, op: OpUso | null = null;
  const listo = () => { if (pos && op) { b.disabled = false; b.innerHTML = `${IC.huella} Pasar lista con mi huella`; b.focus(); } };
  navigator.geolocation?.getCurrentPosition((p) => { pos = p; gps.textContent = `Ubicación lista (±${Math.round(p.coords.accuracy)} m).`; gps.className = 'el-gps ok'; listo(); },
    (e) => { gps.className = 'el-gps error'; gps.textContent = e.code === 1 ? 'Da permiso de ubicación a esta página para pasar lista (ajustes del navegador › ubicación).' : 'No se pudo obtener tu ubicación. Sal a un lugar abierto e inténtalo de nuevo.'; },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
  funcion('huella', { accion: 'uso_opciones' }).then((r) => { op = r.opciones as OpUso; listo(); })
    .catch((err) => { b.hidden = true; gps.className = 'el-gps error'; gps.textContent = msj(err); });
  b.addEventListener('click', async () => {
    if (!pos || !op) return;
    b.disabled = true; b.textContent = 'Esperando tu huella…';
    try {
      const respuesta = await startAuthentication({ optionsJSON: op });
      const r = await funcion('huella', { accion: 'pase', estacion, respuesta, lat: pos.coords.latitude, lon: pos.coords.longitude, precision: pos.coords.accuracy }) as unknown as Resultado;
      resultado(caja, r, volver);
    } catch (err) {
      const t = err instanceof Error ? err.message : '';
      gps.className = 'el-gps error'; gps.textContent = /NotAllowed|cancel|abort/i.test(t) ? 'Se canceló la confirmación con huella.' : msj(err);
      b.textContent = 'Intentar de nuevo'; b.disabled = true;
      funcion('huella', { accion: 'uso_opciones' }).then((x) => { op = x.opciones as OpUso; b.disabled = false; b.innerHTML = `${IC.huella} Pasar lista con mi huella`; }).catch(() => {});
    }
  });
}

function resultado(caja: HTMLElement, r: Resultado, volver: () => void) {
  const ahora = new Date().toLocaleDateString('es-MX', { timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long' });
  const T: Record<string, [string, string, string]> = {
    entrada: ['ok', 'ENTRADA registrada', `${hora(r.entrada)} · ${ahora}. Buena guardia.`],
    salida: ['sal', 'SALIDA registrada', `${hora(r.salida)} · guardia de ${hm(r.minutos ?? 0)}. Este mes llevas ${String(r.horas_mes ?? 0).replace('.', ',')} h.`],
    reciente: ['aviso', 'No se registró', `Ya pasaste lista a las ${hora(r.ultimo)}. Espera al menos 10 minutos entre un escaneo y otro.`],
    lejos: ['error', 'No se registró', `Estás a unos ${r.metros ?? '?'} m de la estación. El pase de lista sólo vale dentro de ${r.radio ?? 200} m.`],
    sin_ubicacion: ['error', 'No se registró', 'No llegó tu ubicación. Activa la ubicación del teléfono e inténtalo de nuevo.'],
    qr_desconocido: ['error', 'No se registró', 'Ese código no es el de la estación SIMUB.'],
    sin_estacion: ['error', 'No se registró', 'Falta la ubicación de la estación en Ajustes. Avisa al administrador.'],
  };
  const [cls, tit, txt] = T[r.estado] ?? ['error', 'No se registró', 'Inténtalo de nuevo.'];
  caja.innerHTML = `<div class="el-res ${cls}" role="status"><b>${tit}</b><p>${esc(txt)}</p>
    ${r.cerrada_sin_salida ? '<p class="chica">Tu guardia anterior no tenía salida: quedó como «Sin salida» (0 h). Avisa al jefe de turno.</p>' : ''}</div>
    <button class="btn primario" id="pa-fin">Listo</button>`;
  document.getElementById('pa-fin')!.addEventListener('click', volver);
}

// ================================================================ cartel del QR impreso
export const urlPase = (estacion: string) => `${location.origin}${BASE}guardia/?e=${encodeURIComponent(estacion)}`;
export async function imprimirCartel(estacion: string) {
  const { toString } = await import('qrcode');
  const url = urlPase(estacion);
  const svg = await toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'H', color: { dark: '#1C1F24', light: '#FFFFFF' } });
  const w = window.open('', '_blank');
  if (!w) { aviso('El navegador bloqueó la ventana para imprimir. Permite ventanas emergentes.', true); return; }
  w.document.title = `Cartel pase de lista ${estacion}`;
  w.document.body.innerHTML = `<style>
      @page { size: letter; margin: 14mm }
      body { font-family: Archivo, system-ui, sans-serif; color: #1C1F24; text-align: center; margin: 0 }
      .c { border: 2px solid #6E1C22; border-radius: 8px; padding: 14mm 12mm }
      h1 { color: #6E1C22; font-size: 34pt; margin: 0 0 4mm } h2 { font-size: 16pt; font-weight: 500; margin: 0 0 8mm }
      .q { width: 120mm; margin: 0 auto } .q svg { width: 100%; height: auto }
      ol { text-align: left; font-size: 14pt; line-height: 1.6; max-width: 150mm; margin: 8mm auto 4mm }
      .u { font-size: 10pt; color: #555; word-break: break-all } .e { font-size: 12pt; letter-spacing: .1em }
    </style><div class="c"><h1>Pase de lista</h1><h2>Bomberos SIMUB · estación <span class="e">${esc(estacion)}</span></h2>
      <div class="q">${svg}</div>
      <ol><li>Escanea este código con la cámara de tu celular.</li><li>Entra con tu número de elemento (la primera vez registra tu huella).</li>
        <li>Confirma con tu huella. El sistema decide si es <b>entrada</b> o <b>salida</b>.</li></ol>
      <p class="u">${esc(url)}</p></div>`;
  w.setTimeout(() => w.print(), 300);
}
