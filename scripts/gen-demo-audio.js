// Generates the recorded voices used by Demo mode, so reviewers hear real Indian
// voices without any API key. Run once with a Sarvam key, then commit public/demo-audio.
//   SARVAM_API_KEY=... npm run gen-audio      (or put the key in a .env file)
// Already generated files are skipped, so it is safe to re-run.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "public", "demo-audio");

function loadKey() {
  if (process.env.SARVAM_API_KEY) return process.env.SARVAM_API_KEY.trim();
  try {
    const env = fs.readFileSync(path.join(ROOT, ".env"), "utf8");
    const m = env.match(/^\s*SARVAM_API_KEY\s*=\s*"?([^"\n\r]+)"?/m);
    if (m) return m[1].trim();
  } catch {}
  return "";
}
const KEY = loadKey();
if (!KEY) { console.error("No SARVAM_API_KEY found (env or .env). Nothing generated."); process.exit(1); }

// Load the same phrase and scenario files the browser uses.
const ctx = {};
vm.createContext(ctx);
for (const f of ["phrases.js", "scenarios.js"]) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, "public", f), "utf8") + "\n;globalThis.__x = { LANGS, PHRASES, CHIPS, YESNO_CHIPS, GREETING_SPOKEN, ISSUE_LABELS, typeof_scen: typeof SCENARIOS === 'undefined' ? null : SCENARIOS };", ctx);
}
const { PHRASES, CHIPS, YESNO_CHIPS, GREETING_SPOKEN, ISSUE_LABELS } = ctx.__x;
const SCENARIOS = ctx.__x.typeof_scen;

// Must match app.js exactly.
function fnv(str) { let h = 0x811c9dc5; for (const ch of str) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, "0"); }
const fill = (tpl, vars) => tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
const spaced = (s) => String(s).replace(/[^0-9A-Za-z]/g, "").split("").join(" ");

const HELPLINE = "ishita", AGENT_EAR = "kavya";
const CALLER_VOICE = { "odia-nowater": "rahul", "hinglish-leak": "amit", "bhojpuri-bill": "ratan" };

const jobs = new Map();
function add(who, lang, text, speaker) {
  if (!text) return;
  const key = fnv(`${who}|${lang}|${text}`);
  if (!jobs.has(key)) jobs.set(key, { key, who, lang, text, speaker });
}

add("line", "en-IN", GREETING_SPOKEN, HELPLINE);
const helplineLangs = new Set(["hi-IN"]); // Hindi phrases also serve the try-it-yourself call
for (const sc of SCENARIOS) {
  const L = sc.callerLang, A = sc.agentLang;
  helplineLangs.add(L);
  for (const t of sc.turns) {
    add("caller", L, t.orig, CALLER_VOICE[sc.id] || "rahul");
    if (A !== L || sc.dialect) add("line", A, t.agent, AGENT_EAR);
  }
  add("caller", L, sc.confirmYes.orig, CALLER_VOICE[sc.id] || "rahul");
  if (A !== L || sc.dialect) add("line", A, sc.confirmYes.agent, AGENT_EAR);
  // Read-back, complaint ID and SMS for this scenario's exact values.
  const f = {};
  for (const t of sc.turns) Object.assign(f, t.fields);
  const vars = { name: f.name?.native || f.name?.value || "-", area: f.area?.native || f.area?.value, phone: spaced(f.phone.value) };
  add("line", L, fill(PHRASES.readBack[L], vars), HELPLINE);
  add("line", L, fill(PHRASES.complaintId[L], { idSpoken: spaced(sc.demoId) }), HELPLINE);
}
for (const L of helplineLangs) {
  for (const k of ["noise", "unclear", "areYouThere", "silenceEnd", "whichWrong"]) add("line", L, PHRASES[k][L], HELPLINE);
  for (const c of [...CHIPS, ...YESNO_CHIPS]) add("line", L, c.text[L], HELPLINE);
}

async function tts(job, speaker) {
  const res = await fetch("https://api.sarvam.ai/text-to-speech", {
    method: "POST",
    headers: { "api-subscription-key": KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ text: job.text, language_code: job.lang, model: "bulbul:v3", speaker, pace: job.who === "caller" ? 1.0 : 0.95, speech_sample_rate: 22050, output_audio_codec: "mp3" }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${body.slice(0, 160)}`);
  return Buffer.from(JSON.parse(body).audios[0], "base64");
}

(async () => {
  if (process.env.DRY_RUN) {
    const byLang = {};
    for (const j of jobs.values()) byLang[`${j.who} ${j.lang}`] = (byLang[`${j.who} ${j.lang}`] || 0) + 1;
    console.log(jobs.size, "clips", byLang);
    return;
  }
  fs.mkdirSync(OUT, { recursive: true });
  const manifestPath = path.join(OUT, "manifest.json");
  let manifest = {};
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); } catch {}
  let made = 0, skipped = 0, failed = 0;
  for (const job of jobs.values()) {
    const file = `${job.key}.mp3`;
    if (manifest[job.key] && fs.existsSync(path.join(OUT, file))) { skipped++; continue; }
    try {
      let buf;
      try { buf = await tts(job, job.speaker); }
      catch (e) { buf = await tts(job, "shubh"); } // fall back to the default voice
      fs.writeFileSync(path.join(OUT, file), buf);
      manifest[job.key] = file; made++;
      process.stdout.write(`✓ ${job.who} ${job.lang} ${job.text.slice(0, 40)}\n`);
    } catch (e) { failed++; console.error(`✗ ${job.lang} ${job.text.slice(0, 40)}: ${e.message}`); }
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 1));
  console.log(`\nDone: ${made} generated, ${skipped} already there, ${failed} failed. Total clips: ${Object.keys(manifest).length}`);
})();
