// Semakan skrip percuma sebelum render, dan anggaran kos.
// Tiada GPU digunakan. Tujuan: tangkap kesilapan sebelum duit dibelanjakan.

const norm = (s) => String(s || "").trim().toLowerCase();

// Anggaran kos. Nombor ini anggaran awal dan akan diukur semula bila RunPod siap (Fasa 2).
export function costConfig(env) {
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== undefined && v !== "" ? Number(v) : d);
  return {
    budget: n(env.BUDGET_PER_VIDEO_USD, 1),
    gpuUsdPerSec: n(env.GPU_USD_PER_SEC, 0.00053), // contoh: GPU 48 GB serverless
    imageGpuSec: n(env.IMAGE_GPU_SEC, 8), // satu gambar pertama shot
    imageCandidates: n(env.IMAGE_CANDIDATES, 2), // 2 calon gambar setiap shot
    videoGpuSecPerSec: n(env.VIDEO_GPU_SEC_PER_SEC, 12), // Wan 2.2 draf laju, saat GPU per saat video
    lipsyncGpuSecPerSec: n(env.LIPSYNC_GPU_SEC_PER_SEC, 20), // InfiniteTalk, shot bercakap sahaja
    retryFactor: n(env.RETRY_FACTOR, 1.3), // ruang untuk cubaan semula
  };
}

export function estimateEpisode(ep, cfg) {
  let shots = 0, seconds = 0, talkSeconds = 0;
  for (const sc of ep.scenes || []) {
    for (const sh of sc.shots || []) {
      shots++;
      const s = Number(sh.seconds) || 0;
      seconds += s;
      if (norm(sh.speaker)) talkSeconds += s;
    }
  }
  const imageSec = shots * cfg.imageCandidates * cfg.imageGpuSec;
  const videoSec = seconds * cfg.videoGpuSecPerSec;
  const lipSec = talkSeconds * cfg.lipsyncGpuSecPerSec;
  const total = (imageSec + videoSec + lipSec) * cfg.retryFactor * cfg.gpuUsdPerSec;
  return {
    shots,
    seconds,
    talkSeconds,
    usd: Math.round(total * 1000) / 1000,
    parts: {
      images: Math.round(imageSec * cfg.gpuUsdPerSec * 1000) / 1000,
      video: Math.round(videoSec * cfg.gpuUsdPerSec * 1000) / 1000,
      lipsync: Math.round(lipSec * cfg.gpuUsdPerSec * 1000) / 1000,
    },
    budget: cfg.budget,
    overBudget: total > cfg.budget,
  };
}

// Pulang { shots: { "si.hi": {ready, errors[], warnings[]} }, errors[], warnings[] } untuk satu episod
export function checkEpisode(drama, ep, libById, targetSeconds) {
  const errors = [];
  const warnings = [];
  const shotResults = {};

  // Watak drama -> pustaka
  const castByName = new Map();
  for (const c of drama.characters || []) {
    if (!norm(c.name)) continue;
    const lib = c.libId ? libById.get(c.libId) : null;
    castByName.set(norm(c.name), { c, lib });
    if (lib && norm(lib.name) !== norm(c.name)) castByName.set(norm(lib.name), { c, lib });
  }
  const castIssue = (name) => {
    const entry = castByName.get(norm(name));
    if (!entry) return `Watak "${name}" tiada dalam senarai watak drama`;
    if (!entry.lib) return `Watak "${name}" belum dipautkan ke pustaka watak`;
    if (!entry.lib.refKeys?.length) return `Watak "${name}" belum ada gambar rujukan`;
    if (!entry.lib.approved) return `Watak "${name}" belum diluluskan dalam pustaka`;
    return null;
  };

  if (!ep.scenes?.length) errors.push("Episod belum ada babak");

  let total = 0;
  (ep.scenes || []).forEach((sc, si) => {
    const sceneChars = (sc.characters || []).map(norm);
    for (const d of sc.dialogue || []) {
      if (d.speaker && !castByName.has(norm(d.speaker)) && !/narator|narrator|suara/i.test(d.speaker)) {
        warnings.push(`Babak ${si + 1}: penutur "${d.speaker}" tiada dalam senarai watak`);
      }
    }
    if (!sc.shots?.length) errors.push(`Babak ${si + 1}: tiada shot`);

    (sc.shots || []).forEach((sh, hi) => {
      const e = [], w = [];
      const s = Number(sh.seconds) || 0;
      total += s;
      if (!String(sh.prompt || "").trim()) e.push("Prompt shot kosong");
      if (s < 2 || s > 6) w.push(`Panjang ${s} saat (sesuai 2 hingga 6 saat)`);

      const inShot = (sh.characters?.length ? sh.characters : sc.characters || []).filter(Boolean);
      for (const name of inShot) {
        const issue = castIssue(name);
        if (issue) e.push(issue);
      }
      if (norm(sh.speaker)) {
        if (!inShot.map(norm).includes(norm(sh.speaker))) e.push(`"${sh.speaker}" bercakap tetapi tiada dalam shot`);
        if (!String(sh.line || "").trim()) w.push("Ada penutur tetapi tiada dialog");
      }
      // Watak yang disebut dalam prompt tetapi tidak disenaraikan dalam shot
      for (const [n, { c }] of castByName) {
        if (n.length > 2 && norm(sh.prompt).includes(n) && !inShot.map(norm).includes(n)) {
          w.push(`Prompt sebut "${c.name}" tetapi dia tidak disenaraikan dalam shot`);
        }
      }
      if (sceneChars.length && inShot.some((x) => !sceneChars.includes(norm(x)))) {
        w.push("Ada watak dalam shot yang tiada dalam senarai babak");
      }
      shotResults[`${si}.${hi}`] = { ready: e.length === 0, errors: e, warnings: w };
    });
  });

  if (targetSeconds && total && Math.abs(total - targetSeconds) / targetSeconds > 0.25) {
    warnings.push(`Jumlah ${total} saat, sasaran ${targetSeconds} saat`);
  }
  const shotList = Object.values(shotResults);
  return {
    number: ep.number,
    errors,
    warnings,
    shots: shotResults,
    readyShots: shotList.filter((x) => x.ready).length,
    totalShots: shotList.length,
    ready: errors.length === 0 && shotList.length > 0 && shotList.every((x) => x.ready),
  };
}
