// Sesión simple con contraseña para proteger la app.
// La contraseña vive en la variable de entorno UPLOAD_PASSWORD.
// La cookie guarda un HMAC de un texto fijo firmado con la contraseña:
// si cambias la contraseña, todas las sesiones abiertas se cierran.

export const SESSION_COOKIE = "upload_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 días

export function getPassword(locals: App.Locals): string {
  const env = locals?.runtime?.env as Record<string, string> | undefined;
  return env?.UPLOAD_PASSWORD ?? "";
}

export async function sessionToken(password: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode("upload-session-v1"));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Compara sin cortar en la primera diferencia.
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Límite de intentos: 3 fallos seguidos desde la misma IP bloquean el login
// durante LOCK_MINUTES. Se guarda en el bucket, bajo una carpeta interna
// que no aparece en el listado ni se sirve por api/asset.
export const ATTEMPTS_PREFIX = "_login-attempts/";
export const MAX_ATTEMPTS = 3;
export const LOCK_MINUTES = 15;

type Attempts = { count: number; lockedUntil: number };

async function attemptsKey(request: Request): Promise<string> {
  const ip =
    request.headers.get("CF-Connecting-IP") ??
    request.headers.get("X-Forwarded-For")?.split(",")[0].trim() ??
    "unknown";
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  const hex = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return ATTEMPTS_PREFIX + hex;
}

async function readAttempts(bucket: R2Bucket, key: string): Promise<Attempts> {
  const obj = await bucket.get(key);
  if (!obj) return { count: 0, lockedUntil: 0 };
  try {
    return (await obj.json()) as Attempts;
  } catch {
    return { count: 0, lockedUntil: 0 };
  }
}

// Minutos que faltan de bloqueo, o 0 si puede intentar.
export async function lockedMinutes(bucket: R2Bucket, request: Request): Promise<number> {
  const a = await readAttempts(bucket, await attemptsKey(request));
  const left = a.lockedUntil - Date.now();
  return left > 0 ? Math.ceil(left / 60000) : 0;
}

// Suma un fallo. Devuelve los intentos que quedan (0 = quedó bloqueado).
export async function registerFailure(bucket: R2Bucket, request: Request): Promise<number> {
  const key = await attemptsKey(request);
  const a = await readAttempts(bucket, key);
  const count = a.lockedUntil && a.lockedUntil <= Date.now() ? 1 : a.count + 1;
  const lockedUntil = count >= MAX_ATTEMPTS ? Date.now() + LOCK_MINUTES * 60000 : 0;
  await bucket.put(key, JSON.stringify({ count, lockedUntil }));
  return Math.max(MAX_ATTEMPTS - count, 0);
}

export async function clearAttempts(bucket: R2Bucket, request: Request): Promise<void> {
  await bucket.delete(await attemptsKey(request));
}
