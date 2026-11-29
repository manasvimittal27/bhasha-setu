// Bhasha Setu - live voice translator for Indian helpline calls.
// Express server: serves the web app, proxies Sarvam AI (the key never reaches the
// browser), relays a phone caller to the agent console over WebSocket, and keeps
// anonymous call metrics for the impact dashboard. Without SARVAM_API_KEY the app
// runs in Demo mode.

const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const http = require("http");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");
const QRCode = require("qrcode");

const PORT = process.env.PORT || 3000;
const KEY = (process.env.SARVAM_API_KEY || "").trim();
const BASE = "https://api.sarvam.ai";
const STT_MODEL = process.env.STT_MODEL || "saaras:v3";
const TTS_MODEL = process.env.TTS_MODEL || "bulbul:v3";
const TTS_SPEAKER = process.env.TTS_SPEAKER || "ishita";
const LLM_MODEL = process.env.LLM_MODEL || "sarvam-105b";
const TRANSLATE_MODEL = process.env.TRANSLATE_MODEL || "sarvam-translate:v1";
const TIMEOUT_MS = 20000;
const PER_IP_LIMIT = Number(process.env.PER_IP_LIMIT || 150); // AI requests per IP per 10 minutes
const DAILY_LIMIT = Number(process.env.DAILY_LIMIT || 3000);  // AI requests per day, all users
const DATA_FILE = path.join(__dirname, "data", "calls.json");

// Languages Mayura (translate) supports; others go to sarvam-translate:v1.
const MAYURA = new Set(["bn-IN", "en-IN", "gu-IN", "hi-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN"]);

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// Never write phone numbers or other long digit runs to logs.
const mask = (s) => String(s || "").replace(/\d[\d\s-]{4,}\d/g, "****");
const log = (...a) => console.log(new Date().toISOString(), ...a.map(mask));

// ---------- usage limits (protect a hosted key from being drained) ----------
const ipHits = new Map();
let day = new Date().toDateString(), dayCount = 0;
function limiter(req, res, next) {
  if (!KEY) return next();
  const today = new Date().toDateString();
  if (today !== day) { day = today; dayCount = 0; }
  if (dayCount >= DAILY_LIMIT) return res.status(429).json({ error: "Daily usage limit reached. Demo mode still works." });
  const now = Date.now(), ip = req.ip || "unknown";
  const hits = (ipHits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (hits.length >= PER_IP_LIMIT) return res.status(429).json({ error: "Too many requests. Please wait a few minutes." });
  hits.push(now); ipHits.set(ip, hits); dayCount++;
  next();
}

async function sarvam(pathname, init) {
  const res = await fetch(BASE + pathname, {
    ...init,
    headers: { "api-subscription-key": KEY, ...(init.headers || {}) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Sarvam ${pathname} ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

function needKey(res) {
  if (KEY) return false;
  res.status(503).json({ error: "Key not set: add SARVAM_API_KEY to enable live voice. Demo mode works without it." });
  return true;
}

app.get("/api/status", (_req, res) => {
  res.json({ live: Boolean(KEY), sttModel: STT_MODEL, ttsModel: TTS_MODEL });
});

// QR code (SVG) so a phone can join a call as the caller.
app.get("/api/qr", async (req, res) => {
  try {
    const svg = await QRCode.toString(String(req.query.text || "").slice(0, 500), { type: "svg", margin: 1, width: 220 });
    res.type("image/svg+xml").send(svg);
  } catch { res.status(400).end(); }
});

// Speech to text with automatic language detection (or a fixed language for the agent).
app.post("/api/stt", limiter, upload.single("audio"), async (req, res) => {
  if (needKey(res)) return;
  try {
    if (!req.file) return res.status(400).json({ error: "No audio" });
    const fd = new FormData();
    fd.append("file", new Blob([req.file.buffer], { type: "audio/wav" }), "speech.wav");
    fd.append("model", STT_MODEL);
    fd.append("mode", "transcribe");
    fd.append("language_code", req.body.language || "unknown");
    const out = await sarvam("/speech-to-text", { method: "POST", body: fd });
    log("stt", out.language_code, out.transcript);
    res.json({
      transcript: out.transcript || "",
      language_code: out.language_code || null,
      language_probability: out.language_probability ?? null,
    });
  } catch (e) {
    log("stt error", e.message);
    res.status(502).json({ error: "Speech recognition failed" });
  }
});

// Text translation. Numbers stay as 0-9 digits so they are never mistranslated.
app.post("/api/translate", limiter, async (req, res) => {
  if (needKey(res)) return;
  const { text, source, target } = req.body || {};
  if (!text || !target) return res.status(400).json({ error: "text and target required" });
  if (source === target) return res.json({ text });
  try {
    // sarvam-translate:v1 (formal) by default: Mayura's colloquial mode mixed in English words
    // and mistranslated everyday phrases in testing. Mayura is still used for auto-detect.
    const mayura = TRANSLATE_MODEL === "mayura:v1" ? MAYURA.has(target) && (source === "auto" || MAYURA.has(source)) : source === "auto";
    const body = {
      input: String(text).slice(0, mayura ? 1000 : 2000),
      source_language_code: source || "auto",
      target_language_code: target,
      model: mayura ? "mayura:v1" : "sarvam-translate:v1",
      numerals_format: "international",
    };
    if (mayura) body.mode = "formal";
    const out = await sarvam("/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    res.json({ text: out.translated_text || "" });
  } catch (e) {
    log("translate error", e.message);
    res.status(502).json({ error: "Translation failed" });
  }
});

// Text to speech (Bulbul). Returns base64 WAV.
app.post("/api/tts", limiter, async (req, res) => {
  if (needKey(res)) return;
  const { text, lang } = req.body || {};
  if (!text || !lang) return res.status(400).json({ error: "text and lang required" });
  try {
    const out = await sarvam("/text-to-speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: String(text).slice(0, 2400),
        language_code: lang,
        model: TTS_MODEL,
        speaker: TTS_SPEAKER,
        pace: 0.9,
        speech_sample_rate: 22050,
      }),
    });
    res.json({ audio: (out.audios || [])[0] || null });
  } catch (e) {
    log("tts error", e.message);
    res.status(502).json({ error: "Voice output failed" });
  }
});

// ---------- Complaint detail extraction ----------
const ISSUES = ["No water", "Leakage", "Dirty water", "Bill problem", "Other"];
const DEV_DIGITS = "०१२३४५६७८९";
const toAsciiDigits = (s) => String(s || "").replace(/[०-९]/g, (d) => String(DEV_DIGITS.indexOf(d)));
const HI_NUM = { "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "सात": 7 };

// Rules work on the English translation and on the original (Hindi patterns), so
// the keyless Hindi mode can still fill the form.
function ruleExtract(english, original) {
  const t = String(english || "");
  const o = toAsciiDigits(original);
  const both = `${t} ${o}`;
  const f = {};
  const phone = both.replace(/[\s-]/g, "").match(/(?:\+?91)?([6-9]\d{9})/);
  if (phone) f.phone = { value: phone[1], quote: phone[1], confident: true };
  const consumer = both.match(/\b([A-Z]{1,3}\d?[-\s]?\d{4,8})\b/);
  if (consumer) f.consumer = { value: consumer[1], quote: consumer[1], confident: false };
  const name = t.match(/my name is ([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/i) || o.match(/(?:मेरा|हमार|हमारा)\s+नाम\s+(?:है\s+)?([^\s।,.]+(?:\s(?!है|बा)[^\s।,.]+)?)/);
  if (name) f.name = { value: name[1], native: name[1], quote: name[0], confident: false };
  const area = t.match(/(?:I live (?:in|at)|I stay (?:in|at)|address is|we live in)\s+([^.]+)/i) ||
    o.match(/((?:[^\s।,.]+\s){0,4}[^\s।,.]+)\s+में\s+(?:रहता|रहती|रहते|रहिला|रहत)/);
  if (area) {
    const a = area[1].replace(/^(?:मैं|हम|हमलोग|मैंने)\s+/, "").trim();
    if (a) f.area = { value: a, native: a, quote: area[0], confident: false };
  }
  let issue = null;
  if (/leak|लीक|रिस/i.test(both)) issue = "Leakage";
  else if (/(no water|water (?:is not|isn't|not) (?:coming|come)|not (?:getting|receiving) water|पानी\s+नहीं|पानी\s+नही|पानी\s+ना)/i.test(both)) issue = "No water";
  else if (/(dirty|muddy|smell|contaminat|गंदा|गन्दा|बदबू|मटमैला)/i.test(both)) issue = "Dirty water";
  else if (/bill|बिल/i.test(both)) issue = "Bill problem";
  if (issue) f.issue = { value: issue, quote: "", confident: false };
  let since = t.match(/(\d+|one|two|three|four|five|six|seven)\s+(days|day|weeks|week)|since (?:this morning|yesterday|last week)/i);
  if (since) f.since = { value: since[0], quote: since[0], confident: false };
  else {
    const h = o.match(/(\d+|एक|दो|तीन|चार|पांच|पाँच|छह|सात)\s+दिन/);
    if (h) f.since = { value: `${HI_NUM[h[1]] || h[1]} days`, native: h[0], quote: h[0], confident: false };
    else if (/सुबह से/.test(o)) f.since = { value: "since this morning", native: "सुबह से", quote: "सुबह से", confident: false };
    else if (/कल से/.test(o)) f.since = { value: "since yesterday", native: "कल से", quote: "कल से", confident: false };
  }
  return f;
}

// Urgency: health risks and vulnerable callers go to the top of the queue.
function ruleUrgency(english, original) {
  const s = `${english || ""} ${original || ""}`.replace(/(एक|दो|तीन|चार|पांच|पाँच|छह|सात)(?=\s+दिन)/g, (w) => String(HI_NUM[w]));
  if (/(sewage|sewer|overflow|drain|manhole|गटर|सीवर|नाली|मैनहोल)/i.test(s)) return { level: "High", reason: "Sewage / drain overflow: health risk" };
  if (/(sick|ill|hospital|vomit|diarr|contaminat|बीमार|अस्पताल|उल्टी|दस्त)/i.test(s)) return { level: "High", reason: "Possible health risk from water" };
  if (/(elderly|old (?:man|woman|parents?)|bedridden|baby|infant|pregnant|बुजुर्ग|बूढ़|बच्चा|गर्भवती)/i.test(s)) return { level: "High", reason: "Vulnerable person affected" };
  const days = s.match(/(\d+)\s*(?:days|day|दिन)/i);
  if (days && Number(days[1]) >= 3 && /(water|पानी|ପାଣି)/i.test(s)) return { level: "High", reason: `No water for ${days[1]}+ days` };
  if (/(three|four|five) days/i.test(s) && /water/i.test(s)) return { level: "High", reason: "No water for 3+ days" };
  return null;
}

app.post("/api/extract", limiter, async (req, res) => {
  const { original = "", english = "", language = "" } = req.body || {};
  const rules = ruleExtract(english, original);
  const urgency = ruleUrgency(english, original);
  if (!KEY) return res.json({ fields: rules, urgency, unclear: false, source: "rules" });
  try {
    const sys =
      "You extract water-helpline complaint details from ONE caller utterance. " +
      "Return ONLY JSON: {\"unclear\": boolean, \"urgency\": null | {\"level\": \"High\", \"reason\": string}, \"fields\": {<field>: {\"value\": string, \"native\": string, \"quote\": string, \"confident\": boolean}}}. " +
      "Fields allowed: name, phone, consumer, area, issue, since. Include a field only if the caller actually said it. " +
      "value: English/Latin script (transliterate names and places, never translate them). native: the same value in the caller's own script. " +
      "quote: the exact words from the original utterance. phone: 10 digits only. issue must be one of: " + ISSUES.join(", ") + ". " +
      "urgency High only for health risks (sewage overflow, contaminated water, illness), vulnerable people (elderly, infants, pregnant) or no water for 3+ days; otherwise null. " +
      "Set unclear=true ONLY if the words themselves are garbled, cut off or meaningless. A clear sentence that is off-topic, a greeting or a question (e.g. 'Hello, can you hear me?') is NOT unclear: return unclear=false with no fields. " +
      "Set confident=false if you are guessing. Never invent numbers.";
    const user = `Caller language: ${language}\nOriginal: ${original}\nEnglish translation: ${english}`;
    const out = await sarvam("/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: LLM_MODEL,
        messages: [{ role: "system", content: sys }, { role: "user", content: user }],
        response_format: { type: "json_object" },
        reasoning_effort: "low",
        temperature: 0.1,
        max_tokens: 1500,
      }),
    });
    const content = out.choices?.[0]?.message?.content || "{}";
    const parsed = JSON.parse(content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1));
    // The model sometimes returns a bare string or an empty object for a field:
    // normalise each one and fall back to the rule-based value.
    const fields = { ...rules };
    const llmFields = parsed.fields && typeof parsed.fields === "object" && !Array.isArray(parsed.fields) ? parsed.fields : {};
    for (const [k, raw] of Object.entries(llmFields)) {
      if (!["name", "phone", "consumer", "area", "issue", "since"].includes(k)) continue;
      const obj = typeof raw === "string" ? { value: raw } : raw && typeof raw === "object" ? raw : null;
      const value = obj && String(obj.value ?? "").trim();
      if (!value) continue;
      fields[k] = { value, native: obj.native ? String(obj.native) : null, quote: obj.quote ? String(obj.quote) : "", confident: obj.confident !== false };
    }
    if (fields.issue && !ISSUES.includes(fields.issue.value)) fields.issue.value = "Other";
    // Never accept a number the caller did not actually say.
    const said = toAsciiDigits(`${original} ${english}`).replace(/[^0-9A-Za-z]/g, "").toUpperCase();
    for (const k of ["phone", "consumer"]) {
      const v = fields[k] && String(fields[k].value || "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
      const digits = (v || "").replace(/\D/g, "");
      const shapeOk = k === "phone" ? digits.length === 10 : digits.length >= 4;
      if (fields[k] && (!shapeOk || !said.includes(v.slice(-6)))) delete fields[k];
    }
    if (fields.phone) {
      const d = String(fields.phone.value).replace(/\D/g, "").slice(-10);
      if (d.length === 10) fields.phone.value = d;
      else delete fields.phone;
    }
    const u = parsed.urgency && parsed.urgency.level === "High" ? parsed.urgency : urgency;
    res.json({ fields, urgency: u, unclear: Boolean(parsed.unclear), source: "llm" });
  } catch (e) {
    log("extract error", e.message);
    res.json({ fields: rules, urgency, unclear: false, source: "rules" });
  }
});

// ---------- anonymous call metrics for the impact dashboard ----------
let calls = [];
try { calls = JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); } catch { calls = []; }
function persist() {
  fs.mkdir(path.dirname(DATA_FILE), { recursive: true }, () => fs.writeFile(DATA_FILE, JSON.stringify(calls.slice(-5000)), () => {}));
}
const num = (v, max = 1e6) => Math.max(0, Math.min(max, Number(v) || 0));
const str = (v) => String(v || "").slice(0, 40);

app.post("/api/calls", (req, res) => {
  const b = req.body || {};
  calls.push({
    at: Date.now(), mode: str(b.mode), callerLang: str(b.callerLang), dialect: str(b.dialect), agentLang: str(b.agentLang),
    remote: Boolean(b.remote), durationSec: num(b.durationSec, 7200), turns: num(b.turns, 500), failures: num(b.failures, 500),
    recovered: num(b.recovered, 500), translationFailures: num(b.translationFailures, 500), registered: Boolean(b.registered),
    firstTimeConfirm: Boolean(b.firstTimeConfirm), urgent: Boolean(b.urgent),
  });
  persist();
  res.json({ ok: true });
});

app.get("/api/stats", (_req, res) => {
  const n = calls.length;
  const reg = calls.filter((c) => c.registered);
  const avg = (arr, k) => (arr.length ? arr.reduce((s, c) => s + c[k], 0) / arr.length : 0);
  const langs = {};
  for (const c of calls) { const k = c.dialect ? `${c.dialect} (via Hindi)` : c.callerLang || "Unknown"; langs[k] = (langs[k] || 0) + 1; }
  const failures = calls.reduce((s, c) => s + c.failures, 0);
  const recovered = calls.reduce((s, c) => s + c.recovered, 0);
  res.json({
    calls: n,
    registered: reg.length,
    registeredPct: n ? Math.round((reg.length / n) * 100) : 0,
    avgDurationSec: Math.round(avg(calls, "durationSec")),
    avgDurationRegisteredSec: Math.round(avg(reg, "durationSec")),
    firstTimeConfirmPct: reg.length ? Math.round((reg.filter((c) => c.firstTimeConfirm).length / reg.length) * 100) : 0,
    failures, recovered,
    recoveredPct: failures ? Math.round((recovered / failures) * 100) : 0,
    translationFailures: calls.reduce((s, c) => s + c.translationFailures, 0),
    urgent: calls.filter((c) => c.urgent).length,
    remoteCalls: calls.filter((c) => c.remote).length,
    languages: langs,
    recent: calls.slice(-8).reverse(),
  });
});

// ---------- phone <-> agent relay ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 8 * 1024 * 1024 });
const rooms = new Map(); // code -> { agent, caller }
const send = (ws, msg) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };

wss.on("connection", (ws) => {
  ws.isAlive = true;
  ws.on("pong", () => (ws.isAlive = true));
  ws.on("message", (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === "host") {
      let code;
      do { code = String(crypto.randomInt(100000, 999999)); } while (rooms.has(code));
      rooms.set(code, { agent: ws, caller: null });
      ws.room = code; ws.role = "agent";
      return send(ws, { type: "room", code });
    }
    if (msg.type === "join") {
      const room = rooms.get(String(msg.code || ""));
      if (!room) return send(ws, { type: "error", error: "Call not found. Ask the agent for a new QR code." });
      if (room.caller && room.caller !== ws) send(room.caller, { type: "ended", reason: "Joined from another device." });
      room.caller = ws; ws.room = msg.code; ws.role = "caller";
      send(ws, { type: "joined" });
      return send(room.agent, { type: "caller-joined" });
    }
    const room = rooms.get(ws.room);
    if (!room) return;
    send(ws.role === "agent" ? room.caller : room.agent, msg);
  });
  ws.on("close", () => {
    const room = rooms.get(ws.room);
    if (!room) return;
    if (ws.role === "agent") { send(room.caller, { type: "ended", reason: "The helpline ended the call." }); rooms.delete(ws.room); }
    else if (room.caller === ws) { room.caller = null; send(room.agent, { type: "caller-left" }); }
  });
});
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); }
}, 30000);

server.listen(PORT, () => {
  console.log(`Bhasha Setu running on http://localhost:${PORT} (${KEY ? "LIVE mode with Sarvam AI" : "DEMO mode - key not set"})`);
});
