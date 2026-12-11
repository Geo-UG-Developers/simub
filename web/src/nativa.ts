// ¿Corre dentro de la app de las tiendas (Capacitor)? Se decide al compilar: `npm run build:movil`
// pone VITE_NATIVA=1. En la app web publicada siempre es false, así que nada cambia para el navegador.
export const NATIVA = import.meta.env.VITE_NATIVA === '1';
