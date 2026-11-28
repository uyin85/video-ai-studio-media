// Perancang drama mikro: cerita -> episod -> babak -> shot
// Guna Workers AI (binding env.AI). Disimpan sebagai JSON dalam R2 di bawah dramas/.
import { listChars } from "./chars.js";
import { checkEpisode, estimateEpisode, costConfig } from "./checks.js";

const DEFAULT_MODEL = "@cf/openai/gpt-oss-120b";

const SYSTEM = `Kamu penulis skrip drama mikro menegak (9:16) untuk TikTok/Reels dalam Bahasa Melayu Malaysia yang semula jadi.
Gaya: cangkuk kuat dalam 3 saat pertama, emosi jelas, setiap episod tamat dengan cliffhanger.
Balas dengan JSON sah sahaja, tanpa teks lain dan tanpa blok kod.`;

function extractJson(text) {
  if (typeof text !== "string") return text;
  let t = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("AI tidak memulangkan JSON");
  return JSON.parse(t.slice(start, end + 1));
}

async function askAI(env, prompt, maxTokens = 4000) {
  if (!env.AI) throw new Error("Binding AI belum disambung");
  const model = env.AI_MODEL || DEFAULT_MODEL;
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await env.AI.run(model, {
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: prompt },
        ],
        max_tokens: maxTokens,
      });
      const text = res?.choices?.[0]?.message?.content ?? res?.response ?? res;
      return extractJson(text);
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error("AI gagal: " + (lastErr?.message || lastErr));
}

const clampInt = (v, min, max, def) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

function outlineContext(d, libById) {
  return JSON.stringify({
    title: d.title,
    logline: d.logline,
    style: d.settings?.style,
    characters: (d.characters || []).map((c) => {
      const lib = c.libId && libById ? libById.get(c.libId) : null;
      return { name: lib?.name || c.name, role: c.role, look: lib?.look || c.look };
    }),
    episodes: d.episodes.map((e) => ({ number: e.number, title: e.title, summary: e.summary, cliffhanger: e.cliffhanger })),
  });
}

async function generateOutline(env, { idea, episodes, seconds, style }, lib) {
  const libText = lib.length
    ? `\nWatak sedia ada dalam pustaka (guna semula jika sesuai, kekalkan nama tepat): ${JSON.stringify(lib.map((c) => ({ name: c.name, role: c.role, look: c.look })))}`
    : "";
  const prompt = `Idea cerita: ${idea}${libText}
Bilangan episod: ${episodes}. Panjang setiap episod: ${seconds} saat.
Gaya / genre: ${style || "bebas, ikut idea"}.

Bina rangka siri. Watak mesti ada rupa fizikal yang jelas dan konsisten (untuk penjanaan imej). Busur cerita mesti berkembang merentas episod.
Pulangkan JSON:
{"title":"","logline":"","characters":[{"name":"","role":"","look":"penerangan rupa fizikal, pakaian, umur"}],
"episodes":[{"number":1,"title":"","summary":"2-4 ayat","cliffhanger":""}]}
Mesti tepat ${episodes} episod.`;
  return askAI(env, prompt, 6000);
}

async function generateScenes(env, d, ep, instruction, libById) {
  const seconds = d.settings?.seconds || 60;
  const names = (d.characters || []).map((c) => (c.libId && libById.get(c.libId)?.name) || c.name).filter(Boolean);
  const prompt = `Rangka siri: ${outlineContext(d, libById)}

Tulis babak untuk Episod ${ep.number} "${ep.title}" (jumlah lebih kurang ${seconds} saat).
Ringkasan episod: ${ep.summary}
Cliffhanger: ${ep.cliffhanger}
${instruction ? "Arahan tambahan daripada pengguna: " + instruction : ""}

Pecahkan kepada 3 hingga 8 babak. Setiap babak ada 1 hingga 4 shot (setiap shot 2 hingga 6 saat), jumlah saat semua shot lebih kurang ${seconds}.
Dialog dan narasi dalam Bahasa Melayu. "prompt" shot dalam Bahasa Inggeris untuk model video AI: subjek (guna rupa watak), aksi, latar, pencahayaan, gaya sinematik, vertical 9:16.
Nama watak yang dibenarkan sahaja: ${JSON.stringify(names)}. Jangan cipta watak bernama baharu; figuran tanpa nama boleh disebut dalam prompt sebagai "villagers" dsb.
Setiap shot: "characters" = watak bernama yang kelihatan dalam shot; "speaker" = watak yang bercakap dalam shot ini (kosong jika tiada); "line" = ayat yang dia sebut dalam shot ini. Seorang penutur sahaja setiap shot. Penutur mesti ada dalam "characters".
Pulangkan JSON:
{"scenes":[{"number":1,"location":"","time":"","characters":["nama"],"action":"apa berlaku","dialogue":[{"speaker":"","line":""}],"narration":"",
"shots":[{"camera":"close-up/medium/wide + gerakan","seconds":3,"characters":["nama"],"speaker":"","line":"","prompt":""}]}]}`;
  const out = await askAI(env, prompt, 8000);
  return Array.isArray(out.scenes) ? out.scenes : [];
}

async function rewriteEpisode(env, d, ep, instruction, libById) {
  const prompt = `Rangka siri: ${outlineContext(d, libById)}

Tulis semula rangka Episod ${ep.number} sahaja mengikut arahan ini: ${instruction || "jadikan lebih dramatik dan menarik"}.
Kekalkan kesinambungan dengan episod lain.
Pulangkan JSON: {"title":"","summary":"","cliffhanger":""}`;
  return askAI(env, prompt, 2000);
}

const key = (id) => `dramas/${id}.json`;

async function load(env, id) {
  if (!/^[a-z0-9-]{6,40}$/.test(id)) return null;
  const obj = await env.MEDIA.get(key(id));
  return obj ? obj.json() : null;
}

async function save(env, d) {
  d.updatedAt = new Date().toISOString();
  await env.MEDIA.put(key(d.id), JSON.stringify(d), {
    httpMetadata: { contentType: "application/json" },
    customMetadata: { name: (d.title || "Drama").slice(0, 200) },
  });
  return d;
}

// Pulang Response, atau null kalau laluan bukan milik modul ini
export async function handleDrama(request, env, url, json) {
  const parts = url.pathname.split("/").filter(Boolean); // api, dramas, id, episodes, n, action
  if (parts[1] !== "dramas") return null;
  const method = request.method;
  const id = parts[2];

  if (!id && method === "GET") {
    const list = [];
    let cursor;
    do {
      const page = await env.MEDIA.list({ prefix: "dramas/", cursor, include: ["customMetadata"] });
      for (const o of page.objects) {
        list.push({ id: o.key.slice(7, -5), title: o.customMetadata?.name || "Drama", updated: o.uploaded });
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    list.sort((a, b) => new Date(b.updated) - new Date(a.updated));
    return json({ dramas: list });
  }

  if (!id && method === "POST") {
    const body = await request.json().catch(() => ({}));
    const idea = String(body.idea || "").trim().slice(0, 4000);
    if (!idea) return json({ error: "Sila tulis idea cerita" }, 400);
    const settings = {
      episodes: clampInt(body.episodes, 1, 30, 5),
      seconds: clampInt(body.seconds, 15, 180, 60),
      style: String(body.style || "").slice(0, 300),
    };
    const lib = await listChars(env);
    const out = await generateOutline(env, { idea, ...settings }, lib);
    const episodes = (out.episodes || []).map((e, i) => ({
      number: i + 1,
      title: e.title || `Episod ${i + 1}`,
      summary: e.summary || "",
      cliffhanger: e.cliffhanger || "",
      scenes: [],
    }));
    const d = {
      id: crypto.randomUUID().slice(0, 13),
      createdAt: new Date().toISOString(),
      idea,
      settings,
      title: out.title || "Drama baharu",
      logline: out.logline || "",
      characters: (out.characters || []).map((c) => {
        const match = lib.find((l) => l.name.trim().toLowerCase() === String(c.name || "").trim().toLowerCase());
        return { name: c.name || "", role: c.role || "", look: match?.look || c.look || "", libId: match?.id || "" };
      }),
      episodes,
    };
    return json(await save(env, d), 201);
  }

  const d = await load(env, id || "");
  if (!d) return json({ error: "Drama tidak dijumpai" }, 404);

  if (parts.length === 3) {
    if (method === "GET") return json(d);
    if (method === "PUT") {
      const body = await request.json().catch(() => null);
      if (!body || !Array.isArray(body.episodes)) return json({ error: "Data tidak sah" }, 400);
      const merged = { ...body, id: d.id, createdAt: d.createdAt };
      const size = JSON.stringify(merged).length;
      if (size > 2_000_000) return json({ error: "Drama terlalu besar" }, 413);
      return json(await save(env, merged));
    }
    if (method === "DELETE") {
      await env.MEDIA.delete(key(d.id));
      return json({ deleted: 1 });
    }
  }

  // Semakan percuma + anggaran kos untuk semua episod
  if (parts[3] === "check" && method === "POST") {
    const libById = new Map((await listChars(env)).map((c) => [c.id, c]));
    const cfg = costConfig(env);
    const episodes = d.episodes.map((ep) => ({
      ...checkEpisode(d, ep, libById, d.settings?.seconds),
      cost: estimateEpisode(ep, cfg),
    }));
    return json({ episodes, checkedAt: new Date().toISOString() });
  }

  // /api/dramas/:id/episodes/:n/(scenes|rewrite)
  if (parts[3] === "episodes" && method === "POST") {
    const libById = new Map((await listChars(env)).map((c) => [c.id, c]));
    const n = parseInt(parts[4], 10);
    const ep = d.episodes.find((e) => e.number === n);
    if (!ep) return json({ error: "Episod tidak dijumpai" }, 404);
    const body = await request.json().catch(() => ({}));
    const instruction = String(body.instruction || "").slice(0, 1000);
    if (parts[5] === "scenes") {
      ep.scenes = await generateScenes(env, d, ep, instruction, libById);
      return json(await save(env, d));
    }
    if (parts[5] === "rewrite") {
      const out = await rewriteEpisode(env, d, ep, instruction, libById);
      Object.assign(ep, {
        title: out.title || ep.title,
        summary: out.summary || ep.summary,
        cliffhanger: out.cliffhanger || ep.cliffhanger,
      });
      return json(await save(env, d));
    }
  }

  return json({ error: "Tidak dijumpai" }, 404);
}
