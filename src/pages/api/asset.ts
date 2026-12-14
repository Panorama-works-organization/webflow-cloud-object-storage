import type { APIRoute } from "astro";
import { ATTEMPTS_PREFIX } from "../../utils/auth";

// Sirve archivos del bucket en streaming, con soporte de Range.
// Así los videos grandes cargan por partes, se pueden adelantar
// y el worker no tiene que meter el archivo completo en memoria.

const CACHE = "public, max-age=31536000, immutable";

function parseRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;

  const [, startRaw, endRaw] = match;
  let start: number;
  let end: number;

  if (startRaw === "" && endRaw === "") return null;

  if (startRaw === "") {
    // bytes=-500 → los últimos 500 bytes
    const suffix = Number(endRaw);
    if (suffix === 0) return null;
    start = Math.max(size - suffix, 0);
    end = size - 1;
  } else {
    start = Number(startRaw);
    end = endRaw === "" ? size - 1 : Math.min(Number(endRaw), size - 1);
  }

  if (start > end || start >= size) return null;
  return { start, end };
}

function baseHeaders(object: R2Object) {
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.get("Content-Type")) {
    headers.set("Content-Type", "application/octet-stream");
  }
  headers.set("ETag", object.httpEtag);
  headers.set("Accept-Ranges", "bytes");
  headers.set("Cache-Control", CACHE);
  headers.set("Access-Control-Allow-Origin", "*");
  return headers;
}

const handle = async (request: Request, bucket: R2Bucket, headOnly: boolean) => {
  const url = new URL(request.url);
  const key = url.searchParams.get("key");
  if (!key) {
    return new Response("Missing key", { status: 400 });
  }
  if (key.startsWith(ATTEMPTS_PREFIX)) {
    return new Response("Not found", { status: 404 });
  }

  const meta = await bucket.head(key);
  if (!meta) {
    return new Response("Not found", { status: 404 });
  }

  const size = meta.size;
  const headers = baseHeaders(meta);

  const ifNoneMatch = request.headers.get("If-None-Match");
  if (ifNoneMatch && ifNoneMatch === meta.httpEtag) {
    return new Response(null, { status: 304, headers });
  }

  const rangeHeader = request.headers.get("Range");

  if (rangeHeader) {
    const range = parseRange(rangeHeader, size);
    if (!range) {
      headers.set("Content-Range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }

    const length = range.end - range.start + 1;
    headers.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
    headers.set("Content-Length", String(length));

    if (headOnly) {
      return new Response(null, { status: 206, headers });
    }

    const part = await bucket.get(key, {
      range: { offset: range.start, length },
    });
    if (!part || !("body" in part)) {
      return new Response("Not found", { status: 404 });
    }

    return new Response(part.body, { status: 206, headers });
  }

  headers.set("Content-Length", String(size));

  if (headOnly) {
    return new Response(null, { status: 200, headers });
  }

  const object = await bucket.get(key);
  if (!object || !("body" in object)) {
    return new Response("Not found", { status: 404 });
  }

  return new Response(object.body, { status: 200, headers });
};

export const GET: APIRoute = async ({ request, locals }) => {
  return handle(request, locals.runtime.env.CLOUD_FILES, false);
};

export const HEAD: APIRoute = async ({ request, locals }) => {
  return handle(request, locals.runtime.env.CLOUD_FILES, true);
};
