// Captcha de Cloudflare Turnstile (modo administrado): a casi todos los deja pasar sin hacer nada;
// solo si algo se ve sospechoso pide un clic. Lo exige Supabase al iniciar sesión y al crear la
// sesión anónima de la app ciudadana. La clave de sitio es pública; la secreta vive en Supabase.
const SITE_KEY = '0x4AAAAAAGZ4NjnBbYGx5d6_';
const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface Turnstile {
  render(el: HTMLElement, o: Record<string, unknown>): string;
  remove(id: string): void;
}
declare global { interface Window { turnstile?: Turnstile } }

let carga: Promise<boolean> | null = null;
function cargar(): Promise<boolean> {
  if (window.turnstile) return Promise.resolve(true);
  carga ??= new Promise<boolean>((ok) => {
    const s = document.createElement('script');
    s.src = SCRIPT; s.async = true;
    s.onload = () => ok(true);
    s.onerror = () => { carga = null; ok(false); };
    document.head.appendChild(s);
    setTimeout(() => ok(Boolean(window.turnstile)), 10000);
  });
  return carga;
}

/**
 * Pide un token de un solo uso. Si Cloudflare no responde devuelve null y se intenta sin él:
 * mientras el captcha esté apagado en Supabase todo sigue funcionando igual.
 */
export async function tokenCaptcha(): Promise<string | null> {
  if (!(await cargar()) || !window.turnstile) return null;
  const caja = document.createElement('div');
  caja.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:10000';
  caja.setAttribute('role', 'dialog');
  caja.setAttribute('aria-label', 'Verificación de seguridad');
  document.body.appendChild(caja);
  const t = window.turnstile;
  return new Promise<string | null>((fin) => {
    let id = '';
    const terminar = (v: string | null) => {
      clearTimeout(reloj);
      try { if (id) t.remove(id); } catch { /* ya no existe */ }
      caja.remove(); fin(v);
    };
    // Si Cloudflare no contesta en 15 s se sigue sin token (nunca se deja esperando a nadie);
    // si pide un clic, se le da hasta 2 minutos a la persona.
    let reloj = setTimeout(() => terminar(null), 15000);
    try {
      id = t.render(caja, {
        sitekey: SITE_KEY, appearance: 'interaction-only', language: 'es',
        callback: (token: string) => terminar(token),
        'before-interactive-callback': () => { clearTimeout(reloj); reloj = setTimeout(() => terminar(null), 120000); },
        'error-callback': () => terminar(null),
        'expired-callback': () => terminar(null),
        'timeout-callback': () => terminar(null),
      });
    } catch { terminar(null); }
  });
}
