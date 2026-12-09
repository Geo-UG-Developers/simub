// Crear cuenta del panel: sólo si el correo está dado de alta en el personal Y la persona trae
// el código de un solo uso que le entregó el Admin. Maestro (vence en 7 días, 5 intentos).
// El código evita que alguien se apropie de una cuenta sólo por conocer el correo de otra persona.
import { CORS, db, demasiadas, excedido, ipDe, json, tg } from '../_shared/servicios.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'metodo' }, 405);
  if (await excedido(`alta:ip:${ipDe(req)}`, 10, 900)) return demasiadas();
  const b = await req.json().catch(() => ({}));
  const usuario = String(b.usuario ?? b.email ?? '').trim().toLowerCase();   // correo o número de elemento
  const codigo = String(b.codigo ?? '').trim();
  const password = String(b.password ?? '');
  if (!(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(usuario) || /^[a-z0-9-]{1,12}$/.test(usuario)) || usuario.length > 200 || codigo.length < 10 || codigo.length > 20) return json({ error: 'datos' }, 400);
  if (password.length < 10 || password.length > 200) return json({ error: 'clave' }, 400);

  const { data: v, error: e1 } = await db.rpc('_alta_validar', { p_email: usuario, p_codigo: codigo });
  if (e1) return json({ error: 'servidor' }, 500);
  // Mismo mensaje si el correo no existe o el código no coincide: no se revela quién es del personal.
  if (!v?.ok) return json({ error: v?.motivo === 'ya_tiene_cuenta' ? 'ya_existe'
    : ['vencido', 'correo_distinto', 'numero_distinto'].includes(v?.motivo) ? v.motivo : 'no_coincide' }, 401);

  const email = String(v.correo ?? usuario);   // a quien sólo tiene número se le asigna un usuario interno
  const { data: nu, error: e2 } = await db.auth.admin.createUser({ email, password, email_confirm: true });
  if (e2 || !nu?.user) return json({ error: /already|registered|exists/i.test(e2?.message ?? '') ? 'ya_existe' : 'crear' }, 409);
  const { error: e3 } = await db.rpc('_alta_completar', { p_user: nu.user.id, p_personal: v.personal_id });
  if (e3) {   // no se deja un usuario a medias
    await db.auth.admin.deleteUser(nu.user.id).catch(() => null);
    return json({ error: 'crear' }, 409);
  }
  const ROL: Record<string, string> = { admin: 'Administrador', coordinador: 'Coordinación', guardia: 'Cabina', elemento: 'Elemento' };
  const { data: admins } = await db.rpc('admins_telegram');
  for (const chat of (admins as number[] | null) ?? []) {
    await tg('sendMessage', { chat_id: chat, parse_mode: 'HTML',
      text: `👤 <b>Cuenta nueva:</b> ${String(v.nombre).replace(/[<>&]/g, '')} (${ROL[v.rol] ?? v.rol}) creó su cuenta del panel con su código de alta.` }).catch(() => null);
  }
  return json({ ok: true, nombre: v.nombre, correo: email });
});
