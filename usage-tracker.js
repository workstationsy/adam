/* ==========================================================================
   ADAM — Usage Tracker (usage-tracker.js)
   نظام تتبع الاستخدام اليومي: مدة الجلسات الصوتية، التوكنز، وعدد الجلسات.
   يُحفظ في localStorage ويُعاد تعيينه تلقائياً كل 24 ساعة.
   واجهة الربط: window.ADAMUsage (recordSessionStart / recordSessionEnd /
   recordUsageMetadata / reset / getUsage) + لوحة عرض داخل نافذة الإعدادات.
   ========================================================================== */

(function (global) {
  "use strict";

  const STORAGE_KEY = "adam_usage_daily_v1";
  const DAY_MS = 24 * 60 * 60 * 1000;

  // الحد اليومي التقريبي للطبقة المجانية (Google AI Studio) — قابل للتعديل
  const FREE_LIMITS = {
    audioMinutes: 30, // ~30 دقيقة صوت/يوم
    tokens: 250000, // ~250K توكن/يوم
    sessions: 100, // ~100 جلسة/يوم
  };

  function todayStart() {
    const d = new Date();
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }

  function sameUtcDay(a, b) {
    return (
      a.getUTCFullYear() === b.getUTCFullYear() &&
      a.getUTCMonth() === b.getUTCMonth() &&
      a.getUTCDate() === b.getUTCDate()
    );
  }

  class UsageTracker {
    constructor() {
      this.dailyStart = null; // بداية اليوم المحسوب (UTC)
      this.totalAudioSeconds = 0; // مدة الجلسات الصوتية اليومية (ثواني)
      this.totalTokens = 0; // عدد التوكنز اليومي
      this.totalSessions = 0; // عدد الجلسات اليومي
      this.sessionStart = null; // بداية الجلسة الحالية
      this.lastTotalTokens = 0; // آخر قيمة تراكمية من usageMetadata لهذه الجلسة

      this.loadData();
      this.resetIfNeeded();
    }

    loadData() {
      let d = null;
      try {
        d = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      } catch (_) {
        d = null;
      }
      if (!d) return;
      if (d.dailyStart) this.dailyStart = new Date(d.dailyStart);
      if (typeof d.totalAudioSeconds === "number") this.totalAudioSeconds = d.totalAudioSeconds;
      if (typeof d.totalTokens === "number") this.totalTokens = d.totalTokens;
      if (typeof d.totalSessions === "number") this.totalSessions = d.totalSessions;
    }

    saveData() {
      const payload = {
        dailyStart: this.dailyStart ? this.dailyStart.toISOString() : null,
        totalAudioSeconds: this.totalAudioSeconds,
        totalTokens: this.totalTokens,
        totalSessions: this.totalSessions,
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      } catch (_) {}
    }

    // إعادة تعيين تلقائي كل 24 ساعة (تغيّر اليوم بالتوقيت العالمي)
    resetIfNeeded() {
      const today = todayStart();
      if (!this.dailyStart || isNaN(this.dailyStart.getTime())) {
        this.dailyStart = today;
        this.saveData();
        return;
      }
      if (!sameUtcDay(this.dailyStart, today)) {
        this.dailyStart = today;
        this.totalAudioSeconds = 0;
        this.totalTokens = 0;
        this.totalSessions = 0;
        this.lastTotalTokens = 0;
        this.saveData();
      }
    }

    recordSessionStart() {
      this.resetIfNeeded();
      this.sessionStart = new Date();
      this.lastTotalTokens = 0; // عدّاد تراكمي جديد لكل جلسة
      this.totalSessions += 1;
      this.saveData();
      updateUsagePanel();
    }

    recordSessionEnd() {
      if (this.sessionStart) {
        const sec = Math.floor((Date.now() - this.sessionStart.getTime()) / 1000);
        if (sec > 0) this.totalAudioSeconds += sec;
        this.sessionStart = null;
        this.saveData();
      }
      updateUsagePanel();
    }

    // usageMetadata الواردة من WebSocket (تراكمية لكل جلسة → نحسب الفرق فقط)
    recordUsageMetadata(metadata) {
      this.resetIfNeeded();
      if (!metadata || typeof metadata.totalTokenCount !== "number") return;
      const delta = Math.max(0, metadata.totalTokenCount - this.lastTotalTokens);
      this.lastTotalTokens = metadata.totalTokenCount;
      if (delta > 0) {
        this.totalTokens += delta;
        this.saveData();
        updateUsagePanel();
      }
    }

    // زر إعادة ضبط العداد اليدوي
    reset() {
      this.dailyStart = todayStart();
      this.totalAudioSeconds = 0;
      this.totalTokens = 0;
      this.totalSessions = 0;
      this.lastTotalTokens = 0;
      this.sessionStart = null;
      this.saveData();
      updateUsagePanel();
    }

    getUsage() {
      return {
        dailyStart: this.dailyStart,
        totalAudioSeconds: this.totalAudioSeconds,
        totalTokens: this.totalTokens,
        totalSessions: this.totalSessions,
        limits: FREE_LIMITS,
      };
    }
  }

  const ADAMUsage = new UsageTracker();
  global.ADAMUsage = ADAMUsage;

  // -------------------------------------------------------------------------
  // لوحة الاستخدام داخل نافذة الإعدادات (Settings Modal)
  // -------------------------------------------------------------------------
  function $(id) {
    return document.getElementById(id);
  }

  function formatDuration(totalSeconds) {
    const m = Math.floor(totalSeconds / 60);
    const s = Math.floor(totalSeconds % 60);
    return `${m}د ${s}ث`;
  }

  function setBar(el, percent) {
    if (!el) return;
    const pct = Math.max(0, Math.min(1, percent));
    el.style.width = `${Math.round(pct * 100)}%`;
    el.setAttribute("aria-valuenow", String(Math.round(pct * 100)));
    el.classList.toggle("over-limit", pct >= 1);
  }

  function updateUsagePanel() {
    const u = ADAMUsage.getUsage();
    if (!u) return;

    const minutes = Math.floor(u.totalAudioSeconds / 60);
    const seconds = Math.floor(u.totalAudioSeconds % 60);

    const minutesEl = $("dailyMinutesUsed");
    const minutesLimitEl = $("dailyMinutesLimit");
    const tokensEl = $("dailyTokensUsed");
    const tokensLimitEl = $("dailyTokensLimit");
    const sessionsEl = $("dailySessionsUsed");
    const sessionsLimitEl = $("dailySessionsLimit");

    if (minutesEl) minutesEl.textContent = `${minutes}د ${seconds}ث`;
    if (minutesLimitEl) minutesLimitEl.textContent = String(u.limits.audioMinutes);
    if (tokensEl) tokensEl.textContent = u.totalTokens.toLocaleString("en-US");
    if (tokensLimitEl) tokensLimitEl.textContent = u.limits.tokens.toLocaleString("en-US");
    if (sessionsEl) sessionsEl.textContent = String(u.totalSessions);
    if (sessionsLimitEl) sessionsLimitEl.textContent = String(u.limits.sessions);

    const bars = document.querySelectorAll("#settingsModal .usage-progress-bar");
    if (bars.length >= 3) {
      setBar(bars[0], minutes / u.limits.audioMinutes);
      setBar(bars[1], u.totalTokens / u.limits.tokens);
      setBar(bars[2], u.totalSessions / u.limits.sessions);
    }
  }

  // زر إعادة ضبط العداد
  const resetBtn = $("resetUsageBtn");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      ADAMUsage.reset();
    });
  }

  // تحديث اللوحة عند فتح نافذة الإعدادات
  const settingsModal = $("settingsModal");
  if (settingsModal && typeof MutationObserver !== "undefined") {
    new MutationObserver(() => {
      if (!settingsModal.hidden) updateUsagePanel();
    }).observe(settingsModal, { attributes: true, attributeFilter: ["hidden"] });
  }

  // تحديث أولي عند تحميل الصفحة
  updateUsagePanel();
})(window);