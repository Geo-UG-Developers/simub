// SIMUB · panel de la estación: tablero de guardia, reportes, parte de servicio,
// agenda de revisiones, informe mensual y ajustes (sin programar).
import '../seguridad';
import './panel.css';
import 'leaflet/dist/leaflet.css';
import '../mejoras-ui.css';
import './rediseno-panel.css';
import '../accesibilidad';
import L from 'leaflet';
import { I } from '../iconos';
import { FORMULARIOS, MOTIVOS_REVISION, ORDEN_TIPOS } from '../formularios';
import type { Estado } from '../api';
import { columnas, horizontales } from './graficas';
import { MESES_TXT, familia } from './catalogo';
import { vistaAjustes } from './ajustes';
import { leyendaUnidades, tipoUnidad } from './tipos_unidad';
import { alternarTema, aplicarTema, IC_TEMA, temaActual } from './tema';

aplicarTema();
import { entregarPdf, partePdf } from './pdf';
import { activarImportar, paseDeLista, tarjetaImportar, vistaCaptura, vistaInformes, vistaMando, vistaServicio, vistaServicios, type Ctx } from './mando';
import { pararCampo, vistaCampo } from './campo';
import { vistaUnidades } from './unidades';
import { vistaMapa } from './mapa';
import { vistaForestal } from './forestal';
import { vistaHerramientas } from './herramientas';
import { vistaCapacitacion } from './capacitacion';
import { marcarConQr, ofrecerGuardia, vistaAsistencia, vistaQr } from './asistencia';
import { pantallaPase, vistaElemento } from './elemento';
import { crearCuenta, entrarConHuella, guardia as leerGuardia, entrar, rpc as rpcPanel, textoAcceso } from './datos';
import { activarClaves, campoClave } from './clave';
import { alCambiar, avisarVentanas } from './ventanas';
import { activarRespaldo, arrancarSesion, cambioTurno, copiaAutomatica, tarjetaRespaldo, terminarSesion, vistaControl, vistaVoluntarios } from './control';
import { clima, climaTablero, regla303030 } from './clima';
import {
  accion, actualizar, cerrarRevision, codigos, dbp, detalle, guardarConfig, guardarParte, informe, insertar, proponerFecha,
  claveCambiada, mando, type Mando, reportes, revisiones, servicioDesdeReporte, tabla, urlsFotos, yo, type Detalle, type Informe, type Parte, type Reporte, type Revision, type Yo,
} from './datos';

const BASE = import.meta.env.BASE_URL;
const raiz = document.getElementById('app')!;
const esc = (t: unknown) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const fecha = (f: string) => new Date(f).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const fechaLarga = (f: string) => new Date(f).toLocaleString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const horaCorta = (f: string) => new Date(f).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' });
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const minutos = (f: string) => Math.max(0, Math.floor((Date.now() - new Date(f).getTime()) / 60000));
const dur = (m: number | null) => m == null ? '—' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

const ESTADO: Record<Estado, { txt: string; cls: string }> = {
  enviado: { txt: 'Sin ver', cls: 'p-rojo' }, visto: { txt: 'Visto', cls: 'p-dorado' }, en_camino: { txt: 'En camino', cls: 'p-ambar' },
  atendiendo: { txt: 'En el lugar', cls: 'p-ambar' }, cerrado: { txt: 'Cerrado', cls: 'p-verde' }, falso: { txt: 'Falso o duplicado', cls: 'p-gris' },
};
const SIGUIENTES: Estado[] = ['visto', 'en_camino', 'atendiendo'];
const ORDEN_E: Estado[] = ['enviado', 'visto', 'en_camino', 'atendiendo', 'cerrado'];
const ES_CIERRE = (e: Estado) => e === 'cerrado' || e === 'falso';
const ESTADO_REV: Record<string, { txt: string; cls: string }> = {
  solicitada: { txt: 'Por agendar', cls: 'p-rojo' }, propuesta: { txt: 'Fecha propuesta', cls: 'p-ambar' },
  confirmada: { txt: 'Confirmada', cls: 'p-verde' }, realizada: { txt: 'Realizada', cls: 'p-gris' }, cancelada: { txt: 'Cancelada', cls: 'p-gris' },
};
const MOT = Object.fromEntries(MOTIVOS_REVISION);
const ERRORES: Record<string, string> = {
  deshabilitado_en_produccion: 'Borrar datos de prueba está apagado en producción. Solo el desarrollador puede encenderlo a propósito.',
  protegida: 'La cuenta del desarrollador solo la puede cambiar él mismo.', demasiadas_peticiones: 'Demasiadas acciones en un minuto. Espera un momento.',
  solo_admin: 'Solo el Comandante o el responsable de la app pueden hacer esto.', bloqueado: 'Este parte ya está cerrado o firmado: solo un administrador puede corregirlo.',
  firma_invalida: 'La firma no es válida; vuelve a firmar.', transicion_invalida: 'Ese estado ya se había marcado.',
  cerrado: 'Este reporte ya está cerrado.', tiempo_vencido: 'Ya pasaron 2 minutos; ese cambio ya no se puede deshacer.',
  sin_permiso: 'Tu cuenta no tiene permiso para esto.', fecha_pasada: 'La fecha ya pasó.',
  clasificacion_invalida: 'Elige el tipo de servicio.', anulado: 'Este folio está anulado.', texto_vacio: 'Escribe el texto.',
  solo_admin_imp: 'Solo un administrador puede importar.',
};
const ROL_TXT = { admin: 'Administrador', coordinador: 'Coordinación', guardia: 'Cabina', campo: 'Campo (unidad)', elemento: 'Elemento' };

let mio: Yo | null = null;
let correo = '';
let mapa: L.Map | null = null;
let ciclos: number[] = [];
let refrescos: (() => void)[] = [];
let mapa2: L.Map | null = null;
let reloj: number | undefined;

function aviso(txt: string, error = false) {
  const t = document.createElement('div');
  t.className = `toast ${error ? 'error' : ''}`; t.setAttribute('role', 'status'); t.textContent = txt;
  document.body.appendChild(t); setTimeout(() => t.remove(), 4500);
}
function limpiar() {
  document.querySelector('.cajon-fondo')?.remove();
  if (mapa) { mapa.remove(); mapa = null; }
  ciclos.forEach((x) => clearInterval(x)); ciclos = []; refrescos = [];
  if (mapa2) { mapa2.remove(); mapa2 = null; }
  if (reloj) { clearInterval(reloj); reloj = undefined; }
  alarma.parar(); document.body.classList.remove('modo-guardia', 'modo-qr'); pararCampo();
}
const capaBase = (m: L.Map) => {
  m.attributionControl.setPrefix(false);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
};
const pinTipo = (r: { tipo: keyof typeof FORMULARIOS; estado: Estado }) => L.divIcon({
  className: '', iconSize: [30, 30], iconAnchor: [15, 15],
  html: `<span class="pin-p ${r.estado === 'enviado' ? 'parpadea' : ''}" style="background:${FORMULARIOS[r.tipo].color}">${I[r.tipo](16)}</span>`,
});

// ---------------------------------------------------------------- alarma (Web Audio, sin archivos)
const alarma = {
  ctx: null as AudioContext | null, timer: 0 as number | undefined, silencioHasta: 0,
  activar() {
    try { this.ctx ??= new AudioContext(); void this.ctx.resume(); } catch { this.ctx = null; }
  },
  // Sirena de bomberos (tipo «wail» + «yelp»), saturada y comprimida para que suene lo más fuerte posible.
  sonar(duracion = 4.5) {
    if (!this.ctx || Date.now() < this.silencioHasta) return;
    const ctx = this.ctx, t0 = ctx.currentTime + 0.02, fin = t0 + duracion;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 0; comp.ratio.value = 12; comp.attack.value = 0.002; comp.release.value = 0.1;
    const sat = ctx.createWaveShaper(); const curva = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = (i / 512) - 1; curva[i] = Math.tanh(3.2 * x); }
    sat.curve = curva;
    const vol = ctx.createGain(); vol.gain.setValueAtTime(0.0001, t0); vol.gain.exponentialRampToValueAtTime(1, t0 + 0.05);
    vol.gain.setValueAtTime(1, fin - 0.08); vol.gain.exponentialRampToValueAtTime(0.0001, fin);
    sat.connect(comp).connect(vol).connect(ctx.destination);
    const voz = (tipo: OscillatorType, mult: number, g: number) => {
      const o = ctx.createOscillator(), ga = ctx.createGain(); o.type = tipo; ga.gain.value = g;
      // primera mitad «wail» (sube y baja lento), segunda mitad «yelp» (rápido)
      let t = t0; const mitad = t0 + duracion * 0.55;
      o.frequency.setValueAtTime(600 * mult, t);
      while (t < mitad) { o.frequency.linearRampToValueAtTime(1500 * mult, t + 0.55); o.frequency.linearRampToValueAtTime(650 * mult, t + 1.1); t += 1.1; }
      while (t < fin) { o.frequency.linearRampToValueAtTime(1600 * mult, t + 0.12); o.frequency.linearRampToValueAtTime(700 * mult, t + 0.24); t += 0.24; }
      o.connect(ga).connect(sat); o.start(t0); o.stop(fin);
    };
    voz('sawtooth', 1, 0.7); voz('square', 0.5, 0.45); voz('square', 1.005, 0.35);
  },
  probar() { this.activar(); const s = this.silencioHasta; this.silencioHasta = 0; this.sonar(2.5); this.silencioHasta = s; },
  iniciar() { if (this.timer) return; this.sonar(); this.timer = window.setInterval(() => this.sonar(), 6000); },
  parar() { if (this.timer) { clearInterval(this.timer); this.timer = undefined; } },
};
let wakeLock: { release(): Promise<void> } | null = null;
async function pantallaEncendida() {
  try { wakeLock = await (navigator as unknown as { wakeLock: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock.request('screen'); } catch { /* no soportado */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wakeLock) pantallaEncendida(); });

// ---------------------------------------------------------------- acceso
const activarVerClave = () => activarClaves(raiz);
// Dirección limpia: /panel en lugar de /panel.html (GitHub Pages sirve las dos).
if (/\/panel\.html$/.test(location.pathname)) history.replaceState(null, '', location.pathname.replace(/\.html$/, '') + location.search + location.hash);
const URL_PANEL = location.origin + location.pathname;
// Llegó escaneando el QR impreso de la estación (…/guardia/?e=SIMUB-01 → /panel?pase=SIMUB-01).
const PASE = 'simub-pase';
{
  const e = new URLSearchParams(location.search).get('pase');
  if (e && /^[A-Za-z0-9-]{1,20}$/.test(e)) { try { sessionStorage.setItem(PASE, e.toUpperCase()); } catch { /* */ } history.replaceState(null, '', location.pathname); }
}
const pasePendiente = () => { try { return sessionStorage.getItem(PASE); } catch { return null; } };
const quitarPase = () => { try { sessionStorage.removeItem(PASE); } catch { /* */ } };

function pantallaAcceso(mensaje = '', ok = '') {
  limpiar();
  raiz.innerHTML = `
  <main class="acceso"><form class="caja-acceso" id="form" autocomplete="off">
    <img src="${BASE}escudo-192.png" alt="" class="escudo-acc"><h1>Panel de la estación</h1>
    <p class="tenue">Bomberos SIMUB Voluntarios, A.C.</p>
    ${pasePendiente() ? `<p class="ok-txt" role="status">Pase de lista en la estación ${esc(pasePendiente())}: entra para continuar.</p>` : ''}
    <label>Usuario o número de elemento<input type="text" id="correo" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
    ${campoClave('clave', 'Contraseña', 'current-password')}
    ${mensaje ? `<p class="error-txt" role="alert">${esc(mensaje)}</p>` : ''}
    ${ok ? `<p class="ok-txt" role="status">${esc(ok)}</p>` : ''}
    <button class="btn primario" type="submit">Entrar</button>
    <button class="btn btn-huella" type="button" id="con-huella">Entrar con huella</button>
    <p class="tenue chica">¿Olvidaste tu contraseña? Pídela al Admin. Maestro: las contraseñas solo las asigna y cambia él.</p>
    <p class="tenue chica">¿Eres del personal y te dieron un código de alta? <a href="#" id="crear-cuenta">Crear mi cuenta</a></p>
    <p class="credito"><img src="${BASE}geoug.png" alt=""> GEO UG Developers</p>
  </form></main>`;
  activarVerClave();
  $('crear-cuenta').addEventListener('click', (e) => { e.preventDefault(); pantallaAlta(); });
  $('con-huella').addEventListener('click', async () => {
    const b = $<HTMLButtonElement>('con-huella'); b.disabled = true; b.textContent = 'Esperando tu huella…';
    const usuario = $<HTMLInputElement>('correo').value.trim();
    const r = await entrarConHuella(usuario);
    if (!r.ok) { pantallaAcceso(r.mensaje); $<HTMLInputElement>('correo').value = usuario; return; }
    avisarVentanas('sesion'); iniciar();
  });
  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = (e.target as HTMLFormElement).querySelector<HTMLButtonElement>('button[type=submit]')!; b.disabled = true; b.textContent = 'Verificando…';
    const correoTxt = $<HTMLInputElement>('correo').value.trim();
    const r = await entrar(correoTxt, $<HTMLInputElement>('clave').value);
    if (!r.ok) { pantallaAcceso(textoAcceso(r)); $<HTMLInputElement>('correo').value = correoTxt; return; }
    avisarVentanas('sesion'); iniciar();
  });
}
// Crear cuenta: sólo con el correo registrado en el personal y el código de alta que entrega el Admin. Maestro.
function pantallaAlta(mensaje = '', datos: { correo?: string; codigo?: string } = {}) {
  limpiar();
  raiz.innerHTML = `<main class="acceso"><form class="caja-acceso" id="form-alta" autocomplete="off">
    <img src="${BASE}escudo-192.png" alt="" class="escudo-acc"><h1>Crear mi cuenta</h1>
    <p class="tenue">Escribe tu número de elemento o tu correo y el código de activación que te entregó el administrador (con o sin guion).
      Si el administrador no registró tu correo, el que escribas aquí quedará como el correo de tu cuenta.</p>
    <label>Número de elemento o correo<input type="text" id="a-correo" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${esc(datos.correo ?? '')}"></label>
    <label>Código de alta<input id="a-codigo" required placeholder="XXXXX-XXXXX" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="20" value="${esc(datos.codigo ?? '')}"></label>
    ${campoClave('a-clave1', 'Contraseña (mínimo 10 caracteres)', 'new-password')}${campoClave('a-clave2', 'Repítela', 'new-password')}
    ${mensaje ? `<p class="error-txt" role="alert">${esc(mensaje)}</p>` : ''}
    <button class="btn primario" type="submit">Crear cuenta</button>
    <p class="tenue chica"><a href="#" id="a-volver">Ya tengo cuenta: entrar</a></p></form></main>`;
  activarVerClave();
  $('a-volver').addEventListener('click', (e) => { e.preventDefault(); pantallaAcceso(); });
  $('form-alta').addEventListener('submit', async (e) => {
    e.preventDefault();
    const correo = $<HTMLInputElement>('a-correo').value.trim(), codigo = $<HTMLInputElement>('a-codigo').value.trim();
    const c1 = $<HTMLInputElement>('a-clave1').value, c2 = $<HTMLInputElement>('a-clave2').value;
    if (c1.length < 10) return pantallaAlta('La contraseña debe tener al menos 10 caracteres.', { correo, codigo });
    if (c1 !== c2) return pantallaAlta('Las dos contraseñas no coinciden.', { correo, codigo });
    const b = (e.target as HTMLFormElement).querySelector<HTMLButtonElement>('button[type=submit]')!; b.disabled = true; b.textContent = 'Creando…';
    const r = await crearCuenta(correo, codigo, c1);
    if (!r.ok) return pantallaAlta(r.mensaje, { correo, codigo });
    const ent = await entrar(correo, c1);
    if (!ent.ok) return pantallaAcceso('', 'Cuenta creada. Ya puedes entrar con tu número (o correo) y tu contraseña.');
    avisarVentanas('sesion'); iniciar();
  });
}
// Al abrir el enlace del correo de recuperación, Supabase avisa con PASSWORD_RECOVERY.
function pantallaNuevaClave(mensaje = '') {
  limpiar();
  raiz.innerHTML = `<main class="acceso"><form class="caja-acceso" id="form-nueva">
    <img src="${BASE}escudo-192.png" alt="" class="escudo-acc"><h1>Contraseña nueva</h1>
    <p class="tenue">${obligado ? '<b>Es tu primer ingreso:</b> crea tu propia contraseña. La que te entregaron deja de servir. ' : ''}Usa al menos 10 caracteres. Una frase larga es más segura y fácil de recordar.</p>
    ${campoClave('nueva1', 'Contraseña nueva', 'new-password')}${campoClave('nueva2', 'Repítela', 'new-password')}
    ${mensaje ? `<p class="error-txt" role="alert">${esc(mensaje)}</p>` : ''}
    <button class="btn primario" type="submit">Guardar contraseña</button></form></main>`;
  activarVerClave();
  $('form-nueva').addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = $<HTMLInputElement>('nueva1').value, b = $<HTMLInputElement>('nueva2').value;
    if (a.length < 10) return pantallaNuevaClave('Debe tener al menos 10 caracteres.');
    if (a !== b) return pantallaNuevaClave('Las dos contraseñas no coinciden.');
    const { error } = await dbp.auth.updateUser({ password: a });
    if (error) return pantallaNuevaClave(/same|different/i.test(error.message) ? 'Debe ser distinta a la contraseña que te dieron.' : 'No se pudo guardar. El enlace pudo haber vencido: pide otro.');
    await claveCambiada().catch(() => {}); obligado = false; recuperando = false;
    history.replaceState(null, '', location.pathname);
    aviso('Contraseña actualizada.'); iniciar();
  });
}
let recuperando = false;
let obligado = false;
dbp.auth.onAuthStateChange((evento) => { if (evento === 'PASSWORD_RECOVERY') { recuperando = true; pantallaNuevaClave(); } });

async function iniciar() {
  if (recuperando || /type=recovery/.test(location.hash)) return;   // espera la pantalla de contraseña nueva
  const { data } = await dbp.auth.getSession();
  if (!data.session || data.session.user.is_anonymous) return pantallaAcceso();
  correo = data.session.user.email ?? '';
  try { mio = await yo(); } catch { mio = null; }
  if (!mio) {
    raiz.innerHTML = `<main class="acceso"><div class="caja-acceso"><h1>Cuenta sin permiso</h1>
      <p class="tenue">Tu cuenta (${esc(correo)}) todavía no está dada de alta en el panel. Pide al administrador que te agregue.</p>
      <button class="btn" id="salir">Salir</button></div></main>`;
    $('salir').addEventListener('click', salir); return;
  }
  if (mio.suspendida) {
    raiz.innerHTML = `<main class="acceso"><div class="caja-acceso"><h1>Cuenta suspendida</h1>
      <p class="tenue">Tu cuenta está suspendida: no puedes entrar ni pasar lista. Habla con el administrador.</p>
      <button class="btn" id="salir">Salir</button></div></main>`;
    $('salir').addEventListener('click', salir); return;
  }
  const pase = pasePendiente();
  if (pase && mio.rol !== 'campo') {
    quitarPase();
    return pantallaPase(raiz, pase, () => { document.body.classList.remove('modo-elemento'); location.hash = mio?.rol === 'elemento' ? '#e/inicio' : '#asistencia'; iniciar(); });
  }
  if (mio.rol === 'elemento') { ir(); return; }
  await arrancarSesion(data.session.user.id);
  ir();
  copiaAutomatica(ctx);
  if (mio.rol !== 'campo') ofrecerGuardia(ctx);
}
/** ¿La cuenta tiene esta sección del menú? (el servidor también lo revisa) */
const permitida = (id: string) => !mio?.permisos || mio.super || mio.permisos.includes(id);
async function salir() { limpiar(); await terminarSesion('cierre'); await dbp.auth.signOut(); mio = null; avisarVentanas('sesion'); history.replaceState(null, '', location.pathname); pantallaAcceso(); }

// ---------------------------------------------------------------- marco
const SECCIONES: { id: string; txt: string; ic: (n: number) => string; roles?: string[]; ventana?: string }[] = [
  { id: 'campo', txt: 'Campo (unidad)', ic: I.unidad, roles: ['campo'] },
  { id: 'mando', txt: 'Centro de mando', ic: I.unidad, roles: ['admin', 'coordinador', 'guardia'] },
  { id: 'captura', txt: 'Generar servicio', ic: I.mas, roles: ['admin', 'coordinador', 'guardia'] },
  { id: 'guardia', txt: 'Tablero de guardia', ic: I.campana, roles: ['admin', 'coordinador', 'guardia'], ventana: 'simub-tablero' },
  { id: 'reportes', txt: 'Reportes de la app', ic: I.campana, roles: ['admin', 'coordinador', 'guardia'] },
  { id: 'servicios', txt: 'Servicios y partes', ic: I.lista, roles: ['admin', 'coordinador', 'guardia'] },
  { id: 'unidades', txt: 'Unidades y equipo', ic: I.caja },
  { id: 'mapa', txt: 'Mapa operativo', ic: I.pin },
  { id: 'forestal', txt: 'Incendios', ic: I.incendio, roles: ['admin', 'coordinador', 'guardia'] },
  { id: 'herramientas', txt: 'Herramientas', ic: I.gps },
  { id: 'agenda', txt: 'Revisiones', ic: I.calendario, roles: ['admin', 'coordinador', 'guardia'] },
  { id: 'asistencia', txt: 'Asistencia', ic: I.check, roles: ['admin', 'coordinador', 'guardia'] },
  { id: 'informe', txt: 'Informes', ic: I.noticias, roles: ['admin'] },
  { id: 'capacitacion', txt: 'Capacitación', ic: I.check, roles: ['admin', 'coordinador'] },
  { id: 'voluntarios', txt: 'Voluntariado', ic: I.mano, roles: ['admin'] },
  { id: 'control', txt: 'Control interno', ic: I.lista, roles: ['admin'] },
  { id: 'ajustes', txt: 'Ajustes', ic: I.escudo, roles: ['admin'] },
];
function marco(activa: string, titulo: string, sub: string, contenido: string, acciones = '') {
  raiz.innerHTML = `
  <div class="marco">
    <aside class="lateral">
      <a class="logo" href="#mando"><img src="${BASE}escudo-192.png" alt=""><span><b>SIMUB</b><small>Panel de la estación</small></span></a>
      <nav aria-label="Secciones">${SECCIONES.filter((s) => (!s.roles || s.roles.includes(mio!.rol)) && permitida(s.id)).map((s) =>
        `<a href="#${s.id}" class="${s.id === activa ? 'on' : ''}" ${s.id === activa ? 'aria-current="page"' : ''} ${s.ventana ? `target="${s.ventana}" title="Se abre en otra ventana: déjala en la segunda pantalla"` : ''}>${s.ic(18)}<span>${s.txt}</span><em id="n-${s.id}"></em></a>`).join('')}</nav>
      <div class="pie-lateral"><span class="chica">En turno</span><b>${esc(mio!.nombre || correo)}</b><span>${esc(mio!.cargo || ROL_TXT[mio!.rol])}</span>
        <button class="btn salir-lat tema-lat" id="tema-lat" aria-label="Cambiar a tema ${temaActual() === 'oscuro' ? 'claro' : 'oscuro'}">${IC_TEMA[temaActual() === 'oscuro' ? 'claro' : 'oscuro']} Tema ${temaActual() === 'oscuro' ? 'claro' : 'oscuro'}</button>
        <button class="btn salir-lat" id="turno-lat">Cambio de turno</button>
        ${mio!.alertas_vinculado ? '' : '<span class="alerta-txt">Falta vincular el grupo de Telegram</span>'}
        <button class="btn salir-lat" id="salir">Cerrar sesión</button>
        <span class="credito"><img src="${BASE}geoug-clara.png" alt=""> GEO UG Developers</span></div>
    </aside>
    <main class="contenido">
      <header class="cabecera"><div><h1>${titulo}</h1><p class="tenue">${sub}</p></div><div class="acciones">${acciones}</div></header>
      ${contenido}
    </main>
  </div>`;
  $('salir').addEventListener('click', salir);
  $('turno-lat').addEventListener('click', () => ctx.turno());
  $('tema-lat').addEventListener('click', () => {
    const t = alternarTema(), otro = t === 'oscuro' ? 'claro' : 'oscuro', b = $('tema-lat');
    b.innerHTML = `${IC_TEMA[otro]} Tema ${otro}`; b.setAttribute('aria-label', `Cambiar a tema ${otro}`);
  });
  revisiones(new Date(Date.now() - 864e5)).then((vs) => {
    const n = vs.filter((v) => v.estado === 'solicitada').length; const e = document.getElementById('n-agenda'); if (e) e.textContent = n ? String(n) : '';
  }).catch(() => {});
}

// Contexto para los módulos de servicios (centro de mando, partes, informes).
const ctx: Ctx = {
  raiz, rol: () => mio!.rol, marco, aviso, errores: ERRORES,
  ciclo: (fn, ms) => { ciclos.push(window.setInterval(fn, ms)); refrescos.push(fn); },
  nuevoMapa: (id) => { mapa = L.map(id); capaBase(mapa); return mapa; },
  yo: () => mio!,
  turno: () => cambioTurno(ctx, mio!, async () => { mio = await yo(); ir(); if (mio && mio.rol !== 'campo') { await ofrecerGuardia(ctx); paseDeLista(ctx, await leerGuardia().catch(() => undefined), () => ir()); } }),
};

// ================================================================ TABLERO DE GUARDIA
// Jerarquía: 1) lo que hay que atender (izquierda, arriba) · 2) el mapa (centro, lo más grande)
// · 3) contexto: clima y riesgo, unidades y pendientes (derecha, compacto).
// Vista de 1 mapa (todo junto, con capas) o de 2 mapas (servicios y reportes | unidades y oficiales); tema oscuro o claro.
type PrefTablero = { modo: 'uno' | 'dos'; tema: 'oscuro' | 'claro'; base: 'calles' | 'topo' | 'satelite' };
const PREF_TB = 'simub-tablero';
function prefTablero(): PrefTablero {
  try { const p = JSON.parse(localStorage.getItem(PREF_TB) ?? '{}');
    return { modo: p.modo === 'dos' ? 'dos' : 'uno', tema: p.tema === 'claro' ? 'claro' : 'oscuro', base: ['topo', 'satelite'].includes(p.base) ? p.base : 'calles' }; }
  catch { return { modo: 'uno', tema: 'oscuro', base: 'calles' }; }
}
function guardarPrefTablero(p: PrefTablero) { try { localStorage.setItem(PREF_TB, JSON.stringify(p)); } catch { /* sin almacenamiento */ } }

// Mapas base del tablero: calles (OpenStreetMap), topográfico con relieve y curvas de nivel (OpenTopoMap) y satélite (Esri).
const BASES_TB = {
  calles: { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', o: { maxZoom: 19, attribution: '© OpenStreetMap' } },
  topo: { url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', o: { maxZoom: 17, attribution: '© OpenStreetMap · © OpenTopoMap (CC-BY-SA)' } },
  satelite: { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', o: { maxZoom: 19, attribution: 'Esri' } },
} as const;
const IC_TB = {
  uno: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/></svg>',
  dos: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2" y="4" width="9" height="16" rx="2"/><rect x="13" y="4" width="9" height="16" rx="2"/></svg>',
  oscuro: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  claro: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  calles: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 3 5 21M15 3l4 18M12 5v2M12 11v2M12 17v2"/></svg>',
  topo: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M2 20 9 8l4 6 3-4 6 10z"/></svg>',
  satelite: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
};

function vistaGuardia() {
  document.body.classList.add('modo-guardia');
  const pref = prefTablero();
  const seg = (id: string, etq: string, ops: [keyof typeof IC_TB, string][], val: string) => `<div class="tg-seg" role="group" aria-label="${etq}" id="${id}">${ops.map(([v, t]) =>
    `<button type="button" data-v="${v}" aria-pressed="${v === val}" title="${t}" aria-label="${t}">${IC_TB[v]}</button>`).join('')}</div>`;
  raiz.innerHTML = `
  <div class="tb tg ${pref.tema} base-${pref.base}" id="tg">
    <header class="tg-barra">
      <div class="tg-marca"><img src="${BASE}escudo-192.png" alt=""><div><b>Tablero de guardia</b><span id="tb-red">Conectando…</span></div></div>
      <div class="tg-cont" id="tg-cont" aria-live="polite"></div>
      <div class="tg-turno" id="tb-turno"></div>
      <div class="tg-hora"><b id="tb-reloj"></b><span id="tb-fecha"></span></div>
      <div class="tg-acc">
        <button class="btn tg-btn tg-sirena" id="g-activar">${I.campana(16)} Activar sirena</button>
        <button class="btn tg-btn" id="g-silencio" hidden>Silenciar 1 min</button>
        ${seg('tg-modo', 'Número de mapas', [['uno', 'Un mapa con todas las capas'], ['dos', 'Dos mapas: servicios | unidades y oficiales']], pref.modo)}
        ${seg('tg-base', 'Tipo de mapa', [['calles', 'Mapa de calles'], ['topo', 'Topográfico: relieve y curvas de nivel'], ['satelite', 'Satélite']], pref.base)}
        ${seg('tg-tema', 'Tema', [['oscuro', 'Tema oscuro'], ['claro', 'Tema claro']], pref.tema)}
        <details class="tg-mas"><summary class="btn tg-btn">Más</summary><div>
          <button class="btn tg-btn" id="g-probar">Probar sirena</button>
          <button class="btn tg-btn" id="g-pantalla">Pantalla completa</button>
          <button class="btn tg-btn" id="g-turno">Cambio de turno</button>
          <a class="btn tg-btn" href="#mando">Salir del tablero</a></div></details>
      </div>
    </header>
    <main class="tg-grid">
      <section class="tg-panel tg-atender" aria-label="Por atender"><h2>Por atender <em id="tg-n"></em></h2><div class="tg-lista" id="tg-lista"></div></section>
      <section class="tg-mapas ${pref.modo}" id="tg-mapas"></section>
      <section class="tg-der">
        <div class="tg-panel" id="tb-clima"><div class="tg-sin">Cargando clima…</div></div>
        <div class="tg-panel"><h2>Unidades <em class="tg-neutro" id="tg-ud-n"></em></h2><div class="tg-unidades" id="tb-unid"></div><div id="tg-ley-ud"></div></div>
        <div class="tg-panel tg-crece"><h2>Pendientes del turno</h2><ul class="tg-avisos" id="tb-avisos"></ul></div>
      </section>
    </main>
  </div>`;
  const pintarReloj = () => {
    const d = new Date(), r = document.getElementById('tb-reloj'), f = document.getElementById('tb-fecha');
    if (r) r.textContent = d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
    if (f) { const t = d.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' }); f.textContent = t[0].toUpperCase() + t.slice(1); }
  };
  pintarReloj(); reloj = window.setInterval(pintarReloj, 1000);

  // ------------------------------------------------ mapas: 1 (todo con capas) o 2 (servicios | territorio)
  type Capas = { rep: L.LayerGroup; serv: L.LayerGroup; unid: L.LayerGroup; ofi: L.LayerGroup; ctx: L.LayerGroup | null };
  let capas: Capas; let encuadrar = true;
  const visibles = { rep: true, serv: true, unid: true, ofi: true };
  const leyenda = `<div class="tg-ley"><span><i class="tg-l-rep"></i>Reporte de la app</span><span><i class="tg-l-serv"></i>Servicio</span><span><i class="tg-l-unid"></i>Unidad</span><span><i class="tg-l-ofi"></i>Oficial</span></div>`;
  const bases = new Map<L.Map, L.TileLayer>();
  const ponerBase = (m: L.Map) => {
    bases.get(m)?.remove(); m.attributionControl.setPrefix(false);
    const b = BASES_TB[pref.base]; const capa = L.tileLayer(b.url, { ...b.o, subdomains: 'abc' }).addTo(m); capa.bringToBack(); bases.set(m, capa);
  };
  const montarMapas = (modo: PrefTablero['modo']) => {
    if (mapa) { mapa.remove(); mapa = null; } if (mapa2) { mapa2.remove(); mapa2 = null; }
    const cont = $('tg-mapas'); cont.className = `tg-mapas ${modo}`;
    cont.innerHTML = modo === 'uno'
      ? `<div class="tg-mapa"><div class="tg-mapa-cab"><h2>Vista general de la ciudad</h2><div class="tg-capas" id="tg-capas">${(['rep', 'serv', 'unid', 'ofi'] as const).map((k) =>
          `<button type="button" data-capa="${k}" aria-pressed="${visibles[k]}"><i class="tg-l-${k}"></i>${{ rep: 'Reportes', serv: 'Servicios', unid: 'Unidades', ofi: 'Oficiales' }[k]}</button>`).join('')}</div></div>
          <div id="mapa"></div>${leyenda}</div>`
      : `<div class="tg-mapa"><div class="tg-mapa-cab"><h2>Servicios y reportes de la app</h2></div><div id="mapa"></div></div>
         <div class="tg-mapa"><div class="tg-mapa-cab"><h2>Unidades y oficiales en territorio</h2></div><div id="mapa2"></div></div>`;
    mapa = L.map('mapa', { zoomControl: true }).setView([21.019, -101.257], 13); ponerBase(mapa);
    if (modo === 'uno') {
      capas = { rep: L.layerGroup(), serv: L.layerGroup(), unid: L.layerGroup(), ofi: L.layerGroup(), ctx: null };
      (Object.keys(visibles) as (keyof typeof visibles)[]).forEach((k) => { if (visibles[k]) capas[k].addTo(mapa!); });
      $('tg-capas').addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-capa]'); if (!b || !mapa) return;
        const k = b.dataset.capa as keyof typeof visibles; visibles[k] = !visibles[k]; b.setAttribute('aria-pressed', String(visibles[k]));
        visibles[k] ? capas[k].addTo(mapa) : capas[k].remove();
      });
    } else {
      mapa2 = L.map('mapa2', { zoomControl: true }).setView([21.019, -101.257], 13); ponerBase(mapa2);
      capas = { rep: L.layerGroup().addTo(mapa), serv: L.layerGroup().addTo(mapa), unid: L.layerGroup().addTo(mapa2), ofi: L.layerGroup().addTo(mapa2), ctx: L.layerGroup().addTo(mapa2) };
    }
    encuadrar = true;
  };
  montarMapas(pref.modo);

  const elegir = (id: string, fn: (v: string) => void) => $(id).addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-v]'); if (!b) return;
    $(id).querySelectorAll('[data-v]').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); fn(b.dataset.v!);
  });
  elegir('tg-modo', (v) => { pref.modo = v as PrefTablero['modo']; guardarPrefTablero(pref); montarMapas(pref.modo); cargar(); avisarVentanas(); });
  const clases = () => { $('tg').className = `tb tg ${pref.tema} base-${pref.base}`; };
  elegir('tg-tema', (v) => { pref.tema = v as PrefTablero['tema']; guardarPrefTablero(pref); clases(); });
  elegir('tg-base', (v) => { pref.base = v as PrefTablero['base']; guardarPrefTablero(pref); clases(); [mapa, mapa2].forEach((m) => { if (m) ponerBase(m); }); });

  let activado = false;
  $('g-activar').addEventListener('click', () => {
    alarma.activar(); pantallaEncendida(); activado = true;
    $('g-activar').hidden = true; $('g-silencio').hidden = false; aviso('Sirena activa: sonará con cada reporte nuevo hasta que alguien toque «Enterado».');
    cargar();
  });
  $('g-silencio').addEventListener('click', () => { alarma.silencioHasta = Date.now() + 60000; aviso('Sirena en silencio 1 minuto.'); });
  $('g-turno').addEventListener('click', () => ctx.turno());
  $('g-probar').addEventListener('click', () => { alarma.probar(); aviso('Si no se oye fuerte, sube el volumen o conecta una bocina.'); });
  $('g-pantalla').addEventListener('click', () => { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {}); });
  let CATN: Record<string, { nombre: string; color: string; grupo?: string }> = {};
  tabla<{ id: string; nombre: string; color: string; grupo?: string }>('catalogo_servicios', 'orden').then((xs) => { CATN = Object.fromEntries(xs.map((x) => [x.id, x])); }).catch(() => {});
  const pintarClima = async () => { const k = await clima(); const e = document.getElementById('tb-clima'); if (e) e.innerHTML = climaTablero(k); };
  pintarClima(); ctx.ciclo(pintarClima, 15 * 60000);

  // etapas de un servicio, en orden: la primera que falta es donde va
  const ETAPAS: { k: keyof Mando['servicios'][number]; txt: string; cls: string }[] = [
    { k: 'h_despacho', txt: 'Por despachar', cls: 'e0' }, { k: 'h_llegada', txt: 'En camino', cls: 'e1' },
    { k: 'h_disponible', txt: 'En la escena', cls: 'e2' }, { k: 'h_base', txt: 'Regresando', cls: 'e3' }];
  const etapa = (sv: Mando['servicios'][number]) => ETAPAS.find((x) => !sv[x.k]) ?? { txt: 'En base', cls: 'e3' };
  const tiempo = (mi: number) => mi < 60 ? `${mi}<small>m</small>` : `${Math.floor(mi / 60)}<small>h</small>${String(mi % 60).padStart(2, '0')}`;
  const barra = (partes: { n: number; cls: string; t: string }[], total = partes.reduce((s, p) => s + p.n, 0)) =>
    total ? partes.filter((p) => p.n).map((p) => `<i class="${p.cls}" style="flex:${p.n}" title="${p.t}: ${p.n}"></i>`).join('') : '<i class="vacia"></i>';

  const cargar = async () => {
    let xs: Reporte[], vs: Revision[], m: Mando | null;
    try { [xs, vs, m] = await Promise.all([reportes(new Date(Date.now() - 864e5)), revisiones(new Date(Date.now() - 864e5)), mando().catch(() => null)]); }
    catch { $('tb-red').innerHTML = '<span class="tg-sin-red">SIN CONEXIÓN · revisa el internet</span>'; return; }
    if (!document.getElementById('tg-lista')) return;
    $('tb-red').innerHTML = `<i class="tg-punto"></i> En línea · ${horaCorta(new Date().toISOString())}`;
    const activos = xs.filter((r) => !ES_CIERRE(r.estado)), nuevos = activos.filter((r) => r.estado === 'enviado');
    if (nuevos.length && activado) alarma.iniciar(); else alarma.parar();
    document.title = nuevos.length ? `(${nuevos.length}) NUEVO · SIMUB` : 'SIMUB · Tablero de guardia';
    const g = m?.guardia, uds = m?.unidades ?? [], servs = m?.servicios ?? [], pos = m?.posiciones ?? [];
    const oficiales = pos.filter((p) => p.tipo === 'oficial').length;
    $('tb-turno').innerHTML = g ? `<em class="tg-pill ${g.turno === 'dia' ? 'tg-dia' : 'tg-noche'}">${g.turno === 'dia' ? 'Día' : 'Noche'}</em>
      <span>Jefe <b>${esc(g.jefe ?? 'sin registrar')}</b> · ${g.personal.length} en lista</span>` : '';

    // ------------------------------------------------ contadores compactos (sin repetir lo que ya está a la derecha)
    const porEtapa = ETAPAS.map((x) => ({ n: servs.filter((sv) => etapa(sv).cls === x.cls).length, cls: x.cls, t: x.txt }));
    $('tg-cont').innerHTML = `
      <div class="tg-c ${nuevos.length ? 'alerta' : 'ok'}" title="Reportes de la app que nadie ha marcado como vistos"><b>${nuevos.length}</b><span>sin ver</span></div>
      <div class="tg-c" title="Servicios activos por etapa"><b>${servs.length}</b><span>activos</span><div class="tg-mini">${barra(porEtapa)}</div></div>
      <div class="tg-c" title="Oficiales con ubicación en vivo"><b>${oficiales}</b><span>oficiales</span></div>`;

    // ------------------------------------------------ lista única «por atender»: sin ver → reportes sin servicio → servicios
    const deServicio = new Set(servs.map((s) => s.id));
    const repSueltos = activos.filter((r) => !(r.servicio_id && deServicio.has(r.servicio_id)));
    const deApp = new Set(activos.filter((r) => r.servicio_id).map((r) => r.servicio_id!));
    const filaRep = (r: Reporte) => {
      const f = FORMULARIOS[r.tipo], mi = minutos(r.creado_en), nuevo = r.estado === 'enviado';
      const nivel = !nuevo ? '' : mi >= 10 ? 'rojo' : mi >= 5 ? 'ambar' : 'verde';
      return `<article class="tg-fila ${nuevo ? 'nuevo' : ''}" style="--c:${f.color}">
        <span class="tg-ic" style="background:${f.color}">${I[r.tipo](18)}</span>
        <div class="tg-txt"><b>${esc(f.nombre)}</b><span>${esc(r.folio)}${r.referencia ? ` · ${esc(r.referencia)}` : ''}</span></div>
        <span class="tg-min ${nivel}">${tiempo(mi)}</span>
        ${nuevo ? `<button class="btn tg-enterado" data-ent="${r.id}">Enterado</button>` : `<em class="tg-et">${ESTADO[r.estado].txt}</em>`}</article>`;
    };
    const filaServ = (sv: Mando['servicios'][number]) => {
      const mi = minutos(sv.h_reporte ?? sv.creado_en), cl = CATN[sv.clasificacion], e = etapa(sv);
      const lugar = [sv.colonia, sv.lugar].filter(Boolean).join(', ') || 'Sin lugar';
      return `<article class="tg-fila ${mi >= 120 ? 'largo' : ''}" style="--c:${familia(cl?.grupo)}">
        <span class="tg-ic folio">#${sv.folio}</span>
        <div class="tg-txt"><b>${sv.falsa_alarma ? 'Falsa alarma · ' : ''}${esc(cl?.nombre ?? sv.clasificacion)}${deApp.has(sv.id) ? ' <i class="tg-app">app</i>' : ''}</b>
          <span>${esc(lugar)}</span>
          <span class="tg-unid">${sv.unidades.map((u) => `<i>${esc(u)}</i>`).join('') || '<i class="sin">Sin unidad</i>'}${(sv.enviado_oficial ?? []).length ? '' : '<i class="falta" title="No se ha enviado a ningún oficial">sin oficial</i>'}</span></div>
        <span class="tg-min">${tiempo(mi)}</span><em class="tg-et ${e.cls}">${e.txt}</em></article>`;
    };
    const total = repSueltos.length + servs.length;
    $('tg-n').textContent = total ? String(total) : '';
    const grupo = (t: string, html: string) => html ? `<h3>${t}</h3>${html}` : '';
    $('tg-lista').innerHTML = total
      ? grupo('Reportes sin ver', nuevos.map(filaRep).join(''))
        + grupo('Reportes en atención', repSueltos.filter((r) => r.estado !== 'enviado').map(filaRep).join(''))
        + grupo('Servicios activos', servs.map(filaServ).join(''))
      : `<div class="tg-vacio">${I.check(30)}<b>Nada por atender</b><span>La sirena sonará con el siguiente reporte.</span></div>`;

    // ------------------------------------------------ unidades: barra de disponibilidad + fichas
    const disp = uds.filter((u) => u.estado === 'disponible').length, enSv = uds.filter((u) => u.estado === 'en_servicio').length, fuera = uds.length - disp - enSv;
    const udn = $('tg-ud-n'); udn.textContent = uds.length ? `${disp}/${uds.length} listas` : ''; udn.className = disp === 0 ? '' : 'tg-neutro';
    udn.title = `${disp} disponibles · ${enSv} en servicio · ${fuera} fuera de servicio`;
    $('tb-unid').innerHTML = uds.map((u) => { const tp = tipoUnidad(u.nombre);
      return `<span class="tg-u ${u.estado}" title="${esc(tp.txt)}${u.tipo ? ` · ${esc(u.tipo)}` : ''}${u.estado === 'en_servicio' ? ` · servicio #${u.folio ?? ''}` : u.estado === 'fuera_servicio' ? ' · fuera de servicio' : ' · disponible'}">${tp.ic(14)}${esc(u.nombre)}${u.estado === 'en_servicio' && u.folio ? `<small>#${u.folio}</small>` : ''}</span>`; }).join('')
      || '<span class="tg-sin">Sin unidades registradas</span>';
    const ley = document.getElementById('tg-ley-ud'); if (ley && !ley.innerHTML) ley.innerHTML = leyendaUnidades(uds.map((u) => u.nombre));

    // ------------------------------------------------ pendientes
    const al = m?.alertas, porAgendar = vs.filter((v) => v.estado === 'solicitada').length;
    const prox = vs.filter((v) => v.estado === 'confirmada' && v.fecha && new Date(v.fecha) > new Date()).sort((p, q) => p.fecha!.localeCompare(q.fecha!))[0];
    const avisos: string[] = [];
    if (al?.sin_inspeccion.length) avisos.push(`<li class="aviso"><b>${al.sin_inspeccion.length}</b> sin revisión: ${esc(al.sin_inspeccion.join(', '))}</li>`);
    if (al?.sin_firma) avisos.push(`<li class="aviso"><b>${al.sin_firma}</b> parte(s) sin firma +24 h</li>`);
    if (porAgendar) avisos.push(`<li class="aviso"><b>${porAgendar}</b> revisión(es) por agendar</li>`);
    if (al?.caducidades.length) avisos.push(`<li><b>${al.caducidades.length}</b> artículo(s) caducan en 30 días</li>`);
    if (al?.mantenimiento.length) avisos.push(`<li>Mantenimiento: ${esc(al.mantenimiento.map((x) => x.unidad).join(', '))}</li>`);
    if (prox) avisos.push(`<li>Próxima revisión <b>${fecha(prox.fecha!)}</b>${prox.asignado ? ` · ${esc(prox.asignado)}` : ''}</li>`);
    $('tb-avisos').innerHTML = avisos.join('') || '<li class="ok">Sin pendientes</li>';

    // ------------------------------------------------ mapas
    if (!mapa) return;
    Object.values(capas).forEach((c) => c?.clearLayers());
    const pts: L.LatLngTuple[] = [], pts2: L.LatLngTuple[] = [];
    for (const r of activos) { L.marker([r.lat, r.lon], { icon: pinTipo(r) }).addTo(capas.rep).bindTooltip(`${FORMULARIOS[r.tipo].nombre} · ${esc(r.folio)}${r.referencia ? ` · ${esc(r.referencia)}` : ''}`); pts.push([r.lat, r.lon]); }
    for (const sv of servs.filter((x) => x.lat != null)) {
      const cl = CATN[sv.clasificacion];
      L.marker([sv.lat!, sv.lon!], { icon: L.divIcon({ className: '', iconSize: [46, 22], iconAnchor: [23, 11], html: `<span class="pin-serv" style="--c:${cl?.color ?? '#E0453A'}">#${sv.folio}</span>` }) })
        .addTo(capas.serv).bindTooltip(`Servicio #${sv.folio} · ${esc(cl?.nombre ?? '')} · ${esc(sv.colonia ?? '')} · ${etapa(sv).txt}`);
      if (capas.ctx) L.circleMarker([sv.lat!, sv.lon!], { radius: 9, color: '#E0453A', weight: 2, fillOpacity: 0 }).addTo(capas.ctx).bindTooltip(`Servicio #${sv.folio}`);
      pts.push([sv.lat!, sv.lon!]); pts2.push([sv.lat!, sv.lon!]);
    }
    for (const p of pos) {
      const of = p.tipo === 'oficial', mi = Math.round((Date.now() - +new Date(p.en)) / 60000);
      L.marker([p.lat, p.lon], { icon: L.divIcon({ className: '', iconSize: [80, 24], iconAnchor: [40, 12],
        html: `<span class="pin-unidad ${of ? 'oficial' : ''} ${mi > 10 ? 'viejo' : ''}">${of ? '' : tipoUnidad(p.unidad).ic(12)}${esc(p.unidad)}</span>` }) }).addTo(of ? capas.ofi : capas.unid)
        .bindPopup(`<b>${esc(p.unidad)}</b>${p.autor ? `<br>${esc(p.autor)}` : ''}<br>${p.folio ? `Servicio #${p.folio}${p.clase ? ` · ${esc(p.clase)}` : ''}` : 'Sin servicio asignado'}<br><small>Hace ${mi} min${p.precision_m ? ` · ±${p.precision_m} m` : ''}</small>`);
      (mapa2 ? pts2 : pts).push([p.lat, p.lon]);
    }
    if (encuadrar) {
      if (pts.length) mapa.fitBounds(L.latLngBounds(pts).pad(0.35), { maxZoom: 15 });
      if (mapa2 && pts2.length) mapa2.fitBounds(L.latLngBounds(pts2).pad(0.3), { maxZoom: 15 });
      encuadrar = false;
    }
    raiz.querySelectorAll<HTMLButtonElement>('[data-ent]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true; b.textContent = 'Marcando…';
      try { await accion({ accion: 'estado', reporte: b.dataset.ent, estado: 'visto' }); aviso('Marcado como visto. Ya se le avisó a quien reportó.'); avisarVentanas(); }
      catch (err) { aviso(ERRORES[(err as Error).message] ?? 'No se pudo marcar.', true); }
      cargar();
    }));
  };
  cargar(); ctx.ciclo(cargar, 10000);
}

// ================================================================ REPORTES
// El mapa manda (ocupa casi toda la pantalla); a un lado la lista compacta. Al elegir un reporte, su detalle
// toma el lugar de la lista y «← Lista» regresa. Los contadores van como pastillas sobre el mapa.
let seleccion: string | null = null;
let volverLista: (() => void) | null = null;
const IC_F = {
  activos: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
  sin_parte: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M12 11v4M12 18h.01"/></svg>',
  todos: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  reloj: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
};
async function vistaReportes(id?: string) {
  if (id) seleccion = id;
  marco('reportes', 'Reportes de la app', '',
    `<div class="rp"><section class="rp-mapa" aria-label="Mapa de reportes"><div id="mapa"></div><div class="rp-kpis" id="kpis"></div></section>
       <aside class="rp-lado"><div class="rp-filtro" id="filtro" role="group" aria-label="Qué reportes ver"></div><div id="lista" class="rp-lista"></div><div id="detalle" class="rp-det" hidden></div></aside></div>`,
    `<a class="btn chico" href="#guardia" title="Abrir el tablero de guardia en otra pantalla">${I.campana(16)} Tablero</a>`);
  mapa = L.map('mapa').setView([21.019, -101.257], 13); capaBase(mapa);
  const capa = L.layerGroup().addTo(mapa);
  let filtro: 'activos' | 'todos' | 'sin_parte' = 'activos';
  let xs: Reporte[] = []; let encuadrar = true; let chatPend = new Set<string>();
  const pintar = () => {
    const act = xs.filter((r) => !ES_CIERRE(r.estado)), sinParte = xs.filter((r) => r.estado === 'cerrado' && !r.tiene_parte);
    const vis = filtro === 'todos' ? xs : filtro === 'activos' ? act : sinParte;
    const n = { activos: act.length, sin_parte: sinParte.length, todos: xs.length };
    $('filtro').innerHTML = ([['activos', 'Activos'], ['sin_parte', 'Sin parte'], ['todos', '30 días']] as const).map(([k, t]) =>
      `<button type="button" class="rp-f" data-f="${k}" aria-pressed="${filtro === k}" title="${k === 'todos' ? 'Todos los de los últimos 30 días' : k === 'sin_parte' ? 'Cerrados que no tienen parte de servicio' : 'Los que siguen abiertos'}">${IC_F[k]}${t}<b>${n[k]}</b></button>`).join('');
    raiz.querySelectorAll<HTMLButtonElement>('[data-f]').forEach((b) => b.addEventListener('click', () => { filtro = b.dataset.f as typeof filtro; encuadrar = true; pintar(); }));
    $('lista').innerHTML = vis.length ? vis.map((r) => { const f = FORMULARIOS[r.tipo], mi = minutos(r.creado_en), viejo = ES_CIERRE(r.estado) || mi > 1440; return `
      <button class="rp-fila ${seleccion === r.id ? 'sel' : ''} ${r.estado === 'enviado' ? 'nuevo' : ''}" data-id="${r.id}" style="--c:${f.color}">
        <span class="ic-t" style="background:${f.color}">${I[r.tipo](16)}</span>
        <span class="rp-info"><b><span class="folio-r">${esc(r.folio)}</span> ${esc(f.nombre)}</b><small>${r.referencia ? esc(r.referencia) : 'Sin referencia'}</small></span>
        <span class="rp-der"><em class="pill ${ESTADO[r.estado].cls}">${ESTADO[r.estado].txt}</em><small>${viejo ? fecha(r.creado_en) : `${IC_F.reloj}${dur(mi)}`}${r.escalado ? ' · <b class="alerta-txt">escalado</b>' : ''}${chatPend.has(r.id) ? ' · <b class="alerta-txt">mensaje nuevo</b>' : ''}${r.estado === 'cerrado' && !r.tiene_parte ? ' · <b class="alerta-txt">sin parte</b>' : ''}</small></span></button>`; }).join('')
      : `<div class="vacio-det">${I.check(26)}<p>${filtro === 'activos' ? 'No hay reportes abiertos.' : 'No hay reportes en esta vista.'}</p></div>`;
    raiz.querySelectorAll<HTMLButtonElement>('[data-id]').forEach((b) => b.addEventListener('click', () => abrir(b.dataset.id!, true)));
    capa.clearLayers(); const pts: L.LatLngTuple[] = [];
    for (const r of vis) {
      L.marker([r.lat, r.lon], { icon: pinTipo(r), zIndexOffset: seleccion === r.id ? 1000 : 0 }).addTo(capa)
        .bindTooltip(`${FORMULARIOS[r.tipo].nombre} · ${esc(r.folio)}${r.referencia ? ` · ${esc(r.referencia)}` : ''}`).on('click', () => abrir(r.id, false));
      pts.push([r.lat, r.lon]);
    }
    if (encuadrar && pts.length && !seleccion) { mapa?.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 15 }); encuadrar = false; }
    const med = (a: (number | null)[]) => { const v = a.filter((x): x is number => x != null).sort((p, q) => p - q); return v.length ? v[Math.floor(v.length / 2)] : null; };
    const sinVer = act.filter((r) => r.estado === 'enviado').length;
    $('kpis').innerHTML = `<span class="rp-k ${sinVer ? 'alerta' : ''}" title="Reportes que nadie ha marcado como vistos"><b>${sinVer}</b> sin ver</span>
      <span class="rp-k" title="Reportes abiertos"><b>${act.length}</b> abiertos</span>
      <span class="rp-k" title="Tiempo típico (mediana, 30 días) desde que llega el reporte hasta que alguien lo marca «Visto»">${IC_F.reloj}<b>${dur(med(xs.map((r) => r.min_a_visto)))}</b> a «visto»</span>
      ${sinParte.length ? `<span class="rp-k aviso" title="Reportes cerrados sin parte de servicio"><b>${sinParte.length}</b> sin parte</span>` : ''}`;
    const nn = document.getElementById('n-reportes'); if (nn) nn.textContent = act.length ? String(act.length) : '';
  };
  const abrir = (rid: string, centrar: boolean) => { seleccion = rid; pintar(); $('lista').hidden = true; $('filtro').hidden = true; $('detalle').hidden = false; pintarDetalle(rid, centrar); };
  const cerrarDet = () => { seleccion = null; $('detalle').hidden = true; $('lista').hidden = false; $('filtro').hidden = false; pintar(); };
  volverLista = cerrarDet;
  const cargar = async () => {
    try {
      const [r, cp] = await Promise.all([reportes(new Date(Date.now() - 30 * 864e5)), rpcPanel<{ reporte: string }[]>('chat_pendientes').catch(() => [])]);
      xs = r; chatPend = new Set(cp.map((x) => x.reporte)); pintar();
    } catch { aviso('Sin conexión con el servidor.', true); }
  };
  await cargar();
  if (seleccion) abrir(seleccion, true);
  ctx.ciclo(cargar, 20000);
}

let confirmando: Estado | null = null;
async function pintarDetalle(id: string, centrar: boolean) {
  const caja = $('detalle'); if (!caja) return;
  let d: Detalle | null;
  try { d = await detalle(id); } catch { d = null; }
  if (!d) { caja.innerHTML = '<p class="tenue">No se encontró el reporte.</p>'; return; }
  const f = FORMULARIOS[d.tipo];
  if (centrar) mapa?.setView([d.lat, d.lon], 15);
  const admin = mio!.rol === 'admin';
  const sig = SIGUIENTES.filter((e) => ORDEN_E.indexOf(e) > ORDEN_E.indexOf(d!.estado));
  caja.innerHTML = `
    <button type="button" class="btn chico rp-volver" id="det-volver">← Lista</button>
    <div class="det-cab"><span class="ic-t grande" style="background:${f.color}">${I[d.tipo](22)}</span>
      <div><h2>${esc(f.nombre)}</h2><span class="tenue">${esc(d.folio)} · ${fechaLarga(d.creado_en)}</span></div><em class="pill ${ESTADO[d.estado].cls}">${ESTADO[d.estado].txt}</em></div>
    <div id="fotos" class="fotos-det"></div>
    ${(d.detalles.resumen ?? []).length ? `<ul class="resumen">${d.detalles.resumen!.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${d.comentario ? `<blockquote>«${esc(d.comentario)}»</blockquote>` : ''}
    ${d.agregados.map((a) => `<blockquote class="agregado"><small>Agregado ${horaCorta(a.en)}</small>«${esc(a.texto)}»</blockquote>`).join('')}
    <ul class="rp-datos">
      ${d.referencia ? `<li title="Referencia">${I.pin(16)}<span>${esc(d.referencia)}</span></li>` : ''}
      <li title="Quién reporta"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg><span>${d.anonimo ? 'Anónimo' : esc(d.nombre ?? 'Sin nombre')}</span></li>
      ${d.telefono ? `<li title="Teléfono">${I.tel(16)}<a href="tel:${esc(d.telefono)}">${esc(d.telefono)}</a></li>` : ''}
      <li title="Ruta">${I.gps(16)}<a href="https://www.google.com/maps/dir/?api=1&destination=${d.lat},${d.lon}" target="_blank" rel="noopener">Ruta en Google Maps</a>${d.precision_m ? `<small>±${d.precision_m} m</small>` : ''}</li>
    </ul>
    ${!ES_CIERRE(d.estado) ? `<div class="acciones-det">
      ${sig.map((e) => `<button class="btn" data-e="${e}">${ESTADO[e].txt}</button>`).join('')}
      ${admin ? `<button class="btn rojo" data-e="cerrado">Cerrar</button><button class="btn" data-e="falso">Falso</button>` : '<span class="tenue chica">Cerrar lo hace un administrador.</span>'}</div>` : ''}
    ${confirmando ? `<div class="confirmar"><b>¿Confirmas ${confirmando === 'cerrado' ? 'CERRAR' : 'marcar como FALSO'} este reporte?</b>
      <div><button class="btn rojo" id="si">Sí, confirmar</button><button class="btn" id="no">Cancelar</button></div></div>` : ''}
    ${d.puede_deshacer ? '<button class="btn tenue-btn" id="deshacer">Deshacer último cambio (2 min)</button>' : ''}
    ${!d.tg_message_id && !ES_CIERRE(d.estado) ? '<button class="btn" id="reenviar">Enviar al grupo de Telegram</button>' : ''}
    ${d.servicio_id ? `<a class="btn primario" href="#servicio/${d.servicio_id}">Ver servicio y parte</a>`
      : d.estado !== 'falso' ? `<a class="btn primario btn-generar" href="#captura/${d.id}">${I.mas(18)} Generar servicio</a>` : ''}
    ${d.parte ? `<a class="btn" href="#parte/${d.id}">Parte anterior (formato simple)</a>` : ''}
    <div id="encuesta-det"></div><section class="chat-det" id="chat-det" aria-label="Chat con quien reporta"></section>
    <h3>Historial</h3><ol class="hist"><li><b>Enviado</b> · ${horaCorta(d.creado_en)}</li>${d.historial.map((h) => `<li><b>${ESTADO[h.estado].txt}</b>${h.actor ? ` por ${esc(h.actor)}` : ''} · ${horaCorta(h.en)}</li>`).join('')}</ol>`;
  pintarChat(id); pintarEncuesta(id);
  urlsFotos(d.fotos).then((us) => { const e = document.getElementById('fotos'); if (e) e.innerHTML = us.map((u) => `<a href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="Foto del reporte"></a>`).join(''); });
  const cambiar = async (e: Estado) => {
    try { await accion({ accion: 'estado', reporte: id, estado: e }); aviso(`Marcado: ${ESTADO[e].txt}.`); }
    catch (err) { aviso(ERRORES[(err as Error).message] ?? 'No se pudo cambiar el estado.', true); }
    confirmando = null; pintarDetalle(id, false);
  };
  caja.querySelectorAll<HTMLButtonElement>('[data-e]').forEach((b) => b.addEventListener('click', () => {
    const e = b.dataset.e as Estado; if (ES_CIERRE(e)) { confirmando = e; pintarDetalle(id, false); } else cambiar(e);
  }));
  document.getElementById('det-volver')?.addEventListener('click', () => volverLista?.());
  document.getElementById('si')?.addEventListener('click', () => cambiar(confirmando!));
  document.getElementById('no')?.addEventListener('click', () => { confirmando = null; pintarDetalle(id, false); });
  document.getElementById('reenviar')?.addEventListener('click', async () => {
    try { await accion({ accion: 'reenviar', reporte: id }); aviso('Enviado al grupo de reportes de la app.'); avisarVentanas(); } catch { aviso('No se pudo enviar. ¿Está vinculado el grupo?', true); }
    pintarDetalle(id, false);
  });
  document.getElementById('deshacer')?.addEventListener('click', async () => {
    try { await accion({ accion: 'deshacer', reporte: id }); aviso('Cambio deshecho.'); } catch (e) { aviso(ERRORES[(e as Error).message] ?? 'No se pudo deshacer.', true); }
    pintarDetalle(id, false);
  });
}

// ================================================================ CHAT CON QUIEN REPORTA
type MsjChat = { id: number; de: 'ciudadano' | 'asistente' | 'cabina'; texto: string; nombre: string | null; en: string };
let chatTimer: number | undefined;
async function pintarChat(id: string) {
  if (chatTimer) { clearInterval(chatTimer); chatTimer = undefined; }
  const caja = document.getElementById('chat-det'); if (!caja) return;
  let ultimo = -1;
  const lista = (ms: MsjChat[]) => ms.length ? ms.map((m) => `<li class="cm cm-${m.de}"><small>${m.de === 'ciudadano' ? 'Quien reporta' : m.de === 'asistente' ? 'Asistente' : esc(m.nombre ?? 'Cabina')} · ${horaCorta(m.en)}</small><p>${esc(m.texto)}</p></li>`).join('')
    : '<li class="tenue">Quien reporta aún no abre el chat. Puedes escribirle; lo verá en su seguimiento.</li>';
  caja.innerHTML = `<h3>Chat con quien reporta</h3><ol class="cm-lista" id="cm-lista"><li class="tenue">Cargando…</li></ol>
    <form class="cm-form" id="cm-form"><label class="oculto" for="cm-txt">Mensaje</label><textarea id="cm-txt" rows="2" maxlength="600" placeholder="Escribe a quien reporta…"></textarea>
      <button class="btn primario" type="submit">Enviar</button></form>
    <p class="tenue chica">Respuestas rápidas: <button type="button" class="enlace" data-r="Recibimos tu reporte; una unidad va en camino.">Unidad en camino</button> ·
      <button type="button" class="enlace" data-r="¿Puedes darnos una referencia para ubicar el lugar?">Pedir referencia</button> ·
      <button type="button" class="enlace" data-r="Por tu seguridad, aléjate del lugar y espera a la unidad.">Alejarse</button></p>`;
  const cargar = async () => {
    try {
      const ms = await rpcPanel<MsjChat[]>('chat_cabina', { p_reporte: id });
      const l = document.getElementById('cm-lista'); if (!l) { clearInterval(chatTimer); chatTimer = undefined; return; }
      const ult = ms.length ? ms[ms.length - 1].id : 0;
      if (ult !== ultimo) { ultimo = ult; l.innerHTML = lista(ms); l.scrollTop = l.scrollHeight; }
    } catch { /* sin conexión: se reintenta */ }
  };
  const form = document.getElementById('cm-form') as HTMLFormElement, txt = document.getElementById('cm-txt') as HTMLTextAreaElement;
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); const t = txt.value.trim(); if (!t) return;
    try { await rpcPanel('chat_cabina_enviar', { p_reporte: id, p_texto: t }); txt.value = ''; ultimo = -1; await cargar(); }
    catch { aviso('No se envió el mensaje.', true); }
  });
  txt.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  caja.querySelectorAll<HTMLButtonElement>('[data-r]').forEach((b) => b.addEventListener('click', () => { txt.value = b.dataset.r!; txt.focus(); }));
  await cargar(); chatTimer = window.setInterval(cargar, 6000);
}
async function pintarEncuesta(id: string) {
  const e = await rpcPanel<{ calificacion: number; comentario: string | null } | null>('encuesta_de', { p_reporte: id }).catch(() => null);
  const caja = document.getElementById('encuesta-det'); if (!caja || !e) return;
  caja.innerHTML = `<p class="encuesta-det"><b>Calificación de quien reportó:</b> ${'★'.repeat(e.calificacion)}${'☆'.repeat(5 - e.calificacion)} (${e.calificacion} de 5)${e.comentario ? `<br>«${esc(e.comentario)}»` : ''}</p>`;
}

// ================================================================ PARTE DE SERVICIO
async function vistaParte(id: string) {
  marco('reportes', 'Parte de servicio', '', '<div id="parte"><p class="tenue">Cargando…</p></div>',
    '<a class="btn" href="#reportes">Volver a reportes</a>');
  let d: Detalle | null = null;
  const [unidades, personal] = await Promise.all([tabla<{ nombre: string; activa: boolean }>('unidades', 'nombre').catch(() => []),
    tabla<{ nombre: string; cargo: string | null; activo: boolean }>('personal', 'nombre').catch(() => [])]);
  try { d = await detalle(id); } catch { d = null; }
  if (!d) { $('parte').innerHTML = '<p class="tenue">No se encontró el reporte.</p>'; return; }
  const f = FORMULARIOS[d.tipo];
  const p: Partial<Parte> = d.parte ?? {};
  const ev = (e: Estado) => d!.historial.find((h) => h.estado === e)?.en;
  const v = (k: keyof Parte) => esc(p[k] ?? '');
  const hora = (k: 'hora_salida' | 'hora_llegada' | 'hora_retorno', def?: string) => { const x = p[k] ?? def; return x ? localInput(new Date(x)) : ''; };
  const elegidos = new Set(p.personal ?? []);
  $('parte').innerHTML = `
  <form class="parte" id="form-parte">
    <div class="parte-cab solo-impresion"><img src="${BASE}escudo-192.png" alt=""><div><b>BOMBEROS SIMUB VOLUNTARIOS, A.C.</b><span>Parte de servicio</span></div></div>
    <section class="bloque"><div class="rejilla-3">
      <div><span class="etq">Folio</span><b>${esc(d.folio)}</b></div><div><span class="etq">Tipo</span><b>${esc(f.nombre)}</b></div>
      <div><span class="etq">Reporte recibido</span><b>${fechaLarga(d.creado_en)}</b></div></div>
      ${(d.detalles.resumen ?? []).length ? `<p class="tenue">${esc(d.detalles.resumen!.join(' · '))}</p>` : ''}
      <p class="tenue">Ubicación: ${d.lat.toFixed(5)}, ${d.lon.toFixed(5)}${d.referencia ? ` · ${esc(d.referencia)}` : ''}</p></section>
    <section class="bloque"><h3>Salida</h3><div class="rejilla-3">
      <label>Unidad<input list="lista-unidades" name="unidad" value="${v('unidad')}" placeholder="Ej. Unidad 1"></label>
      <label>Hora de salida<input type="datetime-local" name="hora_salida" value="${hora('hora_salida', ev('en_camino'))}"></label>
      <label>Hora de llegada<input type="datetime-local" name="hora_llegada" value="${hora('hora_llegada', ev('atendiendo'))}"></label>
      <label>Hora de regreso<input type="datetime-local" name="hora_retorno" value="${hora('hora_retorno', ev('cerrado'))}"></label>
      <label>Folio 911 <small>(si hay)</small><input name="folio_911" value="${v('folio_911')}"></label>
      <label>Responsable del servicio<input name="responsable" value="${v('responsable')}" placeholder="Nombre de quien firma"></label></div>
      <datalist id="lista-unidades">${unidades.filter((u) => u.activa).map((u) => `<option value="${esc(u.nombre)}">`).join('')}</datalist></section>
    <section class="bloque"><h3>Personal que acudió</h3>
      ${personal.length ? `<div class="chips-p">${personal.filter((x) => x.activo).map((x) => `<label class="chip-p"><input type="checkbox" name="personal" value="${esc(x.nombre)}" ${elegidos.has(x.nombre) ? 'checked' : ''}>${esc(x.nombre)}${x.cargo ? ` <small>${esc(x.cargo)}</small>` : ''}</label>`).join('')}</div>` : ''}
      <label>Otros (separados por coma)<input name="personal_otros" value="${esc([...elegidos].filter((n) => !personal.some((x) => x.nombre === n)).join(', '))}"></label></section>
    <section class="bloque"><h3>Atención</h3>
      <label>Qué se hizo<textarea name="acciones" rows="3">${v('acciones')}</textarea></label>
      <div class="rejilla-4">
        <label>Agua usada (litros)<input type="number" min="0" name="agua_litros" value="${v('agua_litros')}"></label>
        <label>Extintores<input type="number" min="0" name="extintores" value="${v('extintores')}"></label>
        <label>Personas lesionadas<input type="number" min="0" name="lesionados" value="${v('lesionados')}"></label>
        <label>Traslados en ambulancia<input type="number" min="0" name="traslados" value="${v('traslados')}"></label></div>
      <div class="rejilla-3">
        <label>Causa probable<input name="causa" value="${v('causa')}"></label>
        <label>Daños materiales<input name="danos" value="${v('danos')}"></label>
        <label>Autoridades presentes<input name="autoridades" value="${v('autoridades')}" placeholder="Ej. Tránsito, PC municipal"></label></div>
      <label>Observaciones<textarea name="observaciones" rows="2">${v('observaciones')}</textarea></label></section>
    <div class="firma solo-impresion"><span>Firma del responsable</span></div>
    <div class="pie-parte no-imprimir">
      <button class="btn primario" type="submit">Guardar parte</button>
      <button class="btn" type="button" id="pdf-parte">Descargar PDF</button>
      <button class="btn tenue-btn" type="button" id="imprimir">Imprimir</button>
      ${d.parte?.actualizado_en ? `<span class="tenue">Guardado ${fecha(d.parte.actualizado_en)}</span>` : ''}</div>
  </form>`;
  const form = $<HTMLFormElement>('form-parte');
  const recolectar = () => {
    const fd = new FormData(form);
    const otros = String(fd.get('personal_otros') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const datos: Record<string, unknown> = {};
    for (const k of ['unidad', 'acciones', 'agua_litros', 'extintores', 'lesionados', 'traslados', 'danos', 'causa', 'autoridades', 'folio_911', 'observaciones', 'responsable']) datos[k] = String(fd.get(k) ?? '').trim();
    for (const k of ['hora_salida', 'hora_llegada', 'hora_retorno']) { const x = String(fd.get(k) ?? ''); datos[k] = x ? new Date(x).toISOString() : ''; }
    datos.personal = [...fd.getAll('personal').map(String), ...otros];
    return datos;
  };
  const guardar = async () => {
    try { await guardarParte(id, recolectar()); return true; }
    catch (err) { aviso(ERRORES[(err as Error).message] ?? 'No se guardó. Revisa el internet e inténtalo otra vez.', true); return false; }
  };
  form.addEventListener('submit', async (e) => { e.preventDefault(); if (await guardar()) { aviso('Parte de servicio guardado.'); vistaParte(id); } });
  $('imprimir').addEventListener('click', () => window.print());
  $('pdf-parte').addEventListener('click', async () => {
    const b = $<HTMLButtonElement>('pdf-parte'); b.disabled = true; b.textContent = 'Generando PDF…';
    if (await guardar()) {
      const datos = recolectar();
      const txt = Object.fromEntries(Object.entries(datos).map(([k, x]) => [k, Array.isArray(x) ? x.join(', ') : String(x ?? '')]));
      try { const { blob, nombre } = await partePdf(d!, txt, datos.personal as string[], `${BASE}escudo-192.png`); await entregarPdf(blob, nombre); aviso('Parte guardado y PDF listo.'); }
      catch { aviso('No se pudo generar el PDF.', true); }
    }
    b.disabled = false; b.textContent = 'Descargar PDF';
  });
}

// ================================================================ AGENDA DE REVISIONES
let semana = 0;
async function vistaAgenda(id?: string) {
  const puede = mio!.rol !== 'guardia';
  marco('agenda', 'Revisiones de seguridad', 'Solicitudes de visita (no son emergencias). Propón fecha y la persona la confirma desde su app.',
    `<div class="dos-col agenda"><section class="panel-lista"><h3>Por atender</h3><div id="pendientes" class="lista"></div></section>
     <section><div class="sem-nav"><button class="btn" id="ant">‹ Semana anterior</button><b id="sem-tit"></b><button class="btn" id="sig">Semana siguiente ›</button></div>
     <div id="calendario" class="calendario"></div></section></div>`);
  let vs: Revision[] = [];
  try { vs = await revisiones(new Date(Date.now() - 90 * 864e5)); } catch { aviso('Sin conexión.', true); }
  const pend = vs.filter((v) => ['solicitada', 'propuesta'].includes(v.estado));
  $('pendientes').innerHTML = pend.length ? pend.map((v) => `<button class="fila" data-rev="${v.id}"><span class="ic-t" style="background:#7A5A17">${I.revision(18)}</span>
    <span class="f-info"><b>${esc(v.nombre)}</b><small>${esc(v.motivos.map((m) => MOT[m] ?? m).join(', '))}</small><small>${esc(v.horario_preferido ?? '')}</small></span>
    <em class="pill ${ESTADO_REV[v.estado].cls}">${ESTADO_REV[v.estado].txt}</em></button>`).join('') : '<p class="tenue vacio-l">Nada pendiente.</p>';
  const lunes = new Date(); lunes.setHours(0, 0, 0, 0); lunes.setDate(lunes.getDate() - ((lunes.getDay() + 6) % 7) + semana * 7);
  const dias = [...Array(7)].map((_, i) => new Date(lunes.getTime() + i * 864e5));
  $('sem-tit').textContent = `${dias[0].toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })} – ${dias[6].toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  $('calendario').innerHTML = dias.map((d) => {
    const del = vs.filter((v) => v.fecha && new Date(v.fecha).toDateString() === d.toDateString()).sort((a, b) => a.fecha!.localeCompare(b.fecha!));
    const hoy = d.toDateString() === new Date().toDateString();
    return `<div class="dia ${hoy ? 'hoy' : ''}"><b>${d.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric' })}</b>
      ${del.map((v) => `<button class="cita ${v.estado}" data-rev="${v.id}"><span>${horaCorta(v.fecha!)}</span>${esc(v.nombre)}<small>${ESTADO_REV[v.estado].txt}</small></button>`).join('')}</div>`;
  }).join('');
  $('ant').addEventListener('click', () => { semana--; vistaAgenda(); });
  $('sig').addEventListener('click', () => { semana++; vistaAgenda(); });
  raiz.querySelectorAll<HTMLButtonElement>('[data-rev]').forEach((b) => b.addEventListener('click', () => abrirRevision(vs.find((v) => v.id === b.dataset.rev)!, puede)));
  if (id) { const v = vs.find((x) => x.id === id); if (v) abrirRevision(v, puede); }
}

const CHECKS = ['Instalación de gas', 'Instalación eléctrica', 'Extintores', 'Rutas de salida', 'Señalización'];
function abrirRevision(v: Revision, puede: boolean) {
  document.querySelector('.cajon-fondo')?.remove();
  const fondo = document.createElement('div');
  fondo.className = 'cajon-fondo';
  const manana = new Date(Date.now() + 864e5); manana.setHours(10, 0, 0, 0);
  fondo.innerHTML = `<aside class="cajon" role="dialog" aria-modal="true" aria-label="Revisión ${esc(v.folio)}">
    <div class="det-cab"><div><h2>Revisión ${esc(v.folio)}</h2><span class="tenue">Solicitada ${fecha(v.creado_en)}</span></div>
      <em class="pill ${ESTADO_REV[v.estado].cls}">${ESTADO_REV[v.estado].txt}</em><button class="btn cerrar-x" id="x" aria-label="Cerrar">${I.cerrar(18)}</button></div>
    <dl class="datos"><dt>Motivo</dt><dd>${esc(v.motivos.map((m) => MOT[m] ?? m).join(', '))}</dd>
      <dt>Inmueble</dt><dd>${esc(v.inmueble ?? '—')}</dd><dt>Dirección</dt><dd>${esc(v.direccion)} · <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v.direccion + ', Guanajuato')}" target="_blank" rel="noopener">Mapa</a></dd>
      <dt>Contacto</dt><dd>${esc(v.nombre)} · <a href="tel:${esc(v.telefono)}">${esc(v.telefono)}</a></dd>
      <dt>Horario preferido</dt><dd>${esc(v.horario_preferido ?? '—')}</dd>
      ${v.comentario ? `<dt>Comentario</dt><dd>${esc(v.comentario)}</dd>` : ''}
      ${v.fecha ? `<dt>Fecha</dt><dd><b>${fechaLarga(v.fecha)}</b>${v.asignado ? ` · va ${esc(v.asignado)}` : ''}</dd>` : ''}</dl>
    ${puede && ['solicitada', 'propuesta', 'confirmada'].includes(v.estado) ? `
      <form class="bloque" id="f-fecha"><h3>${v.estado === 'solicitada' ? 'Proponer fecha' : 'Cambiar fecha'}</h3>
        <div class="rejilla-2"><label>Día y hora<input type="datetime-local" name="fecha" required value="${localInput(v.fecha ? new Date(v.fecha) : manana)}"></label>
        <label>Quién va<input name="asignado" value="${esc(v.asignado ?? '')}"></label></div>
        <label>Nota para la persona <small>(opcional)</small><input name="nota" maxlength="200" placeholder="Ej. tener a la mano el recibo del gas"></label>
        <button class="btn primario" type="submit">Enviar propuesta</button></form>
      ${v.estado !== 'solicitada' ? `<form class="bloque" id="f-hecha"><h3>Registrar visita</h3>
        ${CHECKS.map((c) => `<label class="fila-check"><span>${c}</span><select name="${c}"><option value="">—</option><option>Bien</option><option>Con observaciones</option><option>Riesgo</option></select></label>`).join('')}
        <label>Recomendaciones para la persona<textarea name="rec" rows="3"></textarea></label>
        <div class="fila-btn"><button class="btn primario" type="submit">Marcar realizada</button><button class="btn" type="button" id="cancelar-rev">Cancelar visita</button></div></form>` : '<button class="btn" id="cancelar-rev">Cancelar solicitud</button>'}` : ''}
    ${v.recomendaciones ? `<div class="bloque"><h3>Recomendaciones</h3><p>${esc(v.recomendaciones)}</p></div>` : ''}
    <h3>Historial</h3><ol class="hist">${(v.historial ?? []).map((h) => `<li><b>${ESTADO_REV[h.estado]?.txt ?? h.estado}</b>${h.actor ? ` · ${esc(h.actor)}` : ''} · ${fecha(h.en)}${h.nota ? `<br><small>${esc(h.nota)}</small>` : ''}</li>`).join('')}</ol>
  </aside>`;
  document.body.appendChild(fondo);
  const cerrar = () => fondo.remove();
  fondo.addEventListener('click', (e) => { if (e.target === fondo) cerrar(); });
  $('x').addEventListener('click', cerrar);
  const listo = async (msg: string) => { await accion({ accion: 'revision', revision: v.id }).catch(() => {}); aviso(msg); cerrar(); vistaAgenda(); };
  document.getElementById('f-fecha')?.addEventListener('submit', async (e) => {
    e.preventDefault(); const fd = new FormData(e.target as HTMLFormElement);
    try { await proponerFecha(v.id, new Date(String(fd.get('fecha'))), String(fd.get('asignado') ?? ''), String(fd.get('nota') ?? '')); await listo('Fecha enviada. La persona recibirá un aviso para confirmar.'); }
    catch (err) { aviso(ERRORES[(err as Error).message] ?? 'No se guardó. Revisa el internet e inténtalo otra vez.', true); }
  });
  document.getElementById('f-hecha')?.addEventListener('submit', async (e) => {
    e.preventDefault(); const fd = new FormData(e.target as HTMLFormElement);
    const ch: Record<string, string> = {}; CHECKS.forEach((c) => { const x = String(fd.get(c) ?? ''); if (x) ch[c] = x; });
    try { await cerrarRevision(v.id, true, ch, String(fd.get('rec') ?? '')); await listo('Visita registrada como realizada.'); }
    catch (err) { aviso(ERRORES[(err as Error).message] ?? 'No se guardó. Revisa el internet e inténtalo otra vez.', true); }
  });
  document.getElementById('cancelar-rev')?.addEventListener('click', async () => {
    if (!confirm('¿Cancelar esta revisión? La persona recibirá un aviso.')) return;
    try { await cerrarRevision(v.id, false, null, ''); await listo('Revisión cancelada.'); } catch (err) { aviso(ERRORES[(err as Error).message] ?? 'No se pudo cancelar.', true); }
  });
}

// ================================================================ INFORME MENSUAL
let mesInforme = new Date().toISOString().slice(0, 7);
const DIAS = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
async function vistaInforme() {
  marco('informe', 'Reportes recibidos por la app', 'Tiempos de respuesta y origen de los reportes ciudadanos. El informe de servicios está en «Mensual» y «Anual».',
    '<div id="informe"><p class="tenue">Calculando…</p></div>',
    `<div class="chips-modo"><a class="chip" href="#informe">Mensual</a><a class="chip" href="#anual">Anual</a><a class="chip on" href="#app">Reportes de la app</a></div><select id="app-mes" aria-label="Mes">${MESES_TXT.map((t, i) => `<option value="${i + 1}" ${i + 1 === +mesInforme.slice(5, 7) ? 'selected' : ''}>${t}</option>`).join('')}</select>
     <select id="app-anio" aria-label="Año">${[...Array(new Date().getFullYear() - 2025 + 1)].map((_, i) => 2025 + i).reverse().map((y) => `<option ${y === +mesInforme.slice(0, 4) ? 'selected' : ''}>${y}</option>`).join('')}</select>
     ${mio!.rol !== 'guardia' ? '<button class="btn" id="csv">Excel (CSV)</button>' : ''}<button class="btn primario" id="pdf">Guardar PDF</button>`);
  const cambiaMes = () => { mesInforme = `${$<HTMLSelectElement>('app-anio').value}-${String($<HTMLSelectElement>('app-mes').value).padStart(2, '0')}`; vistaInforme(); };
  $('app-mes').addEventListener('change', cambiaMes); $('app-anio').addEventListener('change', cambiaMes);
  $('pdf').addEventListener('click', () => window.print());
  const [a, m] = mesInforme.split('-').map(Number);
  const desde = new Date(a, m - 1, 1), hasta = new Date(a, m, 1);
  let x: Informe;
  try { x = await informe(desde, hasta); } catch { $('informe').innerHTML = '<p class="tenue">No se pudo calcular.</p>'; return; }
  const nombreMes = desde.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
  const atendidos = x.total - x.falsos;
  $('informe').innerHTML = `
    <div class="informe-cab solo-impresion"><img src="${BASE}escudo-192.png" alt=""><div><b>BOMBEROS SIMUB VOLUNTARIOS, A.C.</b><span>Informe de servicios · ${nombreMes}</span></div></div>
    <p class="resumen-txt">En <b>${nombreMes}</b> SIMUB recibió <b>${x.total}</b> reportes por la app${x.falsos ? ` (${x.falsos} falsos o duplicados)` : ''} y atendió <b>${atendidos}</b>.
      El tiempo típico para ver un reporte fue de <b>${dur(x.mediana_min_visto == null ? null : Math.round(x.mediana_min_visto))}</b> y para llegar al lugar, <b>${dur(x.mediana_min_lugar == null ? null : Math.round(x.mediana_min_lugar))}</b>.
      Se realizaron <b>${x.revisiones.realizadas}</b> revisiones de seguridad.</p>
    <div class="kpis"><div class="kpi"><span>Reportes</span><b>${x.total}</b></div><div class="kpi"><span>Partes de servicio</span><b>${x.partes}</b>${x.sin_parte ? `<small class="alerta-txt">${x.sin_parte} sin parte</small>` : ''}</div>
      <div class="kpi"><span>Agua usada</span><b>${x.agua_litros.toLocaleString('es-MX')} L</b></div><div class="kpi"><span>Lesionados / traslados</span><b>${x.lesionados} / ${x.traslados}</b></div></div>
    <div class="rejilla-graf">
      <section class="tarjeta"><h3>Servicios por tipo</h3>${horizontales(ORDEN_TIPOS.map((t) => ({ etiqueta: FORMULARIOS[t].nombre, valor: x.por_tipo[t] ?? 0, color: FORMULARIOS[t].color })).sort((p, q) => q.valor - p.valor))}</section>
      <section class="tarjeta"><h3>Por día de la semana</h3>${columnas([1, 2, 3, 4, 5, 6, 7].map((d) => ({ etiqueta: DIAS[d], valor: x.por_dia[d] ?? 0 })))}</section>
      <section class="tarjeta ancho"><h3>Por hora del día</h3>${columnas([...Array(24)].map((_, h) => ({ etiqueta: `${h}h`, valor: x.por_hora[h] ?? 0 })), '#C9A866', 130)}</section>
      ${Object.keys(x.por_unidad).length ? `<section class="tarjeta"><h3>Salidas por unidad</h3>${horizontales(Object.entries(x.por_unidad).map(([k, v]) => ({ etiqueta: k, valor: v })).sort((p, q) => q.valor - p.valor))}</section>` : ''}
      <section class="tarjeta"><h3>Mapa de servicios</h3><div id="mapa" class="mapa-inf"></div></section>
    </div>
    <section class="tarjeta"><h3>Detalle de servicios</h3><div class="tabla-caja"><table class="tabla"><thead><tr><th>Folio</th><th>Fecha</th><th>Tipo</th><th>Estado</th><th>Unidad</th><th>Personal</th><th>Qué se hizo</th></tr></thead>
      <tbody>${x.servicios.map((s) => `<tr><td class="nw">${esc(s.folio)}</td><td class="nw">${fecha(s.creado_en)}</td><td>${esc(FORMULARIOS[s.tipo].nombre)}</td><td>${ESTADO[s.estado].txt}</td>
      <td>${esc(s.unidad ?? '—')}</td><td>${esc((s.personal ?? []).join(', ') || '—')}</td><td>${esc(s.acciones ?? '')}</td></tr>`).join('') || '<tr><td colspan="7" class="tenue">Sin servicios en este mes.</td></tr>'}</tbody></table></div></section>
    <p class="tenue chica">Generado ${fecha(new Date().toISOString())} con la app SIMUB · GEO UG Developers.</p>`;
  mapa = L.map('mapa', { zoomControl: false }).setView([21.019, -101.257], 12); capaBase(mapa);
  const pts: L.LatLngTuple[] = x.servicios.map((s) => { L.circleMarker([s.lat, s.lon], { radius: 6, color: '#fff', weight: 1.5, fillColor: FORMULARIOS[s.tipo].color, fillOpacity: .9 }).addTo(mapa!); return [s.lat, s.lon]; });
  if (pts.length) mapa.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 15 });
  document.getElementById('csv')?.addEventListener('click', () => {
    const filas = [['Folio', 'Fecha', 'Tipo', 'Estado', 'Referencia', 'Unidad', 'Personal', 'Qué se hizo', 'Latitud', 'Longitud'],
      ...x.servicios.map((s) => [s.folio, new Date(s.creado_en).toLocaleString('es-MX'), FORMULARIOS[s.tipo].nombre, ESTADO[s.estado].txt, s.referencia ?? '', s.unidad ?? '', (s.personal ?? []).join(', '), s.acciones ?? '', s.lat, s.lon])];
    const csv = '﻿' + filas.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a2 = document.createElement('a'); a2.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a2.download = `SIMUB_servicios_${mesInforme}.csv`; a2.click();
  });
}

// ---------------------------------------------------------------- rutas
function ir() {
  limpiar();
  if (!mio) return;
  const [ruta, arg] = location.hash.replace(/^#\/?/, '').split('/');
  // Elemento: sólo su vista de celular (Inicio, Guardia, Herramientas, Perfil).
  if (mio.rol === 'elemento') return vistaElemento(raiz, salir, ruta === 'e' ? arg : 'inicio');
  document.body.classList.remove('modo-elemento');
  const SEC_RUTA: Record<string, string> = { informe: 'informe', anual: 'informe', app: 'informe', captura: 'captura', parte: 'servicios', servicio: 'servicios', qr: 'asistencia', entrada: 'asistencia' };
  const sec = SEC_RUTA[ruta] ?? ruta;
  if (SECCIONES.some((x) => x.id === sec) && !permitida(sec)) {
    const primera = SECCIONES.find((x) => (!x.roles || x.roles.includes(mio!.rol)) && permitida(x.id));
    if (primera && primera.id !== sec) { location.replace(`#${primera.id}`); return; }
  }
  if (mio.rol === 'campo' && !['campo', 'servicio', 'herramientas', 'mapa', 'unidades'].includes(ruta)) return vistaCampo(ctx);
  // Solo el Admin. Maestro: informes, voluntariado, control interno y ajustes.
  if (['informe', 'anual', 'app', 'voluntarios', 'control', 'ajustes'].includes(ruta) && mio.rol !== 'admin' && !mio.super) { location.replace('#mando'); return; }
  switch (ruta || 'mando') {
    case 'campo': return vistaCampo(ctx, arg);
    case 'unidades': return vistaUnidades(ctx);
    case 'mapa': return vistaMapa(ctx);
    case 'forestal': return vistaForestal(ctx);
    case 'herramientas': return vistaHerramientas(ctx);
    case 'capacitacion': return vistaCapacitacion(ctx);
    case 'asistencia': return vistaAsistencia(ctx);
    case 'qr': return vistaQr(ctx);
    case 'entrada':   // llegó escaneando el QR con la cámara del teléfono
      history.replaceState(null, '', '#asistencia'); vistaAsistencia(ctx);
      return marcarConQr(ctx, arg ?? '', () => vistaAsistencia(ctx));
    case 'mando': return vistaMando(ctx);
    case 'captura': return vistaCaptura(ctx, arg);
    case 'control': return vistaControl(ctx);
    case 'voluntarios': return vistaVoluntarios(ctx);
    case 'guardia': return vistaGuardia();
    case 'parte': return vistaParte(arg);
    case 'servicios': return vistaServicios(ctx);
    case 'servicio': return vistaServicio(ctx, arg);
    case 'agenda': return vistaAgenda(arg);
    case 'informe': return vistaInformes(ctx, 'mes');
    case 'anual': return vistaInformes(ctx, 'anio');
    case 'app': return vistaInforme();
    case 'ajustes': return vistaAjustes(ctx, arg);
    default: return vistaReportes(arg);
  }
}
window.addEventListener('hashchange', ir);
// ---------------------------------------------------------------- dos ventanas (panel + tablero) siempre al día
const refrescar = () => refrescos.forEach((f) => { try { f(); } catch { /* vista cerrada */ } });
alCambiar(async (motivo) => {
  if (motivo === 'sesion') {
    // En el tablero no se recarga (perdería la sirena activada): solo se vuelve a leer quién está en turno.
    if (document.body.classList.contains('modo-guardia')) {
      const { data } = await dbp.auth.getSession();
      if (!data.session) { pantallaAcceso(); return; }
      mio = await yo().catch(() => mio); aviso(`En turno: ${mio?.nombre ?? ''}`); return;
    }
    location.reload(); return;
  }
  if (mio) refrescar();
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && mio) refrescar(); });
window.addEventListener('focus', () => { if (mio) refrescar(); });
// Recarga preventiva cada 4 h (memoria y versión nueva) solo si nadie está escribiendo. El tablero no se recarga
// porque el navegador exige un toque para volver a activar la sirena.
const abierto = Date.now();
window.setInterval(() => {
  if (!mio || Date.now() - abierto < 4 * 3600e3) return;
  const ruta = location.hash.replace(/^#\/?/, '').split('/')[0] || 'mando';
  const ocupado = document.querySelector('.cajon-fondo') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName ?? '') || document.querySelector('form.parte, form.captura');
  if (!ocupado && ['mando', 'reportes', 'servicios', 'mapa'].includes(ruta)) location.reload();
}, 5 * 60000);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelector('.cajon-fondo')?.remove(); });
iniciar();
