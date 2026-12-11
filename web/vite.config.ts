import { defineConfig } from 'vite';
import { resolve } from 'node:path';
// La app vive en la raíz de https://app.simubgto.com.mx (GitHub Pages con dominio propio).
// Dos páginas: la app ciudadana y el panel de la estación (panel.html).
// `npm run build:movil` (VITE_NATIVA=1) compila sólo la app ciudadana en dist-movil/ para Capacitor:
// el panel sigue siendo web y no viaja dentro de la app de las tiendas.
const NATIVA = process.env.VITE_NATIVA === '1';
export default defineConfig({
  base: NATIVA ? '/' : process.env.BASE_PATH ?? '/',
  build: NATIVA
    ? { outDir: 'dist-movil', rollupOptions: { input: { app: resolve(__dirname, 'index.html') } } }
    : { rollupOptions: { input: { app: resolve(__dirname, 'index.html'), panel: resolve(__dirname, 'panel.html') } } },
});
