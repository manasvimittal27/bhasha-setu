// Press-and-hold recorder. Records 16 kHz mono WAV, reports volume for the noise
// meter, stops on release, after 1.5 s of silence following speech, or at 20 s.

const Recorder = (() => {
  const TARGET_RATE = 16000;
  const SPEECH_RMS = 0.02;      // above this counts as speech
  const NOISY_FLOOR = 0.03;     // background level above this = noisy line
  const SILENCE_STOP_MS = 1500;
  const MAX_MS = 20000;

  let ctx, stream, source, proc, chunks, frames, speechStarted, lastSpeechAt, startedAt, timer, onLevel, resolveStop;

  async function start(levelCb) {
    onLevel = levelCb || (() => {});
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    source = ctx.createMediaStreamSource(stream);
    proc = ctx.createScriptProcessor(4096, 1, 1);
    chunks = []; frames = []; speechStarted = false; startedAt = Date.now(); lastSpeechAt = 0;
    proc.onaudioprocess = (e) => {
      const data = new Float32Array(e.inputBuffer.getChannelData(0));
      chunks.push(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
      const rms = Math.sqrt(sum / data.length);
      frames.push(rms);
      onLevel(rms);
      const now = Date.now();
      if (rms > SPEECH_RMS) { speechStarted = true; lastSpeechAt = now; }
      if (speechStarted && now - lastSpeechAt > SILENCE_STOP_MS) stop("silence");
    };
    source.connect(proc);
    proc.connect(ctx.destination);
    timer = setTimeout(() => stop("max"), MAX_MS);
    return new Promise((r) => { resolveStop = r; });
  }

  function stop(reason = "release") {
    if (!proc) return;
    clearTimeout(timer);
    proc.disconnect(); source.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    const rate = ctx.sampleRate;
    ctx.close();
    proc = null;
    const sorted = [...frames].sort((a, b) => a - b);
    const noiseFloor = sorted.length ? sorted[Math.floor(sorted.length * 0.2)] : 0;
    const merged = merge(chunks);
    const wav = encodeWav(downsample(merged, rate, TARGET_RATE), TARGET_RATE);
    onLevel(0);
    resolveStop({
      wav,
      reason,
      hadSpeech: speechStarted,
      noisy: noiseFloor > NOISY_FLOOR,
      noiseFloor,
      durationMs: Date.now() - startedAt,
    });
  }

  function merge(list) {
    const len = list.reduce((n, c) => n + c.length, 0);
    const out = new Float32Array(len);
    let o = 0;
    for (const c of list) { out.set(c, o); o += c.length; }
    return out;
  }

  function downsample(buf, from, to) {
    if (from === to) return buf;
    const ratio = from / to;
    const out = new Float32Array(Math.floor(buf.length / ratio));
    for (let i = 0; i < out.length; i++) {
      const s = Math.floor(i * ratio), e = Math.min(Math.floor((i + 1) * ratio), buf.length);
      let sum = 0;
      for (let j = s; j < e; j++) sum += buf[j];
      out[i] = sum / Math.max(1, e - s);
    }
    return out;
  }

  function encodeWav(samples, rate) {
    const buf = new ArrayBuffer(44 + samples.length * 2);
    const v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); w(8, "WAVE");
    w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, "data"); v.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buf], { type: "audio/wav" });
  }

  return { start, stop, isRecording: () => Boolean(proc) };
})();
