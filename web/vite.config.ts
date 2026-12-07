import { defineConfig } from 'vite';
import { resolve } from 'node:path';
// La app vive en la raíz de https://app.simubgto.com.mx (GitHub Pages con dominio propio).
// Dos páginas: la app ciudadana y el panel de la estación (panel.html).
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  build: { rollupOptions: { input: { app: resolve(__dirname, 'index.html'), panel: resolve(__dirname, 'panel.html') } } },
});
