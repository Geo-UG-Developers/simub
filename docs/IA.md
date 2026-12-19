# Uso de IA en SIMUB

Reglas para trabajar con asistentes de IA en este repositorio. Parten de una lista de 10 errores
frecuentes al programar con IA; cada punto dice qué hacemos aquí y qué falta.

| # | Error a evitar | Cómo lo cuidamos en SIMUB | Pendiente |
|---|---|---|---|
| 1 | Dar por bueno el código generado | Pruebas de la base (`supabase/tests/10_pruebas.sql`, RLS y permisos incluidos), pruebas del bot (`deno test`), revisión de tipos de la app (`tsc`) y de las funciones (`deno check`). Las dependencias se revisan por licencia: no hay GPL. | Revisión humana de cada cambio antes de publicar (ver 4 y 10). |
| 2 | Pasarle todo el repositorio | Se trabaja por tarea y por archivo. Los datos reales (reportes, personal, teléfonos) nunca están en el repositorio. | — |
| 3 | Secretos o datos personales en los prompts | Los tokens viven en GitHub Secrets y en `GeoUG/_privado/` (fuera del repositorio). Nunca se pegan en un chat ni se imprimen en los registros. Revisión automática de secretos: sin hallazgos (19 dic 2026). | Si un secreto se llega a pegar en un chat, se **rota** de inmediato: «una vez que un secreto sale, no se puede recuperar». |
| 4 | Saltarse etapas de CI que fallan | Tolerancia cero: si fallan las pruebas o la revisión de tipos, no se instala nada en Supabase; si `npm audit` encuentra algo alto o crítico, la app no se publica. | Proteger la rama `main` para que nada llegue sin que pasen las pruebas. |
| 5 | Dependencias sin supervisión | Versiones fijadas (`package-lock.json`, `npm:paquete@x.y.z` en las funciones, acciones de GitHub fijadas por commit). Dependabot propone actualizaciones; una persona las revisa (changelog, licencia, CVE) y las acepta. | — |
| 6 | Delegar la arquitectura a ciegas | Las decisiones grandes se piden como «tres opciones con pros y contras, sin código» y las decide una persona (Iván o la mesa directiva). Se anotan en `docs/decisiones/`. | — |
| 7 | Modos de «aprobar siempre» | El asistente no borra archivos: los mueve a `_to_delete`. Los cambios se publican con un solo script (`publicar.py`) que deja un commit con registro. Las contraseñas sólo las cambian Iván o el comandante. | Revisar las aprobaciones automáticas del asistente. |
| 8 | Prompts dispersos | Cada cambio hecho con IA lleva en el commit el enlace a la sesión (`Claude-Session: …`) y, si es una decisión, una nota en `docs/decisiones/`. | — |
| 9 | Depender de un solo proveedor cerrado | Supabase es código abierto y se puede alojar por cuenta propia; hay copias de seguridad diarias (`RESPALDOS.md`). El sitio y la app son archivos estáticos que funcionan en cualquier hosting. El código es TypeScript y SQL normales: no depende de ninguna IA para mantenerse. | Telegram y Cloudflare Turnstile no tienen reemplazo configurado. |
| 10 | Perder la experiencia humana | Los comentarios y los mensajes de commit están en español claro y explican el porqué. | Que alguien del equipo revise y explique cada cambio importante, y que periódicamente se haga un cambio sin IA. |

## Qué nunca va en un prompt

- Tokens, contraseñas, llaves `sb_secret_…`, el token del bot o archivos `.env`.
- Reportes ciudadanos, teléfonos, nombres de personas atendidas o registros con datos personales.
- Si hace falta un ejemplo, se usan datos inventados o se borran los datos sensibles antes de pegarlo.

La llave pública (`sb_publishable_…`) sí puede aparecer: es pública por diseño y la protegen las reglas RLS.
