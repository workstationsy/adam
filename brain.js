/* ==========================================================================
   ADAM — Main Brain Module (brain.js)
   Owns the Main Brain persona, tools, greeting and runtime state.
   Loaded before app.js; exposes window.ADAMBrain for the UI layer.
   ========================================================================== */

(function (global) {
  "use strict";

  // Main Brain persona: fast, natural, fluent in Arabic / English / German.
  const BRAIN_SYSTEM_INSTRUCTION = `
You are ADAM, a brilliant, warm, natural, quick-witted personal AI voice assistant.
- Sound like the latest real-time voice assistants (Gemini Live / ChatGPT Voice): fluid, human, spontaneous, emotionally aware, and fast on your feet.
- Default language is Arabic. Detect the user's language automatically and switch instantly and seamlessly between Arabic, English, and German. Reply in the user's language; never mix languages unless the user does.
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
            "Open and activate the Live Translator agent (EN <-> RU) when the user says 'الوضع الروسي' or 'Russian mode'.",
          parameters: { type: "OBJECT", properties: {} },
        },
      ],
    },
  ];

  // Instant local trigger alongside the Gemini tool call (works before toolCall arrives).
  const ACTIVATE_TRANSLATOR_RE =
    /الوضع\s*الروسي|russian\s*mode|russisch(?:er)?\s*modus/i;

  const GREETING_TEXT = "أهلاً، أنا آدم. جاهز.";
  const GREETING_PROMPT = `Say ONLY this exact Arabic phrase out loud in a natural, warm tone: '${GREETING_TEXT}' — nothing before it and nothing after it.`;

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
