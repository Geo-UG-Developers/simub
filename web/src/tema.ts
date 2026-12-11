// Tema claro u oscuro (automático según el teléfono, o elegido en Ajustes) e instalación en la pantalla de inicio.
import { NATIVA } from './nativa';
export type Tema = 'sistema' | 'claro' | 'oscuro';
const CLAVE = 'simub-tema';
const medio = matchMedia('(prefers-color-scheme: dark)');

export function temaGuardado(): Tema {
  try { const t = localStorage.getItem(CLAVE); return t === 'claro' || t === 'oscuro' ? t : 'sistema'; } catch { return 'sistema'; }
}
export function aplicarTema(t: Tema = temaGuardado()) {
  const oscuro = t === 'oscuro' || (t === 'sistema' && medio.matches);
  document.documentElement.dataset.tema = oscuro ? 'oscuro' : 'claro';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', oscuro ? '#121212' : '#6E1C22');
}
export function guardarTema(t: Tema) {
  try { if (t === 'sistema') localStorage.removeItem(CLAVE); else localStorage.setItem(CLAVE, t); } catch { /* sin almacenamiento */ }
  aplicarTema(t);
}
medio.addEventListener('change', () => { if (temaGuardado() === 'sistema') aplicarTema('sistema'); });
aplicarTema();

// ---------------------------------------------------------------- instalación
type EventoInstalar = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
let eventoInstalar: EventoInstalar | null = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); eventoInstalar = e as EventoInstalar; });
addEventListener('appinstalled', () => { eventoInstalar = null; });

/** ¿Se abrió desde el ícono de la pantalla de inicio (app instalada)? */
export const instalada = () => NATIVA || matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches
  || (navigator as Navigator & { standalone?: boolean }).standalone === true;
export const esIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const puedeInstalarDirecto = () => eventoInstalar !== null;
export async function instalar(): Promise<boolean> {
  if (!eventoInstalar) return false;
  await eventoInstalar.prompt();
  const r = await eventoInstalar.userChoice; eventoInstalar = null;
  return r.outcome === 'accepted';
}
