// Bhasha Setu - front end. One screen: caller's phone (left) and agent console (right).
// LIVE mode uses Sarvam AI through the server. DEMO mode (no API key) plays scripted calls.

const $ = (id) => document.getElementById(id);
const NATIVE = {
  "bn-IN": "বাংলা", "en-IN": "English", "gu-IN": "ગુજરાતી", "hi-IN": "हिंदी", "kn-IN": "ಕನ್ನಡ", "ml-IN": "മലയാളം",
  "mr-IN": "मराठी", "od-IN": "ଓଡ଼ିଆ", "pa-IN": "ਪੰਜਾਬੀ", "ta-IN": "தமிழ்", "te-IN": "తెలుగు",
};
const FIELD_DEFS = [
  ["name", "Name"], ["phone", "Phone"], ["consumer", "Consumer number"],
  ["area", "Area and landmark"], ["issue", "Issue type"], ["since", "Since when"],
];
const SILENCE_FIRST_MS = 8000;
const SILENCE_END_MS = 20000;

const state = {
  live: false,
  scenario: SCENARIOS[0],
  callActive: false,
  phase: "idle", // idle | talking | confirming | saved | ended
  callerLang: null,
  dialect: null,
  langLocked: false,
  pending: { code: null, count: 0 },
  agentLang: "kn-IN",
  fields: {},
  confirmed: false,
  failures: 0,
  yesNo: false,
  turnIdx: 0,
  noisyShown: false,
  sim: { noise: false, unclear: false, apiFail: false },
  complaintId: null,
  timers: { call: null, silence1: null, silence2: null },
  startedAt: 0,
  busy: false,
};
const trCache = new Map();

// ---------- small helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fill = (tpl, vars) => tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
const langName = (code) => LANGS[code] || code || "Unknown";
const spaced = (s) => String(s).replace(/[^0-9A-Za-z]/g, "").split("").join(" ");
const wordCount = (s) => String(s || "").trim().split(/\s+/).filter((w) => w.replace(/[.,।!?…()]/g, "").length > 0).length;

function toast(msg) {
  const t = $("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2600);
}
function setStatus(text, kind = "") {
  const s = $("agentStatus");
  s.className = "status " + kind;
  s.innerHTML = kind === "busy" ? `<span class="spinner"></span>${text}` : text;
}
function scrollEnd(el) { el.scrollTop = el.scrollHeight; }

// API call through our server. "API failure" simulation makes the next call fail.
async function api(path, body, isForm = false) {
  if (state.sim.apiFail) { state.sim.apiFail = false; await sleep(400); throw new Error("Simulated API failure"); }
  const res = await fetch(path, isForm ? { method: "POST", body } : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// In demo mode, a simulated failure still has to be "consumed" by a step.
function demoMaybeFail() {
  if (state.sim.apiFail) { state.sim.apiFail = false; return true; }
  return false;
}

async function translate(text, source, target) {
  if (!text || source === target) return text;
  const key = `${source}|${target}|${text}`;
  if (trCache.has(key)) return trCache.get(key);
  const { text: out } = await api("/api/translate", { text, source, target });
  trCache.set(key, out);
  return out;
}

// Fixed phrase in a language: written phrasebook first, else translate the English line.
async function phrase(key, lang, vars = {}) {
  const book = PHRASES[key];
  if (book[lang]) return fill(book[lang], vars);
  if (!state.live) return fill(book["en-IN"], vars);
  try { return await translate(fill(book["en-IN"], vars), "en-IN", lang); }
  catch { return fill(book["hi-IN"], vars); }
}

// ---------- audio ----------
const audioQueue = [];
let playing = false;
async function speak(text, lang, side, bubbleEl) {
  if (side === "agent" && !$("headset").checked) return;
  if (!state.live) {
    // Demo: no voice without an API key. Show a short "speaking" indicator instead.
    if (bubbleEl) { bubbleEl.classList.add("speaking"); setTimeout(() => bubbleEl.classList.remove("speaking"), 1400); }
    return;
  }
  try {
    const { audio } = await api("/api/tts", { text, lang });
    if (!audio) return;
    audioQueue.push({ src: "data:audio/wav;base64," + audio, el: bubbleEl });
    if (!playing) playNext();
  } catch (e) {
    if (!state.ttsWarned) { state.ttsWarned = true; addSystem("Voice output failed. Text captions are shown instead.", "warn"); }
  }
}
function playNext() {
  const item = audioQueue.shift();
  if (!item) { playing = false; return; }
  playing = true;
  const a = new Audio(item.src);
  item.el?.classList.add("speaking");
  a.onended = a.onerror = () => { item.el?.classList.remove("speaking"); playNext(); };
  a.play().catch(() => { item.el?.classList.remove("speaking"); playNext(); });
}
function stopAudio() { audioQueue.length = 0; playing = false; }

// ---------- caller phone UI ----------
function callerBubble(kind, text, tag) {
  const feed = $("callerFeed");
  feed.querySelector(".empty")?.remove();
  const b = document.createElement("div");
  b.className = "bubble " + kind;
  b.innerHTML = (tag ? `<span class="tag">${tag}</span>` : "") + escapeHtml(text);
  feed.appendChild(b);
  scrollEnd(feed);
  return b;
}
// Something the helpline says to the caller: show in caller's script and speak it.
async function sayToCaller(text, lang) {
  const b = callerBubble("line", text, "Helpline");
  await speak(text, lang, "caller", b);
  armSilence();
  return b;
}

function renderLangChips() {
  const wrap = $("callerLangChips");
  wrap.innerHTML = "";
  const auto = document.createElement("button");
  auto.textContent = "Auto";
  auto.className = state.langLocked ? "" : "on";
  auto.onclick = () => { state.langLocked = false; renderLangChips(); toast("Language: auto-detect"); };
  wrap.appendChild(auto);
  for (const code of Object.keys(NATIVE)) {
    const b = document.createElement("button");
    b.textContent = NATIVE[code];
    b.className = state.langLocked && state.callerLang === code ? "on" : "";
    b.onclick = () => setCallerLang(code, null, true, "Caller chose");
    wrap.appendChild(b);
  }
}
function updateLangBadge() {
  const badge = $("callerLangBadge");
  if (!state.callerLang) { badge.textContent = "Auto-detect"; return; }
  badge.textContent = state.dialect ? `${langName(state.callerLang)} (dialect: ${state.dialect})` : `${langName(state.callerLang)} · ${NATIVE[state.callerLang] || ""}`;
  $("callerLangOverride").value = state.dialect ? "hi-IN|dialect" : state.callerLang;
}
function setCallerLang(code, dialect, locked, why) {
  const changed = code !== state.callerLang || dialect !== state.dialect;
  state.callerLang = code; state.dialect = dialect;
  if (locked !== undefined) state.langLocked = locked;
  state.pending = { code: null, count: 0 };
  updateLangBadge(); renderLangChips();
  if (changed && why && state.callActive) addSystem(`${why}: replies now in ${langName(code)}${dialect ? ` (simple sentences for ${dialect} speakers)` : ""}.`);
}

// Language rule: first clear turn sets it; switch only after 2 turns in a new language.
function resolveLanguage(detected) {
  if (!detected || state.langLocked) return;
  let code = detected, dialect = null;
  if (!TTS_LANGS.has(detected)) { code = "hi-IN"; dialect = langName(detected); }
  if (!state.callerLang) { setCallerLang(code, dialect, false); return; }
  if (code === state.callerLang) { state.pending = { code: null, count: 0 }; return; }
  if (state.pending.code === code) state.pending.count++;
  else state.pending = { code, count: 1 };
  if (state.pending.count >= 2) setCallerLang(code, dialect, false, "Caller switched language");
  else addSystem(`Heard ${langName(code)} once. Keeping ${langName(state.callerLang)} until the caller uses it again.`);
}

// ---------- agent console UI ----------
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
function addEntry(cls, html) {
  const t = $("transcript");
  t.querySelector(".empty")?.remove();
  const e = document.createElement("div");
  e.className = "entry " + cls;
  e.innerHTML = html;
  t.appendChild(e);
  scrollEnd(t);
  return e;
}
function addSystem(text, extra = "") {
  return addEntry("system " + extra, `<div class="who">System</div><div class="note">${escapeHtml(text)}</div>`);
}
function callerEntry(orig, langLabel) {
  const e = addEntry("caller", `
    <div class="who"><span>Caller · ${escapeHtml(langLabel)}</span><span class="askagain">Tap to ask again</span></div>
    <div class="orig">${escapeHtml(orig)}</div>
    <div class="tr"><span class="spinner"></span><span class="muted">Translating…</span></div>`);
  e.onclick = () => askAgain();
  // After 5 s still translating: say so clearly.
  e._slow = setTimeout(() => { const tr = e.querySelector(".tr .muted"); if (tr) tr.textContent = "Translating… (slow network)"; }, 5000);
  return e;
}
function finishCallerEntry(e, translated, note) {
  clearTimeout(e._slow);
  e.querySelector(".tr").innerHTML = escapeHtml(translated);
  if (note) e.insertAdjacentHTML("beforeend", `<div class="note">${escapeHtml(note)}</div>`);
  scrollEnd($("transcript"));
}
function failCallerEntry(e) {
  clearTimeout(e._slow);
  e.classList.add("fail");
  e.querySelector(".tr").textContent = "Translation failed, ask again";
}
function markUnclear(e) {
  clearTimeout(e._slow);
  e.classList.add("warn");
  e.querySelector(".tr").innerHTML = `<span class="muted">Unclear, asking again</span>`;
}

function renderFields() {
  const wrap = $("fields");
  wrap.innerHTML = "";
  for (const [key, label] of FIELD_DEFS) {
    const f = state.fields[key] || {};
    const cls = state.confirmed && f.value ? "confirmed" : f.value && !f.confident ? "unsure" : "";
    const flag = state.confirmed && f.value ? "✓ confirmed" : f.value && !f.confident ? "check this" : "";
    const div = document.createElement("div");
    div.className = "field " + cls;
    const input = key === "issue"
      ? `<select data-k="issue"><option value="">-</option>${ISSUE_TYPES.map((t) => `<option ${f.value === t ? "selected" : ""}>${t}</option>`).join("")}</select>`
      : `<input data-k="${key}" value="${escapeHtml(f.value || "")}" placeholder="${key === "phone" ? "10 digits" : ""}" />`;
    div.innerHTML = `<label>${label}<span class="flag">${flag}</span></label>${input}
      <div class="quote">${f.quote ? "“" + escapeHtml(f.quote) + "”" : ""}</div>`;
    wrap.appendChild(div);
  }
  wrap.querySelectorAll("[data-k]").forEach((el) => {
    el.onchange = () => {
      const k = el.dataset.k;
      state.fields[k] = { ...(state.fields[k] || {}), value: el.value, native: null, confident: true, quote: state.fields[k]?.quote || "edited by agent" };
      if (state.confirmed) { state.confirmed = false; addSystem("Details changed after confirmation. Please read back again."); }
      renderFields(); updateButtons();
    };
  });
}
function mergeFields(found) {
  let changed = false;
  for (const [k, v] of Object.entries(found || {})) {
    if (!v || !v.value) continue;
    if (k === "phone") { const d = String(v.value).replace(/\D/g, ""); if (d.length !== 10) continue; v.value = d; }
    state.fields[k] = { value: v.value, native: v.native || null, quote: v.quote || "", confident: v.confident !== false };
    changed = true;
  }
  if (changed) { if (state.confirmed) state.confirmed = false; renderFields(); updateButtons(); }
}

function updateButtons() {
  const active = state.callActive && (state.phase === "talking" || state.phase === "confirming");
  $("callerSpeak").disabled = !active;
  $("agentSpeak").disabled = !active || !state.live;
  $("agentSpeak").title = state.live ? "Hold and speak in your language" : "Voice reply needs SARVAM_API_KEY. Use quick replies in Demo mode.";
  const f = state.fields;
  $("readBackBtn").disabled = !active || !(f.phone?.value && f.area?.value);
  $("markConfirmedBtn").disabled = !(active && state.phase === "confirming");
  $("saveBtn").disabled = !(active && state.confirmed);
  $("endBtn").disabled = !state.callActive;
  $("startBtn").disabled = state.callActive;
  $("scenario").disabled = state.callActive;
  $("agentLang").disabled = state.callActive || !state.live;
  $("formState").textContent = state.phase === "saved" ? "Saved" : state.confirmed ? "Confirmed" : "Draft";
  $("formState").className = "pill " + (state.phase === "saved" || state.confirmed ? "ok" : "");
  document.querySelectorAll("#chips .chip").forEach((c) => (c.disabled = !active));
}

function renderChips() {
  const wrap = $("chips");
  wrap.innerHTML = "";
  const list = state.yesNo ? YESNO_CHIPS : CHIPS;
  for (const chip of list) {
    const b = document.createElement("button");
    b.className = "chip" + (state.yesNo ? " yn" : "");
    b.textContent = chip.label;
    b.onclick = () => agentSays(chip.text[state.agentLang] || chip.text["en-IN"], chip);
    wrap.appendChild(b);
  }
  $("yesNoBtn").textContent = state.yesNo ? "Back to normal replies" : "Switch to Yes/No mode";
  updateButtons();
}

// ---------- silence handling ----------
function clearSilence() { clearTimeout(state.timers.silence1); clearTimeout(state.timers.silence2); }
function armSilence(fast = false) {
  clearSilence();
  if (!state.callActive || !["talking", "confirming"].includes(state.phase)) return;
  if (!state.live && !fast) return; // demo: only when simulated, so clicking through is never interrupted
  const first = fast ? 1500 : SILENCE_FIRST_MS, end = fast ? 4000 : SILENCE_END_MS;
  state.timers.silence1 = setTimeout(async () => {
    const lang = state.callerLang || "hi-IN";
    const text = await phrase("areYouThere", lang);
    const b = callerBubble("line", text, "Helpline");
    speak(text, lang, "caller", b);
    addSystem(`No speech for ${first / 1000}s. Asked "Are you there?"`, "warn");
    state.timers.silence2 = setTimeout(endForSilence, end);
  }, first);
}
async function endForSilence() {
  const lang = state.callerLang || "hi-IN";
  const text = await phrase("silenceEnd", lang);
  const b = callerBubble("line", text, "Helpline");
  speak(text, lang, "caller", b);
  addSystem("Caller silent. Call ended politely; complaint saved as a draft.", "warn");
  showSummary(true);
  endCall(true);
}

// ---------- failures: noise and unclear speech ----------
async function failure(kind, entry) {
  state.failures++;
  const lang = state.callerLang || "hi-IN";
  if (kind === "noise") {
    $("noiseMeter").classList.add("noisy"); $("noiseMeter").style.width = "85%";
    addSystem("Too noisy or nothing heard. Asked the caller to move somewhere quieter.", "warn");
  } else if (entry) markUnclear(entry);
  else addSystem("Unclear speech. Asking the caller to repeat. Nothing was added to the form.", "warn");
  await sayToCaller(await phrase(kind === "noise" ? "noise" : "unclear", lang), lang);
  if (state.failures >= 2 && !state.yesNo) {
    $("yesNoBtn").hidden = false;
    addSystem("2 failed attempts. Yes/No mode is available for simple questions.", "warn");
  }
  setStatus("Waiting for caller");
}
async function askAgain() {
  if (!state.callActive) return;
  const lang = state.callerLang || "hi-IN";
  addSystem("Agent asked the caller to repeat.");
  await sayToCaller(await phrase("unclear", lang), lang);
}

// ---------- caller speaks ----------
async function onCallerTurn(t) {
  // t: { orig, lang, prob, agentText?, en?, fields?, demo? }
  clearSilence();
  if (state.phase === "confirming") return handleConfirmReply(t);

  resolveLanguage(t.lang);
  const label = state.dialect ? `${langName(state.callerLang)} (dialect: ${state.dialect})` : `${langName(t.lang || state.callerLang)}${t.prob ? ` · ${Math.round(t.prob * 100)}%` : ""}`;
  callerBubble("me", t.orig, "You");
  const entry = callerEntry(t.orig, label);

  // Unclear check: very short, low-confidence or simulated.
  const lowConf = t.prob != null && t.prob < 0.5;
  if (state.sim.unclear || wordCount(t.orig) < 3 || lowConf) {
    state.sim.unclear = false;
    return failure("unclear", entry);
  }

  setStatus("Translating…", "busy");
  let translated, english = t.en;
  try {
    if (t.demo) {
      await sleep(700);
      if (demoMaybeFail()) throw new Error("Simulated API failure");
      translated = t.agentText;
    } else {
      const src = t.lang || state.callerLang || "auto";
      const [a, b] = await Promise.all([
        translate(t.orig, src, state.agentLang),
        state.agentLang === "en-IN" ? Promise.resolve(null) : translate(t.orig, src, "en-IN").catch(() => null),
      ]);
      translated = a; english = state.agentLang === "en-IN" ? a : b;
    }
  } catch (e) {
    failCallerEntry(entry);
    setStatus("Translation failed. Ask the caller again.", "err");
    return;
  }
  state.failures = 0;
  finishCallerEntry(entry, translated);
  speak(translated, state.agentLang, "agent");

  // Fill the complaint form from what was said.
  if (t.demo) {
    mergeFields(t.fields);
  } else {
    setStatus("Reading details…", "busy");
    try {
      const ex = await api("/api/extract", { original: t.orig, english: english || "", language: state.callerLang });
      if (ex.unclear) { entry.classList.add("warn"); entry.insertAdjacentHTML("beforeend", `<div class="note">Marked unclear: nothing added to the form.</div>`); return failure("unclear"); }
      mergeFields(ex.fields);
    } catch { addSystem("Could not read details automatically. Please type them in the form.", "warn"); }
  }
  setStatus("Ready. Reply with a quick reply or hold to speak.");
  updateButtons();
}

async function handleConfirmReply(t) {
  callerBubble("me", t.orig, "You");
  const e = callerEntry(t.orig, "confirming details");
  let english = t.en;
  if (!t.demo && !state.sim.unclear) {
    try { english = await translate(t.orig, t.lang || state.callerLang || "auto", "en-IN"); } catch { english = ""; }
  }
  if (t.demo) { await sleep(500); if (demoMaybeFail()) { failCallerEntry(e); setStatus("Translation failed. Ask again.", "err"); return; } }
  const text = `${t.orig} ${english || ""}`;
  const isNo = NO_WORDS.test(text), isYes = YES_WORDS.test(text);
  if (state.sim.unclear || (!isYes && !isNo)) {
    state.sim.unclear = false;
    markUnclear(e);
    const lang = state.callerLang;
    await sayToCaller(await phrase("unclear", lang), lang);
    return;
  }
  finishCallerEntry(e, t.demo ? t.agentText : await translate(t.orig, t.lang || state.callerLang, state.agentLang).catch(() => english), isNo ? "Caller said NO" : "Caller said YES");
  if (isNo) {
    state.phase = "talking";
    await sayToCaller(await phrase("whichWrong", state.callerLang), state.callerLang);
    updateButtons();
    return;
  }
  state.confirmed = true;
  renderFields(); updateButtons();
  await saveComplaint();
}

// Live recording for the caller.
async function liveCallerPress() {
  if (state.busy) return;
  state.busy = true;
  clearSilence();
  $("callerSpeak").classList.add("rec"); $("callerSpeakLabel").textContent = "Listening… release to send";
  setStatus("Caller speaking…", "busy");
  let rec;
  try {
    rec = await Recorder.start((lvl) => {
      const w = Math.min(100, lvl * 900);
      $("callerMeter").style.width = w + "%";
      $("noiseMeter").style.width = w + "%";
    });
  } catch (e) {
    toast("Microphone blocked. Allow mic access and try again.");
    state.busy = false; resetCallerButton(); return;
  } finally { resetCallerButton(); }
  $("noiseMeter").classList.toggle("noisy", rec.noisy);
  try {
    if (state.sim.noise || !rec.hadSpeech) { state.sim.noise = false; await failure("noise"); return; }
    setStatus("Recognising speech…", "busy");
    const fd = new FormData();
    fd.append("audio", rec.wav, "speech.wav");
    if (state.langLocked && state.callerLang) fd.append("language", state.callerLang);
    let stt;
    try { stt = await api("/api/stt", fd, true); }
    catch (e) { addSystem("Speech recognition failed. Asking the caller to repeat.", "warn"); await failure("unclear"); return; }
    if (!stt.transcript.trim()) { await failure(rec.noisy ? "noise" : "unclear"); return; }
    await onCallerTurn({ orig: stt.transcript, lang: stt.language_code, prob: stt.language_probability });
  } finally { state.busy = false; }
}
function resetCallerButton() { $("callerSpeak").classList.remove("rec"); $("callerSpeakLabel").textContent = "Hold to speak"; }

// Demo: each press plays the next scripted caller line.
async function demoCallerPress() {
  if (state.busy) return;
  state.busy = true;
  clearSilence();
  const sc = state.scenario;
  $("callerSpeak").classList.add("rec"); $("callerSpeakLabel").textContent = "Listening…";
  setStatus("Caller speaking…", "busy");
  const noisy = state.sim.noise || (sc.noisyFirstTurn && !state.noisyShown);
  for (let i = 0; i < 8; i++) { const w = (noisy ? 55 : 15) + Math.random() * 40; $("callerMeter").style.width = w + "%"; $("noiseMeter").style.width = (noisy ? 75 + Math.random() * 20 : w / 2) + "%"; await sleep(90); }
  $("callerMeter").style.width = "0"; resetCallerButton();
  $("noiseMeter").classList.toggle("noisy", noisy);
  try {
    if (noisy) { state.sim.noise = false; state.noisyShown = true; await failure("noise"); return; }
    $("noiseMeter").style.width = "10%";
    setStatus("Recognising speech…", "busy");
    await sleep(500);
    if (state.phase === "confirming") {
      const y = sc.confirmYes;
      await onCallerTurn({ orig: y.orig, en: y.en, agentText: y.agent, lang: sc.callerLang, demo: true });
      return;
    }
    if (state.sim.unclear) {
      await onCallerTurn({ orig: sc.unclear.orig, lang: sc.callerLang, prob: 0.4, demo: true });
      return;
    }
    const turn = sc.turns[state.turnIdx];
    if (!turn) { toast("Script finished. Click “Read back & confirm”."); setStatus("All details collected. Read back to confirm."); return; }
    const before = $("transcript").querySelectorAll(".entry.fail").length;
    await onCallerTurn({ orig: turn.orig, en: turn.en, agentText: turn.agent, fields: turn.fields, lang: sc.callerLang, prob: 0.93 + Math.random() * 0.05, demo: true });
    const failed = $("transcript").querySelectorAll(".entry.fail").length > before;
    if (!failed) state.turnIdx++; // on failure the same line is repeated next press
  } finally { state.busy = false; }
}

// ---------- agent replies ----------
async function agentSays(textInAgentLang, chip) {
  if (!state.callActive) return;
  clearSilence();
  const lang = state.callerLang || "hi-IN";
  const e = addEntry("agent", `<div class="who">Agent · ${langName(state.agentLang)}</div><div class="tr">${escapeHtml(textInAgentLang)}</div><div class="note"><span class="spinner"></span>Sending to caller…</div>`);
  let out;
  try {
    if (chip && chip.text[lang]) {
      if (!state.live) { await sleep(300); if (demoMaybeFail()) throw new Error("fail"); }
      out = chip.text[lang];
    } else if (state.live) {
      out = await translate(textInAgentLang, state.agentLang, lang);
    } else {
      out = textInAgentLang;
    }
  } catch {
    e.classList.add("fail");
    e.querySelector(".note").textContent = "Translation failed. Try again.";
    return;
  }
  e.querySelector(".note").textContent = `Caller hears (${langName(lang)}): ${out}`;
  await sayToCaller(out, lang);
}

async function liveAgentPress() {
  if (state.busy) return;
  state.busy = true;
  $("agentSpeak").classList.add("rec"); $("agentSpeak").textContent = "● Listening… release to send";
  let rec;
  try { rec = await Recorder.start(() => {}); }
  catch { toast("Microphone blocked."); state.busy = false; resetAgentButton(); return; }
  finally { resetAgentButton(); }
  try {
    if (!rec.hadSpeech) { toast("Didn't catch that. Hold and speak again."); return; }
    setStatus("Recognising your reply…", "busy");
    const fd = new FormData();
    fd.append("audio", rec.wav, "agent.wav");
    fd.append("language", state.agentLang);
    const stt = await api("/api/stt", fd, true);
    if (!stt.transcript.trim()) { toast("Didn't catch that. Try again."); return; }
    await agentSays(stt.transcript);
    setStatus("Waiting for caller");
  } catch (e) { setStatus("Could not process your reply. Try again.", "err"); }
  finally { state.busy = false; }
}
function resetAgentButton() { $("agentSpeak").classList.remove("rec"); $("agentSpeak").textContent = "🎙 Hold to reply"; }

// ---------- read back, confirm, save ----------
async function readBack() {
  const f = state.fields, lang = state.callerLang || "hi-IN";
  if (!f.phone?.value || !f.area?.value) return toast("Need at least phone and area first.");
  const vars = {
    name: f.name?.native || f.name?.value || "-",
    area: f.area.native || f.area.value,
    phone: spaced(f.phone.value),
  };
  state.phase = "confirming";
  addSystem(`Reading details back to the caller in ${langName(lang)}. Waiting for yes or no.`);
  await sayToCaller(await phrase("readBack", lang, vars), lang);
  setStatus("Waiting for caller to confirm (yes / no)");
  updateButtons();
}

async function saveComplaint() {
  const lang = state.callerLang || "hi-IN", f = state.fields;
  state.complaintId = `BWS-2026-${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
  state.phase = "saved";
  clearSilence();
  updateButtons();
  const id = state.complaintId;
  await sayToCaller(await phrase("complaintId", lang, { idSpoken: spaced(id) }), lang);
  clearSilence();
  const issue = (ISSUE_LABELS[f.issue?.value] || {})[lang] || f.issue?.value || "-";
  const sms = await phrase("sms", lang, { id, issue, area: f.area?.native || f.area?.value || "-" });
  callerBubble("sms", sms, "📩 SMS received");
  addSystem(`Complaint ${id} saved. ID read to caller digit by digit; SMS sent in ${langName(lang)}.`);
  showSummary(false);
  setStatus("Complaint saved. You can end the call.");
}

function showSummary(draft) {
  const f = state.fields, al = state.agentLang;
  const vars = {
    name: f.name?.value || "-", phone: f.phone?.value || "-", lang: state.dialect ? `${state.dialect} → Hindi` : langName(state.callerLang),
    issue: (ISSUE_LABELS[f.issue?.value] || {})[al] || f.issue?.value || "-", since: f.since?.value || "-",
    area: f.area?.value || "-", id: state.complaintId || "(draft)",
  };
  const lines = (SUMMARY[al] || SUMMARY["en-IN"]).map((l) => fill(l, vars));
  if (draft) lines[2] = "Draft only: caller went silent before confirming.";
  const s = $("summary");
  s.hidden = false;
  s.className = "summary" + (draft ? " draft" : "");
  s.innerHTML = `<h4>${draft ? "Draft saved" : "Call summary · " + escapeHtml(state.complaintId)}</h4>${lines.map((l) => `<div>${escapeHtml(l)}</div>`).join("")}`;
}

// ---------- call lifecycle ----------
async function startCall() {
  stopAudio(); clearSilence();
  Object.assign(state, {
    callActive: true, phase: "talking", callerLang: null, dialect: null, langLocked: false, pending: { code: null, count: 0 },
    fields: {}, confirmed: false, failures: 0, yesNo: false, ttsWarned: false, turnIdx: 0, noisyShown: false, complaintId: null, busy: false,
    sim: { noise: false, unclear: false, apiFail: false },
  });
  if (!state.live) {
    state.agentLang = state.scenario.agentLang;
    $("agentLang").value = state.agentLang;
    if (state.scenario.dialect) { state.callerLang = "hi-IN"; state.dialect = state.scenario.dialect; }
  } else {
    state.agentLang = $("agentLang").value;
  }
  $("callerFeed").innerHTML = ""; $("transcript").innerHTML = ""; $("summary").hidden = true;
  $("yesNoBtn").hidden = true; $("noiseMeter").classList.remove("noisy"); $("noiseMeter").style.width = "0";
  updateLangBadge(); renderLangChips(); renderFields(); renderChips();
  state.startedAt = Date.now();
  clearInterval(state.timers.call);
  state.timers.call = setInterval(() => {
    const s = Math.floor((Date.now() - state.startedAt) / 1000);
    $("callTimer").textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }, 500);
  addSystem(state.live ? "Call started. Greeting played." : `Demo call: ${state.scenario.title}. Press the caller's mic button to play each line.`);
  const g = callerBubble("line", GREETING_LINES.join("\n"), "Helpline");
  g.style.whiteSpace = "pre-line";
  await speak("Namaskara. Namaste. You can speak in any language.", "en-IN", "caller", g);
  armSilence();
  setStatus("Waiting for caller");
  updateButtons();
}

function endCall(silent) {
  if (!state.callActive) return;
  clearSilence(); clearInterval(state.timers.call);
  if (Recorder.isRecording()) Recorder.stop();
  if (state.phase !== "saved" && !silent && Object.keys(state.fields).length) {
    showSummary(true); addSystem("Call ended before confirmation. Complaint kept as a draft.", "warn");
  }
  state.callActive = false; state.phase = "ended";
  setStatus("Call ended");
  updateButtons();
}

// ---------- wiring ----------
function holdButton(el, onDown) {
  el.addEventListener("pointerdown", (e) => { if (el.disabled) return; e.preventDefault(); onDown(); });
  const up = () => { if (Recorder.isRecording()) Recorder.stop("release"); };
  el.addEventListener("pointerup", up);
  el.addEventListener("pointerleave", up);
}

async function init() {
  try { state.live = (await (await fetch("/api/status")).json()).live; } catch { state.live = false; }
  const badge = $("modeBadge");
  badge.textContent = state.live ? "LIVE · Sarvam AI" : "DEMO mode · scripted calls (add SARVAM_API_KEY for live voice)";
  badge.className = "badge " + (state.live ? "live" : "demo");
  $("scenarioWrap").hidden = state.live;
  $("scenario").innerHTML = SCENARIOS.map((s, i) => `<option value="${i}">${s.title}</option>`).join("");
  $("scenario").onchange = () => { state.scenario = SCENARIOS[+$("scenario").value]; state.agentLang = state.scenario.agentLang; $("agentLang").value = state.agentLang; };
  if (!state.live) { state.agentLang = state.scenario.agentLang; $("agentLang").value = state.agentLang; }
  $("agentLang").onchange = () => { state.agentLang = $("agentLang").value; renderChips(); };

  const ov = $("callerLangOverride");
  ov.innerHTML = `<option value="">Auto-detect</option>` +
    [...TTS_LANGS].map((c) => `<option value="${c}">${langName(c)} · ${NATIVE[c]}</option>`).join("") +
    `<option value="hi-IN|dialect">Hindi (dialect: Bhojpuri / Maithili / other)</option>`;
  ov.onchange = () => {
    if (!ov.value) { state.langLocked = false; renderLangChips(); return; }
    const [code, d] = ov.value.split("|");
    setCallerLang(code, d ? "Bhojpuri/other" : null, true, "Agent set language");
  };

  holdButton($("callerSpeak"), () => (state.live ? liveCallerPress() : demoCallerPress()));
  holdButton($("agentSpeak"), () => state.live && liveAgentPress());
  $("startBtn").onclick = startCall;
  $("endBtn").onclick = () => endCall(false);
  $("readBackBtn").onclick = readBack;
  $("markConfirmedBtn").onclick = async () => { addSystem("Agent marked: caller confirmed verbally."); state.confirmed = true; renderFields(); await saveComplaint(); };
  $("saveBtn").onclick = saveComplaint;
  $("yesNoBtn").onclick = () => { state.yesNo = !state.yesNo; renderChips(); };
  document.querySelectorAll("[data-sim]").forEach((b) => (b.onclick = () => {
    $("simMenu").open = false;
    const k = b.dataset.sim;
    if (!state.callActive) return toast("Start a call first.");
    if (k === "silence") { toast("Simulating silence (timers shortened to 1.5 s and 4 s)"); armSilence(true); return; }
    state.sim[k] = true;
    toast({ noise: "Next caller turn will be noisy", unclear: "Next caller turn will be unclear", apiFail: "Next API request will fail" }[k]);
  }));

  renderLangChips(); renderFields(); renderChips(); updateButtons();
}
init();
