// Tipo de unidad por la letra de su clave (A-07 → Ambulancia), con un ícono de línea para reconocerla de un vistazo.
const svg = (d: string, n: number) =>
  `<svg class="ic-ud" width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const RUEDAS = '<circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>';
const TIPOS: Record<string, { txt: string; d: string }> = {
  E: { txt: 'Escalera', d: `<path d="M2 16V10h13v6M15 12h4l3 3v1"/><path d="M3 9l12-5M5 8.2l-.8-2M9 6.6l-.8-2M13 5l-.8-2"/>${RUEDAS}` },
  M: { txt: 'Máquina', d: `<path d="M2 16V8h12v8M14 11h4l3 3v2"/><circle cx="8" cy="12" r="2"/>${RUEDAS}` },
  PR: { txt: 'Primera respuesta', d: `<path d="M2 16v-4l3-3h6l2 3h7a2 2 0 0 1 2 2v2"/><path d="M6 6h4M8 4v2"/>${RUEDAS}` },
  R: { txt: 'Rescate', d: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><path d="M6.3 6.3l3.2 3.2M14.5 14.5l3.2 3.2M17.7 6.3l-3.2 3.2M9.5 14.5l-3.2 3.2"/>' },
  P: { txt: 'Pipa', d: `<path d="M14 15h-11"/><rect x="2" y="8" width="12" height="7" rx="3.5"/><path d="M14 11h4l3 3v1"/>${RUEDAS}` },
  U: { txt: 'Utilitario', d: `<path d="M2 16V8h11l4 4h4v4"/><path d="M13 8v4h4"/>${RUEDAS}` },
  A: { txt: 'Ambulancia', d: `<path d="M2 16V7h13v9M15 10h4l3 3v3"/><path d="M8.5 9v5M6 11.5h5"/>${RUEDAS}` },
  B: { txt: 'Comando de incidentes', d: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>' },
  CI: { txt: 'Comando de incidentes', d: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>' },
};
const OTRA = { txt: 'Unidad', d: `<path d="M2 16V9h12v7M14 11h4l3 3v2"/>${RUEDAS}` };

/** Tipo de una unidad a partir de su nombre («PR-10», «CI-14», «A-07»). */
export function tipoUnidad(nombre: string) {
  const letra = /^([A-Za-zÁÉÍÓÚÑ]+)/.exec(nombre.trim())?.[1]?.toUpperCase() ?? '';
  const t = TIPOS[letra] ?? OTRA;
  return { letra, txt: t.txt, ic: (n = 16) => svg(t.d, n) };
}

/** Leyenda plegable con los tipos de unidad que de verdad hay en la estación (sólo los presentes). */
export function leyendaUnidades(nombres: string[]) {
  const vistos = new Map<string, { txt: string; ic: string }>();
  for (const n of nombres) { const t = tipoUnidad(n); if (!vistos.has(t.txt)) vistos.set(t.txt, { txt: t.txt, ic: t.ic(14) }); }
  if (!vistos.size) return '';
  return `<details class="ley-ud"><summary>¿Qué es cada unidad?</summary><ul>${[...vistos.values()].map((v) => `<li>${v.ic}${v.txt}</li>`).join('')}</ul></details>`;
}
