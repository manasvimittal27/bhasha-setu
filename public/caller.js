// Phone caller page: a remote microphone, speaker and screen for the agent console.
// All language processing happens on the agent side; this page only captures the
// caller's voice and shows / plays what the helpline says.

const $ = (id) => document.getElementById(id);
const room = new URLSearchParams(location.search).get("room");
const NATIVE = {
  "bn-IN": "বাংলা", "en-IN": "English", "gu-IN": "ગુજરાતી", "hi-IN": "हिंदी", "kn-IN": "ಕನ್ನಡ", "ml-IN": "മലയാളം",
  "mr-IN": "मराठी", "od-IN": "ଓଡ଼ିଆ", "pa-IN": "ਪੰਜਾਬੀ", "ta-IN": "தமிழ்", "te-IN": "తెలుగు",
};
let ws, config = { inputMode: "script", sttLang: "hi-IN" }, active = false, busy = false;

function esc(s) { return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }
function send(msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }
function bubble(kind, text, tag) {
  const feed = $("feed");
  feed.querySelector(".empty")?.remove();
  const b = document.createElement("div");
  b.className = "bubble " + kind;
  b.style.whiteSpace = "pre-line";
  b.innerHTML = (tag ? `<span class="tag">${esc(tag)}</span>` : "") + esc(text);
  feed.appendChild(b);
  feed.scrollTop = feed.scrollHeight;
  return b;
}

// ---------- audio out ----------
const queue = [];
let playing = false, lastLine = null;
function enqueue(item) { queue.push(item); if (!playing) next(); }
function next() {
  const item = queue.shift();
  if (!item) { playing = false; return; }
  playing = true;
  const done = () => { lastLine?.classList.remove("speaking"); next(); };
  lastLine?.classList.add("speaking");
  if (item.tts) {
    const u = new SpeechSynthesisUtterance(item.tts.text);
    u.lang = item.tts.lang; u.rate = 0.95;
    const v = speechSynthesis.getVoices().find((x) => x.lang.replace("_", "-").startsWith(item.tts.lang.slice(0, 2)));
    if (v) u.voice = v;
    u.onend = u.onerror = done;
    speechSynthesis.speak(u);
    return;
  }
  const a = new Audio(item.src);
  a.onended = a.onerror = done;
  a.play().catch(done);
}

// ---------- language chips ----------
function renderChips(current) {
  const wrap = $("langChips");
  wrap.innerHTML = "";
  for (const code of Object.keys(NATIVE)) {
    const b = document.createElement("button");
    b.textContent = NATIVE[code];
    if (code === current) b.className = "on";
    b.onclick = () => send({ type: "lang", code });
    wrap.appendChild(b);
  }
}

// ---------- input ----------
function setActive(on) {
  active = on;
  $("speakBtn").disabled = !on;
}
function needsSecure() { return config.inputMode !== "script" && !window.isSecureContext; }

async function pressRecord() {
  busy = true;
  $("speakBtn").classList.add("rec"); $("speakLabel").textContent = "Listening… release to send";
  let lastSent = 0;
  try {
    const rec = await Recorder.start((lvl) => {
      $("meter").style.width = Math.min(100, lvl * 900) + "%";
      const now = Date.now();
      if (now - lastSent > 150) { lastSent = now; send({ type: "level", v: lvl }); }
    });
    $("hint").textContent = "Sending…";
    const buf = await rec.wav.arrayBuffer();
    let bin = "";
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    send({ type: "audio", wav: btoa(bin), noisy: rec.noisy, hadSpeech: rec.hadSpeech });
    $("hint").textContent = "Speak in any language";
  } catch (e) {
    $("hint").textContent = "Microphone blocked. Allow microphone access and try again.";
  } finally {
    busy = false; $("speakBtn").classList.remove("rec"); $("speakLabel").textContent = "Hold to speak"; $("meter").style.width = "0";
  }
}

let recog = null;
function pressBrowserStt() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { $("hint").textContent = "Voice input needs Chrome. Please open this link in Chrome."; return; }
  busy = true;
  recog = new SR();
  recog.lang = config.sttLang || "hi-IN";
  recog.interimResults = true;
  let finalText = "";
  $("speakBtn").classList.add("rec"); $("speakLabel").textContent = "Listening… release to send";
  recog.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) finalText += e.results[i][0].transcript; else interim += e.results[i][0].transcript;
    }
    $("hint").textContent = (finalText + " " + interim).trim() || "Listening…";
  };
  recog.onerror = () => {};
  recog.onend = () => {
    busy = false; recog = null;
    $("speakBtn").classList.remove("rec"); $("speakLabel").textContent = "Hold to speak";
    $("hint").textContent = "Speak in any language";
    send({ type: "text", transcript: finalText.trim() });
  };
  recog.start();
}

async function pressScript() {
  busy = true;
  $("speakBtn").classList.add("rec");
  for (let i = 0; i < 6; i++) { $("meter").style.width = 20 + Math.random() * 50 + "%"; await new Promise((r) => setTimeout(r, 90)); }
  $("meter").style.width = "0"; $("speakBtn").classList.remove("rec");
  send({ type: "press" });
  busy = false;
}

function onDown(e) {
  if ($("speakBtn").disabled || busy) return;
  e.preventDefault();
  if (needsSecure()) { $("hint").textContent = "Microphone needs a secure (https) link. Use the live link."; return; }
  if (config.inputMode === "record") pressRecord();
  else if (config.inputMode === "browser-stt") pressBrowserStt();
  else pressScript();
}
function onUp() {
  if (Recorder.isRecording()) Recorder.stop("release");
  if (recog) recog.stop();
}

// ---------- connection ----------
function connect() {
  ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws");
  ws.onopen = () => send({ type: "join", code: room });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    switch (m.type) {
      case "joined":
        $("joinScreen").hidden = true; $("callScreen").hidden = false; $("callState").textContent = "Connected";
        renderChips(null);
        break;
      case "error": $("joinMsg").textContent = m.error; break;
      case "config": config = { ...config, ...m }; setActive(Boolean(m.active)); break;
      case "state": setActive(Boolean(m.active)); if (m.label) $("callState").textContent = m.label; break;
      case "clear": $("feed").innerHTML = ""; break;
      case "bubble": { const b = bubble(m.kind, m.text, m.tag); if (m.kind === "line") lastLine = b; break; }
      case "audio": enqueue({ src: m.src }); break;
      case "tts": enqueue({ tts: { text: m.text, lang: m.lang } }); break;
      case "lang": $("langBadge").textContent = m.label || "Auto-detect"; renderChips(m.code); break;
      case "ended":
        setActive(false); $("callState").textContent = "Call ended";
        bubble("sys", m.reason || "Call ended.");
        break;
    }
  };
  ws.onclose = () => { setActive(false); $("callState").textContent = "Disconnected"; };
}

$("joinBtn").onclick = () => {
  if (!room) { $("joinMsg").textContent = "This link has no call code. Scan the QR code on the agent screen."; return; }
  // A tap unlocks audio playback on phones.
  try { const a = new Audio("data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA="); a.play().catch(() => {}); } catch {}
  try { speechSynthesis.speak(new SpeechSynthesisUtterance("")); } catch {}
  $("joinMsg").textContent = "Connecting…";
  connect();
};
const btn = $("speakBtn");
btn.addEventListener("pointerdown", onDown);
btn.addEventListener("pointerup", onUp);
btn.addEventListener("pointerleave", onUp);
btn.addEventListener("contextmenu", (e) => e.preventDefault());
