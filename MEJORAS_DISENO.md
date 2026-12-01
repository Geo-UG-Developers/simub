# Revisión de interfaz · Web Interface Guidelines (Vercel)

Revisión de `web/` (app ciudadana y panel de la estación) contra la skill `vercel-labs/agent-skills#web-design-guidelines`, en el commit `571175d`, el 1 de diciembre de 2026.

La base estaba bien cuidada: foco visible con `:focus-visible`, diálogos con `role="dialog"` y `aria-modal`, avisos con `role="status"`, fechas con `toLocale*('es-MX')`, áreas seguras con `env(safe-area-inset-*)`, zoom permitido y números tabulares en contadores. Abajo va lo que faltaba.

**Resuelto** en dos archivos nuevos: `web/src/mejoras-ui.css` y `web/src/accesibilidad.ts`. Además se agregó una línea de `preconnect` en cada HTML y la importación en `main.ts` y `panel/panel.ts`.

## Hallazgos

### web/index.html · web/panel.html

- index.html:14, panel.html:13: falta `preconnect` a `fonts.gstatic.com` con `crossorigin`. ✅ Agregado.
- Sin enlace para saltar al contenido. ✅ Lo inserta `accesibilidad.ts`.

### web/src/estilos.css (app ciudadana)

- estilos.css:87: la animación `latido` del micrófono no respetaba `prefers-reduced-motion`. ✅ Resuelto.
- estilos.css:9: `-webkit-tap-highlight-color: transparent` dejaba el toque sin respuesta visual y no había ningún `:hover`. ✅ Resuelto con un resaltado guinda suave y estados `:hover` sólo para mouse.
- No había `color-scheme` en `:root`. ✅ Resuelto.
- estilos.css:201–202: el diálogo y su fondo no tenían `overscroll-behavior: contain`. ✅ Resuelto.
- No había `touch-action: manipulation` en los controles. ✅ Resuelto.

### web/src/panel/panel.css

- panel.css:93, 150 y 297: `parpadeo` y `alerta` no respetaban `prefers-reduced-motion` (sólo lo hacía el tablero, en la línea 530). ✅ Ahora las alertas se marcan con un borde rojo fijo.
- panel.css:93 y 150: se animan `box-shadow` y `background`, propiedades que el navegador no puede delegar a la tarjeta gráfica. ⏳ Pendiente: pasarlas a `opacity`.
- panel.css:36–37: `.btn.primario` no cambiaba al pasar el mouse, porque su regla tapaba a `.btn:hover`. ✅ Resuelto.
- panel.css:113–114: `.cajon` y `.cajon-fondo` no tenían `overscroll-behavior`. ✅ Resuelto.
- panel.css:23: en Windows con tema oscuro, `<select>`/`<option>` no tenían `background-color` explícito. ✅ Resuelto.
- Los controles compuestos (contraseña con «Ver», buscador, área) no tenían `:focus-within`. ✅ Resuelto.
- Encabezados sin `text-wrap: balance`. ✅ Resuelto.

### web/src (TS, marcado)

- main.ts:105–529 y panel.ts:147–614: las 22 etiquetas `<img>` no tienen `width`/`height`, lo que hace brincar la página mientras cargan. 🟡 Mitigado con `aspect-ratio` en fotos de noticias y evidencias, `decoding="async"` en todas y `loading="lazy"` en fotos de contenido. ⏳ Pendiente: poner las dimensiones en el marcado.
- panel/clave.ts:5–6 y panel.ts:146: el acceso tiene `autocomplete="off"` y bloquea los gestores de contraseñas. ⚠️ **Se deja así a propósito**: es la computadora compartida de cabina.
- main.ts:275, control.ts:117, panel.ts:791, mapa.ts:92, unidades.ts:55 y mando.ts:158: las confirmaciones usan el `confirm()` nativo. Cumplen la regla, pero no siguen el diseño de la app. ⏳ Opcional: cambiarlas por el cajón propio.
- clima.ts:86 y 92, control.ts:124: `en-CA`, `en-GB` y `sv-SE` se usan como formato ISO interno, no para mostrar al usuario. ✓ Correcto.
- Formularios en mando.ts y ajustes.ts: no hay aviso antes de salir con cambios sin guardar (`beforeunload`). ⏳ Pendiente.
- La lista de reportes y la bitácora (mando.ts:517) se dibujan completas. Con más de 50 elementos convendría `content-visibility: auto`. ⏳ Pendiente.
- Formularios: no se marcaba el estado ocupado durante el envío. ✅ `aria-busy` mientras se envía.

### Reglas que no aplican al español

- «Title Case» en botones: en español se usa mayúscula sólo al inicio. Se conserva.
- Comillas curvas `“ ”`: la app ya usa comillas latinas « », que son las correctas.

## Verificación

- `tsc --noEmit` y `npm run build` pasan sin errores.
- Prueba en Chromium con Playwright (app a 390 px y panel a 1280 px):
  - El primer Tab muestra «Saltar al contenido».
  - Enter lleva el foco a `<main>`.
  - `color-scheme` queda en `light`.
  - Las imágenes tienen `decoding="async"`.
  - Con `prefers-reduced-motion: reduce` se apagan las animaciones.
  - No hay errores de JavaScript.
- Vite junta la capa nueva en el CSS compartido, que se carga **antes** que `estilos.css`/`panel.css`. Por eso cada selector lleva el prefijo `html` (o `html:root`) para ganar en especificidad sin depender del orden.
