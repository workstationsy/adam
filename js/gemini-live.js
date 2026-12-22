/* ==========================================================================
   ADAM — Gemini Live API WebSocket Client (Zero-Build Browser Module)
   Handles bidirectional real-time audio streaming (16kHz PCM in / 24kHz PCM out)
   with Smart Turn-Taking (automaticActivityDetection).
   ========================================================================== */

(function (global) {
  "use strict";

  const WS_ENDPOINT =
    "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

  class GeminiLiveClient {
    constructor(options = {}) {
      this.apiKey = (options.apiKey || "").trim();
      this.model = (options.model || "models/gemini-2.5-flash-native-audio-preview-12-2025").trim();
      this.systemInstruction = options.systemInstruction || "";
      this.tools = Array.isArray(options.tools) ? options.tools : null;
      this.silenceDurationMs = Number(options.silenceDurationMs) || 550;
      this.voiceName = options.voiceName || "Aoede";
      this.thinkingBudget = Number.isFinite(Number(options.thinkingBudget)) ? Number(options.thinkingBudget) : null;
      this.supportsThinking = this._detectThinkingSupport();

      // Callbacks
      this.onOpen = options.onOpen || (() => {});
      this.onSetupComplete = options.onSetupComplete || (() => {});
      this.onInputTranscript = options.onInputTranscript || (() => {});
      this.onOutputTranscript = options.onOutputTranscript || (() => {});
      this.onAudioChunk = options.onAudioChunk || (() => {});
      this.onToolCall = options.onToolCall || (() => {});
      this.onTurnComplete = options.onTurnComplete || (() => {});
      this.onInterrupted = options.onInterrupted || (() => {});
      this.onError = options.onError || (() => {});
      this.onClose = options.onClose || (() => {});

      this.ws = null;
      this.isReady = false;
      this._manualClose = false;

      // Flag to only attempt one thinking-config retry fallback
      this._thinkingRetryAttempted = false;
    }

    // Only models known to accept thinkingConfig in setup will receive it.
    _detectThinkingSupport() {
      const lowered = this.model.toLowerCase();
      return (
        lowered.includes("gemini-2.5") ||
        lowered.includes("gemini-2.6") ||
        lowered.includes("gemini-live-1")
      );
    }

    connect() {
      if (!this.apiKey) {
        this.onError(new Error("Missing Google AI Studio API Key."));
        return;
      }

      this._manualClose = false;
      this.isReady = false;

      const normalizedModel = this.model.startsWith("models/")
        ? this.model
        : `models/${this.model}`;

      const url = `${WS_ENDPOINT}?key=${encodeURIComponent(this.apiKey)}`;
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.addEventListener("open", () => {
        // A newer socket may have replaced this one while it was connecting.
        if (this.ws !== ws) {
          try {
            ws.close(1000, "Superseded session");
          } catch (_) {
            // ignore close races
          }
          return;
        }
        console.info("[ADAM GeminiLive] WebSocket opened, sending setup for model:", normalizedModel);
        this.onOpen();

        // NOTE: The Live API wire schema puts realtimeInputConfig and the
        // transcription configs at the top level of `setup`, NOT inside
        // `generationConfig`. Unknown fields inside generationConfig make the
        // server reject the session setup, which results in no responses.
        const setupPayload = {
          setup: {
            model: normalizedModel,
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: this.voiceName,
                  },
                },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            realtimeInputConfig: {
              // High-sensitivity VAD for responsive turn-taking. Barge-in is
              // enabled: when the user starts speaking over the AI, the server
              // cancels the in-flight response and sends serverContent.interrupted.
              automaticActivityDetection: {
                silenceDurationMs: this.silenceDurationMs,
                prefixPaddingMs: 120,
                startOfSpeechSensitivity: "START_SENSITIVITY_HIGH",
                endOfSpeechSensitivity: "END_SENSITIVITY_HIGH",
              },
              activityHandling: "START_OF_ACTIVITY_INTERRUPTS",
            },
          },
        };

        if (this.systemInstruction) {
          setupPayload.setup.systemInstruction = {
            parts: [{ text: this.systemInstruction }],
          };
        }

        if (this.tools && this.tools.length > 0) {
          setupPayload.setup.tools = this.tools;
        }

        // Add thinking config only if supported and specified.
        // thinkingBudget: 0 disables background reasoning for lowest latency.
        if (this.thinkingBudget !== null && this.supportsThinking && !this._thinkingRetryAttempted) {
          setupPayload.setup.generationConfig.thinkingConfig = {
            thinkingBudget: this.thinkingBudget,
          };
        }

        this._send(setupPayload);
      });

      ws.addEventListener("message", async (event) => {
        if (this.ws !== ws) return;
        try {
          const text =
            typeof event.data === "string"
              ? event.data
              : await event.data.text();
          // The socket may have been replaced while decoding the frame.
          if (this.ws !== ws) return;
          const msg = JSON.parse(text);
          this._handleServerMessage(msg);
        } catch (err) {
          if (this.ws !== ws) return;
          this.onError(err);
        }
      });

      ws.addEventListener("error", () => {
        if (this.ws !== ws) return;
        this.onError(
          new Error("WebSocket connection error. Check your API key and model name.")
        );
      });

      ws.addEventListener("close", (event) => {
        if (this.ws !== ws) return; // Ignore close events from replaced sockets
        console.warn("[ADAM GeminiLive] Closed:", event.code, event.reason);
        this.isReady = false;
        this.onClose({
          code: event.code,
          reason: event.reason || "",
          wasManual: this._manualClose,
        });
      });
    }

    _handleServerMessage(msg) {
      if (msg.error) {
        console.error("[ADAM GeminiLive] Server error:", msg.error);
        // Thinking-config fallback: if thinking config caused the setup to fail,
        // reconnect once without thinking config and do not reject the connection.
        if (
          msg.error &&
          !this.isReady &&
          this.thinkingBudget !== null &&
          !this._thinkingRetryAttempted
        ) {
          console.warn(
            "[ADAM GeminiLive] Setup error with thinking config, retrying without thinking budget:",
            msg.error.message || msg.error
          );
          this._thinkingRetryAttempted = true;
          this._reconnectWithoutThinking();
          return;
        }
        this.onError(
          new Error(msg.error.message || "Gemini Live API returned an error.")
        );
        return;
      }

      if (msg.setupComplete) {
        this.isReady = true;
        this.onSetupComplete();
        return;
      }

      // Record usage metadata but keep processing the same frame, since the
      // server may attach usageMetadata alongside serverContent.
      if (msg.usageMetadata) {
        this.onUsageMetadata(msg.usageMetadata);
      }
      if (msg.serverContent && msg.serverContent.usageMetadata) {
        this.onUsageMetadata(msg.serverContent.usageMetadata);
      }

      if (msg.toolCall && Array.isArray(msg.toolCall.functionCalls)) {
        this.onToolCall(msg.toolCall.functionCalls);
        return;
      }

      const content = msg.serverContent;
      if (!content) return;

      if (content.interrupted) {
        this.onInterrupted();
      }

      if (content.inputTranscription && content.inputTranscription.text) {
        this.onInputTranscript(content.inputTranscription.text);
      }

      if (content.outputTranscription && content.outputTranscription.text) {
        this.onOutputTranscript(content.outputTranscription.text);
      }

      if (content.modelTurn && Array.isArray(content.modelTurn.parts)) {
        for (const part of content.modelTurn.parts) {
          // Never display internal reasoning / thought parts
          if (part.thought === true) continue;

          if (
            part.inlineData &&
            part.inlineData.data &&
            String(part.inlineData.mimeType || "").startsWith("audio/pcm")
          ) {
            this.onAudioChunk(part.inlineData.data, part.inlineData.mimeType);
          } else if (part.text && !content.outputTranscription) {
            this.onOutputTranscript(part.text);
          }
        }
      }

      if (content.turnComplete) {
        this.onTurnComplete();
      }
    }

    // Forward usageMetadata received from server to global usage tracker
    onUsageMetadata(metadata) {
      if (window.ADAMUsage && typeof window.ADAMUsage.recordUsageMetadata === "function") {
        window.ADAMUsage.recordUsageMetadata(metadata);
      }
    }

    // Reconnect once without thinking config after a thinking-config setup error
    _reconnectWithoutThinking() {
      if (!this.ws) return;
      try {
        this.ws.close(1000, "Retry without thinking budget");
      } catch (_) {}
      this.ws = null;
      this.connect();
    }

    sendAudioChunk(base64Pcm16) {
      if (typeof base64Pcm16 !== "string" || !base64Pcm16) {
        return false;
      }
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isReady) {
        return false;
      }
      this._send({
        realtimeInput: {
          audio: {
            data: base64Pcm16,
            mimeType: "audio/pcm;rate=16000",
          },
        },
      });
      return true;
    }

    sendText(text) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isReady) {
        return false;
      }
      this._send({
        clientContent: {
          turns: [{ role: "user", parts: [{ text }] }],
          turnComplete: true,
        },
      });
      return true;
    }

    isConnected() {
      return !!(this.ws && this.ws.readyState === WebSocket.OPEN && this.isReady);
    }

    // Appends a silent context turn without triggering a model response.
    // Used to switch persona / direction instructions over the active
    // WebSocket instead of tearing down and reconnecting the Live session.
    sendContext(text) {
      if (typeof text !== "string" || !text.trim()) {
        return false;
      }
      if (!this.isConnected()) {
        return false;
      }
      this._send({
        clientContent: {
          turns: [{ role: "user", parts: [{ text }] }],
          turnComplete: false,
        },
      });
      return true;
    }

    // Lightweight in-session instruction update (same transport as sendContext).
    updateContext(text) {
      return this.sendContext(text);
    }

    // Forces the server to finalize the current user turn right now.
    // Only valid while automatic activity detection is enabled (it is).
    // Used by press-and-hold push-to-talk after replaying buffered audio.
    sendAudioStreamEnd() {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isReady) {
        return false;
      }
      this._send({
        realtimeInput: {
          audioStreamEnd: true,
        },
      });
      return true;
    }

    // Barge-in: tells the server to cancel the current model generation when
    // the local VAD detects the user talking over the AI (the server VAD with
    // START_OF_ACTIVITY_INTERRUPTS also fires on the streamed mic audio). No
    // turns are appended and turnComplete:false prevents a new generation.
    sendInterrupt() {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isReady) {
        return false;
      }
      this._send({
        clientContent: {
          turnComplete: false,
        },
      });
      return true;
    }

    sendToolResponse(functionResponses) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isReady) {
        return false;
      }
      this._send({
        toolResponse: {
          functionResponses,
        },
      });
      return true;
    }

    _send(obj) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(obj));
      }
    }

    disconnect() {
      this._manualClose = true;
      this.isReady = false;
      if (this.ws) {
        try {
            this.ws.close(1000, "User stopped session");
        } catch (_) {
          // ignore close errors
        }
        this.ws = null;
      }
    }
  }

  // Audio conversion utilities (Float32 -> 16kHz 16-bit PCM little-endian Base64)
  function downsampleTo16k(float32Buffer, inputSampleRate) {
    if (inputSampleRate === 16000) return float32Buffer;
    const ratio = inputSampleRate / 16000;
    const newLength = Math.round(float32Buffer.length / ratio);
    const result = new Float32Array(newLength);
    let offsetResult = 0;
    let offsetBuffer = 0;
    while (offsetResult < result.length) {
      const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
      let accum = 0;
      let count = 0;
      for (let i = offsetBuffer; i < nextOffsetBuffer && i < float32Buffer.length; i++) {
        accum += float32Buffer[i];
        count++;
      }
      result[offsetResult] = count > 0 ? accum / count : 0;
      offsetResult++;
      offsetBuffer = nextOffsetBuffer;
    }
    return result;
  }

  function float32ToPcm16Base64(float32Buffer, inputSampleRate) {
    const downsampled = downsampleTo16k(float32Buffer, inputSampleRate);
    const pcm16 = new Int16Array(downsampled.length);
    for (let i = 0; i < downsampled.length; i++) {
      const s = Math.max(-1, Math.min(1, downsampled[i]));
      pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    const bytes = new Uint8Array(pcm16.buffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function base64Pcm16ToFloat32(base64Data) {
    const binary = atob(base64Data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const int16 = new Int16Array(bytes.buffer);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }
    return float32;
  }

  global.GeminiLiveClient = GeminiLiveClient;
  global.adamAudioUtils = { float32ToPcm16Base64, base64Pcm16ToFloat32 };
})(window);