// Fixed system phrases. Hindi, Kannada, Odia and English are written here so the
// most common lines never depend on machine translation. Other languages are
// translated from English at runtime (live mode only).

const LANGS = {
  "as-IN": "Assamese", "bn-IN": "Bengali", "brx-IN": "Bodo", "doi-IN": "Dogri", "en-IN": "English",
  "gu-IN": "Gujarati", "hi-IN": "Hindi", "kn-IN": "Kannada", "kok-IN": "Konkani", "ks-IN": "Kashmiri",
  "mai-IN": "Maithili", "ml-IN": "Malayalam", "mni-IN": "Manipuri", "mr-IN": "Marathi", "ne-IN": "Nepali",
  "od-IN": "Odia", "pa-IN": "Punjabi", "sa-IN": "Sanskrit", "sat-IN": "Santali", "sd-IN": "Sindhi",
  "ta-IN": "Tamil", "te-IN": "Telugu", "ur-IN": "Urdu",
};

// Bulbul text-to-speech languages. A caller detected in any other language is
// answered in the closest one (Hindi), shown as "Hindi (dialect)".
const TTS_LANGS = new Set(["bn-IN", "en-IN", "gu-IN", "hi-IN", "kn-IN", "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN"]);

const ISSUE_TYPES = ["No water", "Leakage", "Dirty water", "Bill problem", "Other"];
const ISSUE_LABELS = {
  "No water": { "hi-IN": "पानी नहीं आ रहा", "kn-IN": "ನೀರು ಬರುತ್ತಿಲ್ಲ", "od-IN": "ପାଣି ଆସୁନି" },
  "Leakage": { "hi-IN": "पाइप लीक", "kn-IN": "ಪೈಪ್ ಸೋರಿಕೆ", "od-IN": "ପାଇପ୍ ଲିକ୍" },
  "Dirty water": { "hi-IN": "गंदा पानी", "kn-IN": "ಕೊಳಕು ನೀರು", "od-IN": "ମଇଳା ପାଣି" },
  "Bill problem": { "hi-IN": "बिल की समस्या", "kn-IN": "ಬಿಲ್ ಸಮಸ್ಯೆ", "od-IN": "ବିଲ୍ ସମସ୍ୟା" },
  "Other": { "hi-IN": "अन्य समस्या", "kn-IN": "ಇತರೆ ಸಮಸ್ಯೆ", "od-IN": "ଅନ୍ୟ ସମସ୍ୟା" },
};

const GREETING_SPOKEN = "Namaskara. Namaste. You can speak in any language.";
const GREETING_LINES = [
  "ನಮಸ್ಕಾರ. ನೀವು ಯಾವುದೇ ಭಾಷೆಯಲ್ಲಿ ಮಾತನಾಡಬಹುದು.",
  "नमस्कार। आप किसी भी भाषा में बोल सकते हैं।",
  "Namaskara. You can speak in any language.",
];

const PHRASES = {
  noise: {
    "en-IN": "Sorry, I could not hear clearly. Please move to a quieter place and speak again.",
    "hi-IN": "माफ़ कीजिए, मैं साफ़ नहीं सुन पाया। कृपया किसी शांत जगह पर जाकर फिर से बोलिए।",
    "kn-IN": "ಕ್ಷಮಿಸಿ, ಸ್ಪಷ್ಟವಾಗಿ ಕೇಳಿಸಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಶಾಂತವಾದ ಜಾಗಕ್ಕೆ ಹೋಗಿ ಮತ್ತೆ ಮಾತನಾಡಿ.",
    "od-IN": "କ୍ଷମା କରିବେ, ମୁଁ ସ୍ପଷ୍ଟ ଶୁଣିପାରିଲି ନାହିଁ। ଦୟାକରି ଶାନ୍ତ ଜାଗାକୁ ଯାଇ ପୁଣି କୁହନ୍ତୁ।",
  },
  unclear: {
    "en-IN": "Sorry, I did not understand. Could you please say that again?",
    "hi-IN": "माफ़ कीजिए, मैं समझ नहीं पाया। क्या आप फिर से बोल सकते हैं?",
    "kn-IN": "ಕ್ಷಮಿಸಿ, ಅರ್ಥವಾಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೊಮ್ಮೆ ಹೇಳುತ್ತೀರಾ?",
    "od-IN": "କ୍ଷମା କରିବେ, ମୁଁ ବୁଝିପାରିଲି ନାହିଁ। ଦୟାକରି ପୁଣି ଥରେ କହିବେ କି?",
  },
  areYouThere: {
    "en-IN": "Are you there? Please say something.",
    "hi-IN": "क्या आप लाइन पर हैं? कृपया कुछ बोलिए।",
    "kn-IN": "ನೀವು ಲೈನ್‌ನಲ್ಲಿದ್ದೀರಾ? ದಯವಿಟ್ಟು ಏನಾದರೂ ಮಾತನಾಡಿ.",
    "od-IN": "ଆପଣ ଲାଇନରେ ଅଛନ୍ତି କି? ଦୟାକରି କିଛି କୁହନ୍ତୁ।",
  },
  silenceEnd: {
    "en-IN": "We could not hear you, so we are ending the call. Your complaint is saved as a draft. Please call again. Thank you.",
    "hi-IN": "हम आपको सुन नहीं पाए, इसलिए कॉल समाप्त कर रहे हैं। आपकी शिकायत ड्राफ़्ट में सेव है। कृपया दोबारा कॉल करें। धन्यवाद।",
    "kn-IN": "ನಿಮ್ಮ ಧ್ವನಿ ಕೇಳಿಸಲಿಲ್ಲ, ಆದ್ದರಿಂದ ಕರೆ ಮುಗಿಸುತ್ತಿದ್ದೇವೆ. ನಿಮ್ಮ ದೂರು ಡ್ರಾಫ್ಟ್ ಆಗಿ ಉಳಿಸಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಮತ್ತೆ ಕರೆ ಮಾಡಿ. ಧನ್ಯವಾದ.",
    "od-IN": "ଆମେ ଆପଣଙ୍କୁ ଶୁଣିପାରିଲୁ ନାହିଁ, ତେଣୁ କଲ୍ ଶେଷ କରୁଛୁ। ଆପଣଙ୍କ ଅଭିଯୋଗ ଡ୍ରାଫ୍ଟ ଭାବେ ସେଭ୍ ହୋଇଛି। ଦୟାକରି ପୁଣି କଲ୍ କରନ୍ତୁ। ଧନ୍ୟବାଦ।",
  },
  whichWrong: {
    "en-IN": "Which part is wrong? Please tell me again.",
    "hi-IN": "कौन सी बात गलत है? कृपया फिर से बताइए।",
    "kn-IN": "ಯಾವ ಭಾಗ ತಪ್ಪಾಗಿದೆ? ದಯವಿಟ್ಟು ಮತ್ತೆ ತಿಳಿಸಿ.",
    "od-IN": "କେଉଁ କଥା ଭୁଲ୍ ଅଛି? ଦୟାକରି ପୁଣି କୁହନ୍ତୁ।",
  },
  readBack: {
    "en-IN": "Please confirm. Name: {name}. Address: {area}. Phone number: {phone}. Is this correct? Please say yes or no.",
    "hi-IN": "कृपया पुष्टि करें। नाम: {name}। पता: {area}। फ़ोन नंबर: {phone}। क्या यह सही है? कृपया हाँ या ना बोलिए।",
    "kn-IN": "ದಯವಿಟ್ಟು ಖಚಿತಪಡಿಸಿ. ಹೆಸರು: {name}. ವಿಳಾಸ: {area}. ಫೋನ್ ನಂಬರ್: {phone}. ಇದು ಸರಿಯೇ? ದಯವಿಟ್ಟು ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ಹೇಳಿ.",
    "od-IN": "ଦୟାକରି ନିଶ୍ଚିତ କରନ୍ତୁ। ନାଁ: {name}। ଠିକଣା: {area}। ଫୋନ୍ ନମ୍ବର: {phone}। ଏହା ଠିକ୍ କି? ଦୟାକରି ହଁ କିମ୍ବା ନା କୁହନ୍ତୁ।",
  },
  complaintId: {
    "en-IN": "Thank you. Your complaint is registered. Your complaint number is {idSpoken}. You will also get it by SMS.",
    "hi-IN": "धन्यवाद। आपकी शिकायत दर्ज हो गई है। आपका शिकायत नंबर है {idSpoken}। यह आपको SMS से भी मिलेगा।",
    "kn-IN": "ಧನ್ಯವಾದ. ನಿಮ್ಮ ದೂರು ದಾಖಲಾಗಿದೆ. ನಿಮ್ಮ ದೂರು ಸಂಖ್ಯೆ {idSpoken}. ಇದನ್ನು SMS ಮೂಲಕವೂ ಕಳುಹಿಸಲಾಗುತ್ತದೆ.",
    "od-IN": "ଧନ୍ୟବାଦ। ଆପଣଙ୍କ ଅଭିଯୋଗ ପଞ୍ଜିକୃତ ହୋଇଛି। ଆପଣଙ୍କ ଅଭିଯୋଗ ନମ୍ବର {idSpoken}। ଏହା SMS ରେ ମଧ୍ୟ ପାଇବେ।",
  },
  sms: {
    "en-IN": "BWSSB: Complaint {id} registered. Issue: {issue}. Address: {area}. An engineer will visit within 48 hours.",
    "hi-IN": "BWSSB: शिकायत {id} दर्ज। समस्या: {issue}। पता: {area}। 48 घंटे के अंदर इंजीनियर आएँगे।",
    "kn-IN": "BWSSB: ದೂರು {id} ದಾಖಲಾಗಿದೆ. ಸಮಸ್ಯೆ: {issue}. ವಿಳಾಸ: {area}. 48 ಗಂಟೆಗಳ ಒಳಗೆ ಎಂಜಿನಿಯರ್ ಬರುತ್ತಾರೆ.",
    "od-IN": "BWSSB: ଅଭିଯୋଗ {id} ପଞ୍ଜିକୃତ। ସମସ୍ୟା: {issue}। ଠିକଣା: {area}। 48 ଘଣ୍ଟା ଭିତରେ ଇଞ୍ଜିନିୟର ଆସିବେ।",
  },
};

// Summary shown to the agent after saving, in the agent's language.
const SUMMARY = {
  "en-IN": ["Caller: {name}, phone {phone} ({lang}).", "Issue: {issue} since {since}, at {area}.", "Complaint {id} saved. Caller confirmed the details."],
  "hi-IN": ["कॉलर: {name}, फ़ोन {phone} ({lang})।", "समस्या: {issue}, {since} से, पता: {area}।", "शिकायत {id} सेव। कॉलर ने विवरण की पुष्टि की।"],
  "kn-IN": ["ಕರೆ ಮಾಡಿದವರು: {name}, ಫೋನ್ {phone} ({lang}).", "ಸಮಸ್ಯೆ: {issue}, {since} ರಿಂದ, ವಿಳಾಸ: {area}.", "ದೂರು {id} ಉಳಿಸಲಾಗಿದೆ. ಕರೆ ಮಾಡಿದವರು ವಿವರಗಳನ್ನು ಖಚಿತಪಡಿಸಿದ್ದಾರೆ."],
};

// Agent quick replies. label = what the agent sees, text = what is sent.
const CHIPS = [
  { id: "problem", label: "Ask the problem", text: {
    "en-IN": "Please tell me your problem.",
    "hi-IN": "कृपया अपनी समस्या बताइए।",
    "kn-IN": "ದಯವಿಟ್ಟು ನಿಮ್ಮ ಸಮಸ್ಯೆ ತಿಳಿಸಿ.",
    "od-IN": "ଦୟାକରି ଆପଣଙ୍କ ସମସ୍ୟା କୁହନ୍ତୁ।" } },
  { id: "address", label: "Ask name & address", text: {
    "en-IN": "Please tell your name and address.",
    "hi-IN": "कृपया अपना नाम और पता बताइए।",
    "kn-IN": "ದಯವಿಟ್ಟು ನಿಮ್ಮ ಹೆಸರು ಮತ್ತು ವಿಳಾಸ ತಿಳಿಸಿ.",
    "od-IN": "ଦୟାକରି ଆପଣଙ୍କ ନାଁ ଓ ଠିକଣା କୁହନ୍ତୁ।" } },
  { id: "phone", label: "Ask phone number", text: {
    "en-IN": "Please tell your phone number.",
    "hi-IN": "कृपया अपना फ़ोन नंबर बताइए।",
    "kn-IN": "ದಯವಿಟ್ಟು ನಿಮ್ಮ ಫೋನ್ ನಂಬರ್ ತಿಳಿಸಿ.",
    "od-IN": "ଦୟାକରି ଆପଣଙ୍କ ଫୋନ୍ ନମ୍ବର କୁହନ୍ତୁ।" } },
  { id: "consumer", label: "Ask consumer number", text: {
    "en-IN": "Please tell the consumer number written on your bill.",
    "hi-IN": "कृपया बिल पर लिखा कंज़्यूमर नंबर बताइए।",
    "kn-IN": "ದಯವಿಟ್ಟು ಬಿಲ್‌ನಲ್ಲಿರುವ ಗ್ರಾಹಕ ಸಂಖ್ಯೆ ತಿಳಿಸಿ.",
    "od-IN": "ଦୟାକରି ବିଲ୍‌ରେ ଲେଖାଥିବା କନଜ୍ୟୁମର ନମ୍ବର କୁହନ୍ତୁ।" } },
  { id: "engineer", label: "Engineer within 48 hours", text: {
    "en-IN": "An engineer will visit within 48 hours.",
    "hi-IN": "48 घंटे के अंदर इंजीनियर आएँगे।",
    "kn-IN": "48 ಗಂಟೆಗಳ ಒಳಗೆ ಎಂಜಿನಿಯರ್ ಬರುತ್ತಾರೆ.",
    "od-IN": "48 ଘଣ୍ଟା ଭିତରେ ଇଞ୍ଜିନିୟର ଆସିବେ।" } },
];

// Simple yes/no questions used when the caller keeps failing to be understood.
const YESNO_CHIPS = [
  { id: "yn-nowater", label: "No water? (yes/no)", text: {
    "en-IN": "Is there no water supply? Please say yes or no.",
    "hi-IN": "क्या पानी नहीं आ रहा है? हाँ या ना बोलिए।",
    "kn-IN": "ನೀರು ಬರುತ್ತಿಲ್ಲವೇ? ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ಹೇಳಿ.",
    "od-IN": "ପାଣି ଆସୁନି କି? ହଁ କିମ୍ବା ନା କୁହନ୍ତୁ।" } },
  { id: "yn-leak", label: "Leakage? (yes/no)", text: {
    "en-IN": "Is water leaking from a pipe? Please say yes or no.",
    "hi-IN": "क्या पाइप से पानी लीक हो रहा है? हाँ या ना बोलिए।",
    "kn-IN": "ಪೈಪ್‌ನಿಂದ ನೀರು ಸೋರುತ್ತಿದೆಯೇ? ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ಹೇಳಿ.",
    "od-IN": "ପାଇପ୍‌ରୁ ପାଣି ଲିକ୍ ହେଉଛି କି? ହଁ କିମ୍ବା ନା କୁହନ୍ତୁ।" } },
  { id: "yn-bill", label: "Bill problem? (yes/no)", text: {
    "en-IN": "Is it a problem with your bill? Please say yes or no.",
    "hi-IN": "क्या बिल में समस्या है? हाँ या ना बोलिए।",
    "kn-IN": "ಬಿಲ್‌ನಲ್ಲಿ ಸಮಸ್ಯೆ ಇದೆಯೇ? ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ಹೇಳಿ.",
    "od-IN": "ବିଲ୍‌ରେ ସମସ୍ୟା ଅଛି କି? ହଁ କିମ୍ବା ନା କୁହନ୍ତୁ।" } },
];

const YES_WORDS = /\b(yes|yeah|yep|correct|right|ok|okay|sure|haan|ha|han|ho)\b|हाँ|हां|हँ|ठीक|सही|ହଁ|ଠିକ୍|ಹೌದು|ಸರಿ|হ্যাঁ|ঠিক|ஆமா|ஆம்|சரி|అవును|సరే|हो/i;
const NO_WORDS = /\b(no|nope|wrong|not correct|incorrect|nahi|nahin)\b|नहीं|ना(?=[\s।,.!?]|$)|गलत|ନା(?=[\s।,.!?]|$)|ଭୁଲ୍|ಇಲ್ಲ|ತಪ್ಪು|না(?=[\s।,.!?]|$)|ভুল|இல்லை|తప్పు|కాదు/i;
