// Pustaka watak: setiap watak ada gambar rujukan yang Azrin luluskan sekali.
// Bila rupa atau gambar rujukan berubah, versi naik dan status lulus ditarik balik.

const key = (id) => `chars/${id}.json`;
const validId = (id) => /^[a-z0-9-]{6,40}$/.test(id || "");

export async function listChars(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.MEDIA.list({ prefix: "chars/", cursor });
    const objs = await Promise.all(page.objects.map((o) => env.MEDIA.get(o.key).then((r) => r?.json())));
    out.push(...objs.filter(Boolean));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

async function load(env, id) {
  if (!validId(id)) return null;
  const o = await env.MEDIA.get(key(id));
  return o ? o.json() : null;
}

async function save(env, c) {
  c.updatedAt = new Date().toISOString();
  await env.MEDIA.put(key(c.id), JSON.stringify(c), {
    httpMetadata: { contentType: "application/json" },
    customMetadata: { name: "Watak: " + (c.name || "").slice(0, 150) },
  });
  return c;
}

const clean = (s, n) => String(s ?? "").trim().slice(0, n);

export async function handleChars(request, env, url, json) {
  const parts = url.pathname.split("/").filter(Boolean); // api, chars, id, action
  if (parts[1] !== "chars") return null;
  const method = request.method;
  const id = parts[2];

  if (!id && method === "GET") return json({ chars: await listChars(env) });

  if (!id && method === "POST") {
    const b = await request.json().catch(() => ({}));
    const name = clean(b.name, 80);
    if (!name) return json({ error: "Nama watak diperlukan" }, 400);
    const c = {
      id: crypto.randomUUID().slice(0, 13),
      name,
      role: clean(b.role, 120),
      look: clean(b.look, 1500),
      voice: clean(b.voice, 300),
      refKeys: [],
      approved: false,
      version: 1,
      createdAt: new Date().toISOString(),
    };
    return json(await save(env, c), 201);
  }

  const c = await load(env, id);
  if (!c) return json({ error: "Watak tidak dijumpai" }, 404);

  if (parts.length === 3 && method === "GET") return json(c);

  if (parts.length === 3 && method === "PUT") {
    const b = await request.json().catch(() => ({}));
    const next = {
      name: b.name !== undefined ? clean(b.name, 80) || c.name : c.name,
      role: b.role !== undefined ? clean(b.role, 120) : c.role,
      look: b.look !== undefined ? clean(b.look, 1500) : c.look,
      voice: b.voice !== undefined ? clean(b.voice, 300) : c.voice,
      refKeys: Array.isArray(b.refKeys)
        ? b.refKeys.filter((k) => typeof k === "string" && k.startsWith("refs/")).slice(0, 12)
        : c.refKeys,
    };
    // Rupa atau rujukan berubah: perlu lulus semula
    const visualChanged = next.look !== c.look || JSON.stringify(next.refKeys) !== JSON.stringify(c.refKeys);
    if (visualChanged) {
      c.version = (c.version || 1) + 1;
      c.approved = false;
    }
    // Buang fail rujukan yang dikeluarkan
    const removed = (c.refKeys || []).filter((k) => !next.refKeys.includes(k));
    if (removed.length) await env.MEDIA.delete(removed);
    Object.assign(c, next);
    return json(await save(env, c));
  }

  if (parts[3] === "approve" && method === "POST") {
    if (!c.refKeys?.length) return json({ error: "Tambah sekurang-kurangnya 1 gambar rujukan dahulu" }, 400);
    c.approved = true;
    c.approvedVersion = c.version;
    c.approvedAt = new Date().toISOString();
    return json(await save(env, c));
  }

  if (parts.length === 3 && method === "DELETE") {
    if (c.refKeys?.length) await env.MEDIA.delete(c.refKeys);
    await env.MEDIA.delete(key(c.id));
    return json({ deleted: 1 });
  }

  return json({ error: "Tidak dijumpai" }, 404);
}
