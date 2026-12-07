// Registro de la huella del celular y entrada/salida de guardia con el QR de la estación.
//  · registro_opciones / registro: la persona registra la huella de SU teléfono (queda pendiente
//    hasta que el comandante la apruebe en persona).
//  · uso_opciones / marcar: escanea el QR vigente de la estación y confirma con su huella.
import { CORS, db, demasiadas, excedido, json, tg } from '../_shared/servicios.ts';
import { type HuellaGuardada, opcionesRegistro, opcionesUso, verificarRegistro, verificarUso } from '../_shared/huella.ts';

const MIN_RETO = 5;   // un reto vale 5 minutos y se usa una sola vez

async function guardarReto(user: string, tipo: 'registro' | 'uso', reto: string) {
  await db.from('retos_webauthn').upsert({ user_id: user, tipo, reto, vence: new Date(Date.now() + MIN_RETO * 60000).toISOString() });
}
async function tomarReto(user: string, tipo: 'registro' | 'uso'): Promise<string | null> {
  const { data } = await db.from('retos_webauthn').delete().eq('user_id', user).eq('tipo', tipo).select('reto, vence').maybeSingle();
  return data && new Date(data.vence) > new Date() ? data.reto : null;
}
async function huellasDe(user: string, soloAprobadas: boolean): Promise<(HuellaGuardada & { id: number })[]> {
  let q = db.from('passkeys').select('id, credencial, clave_publica, contador, transportes').eq('user_id', user);
  if (soloAprobadas) q = q.eq('aprobada', true);
  const { data } = await q;
  return (data ?? []) as (HuellaGuardada & { id: number })[];
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'metodo' }, 405);
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: s } = await db.auth.getUser(jwt);
  const u = s?.user;
  if (!u || u.is_anonymous) return json({ error: 'sesion' }, 401);
  const { data: m } = await db.from('miembros_panel').select('rol, nombre, unidad').eq('user_id', u.id).maybeSingle();
  if (!m || m.unidad || m.rol === 'campo') return json({ error: 'sin_permiso' }, 403);
  if (await excedido(`huella:usr:${u.id}`, 30, 300)) return demasiadas();
  const b = await req.json().catch(() => ({}));

  try {
    if (b.accion === 'registro_opciones') {
      const existentes = await huellasDe(u.id, false);
      if (existentes.length >= 3) return json({ error: 'maximo' }, 409);
      const op = await opcionesRegistro(u.id, u.email ?? '', m.nombre ?? '', existentes);
      await guardarReto(u.id, 'registro', op.challenge);
      return json({ opciones: op });
    }
    if (b.accion === 'registro') {
      const reto = await tomarReto(u.id, 'registro');
      if (!reto) return json({ error: 'reto_vencido' }, 400);
      const h = await verificarRegistro(b.respuesta, reto);
      if (!h) return json({ error: 'no_verificada' }, 400);
      const equipo = String(b.equipo ?? '').slice(0, 40) || null;
      const { error } = await db.from('passkeys').insert({ user_id: u.id, ...h, equipo });
      if (error) return json({ error: /duplicate|unique/i.test(error.message) ? 'ya_registrada' : 'guardar' }, 409);
      await db.from('auditoria').insert({ user_id: u.id, quien: m.nombre, accion: 'huella_registrada', tabla: 'passkeys', registro: u.id, detalle: { equipo } });
      const { data: admins } = await db.rpc('admins_telegram');
      for (const chat of (admins as number[] | null) ?? []) {
        await tg('sendMessage', { chat_id: chat, parse_mode: 'HTML',
          text: `🖐 <b>${String(m.nombre ?? '').replace(/[<>&]/g, '')}</b> registró la huella de su celular. Apruébala en persona en el panel › Asistencia.` }).catch(() => null);
      }
      return json({ ok: true, pendiente: true });
    }
    if (b.accion === 'uso_opciones') {
      const hs = await huellasDe(u.id, true);
      if (!hs.length) return json({ error: 'sin_huella' }, 409);
      const op = await opcionesUso(hs);
      await guardarReto(u.id, 'uso', op.challenge);
      return json({ opciones: op });
    }
    if (b.accion === 'marcar') {
      if (!['entrada', 'salida'].includes(b.tipo) || typeof b.qr !== 'string' || b.qr.length > 40) return json({ error: 'datos' }, 400);
      const reto = await tomarReto(u.id, 'uso');
      if (!reto) return json({ error: 'reto_vencido' }, 400);
      const hs = await huellasDe(u.id, true);
      const h = hs.find((x) => x.credencial === b.respuesta?.id);
      if (!h) return json({ error: 'huella_desconocida' }, 403);
      const contador = await verificarUso(b.respuesta, reto, h);
      if (contador === null) return json({ error: 'no_verificada' }, 403);
      await db.from('passkeys').update({ contador, ultimo_uso: new Date().toISOString() }).eq('id', h.id);
      const { data, error } = await db.rpc('_asistencia_qr_marcar', { p_user: u.id, p_codigo: b.qr, p_tipo: b.tipo });
      if (error) return json({ error: /qr_vencido/.test(error.message) ? 'qr_vencido' : 'guardar' }, 400);
      return json(data);
    }
  } catch (e) {
    console.error('huella', e instanceof Error ? e.message : e);
    return json({ error: 'no_verificada' }, 400);
  }
  return json({ error: 'accion' }, 400);
});
