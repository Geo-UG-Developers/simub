// Registro de la huella del celular y entrada/salida de guardia con el QR de la estación.
//  · registro_opciones / registro: la persona registra la huella de SU teléfono (queda pendiente
//    hasta que el comandante la apruebe en persona).
//  · uso_opciones / marcar: escanea el QR vigente de la estación y confirma con su huella.
//  · uso_opciones / pase: pase de lista con el QR impreso: huella + ubicación; el servidor decide entrada o salida.
//  · acceso_opciones / acceso: «Entrar con huella» sin contraseña (cuentas no suspendidas).
import { CORS, db, demasiadas, excedido, ipDe, json, tg } from '../_shared/servicios.ts';
import { type HuellaGuardada, opcionesRegistro, opcionesUso, verificarRegistro, verificarUso } from '../_shared/huella.ts';

const MIN_RETO = 5;   // un reto vale 5 minutos y se usa una sola vez

async function guardarReto(user: string, tipo: 'registro' | 'uso' | 'acceso', reto: string) {
  await db.from('retos_webauthn').upsert({ user_id: user, tipo, reto, vence: new Date(Date.now() + MIN_RETO * 60000).toISOString() });
}
async function tomarReto(user: string, tipo: 'registro' | 'uso' | 'acceso'): Promise<string | null> {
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
  const pre = await req.clone().json().catch(() => ({}));
  if (pre.accion === 'acceso_opciones' || pre.accion === 'acceso') return entrarConHuella(req, pre);
  const jwt = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: s } = await db.auth.getUser(jwt);
  const u = s?.user;
  if (!u || u.is_anonymous) return json({ error: 'sesion' }, 401);
  const { data: m } = await db.from('miembros_panel').select('rol, nombre, unidad, suspendida').eq('user_id', u.id).maybeSingle();
  if (!m || m.unidad || m.rol === 'campo') return json({ error: 'sin_permiso' }, 403);
  if (m.suspendida) return json({ error: 'suspendida' }, 403);
  if (await excedido(`huella:usr:${u.id}`, 30, 300)) return demasiadas();
  const b = await req.json().catch(() => ({}));

  try {
    if (b.accion === 'registro_opciones') {
      const existentes = await huellasDe(u.id, false);
      // Una huella por teléfono: el Elemento tiene una; si cambia de celular, el Admin. la restablece.
      if (existentes.length >= (m.rol === 'elemento' ? 1 : 3)) return json({ error: 'maximo' }, 409);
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
      // La cuenta ya la creó el Admin. con un código entregado en persona: la huella queda activa de inmediato.
      const { error } = await db.from('passkeys').insert({ user_id: u.id, ...h, equipo, aprobada: true, aprobada_por: 'automática (cuenta verificada)' });
      if (error) { console.error('huella-guardar', error.message); return json({ error: /duplicate|unique/i.test(error.message) ? 'ya_registrada' : 'guardar' }, 409); }
      await db.from('auditoria').insert({ user_id: u.id, quien: m.nombre, accion: 'huella_registrada', tabla: 'passkeys', registro: u.id, detalle: { equipo } });
      const { data: admins } = await db.rpc('admins_telegram');
      for (const chat of (admins as number[] | null) ?? []) {
        await tg('sendMessage', { chat_id: chat, parse_mode: 'HTML',
          text: `🖐 <b>${String(m.nombre ?? '').replace(/[<>&]/g, '')}</b> registró la huella de su celular. Si no fue esa persona, restablécela en Ajustes › Personal y cuentas.` }).catch(() => null);
      }
      return json({ ok: true, pendiente: false });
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
    if (b.accion === 'pase') {
      const lat = Number(b.lat), lon = Number(b.lon), prec = Number(b.precision);
      if (typeof b.estacion !== 'string' || b.estacion.length > 20) return json({ error: 'datos' }, 400);
      const reto = await tomarReto(u.id, 'uso');
      if (!reto) return json({ error: 'reto_vencido' }, 400);
      const hs = await huellasDe(u.id, true);
      const h = hs.find((x) => x.credencial === b.respuesta?.id);
      if (!h) return json({ error: 'huella_desconocida' }, 403);
      const contador = await verificarUso(b.respuesta, reto, h);
      if (contador === null) return json({ error: 'no_verificada' }, 403);
      await db.from('passkeys').update({ contador, ultimo_uso: new Date().toISOString() }).eq('id', h.id);
      const { data, error } = await db.rpc('_pase_lista', { p_user: u.id, p_estacion: b.estacion,
        p_lat: Number.isFinite(lat) ? lat : null, p_lon: Number.isFinite(lon) ? lon : null, p_precision: Number.isFinite(prec) ? prec : null });
      if (error) return json({ error: /sin_permiso/.test(error.message) ? 'sin_permiso' : 'guardar' }, 400);
      return json(data);
    }
  } catch (e) {
    console.error('huella', e instanceof Error ? e.message : e);
    return json({ error: 'no_verificada' }, 400);
  }
  return json({ error: 'accion' }, 400);
});

// «Entrar con huella»: el teléfono firma el reto con su huella y, si la cuenta está activa, se abre la sesión
// con un enlace de un solo uso que nunca sale por correo (se canjea en el mismo momento).
async function entrarConHuella(req: Request, b: Record<string, unknown>): Promise<Response> {
  if (await excedido(`huella-acceso:ip:${ipDe(req)}`, 20, 900)) return demasiadas();
  try {
    if (b.accion === 'acceso_opciones') {
      let hs: HuellaGuardada[] = [];
      const usuario = String(b.usuario ?? '').trim().toLowerCase().slice(0, 200);
      if (usuario) {
        const { data: ua } = await db.rpc('_usuario_acceso', { p_usuario: usuario });
        const { data: us } = await db.from('miembros_panel').select('user_id').eq('user_id', await idDe(String(ua?.correo ?? ''))).maybeSingle();
        if (us) hs = await huellasDe(us.user_id, true);
      }
      const op = await opcionesUso(hs);
      const id = crypto.randomUUID();
      await guardarReto(id, 'acceso', op.challenge);
      return json({ opciones: op, id });
    }
    const id = String(b.id ?? '');
    if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: 'datos' }, 400);
    const reto = await tomarReto(id, 'acceso');
    if (!reto) return json({ error: 'reto_vencido' }, 400);
    const resp = b.respuesta as { id?: string } | undefined;
    const { data: k } = await db.from('passkeys').select('id, user_id, credencial, clave_publica, contador, transportes')
      .eq('credencial', String(resp?.id ?? '')).eq('aprobada', true).maybeSingle();
    if (!k) return json({ error: 'huella_desconocida' }, 403);
    const contador = await verificarUso(resp as never, reto, k as HuellaGuardada);
    if (contador === null) return json({ error: 'no_verificada' }, 403);
    await db.from('passkeys').update({ contador, ultimo_uso: new Date().toISOString() }).eq('id', k.id);
    const { data: m } = await db.from('miembros_panel').select('nombre, suspendida, unidad, rol').eq('user_id', k.user_id).maybeSingle();
    if (!m || m.unidad || m.rol === 'campo') return json({ error: 'sin_permiso' }, 403);
    if (m.suspendida) return json({ error: 'suspendida' }, 403);
    const { data: usr } = await db.auth.admin.getUserById(k.user_id);
    const email = usr?.user?.email;
    if (!email) return json({ error: 'sin_permiso' }, 403);
    const { data: l, error } = await db.auth.admin.generateLink({ type: 'magiclink', email });
    if (error || !l?.properties?.hashed_token) return json({ error: 'servidor' }, 500);
    await db.from('auditoria').insert({ user_id: k.user_id, quien: m.nombre, accion: 'acceso_huella', tabla: 'passkeys', registro: String(k.id), detalle: {} });
    return json({ ok: true, token_hash: l.properties.hashed_token });
  } catch (e) {
    console.error('huella-acceso', e instanceof Error ? e.message : e);
    return json({ error: 'no_verificada' }, 400);
  }
}
async function idDe(correo: string): Promise<string> {
  if (!correo) return '00000000-0000-0000-0000-000000000000';
  const { data } = await db.rpc('_usuario_id', { p_correo: correo });
  return typeof data === 'string' ? data : '00000000-0000-0000-0000-000000000000';
}
