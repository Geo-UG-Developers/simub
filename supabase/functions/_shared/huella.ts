// Huella del propio celular (WebAuthn / passkeys). La huella o la cara NUNCA salen del teléfono:
// el teléfono firma un reto con una llave que sólo él tiene y aquí se verifica con la llave pública.
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from 'npm:@simplewebauthn/server@14.1.0';
import { isoBase64URL } from 'npm:@simplewebauthn/server@14.1.0/helpers';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from 'npm:@simplewebauthn/server@14.1.0';
import { ORIGEN } from './servicios.ts';

// El dominio de la app es el «dueño» de las huellas: una huella registrada aquí no sirve en otro sitio.
const env = (k: string) => (globalThis as { Deno?: { env: { get(k: string): string | undefined } } }).Deno?.env.get(k);
export const ORIGEN_HUELLA = env('WEBAUTHN_ORIGEN') ?? ORIGEN;
export const RP_ID = env('WEBAUTHN_RP_ID') ?? new URL(ORIGEN_HUELLA).hostname;

export interface HuellaGuardada { credencial: string; clave_publica: string; contador: number; transportes: string[] }

export function opcionesRegistro(userId: string, correo: string, nombre: string, existentes: HuellaGuardada[]) {
  return generateRegistrationOptions({
    rpName: 'SIMUB', rpID: RP_ID,
    userName: correo || nombre, userDisplayName: nombre || correo,
    userID: new TextEncoder().encode(userId),
    attestationType: 'none',
    excludeCredentials: existentes.map((h) => ({ id: h.credencial, transports: h.transportes })),
    // La del propio teléfono (huella, cara o PIN de bloqueo), con verificación obligatoria.
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
    timeout: 120000,
  });
}

export async function verificarRegistro(respuesta: RegistrationResponseJSON, reto: string) {
  const v = await verifyRegistrationResponse({
    response: respuesta, expectedChallenge: reto, expectedOrigin: ORIGEN_HUELLA, expectedRPID: RP_ID, requireUserVerification: true,
  });
  if (!v.verified) return null;
  const c = v.registrationInfo.credential;
  return { credencial: c.id, clave_publica: isoBase64URL.fromBuffer(c.publicKey), contador: c.counter, transportes: (c.transports ?? []) as string[] };
}

export function opcionesUso(huellas: HuellaGuardada[]) {
  return generateAuthenticationOptions({
    rpID: RP_ID, userVerification: 'required', timeout: 120000,
    allowCredentials: huellas.map((h) => ({ id: h.credencial, transports: h.transportes })),
  });
}

export async function verificarUso(respuesta: AuthenticationResponseJSON, reto: string, h: HuellaGuardada) {
  const v = await verifyAuthenticationResponse({
    response: respuesta, expectedChallenge: reto, expectedOrigin: ORIGEN_HUELLA, expectedRPID: RP_ID, requireUserVerification: true,
    credential: { id: h.credencial, publicKey: isoBase64URL.toBuffer(h.clave_publica), counter: Number(h.contador), transports: h.transportes },
  });
  return v.verified ? v.authenticationInfo.newCounter : null;
}
