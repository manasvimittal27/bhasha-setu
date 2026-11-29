# Bhasha Setu: live voice translator for Indian helpline calls

Bhasha Setu ("language bridge") lets a helpline agent understand any caller, whatever language they speak. The caller speaks in their own language, by voice. The agent hears and reads it in theirs, and replies by voice or with one tap. The caller then hears the reply in their own language. Complaint details fill themselves in, are read back for the caller to confirm, and are saved with a complaint number that the caller also gets by SMS in their own script.

**The problem:** India's public helplines usually support only English, Hindi and the state language. An Odia-speaking worker in Bengaluru or a Bhojpuri-speaking rider in Pune often can't get a simple complaint registered.

## Run it (one command, no keys needed)

```bash
docker compose up --build
```

Then open **http://localhost:3000** in **Google Chrome**.

The app starts and works without any API key. Pick a call from **Demo call** and press **Start call**:

| Call | What it shows |
|---|---|
| 1. Odia caller, no water for 3 days, Kannada agent | Live translation between two languages the agent and caller don't share. Flagged high priority. |
| 2. Hindi-English caller, traffic noise, leaking pipe | Noise handling (the first try is too noisy) and mixed-language speech |
| 3. Bhojpuri caller, bill too high | A dialect without voice support, answered in simple Hindi |
| 4. **Try it yourself: speak Hindi** | **Real voice input with no key needed.** Hold the mic and speak Hindi; the form fills from what you say. This uses Chrome's built-in speech recognition and voice. |

The scripted calls 1–3 play **recorded Indian voices** (generated once with Sarvam AI and stored in `public/demo-audio`). In each one, press the caller's mic button to play the next line.

### Call from a real phone

Set **Caller on** to **A phone (scan QR)** and press Start call. Scan the QR code with a phone: the phone becomes the caller (microphone, speaker and screen), and the laptop stays the agent console, updating live. Phone microphones need an **https** link, so use the hosted live link for this. To test on one computer, use **Open caller in a new tab**.

### Live mode (real Sarvam AI voice in 22 languages)

```bash
SARVAM_API_KEY=your_key docker compose up --build
```

You can get a free key at https://dashboard.sarvam.ai. In live mode, speech-to-text uses `saaras:v3` (auto-detects 22 Indian languages, including code-mixed speech). Translation uses `mayura:v1` / `sarvam-translate:v1`, voice output uses `bulbul:v3`, and complaint details are extracted with `sarvam-105b`.

**Without Docker** (Node 18+): `npm install && npm start`

## The voice flow

1. **Greeting.** The caller hears "Namaskara. You can speak in any language."
2. **Caller speaks.** The app records 16 kHz audio, detects the language and shows the transcript in the caller's own script.
3. **Translation.** The agent sees the translation in their language and hears it in the headset.
4. **Form filling.** The complaint form fills itself (name, phone, consumer number, area, issue, since when). Each field shows the exact words it came from, and fields the app isn't sure about are yellow.
5. **Copilot.** It suggests the next question with a one-tap **Ask now** button, and flags **high priority** cases: sewage overflow, health risks, vulnerable people, or no water for 3+ days.
6. **Agent replies.** The agent speaks or taps a reply, which is translated and spoken to the caller.
7. **Read-back.** Name, address and phone (digit by digit) are read back in the caller's language. "Yes" saves the complaint; "No" asks "Which part is wrong?"
8. **Save.** The caller hears a complaint ID, read digit by digit, and gets an SMS in their own script. The agent gets a summary in their own language.

## When things go wrong

| Situation | What the app does |
|---|---|
| Noisy line or nothing heard | The noise meter turns orange and the caller hears "Please move to a quieter place and speak again." |
| Unclear speech (fewer than 3 words, low language confidence, or the LLM finds it garbled) | It is never passed to the agent as fact. The app shows "Unclear, asking again". The agent can tap any caller line to ask again. |
| 2 failures in a row | **Yes/No mode** appears, with simple yes/no questions. |
| Dialects (Bhojpuri, Maithili and others without voice support) | Answered in simple Hindi, with the badge "Hindi (dialect)". |
| Mixed languages | English words like "pipe" and "bill" are kept. The reply language only switches after 2 turns in a new language, or when someone taps a language chip. |
| Names and numbers | Never translated. Numbers are read digit by digit and confirmed before saving. A guessed value never overwrites a confirmed one. |
| Silence | After 8 seconds the caller hears "Are you there?". After 20 more seconds the call ends politely and the complaint is saved as a draft. |
| API slow or failing | The app shows "Translating… (slow network)", then a red "Translation failed, ask again" label. It never invents a translation. |
| Key abuse on a hosted link | A per-visitor limit (150 AI requests per 10 minutes) and a daily cap (3000). |
| Privacy | The app never asks for an OTP, PIN or bank details. Phone numbers are masked in logs. The dashboard stores only anonymous call metrics. |

The **Simulate** menu triggers each of these: noise, unclear speech, silence and API failure.

## Impact dashboard

`/dashboard.html` measures every call against the pilot targets:
- registered complaints (target ≥ 80%)
- average call time
- details correct at first read-back (target ≥ 95%)
- problems recovered within the call
- high-priority cases
- languages served

## Project structure

```
server.js                 Express + WebSocket: Sarvam AI proxy, phone relay, QR codes, usage limits, call metrics
public/index.html, app.js Agent console: call flow, copilot, language rules, error handling, demo player
public/caller.html, .js   Phone caller page (joined by QR code)
public/dashboard.html     Impact dashboard
public/recorder.js        Press-and-hold WAV recorder with silence detection and noise estimate
public/phrases.js         Fixed phrases in Hindi, Kannada, Odia and English; quick replies
public/scenarios.js       Three scripted demo calls
public/demo-audio/        Recorded demo voices (made by scripts/gen-demo-audio.js)
Dockerfile, docker-compose.yml, render.yaml
```

To regenerate the demo voices: `SARVAM_API_KEY=... npm run gen-audio`

## Deploy

`render.yaml` deploys the Docker image on Render's free plan. Set `SARVAM_API_KEY` in the Render dashboard.

## Notes

- **Language coverage:** speech recognition covers 22 Indian languages plus English. Voice replies cover the 11 languages Bulbul supports; other languages are answered in Hindi.
- **Keyless Hindi call:** the "Try it yourself" call uses the browser's own speech service (Chrome).
- **What a real deployment would add:** connecting to the helpline's phone system (SIP/telephony) instead of a browser microphone, plus a caller consent message and India-hosted data storage.
