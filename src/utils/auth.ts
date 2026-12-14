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
