// Protección contra «clickjacking»: GitHub Pages no permite mandar la cabecera X-Frame-Options
// ni frame-ancestors, así que si alguien mete la página dentro de un iframe ajeno, no se muestra.
if (window.top !== window.self) {
  document.documentElement.innerHTML = '';
  try { window.top!.location.href = window.self.location.href; } catch { /* otro dominio: basta con dejarla en blanco */ }
  throw new Error('SIMUB no se muestra dentro de otra página');
}
export {};
