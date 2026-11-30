// Pruebas de las ayudas de seguridad del servidor (no tocan la red).
import assert from 'node:assert/strict';
Deno.env.set('SUPABASE_URL', 'http://localhost:1');
Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', 'x');
const { esImagenReal, esUuid, ipDe, json, ORIGEN } = await import('./servicios.ts');

Deno.test('imagen real según sus primeros bytes', async () => {
  const jpg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])], 'a.jpg', { type: 'image/jpeg' });
  const falsa = new File([new TextEncoder().encode('<script>alert(1)</script>')], 'a.jpg', { type: 'image/jpeg' });
  const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], 'a.png', { type: 'image/png' });
  const webp = new File([new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ')], 'a.webp', { type: 'image/webp' });
  assert.equal(await esImagenReal(jpg), true);
  assert.equal(await esImagenReal(png), true);
  assert.equal(await esImagenReal(webp), true);
  assert.equal(await esImagenReal(falsa), false);
  assert.equal(await esImagenReal(new File([png], 'x.jpg', { type: 'image/jpeg' })), false, 'png disfrazado de jpg');
});
Deno.test('uuid válido', () => {
  assert.equal(esUuid('6f1c2a3b-1d2e-4f5a-8b9c-0d1e2f3a4b5c'), true);
  assert.equal(esUuid('../../admin/users'), false);
  assert.equal(esUuid(123), false);
});
Deno.test('IP y cabeceras', async () => {
  assert.equal(ipDe(new Request('http://x', { headers: { 'x-forwarded-for': '9.9.9.9, 10.0.0.1' } })), '9.9.9.9');
  const r = json({ ok: true });
  assert.equal(r.headers.get('access-control-allow-origin'), ORIGEN);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  await r.text();
});
