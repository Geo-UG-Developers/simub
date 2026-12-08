// SIMUB · Asistencia: entrada y salida de guardia y horas de servicio.
//  · Cabina: al entrar en la computadora registrada como «equipo de cabina» se ofrece abrir la guardia;
//    «Cambio de turno» y «Cerrar sesión» la cierran. Sin huella: ya entró con su contraseña en la estación.
//  · Fuera de cabina: QR que cambia cada 30 s en la pantalla de la estación + huella del propio celular.
//  · Comandante (Admin. o Coordinación): horas por persona, correcciones con motivo, registro manual,
//    aprobación de huellas, Excel y constancias. Admin.: equipos de cabina y códigos de alta.
import { startAuthentication, startRegistration, browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { SUPABASE_KEY, SUPABASE_URL } from '../api';
import { dbp, rpc } from './datos';
import { selectorMes } from './catalogo';
import { descargar, escribirExcel, type Celda } from './excel';
import type { Ctx } from './mando';

const BASE = import.meta.env.BASE_URL;
const esc = (t: unknown) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ZONA = 'America/Mexico_City';
const fh = (f?: string | null) => f ? new Date(f).toLocaleString('es-MX', { timeZone: ZONA, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) : '—';
const hora = (f?: string | null) => f ? new Date(f).toLocaleTimeString('es-MX', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hour12: false }) : '';
export const hm = (min: number) => { const h = Math.floor(min / 60), m = Math.round(min % 60); return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`; };
const horasDec = (min: number) => Math.round(min / 6) / 10;

// ---------------------------------------------------------------- equipo de cabina (token sólo en esta computadora)
const CLAVE_CABINA = 'simub-cabina';
export const tokenCabina = () => { try { return localStorage.getItem(CLAVE_CABINA) || ''; } catch { return ''; } };
const guardarToken = (t: string | null) => { try { if (t) localStorage.setItem(CLAVE_CABINA, t); else localStorage.removeItem(CLAVE_CABINA); } catch { /* */ } };

// ---------------------------------------------------------------- datos
interface Estado { aplica: boolean; abierta: { id: number; entrada: string; origen: string } | null; cabina: boolean; huellas: number; huellas_pendientes: number; minutos_mes: number }
interface Guardia { id: number; user_id?: string; nombre?: string; entrada: string; salida: string | null; origen_entrada: string; origen_salida: string | null; por_validar: boolean; sin_salida?: boolean; nota: string | null; corregido_por?: string | null; equipo?: string | null; minutos: number }
interface Persona { user_id: string; nombre: string; rol: string; minutos: number; guardias: number; mas_larga: number; por_validar: number; sin_salida?: number; abierta: boolean; huellas: number }
interface Huella { id: number; equipo: string | null; aprobada: boolean; aprobada_por?: string | null; creada_en: string; ultimo_uso?: string | null; nombre?: string }
interface Equipo { id: number; nombre: string; alta_por: string | null; alta_en: string; ultimo_uso: string | null }
interface PersonalAlta { id: number; nombre: string; cargo: string | null; email: string | null; cuenta: boolean; codigo_vence: string | null; codigo_rol: string | null }

const estado = () => rpc<Estado>('asistencia_estado', { p_token: tokenCabina() || null });
const enGuardia = () => rpc<{ nombre: string; entrada: string; origen: string }[]>('asistencia_en_guardia');

export async function funcion(nombre: string, cuerpo: Record<string, unknown>) {
  const { data } = await dbp.auth.getSession();
  const r = await fetch(`${SUPABASE_URL}/functions/v1/${nombre}`, {
    method: 'POST', headers: { Authorization: `Bearer ${data.session?.access_token}`, apikey: SUPABASE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify(cuerpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? 'servidor');
  return j as Record<string, unknown>;
}

const ERR: Record<string, string> = {
  sin_huella: 'Primero registra la huella de tu celular.',
  qr_vencido: 'El código de la pantalla ya cambió. Escanéalo de nuevo.',
  no_verificada: 'No se pudo confirmar tu huella. Inténtalo de nuevo.',
  huella_desconocida: 'Esa huella no está aprobada en tu cuenta.',
  reto_vencido: 'Tardó demasiado. Inténtalo de nuevo.',
  ya_registrada: 'Esa huella ya estaba registrada.',
  guardar: 'El servidor no pudo guardar la huella. Inténtalo otra vez en un momento.',
  sesion: 'Tu sesión se cerró. Vuelve a entrar al panel.',
  maximo: 'Ya tienes una huella registrada. Si cambiaste de celular, pide al administrador que la restablezca.',
  equipo_no_registrado: 'Esta computadora no está registrada como equipo de cabina.',
  sin_permiso: 'Tu cuenta no tiene permiso para esto.',
  motivo: 'Escribe el motivo (al menos 5 letras).',
  horas: 'Revisa las horas: la salida debe ser después de la entrada.',
  ya_en_guardia: 'Esa persona ya tiene una guardia abierta.',
  sin_correo: 'Esa persona no tiene correo en el personal.',
  ya_tiene_cuenta: 'Esa persona ya tiene cuenta.',
  demasiadas: 'Demasiados intentos. Espera unos minutos.',
  huella_pendiente: 'Tu huella está pendiente: pide al comandante que la apruebe.',
  mes_cerrado: 'Ese mes ya está cerrado. Para cambiarlo, el administrador debe reabrirlo con un motivo.',
  mes_en_curso: 'El mes en curso no se puede cerrar todavía.',
  pendientes: 'Hay registros abiertos o por revisar en ese mes. Revísalos antes de cerrar.',
  no_cerrado: 'Ese mes no está cerrado.',
  suspendida: 'Tu cuenta está suspendida. Habla con el administrador.',
  lejos: 'Estás lejos de la estación.',
  sin_salida: 'Una guardia «Sin salida» no se valida: corrígela con la hora real de salida y el motivo.',
};
/** Traduce los errores de la huella (WebAuthn) por su nombre o código, no por el texto en inglés del navegador. */
export function errorHuella(err: unknown, registro = false): string {
  const e = err as { name?: string; code?: string; message?: string } | null;
  const n = `${e?.name ?? ''} ${e?.code ?? ''} ${e?.message ?? ''}`;
  if (/PREVIOUSLY_REGISTERED|InvalidStateError|previously registered/i.test(n)) return 'Este celular ya tiene registrada una huella para SIMUB. Si no te deja pasar lista, pide al administrador que restablezca tu huella y regístrala de nuevo.';
  if (/CEREMONY_ABORTED|AbortError/i.test(n)) return registro ? 'Se canceló el registro de la huella.' : 'Se canceló la confirmación con huella.';
  if (/MISSING_USER_VERIFICATION|MISSING_DISCOVERABLE|NO_SUPPORTED_PUBKEY|NotSupportedError/i.test(n))
    return 'Este teléfono no permite usar la huella aquí. Activa el bloqueo de pantalla con huella, cara o PIN y usa Chrome (Android) o Safari (iPhone) actualizados.';
  if (/INVALID_DOMAIN|INVALID_RP_ID|SecurityError/i.test(n)) return 'El navegador no permitió usar la huella en esta página. Ábrela desde app.simubgto.com.mx (no desde una vista previa ni otra app).';
  if (/NotAllowedError|not allowed|timed out/i.test(n))
    return registro ? 'El teléfono no completó el registro (se canceló o pasó el tiempo). Revisa que tengas bloqueo de pantalla con huella o PIN y, en Android, que el Administrador de contraseñas de Google esté activo. Inténtalo otra vez.'
      : 'No se confirmó la huella (se canceló o pasó el tiempo). Inténtalo otra vez.';
  const t = msj(err);
  return t.startsWith('No se pudo completar') ? `${t} (detalle: ${String(e?.code || e?.name || e?.message || 'desconocido').slice(0, 60)})` : t;
}
export const msj = (e: unknown) => { const t = e instanceof Error ? e.message : String(e); const k = Object.keys(ERR).find((x) => t.includes(x)); return k ? ERR[k] : 'No se pudo completar. Revisa el internet e inténtalo otra vez.'; };

// ---------------------------------------------------------------- diálogo sencillo (cajón del panel)
function cajon(titulo: string, html: string): { fondo: HTMLElement; cerrar: () => void } {
  document.querySelector('.cajon-fondo')?.remove();
  const fondo = document.createElement('div'); fondo.className = 'cajon-fondo';
  fondo.innerHTML = `<aside class="cajon" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
    <div class="det-cab"><div><h2>${esc(titulo)}</h2></div><button class="btn cerrar-x" data-x aria-label="Cerrar">✕</button></div>${html}</aside>`;
  document.body.appendChild(fondo);
  const cerrar = () => fondo.remove();
  fondo.querySelector('[data-x]')!.addEventListener('click', cerrar);
  fondo.addEventListener('click', (e) => { if (e.target === fondo) cerrar(); });
  return { fondo, cerrar };
}

// ================================================================ CABINA: al entrar y al salir
/** Tras iniciar sesión (o recibir el turno) en la computadora de cabina: ofrece abrir la guardia. */
export async function ofrecerGuardia(c: Ctx) {
  if (!tokenCabina()) return;
  let e: Estado; try { e = await estado(); } catch { return; }
  if (!e.cabina || !e.aplica || e.abierta) return;
  const { fondo, cerrar } = cajon('¿Inicias tu guardia?', `<div class="bloque">
    <p>Estás en la computadora de cabina. Al iniciar la guardia queda registrada tu hora de entrada (${hora(new Date().toISOString())}).
      Se cierra con «Cambio de turno» o «Cerrar sesión».</p>
    <div class="acciones-fila"><button class="btn primario" id="g-si" autofocus>Iniciar guardia</button><button class="btn" id="g-no">Ahora no</button></div></div>`);
  $('g-no').addEventListener('click', cerrar);
  $('g-si').addEventListener('click', async () => {
    try { const r = await rpc<{ estado: string; entrada?: string }>('asistencia_cabina', { p_token: tokenCabina(), p_tipo: 'entrada' });
      c.aviso(r.estado === 'ya_en_guardia' ? 'Ya tenías una guardia abierta.' : `Guardia iniciada a las ${hora(r.entrada)}.`); }
    catch (err) { c.aviso(msj(err), true); }
    cerrar(); if (location.hash.startsWith('#asistencia')) window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  (fondo.querySelector('#g-si') as HTMLButtonElement).focus();
}
/** Al cerrar sesión o entregar el turno en la computadora de cabina: cierra la guardia abierta. */
export async function cerrarGuardiaCabina(motivo: string) {
  if (!tokenCabina()) return;
  await rpc('asistencia_cabina', { p_token: tokenCabina(), p_tipo: 'salida', p_motivo: motivo === 'cambio_turno' ? 'cambio_turno' : 'cierre' }).catch(() => null);
}

// ================================================================ QR CON HUELLA (cualquier celular)
/** Diálogo de huella: prepara el reto ANTES y lanza la huella al tocar el botón (Safari exige un toque). */
function conHuella<T>(titulo: string, texto: string, boton: string, preparar: () => Promise<T>, ejecutar: (op: T) => Promise<void>, alTerminar: () => void) {
  const { fondo, cerrar } = cajon(titulo, `<div class="bloque"><p>${texto}</p>
    <button class="btn primario as-huella-btn" id="hu-ok" disabled>Preparando…</button><p class="tenue chica" id="hu-msg" role="status"></p></div>`);
  const b = fondo.querySelector<HTMLButtonElement>('#hu-ok')!, m = fondo.querySelector<HTMLElement>('#hu-msg')!;
  fondo.querySelector('[data-x]')!.addEventListener('click', alTerminar);
  preparar().then((op) => {
    b.disabled = false; b.textContent = boton; b.focus();
    b.addEventListener('click', () => { b.disabled = true; b.textContent = 'Esperando tu huella…'; ejecutar(op).finally(() => { cerrar(); alTerminar(); }); }, { once: true });
  }).catch((err) => { b.hidden = true; m.textContent = msj(err); m.className = 'error-txt'; });
}

/** Registra entrada o salida con el código del QR de la estación y la huella del celular. */
export function marcarConQr(c: Ctx, codigo: string, alTerminar: () => void) {
  if (!/^[0-9]{6,12}\.[0-9a-f]{20}$/.test(codigo)) { c.aviso('Ese código no es de la estación SIMUB.', true); alTerminar(); return; }
  if (!browserSupportsWebAuthn()) { c.aviso('Este navegador no permite usar la huella. Actualízalo o usa Chrome (Android) o Safari (iPhone).', true); alTerminar(); return; }
  let tipo: 'entrada' | 'salida' = 'entrada';
  const preparar = async () => {
    const e = await estado();
    if (!e.aplica) throw new Error('sin_permiso');
    if (!e.huellas) throw new Error(e.huellas_pendientes ? 'huella_pendiente' : 'sin_huella');
    tipo = e.abierta ? 'salida' : 'entrada';
    const t = document.querySelector('.cajon .bloque p'); if (t) t.innerHTML = `Código de la estación leído. Vas a registrar tu <b>${tipo}</b>.`;
    return (await funcion('huella', { accion: 'uso_opciones' })).opciones as Parameters<typeof startAuthentication>[0]['optionsJSON'];
  };
  const ejecutar = async (op: Parameters<typeof startAuthentication>[0]['optionsJSON']) => {
    try {
      const respuesta = await startAuthentication({ optionsJSON: op });
      const r = await funcion('huella', { accion: 'marcar', qr: codigo, tipo, respuesta }) as { estado: string; entrada?: string; salida?: string; minutos?: number };
      c.aviso(r.estado === 'entrada' ? `Entrada registrada a las ${hora(r.entrada)}.`
        : r.estado === 'salida' ? `Salida registrada a las ${hora(r.salida)}. Guardia de ${hm(r.minutos ?? 0)}.`
        : r.estado === 'ya_en_guardia' ? 'Ya tenías una guardia abierta.'
        : r.estado === 'descartada' ? 'Entrada y salida en menos de un minuto: no se guardó.' : 'Listo.');
    } catch (err) {
      const t = err instanceof Error ? err.message : '';
      c.aviso(errorHuella(err), true);
    }
  };
  conHuella('Confirmar con tu huella', 'Revisando tu guardia…', 'Confirmar con mi huella', preparar, ejecutar, alTerminar);
}

/** Abre la cámara dentro de la app y lee el QR de la estación. */
export function abrirEscaner(c: Ctx, alTerminar: () => void) {
  const { fondo, cerrar } = cajon('Escanear el QR de la estación', `<div class="bloque esc-caja">
    <video id="esc-video" playsinline muted></video><canvas id="esc-lienzo" hidden></canvas>
    <p class="tenue" id="esc-txt">Apunta la cámara al código de la pantalla de la estación.</p></div>`);
  const video = $<HTMLVideoElement>('esc-video'), lienzo = $<HTMLCanvasElement>('esc-lienzo');
  let flujo: MediaStream | null = null, activo = true, leido = false;
  const parar = () => { activo = false; flujo?.getTracks().forEach((t) => t.stop()); };
  const salir = () => { parar(); cerrar(); };
  fondo.querySelector('[data-x]')!.addEventListener('click', parar);
  fondo.addEventListener('click', (e) => { if (e.target === fondo) parar(); });
  const alLeer = async (texto: string) => {
    if (leido) return; leido = true; parar();
    const m = texto.match(/#entrada\/([0-9]{6,12}\.[0-9a-f]{20})/) ?? texto.match(/^([0-9]{6,12}\.[0-9a-f]{20})$/);
    salir();
    if (!m) { c.aviso('Ese código no es de la estación SIMUB.', true); return; }
    marcarConQr(c, m[1], alTerminar);
  };
  (async () => {
    try { flujo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }); }
    catch { $('esc-txt').textContent = 'No se pudo abrir la cámara. Da permiso de cámara a esta página o escanea el código con la cámara del teléfono.'; return; }
    if (!activo) { parar(); return; }
    video.srcObject = flujo; await video.play().catch(() => {});
    type Detector = { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> };
    const BD = (window as unknown as { BarcodeDetector?: new (o: unknown) => Detector }).BarcodeDetector;
    const detector = BD ? new BD({ formats: ['qr_code'] }) : null;
    const { default: jsQR } = detector ? { default: null } : await import('jsqr');
    const ctx2 = lienzo.getContext('2d', { willReadFrequently: true })!;
    const ciclo = async () => {
      if (!activo || leido) return;
      try {
        if (video.readyState >= 2) {
          if (detector) { const r = await detector.detect(video); if (r[0]) return alLeer(r[0].rawValue); }
          else if (jsQR) {
            const w = Math.min(640, video.videoWidth), h = Math.round(video.videoHeight * (w / video.videoWidth));
            lienzo.width = w; lienzo.height = h; ctx2.drawImage(video, 0, 0, w, h);
            const r = jsQR(ctx2.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' }); if (r?.data) return alLeer(r.data);
          }
        }
      } catch { /* cuadro ilegible: sigue */ }
      window.setTimeout(ciclo, 200);
    };
    ciclo();
  })();
}

/** ¿Es un celular o tableta? (la huella y el escáner del QR sólo tienen sentido ahí) */
const esCelular = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Registrar la huella de ESTE celular (queda pendiente de aprobación del comandante). */
function registrarHuella(c: Ctx, alTerminar: () => void) {
  if (!browserSupportsWebAuthn()) { c.aviso('Este navegador no permite registrar la huella. Usa Chrome (Android) o Safari (iPhone) actualizados.', true); return; }
  type Op = Parameters<typeof startRegistration>[0]['optionsJSON'];
  conHuella('Registrar la huella de este celular',
    'Tu teléfono te pedirá la huella, la cara o el PIN con que lo desbloqueas. La huella no sale de tu teléfono.',
    'Registrar con mi huella',
    async () => (await funcion('huella', { accion: 'registro_opciones' })).opciones as Op,
    async (op) => {
      try {
        const respuesta = await startRegistration({ optionsJSON: op });
        const equipo = /iPhone|iPad/i.test(navigator.userAgent) ? 'iPhone' : /Android/i.test(navigator.userAgent) ? 'Android' : 'Computadora';
        await funcion('huella', { accion: 'registro', respuesta, equipo });
        c.aviso('Huella registrada. Ya puedes pasar lista con ella.');
      } catch (err) {
        c.aviso(errorHuella(err, true), true);
      }
    }, alTerminar);
}

// ================================================================ PANTALLA DEL QR (computadora de cabina)
export async function vistaQr(c: Ctx) {
  const raiz = c.raiz;
  if (!tokenCabina()) { c.aviso('Esta computadora no está registrada como equipo de cabina.', true); location.replace('#asistencia'); return; }
  document.body.classList.add('modo-qr');
  raiz.innerHTML = `<main class="qr-pantalla">
    <header class="qr-cab"><img src="${BASE}escudo-192.png" alt="" width="56" height="56"><div><b>SIMUB</b><span>Entrada y salida de guardia</span></div>
      <a class="btn qr-volver" href="#asistencia">Volver al panel</a></header>
    <section class="qr-cuerpo">
      <div class="qr-marco"><div id="qr-img" class="qr-img" aria-label="Código QR de la estación"></div><div class="qr-barra"><i id="qr-avance"></i></div></div>
      <div class="qr-texto">
        <p class="qr-reloj" id="qr-reloj"></p>
        <h1>Registra tu entrada o salida</h1>
        <ol><li>Abre SIMUB en tu celular y entra a <b>Asistencia</b>.</li><li>Toca <b>Escanear QR</b> y apunta a este código.</li><li>Confirma con tu huella o tu cara.</li></ol>
        <p class="tenue">El código cambia cada 30 segundos: una foto del código no sirve después.</p>
        <h2>En guardia ahora</h2><ul id="qr-guardia" class="qr-guardia"><li class="tenue">—</li></ul>
      </div>
    </section></main>`;
  const { toString } = await import('qrcode');
  let vence = 0;
  const pedir = async () => {
    try {
      const r = await rpc<{ codigo: string; vence: string }>('asistencia_qr', { p_token: tokenCabina() });
      vence = new Date(r.vence).getTime();
      const url = `${location.origin}${BASE}panel#entrada/${r.codigo}`;
      const el = document.getElementById('qr-img'); if (el) el.innerHTML = await toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1C1F24', light: '#FFFFFF' } });
    } catch (err) { const el = document.getElementById('qr-img'); if (el) el.innerHTML = `<p class="error-txt">${esc(msj(err))}</p>`; vence = Date.now() + 10000; }
  };
  const lista = async () => {
    const g = await enGuardia().catch(() => []); const el = document.getElementById('qr-guardia'); if (!el) return;
    el.innerHTML = g.map((x) => `<li><b>${esc(x.nombre)}</b><span>desde ${hora(x.entrada)}</span></li>`).join('') || '<li class="tenue">Nadie ha registrado entrada.</li>';
  };
  const tic = () => {
    const ahora = Date.now(); const r = document.getElementById('qr-reloj'); if (!r) return;
    r.textContent = new Date().toLocaleTimeString('es-MX', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    const a = document.getElementById('qr-avance'); if (a) a.style.width = `${Math.max(0, Math.min(100, ((vence - ahora) / 30000) * 100))}%`;
    if (ahora >= vence - 300) { vence = ahora + 60000; pedir(); }
  };
  await pedir(); lista(); tic();
  c.ciclo(tic, 1000); c.ciclo(lista, 20000);
}

// ================================================================ VISTA «ASISTENCIA»
let mesSel = new Date().toLocaleDateString('en-CA', { timeZone: ZONA }).slice(0, 7);   // AAAA-MM
const rangoMes = (m: string) => { const [a, mm] = m.split('-').map(Number);
  // medianoche de Guanajuato (UTC−6, sin horario de verano desde 2022)
  return { desde: new Date(Date.UTC(a, mm - 1, 1, 6)), hasta: new Date(Date.UTC(a, mm, 1, 6)) }; };
const nombreMes = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
const ORIGEN: Record<string, string> = { cabina: 'Cabina', qr: 'QR + huella', manual: 'Manual', cambio_turno: 'Cambio de turno', cierre: 'Cerró sesión', automatico: 'Sin salida (cierre automático)' };
interface EstadoMes { mes: string; cerrado: boolean; cerrado_por: string | null; cerrado_en: string | null; reabierto_por: string | null; motivo_reapertura: string | null; abiertas: number; por_validar: number; sin_salida: number; minutos_validados: number }

let pestAs = 'hoy';
export async function vistaAsistencia(c: Ctx) {
  const yo = c.yo(); const comandante = yo.rol === 'admin' || yo.rol === 'coordinador' || yo.super; const admin = yo.rol === 'admin' || yo.super;
  c.marco('asistencia', 'Asistencia', 'Entrada y salida de guardia y horas de servicio.', '<div id="asis"><p class="tenue">Cargando…</p></div>',
    selectorMes('as-mes', mesSel));
  $<HTMLInputElement>('as-mes').addEventListener('change', (e) => { mesSel = (e.target as HTMLInputElement).value || mesSel; vistaAsistencia(c); });
  const { desde, hasta } = rangoMes(mesSel);
  const [e, mias, huellas] = await Promise.all([
    estado().catch(() => null), rpc<Guardia[]>('asistencia_mias', { p_desde: desde.toISOString(), p_hasta: hasta.toISOString() }).catch(() => []),
    rpc<Huella[]>('mis_huellas').catch(() => [])]);
  const res = comandante ? await rpc<{ personas: Persona[]; guardias: Guardia[] }>('asistencia_resumen', { p_desde: desde.toISOString(), p_hasta: hasta.toISOString() }).catch(() => null) : null;
  const [pend, equipos, altas] = await Promise.all([
    comandante ? rpc<Huella[]>('huellas_pendientes').catch(() => []) : Promise.resolve([] as Huella[]),
    admin ? rpc<Equipo[]>('cabina_listar').catch(() => []) : Promise.resolve([] as Equipo[]),
    admin ? rpc<PersonalAlta[]>('alta_personal').catch(() => []) : Promise.resolve([] as PersonalAlta[])]);
  const caja = document.getElementById('asis'); if (!caja) return;
  const totalMio = mias.reduce((s, g) => s + g.minutos, 0);
  const tokenSinEquipo = Boolean(tokenCabina()) && e && !e.cabina;

  // --- mi guardia
  let html = `<section class="tarjeta as-mia">
    <div class="as-estado ${e?.abierta ? 'on' : ''}"><span class="as-punto" aria-hidden="true"></span>
      <div><b>${e?.abierta ? `En guardia desde las ${hora(e.abierta.entrada)}` : 'Fuera de guardia'}</b>
      <span class="tenue">${e?.abierta ? `${ORIGEN[e.abierta.origen] ?? ''} · lleva ${hm((Date.now() - new Date(e.abierta.entrada).getTime()) / 60000)}` : 'Registra tu entrada al llegar a la estación.'}</span></div></div>
    <div class="as-num"><b>${horasDec(totalMio)}</b><span>horas en ${esc(nombreMes(mesSel))}</span></div>
    <div class="acciones-fila">
      ${e?.cabina ? `<button class="btn primario" id="as-cabina">${e.abierta ? 'Terminar guardia' : 'Iniciar guardia'}</button>
        <a class="btn" href="#qr" title="Pantalla con el código para el personal">Mostrar QR de la estación</a>`
        : e?.aplica === false || !esCelular() ? '' : `<button class="btn primario" id="as-escanear">Escanear QR para ${e?.abierta ? 'salida' : 'entrada'}</button>`}
    </div>
    ${e && !e.cabina && e.aplica ? (esCelular()
      ? `<p class="tenue chica">Fuera de la computadora de cabina, la entrada y la salida se registran con el código QR de la pantalla de la estación y la huella de tu celular.</p>`
      : `<div class="as-al-cel"><div id="as-qr-cel" class="as-qr-cel" aria-hidden="true"></div><div><b>Tu huella y el QR se usan desde tu celular</b>
          <p class="tenue chica">Escanea este código con la cámara de tu celular para abrir Asistencia ahí. Desde el celular registras tu huella una sola vez y después marcas entrada y salida escaneando el QR de la pantalla de la estación.</p>
          ${admin ? '<p class="tenue chica">Si ésta es la computadora de la estación, regístrala abajo en <b>Equipos de cabina</b>: entonces aquí aparecerán «Iniciar guardia» y «Mostrar QR de la estación».</p>' : ''}</div></div>`) : ''}
    ${tokenSinEquipo ? '<p class="alerta-txt">Esta computadora estaba registrada como cabina, pero el registro se dio de baja. <button class="btn chico" id="as-olvidar">Quitar de este equipo</button></p>' : ''}
  </section>`;

  // --- mi huella
  if (e?.aplica) html += `<section class="tarjeta"><div class="fila-tit"><h3>Huella de mi celular</h3>
      ${esCelular() ? '<button class="btn chico" id="as-huella">Registrar la huella de este celular</button>' : ''}</div>
    <p class="tenue chica">La huella o la cara se quedan en tu teléfono: SIMUB sólo recibe la confirmación de que eres tú. Una huella por celular; si cambias de teléfono, el administrador la restablece.</p>
    ${huellas.length ? `<ul class="as-lista">${huellas.map((h) => `<li><span><b>${esc(h.equipo ?? 'Celular')}</b> · registrada ${fh(h.creada_en)}${h.ultimo_uso ? ` · último uso ${fh(h.ultimo_uso)}` : ''}</span>
        <span>${h.aprobada ? `<em class="as-ok">Aprobada</em>` : '<em class="as-pend">Pendiente de aprobar</em>'} <button class="btn chico" data-borrar-huella="${h.id}">Borrar</button></span></li>`).join('')}</ul>`
      : `<p class="tenue">Aún no registras ninguna huella.${esCelular() ? '' : ' Regístrala desde tu celular con el código de arriba.'}</p>`}</section>`;

  // --- mis guardias del mes
  html += `<section class="tarjeta"><div class="fila-tit"><h3>Mis guardias · ${esc(nombreMes(mesSel))}</h3>
      ${mias.length ? '<button class="btn chico" id="as-mi-const">Constancia PDF</button>' : ''}</div>
    ${tablaGuardias(mias, false)}</section>`;

  if (comandante && res) {
    const alertas = res.personas.filter((p) => p.mas_larga > 24 * 60 || p.por_validar || p.sin_salida);
    const hoyTxt = new Date().toLocaleDateString('en-CA', { timeZone: ZONA });
    const deHoy = (f: string | null) => Boolean(f) && new Date(f!).toLocaleDateString('en-CA', { timeZone: ZONA }) === hoyTxt;
    const abiertas = res.guardias.filter((g) => !g.salida);
    const salidasHoy = res.guardias.filter((g) => g.salida && !g.sin_salida && deHoy(g.salida));
    const sinSalida = res.guardias.filter((g) => g.sin_salida);
    const manuales = res.guardias.filter((g) => g.origen_entrada === 'manual' || g.origen_salida === 'manual');
    const validadas = res.guardias.filter((g) => !g.por_validar && !g.sin_salida).reduce((t, g) => t + g.minutos, 0);
    const revisar = res.guardias.filter((g) => g.por_validar || g.sin_salida);
    const hoy = res.guardias.filter((g) => !g.salida || deHoy(g.entrada) || deHoy(g.salida));
    const TABS: [string, string, number | null][] = [['hoy', 'Hoy', hoy.length], ['elemento', 'Por elemento', res.personas.length], ['mes', 'Horas del mes', null], ['revisar', 'Por revisar', revisar.length + pend.length]];
    html += `<section class="as-resumen" aria-label="Resumen">
        <div class="as-k verde"><b>${abiertas.length}</b><span>En estación</span></div><div class="as-k gris"><b>${salidasHoy.length}</b><span>Salidas hoy</span></div>
        <div class="as-k rojo"><b>${sinSalida.length}</b><span>Sin salida</span></div><div class="as-k oro"><b>${manuales.length}</b><span>Capturados a mano</span></div>
        <div class="as-k"><b>${horasDec(validadas)}</b><span>Horas validadas</span></div></section>
      <div class="as-tabs" role="tablist">${TABS.map(([k, t, n]) => `<button type="button" role="tab" class="mchip ${pestAs === k ? 'on' : ''}" aria-selected="${pestAs === k}" data-tab="${k}">${t}${n != null ? ` <small>${n}</small>` : ''}</button>`).join('')}</div>
      <div class="as-tab" data-panel="hoy" ${pestAs === 'hoy' ? '' : 'hidden'}><div class="as-dos"><section class="tarjeta"><h3>Hoy · ${esc(new Date().toLocaleDateString('es-MX', { timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long' }))}</h3>
          ${tablaGuardias(hoy, true)}</section>
        <aside><section class="tarjeta"><h3>Registros abiertos (${abiertas.length})</h3>${abiertas.length ? `<ul class="as-lista">${abiertas.map((g) => `<li><span><b>${esc(g.nombre ?? '')}</b> · desde ${fh(g.entrada)}</span><em class="as-ok">En estación</em></li>`).join('')}</ul>` : '<p class="tenue">Nadie en la estación.</p>'}</section>
          <section class="tarjeta"><h3>QR de pase de lista</h3><p class="tenue chica">Cartel para imprimir y fijar en la estación. El servidor decide entrada o salida y revisa que la persona esté a menos de 200 m.</p>
            <button class="btn" id="as-cartel">Imprimir cartel</button></section></aside></div></div>
      <div class="as-tab" data-panel="elemento" ${pestAs === 'elemento' ? '' : 'hidden'}>
      <section class="tarjeta"><div class="fila-tit"><h3>Horas de servicio · ${esc(nombreMes(mesSel))}</h3>
        <span class="acciones-fila"><button class="btn chico" id="as-manual">Registro manual</button><button class="btn chico" id="as-xls">Excel</button></span></div>
      ${alertas.length ? `<ul class="alerta-txt as-alertas">${alertas.map((p) => `<li><b>${esc(p.nombre)}:</b> ${[
          p.por_validar ? `${p.por_validar} ${p.por_validar === 1 ? 'guardia por revisar' : 'guardias por revisar'}` : '',
          p.sin_salida ? `${p.sin_salida} sin salida (0 h)` : '',
          p.mas_larga > 1440 ? `una guardia de ${hm(p.mas_larga)} seguidas (revisar fatiga)` : ''].filter(Boolean).join('; ')}</li>`).join('')}</ul>` : ''}
      <div class="tabla-caja"><table class="tabla as-tabla"><thead><tr><th>Persona</th><th>Horas</th><th>Guardias</th><th>Más larga</th><th>Por validar</th><th>Ahora</th><th>Huella</th><th></th></tr></thead><tbody>
      ${res.personas.map((p) => `<tr><td><b>${esc(p.nombre)}</b></td><td class="num">${horasDec(p.minutos)}</td><td class="num">${p.guardias}</td>
        <td class="num ${p.mas_larga > 1440 ? 'alerta-txt' : ''}">${p.mas_larga ? hm(p.mas_larga) : '—'}</td><td class="num ${p.por_validar ? 'alerta-txt' : ''}">${p.por_validar || ''}</td>
        <td>${p.abierta ? '<em class="as-ok">En guardia</em>' : ''}</td><td>${p.huellas ? 'Sí' : '<span class="tenue">No</span>'}</td>
        <td><button class="btn chico" data-const="${esc(p.user_id)}" ${p.minutos ? '' : 'disabled'}>Constancia</button></td></tr>`).join('')}
      </tbody></table></div></section></div>
    <div class="as-tab" data-panel="mes" ${pestAs === 'mes' ? '' : 'hidden'}>
    <section class="tarjeta" id="as-mes-caja"><p class="tenue">Cargando el estado del mes…</p></section>
    <section class="tarjeta"><div class="fila-tit"><h3>Guardias registradas</h3>
        <label class="chica"><input type="checkbox" id="as-solo"> Sólo por revisar</label></div>
      <div id="as-guardias">${tablaGuardias(res.guardias, true)}</div></section></div>
    <div class="as-tab" data-panel="revisar" ${pestAs === 'revisar' ? '' : 'hidden'}>
    <section class="tarjeta"><h3>Por revisar (${revisar.length})</h3><p class="tenue chica">Guardias «Sin salida» (0 h hasta que se corrijan con la hora real) y guardias de más de 24 h.</p>
      ${tablaGuardias(revisar, true)}</section>`;
    html += `<section class="tarjeta"><h3>Huellas por aprobar</h3>
      ${pend.length ? `<ul class="as-lista">${pend.map((h) => `<li><span><b>${esc(h.nombre)}</b> · ${esc(h.equipo ?? 'Celular')} · ${fh(h.creada_en)}</span>
        <span><button class="btn chico primario" data-aprobar="${h.id}">Aprobar</button> <button class="btn chico" data-rechazar="${h.id}">Rechazar</button></span></li>`).join('')}</ul>
        <p class="tenue chica">Aprueba sólo si la persona está frente a ti y confirmas que registró la huella en su propio celular.</p>` : '<p class="tenue">No hay huellas pendientes.</p>'}</section></div>`;
  }

  if (admin) {
    html += `<section class="tarjeta"><div class="fila-tit"><h3>Equipos de cabina</h3>
        ${tokenCabina() && e?.cabina ? '<em class="as-ok">Esta computadora es de cabina</em>' : '<button class="btn chico" id="as-reg-cabina">Registrar esta computadora como cabina</button>'}</div>
      <p class="tenue chica">Sólo en estas computadoras el inicio de sesión ofrece abrir guardia y se puede mostrar el QR de la estación. Regístralas desde la propia computadora.</p>
      ${equipos.length ? `<ul class="as-lista">${equipos.map((q) => `<li><span><b>${esc(q.nombre)}</b> · alta ${fh(q.alta_en)} por ${esc(q.alta_por ?? '')}${q.ultimo_uso ? ` · último uso ${fh(q.ultimo_uso)}` : ''}</span>
        <button class="btn chico" data-baja-equipo="${q.id}">Dar de baja</button></li>`).join('')}</ul>` : '<p class="tenue">Ninguna computadora registrada.</p>'}</section>
    <section class="tarjeta"><h3>Códigos para crear cuenta</h3>
      <p class="tenue chica">Una persona del personal con correo registrado puede crear su propia cuenta con un código de un solo uso (vence en 7 días). Entrégalo en persona.</p>
      <div class="tabla-caja"><table class="tabla"><thead><tr><th>Persona</th><th>Correo</th><th>Cuenta</th><th>Código</th><th></th></tr></thead><tbody>
      ${altas.map((p) => `<tr><td><b>${esc(p.nombre)}</b>${p.cargo ? `<br><span class="tenue chica">${esc(p.cargo)}</span>` : ''}</td><td class="chica">${esc(p.email ?? '')}</td>
        <td>${p.cuenta ? '<em class="as-ok">Tiene cuenta</em>' : '<span class="tenue">Sin cuenta</span>'}</td>
        <td class="chica">${p.codigo_vence ? `Vigente hasta ${fh(p.codigo_vence)}` : ''}</td>
        <td>${!p.cuenta && p.email ? `<button class="btn chico" data-codigo="${p.id}" data-nombre="${esc(p.nombre)}">${p.codigo_vence ? 'Nuevo código' : 'Generar código'}</button>` : !p.email ? '<span class="tenue chica">Falta correo</span>' : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="tenue">Sin personal activo.</td></tr>'}
      </tbody></table></div></section>`;
  }
  caja.innerHTML = html;
  const recargar = () => vistaAsistencia(c);

  // --- acciones propias
  document.getElementById('as-cabina')?.addEventListener('click', async () => {
    try { const r = await rpc<{ estado: string; minutos?: number }>('asistencia_cabina', { p_token: tokenCabina(), p_tipo: e?.abierta ? 'salida' : 'entrada' });
      c.aviso(r.estado === 'entrada' ? 'Guardia iniciada.' : r.estado === 'salida' ? `Guardia terminada: ${hm(r.minutos ?? 0)}.` : r.estado === 'descartada' ? 'Guardia de menos de un minuto: no se guardó.' : 'Listo.'); }
    catch (err) { c.aviso(msj(err), true); }
    recargar();
  });
  const qrCel = document.getElementById('as-qr-cel');
  if (qrCel) import('qrcode').then(({ toString }) => toString(`${location.origin}${location.pathname}#asistencia`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#1C1F24', light: '#FFFFFF' } }))
    .then((svg) => { qrCel.innerHTML = svg; }).catch(() => { qrCel.remove(); });
  document.getElementById('as-escanear')?.addEventListener('click', () => abrirEscaner(c, recargar));
  document.getElementById('as-huella')?.addEventListener('click', () => registrarHuella(c, recargar));
  document.getElementById('as-olvidar')?.addEventListener('click', () => { guardarToken(null); recargar(); });
  caja.querySelectorAll<HTMLButtonElement>('[data-borrar-huella]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('¿Borrar esta huella? Tendrás que registrarla y aprobarla otra vez.')) return;
    try { await rpc('huella_borrar', { p_id: +b.dataset.borrarHuella! }); c.aviso('Huella borrada.'); } catch (err) { c.aviso(msj(err), true); }
    recargar();
  }));
  document.getElementById('as-mi-const')?.addEventListener('click', () => constancia(yo.nombre, mias));

  // --- comandante
  if (comandante && res) {
    pintarMes(c, admin);
    caja.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      pestAs = b.dataset.tab!;
      caja.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', String(x === b)); });
      caja.querySelectorAll<HTMLElement>('[data-panel]').forEach((x) => { x.hidden = x.dataset.panel !== pestAs; });
    }));
    document.getElementById('as-cartel')?.addEventListener('click', async () => {
      const aj = await rpc<{ estacion?: string }>('asistencia_ajustes_leer').catch(() => null);
      const { imprimirCartel } = await import('./elemento'); imprimirCartel(aj?.estacion ?? 'SIMUB-01');
    });
    $('as-solo')?.addEventListener('change', (ev) => {
      const solo = (ev.target as HTMLInputElement).checked;
      $('as-guardias').innerHTML = tablaGuardias(solo ? res.guardias.filter((g) => g.por_validar) : res.guardias, true); enlazarFilas();
    });
    const enlazarFilas = () => {
      caja.querySelectorAll<HTMLButtonElement>('[data-corregir]').forEach((b) => b.addEventListener('click', () => corregir(c, res.guardias.find((g) => g.id === +b.dataset.corregir!)!, recargar)));
      caja.querySelectorAll<HTMLButtonElement>('[data-validar]').forEach((b) => b.addEventListener('click', async () => {
        try { await rpc('asistencia_validar', { p_id: +b.dataset.validar! }); c.aviso('Guardia validada.'); } catch (err) { c.aviso(msj(err), true); } recargar();
      }));
      caja.querySelectorAll<HTMLButtonElement>('[data-historial]').forEach((b) => b.addEventListener('click', async () => {
        const h = await rpc<{ en: string; quien: string; motivo: string; antes: { entrada: string; salida: string | null } | null; despues: { entrada: string; salida: string | null } | null }[]>('asistencia_historial', { p_id: +b.dataset.historial! }).catch(() => []);
        cajon('Historial de la guardia', `<div class="bloque">${h.length ? `<ul class="as-lista">${h.map((x) => `<li><span><b>${fh(x.en)}</b> · ${esc(x.quien)}<br>${esc(x.motivo)}${x.antes ? `<br><span class="tenue chica">Antes: ${fh(x.antes.entrada)} – ${fh(x.antes.salida)} · Después: ${fh(x.despues?.entrada)} – ${fh(x.despues?.salida)}</span>` : ''}</span></li>`).join('')}</ul>` : '<p class="tenue">Sin cambios.</p>'}</div>`);
      }));
    };
    enlazarFilas();
    $('as-manual').addEventListener('click', () => manual(c, res.personas, recargar));
    $('as-xls').addEventListener('click', () => descargar(escribirExcel([
      { nombre: 'Horas por persona', filas: [['PERSONA', 'ROL', 'HORAS', 'GUARDIAS', 'MÁS LARGA (H)', 'POR VALIDAR', 'HUELLA'],
        ...res.personas.map((p) => [p.nombre, p.rol, horasDec(p.minutos), p.guardias, horasDec(p.mas_larga), p.por_validar, p.huellas ? 'Sí' : 'No'] as Celda[])], anchos: [28, 14, 10, 10, 14, 12, 8] },
      { nombre: 'Guardias', filas: [['PERSONA', 'ENTRADA', 'SALIDA', 'HORAS', 'ENTRADA POR', 'SALIDA POR', 'POR VALIDAR', 'NOTA', 'CORREGIDA POR'],
        ...res.guardias.map((g) => [g.nombre ?? '', fh(g.entrada), g.salida ? fh(g.salida) : 'En curso', horasDec(g.minutos), ORIGEN[g.origen_entrada] ?? g.origen_entrada,
          g.origen_salida ? ORIGEN[g.origen_salida] ?? g.origen_salida : '', g.por_validar ? 'Sí' : '', g.nota ?? '', g.corregido_por ?? ''] as Celda[])], anchos: [28, 16, 16, 8, 16, 18, 12, 30, 20] },
    ]), `SIMUB_asistencia_${mesSel}.xlsx`));
    caja.querySelectorAll<HTMLButtonElement>('[data-const]').forEach((b) => b.addEventListener('click', () => {
      const p = res.personas.find((x) => x.user_id === b.dataset.const)!; constancia(p.nombre, res.guardias.filter((g) => g.user_id === p.user_id));
    }));
    caja.querySelectorAll<HTMLButtonElement>('[data-aprobar],[data-rechazar]').forEach((b) => b.addEventListener('click', async () => {
      const aprobar = Boolean(b.dataset.aprobar); if (!aprobar && !confirm('¿Rechazar y borrar esta huella?')) return;
      try { await rpc('huella_aprobar', { p_id: +(b.dataset.aprobar ?? b.dataset.rechazar)!, p_aprobar: aprobar }); c.aviso(aprobar ? 'Huella aprobada.' : 'Huella rechazada.'); }
      catch (err) { c.aviso(/propia/.test(String(err)) ? 'No puedes aprobar tu propia huella: pídeselo a otro comandante.' : msj(err), true); }
      recargar();
    }));
  }

  // --- administración
  if (admin) {
    document.getElementById('as-reg-cabina')?.addEventListener('click', () => {
      const { fondo, cerrar } = cajon('Registrar esta computadora como cabina', `<form class="bloque" id="f-cab">
        <p class="tenue">Hazlo sólo en la computadora de la cabina de la estación. Queda guardado en este navegador.</p>
        <label>Nombre del equipo<input name="nombre" required maxlength="60" value="Cabina principal"></label>
        <button class="btn primario">Registrar</button></form>`);
      fondo.querySelector('form')!.addEventListener('submit', async (ev) => {
        ev.preventDefault(); const n = String(new FormData(ev.target as HTMLFormElement).get('nombre')).trim();
        try { const r = await rpc<{ token: string }>('cabina_registrar', { p_nombre: n }); guardarToken(r.token); c.aviso('Computadora registrada como cabina.'); }
        catch (err) { c.aviso(msj(err), true); }
        cerrar(); recargar();
      });
    });
    caja.querySelectorAll<HTMLButtonElement>('[data-baja-equipo]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('¿Dar de baja este equipo de cabina? Ya no podrá abrir guardias ni mostrar el QR.')) return;
      try { await rpc('cabina_baja', { p_id: +b.dataset.bajaEquipo! }); c.aviso('Equipo dado de baja.'); } catch (err) { c.aviso(msj(err), true); }
      recargar();
    }));
    caja.querySelectorAll<HTMLButtonElement>('[data-codigo]').forEach((b) => b.addEventListener('click', () => {
      const { fondo, cerrar } = cajon(`Código de alta · ${b.dataset.nombre}`, `<form class="bloque" id="f-cod">
        <label>Permisos de la cuenta<select name="rol"><option value="guardia">Cabina</option><option value="coordinador">Coordinación</option><option value="admin">Administrador</option></select></label>
        <p class="tenue chica">Si ya había un código vigente, deja de servir.</p><button class="btn primario">Generar código</button></form><div id="cod-res"></div>`);
      fondo.querySelector('form')!.addEventListener('submit', async (ev) => {
        ev.preventDefault(); const rol = String(new FormData(ev.target as HTMLFormElement).get('rol'));
        try {
          const r = await rpc<{ codigo: string; vence: string; correo: string }>('alta_generar', { p_personal: +b.dataset.codigo!, p_rol: rol });
          $('cod-res').innerHTML = `<div class="bloque as-codigo"><p class="tenue">Entrégalo en persona. Sólo se muestra esta vez.</p>
            <p class="as-codigo-txt">${esc(r.codigo)}</p>
            <p>Correo: <b>${esc(r.correo)}</b><br>Vence: ${fh(r.vence)}</p>
            <p class="tenue chica">La persona entra a ${esc(location.origin + BASE)}panel › «Crear mi cuenta», escribe su correo, este código y su contraseña.</p>
            <button class="btn" id="cod-copiar">Copiar instrucciones</button></div>`;
          (ev.target as HTMLFormElement).remove();
          $('cod-copiar').addEventListener('click', () => navigator.clipboard.writeText(
            `Crea tu cuenta del panel SIMUB en ${location.origin}${BASE}panel › «Crear mi cuenta».\nCorreo: ${r.correo}\nCódigo: ${r.codigo} (vence ${fh(r.vence)})`).then(() => c.aviso('Copiado.')));
        } catch (err) { c.aviso(msj(err), true); cerrar(); }
      });
      fondo.querySelector('[data-x]')!.addEventListener('click', recargar);
    }));
  }
}

// ---------------------------------------------------------------- mes: revisar, cerrar, reabrir y ajustes
async function pintarMes(c: Ctx, admin: boolean) {
  const caja = document.getElementById('as-mes-caja'); if (!caja) return;
  const pMes = `${mesSel}-01`;
  let m: EstadoMes;
  try { m = await rpc<EstadoMes>('asistencia_mes_estado', { p_mes: pMes }); } catch (err) { caja.innerHTML = `<p class="error-txt">${esc(msj(err))}</p>`; return; }
  const enCurso = mesSel >= new Date().toLocaleDateString('en-CA', { timeZone: ZONA }).slice(0, 7);
  const pend = m.abiertas + m.por_validar;
  caja.innerHTML = `<div class="fila-tit"><h3>Horas de ${esc(nombreMes(mesSel))}</h3><em class="${m.cerrado ? 'as-cerrado' : 'as-abierto'}">${m.cerrado ? 'Cerrado' : 'Abierto'}</em></div>
    <ul class="as-mes-datos"><li><b>${horasDec(m.minutos_validados)}</b><span>horas validadas</span></li>
      <li><b class="${m.por_validar ? 'alerta-txt' : ''}">${m.por_validar}</b><span>por revisar</span></li>
      <li><b class="${m.sin_salida ? 'alerta-txt' : ''}">${m.sin_salida}</b><span>sin salida (0 h)</span></li>
      <li><b>${m.abiertas}</b><span>en estación</span></li></ul>
    ${m.cerrado ? `<p class="tenue chica">Cerrado por ${esc(m.cerrado_por ?? '—')} el ${fh(m.cerrado_en)}. Un mes cerrado no se puede editar.</p>`
      : m.reabierto_por ? `<p class="tenue chica">Reabierto por ${esc(m.reabierto_por)}: «${esc(m.motivo_reapertura ?? '')}».</p>` : ''}
    ${admin ? `<div class="acciones-fila">
      ${m.cerrado ? '<button class="btn chico" id="mes-reabrir">Reabrir el mes</button>'
        : enCurso ? '<span class="tenue chica">El mes se cierra cuando termine.</span>'
        : `<button class="btn primario chico" id="mes-cerrar" ${pend ? 'disabled' : ''}>Revisar y cerrar el mes</button>${pend ? '<span class="tenue chica">Primero revisa los registros pendientes.</span>' : ''}`}
      ${m.cerrado ? '' : '<button class="btn chico" id="mes-regla">Aplicar «Sin salida» a cierres estimados</button>'}
      <button class="btn chico" id="mes-ajustes">Ajustes del pase de lista</button></div>` : ''}`;
  document.getElementById('mes-cerrar')?.addEventListener('click', async () => {
    if (!confirm(`¿Cerrar las horas de ${nombreMes(mesSel)}? Después ya no se podrán editar.`)) return;
    try { await rpc('asistencia_cerrar_mes', { p_mes: pMes }); c.aviso('Mes cerrado.'); vistaAsistencia(c); } catch (err) { c.aviso(msj(err), true); }
  });
  document.getElementById('mes-reabrir')?.addEventListener('click', () => {
    const { fondo, cerrar } = cajon(`Reabrir ${nombreMes(mesSel)}`, `<form class="bloque"><label>Motivo<input name="motivo" required minlength="5" placeholder="Ej. Falta capturar la guardia del 12"></label>
      <p class="tenue chica">La reapertura queda registrada con tu nombre.</p><button class="btn primario">Reabrir</button></form>`);
    fondo.querySelector('form')!.addEventListener('submit', async (ev) => {
      ev.preventDefault(); const f = new FormData(ev.target as HTMLFormElement);
      try { await rpc('asistencia_reabrir_mes', { p_mes: pMes, p_motivo: String(f.get('motivo')).trim() }); cerrar(); c.aviso('Mes reabierto.'); vistaAsistencia(c); } catch (err) { c.aviso(msj(err), true); }
    });
  });
  document.getElementById('mes-regla')?.addEventListener('click', async () => {
    try {
      const v = await rpc<{ abiertas_vencidas: number; cerradas_con_estimacion: number }>('asistencia_aplicar_sin_salida', { p_mes: pMes, p_aplicar: false });
      const n = v.abiertas_vencidas + v.cerradas_con_estimacion;
      if (!n) { c.aviso('No hay registros que cambiar en este mes.'); return; }
      if (!confirm(`Se marcarán ${n} registro(s) como «Sin salida» con 0 h:\n· ${v.abiertas_vencidas} entrada(s) abiertas de más de 14 h\n· ${v.cerradas_con_estimacion} guardia(s) que el sistema anterior cerró con una salida estimada\n\nDespués podrás corregir cada una con la hora real y un motivo. ¿Aplicar?`)) return;
      await rpc('asistencia_aplicar_sin_salida', { p_mes: pMes, p_aplicar: true }); c.aviso(`${n} registro(s) marcados como «Sin salida».`); vistaAsistencia(c);
    } catch (err) { c.aviso(msj(err), true); }
  });
  document.getElementById('mes-ajustes')?.addEventListener('click', async () => {
    const a = await rpc<{ horas_cierre: number; minutos_rescaneo: number; radio_m: number }>('asistencia_ajustes_leer').catch(() => null);
    const { fondo, cerrar } = cajon('Ajustes del pase de lista', `<form class="bloque">
      <label>Cerrar como «Sin salida» después de (horas)<input name="h" type="number" min="4" max="24" required value="${a?.horas_cierre ?? 14}"></label>
      <label>No registrar un segundo escaneo antes de (minutos)<input name="m" type="number" min="1" max="60" required value="${a?.minutos_rescaneo ?? 10}"></label>
      <label>Distancia máxima a la estación (metros)<input name="r" type="number" min="50" max="2000" step="10" required value="${a?.radio_m ?? 200}"></label>
      <button class="btn primario">Guardar</button></form>`);
    fondo.querySelector('form')!.addEventListener('submit', async (ev) => {
      ev.preventDefault(); const f = new FormData(ev.target as HTMLFormElement);
      try { await rpc('asistencia_ajustes_guardar', { p_horas: +f.get('h')!, p_minutos: +f.get('m')!, p_radio: +f.get('r')! }); cerrar(); c.aviso('Ajustes guardados.'); } catch (err) { c.aviso(msj(err), true); }
    });
  });
}

function tablaGuardias(gs: Guardia[], conAcciones: boolean) {
  if (!gs.length) return '<p class="tenue">No hay guardias en este periodo.</p>';
  return `<div class="tabla-caja"><table class="tabla as-tabla"><thead><tr>${conAcciones ? '<th>Persona</th>' : ''}<th>Entrada</th><th>Salida</th><th>Duración</th><th>Registro</th><th></th></tr></thead><tbody>
    ${gs.map((g) => `<tr class="${g.por_validar ? 'as-pv' : ''}">${conAcciones ? `<td><b>${esc(g.nombre)}</b></td>` : ''}
      <td class="nw">${fh(g.entrada)}</td><td class="nw">${g.sin_salida ? '<em class="as-sin">Sin salida</em>' : g.salida ? fh(g.salida) : '<em class="as-ok">En estación</em>'}</td><td class="num">${g.sin_salida || !g.salida ? '0 h' : hm(g.minutos)}${g.salida && !g.sin_salida && g.por_validar && new Date(g.salida).getTime() - new Date(g.entrada).getTime() > 864e5 ? '<br><span class="alerta-txt chica">no suma: más de 24 h</span>' : ''}</td>
      <td class="chica">${esc(ORIGEN[g.origen_entrada] ?? g.origen_entrada)}${g.origen_salida ? ` → ${esc(ORIGEN[g.origen_salida] ?? g.origen_salida)}` : ''}${g.equipo ? ` · ${esc(g.equipo)}` : ''}
        ${g.origen_entrada === 'manual' || g.origen_salida === 'manual' ? '<br><em class="as-mano">Capturado a mano</em>' : ''}${g.por_validar ? '<br><em class="as-pend">Por validar</em>' : ''}${g.nota ? `<br><span class="tenue">${esc(g.nota)}</span>` : ''}${g.corregido_por ? `<br><span class="tenue">Corregida por ${esc(g.corregido_por)}</span>` : ''}</td>
      <td class="nw">${conAcciones ? `${g.por_validar && !g.sin_salida ? `<button class="btn chico" data-validar="${g.id}">Validar</button> ` : ''}<button class="btn chico" data-corregir="${g.id}">Corregir</button> <button class="btn chico" data-historial="${g.id}" aria-label="Historial">Historial</button>` : ''}</td></tr>`).join('')}
  </tbody></table></div>`;
}

// datetime-local ⇄ fecha (hora de Guanajuato, UTC−6)
const aLocal = (iso: string | null) => iso ? new Date(new Date(iso).getTime() - 6 * 3600e3).toISOString().slice(0, 16) : '';
const deLocal = (v: string) => v ? new Date(`${v}:00-06:00`).toISOString() : null;

function corregir(c: Ctx, g: Guardia, listo: () => void) {
  const { fondo, cerrar } = cajon(`Corregir guardia · ${g.nombre ?? ''}`, `<form class="bloque" id="f-corr">
    <label>Entrada<input type="datetime-local" name="entrada" required value="${aLocal(g.entrada)}"></label>
    <label>Salida<input type="datetime-local" name="salida" required value="${g.sin_salida ? '' : aLocal(g.salida)}"></label>
    <label>Motivo de la corrección<input name="motivo" required minlength="5" placeholder="Ej. Salió a las 08:00, confirmado por el jefe de guardia"></label>
    <p class="tenue chica">Hora y motivo son obligatorios. El cambio queda en la bitácora con tu nombre, la hora y los datos de antes y después. Si la guardia pasa de 24 h, no suma hasta que se valide.</p><button class="btn primario">Guardar corrección</button></form>`);
  fondo.querySelector('form')!.addEventListener('submit', async (ev) => {
    ev.preventDefault(); const f = new FormData(ev.target as HTMLFormElement);
    try { await rpc('asistencia_corregir', { p_id: g.id, p_entrada: deLocal(String(f.get('entrada'))), p_salida: deLocal(String(f.get('salida') ?? '')), p_motivo: String(f.get('motivo')).trim() });
      c.aviso('Guardia corregida.'); cerrar(); listo(); }
    catch (err) { c.aviso(msj(err), true); }
  });
}

function manual(c: Ctx, personas: Persona[], listo: () => void) {
  const { fondo, cerrar } = cajon('Registro manual de guardia', `<form class="bloque" id="f-man">
    <p class="tenue">Para quien no pudo registrar (sin celular, sin batería). Queda marcado como «Manual» con tu nombre.</p>
    <label>Persona<select name="user" required>${personas.map((p) => `<option value="${esc(p.user_id)}">${esc(p.nombre)}</option>`).join('')}</select></label>
    <label>Entrada<input type="datetime-local" name="entrada" required value="${aLocal(new Date().toISOString())}"></label>
    <label>Salida (vacío = sigue en guardia)<input type="datetime-local" name="salida"></label>
    <label>Nota<input name="nota" required minlength="5" placeholder="Ej. Sin batería; lo confirmó el jefe de guardia"></label>
    <button class="btn primario">Registrar</button></form>`);
  fondo.querySelector('form')!.addEventListener('submit', async (ev) => {
    ev.preventDefault(); const f = new FormData(ev.target as HTMLFormElement);
    try { await rpc('asistencia_manual', { p_user: f.get('user'), p_entrada: deLocal(String(f.get('entrada'))), p_salida: deLocal(String(f.get('salida') ?? '')), p_nota: String(f.get('nota')).trim() });
      c.aviso('Guardia registrada.'); cerrar(); listo(); }
    catch (err) { c.aviso(msj(err), true); }
  });
}

async function constancia(nombre: string, gs: Guardia[]) {
  const total = gs.reduce((s, g) => s + g.minutos, 0);
  const { jsPDF } = await import('jspdf'); const doc = new jsPDF({ unit: 'mm', format: 'letter' });
  try { const img = await fetch(`${BASE}escudo-192.png`).then((r) => r.blob()).then((b) => new Promise<string>((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.readAsDataURL(b); }));
    doc.addImage(img, 'PNG', 23, 16, 22, 22); } catch { /* sin escudo */ }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(110, 28, 34); doc.text('BOMBEROS SIMUB VOLUNTARIOS, A.C.', 50, 25);
  doc.setFontSize(11); doc.setTextColor(30, 30, 30); doc.text('Constancia de horas de servicio en guardia', 50, 32);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(11);
  const txt = doc.splitTextToSize(`Se hace constar que ${nombre} cubrió ${gs.length} guardia(s) en ${nombreMes(mesSel)}, con un total de ${horasDec(total)} horas de servicio, según los registros de entrada y salida del sistema de la estación.`, 170) as string[];
  doc.text(txt, 23, 52); let y = 52 + txt.length * 6 + 6;
  doc.setFont('helvetica', 'bold'); doc.text('Entrada', 23, y); doc.text('Salida', 80, y); doc.text('Horas', 137, y); doc.text('Registro', 160, y); y += 2; doc.line(23, y, 193, y); y += 5;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
  for (const g of gs.slice().sort((a, b) => a.entrada.localeCompare(b.entrada))) {
    doc.text(fh(g.entrada), 23, y); doc.text(g.salida ? fh(g.salida) : 'En curso', 80, y); doc.text(String(horasDec(g.minutos)), 137, y);
    doc.text(ORIGEN[g.origen_entrada] ?? g.origen_entrada, 160, y); y += 5.5; if (y > 235) { doc.addPage(); y = 25; }
  }
  doc.setFontSize(11);
  doc.text(`Guanajuato, Gto., a ${new Date().toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })}.`, 23, 248);
  doc.line(70, 264, 146, 264); doc.text('Comandante', 108, 270, { align: 'center' });
  descargar(doc.output('blob'), `Constancia_guardia_${nombre.replace(/\s+/g, '_')}_${mesSel}.pdf`);
}
