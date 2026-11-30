// Conexiones del servidor: base de datos (service_role) y API de Telegram.
import { createClient } from 'npm:@supabase/supabase-js@2.119.2';

export const db = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false } },
);

export const PANEL_URL = 'https://geo-ug-developers.github.io/simub/panel.html';
const TOKEN = Deno.env.get('TELEGRAM_BOT_TOKEN') ?? '';
const API = `https://api.telegram.org/bot${TOKEN}`;

// deno-lint-ignore no-explicit-any
export async function tg(metodo: string, cuerpo: Record<string, unknown>): Promise<any> {
  const r = await fetch(`${API}/${metodo}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo),
  });
  const j = await r.json().catch(() => ({ ok: false, description: `http ${r.status}` }));
  // Al hacer administrador al bot (o al crecer el grupo) Telegram convierte el grupo en «supergrupo» y le cambia el número.
  // Se actualiza solo y se reintenta, para que nadie tenga que volver a vincular.
  const nuevo = j?.parameters?.migrate_to_chat_id;
  if (!j.ok && nuevo && cuerpo.chat_id != null && cuerpo.chat_id !== nuevo) {
    await db.from('chats').update({ chat_id: nuevo }).eq('chat_id', cuerpo.chat_id);
    return tg(metodo, { ...cuerpo, chat_id: nuevo });
  }
  if (!j.ok) console.error(`telegram ${metodo}`, j.description);
  return j;
}

/** Envía una foto (bytes) con texto y botones. */
// deno-lint-ignore no-explicit-any
export async function tgFoto(chatId: number, foto: Blob, caption: string, teclado?: unknown, responderA?: number): Promise<any> {
  const f = new FormData();
  f.append('chat_id', String(chatId));
  f.append('photo', foto, 'foto.jpg');
  f.append('caption', caption);
  f.append('parse_mode', 'HTML');
  if (teclado) f.append('reply_markup', JSON.stringify(teclado));
  if (responderA) f.append('reply_to_message_id', String(responderA));
  const r = await fetch(`${API}/sendPhoto`, { method: 'POST', body: f });
  const j = await r.json().catch(() => ({ ok: false }));
  if (!j.ok) console.error('telegram sendPhoto', j.description);
  return j;
}

/** Descarga un archivo que alguien mandó al bot. */
export async function tgArchivo(fileId: string): Promise<Blob | null> {
  const r = await tg('getFile', { file_id: fileId });
  if (!r.ok) return null;
  const a = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${r.result.file_path}`);
  return a.ok ? await a.blob() : null;
}

/** Secreto del webhook derivado del token del bot. */
export async function secretoWebhook(): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`simub-webhook:${TOKEN}`));
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 48);
}

/** Chat de Telegram vinculado a un rol (alertas, comunicacion, respaldo). */
export async function chatDe(rol: string): Promise<number | null> {
  const { data } = await db.from('chats').select('chat_id').eq('rol', rol).maybeSingle();
  return data?.chat_id ?? null;
}
export async function rolDeChat(chatId: number): Promise<string | null> {
  const { data } = await db.from('chats').select('rol').eq('chat_id', chatId).maybeSingle();
  return data?.rol ?? null;
}

// Sólo el sitio oficial puede llamar a las funciones desde un navegador (CORS).
export const ORIGEN = 'https://geo-ug-developers.github.io';
export const CORS = {
  'access-control-allow-origin': ORIGEN,
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-max-age': '600',
  'vary': 'origin',
};
/** Cabeceras de seguridad en todas las respuestas del servidor. */
export const SEGURIDAD = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'x-frame-options': 'DENY',
  'cache-control': 'no-store',
};
export const json = (cuerpo: unknown, status = 200) =>
  new Response(JSON.stringify(cuerpo), { status, headers: { ...CORS, ...SEGURIDAD, 'content-type': 'application/json' } });

/** IP de quien llama (la pone el proxy de Supabase). */
export function ipDe(req: Request): string {
  return (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'sin-ip').trim().slice(0, 64);
}

/**
 * Límite de peticiones: cuenta una en la ventana y devuelve `true` si ya se pasó de `max`.
 * La primera vez que se rebasa queda en la auditoría (y el Admin. Maestro recibe aviso por Telegram).
 * Si la base no responde, deja pasar: el límite nunca debe tumbar el servicio de emergencias.
 */
export async function excedido(clave: string, max: number, segundos: number): Promise<boolean> {
  const { data, error } = await db.rpc('limitar', { p_clave: clave, p_segundos: segundos });
  if (error) { console.error('limitar', error.message); return false; }
  const n = Number(data);
  if (n === max + 1) {
    await db.from('auditoria').insert({ quien: 'servidor', accion: 'limite_excedido', tabla: 'limites', registro: clave.slice(0, 120),
      detalle: { max, segundos } });
  }
  return n > max;
}
export const demasiadas = () => json({ error: 'demasiadas_peticiones' }, 429);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const esUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** Revisa los primeros bytes del archivo: que de verdad sea la imagen que dice ser. */
export async function esImagenReal(f: File): Promise<boolean> {
  const b = new Uint8Array(await f.slice(0, 12).arrayBuffer());
  const jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  const webp = b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
  return (f.type === 'image/jpeg' && jpg) || (f.type === 'image/png' && png) || (f.type === 'image/webp' && webp);
}
