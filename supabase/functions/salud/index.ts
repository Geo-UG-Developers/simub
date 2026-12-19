// Revisión de salud (la llama el vigía de GitHub una vez al día).
// Hace una consulta real a la base (así Supabase no pausa el proyecto), revisa el bot
// y, si algo falla —o si es el reporte semanal—, avisa por Telegram a quien escribió /vigia al bot.
import { demasiadas, excedido, db, tg } from '../_shared/servicios.ts';

const APP = 'SIMUB';
Deno.serve(async (req) => {
  if (await excedido('salud:global', 10, 3600)) return demasiadas();   // cualquiera la puede llamar: sin límite serviría para saturar Telegram
  const semanal = new URL(req.url).searchParams.get('semanal') === '1';
  const problemas: string[] = [];
  const avisos: string[] = [];   // se informan, pero no hacen fallar la revisión
  let reportes = 0;
  const { count, error } = await db.from('reportes').select('id', { count: 'exact', head: true });
  if (error) problemas.push(`Base de datos: ${error.message}`); else reportes = count ?? 0;
  // Conservación de datos (aviso de privacidad): fotos 6 meses, datos personales 12 meses.
  await db.rpc('aplicar_conservacion_voluntarios');
  const { data: cons, error: e2 } = await db.rpc('aplicar_conservacion');
  if (e2) problemas.push(`Conservación de datos: ${e2.message}`);
  else {
    const fotos = (cons?.fotos ?? []) as string[];
    for (let i = 0; i < fotos.length; i += 100) await db.storage.from('fotos').remove(fotos.slice(i, i + 100));
  }
  const w = await tg('getWebhookInfo', {});
  if (!w.ok) problemas.push('El bot de Telegram no responde (¿token?).');
  else {
    if (!w.result.url) problemas.push('El bot no tiene webhook configurado.');
    // Un corte aislado entre Telegram y el servidor (p. ej. «Connection reset by peer») es normal y Telegram reintenta solo:
    // sólo es problema si es de la última hora Y hay mensajes esperando (el bot de verdad no está recibiendo).
    const hace = w.result.last_error_date ? Date.now() / 1000 - w.result.last_error_date : Infinity;
    const pendientes = w.result.pending_update_count ?? 0;
    if (hace < 3600 && pendientes > 0) problemas.push(`El bot no está recibiendo mensajes (${pendientes} en espera): ${w.result.last_error_message}`);
    else if (hace < 86400) avisos.push(`Corte pasajero del webhook en las últimas 24 h (ya se recuperó): ${w.result.last_error_message}`);
    if (pendientes > 20) problemas.push(`Hay ${pendientes} mensajes del bot sin procesar.`);
  }
  // La tarea de cada minuto (escalamiento a los 10 min, avisos al ciudadano) debe seguir corriendo.
  const { data: t, error: e3 } = await db.rpc('salud_tareas');
  if (e3) problemas.push(`No se pudo revisar la tarea de cada minuto: ${e3.message}`);
  else {
    if (t?.minutos_sin_latido == null) avisos.push('La tarea de cada minuto aún no registra latido (normal justo después de instalar).');
    else if (t.minutos_sin_latido > 15) problemas.push(`La tarea de cada minuto no corre desde hace ${t.minutos_sin_latido} min: no se escalan los reportes sin «Visto».`);
    if (t?.sin_escalar > 0) problemas.push(`${t.sin_escalar} reporte(s) sin «Visto» no se escalaron al grupo de respaldo.`);
  }
  const { data: chats } = await db.from('chats').select('rol, chat_id');
  if (!chats?.find((c) => c.rol === 'alertas')?.chat_id) problemas.push('El grupo de alertas no está vinculado.');
  const { data: v } = await db.from('config_privada').select('valor').eq('clave', 'vigia').maybeSingle();
  const destino = (v?.valor as { chat_id?: number } | null)?.chat_id;
  if (destino && (problemas.length || semanal)) {
    await tg('sendMessage', { chat_id: destino, parse_mode: 'HTML', text: problemas.length
      ? `<b>${APP} · revisar</b>\n${problemas.map((p) => `· ${p}`).join('\n')}`
      : `<b>${APP} funcionando</b> ✓\nBase de datos, bot y grupos en orden. ${reportes} reportes registrados en total.${avisos.length ? `\n${avisos.map((a) => `· ${a}`).join('\n')}` : ''}` });
  }
  return Response.json({ ok: problemas.length === 0, problemas, avisos }, { status: problemas.length ? 503 : 200 });
});
