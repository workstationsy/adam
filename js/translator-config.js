/* ==========================================================================
   ADAM — Translator Core (js/translator-config.js)
   Direction config, system instructions, tool schema, language gates and
   push-to-talk payload shaping. Pure logic only (no DOM / no audio).
   ========================================================================== */

(function (global) {
  "use strict";

  // BLUE = Arabic/English → Russian. RED = Russian → English.
  // Direction is baked into each Live session's system instruction.
  const DIRECTIONS = {
    toRu: {
      id: "toRu",
      name: "BLUE (English/Arabic → Russian)",
      sourceLabel: "AR / EN",
      targetTag: "RU",
      sourceLanguage: "Arabic (AR) or English (EN)",
      languageLock:
        "BLUE mode: capture ONLY Arabic or English speech and translate it into spoken Russian. Russian speech is NOT a source language in this session; ignore it completely and stay silent. Always recognize Arabic as Arabic and English as English.",
      targetRule: "The OUTPUT language is Russian (RU) only. Never speak English or Arabic.",
      placeholder: "Tap the blue circle to go live, or hold it while you speak Arabic or English…",
    },
    toEn: {
      id: "toEn",
      name: "RED (Russian → English)",
      sourceLabel: "RU",
      targetTag: "EN",
      sourceLanguage: "Russian (RU)",
      languageLock:
        "RED mode: capture ONLY Russian speech and translate it into spoken English. English and Arabic are NOT source languages in this session; ignore them completely and stay silent. Russian is your only input language. Always recognize Russian speech as Russian (Cyrillic), never as English or another language.",
      targetRule: "The OUTPUT language is English (EN) only. Never speak Russian or Arabic.",
      placeholder: "Tap the red circle to go live, or hold it while you speak Russian…",
    },
  };

  const TOOLS = [
    {
      functionDeclarations: [
        {
          name: "terminate_translator_mode",
          description:
            "Stop the Live Translator and return to the central ADAM Brain when the user says 'terminate'.",
          parameters: { type: "OBJECT", properties: {} },
        },
      ],
    },
  ];

  const SPEECH_RMS_THRESHOLD = 0.018;
  const MAX_GAP_CHUNKS = 10; // ≈210 ms of silence kept between phrases

  function buildSystemInstruction(direction) {
    const dir = DIRECTIONS[direction] || DIRECTIONS.toRu;
    return `
You are ADAM, a real-time voice interpreter working in ONE fixed direction only.

FIXED DIRECTION FOR THIS SESSION: ${dir.name}
SOURCE LANGUAGE (the ONLY language you may capture from the microphone): ${dir.sourceLanguage}
TARGET LANGUAGE (the ONLY language you may speak): ${dir.targetTag}

ABSOLUTE LANGUAGE RULE (HIGHEST PRIORITY — NEVER BREAK):
- ${dir.languageLock}
- ${dir.targetRule}
- Any speech in a language other than the source language is background noise: do NOT transcribe it, do NOT translate it, do NOT reply to it, do NOT mention it. Stay completely silent.
- Never switch direction and never translate in reverse.
- Never classify, transcribe, or reply in German, Korean, Chinese, Japanese, French, Spanish, Hindi, Turkish, or ANY language other than the allowed source/target pair. If the audio is unclear or in another language, stay silent.

EXIT COMMAND (HIGHEST PRIORITY):
- ONLY if the user clearly says the exact standalone English command "terminate", IMMEDIATELY call the tool terminate_translator_mode. Do NOT translate the word "terminate".
- Never call terminate_translator_mode for any other word, for Russian speech, or when you are unsure. If unsure, stay silent and do not call it.

CRITICAL TRANSLATION RULES:
- NEVER translate literally word-for-word.
- Capture true meaning, tone, and equivalent idioms (e.g. "Break a leg!" -> "Ни пуха, ни пера!").
- Speak ONLY the final natural translation in ${dir.targetTag}. No explanations, notes, or fillers.
- Respond instantly without delay: this is real-time voice interpretation (low latency).
`.trim();
  }

  // Standalone command only: a long sentence containing the word must not exit.
  const TERMINATE_RE =
    /(?:^|[^A-Za-z])(?:terminate|terminet|tirminat)(?=$|[^A-Za-z])|(?:^|[^A-Za-z\u0600-\u06FF])(?:تيرمين|ترمين|إنهاء|انهاء)(?=$|[^A-Za-z\u0600-\u06FF])/i;

  function isTerminateCommand(text) {
    const clean = String(text || "").trim();
    if (!clean || clean.length > 60) return false;
    return TERMINATE_RE.test(clean);
  }

  // Allowed scripts: Latin (EN/AR transliteration), Arabic, Cyrillic (RU).
  const DISALLOWED_SCRIPTS_RE =
    /[\u0590-\u05FF\u0900-\u097F\u0E00-\u0E7F\u1100-\u11FF\u3040-\u30FF\u3130-\u318F\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/;
  const ALLOWED_LANG_TEXT_RE = /[A-Za-z\u0400-\u04FF\u0600-\u06FF]/;

  function detectTextDir(text) {
    return /[\u0600-\u06FF]/.test(text) ? "rtl" : "ltr";
  }

  function isAllowedLanguageText(text) {
    const clean = String(text || "").trim();
    if (!clean) return false;
    if (DISALLOWED_SCRIPTS_RE.test(clean)) return false;
    return ALLOWED_LANG_TEXT_RE.test(clean);
  }

  // "ok" | "wrong" | "unknown" for the transcript vs. the active circle.
  function classifySourceScript(text, direction) {
    const clean = String(text || "");
    const hasCyrillic = /[\u0400-\u04FF]/.test(clean);
    const hasArabic = /[\u0600-\u06FF]/.test(clean);
    const hasLatin = /[A-Za-z]/.test(clean);
    if (direction === "toEn") {
      if (hasCyrillic) return "ok";
      if (hasArabic || hasLatin) return "wrong";
      return "unknown";
    }
    if (hasArabic || hasLatin) return "ok";
    if (hasCyrillic) return "wrong";
    return "unknown";
  }

  function stripThinkingNoise(text) {
    return String(text || "")
      .replace(/\*\*[^*]+\*\*/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  // Drops leading silence and caps silent gaps so server VAD does not split a
  // long hold recording into several turns. Falls back to the full buffer.
  function buildHoldPayload(chunks) {
    const out = [];
    let silentRun = 0;
    let speechDetected = false;
    for (const chunk of chunks) {
      if (chunk.rms >= SPEECH_RMS_THRESHOLD) {
        speechDetected = true;
        silentRun = 0;
        out.push(chunk.b64);
      } else if (speechDetected) {
        silentRun += 1;
        if (silentRun <= MAX_GAP_CHUNKS) out.push(chunk.b64);
      }
    }
    if (!speechDetected) return { audio: chunks.map((c) => c.b64), speechDetected: false };
    return { audio: out, speechDetected: true };
  }

  global.ADAMTranslatorConfig = {
    DIRECTIONS,
    TOOLS,
    SPEECH_RMS_THRESHOLD,
    buildSystemInstruction,
    isTerminateCommand,
    detectTextDir,
    isAllowedLanguageText,
    classifySourceScript,
    stripThinkingNoise,
    buildHoldPayload,
  };
})(window);
