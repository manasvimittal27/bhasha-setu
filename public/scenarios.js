// Demo mode: three scripted calls so the prototype works without any API key.
// Each caller turn has the original words (caller's script), the translation the
// agent sees, an English gloss, and the complaint fields it contains.

const SCENARIOS = [
  {
    id: "odia-nowater",
    title: "1. Odia caller · no water for 3 days · Kannada agent",
    callerLang: "od-IN",
    agentLang: "kn-IN",
    dialect: null,
    demoId: "BWS-2026-104233",
    turns: [
      {
        orig: "ନମସ୍କାର, ତିନି ଦିନ ହେଲା ଆମ ଘରେ ପାଣି ଆସୁନି।",
        agent: "ನಮಸ್ಕಾರ, ಮೂರು ದಿನಗಳಿಂದ ನಮ್ಮ ಮನೆಗೆ ನೀರು ಬರುತ್ತಿಲ್ಲ.",
        en: "Hello, for three days no water has come to our house.",
        fields: {
          issue: { value: "No water", quote: "ପାଣି ଆସୁନି", confident: true },
          since: { value: "3 days", native: "ତିନି ଦିନ", quote: "ତିନି ଦିନ ହେଲା", confident: true },
        },
        urgency: { level: "High", reason: "No water for 3+ days" },
      },
      {
        orig: "ମୋ ନାଁ ରମେଶ ବେହେରା। ବୋମ୍ମନହଲ୍ଲି, ଗଣେଶ ମନ୍ଦିର ପାଖରେ ରହୁଛି।",
        agent: "ನನ್ನ ಹೆಸರು ರಮೇಶ್ ಬೆಹೆರಾ. ಬೊಮ್ಮನಹಳ್ಳಿಯಲ್ಲಿ, ಗಣೇಶ ದೇವಸ್ಥಾನದ ಹತ್ತಿರ ವಾಸವಾಗಿದ್ದೇನೆ.",
        en: "My name is Ramesh Behera. I live in Bommanahalli, near the Ganesh temple.",
        fields: {
          name: { value: "Ramesh Behera", native: "ରମେଶ ବେହେରା", quote: "ମୋ ନାଁ ରମେଶ ବେହେରା", confident: true },
          area: { value: "Bommanahalli, near Ganesh temple", native: "ବୋମ୍ମନହଲ୍ଲି, ଗଣେଶ ମନ୍ଦିର ପାଖରେ", quote: "ବୋମ୍ମନହଲ୍ଲି, ଗଣେଶ ମନ୍ଦିର ପାଖରେ", confident: true },
        },
      },
      {
        orig: "ମୋ ଫୋନ୍ ନମ୍ବର 98450 12345।",
        agent: "ನನ್ನ ಫೋನ್ ನಂಬರ್ 98450 12345.",
        en: "My phone number is 98450 12345.",
        fields: { phone: { value: "9845012345", quote: "98450 12345", confident: true } },
      },
      {
        orig: "ମୋ ପାଖରେ ବିଲ୍ ନାହିଁ, ନମ୍ବର ଜଣା ନାହିଁ।",
        agent: "ನನ್ನ ಬಳಿ ಬಿಲ್ ಇಲ್ಲ, ನಂಬರ್ ಗೊತ್ತಿಲ್ಲ.",
        en: "I don't have the bill, I don't know the number.",
        fields: { consumer: { value: "Not known (no bill)", quote: "ନମ୍ବର ଜଣା ନାହିଁ", confident: false } },
      },
    ],
    confirmYes: { orig: "ହଁ, ଠିକ୍ ଅଛି।", agent: "ಹೌದು, ಸರಿ ಇದೆ.", en: "Yes, it is correct." },
    unclear: { orig: "...ପାଣି... ସେଠି... (ଅସ୍ପଷ୍ଟ)", agent: "(ಅಸ್ಪಷ್ಟ)", en: "(unclear)" },
  },
  {
    id: "hinglish-leak",
    title: "2. Hindi-English caller · traffic noise · leaking pipe · Hindi agent",
    callerLang: "hi-IN",
    agentLang: "hi-IN",
    dialect: null,
    demoId: "BWS-2026-104871",
    noisyFirstTurn: true,
    turns: [
      {
        orig: "भैया, हमारी गली में main pipe leak हो रहा है, सुबह से road पे पानी बह रहा है।",
        agent: "भैया, हमारी गली में मुख्य पाइप लीक हो रहा है, सुबह से सड़क पर पानी बह रहा है।",
        en: "Brother, the main pipe in our lane is leaking, water has been flowing on the road since morning.",
        fields: {
          issue: { value: "Leakage", quote: "main pipe leak हो रहा है", confident: true },
          since: { value: "since this morning", native: "सुबह से", quote: "सुबह से", confident: true },
        },
      },
      {
        orig: "मेरा नाम सुनील यादव है। HSR Layout, Sector 2 में, BDA complex के पास।",
        agent: "मेरा नाम सुनील यादव है। एचएसआर लेआउट, सेक्टर 2 में, बीडीए कॉम्प्लेक्स के पास।",
        en: "My name is Sunil Yadav. In HSR Layout, Sector 2, near the BDA complex.",
        fields: {
          name: { value: "Sunil Yadav", native: "सुनील यादव", quote: "मेरा नाम सुनील यादव है", confident: true },
          area: { value: "HSR Layout Sector 2, near BDA complex", native: "HSR Layout, Sector 2, BDA complex के पास", quote: "HSR Layout, Sector 2 में, BDA complex के पास", confident: true },
        },
      },
      {
        orig: "मेरा number 99001 23456 है, और consumer number W1-224517 है।",
        agent: "मेरा नंबर 99001 23456 है, और कंज़्यूमर नंबर W1-224517 है।",
        en: "My number is 99001 23456, and the consumer number is W1-224517.",
        fields: {
          phone: { value: "9900123456", quote: "99001 23456", confident: true },
          consumer: { value: "W1-224517", quote: "W1-224517", confident: true },
        },
      },
    ],
    confirmYes: { orig: "हाँ, सही है।", agent: "हाँ, सही है।", en: "Yes, it is correct." },
    unclear: { orig: "...पानी... उधर... (अस्पष्ट)", agent: "(अस्पष्ट)", en: "(unclear)" },
  },
  {
    id: "bhojpuri-bill",
    title: "3. Bhojpuri caller · bill too high · Hindi agent",
    callerLang: "hi-IN",
    agentLang: "hi-IN",
    dialect: "Bhojpuri",
    demoId: "BWS-2026-105102",
    turns: [
      {
        orig: "हमार पानी के बिल एह महीना तीन हजार आ गइल बा, पहिले तीन सौ आवत रहे।",
        agent: "मेरा पानी का बिल इस महीने तीन हज़ार आ गया है, पहले तीन सौ आता था।",
        en: "My water bill came to three thousand this month, earlier it used to be three hundred.",
        fields: {
          issue: { value: "Bill problem", quote: "बिल एह महीना तीन हजार आ गइल बा", confident: true },
          since: { value: "this month", native: "एह महीना", quote: "एह महीना", confident: true },
        },
      },
      {
        orig: "हमार नाम राजकुमार साह बा। येलहंका न्यू टाउन में, बस स्टैंड के लगे रहिला।",
        agent: "मेरा नाम राजकुमार साह है। येलहंका न्यू टाउन में, बस स्टैंड के पास रहता हूँ।",
        en: "My name is Rajkumar Sah. I live in Yelahanka New Town, near the bus stand.",
        fields: {
          name: { value: "Rajkumar Sah", native: "राजकुमार साह", quote: "हमार नाम राजकुमार साह बा", confident: true },
          area: { value: "Yelahanka New Town, near bus stand", native: "येलहंका न्यू टाउन, बस स्टैंड के पास", quote: "येलहंका न्यू टाउन में, बस स्टैंड के लगे", confident: true },
        },
      },
      {
        orig: "नंबर 97401 55678 बा। बिल पर Y2-778134 लिखल बा।",
        agent: "नंबर 97401 55678 है। बिल पर Y2-778134 लिखा है।",
        en: "The number is 97401 55678. Y2-778134 is written on the bill.",
        fields: {
          phone: { value: "9740155678", quote: "97401 55678", confident: true },
          consumer: { value: "Y2-778134", quote: "Y2-778134", confident: true },
        },
      },
    ],
    confirmYes: { orig: "हँ, ठीक बा।", agent: "हाँ, ठीक है।", en: "Yes, it is fine." },
    unclear: { orig: "...बिल... ओहिजा... (अस्पष्ट)", agent: "(अस्पष्ट)", en: "(unclear)" },
  },
];
