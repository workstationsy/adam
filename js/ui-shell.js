/* ==========================================================================
   ADAM — UI Shell (js/ui-shell.js)
   Toast, status/latency HUD, live clock and the Sub-Agents drawer.
   ========================================================================== */

(function (global) {
  "use strict";

  const AGENT_MESSAGES = {
    research: "Research Agent (Knowledge Graph) is planned for a future phase.",
    coding: "Coding Agent (Synthesis) is planned for a future phase.",
    browser: "Browser Agent (Web Agent) is planned for a future phase.",
    automations: "Automations Agent (Workflows) is planned for a future phase.",
  };

  let toastTimer = null;

  function $(id) {
    return document.getElementById(id);
  }

  function showToast(message) {
    const el = $("toast");
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3400);
  }

  function setStatus(pillText, hudText) {
    const statusText = $("statusText");
    const systemStatus = document.querySelector(".telemetry strong.ok");
    if (statusText) statusText.textContent = pillText;
    if (systemStatus && hudText) systemStatus.textContent = `// ${hudText}`;
  }

  function setLatency(text) {
    const el = $("latencyValue");
    if (el) el.textContent = text;
  }

  function updateClock() {
    const el = $("hudClock");
    if (el) el.textContent = new Date().toLocaleTimeString("en-GB", { hour12: false });
  }

  function openAgents() {
    const modal = $("agentsModal");
    if (modal) modal.hidden = false;
  }

  function closeAgents() {
    const modal = $("agentsModal");
    if (modal) modal.hidden = true;
  }

  function init(options = {}) {
    const modal = $("agentsModal");
    const openBtn = $("openHubBtn");
    const closeBtn = $("closeAgentsBtn");
    if (openBtn) openBtn.addEventListener("click", openAgents);
    if (closeBtn) closeBtn.addEventListener("click", closeAgents);
    if (modal) {
      modal.addEventListener("click", (e) => {
        if (e.target === modal) closeAgents();
      });
    }

    document.querySelectorAll("[data-agent]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.agent;
        if (id === "brain" || id === "translator") {
          if (typeof options.onAgentSelect === "function") options.onAgentSelect(id);
          closeAgents();
          if (global.ADAMSettings) global.ADAMSettings.closeSettings();
        } else {
          showToast(AGENT_MESSAGES[id] || "Agent module coming soon.");
        }
      });
    });
  }

  updateClock();
  setInterval(updateClock, 1000);

  global.ADAMUI = { init, showToast, setStatus, setLatency, openAgents, closeAgents };
})(window);
