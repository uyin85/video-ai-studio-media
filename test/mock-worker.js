// Untuk ujian tempatan sahaja: ganti Workers AI dengan jawapan palsu
import worker from "../src/index.js";
const fakeAI = {
  async run(model, { messages }) {
    const p = messages[1].content;
    let out;
    if (p.includes("Bina rangka siri")) {
      out = { title: "Bangkit", logline: "Pemuda lemah jadi kuat.", characters: [{ name: "Amir", role: "Hero", look: "kurus, 20-an" }],
        episodes: [1, 2, 3].map((n) => ({ number: n, title: "Ep " + n, summary: "Ringkasan " + n, cliffhanger: "Cliff " + n })) };
    } else if (p.includes("Tulis babak")) {
      out = { scenes: [{ number: 1, location: "Sawah", time: "Petang", characters: ["Amir"], action: "Amir dibuli", dialogue: [{ speaker: "Hassan", line: "Lemah!" }], narration: "", shots: [{ camera: "close-up", seconds: 3, characters: ["Amir"], speaker: "", line: "", prompt: "Amir, thin young man, rice field, vertical 9:16" }, { camera: "medium", seconds: 4, characters: ["Amir"], speaker: "Hassan", line: "Lemah!", prompt: "Hassan shouting at Amir" }] }] };
    } else out = { title: "Ep baru", summary: "Ditulis semula", cliffhanger: "Baru" };
    return { choices: [{ message: { content: "```json\n" + JSON.stringify(out) + "\n```" } }] };
  },
};
export default { fetch: (req, env, ctx) => worker.fetch(req, { ...env, AI: fakeAI }, ctx) };
