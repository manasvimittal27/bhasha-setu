# Bhasha Setu: live voice translator for Indian helpline calls

Bhasha Setu ("language bridge") lets a helpline agent understand any caller, whatever language they speak. The caller speaks in their own language. The agent hears and reads it in theirs, replies by voice or with quick replies, and the caller hears that reply in their own language. Complaint details are filled in automatically, read back to the caller to confirm, and saved with a complaint number that the caller receives by SMS in their own script.

**The problem:** India's public helplines usually support only English, Hindi and the state language. An Odia-speaking worker in Bengaluru or a Bhojpuri-speaking rider in Pune often can't get a simple complaint registered.

## Run it (one command)

```bash
docker compose up --build
# or
docker build -t bhasha-setu . && docker run -p 3000:3000 bhasha-setu
```

Then open **http://localhost:3000** in Chrome.

The app needs **no secret keys**. Without a key it starts in **Demo mode**, with three scripted calls that show the whole flow.

**Without Docker** (Node 18+): `npm install && npm start`

### Live mode (optional, real voice)

Live mode uses Sarvam AI for speech recognition, translation and voice output. To turn it on:

```bash
docker run -p 3000:3000 -e SARVAM_API_KEY=your_key bhasha-setu
```

You can get a free key at https://dashboard.sarvam.ai. Your browser will ask for microphone access.

## How to use it

**Demo mode:**
1. Pick a demo call from the top bar and click **Start call**.
2. Press the big mic button on the phone. Each press plays the caller's next line, which is translated live on the agent console, and the complaint form fills itself.
3. Use the **quick replies** to answer the caller. The caller sees each reply in their own language.
4. Click **Read back & confirm**, then press the caller's mic once more. The caller says "yes" and the complaint is saved.
5. Use **Simulate** to trigger each failure case.

The three demo calls are:
- Odia caller, no water for 3 days, Kannada agent
- Hindi-English caller on a noisy street, leaking pipe, Hindi agent (the first try fails because of noise)
- Bhojpuri caller, bill too high, Hindi agent (shown as "Hindi (dialect)")

**Live mode:** hold the caller's mic button and speak in any supported language. Release it, or simply stop talking (it auto-stops after 1.5 seconds of silence, or at 20 seconds). The agent can reply by holding **Hold to reply** and speaking in Kannada, Hindi or English.

## The voice flow

1. **Greeting.** The caller hears "Namaskara. You can speak in any language." (shown in Kannada, Hindi and English).
2. **Caller speaks.** The app records 16 kHz WAV and sends it to Sarvam speech-to-text (`saaras:v3`), which detects the language automatically.
3. **Transcript and translation.** The transcript appears in the caller's script, and the detected language is shown as a badge. The app translates it into the agent's language (Sarvam `/translate`, keeping numbers as digits) and speaks it in the agent's headset.
4. **Form filling.** An LLM (Sarvam chat completions) pulls out the name, phone, consumer number, area, issue and since-when. Each field shows the exact words it came from. Fields the app isn't sure about are **yellow**.
5. **Agent replies.** The agent speaks or taps a quick reply. The reply is translated and spoken to the caller (Sarvam `bulbul:v3`), with captions.
6. **Read-back.** Name, address and phone (digit by digit) are read back in the caller's language. "Yes" saves the complaint; "No" asks "Which part is wrong?"
7. **Save.** The app creates a complaint ID like `BWS-2026-000123` and reads it to the caller digit by digit. It shows an SMS preview in the caller's script and a 3-line summary in the agent's language.

## When things go wrong

| Situation | What the app does |
|---|---|
| Noisy line or nothing heard | The noise meter turns orange and the caller hears "Please move to a quieter place and speak again." |
| Unclear speech (fewer than 3 words, low language confidence, or the LLM marks it unclear) | It is never passed to the agent as fact. The app shows "Unclear, asking again" and asks the caller to repeat. The agent can tap any caller line to ask again. |
| 2 failures in a row | A **Yes/No mode** appears, with simple yes/no questions. |
| Dialects (Bhojpuri, Maithili and others without voice support) | Answered in simple Hindi, with the badge "Hindi (dialect)". The agent can set this manually. |
| Mixed languages | English words like "pipe" and "bill" are kept. The reply language only switches after 2 turns in a new language, or when someone taps a language chip. |
| Names and numbers | Never translated. Numbers are read digit by digit and must be confirmed before saving. |
| Wrong language detected | The agent can override it from a dropdown, and the caller can tap a language chip on the phone. |
| Silence | After 8 seconds the caller hears "Are you there?". After 20 more seconds the call ends politely and the complaint is saved as a draft. |
| API slow or failing | The app shows "Translating… (slow network)" after 5 seconds. On failure it shows a red "Translation failed, ask again" label. It never invents a translation. |
| Safety | The app never asks for an OTP, PIN or bank details. Phone numbers are masked in server logs, and the API key stays on the server. |

## Project structure

```
server.js            Express server, Sarvam AI proxy (STT, translate, TTS, extraction), demo fallback
public/index.html    Single screen: caller phone + agent console
public/app.js        Call flow, language rules, error handling, demo player
public/recorder.js   Press-and-hold WAV recorder with silence detection and noise estimate
public/phrases.js    Fixed phrases in Hindi, Kannada, Odia and English; quick replies
public/scenarios.js  Three scripted demo calls
Dockerfile           One-command start, no secrets needed
```

## Notes

- **Language coverage:** speech recognition covers 22 Indian languages plus English. Voice replies cover the 11 languages Bulbul supports. Other languages are answered in Hindi.
- **Demo text:** the demo calls are scripted and illustrative. In Demo mode there is no audio, so the "speaking" indicator stands in for voice output.
- **What a real deployment would add:** connecting to the helpline's phone system (SIP/telephony) instead of a browser microphone, plus a caller consent message and India-hosted data storage.
