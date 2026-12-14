import { defineMiddleware } from "astro:middleware";
import { getMountPath } from "./utils/mountPath";
import { SESSION_COOKIE, getPassword, safeEqual, sessionToken } from "./utils/auth";

// Rutas que no piden contraseña (relativas a la ruta de montaje).
// api/asset sirve los videos al sitio de Webflow y tiene que seguir siendo pública.
const PUBLIC = ["login", "api/asset", "favicon.svg"];

export const onRequest = defineMiddleware(async (context, next) => {
  const mount = getMountPath(context.locals);
  const path = context.url.pathname;
  const rel = path.startsWith(mount) ? path.slice(mount.length) : path.replace(/^\//, "");

  if (
    context.request.method === "OPTIONS" ||
    rel.startsWith("_astro/") ||
    PUBLIC.some((p) => rel === p || rel === `${p}/`)
  ) {
    return next();
  }

  const password = getPassword(context.locals);
  const cookie = context.cookies.get(SESSION_COOKIE)?.value ?? "";
  if (password && cookie && safeEqual(cookie, await sessionToken(password))) {
    return next();
  }

  if (rel.startsWith("api/")) {
    return new Response(JSON.stringify({ error: "No autorizado" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  return context.redirect(`${mount}login`);
});
