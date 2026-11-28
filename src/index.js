// Worker utama: API storan R2 + hidang web app (public/index.html)
import HTML from "../public/index.html";
import { handleDrama } from "./drama.js";
import { handleChars } from "./chars.js";

const MAX_UPLOAD_BYTES = 200 * 1024 * 1024; // 200 MB satu fail
const ALLOWED_PREFIXES = ["refs/", "videos/", "dramas/", "chars/"];

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

function authorized(request, env) {
  if (!env.APP_PASSWORD) return false; // wajib set APP_PASSWORD supaya app tidak terbuka kepada umum
  const header = request.headers.get("x-app-password") || "";
  const url = new URL(request.url);
  const q = url.searchParams.get("p") || "";
  return header === env.APP_PASSWORD || q === env.APP_PASSWORD;
}

async function listAll(bucket, prefix) {
  const objects = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix, cursor, include: ["httpMetadata", "customMetadata"] });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}

async function usage(env) {
  const objects = await listAll(env.MEDIA);
  const used = objects.reduce((sum, o) => sum + o.size, 0);
  const cap = Number(env.STORAGE_CAP_BYTES);
  const byType = {};
  for (const o of objects) {
    const t = o.key.split("/")[0];
    byType[t] = (byType[t] || 0) + o.size;
  }
  return { used, cap, free: Math.max(0, cap - used), count: objects.length, byType };
}

function safeName(name) {
  return (name || "fail").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(-80);
}

function validKey(key) {
  return ALLOWED_PREFIXES.some((p) => key.startsWith(p)) && !key.includes("..");
}

async function handleApi(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/health") return json({ ok: true });

  if (!env.APP_PASSWORD) return json({ error: "APP_PASSWORD belum ditetapkan di Cloudflare" }, 401);
  if (!authorized(request, env)) return json({ error: "Kata laluan salah" }, 401);

  if (path === "/api/usage" && method === "GET") return json(await usage(env));

  if (path.startsWith("/api/chars")) {
    const res = await handleChars(request, env, url, json);
    if (res) return res;
  }

  if (path.startsWith("/api/dramas")) {
    const res = await handleDrama(request, env, url, json);
    if (res) return res;
  }

  if (path === "/api/files" && method === "GET") {
    const prefix = url.searchParams.get("prefix") || "";
    const objects = await listAll(env.MEDIA, prefix);
    objects.sort((a, b) => b.uploaded - a.uploaded);
    return json({
      files: objects.map((o) => ({
        key: o.key,
        size: o.size,
        uploaded: o.uploaded,
        type: o.httpMetadata?.contentType || "",
        name: o.customMetadata?.name || o.key.split("/").pop(),
      })),
    });
  }

  // Upload: PUT /api/upload?kind=refs&name=foo.jpg  (badan = fail)
  if (path === "/api/upload" && method === "PUT") {
    const kind = url.searchParams.get("kind") === "videos" ? "videos" : "refs";
    const name = url.searchParams.get("name") || "fail";
    const size = Number(request.headers.get("content-length") || 0);
    if (!size) return json({ error: "Saiz fail tidak diketahui" }, 411);
    if (size > MAX_UPLOAD_BYTES) return json({ error: "Fail terlalu besar (had 200 MB)" }, 413);

    const u = await usage(env);
    if (u.used + size > u.cap) {
      return json({ error: "Storan penuh. Padam fail lama dahulu.", usage: u }, 507);
    }

    const key = `${kind}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safeName(name)}`;
    await env.MEDIA.put(key, request.body, {
      httpMetadata: { contentType: request.headers.get("content-type") || "application/octet-stream" },
      customMetadata: { name: name.slice(0, 200) },
    });
    return json({ key, usage: await usage(env) }, 201);
  }

  // Muat turun / papar fail
  if (path.startsWith("/api/file/") && method === "GET") {
    const key = decodeURIComponent(path.slice("/api/file/".length));
    if (!validKey(key)) return json({ error: "Kunci tidak sah" }, 400);
    const obj = await env.MEDIA.get(key, { range: request.headers });
    if (!obj) return json({ error: "Tiada" }, 404);
    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set("etag", obj.httpEtag);
    headers.set("accept-ranges", "bytes");
    headers.set("cache-control", "private, max-age=3600");
    let status = 200;
    if (obj.range && request.headers.has("range")) {
      const { offset = 0, length = obj.size - offset } = obj.range;
      headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${obj.size}`);
      headers.set("content-length", String(length));
      status = 206;
    } else {
      headers.set("content-length", String(obj.size));
    }
    return new Response(obj.body, { status, headers });
  }

  // Padam satu fail
  if (path.startsWith("/api/file/") && method === "DELETE") {
    const key = decodeURIComponent(path.slice("/api/file/".length));
    if (!validKey(key)) return json({ error: "Kunci tidak sah" }, 400);
    await env.MEDIA.delete(key);
    return json({ deleted: 1, usage: await usage(env) });
  }

  // Kosongkan semua (atau satu jenis): POST /api/clear?kind=refs|videos|all
  if (path === "/api/clear" && method === "POST") {
    const kind = url.searchParams.get("kind") || "all";
    const prefix = kind === "all" ? "" : `${kind}/`;
    const objects = await listAll(env.MEDIA, prefix);
    for (let i = 0; i < objects.length; i += 1000) {
      await env.MEDIA.delete(objects.slice(i, i + 1000).map((o) => o.key));
    }
    return json({ deleted: objects.length, usage: await usage(env) });
  }

  return json({ error: "Tidak dijumpai" }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      try {
        return await handleApi(request, env, url);
      } catch (err) {
        return json({ error: "Ralat pelayan", detail: String(err?.message || err) }, 500);
      }
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(HTML, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });
    }
    return new Response("Tidak dijumpai", { status: 404 });
  },
};
