# Studio Video AI

Web app peribadi untuk menjana video menegak 9:16 menggunakan ComfyUI di RunPod Serverless.

## Fasa 1 (asas)
- Cloudflare Worker hidang web app (`public/`) dan API (`src/index.js`)
- R2 bucket `video-ai-studio-media` untuk gambar rujukan (`refs/`) dan video (`videos/`)
- Had storan 5 GB, meter penggunaan, padam satu fail atau kosongkan semua
- Mod: klip biasa (aktif), video muzik dan drama mikro (akan datang)

## Drama mikro
Mod "Drama mikro" guna Workers AI (`AI_MODEL` dalam wrangler.toml) untuk:
idea → rangka siri (watak + episod) → babak setiap episod (dialog BM, prompt shot BI 9:16).
Semua boleh diedit dan disimpan sebagai JSON dalam R2 (`dramas/`).
Pustaka watak (`chars/`): gambar rujukan diluluskan sekali; ubah rupa/gambar = versi naik, perlu lulus semula.
Semakan skrip percuma (`src/checks.js`): watak dalam shot mesti dipautkan dan lulus, penutur mesti ada dalam shot, panjang shot 2–6 saat.
Anggaran kos setiap episod berbanding `BUDGET_PER_VIDEO_USD` (pemalar dalam `costConfig`, akan diukur semula di Fasa 2).
Ujian tempatan tanpa AI sebenar: `npx wrangler dev -c test/wrangler.test.toml --local`

## Rahsia
Jangan simpan kunci dalam repo. Set melalui Cloudflare:
```
npx wrangler secret put APP_PASSWORD
npx wrangler secret put RUNPOD_API_KEY   # Fasa 2
```

## Jalankan
```
npm install
npm run dev      # tempatan
npm run deploy   # ke Cloudflare
```
