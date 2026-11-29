// Bhasha Setu - agent console. One screen: caller's phone (left) and agent console (right).
// The caller can also be on a real phone (QR code); this page is then the "brain" and
// the phone is a remote microphone, speaker and screen.
// LIVE mode (SARVAM_API_KEY set): Sarvam speech-to-text, translation, voice and extraction.
// No key: three scripted calls with recorded voices, plus a "try it yourself" Hindi mode
// that uses the browser's own speech recognition and voice (Chrome).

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
const TRY_HINDI = {
  id: "browser-hindi", title: "4. Try it yourself: speak Hindi (no key needed, Chrome)",
  callerLang: "hi-IN", agentLang: "hi-IN", dialect: null, browser: true, turns: [],
};
const ALL_SCENARIOS = [...SCENARIOS, TRY_HINDI];

const state = {
  live: false,
  scenario: ALL_SCENARIOS[0],
  callerOn: "screen",
  ws: null, room: null, remoteJoined: false,
  callActive: false,
  phase: "idle", // idle | talking | confirming | saved | ended
  callerLang: null, dialect: null, langLocked: false,
  pending: { code: null, count: 0 },
  agentLang: "kn-IN",
  fields: {}, urgency: null,
  confirmed: false, failures: 0, yesNo: false,
  turnIdx: 0, noisyShown: false,
  sim: { noise: false, unclear: false, apiFail: false },
  complaintId: null,
  timers: { call: null, silence1: null, silence2: null },
  startedAt: 0, busy: false, ttsWarned: false,
  m: null, posted: false,
  demoAudio: {},
};
const trCache = new Map();

// ---------- helpers ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fill = (tpl, vars) => tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
const langName = (code) => LANGS[code] || code || "Unknown";
const spaced = (s) => String(s).replace(/[^0-9A-Za-z]/g, "").split("").join(" ");
const wordCount = (s) => String(s || "").trim().split(/\s+/).filter((w) => w.replace(/[.,।!?…()]/g, "").length > 0).length;
function fnv(str) { let h = 0x811c9dc5; for (const ch of str) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, "0"); }
const audioKey = (lang, text, who = "line") => fnv(`${who}|${lang}|${text}`);
const inputMode = () => (state.live ? "record" : state.scenario.browser ? "browser-stt" : "script");
const keylessVoice = () => !state.live && Boolean(state.scenario.browser);
const remoteActive = () => state.callerOn === "phone" && state.remoteJoined;

function toast(msg) {
  const t = $("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2800);
}
function setStatus(text, kind = "") {
  const s = $("agentStatus");
  s.className = "status " + kind;
  s.innerHTML = kind === "busy" ? `<span class="spinner"></span>${text}` : text;
}
function scrollEnd(el) { el.scrollTop = el.scrollHeight; }
function escapeHtml(s) { return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }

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
function demoMaybeFail() { if (state.sim.apiFail) { state.sim.apiFail = false; return true; } return false; }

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

// ---------- phone link ----------
function wsSend(msg) { if (state.ws && state.ws.readyState === 1) state.ws.send(JSON.stringify(msg)); }
function pushState() {
  const active = state.callActive && ["talking", "confirming"].includes(state.phase);
  wsSend({ type: "state", active, label: state.phase === "saved" ? "Complaint registered" : state.callActive ? "Connected" : "Call ended" });
}
function pushConfig() {
  wsSend({ type: "config", inputMode: inputMode(), sttLang: "hi-IN", active: state.callActive && ["talking", "confirming"].includes(state.phase) });
}
function pushLang() {
  wsSend({ type: "lang", code: state.callerLang, label: $("callerLangBadge").textContent });
}

function hostRoom() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws");
    state.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ type: "host" }));
    ws.onerror = () => reject(new Error("Could not connect"));
    ws.onclose = () => { if (state.callerOn === "phone" && state.callActive) { addSystem("Phone connection closed.", "warn"); } };
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.type === "room") { state.room = m.code; resolve(m.code); }
      else onPhoneMessage(m);
    };
  });
}

function onPhoneMessage(m) {
  switch (m.type) {
    case "caller-joined":
      state.remoteJoined = true;
      $("qrModal").hidden = true;
      if (!state.callActive) beginCall();
      else { addSystem("Caller reconnected from phone."); pushConfig(); pushLang(); }
      break;
    case "caller-left":
      state.remoteJoined = false;
      if (state.callActive) addSystem("Caller's phone disconnected.", "warn");
      break;
    case "press": if (inputMode() === "script") demoCallerPress(true); break;
    case "audio": {
      const bytes = Uint8Array.from(atob(m.wav), (c) => c.charCodeAt(0));
      processRecording({ wav: new Blob([bytes], { type: "audio/wav" }), noisy: m.noisy, hadSpeech: m.hadSpeech });
      break;
    }
    case "text": processTranscript(m.transcript, false); break;
    case "level": {
      const w = Math.min(100, m.v * 900) + "%";
      $("callerMeter").style.width = w; $("noiseMeter").style.width = w;
      clearTimeout(onPhoneMessage.t); onPhoneMessage.t = setTimeout(() => ($("callerMeter").style.width = "0"), 400);
      break;
    }
    case "lang": setCallerLang(m.code, null, true, "Caller chose"); break;
  }
}

// ---------- audio ----------
const audioQueue = [];
let playing = false;
function canBrowserSpeak(lang) {
  if (!("speechSynthesis" in window)) return false;
  return speechSynthesis.getVoices().some((v) => v.lang.replace("_", "-").toLowerCase().startsWith(lang.slice(0, 2)));
}
function enqueue(item) { audioQueue.push(item); if (!playing) playNext(); }
function playNext() {
  const item = audioQueue.shift();
  if (!item) { playing = false; return; }
  playing = true;
  item.el?.classList.add("speaking");
  const done = () => { item.el?.classList.remove("speaking"); playNext(); };
  if (item.tts) {
    const u = new SpeechSynthesisUtterance(item.tts.text);
    u.lang = item.tts.lang; u.rate = 0.95;
    const v = speechSynthesis.getVoices().find((x) => x.lang.replace("_", "-").toLowerCase().startsWith(item.tts.lang.slice(0, 2)));
    if (v) u.voice = v;
    u.onend = u.onerror = done;
    speechSynthesis.speak(u);
    return;
  }
  const a = new Audio(item.src);
  a.onended = a.onerror = done;
  a.play().catch(done);
}
function stopAudio() { audioQueue.length = 0; playing = false; try { speechSynthesis.cancel(); } catch {} }
function flash(el) { if (el) { el.classList.add("speaking"); setTimeout(() => el.classList.remove("speaking"), 1400); } }

// Speak text: Sarvam voice (live), recorded demo voice, or the browser's own voice.
async function speak(text, lang, side, bubbleEl) {
  if (side === "agent" && !$("headset").checked) return;
  let item = null;
  if (state.live) {
    try {
      const { audio } = await api("/api/tts", { text, lang });
      if (audio) item = { src: "data:audio/wav;base64," + audio };
    } catch (e) {
      if (!state.ttsWarned) { state.ttsWarned = true; addSystem("Voice output failed. Text captions are shown instead.", "warn"); }
    }
  } else {
    const file = state.demoAudio[audioKey(lang, text)];
    if (file) item = { src: "demo-audio/" + file };
    else if (canBrowserSpeak(lang)) item = { tts: { text, lang } };
  }
  if (!item) return flash(bubbleEl);
  if (side === "caller" && remoteActive()) {
    wsSend(item.tts ? { type: "tts", text: item.tts.text, lang: item.tts.lang } : { type: "audio", src: item.src });
    return flash(bubbleEl);
  }
  enqueue({ ...item, el: bubbleEl });
}
// The scripted caller's own voice (demo only), so the call sounds real.
function playCallerVoice(text, lang, el) {
  const file = state.demoAudio[audioKey(lang, text, "caller")];
  if (file) enqueue({ src: "demo-audio/" + file, el });
}

// ---------- caller phone UI ----------
function callerBubble(kind, text, tag) {
  const feed = $("callerFeed");
  feed.querySelector(".empty")?.remove();
  const b = document.createElement("div");
  b.className = "bubble " + kind;
  b.style.whiteSpace = "pre-line";
  b.innerHTML = (tag ? `<span class="tag">${tag}</span>` : "") + escapeHtml(text);
  feed.appendChild(b);
  scrollEnd(feed);
  wsSend({ type: "bubble", kind, text, tag });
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
  if (!state.callerLang) badge.textContent = "Auto-detect";
  else badge.textContent = state.dialect ? `${langName(state.callerLang)} (dialect: ${state.dialect})` : `${langName(state.callerLang)} · ${NATIVE[state.callerLang] || ""}`;
  $("callerLangOverride").value = !state.callerLang ? "" : state.dialect ? "hi-IN|dialect" : state.callerLang;
  pushLang();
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
  state.m.translationFailures++;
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
  const u = $("urgency");
  u.hidden = !state.urgency;
  if (state.urgency) { u.textContent = "⚠ High priority"; u.title = state.urgency.reason; }
}
function mergeFields(found) {
  let changed = false;
  for (const [k, v] of Object.entries(found || {})) {
    if (!v || !v.value) continue;
    if (k === "phone") { const d = String(v.value).replace(/\D/g, ""); if (d.length !== 10) continue; v.value = d; }
    // A guess never overwrites a value we already have (e.g. "bill" mentioned while giving the consumer number).
    if (state.fields[k]?.value && v.confident === false) continue;
    state.fields[k] = { value: v.value, native: v.native || null, quote: v.quote || "", confident: v.confident !== false };
    changed = true;
  }
  if (changed) { if (state.confirmed) state.confirmed = false; renderFields(); updateButtons(); }
}
function setUrgency(u) {
  if (!u || state.urgency) return;
  state.urgency = u;
  addSystem(`High priority: ${u.reason}. This complaint will go to the top of the queue.`, "warn");
  renderFields(); updateCopilot();
}

function updateButtons() {
  const active = state.callActive && (state.phase === "talking" || state.phase === "confirming");
  $("callerSpeak").disabled = !active || remoteActive();
  $("agentSpeak").disabled = !active || !(state.live || keylessVoice());
  $("agentSpeak").title = state.live || keylessVoice() ? "Hold and speak in your language" : "Voice reply needs SARVAM_API_KEY (or the 'Try it yourself' Hindi call). Use quick replies here.";
  const f = state.fields;
  $("readBackBtn").disabled = !active || !(f.phone?.value && f.area?.value);
  $("markConfirmedBtn").disabled = !(active && state.phase === "confirming");
  $("saveBtn").disabled = !(active && state.confirmed);
  $("endBtn").disabled = !state.callActive;
  $("startBtn").disabled = state.callActive;
  $("scenario").disabled = state.callActive;
  $("callerOn").disabled = state.callActive;
  $("agentLang").disabled = state.callActive || !state.live;
  $("formState").textContent = state.phase === "saved" ? "Saved" : state.confirmed ? "Confirmed" : "Draft";
  $("formState").className = "pill " + (state.phase === "saved" || state.confirmed ? "ok" : "");
  document.querySelectorAll("#chips .chip").forEach((c) => (c.disabled = !state.callActive || state.phase === "ended"));
  updateCopilot();
  pushState();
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

// ---------- copilot: next best question + urgency ----------
const ASK_ORDER = [
  ["issue", "problem", "the problem"],
  ["area", "address", "name and address"],
  ["phone", "phone", "phone number"],
  ["consumer", "consumer", "consumer number (on the bill)"],
];
function updateCopilot() {
  const box = $("copilot"), text = $("cpText"), btn = $("cpAction");
  box.classList.toggle("urgent", Boolean(state.urgency));
  btn.hidden = true; btn.onclick = null;
  const pre = state.urgency ? `<b>⚠ High priority:</b> ${escapeHtml(state.urgency.reason)}. ` : "";
  if (!state.callActive) {
    text.innerHTML = state.phase === "saved" || state.phase === "ended"
      ? "Call finished. See the summary and the impact dashboard."
      : "Start a call. I'll suggest the next question and flag urgent cases.";
    return;
  }
  if (state.phase === "saved") {
    text.innerHTML = pre + "Complaint saved. Tell the caller when help will come, then end the call.";
    const chip = CHIPS.find((c) => c.id === "engineer");
    btn.hidden = false; btn.textContent = "Say: engineer within 48 h";
    btn.onclick = () => agentSays(chip.text[state.agentLang] || chip.text["en-IN"], chip);
    return;
  }
  if (state.phase === "confirming") { text.innerHTML = pre + "Waiting for the caller to say yes or no."; return; }
  const f = state.fields;
  const missing = ASK_ORDER.filter(([k]) => !f[k]?.value || (k === "area" && !f.name?.value));
  if (missing.length) {
    const [, chipId, label] = missing[0];
    const chip = CHIPS.find((c) => c.id === chipId);
    text.innerHTML = pre + `Next: ask for <b>${label}</b>. Still missing: ${missing.map((m) => m[2].split(" (")[0]).join(", ")}.`;
    btn.hidden = false; btn.textContent = "Ask now";
    btn.onclick = () => agentSays(chip.text[state.agentLang] || chip.text["en-IN"], chip);
    return;
  }
  if (!state.confirmed) {
    text.innerHTML = pre + "All details collected. Read them back so the caller can confirm.";
    btn.hidden = false; btn.textContent = "Read back";
    btn.onclick = readBack;
  }
}

// ---------- silence handling ----------
function clearSilence() { clearTimeout(state.timers.silence1); clearTimeout(state.timers.silence2); }
function armSilence(fast = false) {
  clearSilence();
  if (!state.callActive || !["talking", "confirming"].includes(state.phase)) return;
  if (!state.live && !keylessVoice() && !fast) return; // scripted demo: only when simulated
  // Give a new caller longer after the greeting before asking "Are you there?".
  const first = fast ? 1500 : state.m && state.m.turns === 0 ? 15000 : SILENCE_FIRST_MS, end = fast ? 4000 : SILENCE_END_MS;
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
  state.failures++; state.m.failures++;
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
  // t: { orig, lang, prob, agentText?, en?, fields?, urgency?, demo? }
  clearSilence();
  state.m.turns++;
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
  const src = t.lang || state.callerLang || "auto";
  try {
    if (t.demo) {
      await sleep(700);
      if (demoMaybeFail()) throw new Error("Simulated API failure");
      translated = t.agentText;
    } else if (!state.live) {
      if (demoMaybeFail()) throw new Error("Simulated API failure");
      translated = t.orig; // keyless Hindi mode: caller and agent share Hindi
    } else {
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
  if (state.failures) { state.m.recovered += state.failures; state.failures = 0; }
  const same = src === state.agentLang && !state.dialect;
  finishCallerEntry(entry, translated, same ? "Same language as agent: no translation needed." : null);
  if (!same) speak(translated, state.agentLang, "agent");

  // Fill the complaint form from what was said.
  if (t.demo) {
    mergeFields(t.fields);
    setUrgency(t.urgency);
  } else {
    setStatus("Reading details…", "busy");
    try {
      const ex = await api("/api/extract", { original: t.orig, english: english || "", language: state.callerLang });
      if (ex.unclear) { entry.classList.add("warn"); entry.insertAdjacentHTML("beforeend", `<div class="note">Marked unclear: nothing added to the form.</div>`); return failure("unclear"); }
      mergeFields(ex.fields);
      setUrgency(ex.urgency);
    } catch { addSystem("Could not read details automatically. Please type them in the form.", "warn"); }
  }
  setStatus("Ready. Reply with a quick reply or hold to speak.");
  updateButtons();
}

async function handleConfirmReply(t) {
  callerBubble("me", t.orig, "You");
  const e = callerEntry(t.orig, "confirming details");
  let english = t.en;
  if (state.live && !t.demo && !state.sim.unclear) {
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
  const shown = t.demo ? t.agentText : state.live ? await translate(t.orig, t.lang || state.callerLang, state.agentLang).catch(() => english) : t.orig;
  finishCallerEntry(e, shown, isNo ? "Caller said NO" : "Caller said YES");
  if (isNo) {
    state.m.sawNo = true;
    state.phase = "talking";
    await sayToCaller(await phrase("whichWrong", state.callerLang), state.callerLang);
    updateButtons();
    return;
  }
  state.confirmed = true;
  renderFields(); updateButtons();
  await saveComplaint();
}

// Recorded audio (from this screen or the phone) -> Sarvam speech-to-text.
async function processRecording(rec) {
  if (state.busy || !state.callActive) return;
  state.busy = true;
  clearSilence();
  $("noiseMeter").classList.toggle("noisy", Boolean(rec.noisy));
  try {
    if (state.sim.noise || !rec.hadSpeech) { state.sim.noise = false; await failure("noise"); return; }
    setStatus("Recognising speech…", "busy");
    const fd = new FormData();
    fd.append("audio", rec.wav, "speech.wav");
    if (state.langLocked && state.callerLang) fd.append("language", state.callerLang);
    let stt;
    try { stt = await api("/api/stt", fd, true); }
    catch (e) { addSystem(`Speech recognition failed (${e.message}). Asking the caller to repeat.`, "warn"); await failure("unclear"); return; }
    if (!stt.transcript.trim()) { await failure(rec.noisy ? "noise" : "unclear"); return; }
    await onCallerTurn({ orig: stt.transcript, lang: stt.language_code, prob: stt.language_probability });
  } finally { state.busy = false; }
}

// Browser speech recognition result (keyless Hindi mode, this screen or phone).
async function processTranscript(text, noisy) {
  if (state.busy || !state.callActive) return;
  state.busy = true;
  try {
    if (state.sim.noise) { state.sim.noise = false; await failure("noise"); return; }
    if (!String(text || "").trim()) { await failure(noisy ? "noise" : "unclear"); return; }
    await onCallerTurn({ orig: text.trim(), lang: "hi-IN", prob: null });
  } finally { state.busy = false; }
}

async function liveCallerPress() {
  if (state.busy) return;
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
    resetCallerButton(); return;
  }
  resetCallerButton();
  await processRecording(rec);
}
function resetCallerButton() { $("callerSpeak").classList.remove("rec"); $("callerSpeakLabel").textContent = "Hold to speak"; $("callerMeter").style.width = "0"; }

// Browser speech recognition with a live caption, plus a volume meter.
let recog = null;
function startBrowserRecognition(lang, onInterim) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast("Voice input without a key needs Google Chrome."); return null; }
  const r = new SR();
  r.lang = lang; r.interimResults = true;
  let finalText = "";
  const done = new Promise((resolve) => {
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else interim += e.results[i][0].transcript;
      }
      onInterim && onInterim((finalText + " " + interim).trim());
    };
    r.onerror = (e) => { if (e.error === "not-allowed") toast("Microphone blocked. Allow mic access."); };
    r.onend = () => resolve(finalText.trim());
  });
  r.start();
  return { r, done };
}
async function browserCallerPress() {
  if (state.busy) return;
  clearSilence();
  const sr = startBrowserRecognition("hi-IN", (t) => ($("callerHint").textContent = t || "Listening…"));
  if (!sr) return;
  recog = sr.r;
  $("callerSpeak").classList.add("rec"); $("callerSpeakLabel").textContent = "Listening… release to send";
  setStatus("Caller speaking…", "busy");
  let noisy = false;
  Recorder.start((lvl) => { const w = Math.min(100, lvl * 900); $("callerMeter").style.width = w + "%"; $("noiseMeter").style.width = w + "%"; })
    .then((rec) => { noisy = rec.noisy; if (recog) recog.stop(); })
    .catch(() => {});
  const text = await sr.done;
  recog = null;
  if (Recorder.isRecording()) Recorder.stop();
  resetCallerButton(); $("callerHint").textContent = "Speak in any language";
  await processTranscript(text, noisy);
}

// Demo: each press plays the next scripted caller line, in the caller's own voice.
async function demoCallerPress(fromPhone = false) {
  if (state.busy || !state.callActive) return;
  state.busy = true;
  clearSilence();
  const sc = state.scenario;
  if (!fromPhone) { $("callerSpeak").classList.add("rec"); $("callerSpeakLabel").textContent = "Listening…"; }
  setStatus("Caller speaking…", "busy");
  const noisy = state.sim.noise || (sc.noisyFirstTurn && !state.noisyShown);
  for (let i = 0; i < 8; i++) { const w = (noisy ? 55 : 15) + Math.random() * 40; $("callerMeter").style.width = w + "%"; $("noiseMeter").style.width = (noisy ? 75 + Math.random() * 20 : w / 2) + "%"; await sleep(90); }
  resetCallerButton();
  $("noiseMeter").classList.toggle("noisy", noisy);
  try {
    if (noisy) { state.sim.noise = false; state.noisyShown = true; await failure("noise"); return; }
    $("noiseMeter").style.width = "10%";
    setStatus("Recognising speech…", "busy");
    if (state.phase === "confirming") {
      const y = sc.confirmYes;
      playCallerVoice(y.orig, sc.callerLang);
      await sleep(400);
      await onCallerTurn({ orig: y.orig, en: y.en, agentText: y.agent, lang: sc.callerLang, demo: true });
      return;
    }
    if (state.sim.unclear) {
      await onCallerTurn({ orig: sc.unclear.orig, lang: sc.callerLang, prob: 0.4, demo: true });
      return;
    }
    const turn = sc.turns[state.turnIdx];
    if (!turn) { toast("Script finished. Click “Read back & confirm”."); setStatus("All details collected. Read back to confirm."); return; }
    playCallerVoice(turn.orig, sc.callerLang);
    await sleep(400);
    const before = $("transcript").querySelectorAll(".entry.fail").length;
    await onCallerTurn({ orig: turn.orig, en: turn.en, agentText: turn.agent, fields: turn.fields, urgency: turn.urgency, lang: sc.callerLang, prob: 0.93 + Math.random() * 0.05, demo: true });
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
  updateCopilot();
}

async function agentPress() {
  if (state.busy) return;
  state.busy = true;
  $("agentSpeak").classList.add("rec"); $("agentSpeak").textContent = "● Listening… release to send";
  try {
    if (keylessVoice()) {
      const sr = startBrowserRecognition(state.agentLang, (t) => ($("agentSpeak").textContent = "● " + (t || "Listening…").slice(0, 28)));
      if (!sr) return;
      recog = sr.r;
      const text = await sr.done;
      recog = null;
      resetAgentButton();
      if (!text) { toast("Didn't catch that. Hold and speak again."); return; }
      await agentSays(text);
      return;
    }
    let rec;
    try { rec = await Recorder.start(() => {}); }
    catch { toast("Microphone blocked."); return; }
    resetAgentButton();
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
  finally { state.busy = false; resetAgentButton(); }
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
  updateButtons();
  addSystem(`Reading details back to the caller in ${langName(lang)}. Waiting for yes or no.`);
  await sayToCaller(await phrase("readBack", lang, vars), lang);
  setStatus("Waiting for caller to confirm (yes / no)");
}

async function saveComplaint() {
  const lang = state.callerLang || "hi-IN", f = state.fields;
  state.complaintId = !state.live && state.scenario.demoId ? state.scenario.demoId : `BWS-2026-${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;
  state.phase = "saved";
  clearSilence();
  updateButtons();
  const id = state.complaintId;
  await sayToCaller(await phrase("complaintId", lang, { idSpoken: spaced(id) }), lang);
  clearSilence();
  const issue = (ISSUE_LABELS[f.issue?.value] || {})[lang] || f.issue?.value || "-";
  const sms = await phrase("sms", lang, { id, issue, area: f.area?.native || f.area?.value || "-" });
  callerBubble("sms", sms, "📩 SMS received");
  addSystem(`Complaint ${id} saved${state.urgency ? " as HIGH PRIORITY" : ""}. ID read to caller digit by digit; SMS sent in ${langName(lang)}.`);
  showSummary(false);
  postMetrics(true);
  setStatus("Complaint saved. You can end the call.");
  updateCopilot();
}

function showSummary(draft) {
  const f = state.fields, al = state.agentLang;
  const vars = {
    name: f.name?.value || "-", phone: f.phone?.value || "-", lang: state.dialect ? `${state.dialect} → Hindi` : langName(state.callerLang),
    issue: (ISSUE_LABELS[f.issue?.value] || {})[al] || f.issue?.value || "-", since: f.since?.value || "-",
    area: f.area?.value || "-", id: state.complaintId || "(draft)",
  };
  const lines = (SUMMARY[al] || SUMMARY["en-IN"]).map((l) => fill(l, vars));
  if (draft) lines[2] = "Draft only: the call ended before the caller confirmed.";
  if (state.urgency) lines.push(`⚠ High priority: ${state.urgency.reason}`);
  const secs = Math.round((Date.now() - state.startedAt) / 1000);
  lines.push(`Call time ${Math.floor(secs / 60)}m ${secs % 60}s · ${state.m.turns} caller turns · ${state.m.recovered} problems recovered`);
  const s = $("summary");
  s.hidden = false;
  s.className = "summary" + (draft ? " draft" : "");
  s.innerHTML = `<h4>${draft ? "Draft saved" : "Call summary · " + escapeHtml(state.complaintId)}</h4>${lines.map((l) => `<div>${escapeHtml(l)}</div>`).join("")}`;
}

// Anonymous call metrics for the impact dashboard (no names or numbers sent).
function postMetrics(registered) {
  if (state.posted || !state.m || !state.startedAt) return;
  state.posted = true;
  fetch("/api/calls", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: state.live ? "live" : state.scenario.browser ? "browser" : "demo",
      callerLang: state.callerLang, dialect: state.dialect, agentLang: state.agentLang, remote: state.callerOn === "phone",
      durationSec: Math.round((Date.now() - state.startedAt) / 1000), turns: state.m.turns, failures: state.m.failures,
      recovered: state.m.recovered, translationFailures: state.m.translationFailures, registered,
      firstTimeConfirm: registered && !state.m.sawNo, urgent: Boolean(state.urgency),
    }),
  }).catch(() => {});
}

// ---------- call lifecycle ----------
async function startCall() {
  if (state.callActive) endCall(false);
  stopAudio(); clearSilence();
  state.scenario = state.live ? state.scenario : ALL_SCENARIOS[+$("scenario").value];
  state.callerOn = $("callerOn").value;
  if (state.scenario.browser && !(window.SpeechRecognition || window.webkitSpeechRecognition)) {
    toast("The 'Try it yourself' call needs Google Chrome for voice input.");
  }
  if (state.callerOn === "phone") {
    try { state.ws?.close(); } catch {}
    state.remoteJoined = false;
    try {
      const code = await hostRoom();
      const url = `${location.origin}/caller.html?room=${code}`;
      $("qrImg").src = "/api/qr?text=" + encodeURIComponent(url);
      $("roomCode").textContent = code;
      $("callerLink").href = url;
      const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname);
      const warn = $("qrWarn");
      warn.hidden = !(local || location.protocol !== "https:");
      warn.textContent = local
        ? "This page is on localhost, so a phone can't open it. Use 'Open caller in a new tab' to test here, or use the hosted live link to call from a real phone."
        : "Phone microphones need a secure (https) link. The scripted demo works, but live voice needs the hosted https link.";
      $("qrModal").hidden = false;
    } catch { toast("Could not start the phone link."); }
    return;
  }
  beginCall();
}

async function beginCall() {
  Object.assign(state, {
    callActive: true, phase: "talking", callerLang: null, dialect: null, langLocked: false, pending: { code: null, count: 0 },
    fields: {}, urgency: null, confirmed: false, failures: 0, yesNo: false, turnIdx: 0, noisyShown: false, complaintId: null, busy: false, ttsWarned: false,
    sim: { noise: false, unclear: false, apiFail: false },
    m: { turns: 0, failures: 0, recovered: 0, translationFailures: 0, sawNo: false }, posted: false,
  });
  if (!state.live) {
    state.agentLang = state.scenario.agentLang;
    $("agentLang").value = state.agentLang;
    if (state.scenario.dialect) { state.callerLang = "hi-IN"; state.dialect = state.scenario.dialect; }
    if (state.scenario.browser) { state.callerLang = "hi-IN"; }
  } else {
    state.agentLang = $("agentLang").value;
  }
  $("remoteBanner").hidden = !remoteActive();
  wsSend({ type: "clear" });
  $("callerFeed").innerHTML = ""; $("transcript").innerHTML = ""; $("summary").hidden = true;
  $("yesNoBtn").hidden = true; $("noiseMeter").classList.remove("noisy"); $("noiseMeter").style.width = "0";
  updateLangBadge(); renderLangChips(); renderFields(); renderChips();
  state.startedAt = Date.now();
  clearInterval(state.timers.call);
  state.timers.call = setInterval(() => {
    const s = Math.floor((Date.now() - state.startedAt) / 1000);
    $("callTimer").textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }, 500);
  pushConfig();
  const how = remoteActive() ? "Caller joined from their phone. " : "";
  addSystem(state.live ? `${how}Call started. Greeting played.`
    : state.scenario.browser ? `${how}Try it yourself: hold the caller's mic and speak Hindi, e.g. "तीन दिन से पानी नहीं आ रहा, मेरा नाम … है, मैं … में रहता हूँ, मेरा नंबर …".`
    : `${how}Demo call: ${state.scenario.title}. Press the caller's mic button to play each line.`);
  const g = callerBubble("line", GREETING_LINES.join("\n"), "Helpline");
  await speak(GREETING_SPOKEN, "en-IN", "caller", g);
  armSilence();
  setStatus("Waiting for caller");
  updateButtons();
}

function endCall(silent) {
  if (!state.callActive) return;
  clearSilence(); clearInterval(state.timers.call);
  if (Recorder.isRecording()) Recorder.stop();
  if (recog) try { recog.stop(); } catch {}
  if (state.phase !== "saved" && !silent && Object.keys(state.fields).length) {
    showSummary(true); addSystem("Call ended before confirmation. Complaint kept as a draft.", "warn");
  }
  postMetrics(state.phase === "saved");
  state.callActive = false; state.phase = "ended";
  wsSend({ type: "ended", reason: "Call ended. Thank you for calling. · ଧନ୍ୟବାଦ · धन्यवाद · ಧನ್ಯವಾದ" });
  setStatus("Call ended");
  updateButtons();
}

// ---------- wiring ----------
function holdButton(el, onDown) {
  el.addEventListener("pointerdown", (e) => { if (el.disabled) return; e.preventDefault(); onDown(); });
  const up = () => { if (Recorder.isRecording()) Recorder.stop("release"); if (recog) try { recog.stop(); } catch {} };
  el.addEventListener("pointerup", up);
  el.addEventListener("pointerleave", up);
}

async function init() {
  try { state.live = (await (await fetch("/api/status")).json()).live; } catch { state.live = false; }
  try { state.demoAudio = await (await fetch("demo-audio/manifest.json")).json(); } catch { state.demoAudio = {}; }
  if ("speechSynthesis" in window) speechSynthesis.getVoices();
  const badge = $("modeBadge");
  badge.textContent = state.live ? "LIVE · Sarvam AI" : "Key not set · Demo mode (scripted calls + try-it-yourself Hindi)";
  badge.className = "badge " + (state.live ? "live" : "demo");
  $("scenarioWrap").hidden = state.live;
  $("scenario").innerHTML = ALL_SCENARIOS.map((s, i) => `<option value="${i}">${s.title}</option>`).join("");
  $("scenario").onchange = () => { state.scenario = ALL_SCENARIOS[+$("scenario").value]; state.agentLang = state.scenario.agentLang; $("agentLang").value = state.agentLang; renderChips(); };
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

  holdButton($("callerSpeak"), () => {
    const mode = inputMode();
    if (mode === "record") liveCallerPress();
    else if (mode === "browser-stt") browserCallerPress();
    else demoCallerPress();
  });
  holdButton($("agentSpeak"), agentPress);
  $("startBtn").onclick = startCall;
  $("endBtn").onclick = () => endCall(false);
  $("readBackBtn").onclick = readBack;
  $("markConfirmedBtn").onclick = async () => { addSystem("Agent marked: caller confirmed verbally."); state.confirmed = true; renderFields(); await saveComplaint(); };
  $("saveBtn").onclick = saveComplaint;
  $("yesNoBtn").onclick = () => { state.yesNo = !state.yesNo; renderChips(); };
  $("qrCancel").onclick = () => { $("qrModal").hidden = true; try { state.ws?.close(); } catch {} state.ws = null; };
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
