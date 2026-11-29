// Bhasha Setu - live voice translator for Indian helpline calls.
// Small Express server: serves the web app and proxies Sarvam AI so the API key
// never reaches the browser. Without SARVAM_API_KEY the app runs in Demo mode.

const express = require("express");
const multer = require("multer");
const path = require("path");

const PORT = process.env.PORT || 3000;
const KEY = (process.env.SARVAM_API_KEY || "").trim();
const BASE = "https://api.sarvam.ai";
const STT_MODEL = process.env.STT_MODEL || "saaras:v3";
const TTS_MODEL = process.env.TTS_MODEL || "bulbul:v3";
const TTS_SPEAKER = process.env.TTS_SPEAKER || "shubh";
const LLM_MODEL = process.env.LLM_MODEL || "sarvam-105b";
const TIMEOUT_MS = 20000;

// Languages Mayura (translate) supports; others go to sarvam-translate:v1.
const MAYURA = new Set(["bn-IN", "en-IN", "gu-IN", "hi-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN"]);

const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// Never write phone numbers or other long digit runs to logs.
const mask = (s) => String(s || "").replace(/\d[\d\s-]{4,}\d/g, "****");
const log = (...a) => console.log(new Date().toISOString(), ...a.map(mask));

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
  res.status(503).json({ error: "Demo mode: set SARVAM_API_KEY to enable live voice." });
  return true;
}

app.get("/api/status", (_req, res) => {
  res.json({ live: Boolean(KEY), sttModel: STT_MODEL, ttsModel: TTS_MODEL });
});

// Speech to text with automatic language detection (or a fixed language for the agent).
app.post("/api/stt", upload.single("audio"), async (req, res) => {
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
app.post("/api/translate", async (req, res) => {
  if (needKey(res)) return;
  const { text, source, target } = req.body || {};
  if (!text || !target) return res.status(400).json({ error: "text and target required" });
  if (source === target) return res.json({ text });
  try {
    const mayura = MAYURA.has(target) && (source === "auto" || MAYURA.has(source));
    const body = {
      input: String(text).slice(0, mayura ? 1000 : 2000),
      source_language_code: source || "auto",
      target_language_code: target,
      model: mayura ? "mayura:v1" : "sarvam-translate:v1",
      numerals_format: "international",
    };
    if (mayura) body.mode = "modern-colloquial";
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
app.post("/api/tts", async (req, res) => {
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

function ruleExtract(english) {
  const t = String(english || "");
  const f = {};
  const phone = t.replace(/[\s-]/g, "").match(/(?:\+?91)?([6-9]\d{9})/);
  if (phone) f.phone = { value: phone[1], quote: phone[0], confident: true };
  const consumer = t.match(/\b([A-Z]{1,3}\d?[-\s]?\d{4,8})\b/);
  if (consumer) f.consumer = { value: consumer[1], quote: consumer[0], confident: false };
  const name = t.match(/my name is ([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/i);
  if (name) f.name = { value: name[1], quote: name[0], confident: false };
  const area = t.match(/(?:I live (?:in|at)|I stay (?:in|at)|address is|we live in)\s+([^.]+)/i);
  if (area) f.area = { value: area[1].trim(), quote: area[0], confident: false };
  let issue = null;
  if (/leak/i.test(t)) issue = "Leakage";
  else if (/(no water|water (?:is not|isn't|not) (?:coming|come)|not (?:getting|receiving) water|water supply)/i.test(t)) issue = "No water";
  else if (/(dirty|muddy|smell|contaminat)/i.test(t)) issue = "Dirty water";
  else if (/bill/i.test(t)) issue = "Bill problem";
  if (issue) f.issue = { value: issue, quote: "", confident: false };
  const since = t.match(/(\d+|one|two|three|four|five|six|seven)\s+(days|day|weeks|week)|since (?:this morning|yesterday|last week)/i);
  if (since) f.since = { value: since[0], quote: since[0], confident: false };
  return f;
}

app.post("/api/extract", async (req, res) => {
  const { original = "", english = "", language = "" } = req.body || {};
  const rules = ruleExtract(english);
  if (!KEY) return res.json({ fields: rules, unclear: false, source: "rules" });
  try {
    const sys =
      "You extract water-helpline complaint details from ONE caller utterance. " +
      "Return ONLY JSON: {\"unclear\": boolean, \"fields\": {<field>: {\"value\": string, \"native\": string, \"quote\": string, \"confident\": boolean}}}. " +
      "Fields allowed: name, phone, consumer, area, issue, since. Include a field only if the caller actually said it. " +
      "value: English/Latin script (transliterate names and places, never translate them). native: the same value in the caller's own script. " +
      "quote: the exact words from the original utterance. phone: 10 digits only. issue must be one of: " + ISSUES.join(", ") + ". " +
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
    const fields = { ...rules, ...(parsed.fields || {}) };
    if (fields.issue && !ISSUES.includes(fields.issue.value)) fields.issue.value = "Other";
    if (fields.phone) {
      const d = String(fields.phone.value).replace(/\D/g, "").slice(-10);
      if (d.length === 10) fields.phone.value = d;
      else delete fields.phone;
    }
    res.json({ fields, unclear: Boolean(parsed.unclear), source: "llm" });
  } catch (e) {
    log("extract error", e.message);
    res.json({ fields: rules, unclear: false, source: "rules" });
  }
});

app.listen(PORT, () => {
  console.log(`Bhasha Setu running on http://localhost:${PORT} (${KEY ? "LIVE mode with Sarvam AI" : "DEMO mode - no API key"})`);
});
