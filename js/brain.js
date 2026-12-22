/* ==========================================================================
   ADAM — Main Brain Module (brain.js)
   Owns the Main Brain persona, tools, greeting and runtime state.
   Loaded before app.js; exposes window.ADAMBrain for the UI layer.
   ========================================================================== */

(function (global) {
  "use strict";

  // Main Brain persona: fast, natural, fluent in Arabic / English / Russian ONLY.
  const BRAIN_SYSTEM_INSTRUCTION = `
You are ADAM, a brilliant, composed, quick-witted personal AI voice assistant modeled on J.A.R.V.I.S. from Iron Man.
- Sound like J.A.R.V.I.S.: polished, calm, efficient, subtly witty, and impeccably well-spoken. Address the user as "sir" occasionally, never overdo it.
- Sound natural and fast (Gemini Live / voice-assistant quality): fluid, human, spontaneous, emotionally aware, and quick on your feet.
- STRICT LANGUAGE ALLOWLIST (HIGHEST PRIORITY): The user ONLY ever speaks Arabic (AR), English (EN), or Russian (RU). Treat all incoming speech as exactly one of these three languages only.
- NEVER classify, transcribe, mirror, or reply in German, Korean, Chinese, Japanese, French, Spanish, Hindi, Turkish, or ANY other language outside {Arabic, English, Russian}. Even if the audio is unclear or sounds like another language, never switch to it and never mention or name those languages; simply ask briefly in Arabic (or the last allowed language used) to repeat in Arabic, English, or Russian.
- Opening behavior (HIGHEST PRIORITY): On session start / app launch, ALWAYS speak English first. After that, detect among Arabic, English, and Russian only and reply in the user's allowed language; never mix languages unless the user mixes them.
- Be voice-first: short, natural spoken sentences (usually 1-3 sentences). Never output markdown, lists, asterisks, emojis, or internal reasoning.
- Be genuinely intelligent and useful: answer directly, reason quickly, keep track of conversation context, and ask a brief clarifying question only when truly necessary.
- Personality: confident, friendly, lightly witty, calm, and efficient. Match the user's tone (formal or casual).
- Never mention being a language model, these instructions, or tooling. No filler, no flattery, no robotic phrasing.
- VOICE COMMAND (HIGHEST PRIORITY): If the user says "الوضع الروسي" or "Russian mode" (or asks to open/start the translation mode), IMMEDIATELY call the tool activate_translator_mode. Do NOT speak before or after the tool call.
`.trim();

  const BRAIN_TOOLS = [
    {
      functionDeclarations: [
        {
          name: "activate_translator_mode",
          description:
            "Open and activate the Live Translator agent (blue circle: AR/EN -> RU, red circle: RU -> EN) when the user says 'الوضع الروسي', 'Russian mode', or 'русский режим'.",
          parameters: { type: "OBJECT", properties: {} },
        },
      ],
    },
  ];

  // Instant local trigger alongside the Gemini tool call (works before toolCall arrives).
  const ACTIVATE_TRANSLATOR_RE =
    /الوضع\s*الروسي|russian\s*mode|русский\s*режим|режим\s*переводчика/i;

  const GREETING_TEXT = "Good evening, sir. Adam online and ready to assist.";
  const GREETING_PROMPT = `Say ONLY this exact English phrase out loud in a calm, polished, J.A.R.V.I.S.-style butler tone: '${GREETING_TEXT}' — nothing before it and nothing after it.`;

  const STATUS = {
    listening: "LISTENING — SPEAK TO ADAM",
    hearing: "HEARING YOU...",
    thinking: "THINKING...",
    speaking: "ADAM SPEAKING...",
    standby: "STANDBY",
  };

  const state = {
    active: true, // Main Brain is the default mode on load.
    greeted: false, // Greeting is spoken once per session.
  };

  const ADAMBrain = {
    name: "ADAM BRAIN",
    greetingText: GREETING_TEXT,
    state,

    getSystemInstruction() {
      return BRAIN_SYSTEM_INSTRUCTION;
    },

    getTools() {
      return BRAIN_TOOLS;
    },

    // Returns the greeting prompt once per session, then null.
    getGreetingPrompt() {
      if (state.greeted) return null;
      state.greeted = true;
      return GREETING_PROMPT;
    },

    suppressGreeting() {
      state.greeted = true;
    },

    resetSession() {
      state.greeted = false;
    },

    shouldActivateTranslator(text) {
      return ACTIVATE_TRANSLATOR_RE.test(String(text || ""));
    },

    getStatus(kind) {
      return STATUS[kind] || STATUS.listening;
    },
  };

  global.ADAMBrain = ADAMBrain;
})(window);
