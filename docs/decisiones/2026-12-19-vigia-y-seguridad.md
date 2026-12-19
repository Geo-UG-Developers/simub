# 19 dic 2026 · Vigía sin falsas alarmas y revisión de seguridad

**Pedido (Iván):** el vigía falló el 16 de diciembre; revisar la causa, evitar que se suspenda el proyecto
y revisar que la app sea segura según la lista de 10 errores al programar con IA (ver `docs/IA.md`).

**Causa del fallo:** las dos revisiones del 16 de diciembre marcaron «Error reciente del webhook: Connection reset by peer».
Fue un corte pasajero entre Telegram y Supabase; Telegram reintentó y el bot siguió funcionando.
La base respondió ese día y el proyecto no estuvo en riesgo de pausarse.

**Decisión:** un error del webhook sólo hace fallar al vigía si es de la última hora **y** hay mensajes en espera
(el bot no está recibiendo). Si no, queda como aviso: aparece en amarillo en GitHub y en el reporte semanal de Telegram.

**Revisión de seguridad:**
- 0 vulnerabilidades (`npm audit`); licencias MIT, ISC, Apache y BSD, sin GPL.
- Sin secretos en el historial de git. Las dos coincidencias del escáner son falsas: la contraseña de la base de pruebas de CI y un ejemplo en `RESPALDOS.md`.
- Todas las tablas tienen RLS; el rol anónimo no tiene permisos directos sobre ninguna tabla.
- Las funciones `security definer` fijan su `search_path`.

**Cambios:**
- Las funciones del panel, las auxiliares y las de disparadores ya no se pueden invocar sin sesión, como defensa en profundidad.
- CI: se agrega `deno check` antes de instalar las funciones y `npm audit` antes de publicar la app.
- Las acciones de terceros se fijan por commit y se configura Dependabot.
