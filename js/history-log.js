/* ==========================================================================
   ADAM — History Log (js/history-log.js)
   Stores capped recent AR/EN/RU translations and ADAM Brain transcripts in
   localStorage only (zero backend). Provides one-tap copy and Markdown export
   plus a compact panel inside the Settings modal (textContent rendering only).
   ========================================================================== */

(function (global) {
  "use strict";

  const STORAGE_KEY = "adam_history_log_v1";
  const MAX_ENTRIES = 60;
  let entries = [];
  let initialized = false;

  function $(id) {
    return document.getElementById(id);
  }

  function cleanText(value) {
    return String(value == null ? "" : value)
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeEntry(raw) {
    if (!raw || typeof raw !== "object") return null;
    const source = cleanText(raw.source);
    const target = cleanText(raw.target);
    if (!source && !target) return null;
    return {
      id: typeof raw.id === "string" && raw.id ? raw.id : createId(raw.ts),
      ts: Number(raw.ts) || Date.now(),
      kind: raw.kind === "brain" ? "brain" : "translation",
      direction: raw.direction === "toEn" ? "toEn" : raw.direction === "toRu" ? "toRu" : null,
      source,
      target,
    };
  }

  function createId(ts) {
    return `${Number(ts) || Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function load() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      const list = Array.isArray(parsed) ? parsed : [];
      entries = list.map(normalizeEntry).filter(Boolean).slice(0, MAX_ENTRIES);
    } catch (_) {
      entries = [];
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch (_) {
      // storage may be full or unavailable
    }
  }

  function record(data = {}) {
    const ts = Date.now();
    const entry = normalizeEntry({
      id: createId(ts),
      ts,
      kind: data.kind,
      direction: data.direction,
      source: data.source,
      target: data.target,
    });
    if (!entry) return null;
    entries.unshift(entry);
    if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES;
    save();
    render();
    return entry;
  }

  function getEntries() {
    return entries.map((item) => ({ ...item }));
  }

  function clear() {
    entries = [];
    save();
    render();
  }

  function formatTime(ts) {
    const date = new Date(ts);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleString();
  }

  function entryLabel(entry) {
    if (entry.kind === "brain") return "ADAM BRAIN";
    return entry.direction === "toEn"
      ? "TRANSLATOR • RED RU → EN"
      : "TRANSLATOR • BLUE AR/EN → RU";
  }

  function entryPlainText(entry) {
    if (entry.kind === "brain") {
      return `You: ${entry.source}\nADAM: ${entry.target}`.trim();
    }
    return `${entry.source}\n→ ${entry.target}`.trim();
  }

  function entryMarkdown(entry) {
    const time = formatTime(entry.ts);
    if (entry.kind === "brain") {
      return [
        `### ${time} — ADAM Brain`,
        `- **User:** ${entry.source}`,
        `- **ADAM:** ${entry.target}`,
      ].join("\n");
    }
    return [
      `### ${time} — ${entryLabel(entry)}`,
      `- **Source:** ${entry.source}`,
      `- **Translation:** ${entry.target}`,
    ].join("\n");
  }

  function buildMarkdown() {
    if (!entries.length) return "# ADAM History Export\n\n_No entries._\n";
    return [
      "# ADAM History Export",
      "",
      ...entries.map(entryMarkdown),
      "",
    ].join("\n\n").replace(/\n{3,}/g, "\n\n");
  }

  function fallbackCopy(text) {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (_) {
      ok = false;
    }
    textarea.remove();
    return ok;
  }

  async function copyText(text, button, doneLabel = "Copied") {
    const original = button ? button.textContent : "";
    let ok = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        ok = true;
      } else {
        ok = fallbackCopy(text);
      }
    } catch (_) {
      ok = fallbackCopy(text);
    }
    if (button) {
      button.textContent = ok ? doneLabel : "Copy failed";
      setTimeout(() => {
        if (button.isConnected) button.textContent = original;
      }, 1200);
    }
    if (!ok && global.ADAMUI && typeof global.ADAMUI.showToast === "function") {
      global.ADAMUI.showToast("Clipboard unavailable. Copy failed.");
    }
    return ok;
  }

  function appendTranscriptRow(parent, label, text) {
    if (!text) return;
    const row = document.createElement("p");
    row.className = "history-text";
    const tag = document.createElement("strong");
    tag.textContent = `${label}: `;
    row.appendChild(tag);
    row.appendChild(document.createTextNode(text));
    parent.appendChild(row);
  }

  function renderEntry(entry) {
    const item = document.createElement("div");
    item.className = "history-item";

    const meta = document.createElement("div");
    meta.className = "history-meta";
    const label = document.createElement("span");
    label.textContent = entryLabel(entry);
    const time = document.createElement("span");
    time.textContent = formatTime(entry.ts);
    meta.appendChild(label);
    meta.appendChild(time);
    item.appendChild(meta);

    if (entry.kind === "brain") {
      appendTranscriptRow(item, "YOU", entry.source);
      appendTranscriptRow(item, "ADAM", entry.target);
    } else {
      appendTranscriptRow(item, "SRC", entry.source);
      appendTranscriptRow(item, "OUT", entry.target);
    }

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "history-copy-btn";
    copyBtn.textContent = "Copy";
    copyBtn.addEventListener("click", () => {
      copyText(entryPlainText(entry), copyBtn, "Copied");
    });
    item.appendChild(copyBtn);
    return item;
  }

  function render() {
    const list = $("historyList");
    const empty = $("historyEmpty");
    const count = $("historyCount");
    if (count) count.textContent = `${entries.length}/${MAX_ENTRIES}`;
    if (empty) empty.hidden = entries.length > 0;
    if (!list) return;
    list.textContent = "";
    entries.forEach((entry) => list.appendChild(renderEntry(entry)));
  }

  function exportMarkdown() {
    if (!entries.length && global.ADAMUI && typeof global.ADAMUI.showToast === "function") {
      global.ADAMUI.showToast("No history to export yet.");
    }
    const blob = new Blob([buildMarkdown()], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const date = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `adam-history-${date}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function init() {
    if (initialized) return;
    initialized = true;
    load();

    const exportBtn = $("historyExportBtn");
    if (exportBtn) exportBtn.addEventListener("click", exportMarkdown);

    const copyAllBtn = $("historyCopyAllBtn");
    if (copyAllBtn) {
      copyAllBtn.addEventListener("click", () => {
        const text = entries.map(entryPlainText).join("\n\n");
        copyText(text, copyAllBtn, "Copied All");
      });
    }

    const clearBtn = $("historyClearBtn");
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        if (!entries.length) return;
        if (!global.confirm("Clear saved translations and Brain transcripts?")) return;
        clear();
        if (global.ADAMUI && typeof global.ADAMUI.showToast === "function") {
          global.ADAMUI.showToast("History cleared.");
        }
      });
    }

    render();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  global.ADAMHistoryLog = {
    STORAGE_KEY,
    MAX_ENTRIES,
    init,
    record,
    clear,
    getEntries,
    buildMarkdown,
    exportMarkdown,
    render,
  };
})(window);
