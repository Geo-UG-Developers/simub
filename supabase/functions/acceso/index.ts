// Inicio de sesión del panel con límite de intentos: 5 contraseñas equivocadas → bloqueo de 30 minutos
// y se avisa por Telegram al Admin. Maestro (las contraseñas son fijas: no se manda enlace para cambiarla).
// El token del captcha (Cloudflare Turnstile) que manda el panel se pasa tal cual a Supabase.
import { CORS, db, demasiadas, excedido, ipDe, json, tg } from '../_shared/servicios.ts';

const URL_SB = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'metodo' }, 405);
  // Además del bloqueo por cuenta (5 fallos), un límite por IP frena a quien prueba muchas cuentas distintas.
  if (await excedido(`acceso:ip:${ipDe(req)}`, 20, 900)) return demasiadas();
  const b = await req.json().catch(() => ({}));
  const usuario = String(b.usuario ?? b.email ?? '').trim().toLowerCase(), password = String(b.password ?? '');
  const captcha = typeof b.captcha === 'string' ? b.captcha.slice(0, 4096) : '';
  if (!usuario || !password || usuario.length > 200 || password.length > 200) return json({ error: 'datos' }, 400);
  // «Usuario o número de elemento»: el número se traduce aquí al usuario interno de la cuenta.
  const { data: ua } = await db.rpc('_usuario_acceso', { p_usuario: usuario });
  const email = String(ua?.correo ?? usuario);
  const { data: e } = await db.rpc('acceso_estado', { p_email: email });
  if (e?.bloqueado_hasta) return json({ error: 'bloqueado', hasta: e.bloqueado_hasta }, 423);
  const r = await fetch(`${URL_SB}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: ANON, 'content-type': 'application/json' }, body: JSON.stringify({ email, password, ...(captcha ? { gotrue_meta_security: { captcha_token: captcha } } : {}) }) });
  const s = await r.json().catch(() => ({}));
  // Captcha rechazado o faltante: no es una contraseña equivocada, así que no cuenta para el bloqueo.
  if (s?.error_code === 'captcha_failed' || /captcha/i.test(String(s?.msg ?? s?.error_description ?? ''))) return json({ error: 'captcha' }, 400);
  if (r.ok && s.access_token) {
    await db.rpc('acceso_registrar', { p_email: email, p_ok: true });
    const { data: susp } = await db.rpc('_cuenta_suspendida', { p_user: s.user?.id });
    if (susp) return json({ error: 'suspendida' }, 403);
    return json({ ok: true, sesion: s });
  }
  const { data: reg } = await db.rpc('acceso_registrar', { p_email: email, p_ok: false });
  if (reg?.bloqueado) {
    const { data: admins } = await db.rpc('admins_telegram');
    for (const chat of (admins as number[] | null) ?? []) {
      await tg('sendMessage', { chat_id: chat, parse_mode: 'HTML',
        text: `⚠️ <b>Cuenta del panel bloqueada</b> 30 min por 5 contraseñas equivocadas: <code>${email.replace(/[<>&]/g, '')}</code>.\nSi no fue esa persona, cambia su contraseña en Ajustes › Cuentas.` }).catch(() => null);
    }
    return json({ error: 'bloqueado', aviso: true }, 423);
  }
  return json({ error: 'credenciales', restantes: Math.max(0, 5 - Number(reg?.fallos ?? 0)) }, 401);
});
