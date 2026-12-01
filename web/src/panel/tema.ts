// Tema claro u oscuro de todo el panel. Cada computadora recuerda el suyo (el tablero de guardia tiene su propio botón).
const CLAVE = 'simub-tema';
export type Tema = 'claro' | 'oscuro';
export function temaActual(): Tema {
  try { return localStorage.getItem(CLAVE) === 'oscuro' ? 'oscuro' : 'claro'; } catch { return 'claro'; }
}
export function aplicarTema(t: Tema = temaActual()) {
  document.documentElement.classList.toggle('oscuro', t === 'oscuro');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t === 'oscuro' ? '#2A0E12' : '#6E1C22');
}
export function alternarTema(): Tema {
  const t: Tema = temaActual() === 'oscuro' ? 'claro' : 'oscuro';
  try { localStorage.setItem(CLAVE, t); } catch { /* sin almacenamiento: dura mientras esté abierta */ }
  aplicarTema(t); return t;
}
export const IC_TEMA = {
  oscuro: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
  claro: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
};
