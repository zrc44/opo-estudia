(function () {
  "use strict";

  const main = document.getElementById("main");
  const appState = {
    routeToken: 0,
    quizTimer: null,
    lastResult: null,
    lastResultMeta: null,
    pendingPrompt: "",
    flash: null,
    examServerDelta: 0,
    reportKeyHandler: null,
    reportReturnFocus: null,
    fullscreenHandler: null,
    omrCount: 60,
    pendingFlushes: [],
    backupFlash: null,
    newsUnread: 0,
    flashTimer: null,
    flashFeedbackTimer: null,
    audioStop: null,
    gamificationSettings: null,
    gamificationSummary: null,
    gamificationToastTimer: null,
    profeGameTimer: null,
  };

  // ---------- Utilidades ----------
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function safeUrl(url) {
    const value = String(url || "").trim();
    if (/^(https?:\/\/|mailto:)/i.test(value)) return value;
    if (/^(\/|#)/.test(value)) return value;
    return "#";
  }

  function extLink(url, label) {
    const href = safeUrl(url);
    const external = /^https?:\/\//i.test(href);
    return `<a href="${esc(href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ""}>${esc(label)}</a>`;
  }

  async function api(path, options) {
    const opts = options || {};
    const init = { method: opts.method || "GET", headers: {} };
    if (opts.body !== undefined) {
      init.headers["content-type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    const res = await fetch(path, init);
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (_e) {
        data = { raw: text };
      }
    }
    if (!res.ok) {
      const detail = data && (data.detail || data.error);
      const error = new Error(detail || `Error ${res.status}`);
      error.status = res.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  // ---------- Gamificación: ajustes visuales, sonido y confeti ----------
  function normalizeGamificationSettings(value) {
    const raw = value && typeof value === "object" ? value : {};
    return {
      focusMode: Boolean(raw.focusMode),
      animations: raw.animations === undefined ? true : Boolean(raw.animations),
      sounds: Boolean(raw.sounds),
      goalMode: raw.goalMode === "combo" ? "combo" : "minutes",
      goalMinutes: Number.isFinite(Number(raw.goalMinutes)) ? Math.max(5, Math.min(180, Math.round(Number(raw.goalMinutes)))) : 20,
    };
  }

  function applyGamificationChrome(settings) {
    const normalized = normalizeGamificationSettings(settings || appState.gamificationSettings || {});
    appState.gamificationSettings = normalized;
    document.body.classList.toggle("focus-mode", normalized.focusMode);
    document.body.classList.toggle("reduce-motion", !normalized.animations);
    document.body.classList.toggle("sounds-on", normalized.sounds);
    return normalized;
  }

  function loadAccessibilityPrefs() {
    try {
      const raw = window.localStorage.getItem("opo_accesibilidad");
      const prefs = raw ? JSON.parse(raw) : {};
      document.body.classList.toggle("large-text", Boolean(prefs.largeText));
      document.body.classList.toggle("high-contrast", Boolean(prefs.highContrast));
      return { largeText: Boolean(prefs.largeText), highContrast: Boolean(prefs.highContrast) };
    } catch (_e) {
      return { largeText: false, highContrast: false };
    }
  }

  function saveAccessibilityPrefs(prefs) {
    const normalized = { largeText: Boolean(prefs.largeText), highContrast: Boolean(prefs.highContrast) };
    try { window.localStorage.setItem("opo_accesibilidad", JSON.stringify(normalized)); } catch (_e) {}
    document.body.classList.toggle("large-text", normalized.largeText);
    document.body.classList.toggle("high-contrast", normalized.highContrast);
    return normalized;
  }

  async function loadGamificationChrome() {
    try {
      const summary = await api("/api/gamification");
      appState.gamificationSummary = summary;
      applyGamificationChrome(summary && summary.settings);
    } catch (_error) {
      applyGamificationChrome(appState.gamificationSettings || {});
    }
  }

  function focusModeActive() {
    return Boolean(document.body.classList.contains("focus-mode") || (appState.gamificationSettings && appState.gamificationSettings.focusMode));
  }

  function animationsEnabled() {
    if (focusModeActive()) return false;
    const s = appState.gamificationSettings || {};
    if (s.animations === false) return false;
    try {
      return !window.matchMedia || !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (_e) {
      return true;
    }
  }

  function soundsEnabled() {
    return !focusModeActive() && Boolean(appState.gamificationSettings && appState.gamificationSettings.sounds);
  }

  function playGamificationSound(kind) {
    if (!soundsEnabled()) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      const notes = kind === "record" ? [523, 659, 784] : kind === "correct" ? [660] : [330];
      notes.forEach(function (freq, idx) {
        const start = ctx.currentTime + idx * 0.11;
        osc.frequency.setValueAtTime(freq, start);
      });
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + notes.length * 0.12 + 0.15);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + notes.length * 0.12 + 0.18);
      setTimeout(function () { try { ctx.close(); } catch (_e) {} }, notes.length * 150 + 250);
    } catch (_e) {
      // audio no disponible
    }
  }

  function launchConfetti() {
    if (!animationsEnabled()) return;
    const old = document.getElementById("confetti-layer");
    if (old) old.remove();
    const layer = document.createElement("div");
    layer.id = "confetti-layer";
    layer.setAttribute("aria-hidden", "true");
    const colors = ["#2563eb", "#f59e0b", "#10b981", "#ef4444", "#8b5cf6", "#ec4899"];
    for (let i = 0; i < 48; i++) {
      const piece = document.createElement("span");
      piece.className = "confetti-piece";
      piece.style.left = Math.random() * 100 + "%";
      piece.style.background = colors[i % colors.length];
      piece.style.animationDelay = Math.round(Math.random() * 350) + "ms";
      piece.style.animationDuration = 1700 + Math.round(Math.random() * 900) + "ms";
      piece.style.transform = `rotate(${Math.round(Math.random() * 360)}deg)`;
      layer.appendChild(piece);
    }
    document.body.appendChild(layer);
    playGamificationSound("record");
    setTimeout(function () { layer.remove(); }, 3200);
  }

  function showGamificationToast(reward) {
    if (!reward || focusModeActive()) return;
    const parts = [];
    if (reward.xp_gained) parts.push(`+${reward.xp_gained} XP`);
    if (reward.new_badges && reward.new_badges.length) {
      parts.push(reward.new_badges.length === 1 ? "1 insignia nueva" : `${reward.new_badges.length} insignias nuevas`);
    }
    if (!parts.length) return;
    let el = document.getElementById("gamification-toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "gamification-toast";
      el.className = "gamification-toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = parts.join(" · ");
    el.classList.add("visible");
    if (appState.gamificationToastTimer) clearTimeout(appState.gamificationToastTimer);
    appState.gamificationToastTimer = setTimeout(function () { el.classList.remove("visible"); }, 2600);
  }

  function fmtDate(value) {
    if (!value) return "";
    const str = String(value);
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
      const parts = str.slice(0, 10).split("-");
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    const date = new Date(str);
    return isNaN(date.getTime()) ? str : date.toLocaleDateString("es-ES");
  }

  function fmtDateTime(value) {
    if (!value) return "";
    const date = new Date(value);
    if (isNaN(date.getTime())) return String(value);
    return date.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" });
  }

  function fmtBoTimestamp(value) {
    if (!value) return "";
    const match = String(value).match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
    if (!match) return String(value);
    return `${match[3]}/${match[2]}/${match[1]}`;
  }

  function pct(value) {
    const num = Number(value || 0);
    return `${(Math.round(num * 10) / 10).toFixed(1).replace(".", ",")} %`;
  }

  function nota(value) {
    return Number(value || 0).toFixed(2).replace(".", ",");
  }

  function daysUntil(dateStr) {
    if (!dateStr) return null;
    const parts = String(dateStr).slice(0, 10).split("-").map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
    const target = Date.UTC(parts[0], parts[1] - 1, parts[2]);
    const now = new Date();
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((target - today) / 86400000);
  }

  function todayLocalIso() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  function formatBytes(value) {
    const bytes = Number(value);
    if (!Number.isFinite(bytes) || bytes < 0) return "";
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let size = bytes;
    let idx = -1;
    do {
      size /= 1024;
      idx++;
    } while (size >= 1024 && idx < units.length - 1);
    return `${(Math.round(size * 10) / 10).toFixed(1).replace(".", ",")} ${units[idx]}`;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1500);
  }

  function slugifyFilename(value) {
    return (
      String(value || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48)
        .replace(/-+$/g, "") || "tema"
    );
  }

  function highlightToMd(value) {
    return String(value == null ? "" : value).replace(/==([^=\n]+)==/g, "**$1**");
  }

  function updateNewsBell(count) {
    const unread = Math.max(0, Math.floor(Number(count) || 0));
    appState.newsUnread = unread;
    const bell = document.getElementById("news-bell");
    const countEl = document.getElementById("news-bell-count");
    if (countEl) {
      countEl.textContent = String(unread);
      countEl.hidden = unread === 0;
    }
    if (bell) {
      bell.classList.toggle("has-news", unread > 0);
      bell.setAttribute(
        "aria-label",
        unread === 0 ? "Novedades: no hay novedades sin leer" : `Novedades: ${unread} sin leer. Ir a Fechas`,
      );
    }
  }

  async function refreshNewsBell() {
    try {
      const state = await api("/api/state");
      updateNewsBell(state && state.news_unread);
      return state;
    } catch (_error) {
      return null;
    }
  }

  function notificationPermissionState() {
    if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
    return Notification.permission || "default";
  }

  function notificationStatusLabel(permission) {
    const state = permission || notificationPermissionState();
    if (state === "unsupported") return "No disponible en este navegador.";
    if (state === "granted") return "Activados: se te avisará cuando la comprobación encuentre novedades.";
    if (state === "denied") return "Denegados: puedes volver a permitirlos desde la configuración del navegador.";
    return "Sin activar.";
  }

  async function requestDesktopNotifications() {
    const current = notificationPermissionState();
    if (current === "unsupported") return "unsupported";
    if (current === "granted" || current === "denied") return current;
    try {
      const result = await Notification.requestPermission();
      return result || notificationPermissionState();
    } catch (_error) {
      return notificationPermissionState();
    }
  }

  function notifyDesktopNews(count) {
    const amount = Number(count) || 0;
    if (amount <= 0 || notificationPermissionState() !== "granted") return false;
    try {
      const notification = new Notification("Opo Alicante", {
        body: `Hay ${amount} ${amount === 1 ? "novedad nueva" : "novedades nuevas"} en Fechas.`,
      });
      notification.onclick = function () {
        try {
          window.focus();
          location.hash = "#/fechas";
          notification.close();
        } catch (_error) {
          // ignora
        }
      };
      return true;
    } catch (_error) {
      return false;
    }
  }

  function clearQuizTimer() {
    if (appState.quizTimer) {
      clearInterval(appState.quizTimer);
      appState.quizTimer = null;
    }
    if (appState.fullscreenHandler) {
      document.removeEventListener("fullscreenchange", appState.fullscreenHandler);
      appState.fullscreenHandler = null;
    }
  }

  function clearFlashcardTimers() {
    if (appState.flashTimer) {
      clearInterval(appState.flashTimer);
      appState.flashTimer = null;
    }
    if (appState.flashFeedbackTimer) {
      clearTimeout(appState.flashFeedbackTimer);
      appState.flashFeedbackTimer = null;
    }
  }

  function stopAudioForRoute() {
    if (!appState.audioStop) return;
    const stop = appState.audioStop;
    appState.audioStop = null;
    try {
      stop();
    } catch (_error) {
      // La lectura debe detenerse aunque falle el guardado de progreso.
    }
    try {
      if (window.speechSynthesis && typeof window.speechSynthesis.cancel === "function") {
        window.speechSynthesis.cancel();
      }
    } catch (_error) {
      // Navegador sin síntesis de voz.
    }
  }

  function formatClock(totalSeconds) {
    const s = Math.max(0, Math.floor(totalSeconds));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  function formatDuration(totalSeconds) {
    const s = Math.max(0, Math.round(Number(totalSeconds) || 0));
    const m = Math.floor(s / 60);
    const sec = s % 60;
    if (m <= 0) return `${sec} s`;
    return `${m} min ${String(sec).padStart(2, "0")} s`;
  }

  function markdown(md) {
    return typeof window.renderMarkdown === "function" ? window.renderMarkdown(md) : esc(md);
  }

  function setMain(html) {
    main.innerHTML = html;
  }

  function emptyState(title, text, actionsHtml) {
    return `<section class="card empty-state"><h1>${esc(title)}</h1><p>${esc(text)}</p>${actionsHtml || ""}</section>`;
  }

  function setActiveNav(section) {
    document.querySelectorAll("#nav a[data-section]").forEach(function (link) {
      const active = link.getAttribute("data-section") === section;
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
  }

  function parseHash() {
    let raw = location.hash.replace(/^#/, "") || "/inicio";
    if (!raw.startsWith("/")) raw = "/" + raw;
    const splitIndex = raw.indexOf("?");
    const pathPart = splitIndex >= 0 ? raw.slice(0, splitIndex) : raw;
    const queryPart = splitIndex >= 0 ? raw.slice(splitIndex + 1) : "";
    const segments = pathPart
      .split("/")
      .filter(Boolean)
      .map(function (part) {
        try {
          return decodeURIComponent(part);
        } catch (_e) {
          return part;
        }
      });
    const query = {};
    if (queryPart) {
      new URLSearchParams(queryPart).forEach(function (value, key) {
        query[key] = value;
      });
    }
    return { segments, query };
  }

  // ---------- Origen, incidencias y fechas de leyes ----------
  function origenBadge(origen) {
    const esOficial = origen === "oficial";
    const label = esOficial ? "Oficial" : "Práctica (IA)";
    const title = esOficial
      ? "Material oficial: examen de convocatoria anterior o norma publicada en el BOE"
      : "Material de práctica y estudio elaborado con ayuda de IA; no sustituye a las fuentes oficiales";
    return `<span class="badge origen-badge ${esOficial ? "origen-oficial" : "origen-ia"}" title="${esc(title)}">${esc(label)}</span>`;
  }

  function fmtLawDate(value) {
    if (!value) return "";
    const str = String(value).trim();
    const compact = str.match(/^(\d{4})(\d{2})(\d{2})/);
    if (compact) return `${compact[3]}/${compact[2]}/${compact[1]}`;
    const iso = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
    return fmtDate(str);
  }

  function reportText(value, max) {
    const limit = max || 300;
    const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
  }

  function reportButtonHtml(seccion, ref, texto, extraClass) {
    return `<button type="button" class="btn ghost small report-btn${extraClass ? " " + extraClass : ""}" data-report-error data-seccion="${esc(seccion)}" data-ref="${esc(ref == null ? "" : ref)}" data-texto="${esc(reportText(texto))}">Reportar error</button>`;
  }

  function closeReportDialog() {
    const overlay = document.getElementById("report-overlay");
    if (!overlay) return;
    overlay.remove();
    if (appState.reportKeyHandler) {
      document.removeEventListener("keydown", appState.reportKeyHandler);
      appState.reportKeyHandler = null;
    }
    if (appState.reportReturnFocus && typeof appState.reportReturnFocus.focus === "function") {
      appState.reportReturnFocus.focus();
    }
    appState.reportReturnFocus = null;
  }

  const REPORT_SECTION_LABELS = {
    supuesto: "Supuesto práctico",
    pregunta: "Pregunta",
    apunte: "Apunte",
    esquema: "Esquema",
    otro: "Otro / modelo de documento",
    contenido: "Contenido",
  };

  function openReportDialog(opts) {
    const options = opts || {};
    closeReportDialog();
    appState.reportReturnFocus = document.activeElement;
    const seccion = String(options.seccion || "contenido");
    const seccionLabel = REPORT_SECTION_LABELS[seccion] || seccion;
    const ref = String(options.ref == null ? "" : options.ref);
    const texto = reportText(options.texto || "", 500);
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.id = "report-overlay";
    overlay.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="report-modal-title" aria-describedby="report-modal-desc">
        <div class="modal-head">
          <h2 id="report-modal-title">Reportar error</h2>
          <button type="button" class="modal-close" data-report-close aria-label="Cerrar diálogo">×</button>
        </div>
        <p id="report-modal-desc" class="muted small">Cuéntanos qué está mal o qué habría que revisar. El reporte se guarda en el registro de incidencias para revisarlo en Auditoría.</p>
        <p class="report-context"><span class="badge neutral">${esc(seccionLabel)}</span>${ref ? ` <span class="muted small">Ref.: ${esc(ref)}</span>` : ""}${texto ? `<br><span class="report-snippet">${esc(texto)}</span>` : ""}</p>
        <label class="report-label">Comentario
          <textarea id="report-comment" rows="4" maxlength="2000" placeholder="Describe el error con el mayor detalle posible…" aria-required="true"></textarea>
        </label>
        <div id="report-message" class="form-message" hidden></div>
        <div class="modal-actions">
          <button type="button" class="btn secondary" data-report-close>Cancelar</button>
          <button type="button" class="btn primary" id="report-submit">Enviar reporte</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    const dialog = overlay.querySelector(".modal");
    const textarea = overlay.querySelector("#report-comment");
    const submitBtn = overlay.querySelector("#report-submit");
    const message = overlay.querySelector("#report-message");
    const cancelBtn = overlay.querySelector('.modal-actions [data-report-close]');

    function onKeyDown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeReportDialog();
        return;
      }
      if (event.key === "Tab") {
        const focusable = Array.from(
          dialog.querySelectorAll("button, textarea, input, select, a[href]"),
        ).filter(function (el) {
          return !el.disabled && el.offsetParent !== null;
        });
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    appState.reportKeyHandler = onKeyDown;
    document.addEventListener("keydown", onKeyDown);

    overlay.addEventListener("click", function (event) {
      if (event.target === overlay) closeReportDialog();
    });
    overlay.querySelectorAll("[data-report-close]").forEach(function (btn) {
      btn.addEventListener("click", closeReportDialog);
    });

    function showMessage(kind, text) {
      message.hidden = false;
      message.className = "form-message " + kind;
      message.textContent = text;
    }

    submitBtn.addEventListener("click", async function () {
      if (submitBtn.dataset.done === "1") {
        closeReportDialog();
        return;
      }
      const comentario = textarea.value.trim();
      if (!comentario) {
        showMessage("error", "Escribe un comentario explicando el error antes de enviar.");
        textarea.focus();
        return;
      }
      submitBtn.disabled = true;
      cancelBtn.disabled = true;
      submitBtn.textContent = "Enviando…";
      message.hidden = true;
      try {
        await api("/api/incidencias", {
          method: "POST",
          body: { seccion, ref, texto, comentario },
        });
        showMessage("ok", "Reporte enviado correctamente. Se ha guardado en el registro de incidencias y puede revisarse en Auditoría.");
        textarea.value = "";
        textarea.disabled = true;
        submitBtn.textContent = "Cerrar";
        submitBtn.disabled = false;
        cancelBtn.disabled = false;
        cancelBtn.textContent = "Cerrar";
        if (typeof options.onSuccess === "function") options.onSuccess();
        submitBtn.dataset.done = "1";
        submitBtn.focus();
      } catch (error) {
        submitBtn.disabled = false;
        cancelBtn.disabled = false;
        submitBtn.textContent = "Enviar reporte";
        showMessage("error", "No se pudo enviar el reporte: " + (error.message || "error desconocido"));
        textarea.focus();
      }
    });

    textarea.focus();
  }

  function renderGamificationPanel(g) {
    if (!g || !g.settings || g.settings.focusMode) return "";
    const level = g.level || { name: "Aspirante", progress: 0, nextName: null, nextXp: null };
    const today = g.today || { minutes: 0, xp: 0, counts: {}, goal: { percent: 0, label: "", completed: false } };
    const goal = today.goal || { percent: 0, label: "", completed: false };
    const badges = Array.isArray(g.badges) ? g.badges : [];
    const earned = badges.filter(function (b) { return b.earned; });
    const pending = badges.filter(function (b) { return !b.earned; });
    const sortedBadges = earned.concat(pending).slice(0, 12);
    const days = (g.weekly && Array.isArray(g.weekly.days)) ? g.weekly.days : [];
    const maxXp = Math.max.apply(null, days.map(function (d) { return Number(d.xp) || 0; }).concat([1]));
    const bars = days.map(function (d) {
      const h = Math.max(4, Math.round(((Number(d.xp) || 0) / maxXp) * 100));
      const tip = `${d.label} ${fmtDate(d.date)}: ${Number(d.xp) || 0} XP · ${Number(d.minutes) || 0} min · ${Number(d.actions) || 0} acciones`;
      return `<div class="weekly-bar-col" title="${esc(tip)}" aria-label="${esc(tip)}">
        <span class="weekly-bar-value">${Number(d.xp) || 0}</span>
        <span class="weekly-bar-track"><span class="weekly-bar-fill" style="height:${h}%"></span></span>
        <span class="weekly-bar-label">${esc(d.label)}</span>
      </div>`;
    }).join("");
    const rec = (g.weekly && g.weekly.recommendation) || { text: "", href: "#/tests" };
    const counts = today.counts || {};
    const badgesHtml = sortedBadges.length
      ? sortedBadges.map(function (b) {
          return `<span class="badge-chip ${b.earned ? "earned" : "locked"}" title="${esc(b.descripcion)}">${b.earned ? "★" : "○"} ${esc(b.nombre)}</span>`;
        }).join("")
      : "";
    const levelProgress = Math.round((Number(level.progress) || 0) * 100);
    return `
      <section class="card gamification-panel gamification-only" id="gamification-panel" aria-labelledby="gamification-title">
        <div class="card-header">
          <h2 id="gamification-title">Tu progreso de hoy</h2>
          <span class="badge neutral">Modo concentración disponible en Ajustes</span>
        </div>
        <div class="gamification-top">
          <div class="level-box">
            <p class="eyebrow">Nivel ${Number(level.level) || 1} · ${esc(level.name || "Aspirante")}</p>
            <p class="level-xp"><strong>${Number(g.total_xp) || 0} XP</strong>${
              level.nextXp ? `<span class="muted small"> · siguiente: ${esc(level.nextName || "")} (${level.nextXp} XP)</span>` : ""
            }</p>
            <div class="xp-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${levelProgress}" aria-label="Progreso al siguiente nivel"><span style="width:${levelProgress}%"></span></div>
            <div class="streak-row">
              <span class="streak-chip" title="Días consecutivos con actividad real">🔥 Racha: <strong>${Number(g.streak_days) || 0}</strong> ${Number(g.streak_days) === 1 ? "día" : "días"}</span>
              <span class="muted small">Mejor racha: ${Number(g.longest_streak) || 0} días · Insignias: ${Number(g.unlocked_badges) || 0}/${badges.length}</span>
            </div>
          </div>
          <div class="goal-box">
            <div class="goal-ring" style="--goal-progress:${Number(goal.percent) || 0}" role="img" aria-label="Objetivo diario: ${Number(goal.percent) || 0} %">
              <span>${Number(goal.percent) || 0}%</span>
            </div>
            <div class="goal-copy">
              <p><strong>Objetivo diario</strong></p>
              <p class="muted small">${esc(goal.label || "")}${goal.completed ? " · ¡Conseguido!" : ""}</p>
              <p class="muted small">${Number(today.minutes) || 0} min estimados · ${Number(counts.tests) || 0} tests · ${Number(counts.flashcards) || 0} tarjetas · ${Number(counts.topics) || 0} temas · ${Number(counts.practicos) || 0} prácticos · ${Number(counts.simulacros) || 0} simulacros</p>
            </div>
          </div>
        </div>
        <div class="gamification-columns">
          <div>
            <h3>Resumen semanal (XP por día)</h3>
            <div class="weekly-chart" role="img" aria-label="Gráfica sencilla de XP de los últimos 7 días">${bars || '<p class="muted small">Sin actividad todavía.</p>'}</div>
            ${rec.text ? `<p class="weekly-recommendation"><strong>Recomendación:</strong> ${esc(rec.text)} <a href="${esc(safeUrl(rec.href || "#/tests"))}">Ir</a></p>` : ""}
          </div>
          <div>
            <h3>Insignias</h3>
            <div class="badge-grid">${badgesHtml}</div>
            <p class="muted small">Las insignias se calculan con tu actividad real y no bloquean contenido.</p>
          </div>
        </div>
      </section>`;
  }

  function renderQuestionOfDayCard(q) {
    if (!q || !Array.isArray(q.options) || !q.options.length) return "";
    const options = q.options.map(function (opt, idx) {
      return `<button type="button" class="btn secondary qod-option" data-qod-option="${idx}">${String.fromCharCode(65 + idx)}. ${esc(opt)}</button>`;
    }).join("");
    return `<section class="card question-of-day" id="question-of-day-card" aria-labelledby="qod-title">
      <div class="card-header"><h2 id="qod-title">Pregunta del día</h2><span class="badge neutral">${esc(q.topic_title ? "Tema " + q.topic + " · " + q.topic_title : "Reto diario")}</span></div>
      <p class="qod-question">${esc(q.question)}</p>
      <div class="qod-options">${options}</div>
      <div id="qod-result" class="qod-result" hidden></div>
    </section>`;
  }

  function questionOfDayAnsweredHtml(q, res, chosen) {
    const options = (q.options || []).map(function (opt, idx) {
      var cls = "qod-option-result";
      if (idx === res.answer) cls += " correct";
      else if (idx === chosen && !res.correct) cls += " wrong";
      return `<p class="${cls}"><strong>${String.fromCharCode(65 + idx)}.</strong> ${esc(opt)}</p>`;
    }).join("");
    return `<p><strong>${res.correct ? "Correcta" : "Incorrecta"}</strong>${res.correct ? "" : ` · Respuesta correcta: ${String.fromCharCode(65 + (res.answer == null ? 0 : res.answer))}`}</p>
      <div class="qod-options-result">${options}</div>
      ${res.explanation ? `<p class="muted small">${esc(res.explanation)}</p>` : ""}
      ${q.topic ? `<a class="btn small secondary" href="#/temario/${encodeURIComponent(q.topic)}">Repasar el tema ${esc(q.topic)}</a>` : ""}`;
  }

  // ---------- Inicio ----------
  async function viewInicio(token) {
    setMain('<div class="loading">Cargando panel de estudio…</div>');
    const results = await Promise.all([
      api("/api/state"),
      api("/api/news").catch(function () {
        return { items: [] };
      }),
      api("/api/topics").catch(function () {
        return [];
      }),
      api("/api/question-of-day").catch(function () {
        return null;
      }),
    ]);
    if (token !== appState.routeToken) return;
    const state = results[0];
    const news = results[1];
    const topics = results[2];
    const questionOfDay = results[3];
    if (state.gamification && state.gamification.settings) applyGamificationChrome(state.gamification.settings);
    updateNewsBell(state.news_unread);
    const unreadNews = Math.max(0, Number(state.news_unread) || 0);
    const o = state.oposicion || {};
    const stats = state.stats || {};
    const blocks = Array.isArray(o.temario_bloques) ? o.temario_bloques : [];
    const totalTopics =
      blocks.reduce(function (acc, b) {
        return acc + (Array.isArray(b.temas) ? b.temas.length : 0);
      }, 0) || 20;
    const examDate = state.exam_date || o.fecha_examen;
    const days = daysUntil(examDate);
    let countdownText;
    if (examDate && days !== null) {
      countdownText =
        days >= 0
          ? `Faltan ${days} ${days === 1 ? "día" : "días"} para el examen`
          : `El examen estaba previsto para el ${fmtDate(examDate)}`;
    } else {
      countdownText = "Fecha del examen: pendiente de publicación";
    }
    const notice = examDate
      ? ""
      : `<div class="notice">La fecha del examen todavía no se ha publicado oficialmente. Puedes consultar las últimas novedades en <a href="#/fechas">Fechas</a>.</div>`;
    const hasProgress =
      (Number(stats.topics_studied) || 0) > 0 ||
      (Number(stats.questions_seen) || 0) > 0 ||
      (Array.isArray(stats.attempts) && stats.attempts.length > 0);
    const firstTopicId = topics.length > 0 && topics[0] && topics[0].id ? topics[0].id : 1;
    const firstStepsHtml = hasProgress
      ? ""
      : `<section class="card first-steps-card" aria-labelledby="first-steps-title">
          <div class="card-header">
            <h2 id="first-steps-title">Primeros pasos</h2>
            <span class="badge neutral">Para empezar</span>
          </div>
          <p>Si es tu primera vez, con estas tres acciones ya empiezas a avanzar. No necesitas configurar nada más.</p>
          <ol class="first-steps-list">
            <li>
              <div><strong>1. Abre un tema.</strong> Lee el esquema rápido y los apuntes con lo subrayado.</div>
              <a class="btn primary" href="#/temario/${esc(firstTopicId)}">Abrir un tema</a>
            </li>
            <li>
              <div><strong>2. Haz un test.</strong> Comprueba lo que has aprendido con preguntas tipo examen.</div>
              <a class="btn secondary" href="#/tests/topic/${esc(firstTopicId)}">Hacer un test</a>
            </li>
            <li>
              <div><strong>3. Configura el Profe IA (opcional).</strong> Solo si quieres un tutor que te explique dudas con tus apuntes y leyes.</div>
              <a class="btn secondary" href="#/profe/tutorial">Cómo conseguir mi clave gratis</a>
            </li>
          </ol>
        </section>`;
    const pendingTopic = topics.find(function (t) {
      return !t.studied;
    });
    const studyHref = pendingTopic ? `#/temario/${pendingTopic.id}` : "#/temario";
    const today = state.today || { date: todayLocalIso(), tasks: [], done: false };
    const reviewsDue = Math.max(0, Number(stats.reviews_due) || 0);
    const byTopic = Array.isArray(stats.by_topic) ? stats.by_topic : [];

    // Paso 1: repaso espaciado de preguntas o, si no toca, flashcards.
    const step1Html =
      reviewsDue > 0
        ? `<p>Tienes <strong>${reviewsDue} ${reviewsDue === 1 ? "pregunta pendiente" : "preguntas pendientes"}</strong> de repasar según tu progreso.</p>
           <a class="btn primary" href="#/tests/review">Repasar ${reviewsDue === 1 ? "esa pregunta" : "esas preguntas"}</a>`
        : `<p>Hoy no tienes preguntas pendientes de repaso espaciado. Hacemos un <strong>repaso rápido con flashcards</strong>.</p>
           <a class="btn primary" href="#/flashcards?due=1">Repaso rápido con flashcards</a>`;

    // Paso 2: tema pendiente o, si ya están todos estudiados, el de menor precisión o un simulacro.
    let step2Html = "";
    if (pendingTopic) {
      step2Html = `<p>Te recomendamos avanzar con un tema que aún no has marcado como estudiado.</p>
        <p class="route-topic-title"><strong>Tema ${esc(pendingTopic.id)} — ${esc(pendingTopic.title || "")}</strong></p>
        <div class="inline-actions">
          <a class="btn primary" href="#/temario/${esc(pendingTopic.id)}">Abrir el temario</a>
          <a class="btn secondary" href="#/tests/topic/${esc(pendingTopic.id)}">Test del tema</a>
        </div>`;
    } else if (topics.length > 0) {
      let weakest = null;
      byTopic.forEach(function (row) {
        if (!row || row.topic === null || row.topic === undefined) return;
        const topic = topics.find(function (t) {
          return Number(t.id) === Number(row.topic);
        });
        if (!topic) return;
        const accuracy = Number(row.accuracy);
        if (!Number.isFinite(accuracy)) return;
        if (!weakest || accuracy < weakest.accuracy) weakest = { topic: topic, accuracy: accuracy };
      });
      if (weakest) {
        step2Html = `<p>Ya has marcado todos los temas como estudiados. Refuerza el tema con menor precisión.</p>
          <p class="route-topic-title"><strong>Tema ${esc(weakest.topic.id)} — ${esc(weakest.topic.title || "")}</strong> <span class="badge neutral">${esc(pct(weakest.accuracy))} de acierto</span></p>
          <div class="inline-actions">
            <a class="btn primary" href="#/temario/${esc(weakest.topic.id)}">Repasar el temario</a>
            <a class="btn secondary" href="#/tests/topic/${esc(weakest.topic.id)}">Test del tema</a>
          </div>`;
      } else {
        step2Html = `<p>Ya has marcado todos los temas como estudiados y todavía no hay datos de precisión por tema. Practica con un simulacro completo.</p>
          <a class="btn primary" href="#/tests/exam60">Simulacro 60</a>`;
      }
    } else {
      step2Html = `<p>Todavía no hay temas cargados. Puedes practicar con un simulacro completo.</p>
        <a class="btn primary" href="#/tests/exam60">Simulacro 60</a>`;
    }

    // Paso 3: práctico según el día del año (plan orientativo y determinista).
    const nowDate = new Date();
    const yearStart = new Date(nowDate.getFullYear(), 0, 1);
    const dayOfYear = Math.floor((nowDate.getTime() - yearStart.getTime()) / 86400000) + 1;
    const practicoTurn = dayOfYear % 4;
    let step3Html = "";
    if (practicoTurn === 0) {
      step3Html = `<p>Hoy toca un <strong>supuesto práctico</strong> completo.</p>
        <p class="muted small">Tiempo sugerido: 45 minutos.</p>
        <a class="btn primary" href="#/practicos">Hacer un supuesto práctico</a>`;
    } else if (practicoTurn === 1) {
      step3Html = `<p>Hoy toca practicar con <strong>preguntas cortas</strong> del segundo ejercicio.</p>
        <p class="muted small">Tiempo sugerido: 20 minutos.</p>
        <a class="btn primary" href="#/practicos/cortas">Practicar preguntas cortas</a>`;
    } else if (practicoTurn === 2) {
      step3Html = `<p>Hoy toca repasar un <strong>modelo de documento administrativo</strong>.</p>
        <p class="muted small">Tiempo sugerido: 20 minutos.</p>
        <a class="btn primary" href="#/practicos/modelos">Ver modelos de documentos</a>`;
    } else {
      step3Html = `<p><strong>Hoy no toca práctico.</strong> Si quieres adelantar, repasa una pregunta corta.</p>
        <a class="btn secondary" href="#/practicos/cortas">Repasar una pregunta corta</a>`;
    }
    const tasksHtml =
      Array.isArray(today.tasks) && today.tasks.length > 0
        ? `<ul class="task-list">${today.tasks
            .map(function (task) {
              return `<li><label class="task-item"><input type="checkbox" data-toggle-day="${esc(today.date)}" ${
                today.done ? "checked" : ""
              }><span>${esc(task)}</span></label></li>`;
            })
            .join("")}</ul>`
        : '<p class="muted">No hay tareas programadas para hoy. Genera un plan en la sección <a href="#/tecnicas">Técnicas</a>.</p>';
    const newsHtml =
      Array.isArray(news.items) && news.items.length > 0
        ? `<ul class="news-mini">${news.items
            .slice(0, 3)
            .map(function (item) {
              return `<li><span class="badge">${esc(newsTypeLabel(item.tipo))}</span> ${
                item.url ? extLink(item.url, item.titulo) : esc(item.titulo)
              } <span class="muted small">${esc(fmtDate(item.fecha))}</span></li>`;
            })
            .join("")}</ul>`
        : '<p class="muted">Aún no hay novedades registradas. Puedes comprobarlas en <a href="#/fechas">Fechas</a>.</p>';

    setMain(`
      <section class="hero">
        <p class="eyebrow">${esc(o.cuerpo || "Preparación de oposiciones")}</p>
        <h1>${esc(o.nombre || "Opo Alicante")}</h1>
        <p class="hero-countdown">${esc(countdownText)}</p>
        ${o.fecha_examen_texto && !examDate ? `<p class="muted">${esc(o.fecha_examen_texto)}</p>` : ""}
        ${notice}
        ${
          unreadNews > 0
            ? `<div class="notice news-unread-notice" role="status"><strong>Tienes ${unreadNews} ${unreadNews === 1 ? "novedad sin leer" : "novedades sin leer"}.</strong> <a href="#/fechas">Ver novedades</a></div>`
            : ""
        }
      </section>

      ${firstStepsHtml}

      ${renderGamificationPanel(state.gamification)}

      ${renderQuestionOfDayCard(questionOfDay)}

      <section class="stat-grid">
        <article class="stat-card"><p class="stat-label">Temas estudiados</p><p class="stat-value">${stats.topics_studied || 0}<span class="stat-total">/${totalTopics}</span></p></article>
        <article class="stat-card"><p class="stat-label">Precisión</p><p class="stat-value">${esc(pct(stats.accuracy))}</p></article>
        <article class="stat-card"><p class="stat-label">Preguntas vistas</p><p class="stat-value">${stats.questions_seen || 0}</p></article>
        <article class="stat-card"><p class="stat-label">Repasos pendientes</p><p class="stat-value">${stats.reviews_due || 0}</p></article>
      </section>

      <section class="card today-route" aria-labelledby="today-route-title">
        <div class="card-header">
          <h2 id="today-route-title">Ruta recomendada de hoy</h2>
          <span class="badge neutral">3 pasos</span>
        </div>
        <p class="muted small">Plan orientativo para hoy. Puedes hacer los pasos en el orden que mejor te venga.</p>
        <ol class="route-steps">
          <li class="route-step">
            <span class="route-step-num" aria-hidden="true">1</span>
            <div class="route-step-body">
              <h3>Repaso espaciado</h3>
              ${step1Html}
            </div>
          </li>
          <li class="route-step">
            <span class="route-step-num" aria-hidden="true">2</span>
            <div class="route-step-body">
              <h3>Tema o test</h3>
              ${step2Html}
            </div>
          </li>
          <li class="route-step">
            <span class="route-step-num" aria-hidden="true">3</span>
            <div class="route-step-body">
              <h3>Práctico si toca</h3>
              ${step3Html}
            </div>
          </li>
        </ol>
      </section>

      <div class="two-columns">
        <section class="card">
          <div class="card-header"><h2>Plan de hoy</h2><span class="muted small">${esc(fmtDate(today.date))}</span></div>
          ${tasksHtml}
        </section>

        <section class="card">
          <h2>Continuar</h2>
          <div class="quick-actions">
            <a class="btn primary" href="${studyHref}">Estudiar tema pendiente</a>
            <a class="btn secondary" href="#/tests/exam60">Simulacro 60</a>
            <a class="btn secondary" href="#/tests/review">Repaso</a>
            <a class="btn secondary" href="#/bandeja">Bandeja del funcionario</a>
            <a class="btn ghost" href="#/profe">Profe IA</a>
          </div>
          ${
            state.gamification && state.gamification.settings && !state.gamification.settings.focusMode
              ? `<p class="muted small">Racha actual: ${Number(state.gamification.streak_days) || 0} ${Number(state.gamification.streak_days) === 1 ? "día" : "días"} con actividad real.</p>`
              : ""
          }
        </section>
      </div>

      <section class="card">
        <div class="card-header"><h2>Últimas novedades</h2><a href="#/fechas" class="small">Ver todas</a></div>
        ${newsHtml}
      </section>
    `);

    main.querySelectorAll("[data-qod-option]").forEach(function (btn) {
      btn.addEventListener("click", async function () {
        if (btn.disabled) return;
        const chosen = Number(btn.getAttribute("data-qod-option"));
        main.querySelectorAll("[data-qod-option]").forEach(function (b) { b.disabled = true; });
        try {
          const res = await api("/api/question-of-day/answer", { method: "POST", body: { chosen: chosen } });
          if (token !== appState.routeToken) return;
          showGamificationToast(res.gamification);
          if (questionOfDay) {
            const card = document.getElementById("question-of-day-card");
            if (card) {
              card.innerHTML = `<div class="card-header"><h2 id="qod-title">Pregunta del día</h2><span class="badge neutral">${esc(questionOfDay.topic_title ? "Tema " + questionOfDay.topic + " · " + questionOfDay.topic_title : "Reto diario")}</span></div>
                <p class="qod-question">${esc(questionOfDay.question)}</p>
                <div class="qod-result">${questionOfDayAnsweredHtml(questionOfDay, res, chosen)}</div>`;
            }
          }
        } catch (error) {
          main.querySelectorAll("[data-qod-option]").forEach(function (b) { b.disabled = false; });
          window.alert("No se pudo comprobar la pregunta del día: " + (error.message || "error"));
        }
      });
    });

    main.querySelectorAll("[data-toggle-day]").forEach(function (checkbox) {
      checkbox.addEventListener("change", async function () {
        try {
          await api("/api/plan/toggle", { method: "POST", body: { date: checkbox.getAttribute("data-toggle-day") } });
          await viewInicio(token);
        } catch (error) {
          window.alert("No se pudo actualizar el plan: " + error.message);
          checkbox.checked = !checkbox.checked;
        }
      });
    });
  }

  function newsTypeLabel(tipo) {
    return (
      {
        ley: "Ley actualizada",
        boe: "BOE",
        rss: "Diputación",
        hito: "Seguimiento",
        plazo: "Plazo",
      }[tipo] || "Novedad"
    );
  }

  // ---------- Temario ----------
  async function viewTemario(token) {
    setMain('<div class="loading">Cargando temario…</div>');
    const results = await Promise.all([api("/api/state"), api("/api/topics")]);
    if (token !== appState.routeToken) return;
    const state = results[0];
    const topics = results[1];
    const o = state.oposicion || {};
    const blocks = Array.isArray(o.temario_bloques) ? o.temario_bloques : [];

    if (!topics || topics.length === 0) {
      setMain(
        emptyState(
          "Todavía no hay temas cargados",
          "El temario se está preparando o el directorio de contenido no incluye todavía archivos de temas. Cuando haya temas disponibles aparecerán aquí automáticamente.",
          '<a class="btn secondary" href="#/inicio">Volver al inicio</a>',
        ),
      );
      return;
    }

    const topicMap = new Map();
    topics.forEach(function (t) {
      topicMap.set(Number(t.id), t);
    });
    const used = new Set();
    const groups = [];

    blocks.forEach(function (block) {
      const list = (Array.isArray(block.temas) ? block.temas : [])
        .map(function (id) {
          return topicMap.get(Number(id));
        })
        .filter(Boolean);
      if (list.length > 0) {
        groups.push({ id: block.id, nombre: block.nombre, topics: list });
        list.forEach(function (t) {
          used.add(Number(t.id));
        });
      }
    });

    const remaining = topics.filter(function (t) {
      return !used.has(Number(t.id));
    });
    if (remaining.length > 0) {
      const byBlock = new Map();
      remaining.forEach(function (t) {
        const key = t.block || "otros";
        if (!byBlock.has(key)) byBlock.set(key, { id: key, nombre: t.block_name || "Otros temas", topics: [] });
        byBlock.get(key).topics.push(t);
      });
      byBlock.forEach(function (g) {
        groups.push(g);
      });
    }

    const studiedCount = topics.filter(function (t) {
      return t.studied;
    }).length;

    const groupsHtml = groups
      .map(function (group) {
        const cards = group.topics
          .map(function (t) {
            return `<article class="topic-card ${t.studied ? "studied" : ""}">
              <div class="topic-card-head">
                <span class="badge">Tema ${esc(t.id)}</span>
                <span class="badge ${t.studied ? "ok" : "neutral"}">${t.studied ? "Estudiado" : "Pendiente"}</span>
              </div>
              <h3><a href="#/temario/${esc(t.id)}">${esc(t.title)}</a></h3>
              <p class="muted">${esc(t.summary)}</p>
              <div class="topic-card-foot">
                <span class="small muted">${Number(t.question_count) || 0} preguntas</span>
                <div class="inline-actions">
                  <button type="button" class="btn small secondary" data-studied="${esc(t.id)}" data-value="${t.studied ? "0" : "1"}">${t.studied ? "Marcar pendiente" : "Marcar estudiado"}</button>
                  <a class="btn small primary" href="#/temario/${esc(t.id)}">Abrir</a>
                </div>
              </div>
            </article>`;
          })
          .join("");
        return `<section class="block-section">
          <div class="block-heading"><h2>Bloque ${esc(group.id)}</h2><span class="muted">${esc(group.nombre)}</span></div>
          <div class="card-grid">${cards}</div>
        </section>`;
      })
      .join("");

    setMain(`
      <div class="page-head">
        <div><p class="eyebrow">Temario</p><h1>Temario de la oposición</h1><p class="muted">${studiedCount} de ${topics.length} temas marcados como estudiados.</p></div>
        <div class="progress-ring-text"><span class="badge">${topics.length} temas cargados</span> ${origenBadge("ia")}</div>
      </div>
      ${groupsHtml}
    `);

    main.querySelectorAll("[data-studied]").forEach(function (button) {
      button.addEventListener("click", async function () {
        const id = button.getAttribute("data-studied");
        const studied = button.getAttribute("data-value") === "1";
        button.disabled = true;
        try {
          await api(`/api/topics/${encodeURIComponent(id)}/studied`, { method: "POST", body: { studied } });
          await viewTemario(token);
        } catch (error) {
          window.alert("No se pudo actualizar el tema: " + error.message);
          button.disabled = false;
        }
      });
    });
  }

  function buildTopicMarkdown(topic) {
    const lines = [];
    const lawLinks = Array.isArray(topic.law_links) ? topic.law_links : [];
    const mustKnow = Array.isArray(topic.must_know) ? topic.must_know : [];
    const pitfalls = Array.isArray(topic.pitfalls) ? topic.pitfalls : [];
    const mnemonics = Array.isArray(topic.mnemonics) ? topic.mnemonics : [];
    const tips = Array.isArray(topic.exam_tips) ? topic.exam_tips : [];
    const norms = Array.isArray(topic.key_norms) ? topic.key_norms : [];
    const addSection = function (title, items) {
      if (!items.length) return;
      lines.push(`## ${title}`);
      lines.push("");
      items.forEach(function (item) {
        lines.push(`- ${String(item == null ? "" : item).trim()}`);
      });
      lines.push("");
    };

    lines.push(`# Tema ${topic.id} — ${topic.title || ""}`);
    lines.push("");
    lines.push(`**Bloque ${topic.block || ""}${topic.block_name ? ` — ${topic.block_name}` : ""}**`);
    lines.push("");
    lines.push(`> Material de práctica (IA) — las bases oficiales prevalecen. Generado el ${fmtDate(todayLocalIso())}.`);
    lines.push("");
    if (topic.summary) {
      lines.push("## Resumen");
      lines.push("");
      lines.push(String(topic.summary).trim());
      lines.push("");
    }
    const esquema = highlightToMd(String(topic.esquema_md || "").trim());
    if (esquema) {
      lines.push("## Esquema rápido");
      lines.push("");
      lines.push(esquema);
      lines.push("");
    }
    lines.push("## Apuntes");
    lines.push("");
    lines.push(highlightToMd(String(topic.notes_md || "").trim()) || "(Sin apuntes)");
    lines.push("");
    addSection("Lo que debes memorizar", mustKnow);
    addSection("Errores típicos", pitfalls);
    addSection("Reglas mnemotécnicas", mnemonics);
    addSection("Consejos para el examen", tips);
    addSection("Normas clave", norms);
    if (lawLinks.length) {
      lines.push("## Leyes relacionadas");
      lines.push("");
      lawLinks.forEach(function (law) {
        const idPart = law.id ? ` (${law.id})` : "";
        const urlPart = law.url ? ` <${law.url}>` : "";
        lines.push(`- ${String(law.title || law.id || "").trim()}${idPart}${urlPart}`);
      });
      lines.push("");
    }
    return `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trim()}\n`;
  }

  async function viewTopic(token, id) {
    setMain('<div class="loading">Cargando tema…</div>');
    let topic;
    try {
      topic = await api(`/api/topics/${encodeURIComponent(id)}`);
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "Tema no disponible",
          error.status === 404 ? "No se ha encontrado este tema en el contenido cargado." : error.message,
          '<a class="btn secondary" href="#/temario">Volver al temario</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;

    const lawLinks = Array.isArray(topic.law_links) ? topic.law_links : [];
    const mustKnow = Array.isArray(topic.must_know) ? topic.must_know : [];
    const mnemonics = Array.isArray(topic.mnemonics) ? topic.mnemonics : [];
    const pitfalls = Array.isArray(topic.pitfalls) ? topic.pitfalls : [];
    const tips = Array.isArray(topic.exam_tips) ? topic.exam_tips : [];
    const norms = Array.isArray(topic.key_norms) ? topic.key_norms : [];
    const esquemaMd = String(topic.esquema_md || "").trim();
    const notesMd = String(topic.notes_md || "");
    const notesHighlighted = notesMd.indexOf("==") !== -1;
    const esquemaHighlighted = esquemaMd.indexOf("==") !== -1;
    const highlightNote =
      '<p class="muted small">Lo resaltado en amarillo son los datos clave que conviene memorizar.</p>';

    const list = function (items) {
      return `<ul>${items.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`;
    };

    const shortTitle = slugifyFilename(topic.title);
    const idLabel = /^\d+$/.test(String(topic.id)) ? String(topic.id).padStart(2, "0") : String(topic.id);
    setMain(`
      ${renderPrintHeaderHtml(
        `Tema ${topic.id} · Bloque ${topic.block || ""}${topic.block_name ? ` — ${topic.block_name}` : ""}`,
        topic.title || `Tema ${topic.id}`,
        `Material de práctica (IA) — las bases oficiales prevalecen · ${fmtDate(todayLocalIso())}`,
      )}
      <div class="page-head">
        <div>
          <a class="muted-link small" href="#/temario">Volver al temario</a>
          <p class="eyebrow">Tema ${esc(topic.id)} · Bloque ${esc(topic.block || "")}</p>
          <h1>${esc(topic.title)}</h1>
          <p class="muted">${esc(topic.block_name || "")} · <span class="badge origen-ia">Material de práctica (IA)</span></p>
        </div>
        <div class="topic-actions no-print">
          <button type="button" class="btn ${topic.studied ? "secondary" : "primary"}" id="btn-topic-studied">${topic.studied ? "Marcar como pendiente" : "Marcar como estudiado"}</button>
          <a class="btn secondary" href="#/tests/topic/${esc(topic.id)}">Test del tema</a>
          <a class="btn secondary" href="#/flashcards/audio?topic=${esc(topic.id)}&doc=esquema">Audio-repaso de este tema</a>
          <button type="button" class="btn ghost" id="btn-ask-ai">Preguntar al Profe IA</button>
          <button type="button" class="btn secondary" id="btn-topic-print">Imprimir / Guardar PDF</button>
          <button type="button" class="btn secondary" id="btn-topic-md">Descargar Markdown (.md)</button>
        </div>
      </div>

      ${
        esquemaMd
          ? `<section class="card scheme-card">
        <div class="card-header">
          <h2>Esquema rápido</h2>
          <div class="inline-actions">
            ${origenBadge("ia")}
            ${reportButtonHtml("esquema", String(topic.id), `${topic.title} · Esquema rápido`)}
          </div>
        </div>
        <div class="markdown-body">${markdown(esquemaMd)}</div>
        ${esquemaHighlighted || notesHighlighted ? highlightNote : ""}
      </section>`
          : ""
      }

      <div class="topic-layout">
        <article class="card notes-card">
          <div class="card-header">
            <h2>Apuntes</h2>
            <div class="inline-actions">
              ${origenBadge("ia")}
              ${reportButtonHtml("apunte", String(topic.id), topic.title)}
            </div>
          </div>
          <p class="muted small">Material de práctica (IA): contrasta siempre con las leyes y las bases oficiales.</p>
          ${!esquemaMd && notesHighlighted ? highlightNote : ""}
          <div class="markdown-body">${markdown(notesMd)}</div>
        </article>

        <aside class="topic-side">
          ${mustKnow.length ? `<section class="highlight-box"><h2>Lo que debes memorizar</h2>${list(mustKnow)}</section>` : ""}
          ${pitfalls.length ? `<section class="card"><h2>Errores típicos</h2>${list(pitfalls)}</section>` : ""}
          ${mnemonics.length ? `<section class="card"><h2>Reglas mnemotécnicas</h2>${list(mnemonics)}</section>` : ""}
          ${tips.length ? `<section class="card"><h2>Consejos para el examen</h2>${list(tips)}</section>` : ""}
          ${norms.length ? `<section class="card"><h2>Normas clave</h2>${list(norms)}</section>` : ""}
          ${
            lawLinks.length
              ? `<section class="card"><h2>Leyes relacionadas</h2><ul class="law-links">${lawLinks
                  .map(function (law) {
                    const urlHtml = law.url ? ` <span class="law-link-url small">${esc(law.url)}</span>` : "";
                    return `<li><a href="#/biblioteca/ley/${encodeURIComponent(law.id)}">${esc(law.title)}</a> <span class="muted small">(${esc(law.id)})</span>${urlHtml}</li>`;
                  })
                  .join("")}</ul></section>`
              : ""
          }
        </aside>
      </div>
    `);

    const studiedBtn = document.getElementById("btn-topic-studied");
    if (studiedBtn) {
      studiedBtn.addEventListener("click", async function () {
        studiedBtn.disabled = true;
        try {
          await api(`/api/topics/${encodeURIComponent(topic.id)}/studied`, {
            method: "POST",
            body: { studied: !topic.studied },
          });
          await viewTopic(token, id);
        } catch (error) {
          window.alert("No se pudo actualizar el tema: " + error.message);
          studiedBtn.disabled = false;
        }
      });
    }
    const askBtn = document.getElementById("btn-ask-ai");
    if (askBtn) {
      askBtn.addEventListener("click", function () {
        appState.pendingPrompt = `Explícame el Tema ${topic.id} (${topic.title}) de forma clara y con ejemplos.`;
        location.hash = "#/profe";
      });
    }
    const printBtn = document.getElementById("btn-topic-print");
    if (printBtn) {
      printBtn.addEventListener("click", function () {
        window.print();
      });
    }
    const mdBtn = document.getElementById("btn-topic-md");
    if (mdBtn) {
      mdBtn.addEventListener("click", function () {
        try {
          const content = buildTopicMarkdown(topic);
          const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
          downloadBlob(blob, `tema-${idLabel}-${shortTitle}.md`);
        } catch (error) {
          window.alert("No se pudo descargar el Markdown del tema: " + (error.message || "error desconocido"));
        }
      });
    }
  }

  // ---------- Mapa visual de temas ----------
  async function viewMapa(token) {
    setMain('<div class="loading">Cargando mapa de temas…</div>');
    let data;
    try {
      data = await api("/api/map");
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudo cargar el mapa",
          error.message || "Ha ocurrido un error al preparar el mapa de temas.",
          '<a class="btn secondary" href="#/mapa">Reintentar</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;
    const topics = Array.isArray(data.topics) ? data.topics : [];
    const blocks = Array.isArray(data.blocks) ? data.blocks : [];
    const statusLabel = {
      nuevo: "Sin empezar",
      explorando: "Explorando",
      practicando: "Practicando",
      repasar: "Toca repasar",
      dominado: "Dominado",
    };
    const topicMap = new Map();
    topics.forEach(function (t) { topicMap.set(Number(t.id), t); });
    const grouped = new Map();
    topics.forEach(function (t) {
      const key = t.block || "Otros";
      if (!grouped.has(key)) grouped.set(key, { id: key, nombre: t.block_name || "", topics: [] });
      grouped.get(key).topics.push(t);
    });
    const orderedGroups = [];
    blocks.forEach(function (b) {
      const id = String(b.id || "");
      if (grouped.has(id)) {
        const g = grouped.get(id);
        g.nombre = b.nombre || g.nombre;
        orderedGroups.push(g);
        grouped.delete(id);
      }
    });
    grouped.forEach(function (g) { orderedGroups.push(g); });

    const nodeHtml = function (t) {
      const acc = Number.isFinite(Number(t.accuracy)) ? Number(t.accuracy) : 0;
      const status = t.status || "nuevo";
      return `<article class="map-node status-${esc(status)}">
        <div class="map-node-head"><span class="map-node-id">Tema ${esc(t.id)}</span><span class="badge map-status">${esc(statusLabel[status] || status)}</span></div>
        <h3>${esc(t.title)}</h3>
        <p class="muted small">${t.seen ? `${esc(String(acc))} % acierto · ${esc(String(t.seen))} vistas` : `${esc(String(t.question_count || 0))} preguntas`}${t.due_reviews ? ` · ${esc(String(t.due_reviews))} repasos` : ""}${t.practico_hecho ? " · práctico hecho" : ""}</p>
        <div class="map-node-actions">
          <a class="btn small primary" href="#/temario/${encodeURIComponent(t.id)}">Tema</a>
          <a class="btn small secondary" href="#/tests/topic/${encodeURIComponent(t.id)}">Test</a>
          ${t.practico_id ? `<a class="btn small ghost" href="#/practicos/${encodeURIComponent(t.practico_id)}">Práctico</a>` : ""}
        </div>
      </article>`;
    };
    const groupsHtml = orderedGroups.length
      ? orderedGroups.map(function (g) {
          return `<section class="map-block" aria-label="Bloque ${esc(g.id)}">
            <div class="card-header"><h2>Bloque ${esc(g.id)}${g.nombre ? ` · ${esc(g.nombre)}` : ""}</h2><span class="muted small">${g.topics.length} temas</span></div>
            <div class="map-grid">${g.topics.map(nodeHtml).join("")}</div>
          </section>`;
        }).join("")
      : '<p class="muted">Todavía no hay temas cargados para dibujar el mapa.</p>';

    setMain(`
      <div class="page-head">
        <div><p class="eyebrow">Mapa</p><h1>Mapa visual de temas</h1><p class="muted">Cada isla es un tema. El color resume tu dominio: sin empezar, explorando, practicando, toca repasar o dominado. Puedes entrar directamente al tema, al test o al práctico relacionado.</p></div>
        <div class="inline-actions"><a class="btn secondary" href="#/inicio">Volver al inicio</a></div>
      </div>
      <div class="map-legend" aria-label="Leyenda del mapa">
        <span class="map-legend-item status-nuevo">Sin empezar</span>
        <span class="map-legend-item status-explorando">Explorando</span>
        <span class="map-legend-item status-practicando">Practicando</span>
        <span class="map-legend-item status-repasar">Toca repasar</span>
        <span class="map-legend-item status-dominado">Dominado</span>
      </div>
      ${groupsHtml}
    `);
  }

  // ---------- Bandeja de entrada del funcionario ----------
  async function viewInbox(token) {
    setMain('<div class="loading">Cargando bandeja del funcionario…</div>');
    let data;
    try {
      data = await api("/api/inbox");
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudo cargar la bandeja",
          error.message || "Ha ocurrido un error al preparar los mini-casos.",
          '<a class="btn secondary" href="#/bandeja">Reintentar</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;
    const cases = Array.isArray(data.cases) ? data.cases : [];
    const stats = data.stats || {};
    const caseHtml = function (c) {
      const answered = Boolean(c.answered);
      let body = "";
      if (!answered) {
        body = `<div class="inbox-options">${(c.opciones || [])
          .map(function (o) {
            return `<button type="button" class="btn secondary inbox-option-btn" data-inbox-case="${esc(c.id)}" data-inbox-option="${esc(o.id)}">${esc(o.texto)}</button>`;
          })
          .join("")}</div>`;
      } else {
        body = `<div class="inbox-result ${c.correct ? "ok" : "bad"}">
            <p><strong>${c.correct ? "Decisión correcta" : "Decisión incorrecta"}</strong></p>
            ${c.consequence ? `<p>${esc(c.consequence.texto)}</p><p class="small"><strong>Norma:</strong> ${esc(c.consequence.norma)}</p>` : ""}
          </div>
          <div class="inbox-option-results">${(c.opciones || [])
            .map(function (o) {
              const cls = o.correcta ? "correct" : o.id === c.chosen ? "wrong" : "neutral";
              const marks = o.correcta ? " · Correcta" : o.id === c.chosen ? " · Tu elección" : "";
              const detail = o.correcta || o.id === c.chosen ? `<p class="small muted">${esc(o.consecuencia)} (${esc(o.norma)})</p>` : "";
              return `<div class="inbox-option-result ${cls}"><p><strong>${String.fromCharCode(65 + (o.id.charCodeAt(0) - 97))}.</strong> ${esc(o.texto)}<span class="small">${marks}</span></p>${detail}</div>`;
            })
            .join("")}</div>`;
      }
      return `<article class="card inbox-case ${answered ? "answered" : ""}" data-case-id="${esc(c.id)}">
        <div class="card-header"><h2>${esc(c.titulo)}</h2><span class="badge neutral">Mini-caso</span></div>
        <p class="inbox-context">${esc(c.contexto)}</p>
        <p class="inbox-question"><strong>${esc(c.pregunta)}</strong></p>
        ${body}
        <div class="inline-actions inbox-links">
          <a class="btn ghost small" href="#/practicos">Ir a Prácticos</a>
          ${c.practico_id ? `<a class="btn secondary small" href="#/practicos/${encodeURIComponent(c.practico_id)}">Practicar supuesto relacionado (${esc(c.practico_id)})</a>` : ""}
        </div>
      </article>`;
    };
    setMain(`
      <div class="page-head">
        <div><p class="eyebrow">Bandeja del funcionario</p><h1>Mini-casos diarios</h1><p class="muted">Resuelve entre 3 y 5 situaciones reales de Diputación o de la AGE. Elige una actuación y verás su consecuencia legal con la norma y el artículo aplicables. Los casos cambian cada día y no bloquean nada.</p></div>
        <div class="inline-actions"><a class="btn secondary" href="#/practicos">Prácticos</a></div>
      </div>
      <section class="card inbox-summary">
        <div class="stat-grid">
          <article class="stat-card"><p class="stat-label">Casos de hoy</p><p class="stat-value">${Number(stats.correct) || 0}<span class="stat-total">/${Number(stats.total) || cases.length}</span></p></article>
          <article class="stat-card"><p class="stat-label">Respondidos hoy</p><p class="stat-value">${Number(stats.answered) || 0}</p></article>
          <article class="stat-card"><p class="stat-label">Aciertos históricos</p><p class="stat-value">${Number(stats.historical_correct) || 0}<span class="stat-total">/${Number(stats.historical_answered) || 0}</span></p></article>
        </div>
        <p class="muted small">Material de práctica orientativo: prevalece siempre la normativa y la interpretación de los órganos competentes.</p>
      </section>
      <section class="inbox-list">${cases.length ? cases.map(caseHtml).join("") : '<p class="muted">No hay casos disponibles hoy.</p>'}</section>
    `);
    main.querySelectorAll("[data-inbox-case]").forEach(function (btn) {
      btn.addEventListener("click", async function () {
        if (btn.disabled) return;
        main.querySelectorAll("[data-inbox-case]").forEach(function (b) { b.disabled = true; });
        try {
          const res = await api("/api/inbox/answer", {
            method: "POST",
            body: { case_id: btn.getAttribute("data-inbox-case"), chosen: btn.getAttribute("data-inbox-option") },
          });
          if (token !== appState.routeToken) return;
          showGamificationToast(res.gamification);
          await viewInbox(token);
        } catch (error) {
          main.querySelectorAll("[data-inbox-case]").forEach(function (b) { b.disabled = false; });
          window.alert("No se pudo registrar la respuesta: " + (error.message || "error"));
        }
      });
    });
  }

  async function viewArcadeTrueFalse(token) {
    setMain('<div class="loading">Preparando verdadero o falso…</div>');
    let data;
    try {
      data = await api("/api/arcade/truefalse?count=10");
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(emptyState("No se pudo cargar el reto", error.message || "Inténtalo de nuevo.", '<a class="btn secondary" href="#/tests">Volver a Tests</a>'));
      return;
    }
    if (token !== appState.routeToken) return;
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) {
      setMain(emptyState("No hay preguntas disponibles", "Carga contenido o inténtalo de nuevo más tarde.", '<a class="btn secondary" href="#/tests">Volver a Tests</a>'));
      return;
    }
    const state = { items: items, index: 0, answers: [], busy: false, startedAt: Date.now() };
    function render() {
      const item = state.items[state.index];
      const total = state.items.length;
      const progress = Math.round((state.index / total) * 100);
      setMain(`
        <section class="quiz-view arcade-view">
          <div class="quiz-header">
            <div><a href="#/tests" class="muted-link small">← Volver a Tests</a><p class="eyebrow">Verdadero / Falso rápido</p><h1>¿Es correcta la respuesta propuesta?</h1><p class="muted">Lee la pregunta y decide si la respuesta propuesta es verdadera o falsa.</p></div>
            <div class="quiz-meta"><span class="badge">${state.index + 1} / ${total}</span></div>
          </div>
          <div class="progress-bar"><span style="width:${progress}%"></span></div>
          <div class="quiz-card tf-card">
            <div class="quiz-question-meta"><span class="badge neutral">${item.topic ? `Tema ${esc(item.topic)}` : "Pregunta"}</span>${origenBadge("ia")}</div>
            <h2 class="quiz-question">${esc(item.question)}</h2>
            <div class="tf-proposed"><span class="muted small">Respuesta propuesta:</span><strong>${esc(item.proposed)}</strong></div>
            <div class="tf-actions">
              <button type="button" class="btn primary tf-btn" data-tf-choice="true">Verdadero</button>
              <button type="button" class="btn secondary tf-btn" data-tf-choice="false">Falso</button>
            </div>
          </div>
          <p class="muted small">También puedes usar la tecla V para verdadero y F para falso. Se corrige al terminar.</p>
        </section>
      `);
      const choose = function (value) {
        if (state.busy) return;
        state.busy = true;
        state.answers.push({ id: item.id, chosen: value, proposed: item.proposed });
        state.index += 1;
        state.busy = false;
        if (state.index >= state.items.length) {
          submit();
        } else {
          render();
        }
      };
      main.querySelectorAll("[data-tf-choice]").forEach(function (btn) {
        btn.addEventListener("click", function () { choose(btn.getAttribute("data-tf-choice")); });
      });
      if (state.keyHandler) document.removeEventListener("keydown", state.keyHandler);
      const keyHandler = function (event) {
        if (token !== appState.routeToken) { document.removeEventListener("keydown", keyHandler); return; }
        if (event.key === "v" || event.key === "V") { event.preventDefault(); choose("true"); }
        else if (event.key === "f" || event.key === "F") { event.preventDefault(); choose("false"); }
      };
      document.addEventListener("keydown", keyHandler);
      state.keyHandler = keyHandler;
    }
    async function submit() {
      if (state.keyHandler) document.removeEventListener("keydown", state.keyHandler);
      state.keyHandler = null;
      setMain('<div class="loading">Corrigiendo reto…</div>');
      try {
        const timeSec = Math.max(1, Math.round((Date.now() - state.startedAt) / 1000));
        const result = await api("/api/arcade/truefalse/submit", { method: "POST", body: { answers: state.answers, time_sec: timeSec } });
        if (token !== appState.routeToken) return;
        appState.lastResult = result;
        appState.lastResultMeta = { title: "Verdadero/Falso rápido", mode: "arcade_truefalse", practice: true, returnTo: "#/tests", quizSpec: { mode: "arcade_truefalse" }, timeSec: timeSec };
        showGamificationToast(result.gamification);
        location.hash = "#/tests/results";
      } catch (error) {
        if (token !== appState.routeToken) return;
        setMain(emptyState("No se pudo corregir el reto", error.message || "Inténtalo de nuevo.", '<a class="btn secondary" href="#/tests">Volver a Tests</a>'));
      }
    }
    render();
  }

  async function viewArcadeOrder(token) {
    setMain('<div class="loading">Preparando ordenar pasos…</div>');
    let data;
    try {
      data = await api("/api/arcade/order");
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(emptyState("No se pudo cargar el reto", error.message || "Inténtalo de nuevo.", '<a class="btn secondary" href="#/tests">Volver a Tests</a>'));
      return;
    }
    if (token !== appState.routeToken) return;
    const items = Array.isArray(data.items) ? data.items : [];
    if (!items.length) {
      setMain(emptyState("No hay ejercicios disponibles", "Inténtalo de nuevo más tarde.", '<a class="btn secondary" href="#/tests">Volver a Tests</a>'));
      return;
    }
    const state = { items: items, index: 0, orders: items.map(function (it) { return (it.steps || []).slice(); }), busy: false, startedAt: Date.now(), dragIndex: null };
    function render() {
      const item = state.items[state.index];
      const order = state.orders[state.index];
      const total = state.items.length;
      const progress = Math.round((state.index / total) * 100);
      const listHtml = order.map(function (step, idx) {
        return `<li class="order-step" draggable="true" data-order-idx="${idx}">
          <span class="order-step-num">${idx + 1}</span>
          <span class="order-step-text">${esc(step)}</span>
          <span class="order-step-controls">
            <button type="button" class="btn ghost small" data-order-up="${idx}" ${idx === 0 ? "disabled" : ""} aria-label="Subir paso">↑</button>
            <button type="button" class="btn ghost small" data-order-down="${idx}" ${idx === order.length - 1 ? "disabled" : ""} aria-label="Bajar paso">↓</button>
          </span>
        </li>`;
      }).join("");
      setMain(`
        <section class="quiz-view arcade-view">
          <div class="quiz-header">
            <div><a href="#/tests" class="muted-link small">← Volver a Tests</a><p class="eyebrow">Ordenar pasos</p><h1>${esc(item.prompt)}</h1><p class="muted">Arrastra los pasos o usa las flechas ↑ ↓ para ordenarlos de principio a fin.</p></div>
            <div class="quiz-meta"><span class="badge">${state.index + 1} / ${total}</span></div>
          </div>
          <div class="progress-bar"><span style="width:${progress}%"></span></div>
          <div class="quiz-card order-card">
            <ol class="order-list" id="order-list">${listHtml}</ol>
            <div class="quiz-actions">
              <button type="button" class="btn secondary" id="order-prev" ${state.index === 0 ? "disabled" : ""}>Anterior</button>
              <div class="spacer"></div>
              ${state.index < total - 1 ? '<button type="button" class="btn primary" id="order-next">Siguiente</button>' : '<button type="button" class="btn primary" id="order-submit">Comprobar todo</button>'}
            </div>
          </div>
          <p class="muted small">Cada ejercicio se guarda en tu repaso espaciado y, si fallas, aparece en Mis Fallos.</p>
        </section>
      `);
      const move = function (from, to) {
        if (to < 0 || to >= order.length || from === to) return;
        const arr = state.orders[state.index];
        const [moved] = arr.splice(from, 1);
        arr.splice(to, 0, moved);
        render();
      };
      main.querySelectorAll("[data-order-up]").forEach(function (btn) {
        btn.addEventListener("click", function () { move(Number(btn.getAttribute("data-order-up")), Number(btn.getAttribute("data-order-up")) - 1); });
      });
      main.querySelectorAll("[data-order-down]").forEach(function (btn) {
        btn.addEventListener("click", function () { move(Number(btn.getAttribute("data-order-down")), Number(btn.getAttribute("data-order-down")) + 1); });
      });
      main.querySelectorAll(".order-step").forEach(function (li) {
        li.addEventListener("dragstart", function (event) {
          state.dragIndex = Number(li.getAttribute("data-order-idx"));
          try { event.dataTransfer.setData("text/plain", String(state.dragIndex)); event.dataTransfer.effectAllowed = "move"; } catch (_e) {}
        });
        li.addEventListener("dragover", function (event) { event.preventDefault(); });
        li.addEventListener("drop", function (event) {
          event.preventDefault();
          const from = state.dragIndex;
          const to = Number(li.getAttribute("data-order-idx"));
          if (from !== null && Number.isFinite(from) && Number.isFinite(to)) move(from, to);
          state.dragIndex = null;
        });
      });
      const prevBtn = document.getElementById("order-prev");
      if (prevBtn) prevBtn.addEventListener("click", function () { if (state.index > 0) { state.index--; render(); } });
      const nextBtn = document.getElementById("order-next");
      if (nextBtn) nextBtn.addEventListener("click", function () { if (state.index < state.items.length - 1) { state.index++; render(); } });
      const submitBtn = document.getElementById("order-submit");
      if (submitBtn) submitBtn.addEventListener("click", submit);
    }
    async function submit() {
      if (state.busy) return;
      state.busy = true;
      setMain('<div class="loading">Corrigiendo orden…</div>');
      try {
        const timeSec = Math.max(1, Math.round((Date.now() - state.startedAt) / 1000));
        const answers = state.items.map(function (it, idx) { return { id: it.id, order: state.orders[idx] }; });
        const result = await api("/api/arcade/order/submit", { method: "POST", body: { answers: answers, time_sec: timeSec } });
        if (token !== appState.routeToken) return;
        appState.lastResult = result;
        appState.lastResultMeta = { title: "Ordenar pasos", mode: "arcade_order", practice: true, returnTo: "#/tests", quizSpec: { mode: "arcade_order" }, timeSec: timeSec };
        showGamificationToast(result.gamification);
        location.hash = "#/tests/results";
      } catch (error) {
        if (token !== appState.routeToken) return;
        state.busy = false;
        setMain(emptyState("No se pudo corregir el reto", error.message || "Inténtalo de nuevo.", '<a class="btn secondary" href="#/tests">Volver a Tests</a>'));
      }
    }
    render();
  }

  // ---------- Tests ----------
  async function viewTests(token) {
    setMain('<div class="loading">Cargando tests…</div>');
    const results = await Promise.all([
      api("/api/state"),
      api("/api/topics").catch(function () {
        return [];
      }),
      api("/api/exams").catch(function () {
        return [];
      }),
    ]);
    if (token !== appState.routeToken) return;
    const state = results[0];
    const topics = results[1];
    const exams = results[2];
    const o = state.oposicion || {};
    const blocks = Array.isArray(o.temario_bloques) ? o.temario_bloques : [];
    const stats = state.stats || {};
    const topicMap = new Map();
    topics.forEach(function (t) {
      topicMap.set(Number(t.id), t);
    });

    const topicButtons = [];
    const maxTopic = topics.reduce(function (max, t) {
      const id = Number(t && t.id);
      return Number.isFinite(id) && id > max ? id : max;
    }, 0) || 20;
    for (let i = 1; i <= maxTopic; i++) {
      const t = topicMap.get(i);
      const count = t ? Number(t.question_count) || 0 : 0;
      if (t && count > 0) {
        topicButtons.push(
          `<a class="topic-test-btn" href="#/tests/topic/${i}"><strong>Tema ${i}</strong><span>${count} preguntas</span></a>`,
        );
      } else {
        topicButtons.push(
          `<span class="topic-test-btn disabled" title="Sin preguntas cargadas"><strong>Tema ${i}</strong><span>${t ? "0 preguntas" : "No cargado"}</span></span>`,
        );
      }
    }

    const blockButtons = blocks.length
      ? blocks
          .map(function (b) {
            const temas = Array.isArray(b.temas) ? b.temas : [];
            const count = temas.reduce(function (acc, id) {
              const t = topicMap.get(Number(id));
              return acc + (t ? Number(t.question_count) || 0 : 0);
            }, 0);
            if (count > 0) {
              return `<a class="topic-test-btn" href="#/tests/block/${encodeURIComponent(b.id)}"><strong>Bloque ${esc(b.id)}</strong><span>${esc(b.nombre)} · ${count} preguntas</span></a>`;
            }
            return `<span class="topic-test-btn disabled" title="Sin preguntas cargadas"><strong>Bloque ${esc(b.id)}</strong><span>${esc(b.nombre)} · sin preguntas</span></span>`;
          })
          .join("")
      : '<p class="muted">No hay bloques definidos en la convocatoria.</p>';

    const examsHtml = exams.length
      ? `<ul class="exam-list">${exams
          .map(function (exam) {
            const count = Number(exam.scorable_count) || 0;
            if (count > 0) {
              return `<li><div><span class="exam-title-line"><strong>${esc(exam.titulo)}</strong> ${origenBadge(exam.origen || "oficial")}</span><br><span class="muted small">${esc(fmtDate(exam.fecha))} · ${esc(exam.organismo)} · ${count} preguntas puntuables</span></div><a class="btn small primary" href="#/tests/official/${encodeURIComponent(exam.id)}">Hacer examen</a></li>`;
            }
            return `<li><div><span class="exam-title-line"><strong>${esc(exam.titulo)}</strong> ${origenBadge(exam.origen || "oficial")}</span><br><span class="muted small">${esc(fmtDate(exam.fecha))} · sin respuestas oficiales disponibles</span></div><span class="badge neutral">No puntuable</span></li>`;
          })
          .join("")}</ul>`
      : '<p class="muted">Todavía no hay exámenes oficiales anteriores cargados.</p>';

    setMain(`
      <div class="page-head"><div><p class="eyebrow">Tests</p><h1>Practica con tests</h1><p class="muted">Elige el tipo de test que quieres hacer hoy.</p></div></div>

      <div class="notice origen-notice">
        <strong>Qué es cada cosa:</strong> los tests por tema, por bloque, el simulacro de 60 preguntas y el repaso espaciado son <strong>material de práctica (IA)</strong>. Los <strong>exámenes oficiales anteriores</strong> son <strong>material oficial</strong> de convocatorias pasadas.
      </div>

      <div class="card-grid tests-grid">
        <article class="card test-mode-card featured">
          <div class="inline-actions"><span class="badge">Simulacro</span> ${origenBadge("ia")}</div>
          <h2>Simulacro de 60 preguntas</h2>
          <p class="muted">60 preguntas aleatorias del temario, 60 minutos, 4 opciones, cada error resta 1/3 y se aprueba con 5/10. Mínimo exigido: 5/10 (no hay nota de corte publicada en las bases).</p>
          <div class="inline-actions">
            <a class="btn primary" href="#/tests/exam60">Comenzar simulacro</a>
            <a class="btn secondary" href="#/tests/hoja-respuestas">Hoja de respuestas</a>
            <a class="btn secondary" href="#/tests/historico">Histórico</a>
          </div>
        </article>

        <article class="card test-mode-card">
          <div class="inline-actions"><span class="badge">Repaso</span> ${origenBadge("ia")}</div>
          <h2>Repaso espaciado</h2>
          <p class="muted">Tienes ${stats.reviews_due || 0} ${Number(stats.reviews_due) === 1 ? "pregunta pendiente" : "preguntas pendientes"} de repasar según tu progreso.</p>
          <a class="btn secondary" href="#/tests/review">Repasar ahora</a>
        </article>

        <article class="card test-mode-card">
          <div class="inline-actions"><span class="badge neutral">Plantilla</span><span class="badge neutral">Imprimible</span></div>
          <h2>Hoja de respuestas OMR</h2>
          <p class="muted">Plantilla visual para practicar el traspaso de respuestas (40, 60 u 80 preguntas). Lista para imprimir en A4 en blanco y negro.</p>
          <a class="btn secondary" href="#/tests/hoja-respuestas">Abrir hoja de respuestas</a>
        </article>

        <article class="card test-mode-card">
          <div class="inline-actions"><span class="badge neutral">Evolución</span></div>
          <h2>Histórico de simulacros</h2>
          <p class="muted">Consulta tus intentos, tu mejor nota, la nota media y la gráfica de evolución de los simulacros.</p>
          <a class="btn secondary" href="#/tests/historico">Ver histórico de simulacros</a>
        </article>
      </div>

      <section class="card arcade-hub" aria-labelledby="arcade-hub-title">
        <div class="card-header"><h2 id="arcade-hub-title">Modos rápidos</h2><span class="badge neutral">Arcade de estudio</span></div>
        <p class="muted small">Retos breves para activar la memoria. Todo lo que falles o aciertes se guarda en Mis Fallos y en tu repetición espaciada; no bloquean contenido ni quitan vidas.</p>
        <div class="card-grid arcade-grid">
          <article class="card arcade-card"><div class="inline-actions"><span class="badge">60 s</span>${origenBadge("ia")}</div><h3>Reto 60 segundos</h3><p class="muted small">Responde cuantas más preguntas puedas en un minuto.</p><a class="btn primary" href="#/tests/blitz">Empezar reto</a></article>
          <article class="card arcade-card"><div class="inline-actions"><span class="badge neutral">Rápido</span>${origenBadge("ia")}</div><h3>Verdadero / Falso</h3><p class="muted small">Decide si la respuesta propuesta es correcta o no.</p><a class="btn secondary" href="#/tests/arcade/truefalse">Jugar ahora</a></article>
          <article class="card arcade-card"><div class="inline-actions"><span class="badge neutral">Cazar el error</span>${origenBadge("ia")}</div><h3>Error legal</h3><p class="muted small">Detecta la frase con un artículo o plazo incorrecto.</p><a class="btn secondary" href="#/tests/arcade/legal">Buscar el error</a></article>
          <article class="card arcade-card"><div class="inline-actions"><span class="badge neutral">Ordenar</span>${origenBadge("ia")}</div><h3>Ordenar pasos</h3><p class="muted small">Arrastra o mueve fases de un procedimiento y jerarquías.</p><a class="btn secondary" href="#/tests/arcade/order">Ordenar pasos</a></article>
          <article class="card arcade-card"><div class="inline-actions"><span class="badge neutral">5 preguntas</span>${origenBadge("ia")}</div><h3>Sesión exprés</h3><p class="muted small">Micro-sesión de 5 preguntas para cuando tienes poco tiempo.</p><a class="btn secondary" href="#/tests/expres">Empezar exprés</a></article>
        </div>
      </section>

      <section class="card">
        <div class="card-header"><h2>Tests por tema</h2>${origenBadge("ia")}</div>
        <p class="muted small">Cada tema tiene su propio banco de preguntas. En modo práctica ves la explicación al responder.</p>
        <div class="topic-test-grid">${topicButtons.join("")}</div>
      </section>

      <section class="card">
        <div class="card-header"><h2>Tests por bloque</h2>${origenBadge("ia")}</div>
        <div class="topic-test-grid block-grid">${blockButtons}</div>
      </section>

      <section class="card">
        <div class="card-header"><h2>Exámenes oficiales anteriores</h2>${origenBadge("oficial")}</div>
        <p class="muted small">Preguntas reales de convocatorias pasadas con su plantilla oficial cuando está disponible.</p>
        ${examsHtml}
      </section>
    `);
  }

  async function startQuiz(token, cfg) {
    clearQuizTimer();
    setMain('<div class="loading">Cargando preguntas…</div>');
    let questions = [];
    let title = "";
    let subtitle = "";
    let minutes = 0;
    let mode = "topic";
    let quizSpec = {};
    let practice = false;
    let backHref = "#/tests";
    let backLabel = "Volver a Tests";
    let returnTo = "#/tests";

    try {
      if (cfg.kind === "topic") {
        const results = await Promise.all([
          api(`/api/questions?topic=${encodeURIComponent(cfg.id)}`),
          api(`/api/topics/${encodeURIComponent(cfg.id)}`).catch(function () {
            return null;
          }),
        ]);
        if (token !== appState.routeToken) return;
        questions = results[0].questions || [];
        title = results[1] ? `Tema ${results[1].id}: ${results[1].title}` : `Test del tema ${cfg.id}`;
        subtitle = results[1]?.block_name || "Modo práctica";
        mode = "topic";
        quizSpec = { topic: Number(cfg.id) };
        practice = true;
      } else if (cfg.kind === "block") {
        const results = await Promise.all([
          api(`/api/questions?block=${encodeURIComponent(cfg.id)}`),
          api("/api/state").catch(function () {
            return null;
          }),
        ]);
        if (token !== appState.routeToken) return;
        questions = results[0].questions || [];
        const block = results[1]?.oposicion?.temario_bloques?.find(function (b) {
          return String(b.id) === String(cfg.id);
        });
        title = block ? `Bloque ${block.id}: ${block.nombre}` : `Test del bloque ${cfg.id}`;
        subtitle = "Modo práctica";
        mode = "block";
        quizSpec = { block: String(cfg.id) };
        practice = true;
      } else if (cfg.kind === "exam60") {
        const pack = await api("/api/questions?count=60&mode=exam");
        if (token !== appState.routeToken) return;
        questions = pack.questions || [];
        title = "Simulacro oficial de 60 preguntas";
        subtitle = "60 minutos · penalización −1/3 por error · aprobado 5/10";
        minutes = 60;
        mode = "exam";
        quizSpec = { count: 60, mode: "exam" };
        practice = false;
      } else if (cfg.kind === "official") {
        const exam = await api(`/api/exams/${encodeURIComponent(cfg.id)}`);
        if (token !== appState.routeToken) return;
        questions = exam.questions || [];
        title = exam.titulo || `Examen oficial ${cfg.id}`;
        subtitle = `${exam.fecha ? fmtDate(exam.fecha) + " · " : ""}Penalización ${exam.penalizacion || "1/3"} · ${questions.length} preguntas`;
        mode = "official";
        quizSpec = { exam_id: exam.id };
        practice = false;
      } else if (cfg.kind === "review") {
        const due = await api("/api/review-due");
        if (token !== appState.routeToken) return;
        questions = due.questions || [];
        title = "Repaso espaciado";
        subtitle = "Preguntas que toca repasar hoy";
        mode = "review";
        practice = true;
        quizSpec = { mode: "review", qids: questions.map(function (q) { return q.id; }) };
      } else if (cfg.kind === "fallos") {
        const params = new URLSearchParams();
        const source = cfg.params || {};
        Object.keys(source).forEach(function (key) {
          const value = source[key];
          if (value === undefined || value === null || value === "") return;
          params.set(key, String(value));
        });
        if (cfg.count) params.set("count", String(cfg.count));
        const pool = await api(`/api/fallos/pool?${params.toString()}`);
        if (token !== appState.routeToken) return;
        questions = pool.questions || [];
        title = cfg.count ? "Repaso rápido de mis fallos" : "Test solo de mis fallos";
        subtitle = cfg.count
          ? `Hasta ${cfg.count} preguntas falladas · modo práctica`
          : `${questions.length} preguntas falladas · modo práctica`;
        mode = "fallos";
        practice = true;
        quizSpec = { mode: "fallos", qids: questions.map(function (q) { return q.id; }) };
        backHref = "#/fallos";
        backLabel = "Volver a Mis Fallos";
        returnTo = "#/fallos";
      } else if (cfg.kind === "blitz") {
        const pack = await api("/api/questions?count=30&mode=exam");
        if (token !== appState.routeToken) return;
        questions = pack.questions || [];
        title = "Reto 60 segundos";
        subtitle = "Responde tantas preguntas como puedas en 60 segundos · cada acierto y fallo cuenta para tu repaso";
        minutes = 1;
        mode = "arcade_blitz";
        practice = false;
        quizSpec = { mode: "arcade_blitz", qids: questions.map(function (q) { return q.id; }) };
      } else if (cfg.kind === "expres") {
        const pack = await api("/api/questions?count=5&mode=exam");
        if (token !== appState.routeToken) return;
        questions = pack.questions || [];
        title = "Sesión exprés · 5 preguntas";
        subtitle = "Micro-sesión rápida en modo práctica con corrección inmediata";
        mode = "expres";
        practice = true;
        quizSpec = { mode: "expres", qids: questions.map(function (q) { return q.id; }) };
      } else if (cfg.kind === "arcade_legal") {
        const pack = await api("/api/arcade/legal-error?count=5");
        if (token !== appState.routeToken) return;
        questions = pack.questions || [];
        title = "Cazar el error legal";
        subtitle = "Señala la frase que contiene un artículo o plazo incorrecto · modo práctica";
        mode = "arcade_legal";
        practice = true;
        quizSpec = { mode: "arcade_legal", qids: questions.map(function (q) { return q.id; }) };
      }
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudo cargar el test",
          error.message || "Ha ocurrido un error al preparar las preguntas.",
          '<a class="btn secondary" href="#/tests">Volver a Tests</a>',
        ),
      );
      return;
    }

    if (questions.length === 0) {
      const message =
        cfg.kind === "review"
          ? "No tienes preguntas pendientes de repaso ahora mismo. Vuelve más tarde o haz un test para programar nuevos repasos."
          : cfg.kind === "fallos"
            ? "No hay preguntas de tus fallos con los filtros actuales. Prueba a quitar algún filtro o haz más tests para alimentar Mis Fallos."
            : "No hay preguntas disponibles para este test. Puede que el contenido aún no esté cargado.";
      const actions =
        cfg.kind === "fallos"
          ? '<a class="btn secondary" href="#/fallos">Volver a Mis Fallos</a>'
          : '<a class="btn secondary" href="#/tests">Volver a Tests</a>';
      setMain(emptyState("Sin preguntas disponibles", message, actions));
      return;
    }

    const quiz = {
      questions,
      answers: {},
      reveals: {},
      doubts: new Set(),
      index: 0,
      practice,
      mode,
      quizSpec,
      title,
      subtitle,
      minutes,
      backHref,
      backLabel,
      returnTo,
      startedAt: Date.now(),
      endAt: minutes > 0 ? Date.now() + minutes * 60000 : 0,
      timeByQuestion: {},
      questionEnteredAt: Date.now(),
      warned10: false,
      warned5: false,
      warningText: "",
      hints: {},
      navOpen: mode === "exam",
      busy: false,
      submitting: false,
    };

    function accountCurrentQuestionTime() {
      const current = quiz.questions[quiz.index];
      if (!current) return;
      const now = Date.now();
      const started = quiz.questionEnteredAt || now;
      const elapsed = Math.max(0, (now - started) / 1000);
      if (elapsed > 0) {
        quiz.timeByQuestion[current.id] = (quiz.timeByQuestion[current.id] || 0) + elapsed;
      }
      quiz.questionEnteredAt = now;
    }

    function showQuizStatus(text, kind) {
      const statusEl = document.getElementById("quiz-status");
      if (!statusEl) return;
      statusEl.className = `form-message ${kind || "info"}`;
      statusEl.textContent = text || "";
      statusEl.hidden = !text;
    }

    function focusCurrentQuestion() {
      const heading = document.getElementById("quiz-question-heading");
      if (heading) heading.focus();
    }

    function updateFullscreenButton() {
      const btn = document.getElementById("btn-fullscreen");
      if (!btn) return;
      const active = Boolean(document.fullscreenElement);
      btn.textContent = active ? "Salir de pantalla completa" : "Pantalla completa";
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }

    appState.fullscreenHandler = updateFullscreenButton;
    document.addEventListener("fullscreenchange", appState.fullscreenHandler);

    function renderQuizScreen() {
      if (token !== appState.routeToken) return;
      const q = quiz.questions[quiz.index];
      const total = quiz.questions.length;
      const answeredCount = quiz.questions.filter(function (x) {
        return typeof quiz.answers[x.id] === "number";
      }).length;
      const blankCount = total - answeredCount;
      const doubtCount = quiz.doubts.size;
      const reveal = quiz.reveals[q.id];
      const selected = quiz.answers[q.id];
      const isDoubt = quiz.doubts.has(q.id);
      const hintText = quiz.hints[q.id] || "";
      const progress = Math.round(((quiz.index + 1) / total) * 100);
      const isFullscreen = Boolean(document.fullscreenElement);
      const optionsHtml = (q.options || [])
        .map(function (opt, idx) {
          let cls = "option-btn";
          if (reveal) {
            if (idx === reveal.answer) cls += " correct";
            else if (idx === selected && !reveal.correct) cls += " wrong";
          } else if (selected === idx) {
            cls += " selected";
          }
          const disabled = reveal || quiz.busy ? "disabled" : "";
          return `<button type="button" class="${cls}" data-option="${idx}" ${disabled}><span class="option-letter">${String.fromCharCode(65 + idx)}</span><span>${esc(opt)}</span></button>`;
        })
        .join("");
      const feedback = reveal
        ? `<div class="feedback ${reveal.correct ? "ok" : "bad"}">
            <p><strong>${reveal.correct ? "Respuesta correcta" : "Respuesta incorrecta"}</strong></p>
            <p>Respuesta correcta: ${esc((q.options || [])[reveal.answer] || "")}</p>
            ${reveal.explanation ? `<p>${esc(reveal.explanation)}</p>` : ""}
          </div>`
        : "";
      const timerHtml =
        minutes > 0
          ? `<span class="timer" id="quiz-timer" aria-label="Tiempo restante">${formatClock(Math.max(0, Math.floor((quiz.endAt - Date.now()) / 1000)))}</span>`
          : "";
      const fullscreenHtml =
        minutes > 0
          ? `<button type="button" class="btn ghost small" id="btn-fullscreen" aria-pressed="${isFullscreen ? "true" : "false"}">${isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"}</button>`
          : "";
      const doubtHtml = quiz.practice
        ? ""
        : `<button type="button" class="btn ghost small ${isDoubt ? "active" : ""}" id="btn-doubt" aria-pressed="${isDoubt ? "true" : "false"}">${isDoubt ? "Duda marcada" : "Marcar duda"}</button>`;
      const navButtons = quiz.questions
        .map(function (x, idx) {
          const answered = typeof quiz.answers[x.id] === "number";
          const doubt = quiz.doubts.has(x.id);
          const current = idx === quiz.index;
          const status = `${answered ? "respondida" : "en blanco"}${doubt ? ", marcada como duda" : ""}${current ? ", actual" : ""}`;
          const classes = `quiz-nav-btn ${answered ? "is-answered" : "is-blank"}${doubt ? " is-doubt" : ""}${current ? " is-current" : ""}`;
          return `<button type="button" class="${classes}" data-jump="${idx}" aria-label="Pregunta ${idx + 1}: ${status}"${current ? ' aria-current="true"' : ""}>${idx + 1}</button>`;
        })
        .join("");
      const navigatorHtml =
        total > 1
          ? `<details class="quiz-nav-panel"${quiz.navOpen ? " open" : ""}>
              <summary class="quiz-nav-summary">Navegador de preguntas · ${answeredCount} respondidas · ${blankCount} en blanco · ${doubtCount} ${doubtCount === 1 ? "duda" : "dudas"}</summary>
              <div class="quiz-nav-legend" aria-hidden="true">
                <span class="quiz-nav-legend-item"><span class="quiz-nav-swatch is-answered"></span>Respondida</span>
                <span class="quiz-nav-legend-item"><span class="quiz-nav-swatch is-blank"></span>En blanco</span>
                <span class="quiz-nav-legend-item"><span class="quiz-nav-swatch is-doubt"></span>Duda</span>
                <span class="quiz-nav-legend-item"><span class="quiz-nav-swatch is-current"></span>Actual</span>
              </div>
              <div class="quiz-nav-grid" role="group" aria-label="Ir a una pregunta">${navButtons}</div>
            </details>`
          : "";

      setMain(`
        <section class="quiz-view">
          <div class="quiz-header">
            <div>
              <a href="${esc(quiz.backHref || "#/tests")}" class="muted-link small">${esc(quiz.backLabel || "Volver a Tests")}</a>
              <h1>${esc(quiz.title)}</h1>
              ${quiz.subtitle ? `<p class="muted">${esc(quiz.subtitle)}</p>` : ""}
            </div>
            <div class="quiz-meta">${fullscreenHtml}${timerHtml}<span class="badge">${quiz.index + 1} / ${total}</span></div>
          </div>
          <div class="progress-bar"><span style="width:${progress}%"></span></div>
          <div class="quiz-warning" id="quiz-warning" role="alert"${quiz.warningText ? "" : " hidden"}>${esc(quiz.warningText || "")}</div>
          ${navigatorHtml}
          <div class="quiz-card">
            <div class="quiz-question-top">
              <div class="quiz-question-meta">
                <span class="badge">Pregunta ${quiz.index + 1}</span>
                ${origenBadge(q.origen)}
                ${q.topic ? `<span class="badge neutral">Tema ${esc(q.topic)}</span>` : ""}
                ${doubtHtml}
                ${quiz.practice ? `<button type="button" class="btn ghost small" id="btn-hint" ${hintText ? "disabled" : ""}>Pista</button>` : ""}
              </div>
              ${reportButtonHtml("pregunta", q.id, q.question)}
            </div>
            <h2 class="quiz-question" id="quiz-question-heading" tabindex="-1">${esc(q.question)}</h2>
            ${hintText ? `<div class="hint-box" id="quiz-hint" role="note"><strong>Pista:</strong> ${esc(hintText)}</div>` : ""}
            <div class="options" id="quiz-options">${optionsHtml}</div>
            ${feedback}
          </div>
          <div class="quiz-actions">
            <button type="button" class="btn secondary" id="btn-prev" ${quiz.index === 0 ? "disabled" : ""}>Anterior</button>
            <div class="spacer"></div>
            ${quiz.practice ? "" : '<button type="button" class="btn secondary" id="btn-skip" title="Dejar esta pregunta en blanco y avanzar">Saltar</button>'}
            ${quiz.practice ? "" : '<button type="button" class="btn secondary" id="btn-next-doubt">Ir a siguiente duda</button>'}
            ${quiz.index < total - 1 ? '<button type="button" class="btn secondary" id="btn-next">Siguiente</button>' : ""}
            <button type="button" class="btn primary" id="btn-finish">Finalizar</button>
          </div>
          <p class="muted small">${
            quiz.practice
              ? "Modo práctica: al responder verás la corrección y la explicación."
              : `Respondidas: ${answeredCount} de ${total}. En blanco: ${blankCount}. Dudas: ${doubtCount}. Puedes cambiar tus respuestas antes de finalizar.`
          }</p>
          <div id="quiz-status" class="form-message info" role="status" hidden></div>
          <div id="quiz-error" class="form-message error" hidden></div>
        </section>
      `);
      const warningEl = document.getElementById("quiz-warning");
      if (warningEl) {
        warningEl.hidden = !quiz.warningText;
        warningEl.textContent = quiz.warningText || "";
      }
      const navPanel = main.querySelector(".quiz-nav-panel");
      if (navPanel) {
        navPanel.addEventListener("toggle", function () {
          quiz.navOpen = navPanel.open;
        });
      }

      main.querySelectorAll("[data-option]").forEach(function (button) {
        button.addEventListener("click", async function () {
          const idx = Number(button.getAttribute("data-option"));
          if (quiz.busy || quiz.reveals[q.id]) return;
          accountCurrentQuestionTime();
          if (quiz.practice) {
            quiz.busy = true;
            button.disabled = true;
            let success = false;
            try {
              const response = await api("/api/attempts/answer", {
                method: "POST",
                body: { qid: q.id, chosen: idx },
              });
              if (token !== appState.routeToken) return;
              quiz.answers[q.id] = idx;
              quiz.reveals[q.id] = response;
              success = true;
            } catch (error) {
              const errorEl = document.getElementById("quiz-error");
              if (errorEl) {
                errorEl.hidden = false;
                errorEl.textContent = "No se pudo comprobar la respuesta: " + error.message;
              }
            } finally {
              quiz.busy = false;
            }
            if (success) renderQuizScreen();
            else if (token === appState.routeToken) button.disabled = false;
          } else {
            quiz.answers[q.id] = idx;
            renderQuizScreen();
          }
        });
      });

      const hintBtn = document.getElementById("btn-hint");
      if (hintBtn) {
        hintBtn.addEventListener("click", async function () {
          if (quiz.hints[q.id]) return;
          hintBtn.disabled = true;
          try {
            const res = await api(`/api/questions/${encodeURIComponent(q.id)}/hint`);
            if (token !== appState.routeToken) return;
            quiz.hints[q.id] = res.hint || "";
            renderQuizScreen();
          } catch (_error) {
            if (hintBtn) hintBtn.disabled = false;
          }
        });
      }

      const fullscreenBtn = document.getElementById("btn-fullscreen");
      if (fullscreenBtn) {
        fullscreenBtn.addEventListener("click", async function () {
          try {
            if (document.fullscreenElement) {
              if (document.exitFullscreen) await document.exitFullscreen();
            } else if (document.documentElement.requestFullscreen) {
              await document.documentElement.requestFullscreen();
            } else {
              showQuizStatus("Tu navegador no permite pantalla completa; puedes hacer el simulacro igualmente.", "info");
              return;
            }
          } catch (_error) {
            showQuizStatus("No se pudo activar la pantalla completa; puedes hacer el simulacro igualmente.", "info");
          }
          updateFullscreenButton();
        });
      }

      const doubtBtn = document.getElementById("btn-doubt");
      if (doubtBtn) {
        doubtBtn.addEventListener("click", function () {
          accountCurrentQuestionTime();
          if (quiz.doubts.has(q.id)) quiz.doubts.delete(q.id);
          else quiz.doubts.add(q.id);
          renderQuizScreen();
        });
      }
      main.querySelectorAll("[data-jump]").forEach(function (button) {
        button.addEventListener("click", function () {
          const targetIdx = Number(button.getAttribute("data-jump"));
          if (!Number.isFinite(targetIdx) || targetIdx < 0 || targetIdx >= total || targetIdx === quiz.index) return;
          accountCurrentQuestionTime();
          quiz.index = targetIdx;
          renderQuizScreen();
          focusCurrentQuestion();
        });
      });
      const prevBtn = document.getElementById("btn-prev");
      if (prevBtn) {
        prevBtn.addEventListener("click", function () {
          if (quiz.index > 0) {
            accountCurrentQuestionTime();
            quiz.index--;
            renderQuizScreen();
            focusCurrentQuestion();
          }
        });
      }
      const nextBtn = document.getElementById("btn-next");
      if (nextBtn) {
        nextBtn.addEventListener("click", function () {
          if (quiz.index < total - 1) {
            accountCurrentQuestionTime();
            quiz.index++;
            renderQuizScreen();
            focusCurrentQuestion();
          }
        });
      }
      const skipBtn = document.getElementById("btn-skip");
      if (skipBtn) {
        skipBtn.addEventListener("click", function () {
          if (quiz.busy || quiz.submitting) return;
          accountCurrentQuestionTime();
          delete quiz.answers[q.id];
          if (quiz.index < total - 1) {
            quiz.index++;
          } else {
            const firstBlank = quiz.questions.findIndex(function (x, idx) {
              return idx !== quiz.index && typeof quiz.answers[x.id] !== "number";
            });
            if (firstBlank >= 0) quiz.index = firstBlank;
          }
          renderQuizScreen();
          focusCurrentQuestion();
        });
      }
      const nextDoubtBtn = document.getElementById("btn-next-doubt");
      if (nextDoubtBtn) {
        nextDoubtBtn.addEventListener("click", function () {
          const doubts = [];
          quiz.questions.forEach(function (x, idx) {
            if (quiz.doubts.has(x.id)) doubts.push(idx);
          });
          if (!doubts.length) {
            showQuizStatus("No hay preguntas marcadas como duda. Usa «Marcar duda» para añadir alguna.", "info");
            return;
          }
          let targetIdx = doubts.find(function (idx) {
            return idx > quiz.index;
          });
          if (targetIdx === undefined) {
            targetIdx = doubts.find(function (idx) {
              return idx !== quiz.index;
            });
          }
          if (targetIdx === undefined) {
            showQuizStatus("Estás en la única pregunta marcada como duda.", "info");
            return;
          }
          accountCurrentQuestionTime();
          quiz.index = targetIdx;
          renderQuizScreen();
          focusCurrentQuestion();
        });
      }
      const finishBtn = document.getElementById("btn-finish");
      if (finishBtn) {
        finishBtn.addEventListener("click", function () {
          if (quiz.busy || quiz.submitting) return;
          const blanks = quiz.questions.filter(function (x) {
            return typeof quiz.answers[x.id] !== "number";
          }).length;
          const doubts = quiz.doubts.size;
          if (!quiz.practice && (blanks > 0 || doubts > 0 || quiz.mode === "exam")) {
            if (
              !window.confirm(
                `Preguntas en blanco: ${blanks}. Dudas marcadas: ${doubts}. ¿Finalizar de todos modos?`,
              )
            ) {
              return;
            }
          }
          accountCurrentQuestionTime();
          submitQuiz();
        });
      }
    }

    async function submitQuiz() {
      if (quiz.submitting) return;
      accountCurrentQuestionTime();
      quiz.submitting = true;
      quiz.busy = true;
      const finishBtn = document.getElementById("btn-finish");
      if (finishBtn) {
        finishBtn.disabled = true;
        finishBtn.textContent = "Corrigiendo…";
      }
      const answers = {};
      const timePerQuestion = {};
      quiz.questions.forEach(function (q) {
        const value = quiz.answers[q.id];
        answers[q.id] = typeof value === "number" ? value : null;
        const seconds = Number(quiz.timeByQuestion[q.id] || 0);
        timePerQuestion[q.id] = Math.max(0, Math.round(seconds * 10) / 10);
      });
      const elapsedSec = Math.max(0, Math.round((Date.now() - quiz.startedAt) / 1000));
      const body = {
        mode: quiz.mode,
        quiz_spec: quiz.quizSpec,
        answers,
        time_sec: elapsedSec,
        time_per_question: timePerQuestion,
      };
      if (quiz.practice) body.update_progress = false;
      try {
        const result = await api("/api/attempts", { method: "POST", body });
        if (token !== appState.routeToken) return;
        clearQuizTimer();
        appState.lastResult = result;
        appState.lastResultMeta = {
          title: quiz.title,
          mode: quiz.mode,
          practice: quiz.practice,
          returnTo: quiz.returnTo,
          quizSpec: quiz.quizSpec,
          timeSec: elapsedSec,
          timeByQuestion: timePerQuestion,
          record: Boolean(result.record),
        };
        if (result.gamification) showGamificationToast(result.gamification);
        location.hash = "#/tests/results";
      } catch (error) {
        quiz.submitting = false;
        quiz.busy = false;
        const errorEl = document.getElementById("quiz-error");
        if (errorEl) {
          errorEl.hidden = false;
          errorEl.textContent = "No se pudo corregir el test: " + error.message;
        }
        if (finishBtn) {
          finishBtn.disabled = false;
          finishBtn.textContent = "Finalizar";
        }
      }
    }

    if (minutes > 0) {
      appState.quizTimer = setInterval(function () {
        const remaining = Math.max(0, Math.floor((quiz.endAt - Date.now()) / 1000));
        const timerEl = document.getElementById("quiz-timer");
        if (timerEl) timerEl.textContent = formatClock(remaining);
        if (remaining <= 600 && !quiz.warned10) {
          quiz.warned10 = true;
          quiz.warningText = "Quedan 10 minutos para finalizar el simulacro.";
          const warningEl = document.getElementById("quiz-warning");
          if (warningEl) {
            warningEl.hidden = false;
            warningEl.textContent = quiz.warningText;
          }
        }
        if (remaining <= 300 && !quiz.warned5) {
          quiz.warned5 = true;
          quiz.warningText = "Quedan 5 minutos para finalizar el simulacro.";
          const warningEl = document.getElementById("quiz-warning");
          if (warningEl) {
            warningEl.hidden = false;
            warningEl.textContent = quiz.warningText;
          }
        }
        if (remaining <= 0) {
          clearQuizTimer();
          if (!quiz.submitting && token === appState.routeToken) {
            showQuizStatus("Tiempo agotado. Entregando tus respuestas…", "info");
            accountCurrentQuestionTime();
            submitQuiz();
          }
        }
      }, 1000);
    }

    renderQuizScreen();
  }

  function renderExamReportHtml(result, details, meta) {
    const topicMap = new Map();
    details.forEach(function (d) {
      const isBlank =
        d.chosen === null ||
        d.chosen === undefined ||
        d.correct === null ||
        d.correct === undefined;
      const isWrong = d.correct === false;
      if (!isBlank && !isWrong) return;
      const hasTopic = d.topic !== null && d.topic !== undefined && d.topic !== "";
      const key = hasTopic ? String(d.topic) : "__sin_tema__";
      let entry = topicMap.get(key);
      if (!entry) {
        entry = { topic: hasTopic ? d.topic : null, wrong: 0, blank: 0, total: 0 };
        topicMap.set(key, entry);
      }
      if (isWrong) entry.wrong++;
      else entry.blank++;
      entry.total++;
    });
    const topicRows = Array.from(topicMap.values()).sort(function (a, b) {
      if (b.total !== a.total) return b.total - a.total;
      return String(a.topic == null ? "" : a.topic).localeCompare(String(b.topic == null ? "" : b.topic), "es", {
        numeric: true,
      });
    });
    const topicListHtml = topicRows.length
      ? `<ul class="exam-report-topic-list">${topicRows
          .map(function (item) {
            const hasTopic = item.topic !== null && item.topic !== undefined && item.topic !== "";
            const label = hasTopic ? `Tema ${esc(item.topic)}` : "Sin tema";
            const parts = [];
            if (item.wrong) parts.push(`${item.wrong} ${item.wrong === 1 ? "fallo" : "fallos"}`);
            if (item.blank) parts.push(`${item.blank} en blanco`);
            const link = hasTopic
              ? ` <a class="exam-report-topic-link" href="#/temario/${encodeURIComponent(item.topic)}">Repasar tema ${esc(item.topic)}</a>`
              : "";
            return `<li class="exam-report-topic"><span class="exam-report-topic-text"><strong>${label}</strong>: ${parts.join(", ")}</span>${link}</li>`;
          })
          .join("")}</ul>`
      : '<p class="muted">No hay preguntas falladas ni en blanco en este simulacro.</p>';

    const timeMap = meta.timeByQuestion || meta.timePerQuestion || meta.time_per_question || {};
    const detailById = new Map();
    details.forEach(function (d) {
      if (d && d.id !== null && d.id !== undefined) detailById.set(String(d.id), d);
    });
    const ranked = Object.keys(timeMap || {})
      .map(function (qid) {
        const seconds = Number(timeMap[qid]);
        return {
          qid: qid,
          seconds: Number.isFinite(seconds) ? seconds : 0,
          detail: detailById.get(String(qid)),
        };
      })
      .filter(function (item) {
        return item.seconds > 0;
      })
      .sort(function (a, b) {
        return b.seconds - a.seconds;
      })
      .slice(0, 10);
    let timeHtml = "";
    if (ranked.length) {
      const totalTime = Number(meta.timeSec || 0);
      const timeRows = ranked
        .map(function (item) {
          const d = item.detail;
          const questionText = d && d.question ? reportText(d.question, 95) : String(item.qid);
          const hasTopic = d && d.topic !== null && d.topic !== undefined && d.topic !== "";
          const topicLink = hasTopic
            ? ` <a class="exam-report-time-topic" href="#/temario/${encodeURIComponent(d.topic)}">Tema ${esc(d.topic)}</a>`
            : "";
          return `<li class="exam-report-time-item"><span class="exam-report-time-question">${esc(questionText)}</span><span class="exam-report-time-meta"><span class="exam-report-time-value">${esc(formatDuration(item.seconds))}</span>${topicLink}</span></li>`;
        })
        .join("");
      timeHtml = `<div class="exam-report-block">
        <h3>Preguntas que más tiempo te consumen</h3>
        ${totalTime > 0 ? `<p class="muted small">Tiempo total empleado: ${esc(formatDuration(totalTime))}.</p>` : ""}
        <ol class="exam-report-time-list">${timeRows}</ol>
      </div>`;
    }

    return `<section class="card exam-report" id="informe-simulacro">
      <div class="card-header">
        <h2>Informe del simulacro</h2>
        <span class="badge ${result.passed ? "ok" : "bad"}">${result.passed ? "Aprobado" : "No aprobado"}</span>
      </div>
      <div class="exam-report-stats">
        <div class="exam-report-stat"><span class="stat-label">Nota estimada</span><strong class="exam-report-value">${esc(nota(result.score))}/10</strong></div>
        <div class="exam-report-stat"><span class="stat-label">Aciertos</span><strong class="exam-report-value">${result.correct}</strong></div>
        <div class="exam-report-stat"><span class="stat-label">Errores</span><strong class="exam-report-value">${result.wrong}</strong></div>
        <div class="exam-report-stat"><span class="stat-label">En blanco</span><strong class="exam-report-value">${result.blank}</strong></div>
        <div class="exam-report-stat"><span class="stat-label">Resultado</span><strong class="exam-report-value ${result.passed ? "exam-report-pass" : "exam-report-fail"}">${result.passed ? "Aprobado" : "No aprobado"}</strong></div>
      </div>
      <p class="notice">Mínimo exigido: 5/10 (no hay nota de corte publicada en las bases).</p>
      <div class="exam-report-columns">
        <div class="exam-report-block">
          <h3>Temas a repasar</h3>
          ${topicListHtml}
        </div>
        ${timeHtml}
      </div>
      <div class="inline-actions">
        <a class="btn primary" href="#/fallos">Ir a Mis Fallos</a>
        <a class="btn secondary" href="#/tests/historico">Ver histórico de simulacros</a>
      </div>
    </section>`;
  }

  function viewResults(token) {
    clearQuizTimer();
    const result = appState.lastResult;
    if (!result) {
      setMain(
        emptyState(
          "No hay resultados que mostrar",
          "Haz un test para ver aquí tu nota y la revisión de cada pregunta.",
          '<a class="btn secondary" href="#/tests">Ir a Tests</a>',
        ),
      );
      return;
    }
    const meta = appState.lastResultMeta || {};
    const details = Array.isArray(result.details) ? result.details : [];
    const isSimulacro =
      meta.mode === "exam" ||
      (meta.quizSpec && meta.quizSpec.mode === "exam") ||
      result.mode === "exam";
    const isArcade = typeof meta.mode === "string" && meta.mode.indexOf("arcade") === 0;
    const reward = result.gamification;
    const showReward = Boolean(reward && !focusModeActive());
    const examReportHtml = isSimulacro ? renderExamReportHtml(result, details, meta) : "";
    const detailsHtml = details
      .map(function (d, idx) {
        const optionsHtml = (d.options || [])
          .map(function (opt, i) {
            let cls = "review-option";
            if (d.answer !== null && d.answer !== undefined && i === d.answer) cls += " correct";
            if (d.chosen !== null && d.chosen !== undefined && i === d.chosen && d.chosen !== d.answer) cls += " wrong";
            const tags = [];
            if (d.chosen === i) tags.push("Tu respuesta");
            if (d.answer === i) tags.push("Correcta");
            return `<li class="${cls}"><span class="option-letter">${String.fromCharCode(65 + i)}</span><span>${esc(opt)}${
              tags.length ? ` <span class="tag">${tags.join(" · ")}</span>` : ""
            }</span></li>`;
          })
          .join("");
        const statusBadge =
          d.chosen === null || d.chosen === undefined
            ? '<span class="badge neutral">En blanco</span>'
            : d.correct
              ? '<span class="badge ok">Correcta</span>'
              : '<span class="badge bad">Incorrecta</span>';
        const chosenText =
          d.chosen === null || d.chosen === undefined
            ? "En blanco"
            : `${String.fromCharCode(65 + d.chosen)}. ${(d.options || [])[d.chosen] || ""}`;
        const answerText =
          d.answer === null || d.answer === undefined
            ? "Sin respuesta oficial disponible"
            : `${String.fromCharCode(65 + d.answer)}. ${(d.options || [])[d.answer] || ""}`;
        return `<article class="review-card ${d.correct ? "is-correct" : d.chosen === null || d.chosen === undefined ? "is-blank" : "is-wrong"}">
          <header>
            <span class="review-index">${idx + 1}</span>
            ${statusBadge}
            ${d.topic ? `<span class="badge">Tema ${esc(d.topic)}</span>` : ""}
            ${origenBadge(d.origen)}
            ${reportButtonHtml("pregunta", d.id || "", d.question)}
          </header>
          <h3>${esc(d.question)}</h3>
          <ul class="review-options">${optionsHtml}</ul>
          <p class="review-answer"><strong>Tu respuesta:</strong> ${esc(chosenText)}<br><strong>Respuesta correcta:</strong> ${esc(answerText)}</p>
          ${d.explanation ? `<div class="explanation"><strong>Explicación:</strong> ${esc(d.explanation)}</div>` : ""}
        </article>`;
      })
      .join("");

    setMain(`
      ${renderPrintHeaderHtml(
        isSimulacro ? "Tests · Simulacro" : "Tests · Resultado",
        meta.title || "Resultado del test",
        `Material de práctica (IA) — las bases oficiales prevalecen · ${fmtDate(todayLocalIso())}`,
      )}
      <div class="page-head">
        <div><p class="eyebrow">Resultado</p><h1>${esc(meta.title || "Resultado del test")}</h1></div>
        <div class="inline-actions no-print">
          <button type="button" class="btn secondary" id="btn-results-print">Imprimir / Guardar PDF</button>
          ${meta.mode === "fallos" ? '<a class="btn primary" href="#/fallos">Ir a Mis Fallos</a>' : ""}
          ${isSimulacro ? '<a class="btn secondary" href="#/tests/historico">Ver histórico de simulacros</a>' : ""}
          <a class="btn secondary" href="#/tests">Volver a Tests</a>
        </div>
      </div>

      <section class="result-summary card ${result.passed ? "passed" : "failed"}">
        <div class="result-score">
          <p class="stat-label">Nota</p>
          <p class="result-number">${esc(nota(result.score))}<span>/10</span></p>
          <span class="badge ${result.passed ? "ok" : "bad"}">${isArcade ? (result.passed ? "Buen trabajo" : "Sigue practicando") : result.passed ? "Aprobado" : "No aprobado"}</span>
        </div>
        <div class="result-counts">
          <div><span class="stat-label">Correctas</span><strong>${result.correct}</strong></div>
          <div><span class="stat-label">Incorrectas</span><strong>${result.wrong}</strong></div>
          <div><span class="stat-label">En blanco</span><strong>${result.blank}</strong></div>
          <div><span class="stat-label">Total</span><strong>${result.total}</strong></div>
        </div>
      </section>

      ${
        showReward
          ? `<section class="card result-gamification gamification-only" aria-label="Recompensa de estudio">
              <p><strong>Recompensa:</strong> +${Number(reward.xp_gained) || 0} XP · ${esc(reward.level && reward.level.name ? reward.level.name : "")}${reward.new_badges && reward.new_badges.length ? ` · ${reward.new_badges.length} insignia${reward.new_badges.length === 1 ? "" : "s"} nueva${reward.new_badges.length === 1 ? "" : "s"}` : ""}</p>
            </section>`
          : ""
      }

      ${examReportHtml}

      <section class="review-section">
        <h2>Revisión de respuestas</h2>
        ${detailsHtml}
      </section>
    `);

    if (isSimulacro && (result.passed || meta.record) && !result.__confettiShown) {
      result.__confettiShown = true;
      launchConfetti();
    }
    const printBtn = document.getElementById("btn-results-print");
    if (printBtn) {
      printBtn.addEventListener("click", function () {
        window.print();
      });
    }
  }

  // ---------- Hoja de respuestas OMR e histórico de simulacros ----------
  function viewHojaRespuestas(token) {
    if (token !== appState.routeToken) return;
    const allowed = [40, 60, 80];
    const count = allowed.includes(Number(appState.omrCount)) ? Number(appState.omrCount) : 60;
    const columns = count >= 80 ? 3 : 2;
    let rows = "";
    for (let i = 1; i <= count; i++) {
      rows += `<div class="omr-row" role="group" aria-label="Pregunta ${i}"><span class="omr-num">${i}</span>${["A", "B", "C", "D"]
        .map(function (letter) {
          return `<span class="omr-bubble">${letter}</span>`;
        })
        .join("")}</div>`;
    }
    setMain(`
      <div class="page-head no-print">
        <div>
          <p class="eyebrow">Tests</p>
          <h1>Hoja de respuestas OMR</h1>
          <p class="muted">Plantilla visual para practicar el traspaso de respuestas como en el examen real.</p>
        </div>
        <div class="inline-actions">
          <a class="btn secondary" href="#/tests">Volver a Tests</a>
          <a class="btn secondary" href="#/tests/exam60">Hacer simulacro</a>
        </div>
      </div>

      <section class="card omr-toolbar no-print">
        <div class="omr-controls">
          <label for="omr-count"><strong>Número de preguntas</strong></label>
          <select id="omr-count" class="omr-select">
            ${allowed
              .map(function (n) {
                return `<option value="${n}"${n === count ? " selected" : ""}>${n} preguntas</option>`;
              })
              .join("")}
          </select>
          <button type="button" class="btn primary" id="omr-print">Imprimir hoja</button>
        </div>
        <p class="muted small">La plantilla del simulacro oficial usa 60 preguntas. Al imprimir se adapta a A4 en blanco y negro.</p>
      </section>

      <section class="omr-sheet" aria-label="Hoja de respuestas imprimible">
        <header class="omr-sheet-header">
          <p class="eyebrow omr-eyebrow">Auxiliar de Administración General · Diputación de Alicante</p>
          <h2 class="omr-exam-title">Hoja de respuestas — Simulacro oficial</h2>
          <p class="omr-subtitle">Ejercicio 1 · ${count} preguntas · 4 opciones (A, B, C, D)</p>
        </header>
        <div class="omr-fields">
          <div class="omr-field omr-field-wide"><span class="omr-field-label">Nombre y apellidos</span><span class="omr-field-line"></span></div>
          <div class="omr-field"><span class="omr-field-label">DNI</span><span class="omr-field-line"></span></div>
          <div class="omr-field"><span class="omr-field-label">Fecha</span><span class="omr-field-line"></span></div>
          <div class="omr-field omr-field-wide"><span class="omr-field-label">Firma</span><span class="omr-field-line"></span></div>
        </div>
        <div class="omr-instructions">
          <strong>Instrucciones</strong>
          <ol class="omr-instructions-list">
            <li>Rellena los círculos con bolígrafo (azul o negro).</li>
            <li>Marca una sola opción por pregunta y no te salgas del círculo.</li>
            <li>Si te equivocas, no borres: pide una hoja nueva.</li>
          </ol>
        </div>
        <div class="omr-rows omr-cols-${columns}">${rows}</div>
      </section>
    `);
    const select = document.getElementById("omr-count");
    if (select) {
      select.addEventListener("change", function () {
        const value = Number(select.value);
        appState.omrCount = allowed.includes(value) ? value : 60;
        viewHojaRespuestas(token);
      });
    }
    const printBtn = document.getElementById("omr-print");
    if (printBtn) {
      printBtn.addEventListener("click", function () {
        window.print();
      });
    }
  }

  function renderHistoryChartHtml(items) {
    const n = items.length;
    const left = 44;
    const right = 24;
    const top = 28;
    const bottom = 58;
    const height = 260;
    const width = Math.max(560, left + right + n * 42);
    const plotW = width - left - right;
    const plotH = height - top - bottom;
    const step = plotW / n;
    const barW = Math.max(8, Math.min(28, step * 0.58));
    const baseY = top + plotH;
    const yFor = function (value) {
      const score = Math.max(0, Math.min(10, Number(value) || 0));
      return top + plotH * (1 - score / 10);
    };
    const thresholdY = yFor(5);
    let grid = "";
    [0, 5, 10].forEach(function (val) {
      const y = yFor(val);
      const lineClass = val === 5 ? "history-threshold-line" : "history-chart-grid-line";
      grid += `<line class="${lineClass}" x1="${left}" y1="${y.toFixed(1)}" x2="${width - right}" y2="${y.toFixed(1)}"></line>`;
      grid += `<text class="history-axis-label" x="${left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${val}</text>`;
    });
    grid += `<text class="history-threshold-label" x="${width - right}" y="${(thresholdY - 6).toFixed(1)}" text-anchor="end">Mínimo 5/10</text>`;
    const labelEvery = Math.max(1, Math.ceil(n / 12));
    let bars = "";
    items.forEach(function (item, idx) {
      const score = Math.max(0, Math.min(10, Number(item.score) || 0));
      const y = yFor(score);
      const h = Math.max(2, baseY - y);
      const x = left + step * idx + (step - barW) / 2;
      const passed = Boolean(item.passed);
      const tip = `${fmtDateTime(item.created_at)} · ${nota(score)}/10 · ${passed ? "Aprobado" : "No aprobado"}`;
      bars += `<g class="history-chart-point"><title>${esc(tip)}</title><rect class="history-bar ${passed ? "history-bar-passed" : "history-bar-failed"}" x="${x.toFixed(1)}" y="${(baseY - h).toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3"></rect><text class="history-chart-value" x="${(x + barW / 2).toFixed(1)}" y="${Math.max(12, y - 5).toFixed(1)}" text-anchor="middle">${esc(nota(score))}</text>`;
      if (idx % labelEvery === 0 || idx === n - 1) {
        const cx = x + barW / 2;
        const ly = baseY + 16;
        bars += `<text class="history-chart-label" x="${cx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="end" transform="rotate(-35 ${cx.toFixed(1)} ${ly.toFixed(1)})">${esc(fmtDate(item.created_at).slice(0, 5))}</text>`;
      }
      bars += `</g>`;
    });
    const aria = `Gráfica de evolución de ${n} ${n === 1 ? "simulacro" : "simulacros"}. La línea horizontal marca el mínimo de 5 sobre 10.`;
    return `<div class="history-chart-wrap">
      <svg class="history-chart-svg" viewBox="0 0 ${width} ${height}" style="min-width:${Math.min(width, 1400)}px" role="img" aria-label="${esc(aria)}" preserveAspectRatio="xMidYMid meet">
        ${grid}
        ${bars}
      </svg>
    </div>`;
  }

  async function viewHistorico(token) {
    setMain('<div class="loading">Cargando histórico de simulacros…</div>');
    let data;
    try {
      data = await api("/api/simulacros/history");
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudo cargar el histórico",
          error.message || "Ha ocurrido un error al cargar los simulacros.",
          '<a class="btn secondary" href="#/tests">Volver a Tests</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;
    const items = Array.isArray(data && data.items) ? data.items.slice() : [];
    const total = Number(data && data.total != null ? data.total : items.length) || 0;
    const minimo = Number(data && data.nota_minima != null ? data.nota_minima : 5) || 5;
    const best =
      data && data.best != null
        ? Number(data.best)
        : items.reduce(function (max, item) {
            return Math.max(max, Number(item.score) || 0);
          }, 0);
    const average =
      data && data.average != null
        ? Number(data.average)
        : items.length
          ? items.reduce(function (acc, item) {
              return acc + (Number(item.score) || 0);
            }, 0) / items.length
          : null;
    const head = `<div class="page-head">
      <div>
        <p class="eyebrow">Tests</p>
        <h1>Histórico de simulacros</h1>
        <p class="muted">Evolución de tus simulacros de 60 preguntas.</p>
      </div>
      <div class="inline-actions">
        <a class="btn primary" href="#/tests/exam60">Hacer simulacro</a>
        <a class="btn secondary" href="#/tests">Volver a Tests</a>
      </div>
    </div>`;
    if (!items.length) {
      setMain(
        head +
          emptyState(
            "Todavía no hay simulacros",
            "Cuando completes un simulacro verás aquí tu evolución, tu mejor nota y la nota media.",
            '<a class="btn primary" href="#/tests/exam60">Hacer simulacro</a>',
          ),
      );
      return;
    }
    const sorted = items.slice().sort(function (a, b) {
      const ta = new Date(a.created_at).getTime();
      const tb = new Date(b.created_at).getTime();
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
      return Number(a.id) - Number(b.id);
    });
    const rows = items
      .slice()
      .reverse()
      .map(function (item) {
        const passed = Boolean(item.passed);
        const hasTime = item.time_sec !== null && item.time_sec !== undefined && Number.isFinite(Number(item.time_sec));
        return `<tr>
          <td>${esc(fmtDateTime(item.created_at))}</td>
          <td><strong>${esc(nota(item.score))}</strong>/10</td>
          <td>${esc(String(item.correct))}</td>
          <td>${esc(String(item.wrong))}</td>
          <td>${esc(String(item.blank))}</td>
          <td><span class="badge ${passed ? "ok" : "bad"}">${passed ? "Aprobado" : "No aprobado"}</span></td>
          <td>${esc(hasTime ? formatDuration(item.time_sec) : "—")}</td>
        </tr>`;
      })
      .join("");
    setMain(`
      ${head}
      <div class="stat-grid">
        <div class="stat-card"><p class="stat-label">Simulacros</p><p class="stat-value">${esc(String(total))}</p></div>
        <div class="stat-card"><p class="stat-label">Mejor nota</p><p class="stat-value">${esc(nota(best))}<span class="stat-total">/10</span></p></div>
        <div class="stat-card"><p class="stat-label">Nota media</p><p class="stat-value">${average != null ? `${esc(nota(average))}<span class="stat-total">/10</span>` : "—"}</p></div>
        <div class="stat-card"><p class="stat-label">Mínimo exigido</p><p class="stat-value">${esc(String(minimo))}<span class="stat-total">/10</span></p></div>
      </div>
      <p class="notice">Mínimo exigido: ${esc(String(minimo))}/10 (no hay nota de corte publicada en las bases).</p>

      <section class="card">
        <div class="card-header"><h2>Evolución de la nota</h2><span class="badge neutral">${items.length} ${items.length === 1 ? "simulacro" : "simulacros"}</span></div>
        <p class="muted small">Cada barra es un simulacro en orden cronológico. Verde = aprobado (≥ 5/10); rojo = no aprobado. Pasa el cursor o toca una barra para ver la fecha y la nota.</p>
        ${renderHistoryChartHtml(sorted)}
      </section>

      <section class="card">
        <div class="card-header"><h2>Intentos</h2><span class="muted small">Más reciente primero</span></div>
        <div class="table-wrap">
          <table class="history-table">
            <caption class="muted small">Histórico de simulacros: fecha, nota, aciertos, errores, en blanco, resultado y tiempo total.</caption>
            <thead>
              <tr>
                <th scope="col">Fecha</th>
                <th scope="col">Nota /10</th>
                <th scope="col">Aciertos</th>
                <th scope="col">Errores</th>
                <th scope="col">En blanco</th>
                <th scope="col">Resultado</th>
                <th scope="col">Tiempo total</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </section>
    `);
  }

  // ---------- Prácticos ----------
  function storageGet(key) {
    try {
      return window.localStorage.getItem(key) || "";
    } catch (_e) {
      return "";
    }
  }

  function storageRemove(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (_e) {
      // almacenamiento local no disponible
    }
  }

  // ---------- Progreso de prácticos y utilidades ----------
  async function getProgresoItems() {
    const data = await api("/api/practicos/progreso");
    return Array.isArray(data && data.items) ? data.items : [];
  }

  function buildProgressMap(items) {
    const map = new Map();
    (Array.isArray(items) ? items : []).forEach(function (item) {
      if (item && item.kind && item.ref != null) {
        map.set(`${item.kind}:${item.ref}`, item.data && typeof item.data === "object" ? item.data : {});
      }
    });
    return map;
  }

  async function requestProgreso(kind, ref, data, options) {
    const opts = options || {};
    const body = JSON.stringify({ kind: kind, ref: String(ref), data: data });
    const init = {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: body,
    };
    if (opts.keepalive) init.keepalive = true;
    const res = await fetch("/api/practicos/progreso", init);
    const text = await res.text();
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch (_e) {
        payload = null;
      }
    }
    if (!res.ok) {
      const detail = payload && (payload.detail || payload.error);
      const error = new Error(detail || `Error ${res.status} al guardar el progreso`);
      error.status = res.status;
      throw error;
    }
    return payload || { ok: true };
  }

  async function putProgreso(kind, ref, data, options) {
    try {
      await requestProgreso(kind, ref, data, options);
      return true;
    } catch (_e) {
      return false;
    }
  }

  async function requestDeleteProgreso(kind, ref) {
    let query = "";
    if (kind) query += `kind=${encodeURIComponent(kind)}`;
    if (ref != null) query += `${query ? "&" : ""}ref=${encodeURIComponent(ref)}`;
    const res = await fetch(`/api/practicos/progreso${query ? `?${query}` : ""}`, { method: "DELETE" });
    const text = await res.text();
    let payload = null;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch (_e) {
        payload = null;
      }
    }
    if (!res.ok) {
      const detail = payload && (payload.detail || payload.error);
      const error = new Error(detail || `Error ${res.status} al borrar el progreso`);
      error.status = res.status;
      throw error;
    }
    return payload || { ok: true };
  }

  async function deleteProgreso(kind, ref) {
    try {
      await requestDeleteProgreso(kind, ref);
      return true;
    } catch (_e) {
      return false;
    }
  }

  function updateSaveStatus(el, state, error) {
    if (!el) return;
    el.classList.remove("saving", "ok", "bad");
    if (state === "saving") {
      el.textContent = "Guardando…";
      el.classList.add("saving");
    } else if (state === "saved") {
      el.textContent = "Guardado";
      el.classList.add("ok");
    } else if (state === "error") {
      const detail = error && error.message ? ` (${error.message})` : "";
      el.textContent = `Error al guardar${detail}. Tus respuestas siguen en pantalla.`;
      el.classList.add("bad");
    } else if (state === "idle") {
      el.textContent = "";
    } else if (typeof state === "string") {
      el.textContent = state;
    }
  }

  /**
   * Guardado con debounce (~650 ms) y cola serializada. El flush pendiente se
   * ejecuta al cambiar de ruta o cerrar la pestaña (con keepalive).
   */
  function makeProgressSaver(kind, ref, getData, onStatus) {
    let timer = null;
    let dirty = false;
    let chain = Promise.resolve();
    const notify = function (state, error) {
      if (typeof onStatus === "function") onStatus(state, error);
    };
    function cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
      dirty = false;
    }
    function flush(options) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (!dirty) return chain;
      dirty = false;
      let payload;
      try {
        payload = getData();
      } catch (_e) {
        dirty = true;
        return Promise.resolve(false);
      }
      notify("saving");
      const run = chain.then(function () {
        return requestProgreso(kind, ref, payload, options).then(
          function () {
            return true;
          },
          function (error) {
            dirty = true;
            notify("error", error);
            return false;
          },
        );
      });
      chain = run.then(
        function () {
          return true;
        },
        function () {
          return false;
        },
      );
      return run.then(function (ok) {
        if (ok) notify("saved");
        return ok;
      });
    }
    function schedule() {
      dirty = true;
      notify("saving");
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        timer = null;
        flush();
      }, 650);
    }
    return {
      schedule: schedule,
      flush: flush,
      cancel: cancel,
      isDirty: function () {
        return dirty;
      },
    };
  }

  function registerProgressFlush(fn) {
    if (typeof fn === "function") appState.pendingFlushes.push(fn);
  }

  async function flushPendingProgress(options) {
    const opts = options || {};
    const pending = appState.pendingFlushes.slice();
    if (opts.clear !== false) appState.pendingFlushes = [];
    if (!pending.length) return true;
    const flushOpts = { keepalive: Boolean(opts.keepalive) };
    const results = await Promise.all(
      pending.map(function (fn) {
        try {
          return Promise.resolve(fn(flushOpts)).catch(function () {
            return false;
          });
        } catch (_e) {
          return Promise.resolve(false);
        }
      }),
    );
    return results.every(Boolean);
  }

  async function fetchExamJson(path, options) {
    const opts = options || {};
    const init = { method: opts.method || "GET", headers: {} };
    if (opts.body !== undefined) {
      init.headers["content-type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    const res = await fetch(path, init);
    const receivedAt = Date.now();
    let serverDelta = 0;
    const dateHeader = res.headers.get("date");
    if (dateHeader) {
      const serverMs = Date.parse(dateHeader);
      if (Number.isFinite(serverMs)) serverDelta = serverMs - receivedAt;
    }
    const text = await res.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (_e) {
        data = { raw: text };
      }
    }
    if (!res.ok) {
      const detail = data && (data.detail || data.error);
      const error = new Error(detail || `Error ${res.status}`);
      error.status = res.status;
      error.data = data;
      error.serverDelta = serverDelta;
      throw error;
    }
    return { data: data, serverDelta: serverDelta };
  }

  function examServerNow() {
    return Date.now() + (Number(appState.examServerDelta) || 0);
  }

  function examRemainingSeconds(deadlineAt) {
    const deadlineMs = Date.parse(deadlineAt);
    if (!Number.isFinite(deadlineMs)) return 0;
    return Math.max(0, Math.floor((deadlineMs - examServerNow()) / 1000));
  }

  async function copyToClipboard(text) {
    const value = String(text == null ? "" : text);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function" && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch (_e) {
      // se intenta con el método alternativo
    }
    try {
      const area = document.createElement("textarea");
      area.value = value;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.top = "-1000px";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch (_e) {
      return false;
    }
  }

  function dificultadLabel(value) {
    const v = String(value || "").toLowerCase();
    if (v === "facil" || v === "fácil") return "Fácil";
    if (v === "dificil" || v === "difícil") return "Difícil";
    if (!v) return "Media";
    return v.charAt(0).toUpperCase() + v.slice(1);
  }

  function dificultadBadgeClass(value) {
    const v = String(value || "").toLowerCase();
    if (v === "facil" || v === "fácil") return "ok";
    if (v === "dificil" || v === "difícil") return "bad";
    return "neutral";
  }

  function temasChipsHtml(temas) {
    const list = Array.isArray(temas) ? temas : [];
    if (!list.length) return "";
    return `<div class="practico-chips">${list
      .map(function (t) {
        return `<span class="chip">Tema ${esc(t)}</span>`;
      })
      .join("")}</div>`;
  }

  function renderPracticoPreguntas(sup, answers) {
    const preguntas = Array.isArray(sup.preguntas) ? sup.preguntas : [];
    const map = answers && typeof answers === "object" ? answers : {};
    if (!preguntas.length) return '<p class="muted">Este supuesto no tiene preguntas definidas.</p>';
    return preguntas
      .map(function (q, idx) {
        const qid = String(q.id || `q${idx + 1}`);
        const saved = typeof map[qid] === "string" ? map[qid] : "";
        const puntos = Number(q.puntos) || 0;
        return `<article class="practico-question">
          <div class="practico-question-head">
            <span class="badge">Pregunta ${idx + 1} · ${esc(puntos)} ${puntos === 1 ? "punto" : "puntos"}</span>
          </div>
          <div class="markdown-body question-text">${markdown(q.enunciado || "")}</div>
          <label class="practico-answer-label">Tu respuesta
            <textarea class="practico-textarea" rows="7" data-qid="${esc(qid)}" placeholder="Escribe aquí tu respuesta…">${esc(saved)}</textarea>
          </label>
          <span class="draft-status small muted" data-draft-status>${saved ? "Guardado" : ""}</span>
        </article>`;
      })
      .join("");
  }

  function bindPracticoDrafts(root, onChange) {
    root.querySelectorAll("textarea[data-qid]").forEach(function (textarea) {
      textarea.addEventListener("input", function () {
        const qid = textarea.getAttribute("data-qid");
        const article = textarea.closest(".practico-question");
        const status = article ? article.querySelector("[data-draft-status]") : null;
        if (status) {
          status.textContent = "Guardando…";
          status.className = "draft-status small muted";
        }
        if (typeof onChange === "function") onChange(qid, textarea.value, textarea);
      });
    });
  }

  const PRACTICO_REVEAL_LABELS = {
    solucion: "solución orientativa",
    criterios: "criterios de corrección",
    errores: "errores frecuentes",
    normas: "normas",
    rubrica: "autoevaluación con rúbrica",
  };
  const PRACTICO_REVEAL_KEYS = ["solucion", "criterios", "errores", "normas"];

  function renderListaHtml(items, emptyText) {
    const list = Array.isArray(items) ? items : [];
    if (!list.length) return `<p class="muted small">${esc(emptyText)}</p>`;
    return `<ul>${list
      .map(function (item) {
        return `<li>${esc(item)}</li>`;
      })
      .join("")}</ul>`;
  }

  function renderPrintHeaderHtml(eyebrow, title, meta) {
    return `<div class="print-only print-header">
      <p class="eyebrow">${esc(eyebrow)}</p>
      <h1>${esc(title)}</h1>
      ${meta ? `<p class="print-meta">${esc(meta)}</p>` : ""}
    </div>`;
  }

  function renderCriteriosHtml(sup) {
    const items = getRubricaItems(sup);
    const totalItems = items.reduce(function (acc, c) {
      return acc + c.puntos;
    }, 0);
    const total = Number(sup.puntos_total) || totalItems;
    if (!items.length) {
      return `<p class="muted small">Sin criterios de corrección detallados.</p><p class="small muted">Puntuación total: ${esc(total)} puntos.</p>`;
    }
    const hasDesc = items.some(function (c) {
      return c.descripcion;
    });
    return `<div class="table-wrap">
        <table class="criterios-table">
          <thead><tr><th>Criterio</th>${hasDesc ? "<th>Descripción</th>" : ""}<th>Puntos</th></tr></thead>
          <tbody>${items
            .map(function (c) {
              return `<tr><td><strong>${esc(c.criterio)}</strong></td>${hasDesc ? `<td>${esc(c.descripcion)}</td>` : ""}<td class="num">${esc(formatPuntos(c.puntos))}</td></tr>`;
            })
            .join("")}</tbody>
        </table>
      </div>
      <p class="small muted">Puntuación total: ${esc(formatPuntos(total))} puntos.</p>`;
  }

  function renderPracticoRevealBlock(sup, rubricState) {
    const includeRubric = rubricState !== undefined;
    const keys = includeRubric ? PRACTICO_REVEAL_KEYS.concat(["rubrica"]) : PRACTICO_REVEAL_KEYS.slice();
    return `<div class="practico-reveal">
      <div class="practico-toggle-buttons" role="group" aria-label="Mostrar u ocultar solución y corrección">
        ${keys
          .map(function (key) {
            return `<button type="button" class="btn secondary small" data-practice-toggle="${key}" aria-expanded="false">Mostrar ${PRACTICO_REVEAL_LABELS[key]}</button>`;
          })
          .join("")}
      </div>
      <div class="practico-panel" data-practice-panel="solucion" hidden>
        <h3>Solución orientativa</h3>
        <p class="solucion-disclaimer small">Orientación de estudio elaborada por la aplicación: <strong>no es la solución oficial</strong> del tribunal. Contrasta siempre con la normativa y las bases.</p>
        <div class="markdown-body">${markdown(sup.solucion_md || "")}</div>
      </div>
      <div class="practico-panel" data-practice-panel="criterios" hidden>
        <h3>Criterios de corrección</h3>
        ${renderCriteriosHtml(sup)}
      </div>
      <div class="practico-panel" data-practice-panel="errores" hidden>
        <h3>Errores frecuentes</h3>
        ${renderListaHtml(sup.errores_frecuentes, "No hay errores frecuentes indicados para este supuesto.")}
      </div>
      <div class="practico-panel" data-practice-panel="normas" hidden>
        <h3>Normas</h3>
        ${renderListaHtml(sup.normas, "No hay normas relacionadas indicadas para este supuesto.")}
      </div>
      ${
        includeRubric
          ? `<div class="practico-panel" data-practice-panel="rubrica" hidden>
              <h3>Autoevaluación con rúbrica</h3>
              ${renderRubricaHtml(sup, rubricState)}
            </div>`
          : ""
      }
    </div>`;
  }

  function setPracticePanel(root, key, show) {
    const panel = root.querySelector(`[data-practice-panel="${key}"]`);
    const button = root.querySelector(`[data-practice-toggle="${key}"]`);
    if (panel) panel.hidden = !show;
    if (button) {
      button.textContent = `${show ? "Ocultar" : "Mostrar"} ${PRACTICO_REVEAL_LABELS[key]}`;
      button.setAttribute("aria-expanded", show ? "true" : "false");
    }
  }

  function bindPracticeToggles(root) {
    root.querySelectorAll("[data-practice-toggle]").forEach(function (button) {
      button.addEventListener("click", function () {
        const key = button.getAttribute("data-practice-toggle");
        const panel = root.querySelector(`[data-practice-panel="${key}"]`);
        if (panel) setPracticePanel(root, key, panel.hidden);
      });
    });
  }

  function openAllPracticePanels(root) {
    const keys = PRACTICO_REVEAL_KEYS.slice();
    if (root.querySelector('[data-practice-panel="rubrica"]')) keys.push("rubrica");
    keys.forEach(function (key) {
      setPracticePanel(root, key, true);
    });
  }

  function formatPuntos(value) {
    const num = Number(value);
    const safe = Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
    return String(safe).replace(".", ",");
  }

  // ---------- Autoevaluación con rúbrica ----------
  function getRubricaItems(sup) {
    const rubrica = sup && Array.isArray(sup.rubrica) ? sup.rubrica : [];
    const criterios = sup && Array.isArray(sup.criterios_correccion) ? sup.criterios_correccion : [];
    const source = rubrica.length ? rubrica : criterios;
    return source
      .filter(function (item) {
        return item && typeof item === "object";
      })
      .map(function (item, idx) {
        const criterio = String(item.criterio || `Criterio ${idx + 1}`);
        return {
          key: criterio,
          criterio: criterio,
          descripcion: String(item.descripcion || ""),
          puntos: Math.max(0, Number(item.puntos) || 0),
        };
      });
  }

  function normalizeRubricState(sup, saved) {
    const items = getRubricaItems(sup);
    const checked = {};
    let total = 0;
    const rawChecked =
      saved && typeof saved === "object" && saved.checked !== undefined && saved.checked !== null ? saved.checked : null;
    items.forEach(function (item, idx) {
      let value = false;
      if (Array.isArray(rawChecked)) {
        value = Boolean(rawChecked[idx]);
      } else if (rawChecked && typeof rawChecked === "object") {
        if (Object.prototype.hasOwnProperty.call(rawChecked, item.key)) value = Boolean(rawChecked[item.key]);
        else if (Object.prototype.hasOwnProperty.call(rawChecked, item.criterio)) value = Boolean(rawChecked[item.criterio]);
      }
      checked[item.key] = value;
      if (value) total += item.puntos;
    });
    return { total: Math.round(total * 100) / 100, checked: checked };
  }

  function renderRubricaHtml(sup, rubricState) {
    const items = getRubricaItems(sup);
    const state = normalizeRubricState(sup, rubricState);
    const heading = `<div class="practico-eval-head">
        <div>
          <h2>Autoevaluación con rúbrica</h2>
          <p class="muted small">Marca los criterios que consideres cumplidos en tu respuesta. La puntuación se suma sobre 10 y el mínimo orientativo para aprobar es 5.</p>
        </div>
      </div>`;
    if (!items.length) {
      return `<div class="rubrica" data-rubrica>${heading}<p class="muted small">Este supuesto no tiene rúbrica ni criterios de corrección definidos.</p></div>`;
    }
    const maxTotal = Math.round(
      items.reduce(function (acc, it) {
        return acc + it.puntos;
      }, 0) * 100,
    ) / 100;
    const passed = state.total >= 5;
    return `<div class="rubrica" data-rubrica>
      ${heading}
      <div class="practico-eval-items rubrica-items">
        ${items
          .map(function (item, idx) {
            return `<label class="practico-eval-row rubrica-row">
              <span class="rubrica-label">
                <input type="checkbox" data-rubrica-criterio="${esc(item.key)}" data-rubrica-puntos="${esc(item.puntos)}" ${
                  state.checked[item.key] ? "checked" : ""
                }>
                <span class="rubrica-texto">
                  <strong>${idx + 1}. ${esc(item.criterio)}</strong>
                  ${item.descripcion ? `<span class="rubrica-desc muted small">${esc(item.descripcion)}</span>` : ""}
                </span>
              </span>
              <span class="badge neutral rubrica-points">${esc(formatPuntos(item.puntos))} pts</span>
            </label>`;
          })
          .join("")}
      </div>
      <div class="practico-eval-total rubrica-total">
        <span>Puntuación: <strong data-rubrica-total>${esc(formatPuntos(state.total))}</strong> / 10</span>
        <span class="badge ${passed ? "ok" : "bad"}" data-rubrica-status>${passed ? "Apto/a (≥ 5)" : "No apto/a"}</span>
      </div>
      ${
        maxTotal !== 10
          ? `<p class="muted small">La suma máxima de los criterios de este supuesto es ${esc(formatPuntos(maxTotal))} puntos.</p>`
          : ""
      }
    </div>`;
  }

  function bindRubrica(root, sup, state, onChange) {
    const box = root.querySelector("[data-rubrica]");
    if (!box) {
      return {
        refresh: function () {},
        reset: function () {},
        state: state,
      };
    }
    const items = getRubricaItems(sup);
    if (!state || typeof state !== "object") state = { total: 0, checked: {} };
    if (!state.checked || typeof state.checked !== "object" || Array.isArray(state.checked)) state.checked = {};
    items.forEach(function (item) {
      state.checked[item.key] = Boolean(state.checked[item.key]);
    });
    const totalEl = box.querySelector("[data-rubrica-total]");
    const statusEl = box.querySelector("[data-rubrica-status]");

    function recompute() {
      let total = 0;
      items.forEach(function (item) {
        if (state.checked[item.key]) total += item.puntos;
      });
      total = Math.round(total * 100) / 100;
      state.total = total;
      if (totalEl) totalEl.textContent = formatPuntos(total);
      if (statusEl) {
        const passed = total >= 5;
        statusEl.className = `badge ${passed ? "ok" : "bad"}`;
        statusEl.textContent = passed ? "Apto/a (≥ 5)" : "No apto/a";
      }
    }

    function refresh() {
      box.querySelectorAll("[data-rubrica-criterio]").forEach(function (checkbox) {
        const key = checkbox.getAttribute("data-rubrica-criterio");
        checkbox.checked = Boolean(state.checked[key]);
      });
      recompute();
    }

    function reset() {
      items.forEach(function (item) {
        state.checked[item.key] = false;
      });
      refresh();
    }

    box.addEventListener("change", function (event) {
      const checkbox = event.target.closest ? event.target.closest("[data-rubrica-criterio]") : null;
      if (!checkbox) return;
      const key = checkbox.getAttribute("data-rubrica-criterio");
      state.checked[key] = Boolean(checkbox.checked);
      recompute();
      if (typeof onChange === "function") onChange(state);
    });

    refresh();
    return { refresh: refresh, reset: reset, state: state };
  }

  async function viewPracticos(token) {
    setMain('<div class="loading">Cargando prácticos…</div>');
    let data;
    let progressItems = [];
    let examState = null;
    try {
      const results = await Promise.all([
        api("/api/practicos"),
        getProgresoItems(),
        api("/api/practicos/examen").catch(function () {
          return null;
        }),
      ]);
      data = results[0];
      progressItems = results[1];
      examState = results[2];
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudieron cargar los prácticos",
          error.message || "Ha ocurrido un error al cargar los supuestos prácticos.",
          '<a class="btn secondary" href="#/inicio">Volver al inicio</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;

    const meta = data && data.meta ? data.meta : null;
    if (!meta || meta.existe === false) {
      setMain(`
        <div class="page-head"><div><p class="eyebrow">Prácticos</p><h1>Prueba teórico-práctica</h1></div></div>
        <section class="card practicos-absent">
          <span class="badge neutral">No incluida en esta convocatoria</span>
          <h2>Esta convocatoria no incluye prueba teórico-práctica</h2>
          <p>Las bases oficiales de esta convocatoria no contemplan un segundo ejercicio teórico-práctico, por lo que no tienes que estudiarlo ni preparar supuestos prácticos.</p>
          <p class="muted small">Consulta siempre las bases oficiales; si cambian, actualiza el contenido de la aplicación.</p>
        </section>
      `);
      return;
    }

    const supuestos = Array.isArray(data.supuestos) ? data.supuestos : [];
    const simulacros = Array.isArray(data.simulacros) ? data.simulacros : [];
    const progressMap = buildProgressMap(progressItems);
    const activeExam = examState && examState.activo && !examState.activo.finished_at ? examState.activo : null;
    const tituloPorSupuesto = new Map();
    supuestos.forEach(function (s) {
      tituloPorSupuesto.set(String(s.id), s.titulo || s.id);
    });

    const dato = function (label, value) {
      if (!value) return "";
      return `<div class="oficial-item"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`;
    };
    const criterios = Array.isArray(meta.criterios) ? meta.criterios : [];
    const notas = Array.isArray(meta.notas) ? meta.notas : [];
    const listItems = function (items, emptyText) {
      return items.length
        ? `<ul>${items
            .map(function (item) {
              return `<li>${esc(item)}</li>`;
            })
            .join("")}</ul>`
        : `<p class="muted small">${esc(emptyText)}</p>`;
    };

    const dificultadesDisponibles = [];
    const temasDisponibles = [];
    supuestos.forEach(function (s) {
      const dif = String(s.dificultad || "media").toLowerCase();
      if (!dificultadesDisponibles.includes(dif)) dificultadesDisponibles.push(dif);
      (Array.isArray(s.temas) ? s.temas : []).forEach(function (t) {
        const tema = String(t);
        if (!temasDisponibles.includes(tema)) temasDisponibles.push(tema);
      });
    });
    temasDisponibles.sort(function (a, b) {
      return Number(a) - Number(b);
    });
    const filtrosHtml =
      supuestos.length > 0
        ? `<div class="practico-filters" id="practico-filters">
            <label>Dificultad
              <select id="filtro-dificultad" aria-label="Filtrar supuestos por dificultad">
                <option value="">Todas</option>
                ${dificultadesDisponibles
                  .map(function (dif) {
                    return `<option value="${esc(dif)}">${esc(dificultadLabel(dif))}</option>`;
                  })
                  .join("")}
              </select>
            </label>
            <label>Tema
              <select id="filtro-tema" aria-label="Filtrar supuestos por tema">
                <option value="">Todos</option>
                ${temasDisponibles
                  .map(function (tema) {
                    return `<option value="${esc(tema)}">Tema ${esc(tema)}</option>`;
                  })
                  .join("")}
              </select>
            </label>
            <button type="button" class="btn secondary small" id="btn-limpiar-filtros">Limpiar filtros</button>
            <span class="muted small" id="practico-filter-count" aria-live="polite">Mostrando ${supuestos.length} de ${supuestos.length} supuestos</span>
          </div>`
        : "";

    const supuestosHtml = supuestos.length
      ? `${filtrosHtml}<div class="practico-grid" id="practicos-grid">${supuestos
          .map(function (s) {
            const temas = Array.isArray(s.temas) ? s.temas : [];
            const num = Number(s.num_preguntas) || 0;
            const dif = String(s.dificultad || "media").toLowerCase();
            const supProg = progressMap.get(`supuesto:${s.id}`);
            const practiced = Boolean(
              supProg &&
                (supProg.practiced ||
                  (supProg.answers &&
                    Object.keys(supProg.answers).some(function (k) {
                      return String(supProg.answers[k] || "").trim() !== "";
                    }))),
            );
            return `<article class="practico-card" data-dificultad="${esc(dif)}" data-temas="${esc(temas.map(String).join(","))}">
              <div class="practico-card-head">
                <span class="badge">${esc(s.id)}</span>
                <span class="practico-card-badges">
                  ${practiced ? '<span class="badge ok">Practicado</span>' : ""}
                  <span class="badge ${dificultadBadgeClass(s.dificultad)}">${esc(dificultadLabel(s.dificultad))}</span>
                </span>
              </div>
              <h3>${esc(s.titulo || s.id)}</h3>
              ${temasChipsHtml(temas)}
              <div class="practico-card-meta">
                <span>${esc(Number(s.tiempo_recomendado_min) || 0)} min recomendados</span>
                <span>${esc(Number(s.puntos_total) || 0)} puntos</span>
                <span>${num} ${num === 1 ? "pregunta" : "preguntas"}</span>
              </div>
              <a class="btn primary" href="#/practicos/${encodeURIComponent(s.id)}">Hacer supuesto</a>
            </article>`;
          })
          .join("")}</div><p class="notice" id="practico-filter-empty" hidden>No hay supuestos que coincidan con esos filtros. Prueba con otra dificultad o tema.</p>`
      : '<div class="notice">Todavía no hay supuestos prácticos cargados. Cuando estén disponibles aparecerán aquí automáticamente.</div>';

    const simulacrosHtml = simulacros.length
      ? `<div class="practico-grid">${simulacros
          .map(function (sim) {
            const ids = Array.isArray(sim.supuestos) ? sim.supuestos : [];
            const simProg = progressMap.get(`simulacro:${sim.id}`);
            const simDone = Boolean(simProg && (simProg.finished || simProg.practiced));
            const incluidos = ids.length
              ? `<ul class="simulacro-incluidos">${ids
                  .map(function (sid) {
                    const titulo = tituloPorSupuesto.get(String(sid));
                    return `<li>${esc(sid)}${titulo ? " · " + esc(titulo) : ""}</li>`;
                  })
                  .join("")}</ul>`
              : '<p class="muted small">Sin supuestos indicados.</p>';
            return `<article class="practico-card simulacro-card">
              <div class="practico-card-head">
                <span class="badge">${esc(sim.id)}</span>
                <span class="practico-card-badges">
                  ${simDone ? '<span class="badge ok">Realizado</span>' : ""}
                  <span class="badge ${dificultadBadgeClass(sim.dificultad)}">${esc(dificultadLabel(sim.dificultad))}</span>
                </span>
              </div>
              <h3>${esc(sim.titulo || sim.id)}</h3>
              ${sim.descripcion ? `<p class="muted">${esc(sim.descripcion)}</p>` : ""}
              <div class="practico-card-meta">
                <span>${esc(Number(sim.tiempo_min) || 0)} min</span>
                <span>${ids.length} ${ids.length === 1 ? "supuesto" : "supuestos"}</span>
              </div>
              ${incluidos}
              <a class="btn primary" href="#/practicos/simulacro/${encodeURIComponent(sim.id)}">Empezar simulacro</a>
            </article>`;
          })
          .join("")}</div>`
      : '<div class="notice">Todavía no hay simulacros configurados.</div>';

    setMain(`
      <div class="page-head">
        <div>
          <p class="eyebrow">Prácticos</p>
          <h1>Prueba teórico-práctica (temas 5–20)</h1>
          <p class="muted">Segundo ejercicio del turno libre: supuestos prácticos con solución orientativa, criterios de corrección y simulacros con temporizador.</p>
        </div>
        <div class="inline-actions">
          <button type="button" class="btn secondary" id="btn-export-progreso">Exportar mi progreso (JSON)</button>
          <span class="small muted" id="export-progreso-status" aria-live="polite"></span>
        </div>
      </div>

      <section class="card oficial-card">
        <div class="oficial-head">
          <span class="badge ok">Sí existe en esta convocatoria · Turno libre</span>
          <h2>${esc(meta.nombre || "Segundo ejercicio: Prueba Teórico-Práctica")}</h2>
          ${meta.descripcion ? `<p>${esc(meta.descripcion)}</p>` : ""}
        </div>
        <dl class="oficial-grid">
          ${dato("Nombre", meta.nombre)}
          ${dato("Carácter", meta.caracter)}
          ${dato("Temas", meta.temas)}
          ${dato("Duración", meta.duracion)}
          ${dato("Puntuación", meta.puntuacion)}
          ${dato("Mínimo para aprobar", meta.minimo)}
          ${dato("Fuente", meta.fuente)}
        </dl>
        <div class="oficial-lists">
          <section>
            <h3>Criterios oficiales de valoración</h3>
            ${listItems(criterios, "No constan criterios detallados en las bases cargadas.")}
          </section>
          <section>
            <h3>Notas importantes</h3>
            ${listItems(notas, "No hay notas adicionales.")}
          </section>
        </div>
      </section>

      <section class="practico-section">
        <div class="block-heading">
          <h2>Herramientas de examen y práctica</h2>
        </div>
        <div class="practico-grid practico-tools-grid">
          <article class="practico-card exam-mode-card">
            <div class="practico-card-head">
              <span class="badge">150 min</span>
              ${activeExam ? '<span class="badge ok">Sesión activa</span>' : '<span class="badge neutral">Sin pausa</span>'}
            </div>
            <h3>Modo Examen Práctico (150 min)</h3>
            <p class="muted small">Sesión de 150 minutos sin pausa con deadline en el servidor, respuestas guardadas mientras está activa y autoevaluación con rúbrica al finalizar.</p>
            ${activeExam ? `<p class="small">Tienes un examen en curso (sesión #${esc(activeExam.id)}). Se retomará con el tiempo restante del servidor.</p>` : ""}
            <a class="btn primary" href="#/practicos/examen">Modo Examen Práctico (150 min)</a>
          </article>
          <article class="practico-card">
            <div class="practico-card-head">
              <span class="badge">10 modelos</span>
              <span class="badge origen-ia">Material de práctica (IA)</span>
            </div>
            <h3>Banco de modelos de documentos</h3>
            <p class="muted small">Plantillas de instancia, recurso, alegaciones, certificado, oficio y otros documentos, con estructura, base legal, consejos y errores frecuentes.</p>
            <a class="btn secondary" href="#/practicos/modelos">Ver banco de modelos</a>
          </article>
          <article class="practico-card">
            <div class="practico-card-head">
              <span class="badge">10 preguntas</span>
              <span class="badge origen-ia">Material de práctica (IA)</span>
            </div>
            <h3>Preguntas cortas</h3>
            <p class="muted small">Preguntas con temporizador orientativo, borrador autoguardado, esquema de respuesta, respuesta modelo y normas.</p>
            <a class="btn secondary" href="#/practicos/cortas">Practicar preguntas cortas</a>
          </article>
        </div>
      </section>

      <section class="practico-section">
        <div class="block-heading">
          <h2>Supuestos prácticos</h2>
          <span class="muted">${supuestos.length} ${supuestos.length === 1 ? "supuesto disponible" : "supuestos disponibles"}</span>
        </div>
        ${supuestosHtml}
      </section>

      <section class="practico-section">
        <div class="block-heading">
          <h2>Simulacros</h2>
          <span class="muted">${simulacros.length} ${simulacros.length === 1 ? "simulacro disponible" : "simulacros disponibles"}</span>
        </div>
        ${simulacrosHtml}
      </section>
    `);

    const filtersEl = document.getElementById("practico-filters");
    if (filtersEl) {
      const difSelect = document.getElementById("filtro-dificultad");
      const temaSelect = document.getElementById("filtro-tema");
      const clearFiltersBtn = document.getElementById("btn-limpiar-filtros");
      const countEl = document.getElementById("practico-filter-count");
      const emptyEl = document.getElementById("practico-filter-empty");
      const cards = Array.from(main.querySelectorAll("#practicos-grid .practico-card"));
      const applyFilters = function () {
        const dif = difSelect ? difSelect.value : "";
        const tema = temaSelect ? temaSelect.value : "";
        let visible = 0;
        cards.forEach(function (card) {
          const cardDif = card.getAttribute("data-dificultad") || "";
          const cardTemas = (card.getAttribute("data-temas") || "").split(",").filter(Boolean);
          const matches = (!dif || cardDif === dif) && (!tema || cardTemas.includes(tema));
          card.hidden = !matches;
          if (matches) visible++;
        });
        if (countEl) {
          countEl.textContent = `Mostrando ${visible} de ${cards.length} ${cards.length === 1 ? "supuesto" : "supuestos"}`;
        }
        if (emptyEl) emptyEl.hidden = visible > 0;
      };
      if (difSelect) difSelect.addEventListener("change", applyFilters);
      if (temaSelect) temaSelect.addEventListener("change", applyFilters);
      if (clearFiltersBtn) {
        clearFiltersBtn.addEventListener("click", function () {
          if (difSelect) difSelect.value = "";
          if (temaSelect) temaSelect.value = "";
          applyFilters();
        });
      }
    }

    const exportBtn = document.getElementById("btn-export-progreso");
    const exportStatus = document.getElementById("export-progreso-status");
    if (exportBtn) {
      exportBtn.addEventListener("click", async function () {
        exportBtn.disabled = true;
        if (exportStatus) exportStatus.textContent = "Preparando exportación…";
        try {
          const res = await fetch("/api/practicos/exportar");
          if (!res.ok) {
            let detail = `Error ${res.status}`;
            try {
              const payload = await res.json();
              detail = payload.detail || payload.error || detail;
            } catch (_e) {
              // respuesta no JSON
            }
            throw new Error(detail);
          }
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = "opo-alicante-practicos-progreso.json";
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(function () {
            URL.revokeObjectURL(url);
          }, 1500);
          if (token === appState.routeToken && exportStatus) {
            exportStatus.textContent = "Progreso exportado.";
          }
        } catch (error) {
          if (token === appState.routeToken && exportStatus) {
            exportStatus.textContent = "No se pudo exportar el progreso: " + (error.message || "error desconocido");
          }
        } finally {
          exportBtn.disabled = false;
        }
      });
    }
  }

  async function viewPractico(token, id) {
    clearQuizTimer();
    setMain('<div class="loading">Cargando supuesto práctico…</div>');
    let sup;
    let progressItems = [];
    try {
      const results = await Promise.all([api(`/api/practicos/${encodeURIComponent(id)}`), getProgresoItems()]);
      sup = results[0];
      progressItems = results[1];
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "Supuesto no disponible",
          error.status === 404
            ? "No se ha encontrado este supuesto práctico en el contenido cargado."
            : error.message || "Ha ocurrido un error al cargar el supuesto.",
          '<a class="btn secondary" href="#/practicos">Volver a Prácticos</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;

    const temas = Array.isArray(sup.temas) ? sup.temas : [];
    const preguntas = Array.isArray(sup.preguntas) ? sup.preguntas : [];
    const totalPuntos = Number(sup.puntos_total) || 0;
    const progressMap = buildProgressMap(progressItems);
    const supProgress = progressMap.get(`supuesto:${sup.id}`) || {};
    const savedAnswers =
      supProgress.answers && typeof supProgress.answers === "object" ? supProgress.answers : {};
    const answers = {};
    const legacyKeys = [];
    preguntas.forEach(function (q, idx) {
      const qid = String(q.id || `q${idx + 1}`);
      let value = typeof savedAnswers[qid] === "string" ? savedAnswers[qid] : "";
      if (!value) {
        const legacyKey = `opo.practico.${sup.id}.${qid}`;
        const legacy = storageGet(legacyKey);
        if (legacy) {
          value = legacy;
          legacyKeys.push(legacyKey);
        }
      }
      answers[qid] = value;
    });
    const selfEval = normalizeRubricState(sup, supProgress.self_eval);

    setMain(`
      ${renderPrintHeaderHtml(
        `Práctico · ${sup.id}`,
        sup.titulo || sup.id,
        `Material de práctica (IA) — solución orientativa no oficial · Temas: ${temas.join(", ") || "-"} · Tiempo recomendado: ${Number(sup.tiempo_recomendado_min) || 0} min · ${totalPuntos} puntos`,
      )}
      <div class="page-head practico-head">
        <div>
          <a class="muted-link small" href="#/practicos">Volver a Prácticos</a>
          <p class="eyebrow">Práctico · ${esc(sup.id)}</p>
          <h1>${esc(sup.titulo || sup.id)}</h1>
          ${temasChipsHtml(temas)}
        </div>
        <div class="practico-meta-badges">
          <span class="badge ${dificultadBadgeClass(sup.dificultad)}">Dificultad: ${esc(dificultadLabel(sup.dificultad))}</span>
          <span class="badge">Tiempo recomendado: ${esc(Number(sup.tiempo_recomendado_min) || 0)} min</span>
          <span class="badge">${esc(totalPuntos)} puntos</span>
          <span class="badge">${preguntas.length} ${preguntas.length === 1 ? "pregunta" : "preguntas"}</span>
        </div>
      </div>

      <div class="inline-actions practico-toolbar no-print">
        <button type="button" class="btn secondary small" id="btn-practico-print">Imprimir soluciones (PDF)</button>
        ${reportButtonHtml("supuesto", sup.id, sup.titulo || sup.id)}
        <span class="save-status small" id="practico-save-status" aria-live="polite"></span>
      </div>

      <section class="card contexto-card">
        <h2>Contexto</h2>
        <div class="markdown-body">${markdown(sup.contexto || "")}</div>
      </section>

      <section class="card practico-questions-card">
        <div class="card-header">
          <h2>Preguntas</h2>
          <span class="muted small">Tus respuestas se guardan automáticamente en la base de datos local (SQLite).</span>
        </div>
        ${renderPracticoPreguntas(sup, answers)}
        <div class="practico-actions">
          <button type="button" class="btn secondary" id="btn-clear-answers">Borrar mis respuestas</button>
        </div>
      </section>

      <section class="card solution-reveal" id="practico-ayuda">
        <div class="card-header">
          <h2>Ayuda y corrección</h2>
          <span class="muted small">Ocultos por defecto: intenta realizar el supuesto antes de mirar.</span>
        </div>
        ${renderPracticoRevealBlock(sup, selfEval)}
      </section>
    `);

    const saveStatusEl = document.getElementById("practico-save-status");
    const saver = makeProgressSaver(
      "supuesto",
      sup.id,
      function () {
        return {
          answers: Object.assign({}, answers),
          self_eval: { total: selfEval.total, checked: Object.assign({}, selfEval.checked) },
        };
      },
      function (state, error) {
        updateSaveStatus(saveStatusEl, state, error);
        if (state === "saved") {
          legacyKeys.splice(0).forEach(storageRemove);
          main.querySelectorAll("textarea[data-qid]").forEach(function (textarea) {
            const article = textarea.closest(".practico-question");
            const status = article ? article.querySelector("[data-draft-status]") : null;
            if (status) status.textContent = textarea.value ? "Guardado" : "";
          });
        } else if (state === "saving") {
          main.querySelectorAll("textarea[data-qid]").forEach(function (textarea) {
            const article = textarea.closest(".practico-question");
            const status = article ? article.querySelector("[data-draft-status]") : null;
            if (status && textarea.value) status.textContent = "Guardando…";
          });
        } else if (state === "error") {
          main.querySelectorAll("textarea[data-qid]").forEach(function (textarea) {
            const article = textarea.closest(".practico-question");
            const status = article ? article.querySelector("[data-draft-status]") : null;
            if (status) status.textContent = "Error al guardar";
          });
        }
      },
    );
    registerProgressFlush(function (options) {
      return saver.flush(options);
    });

    bindPracticoDrafts(main, function (qid, value) {
      answers[qid] = value;
      saver.schedule();
    });
    bindPracticeToggles(main);
    const rubricaCtl = bindRubrica(main, sup, selfEval, function () {
      saver.schedule();
    });

    const printBtn = document.getElementById("btn-practico-print");
    if (printBtn) {
      printBtn.addEventListener("click", function () {
        openAllPracticePanels(main);
        window.print();
      });
    }
    if (legacyKeys.length) saver.schedule();

    const clearBtn = document.getElementById("btn-clear-answers");
    if (clearBtn) {
      clearBtn.addEventListener("click", async function () {
        if (!window.confirm("¿Borrar todas tus respuestas y tu autoevaluación de este supuesto?")) return;
        clearBtn.disabled = true;
        saver.cancel();
        await saver.flush();
        try {
          await requestDeleteProgreso("supuesto", sup.id);
        } catch (error) {
          clearBtn.disabled = false;
          updateSaveStatus(
            saveStatusEl,
            "error",
            new Error("No se pudieron borrar las respuestas: " + (error.message || "error desconocido")),
          );
          return;
        }
        if (token !== appState.routeToken) return;
        preguntas.forEach(function (q, idx) {
          const qid = String(q.id || `q${idx + 1}`);
          answers[qid] = "";
          storageRemove(`opo.practico.${sup.id}.${qid}`);
        });
        legacyKeys.splice(0);
        main.querySelectorAll("textarea[data-qid]").forEach(function (textarea) {
          textarea.value = "";
          const article = textarea.closest(".practico-question");
          const status = article ? article.querySelector("[data-draft-status]") : null;
          if (status) status.textContent = "Respuestas borradas";
        });
        rubricaCtl.reset();
        updateSaveStatus(saveStatusEl, "Respuestas borradas.");
        clearBtn.disabled = false;
      });
    }
  }

  async function viewSimulacro(token, id) {
    clearQuizTimer();
    setMain('<div class="loading">Cargando simulacro…</div>');
    let data;
    let progressItems = [];
    try {
      const results = await Promise.all([api("/api/practicos"), getProgresoItems()]);
      data = results[0];
      progressItems = results[1];
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudo cargar el simulacro",
          error.message || "Ha ocurrido un error al cargar los datos del simulacro.",
          '<a class="btn secondary" href="#/practicos">Volver a Prácticos</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;

    const meta = data && data.meta ? data.meta : null;
    const simulacros = data && Array.isArray(data.simulacros) ? data.simulacros : [];
    const sim = simulacros.find(function (s) {
      return String(s.id) === String(id);
    });
    if (!meta || meta.existe === false || !sim) {
      setMain(
        emptyState(
          "Simulacro no disponible",
          "No se ha encontrado este simulacro entre los disponibles.",
          '<a class="btn secondary" href="#/practicos">Volver a Prácticos</a>',
        ),
      );
      return;
    }

    const supIds = Array.isArray(sim.supuestos) ? sim.supuestos : [];
    let detalles;
    try {
      detalles = await Promise.all(
        supIds.map(function (sid) {
          return api(`/api/practicos/${encodeURIComponent(sid)}`).catch(function () {
            return null;
          });
        }),
      );
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudo cargar el simulacro",
          error.message || "Ha ocurrido un error al cargar los supuestos.",
          '<a class="btn secondary" href="#/practicos">Volver a Prácticos</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;

    const supuestos = detalles.filter(function (s) {
      return s && typeof s === "object";
    });
    if (supuestos.length === 0) {
      setMain(
        emptyState(
          "Sin supuestos disponibles",
          "Los supuestos de este simulacro todavía no están cargados. Inténtalo de nuevo cuando el contenido esté completo.",
          '<a class="btn secondary" href="#/practicos">Volver a Prácticos</a>',
        ),
      );
      return;
    }

    const totalMin = Number(sim.tiempo_min) > 0 ? Number(sim.tiempo_min) : 90;
    const totalSeconds = totalMin * 60;
    const missingCount = supIds.length - supuestos.length;
    const simProgress = buildProgressMap(progressItems).get(`simulacro:${sim.id}`) || {};
    const savedAnswers = simProgress.answers && typeof simProgress.answers === "object" ? simProgress.answers : {};
    const savedSelfEval = simProgress.self_eval && typeof simProgress.self_eval === "object" ? simProgress.self_eval : {};
    const answersBySup = {};
    const selfEvalBySup = {};
    const legacyKeys = [];
    let migratedFlat = false;
    supuestos.forEach(function (sup) {
      const supId = String(sup.id);
      answersBySup[supId] = {};
      const nested = savedAnswers[supId] && typeof savedAnswers[supId] === "object" ? savedAnswers[supId] : null;
      (Array.isArray(sup.preguntas) ? sup.preguntas : []).forEach(function (q, idx) {
        const qid = String(q.id || `q${idx + 1}`);
        let value = "";
        if (nested && typeof nested[qid] === "string") value = nested[qid];
        else if (!nested && typeof savedAnswers[qid] === "string") {
          value = savedAnswers[qid];
          if (value) migratedFlat = true;
        }
        if (!value) {
          const legacyKey = `opo.simulacro.${sim.id}.${supId}.${qid}`;
          const legacy = storageGet(legacyKey);
          if (legacy) {
            value = legacy;
            legacyKeys.push(legacyKey);
          }
        }
        answersBySup[supId][qid] = value;
      });
      selfEvalBySup[supId] = normalizeRubricState(sup, savedSelfEval[supId]);
    });
    let finished = Boolean(simProgress.finished === true || simProgress.finished === "true");

    const supuestosHtml = supuestos
      .map(function (sup, idx) {
        const supId = String(sup.id);
        return `<section class="card practico-questions-card simulacro-supuesto" data-supuesto="${esc(supId)}" id="sim-sup-${idx}">
          <div class="practico-supuesto-head">
            <div>
              <span class="badge">Supuesto ${idx + 1} · ${esc(supId)}</span>
              <h2>${esc(sup.titulo || supId)}</h2>
              ${temasChipsHtml(sup.temas)}
            </div>
            <div class="practico-meta-badges">
              ${reportButtonHtml("supuesto", sup.id, sup.titulo || sup.id)}
              <span class="badge ${dificultadBadgeClass(sup.dificultad)}">${esc(dificultadLabel(sup.dificultad))}</span>
              <span class="badge">${esc(Number(sup.puntos_total) || 0)} puntos</span>
            </div>
          </div>
          <h3>Contexto</h3>
          <div class="markdown-body contexto-box">${markdown(sup.contexto || "")}</div>
          <h3>Preguntas</h3>
          ${renderPracticoPreguntas(sup, answersBySup[supId])}
          <div class="simulacro-solucion" data-solucion="${esc(supId)}" hidden>
            <h2>Soluciones y criterios · ${esc(sup.titulo || supId)}</h2>
            ${renderPracticoRevealBlock(sup, selfEvalBySup[supId])}
          </div>
        </section>`;
      })
      .join("");

    setMain(`
      ${renderPrintHeaderHtml(
        `Simulacro · ${sim.id}`,
        sim.titulo || sim.id,
        `Material de práctica (IA) — solución orientativa no oficial · Tiempo total: ${totalMin} min · Dificultad: ${dificultadLabel(sim.dificultad)} · ${supuestos.length} ${supuestos.length === 1 ? "supuesto" : "supuestos"}`,
      )}
      <div class="page-head practico-head">
        <div>
          <a class="muted-link small" href="#/practicos">Volver a Prácticos</a>
          <p class="eyebrow">Simulacro · ${esc(sim.id)}</p>
          <h1>${esc(sim.titulo || sim.id)}</h1>
          ${sim.descripcion ? `<p class="muted">${esc(sim.descripcion)}</p>` : ""}
        </div>
        <div class="practico-meta-badges">
          <span class="badge">Tiempo total: ${esc(totalMin)} min</span>
          <span class="badge ${dificultadBadgeClass(sim.dificultad)}">Dificultad: ${esc(dificultadLabel(sim.dificultad))}</span>
          <span class="badge">${supuestos.length} ${supuestos.length === 1 ? "supuesto" : "supuestos"}</span>
        </div>
      </div>

      <div class="inline-actions practico-toolbar no-print">
        <button type="button" class="btn secondary small" id="btn-sim-print">Imprimir soluciones (PDF)</button>
        <button type="button" class="btn ghost small" id="btn-sim-clear">Borrar mis respuestas</button>
        <span class="save-status small" id="simulacro-save-status" aria-live="polite"></span>
      </div>

      ${missingCount > 0 ? `<div class="notice">Algunos supuestos de este simulacro todavía no están cargados (${missingCount} de ${supIds.length}). Se muestran solo los disponibles.</div>` : ""}

      <section class="card simulacro-instructions">
        <h2>Instrucciones</h2>
        <ul>
          <li>Tiempo total del simulacro: <strong>${esc(totalMin)} minutos</strong>. Puedes usar el temporizador de la barra inferior.</li>
          <li>Escribe tus respuestas en los recuadros de cada pregunta. Se guardan automáticamente en la base de datos local (SQLite).</li>
          <li>Pulsa «Comenzar simulacro» para iniciar la cuenta atrás.</li>
          <li>Puedes moverte entre los supuestos con los botones de navegación (sin detener el temporizador).</li>
          <li>Pulsa «Finalizar y corregir» para detener el tiempo y ver las soluciones y criterios. Si se agota el tiempo, se muestran automáticamente sin bloquear la página.</li>
          <li>«Cerrar simulacro» detiene la cuenta atrás y vuelve a la lista de Prácticos.</li>
          <li>La solución es orientativa y no oficial. En esta prueba no hay penalización por respuesta errónea: se valora la resolución razonada y la claridad.</li>
        </ul>
      </section>

      <section class="simulacro-bar" id="simulacro-bar">
        <div class="simulacro-timer-wrap">
          <span class="timer" id="simulacro-timer">${formatClock(totalSeconds)}</span>
          <span class="small muted" id="simulacro-status">Pulsa «Comenzar simulacro» para iniciar la cuenta atrás.</span>
        </div>
        <div class="inline-actions">
          <button type="button" class="btn primary" id="btn-sim-start">Comenzar simulacro</button>
          <button type="button" class="btn secondary" id="btn-sim-finish">Finalizar y corregir</button>
          <button type="button" class="btn ghost" id="btn-sim-reset">Reiniciar</button>
          <button type="button" class="btn ghost" id="btn-sim-close">Cerrar simulacro</button>
        </div>
      </section>

      <div class="warning-box" id="simulacro-timeup" hidden role="status" aria-live="polite">
        <strong id="simulacro-timeup-title"></strong>
        <p id="simulacro-timeup-text"></p>
      </div>

      <section class="card simulacro-eval-summary" id="simulacro-eval-summary" hidden>
        <div class="card-header">
          <h2>Autoevaluación del simulacro</h2>
          <span class="muted small">Puntuación por supuesto y nota media sobre 10</span>
        </div>
        <div class="sim-eval-list" id="sim-eval-list"></div>
        <div class="practico-eval-total sim-eval-media">
          <span>Nota media: <strong id="sim-eval-media-total">0</strong> / 10</span>
          <span class="badge bad" id="sim-eval-media-status">No apto/a</span>
        </div>
      </section>

      <nav class="simulacro-nav" aria-label="Navegación entre supuestos del simulacro">
        <div class="simulacro-nav-controls">
          <button type="button" class="btn secondary small" id="btn-sim-prev" disabled>Anterior</button>
          <span class="small muted" id="simulacro-nav-pos">Supuesto 1 de ${supuestos.length}</span>
          <button type="button" class="btn secondary small" id="btn-sim-next" ${supuestos.length <= 1 ? "disabled" : ""}>Siguiente</button>
        </div>
        <div class="simulacro-nav-tabs">
          ${supuestos
            .map(function (sup, idx) {
              return `<button type="button" class="chip" data-goto-sup="${idx}">${idx + 1}. ${esc(sup.titulo || sup.id)}</button>`;
            })
            .join("")}
        </div>
      </nav>

      ${supuestosHtml}
    `);

    const saveStatusEl = document.getElementById("simulacro-save-status");
    function updateSimSummary() {
      const listEl = document.getElementById("sim-eval-list");
      if (!listEl) return;
      let sum = 0;
      listEl.innerHTML = supuestos
        .map(function (sup) {
          const sid = String(sup.id);
          const total = Number(selfEvalBySup[sid] && selfEvalBySup[sid].total) || 0;
          sum += total;
          return `<div class="sim-eval-row"><span>${esc(sup.titulo || sid)}</span><strong>${esc(formatPuntos(total))} / 10</strong></div>`;
        })
        .join("");
      const media = supuestos.length ? Math.round((sum / supuestos.length) * 100) / 100 : 0;
      const mediaEl = document.getElementById("sim-eval-media-total");
      if (mediaEl) mediaEl.textContent = formatPuntos(media);
      const mediaStatusEl = document.getElementById("sim-eval-media-status");
      if (mediaStatusEl) {
        const passed = media >= 5;
        mediaStatusEl.className = `badge ${passed ? "ok" : "bad"}`;
        mediaStatusEl.textContent = passed ? "Apto/a (≥ 5)" : "No apto/a";
      }
    }
    const saver = makeProgressSaver(
      "simulacro",
      sim.id,
      function () {
        const answers = {};
        supuestos.forEach(function (sup) {
          const sid = String(sup.id);
          answers[sid] = Object.assign({}, answersBySup[sid]);
        });
        const self_eval = {};
        supuestos.forEach(function (sup) {
          const sid = String(sup.id);
          const state = selfEvalBySup[sid];
          self_eval[sid] = { total: state.total, checked: Object.assign({}, state.checked) };
        });
        return { answers: answers, self_eval: self_eval, finished: Boolean(finished) };
      },
      function (state, error) {
        updateSaveStatus(saveStatusEl, state, error);
        if (state === "saved") {
          legacyKeys.splice(0).forEach(storageRemove);
          main.querySelectorAll("textarea[data-qid]").forEach(function (textarea) {
            const article = textarea.closest(".practico-question");
            const status = article ? article.querySelector("[data-draft-status]") : null;
            if (status) status.textContent = textarea.value ? "Guardado" : "";
          });
        } else if (state === "saving") {
          main.querySelectorAll("textarea[data-qid]").forEach(function (textarea) {
            const article = textarea.closest(".practico-question");
            const status = article ? article.querySelector("[data-draft-status]") : null;
            if (status && textarea.value) status.textContent = "Guardando…";
          });
        } else if (state === "error") {
          main.querySelectorAll("textarea[data-qid]").forEach(function (textarea) {
            const article = textarea.closest(".practico-question");
            const status = article ? article.querySelector("[data-draft-status]") : null;
            if (status) status.textContent = "Error al guardar";
          });
        }
      },
    );
    registerProgressFlush(function (options) {
      return saver.flush(options);
    });

    const rubricaCtls = {};
    bindPracticoDrafts(main, function (qid, value, textarea) {
      const panel = textarea.closest ? textarea.closest(".simulacro-supuesto") : null;
      const supId = panel ? panel.getAttribute("data-supuesto") : String(supuestos[0].id);
      if (answersBySup[supId] && Object.prototype.hasOwnProperty.call(answersBySup[supId], qid)) {
        answersBySup[supId][qid] = value;
      }
      saver.schedule();
    });
    const detailPanels = Array.from(main.querySelectorAll(".simulacro-supuesto"));
    supuestos.forEach(function (sup, idx) {
      const panel = detailPanels[idx];
      if (!panel) return;
      const supId = String(sup.id);
      const revealRoot = panel.querySelector(".simulacro-solucion");
      if (revealRoot) bindPracticeToggles(revealRoot);
      rubricaCtls[supId] = bindRubrica(panel, sup, selfEvalBySup[supId], function () {
        saver.schedule();
        updateSimSummary();
      });
    });
    updateSimSummary();
    if (legacyKeys.length || migratedFlat) saver.schedule();

    const timerEl = document.getElementById("simulacro-timer");
    const statusEl = document.getElementById("simulacro-status");
    const barEl = document.getElementById("simulacro-bar");
    const startBtn = document.getElementById("btn-sim-start");
    const finishBtn = document.getElementById("btn-sim-finish");
    const resetBtn = document.getElementById("btn-sim-reset");
    const closeBtn = document.getElementById("btn-sim-close");
    const timeUpEl = document.getElementById("simulacro-timeup");
    const timeUpTitle = document.getElementById("simulacro-timeup-title");
    const timeUpText = document.getElementById("simulacro-timeup-text");
    const navPosEl = document.getElementById("simulacro-nav-pos");
    const prevSupBtn = document.getElementById("btn-sim-prev");
    const nextSupBtn = document.getElementById("btn-sim-next");
    const navTabBtns = Array.from(main.querySelectorAll("[data-goto-sup]"));
    const supPanels = Array.from(main.querySelectorAll(".simulacro-supuesto"));
    const solutionEls = Array.from(main.querySelectorAll(".simulacro-solucion"));
    const textareas = Array.from(main.querySelectorAll("textarea[data-qid]"));
    const printBtn = document.getElementById("btn-sim-print");
    const clearBtn = document.getElementById("btn-sim-clear");
    const summaryEl = document.getElementById("simulacro-eval-summary");
    if (printBtn) {
      printBtn.addEventListener("click", function () {
        solutionEls.forEach(function (el) {
          el.hidden = false;
          openAllPracticePanels(el);
        });
        window.print();
      });
    }

    let timerEndAt = 0;
    let started = false;
    let currentSupIdx = 0;

    function updateSupNav() {
      if (navPosEl) navPosEl.textContent = `Supuesto ${currentSupIdx + 1} de ${supPanels.length}`;
      if (prevSupBtn) prevSupBtn.disabled = currentSupIdx <= 0;
      if (nextSupBtn) nextSupBtn.disabled = currentSupIdx >= supPanels.length - 1;
      navTabBtns.forEach(function (button) {
        const idx = Number(button.getAttribute("data-goto-sup"));
        button.classList.toggle("active", idx === currentSupIdx);
        button.setAttribute("aria-current", idx === currentSupIdx ? "true" : "false");
      });
    }

    function goToSup(idx) {
      if (!supPanels.length) return;
      currentSupIdx = Math.max(0, Math.min(supPanels.length - 1, idx));
      updateSupNav();
      supPanels[currentSupIdx].scrollIntoView({ behavior: "smooth", block: "start" });
    }

    navTabBtns.forEach(function (button) {
      button.addEventListener("click", function () {
        goToSup(Number(button.getAttribute("data-goto-sup")));
      });
    });
    if (prevSupBtn) {
      prevSupBtn.addEventListener("click", function () {
        goToSup(currentSupIdx - 1);
      });
    }
    if (nextSupBtn) {
      nextSupBtn.addEventListener("click", function () {
        goToSup(currentSupIdx + 1);
      });
    }
    updateSupNav();

    function revealSolutions() {
      solutionEls.forEach(function (el) {
        el.hidden = false;
        openAllPracticePanels(el);
      });
      if (barEl) barEl.classList.add("finished");
      if (summaryEl) summaryEl.hidden = false;
      updateSimSummary();
    }

    function finishSimulacro(auto) {
      if (finished) return;
      finished = true;
      started = false;
      clearQuizTimer();
      saver.schedule();
      saver.flush();
      revealSolutions();
      if (startBtn) startBtn.disabled = true;
      if (finishBtn) finishBtn.disabled = true;
      if (auto && timerEl) {
        timerEl.textContent = formatClock(0);
        timerEl.classList.add("timer-expired");
      }
      if (statusEl) {
        statusEl.textContent = auto
          ? "Tiempo agotado. Se han mostrado las soluciones y criterios de todos los supuestos."
          : "Simulacro finalizado. Se han mostrado las soluciones y criterios de todos los supuestos.";
      }
      if (timeUpEl) {
        timeUpEl.hidden = false;
        timeUpEl.classList.toggle("info", !auto);
        if (timeUpTitle) timeUpTitle.textContent = auto ? "Tiempo agotado" : "Simulacro finalizado";
        if (timeUpText) {
          timeUpText.textContent = auto
            ? "Se ha agotado el tiempo del simulacro. La página sigue disponible: puedes seguir revisando tus respuestas y consultar las soluciones y criterios de cada supuesto."
            : "Has finalizado el simulacro. Puedes revisar tus respuestas y consultar las soluciones y criterios de cada supuesto.";
        }
      }
    }

    function tickSimulacro() {
      if (finished) return;
      const remaining = Math.max(0, Math.floor((timerEndAt - Date.now()) / 1000));
      if (timerEl) timerEl.textContent = formatClock(remaining);
      if (remaining <= 0) {
        clearQuizTimer();
        finishSimulacro(true);
      }
    }

    if (finished) {
      clearQuizTimer();
      started = false;
      revealSolutions();
      if (startBtn) startBtn.disabled = true;
      if (finishBtn) finishBtn.disabled = true;
      if (timerEl) {
        timerEl.textContent = formatClock(0);
        timerEl.classList.remove("timer-expired");
      }
      if (statusEl) statusEl.textContent = "Simulacro finalizado. Se muestran las soluciones y criterios de todos los supuestos.";
      if (timeUpEl) {
        timeUpEl.hidden = false;
        timeUpEl.classList.add("info");
        if (timeUpTitle) timeUpTitle.textContent = "Simulacro finalizado";
        if (timeUpText) {
          timeUpText.textContent = "Este simulacro ya estaba finalizado. Puedes revisar tus respuestas, tus autoevaluaciones y las soluciones y criterios de cada supuesto.";
        }
      }
    }

    function clearAllSimState() {
      clearQuizTimer();
      started = false;
      finished = false;
      timerEndAt = 0;
      supuestos.forEach(function (sup) {
        const sid = String(sup.id);
        (Array.isArray(sup.preguntas) ? sup.preguntas : []).forEach(function (q, idx) {
          const qid = String(q.id || `q${idx + 1}`);
          if (answersBySup[sid]) answersBySup[sid][qid] = "";
        });
        const ctl = rubricaCtls[sid];
        if (ctl) ctl.reset();
      });
      legacyKeys.splice(0).forEach(storageRemove);
      textareas.forEach(function (textarea) {
        textarea.value = "";
        const article = textarea.closest(".practico-question");
        const status = article ? article.querySelector("[data-draft-status]") : null;
        if (status) status.textContent = "";
      });
      solutionEls.forEach(function (el) {
        el.hidden = true;
        PRACTICO_REVEAL_KEYS.forEach(function (key) {
          setPracticePanel(el, key, false);
        });
        setPracticePanel(el, "rubrica", false);
      });
      if (summaryEl) summaryEl.hidden = true;
      if (barEl) barEl.classList.remove("finished");
      if (startBtn) startBtn.disabled = false;
      if (finishBtn) finishBtn.disabled = false;
      if (timerEl) {
        timerEl.textContent = formatClock(totalSeconds);
        timerEl.classList.remove("timer-expired");
      }
      if (timeUpEl) timeUpEl.hidden = true;
      if (statusEl) statusEl.textContent = "Pulsa «Comenzar simulacro» para iniciar la cuenta atrás.";
      currentSupIdx = 0;
      updateSupNav();
      updateSimSummary();
    }

    if (startBtn) {
      startBtn.addEventListener("click", function () {
        if (started || finished) return;
        started = true;
        timerEndAt = Date.now() + totalSeconds * 1000;
        startBtn.disabled = true;
        if (finishBtn) finishBtn.disabled = false;
        if (timerEl) {
          timerEl.textContent = formatClock(totalSeconds);
          timerEl.classList.remove("timer-expired");
        }
        if (timeUpEl) timeUpEl.hidden = true;
        if (statusEl) statusEl.textContent = "Temporizador en marcha. Las soluciones permanecen ocultas hasta finalizar.";
        clearQuizTimer();
        appState.quizTimer = setInterval(function () {
          if (token !== appState.routeToken) {
            clearQuizTimer();
            return;
          }
          tickSimulacro();
        }, 1000);
      });
    }

    if (finishBtn) {
      finishBtn.addEventListener("click", function () {
        finishSimulacro(false);
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener("click", function () {
        if (started && !finished && !window.confirm("¿Cerrar el simulacro? Se detendrá la cuenta atrás y volverás a Prácticos.")) {
          return;
        }
        clearQuizTimer();
        location.hash = "#/practicos";
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        const hasAnswers = textareas.some(function (t) {
          return t.value.trim() !== "";
        });
        if ((hasAnswers || finished) && !window.confirm("¿Reiniciar el simulacro? Se borrarán tus respuestas, tu autoevaluación y el temporizador.")) {
          return;
        }
        saver.cancel();
        clearAllSimState();
        saver.schedule();
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener("click", async function () {
        if (!window.confirm("¿Borrar todas tus respuestas y autoevaluaciones de este simulacro?")) return;
        clearBtn.disabled = true;
        saver.cancel();
        await saver.flush();
        try {
          await requestDeleteProgreso("simulacro", sim.id);
        } catch (error) {
          clearBtn.disabled = false;
          updateSaveStatus(
            saveStatusEl,
            "error",
            new Error("No se pudieron borrar las respuestas: " + (error.message || "error desconocido")),
          );
          return;
        }
        if (token !== appState.routeToken) return;
        clearAllSimState();
        updateSaveStatus(saveStatusEl, "Respuestas borradas.");
        clearBtn.disabled = false;
      });
    }
  }

  // ---------- Modo Examen Práctico ----------
  const EXAM_WARNINGS = [
    {
      key: "30",
      sec: 30 * 60,
      title: "Quedan 30 minutos",
      text: "Quedan 30 minutos de examen. El tiempo se calcula con la hora límite guardada en el servidor.",
    },
    {
      key: "10",
      sec: 10 * 60,
      title: "Quedan 10 minutos",
      text: "Quedan 10 minutos. Revisa tus respuestas; se guardan automáticamente.",
    },
    {
      key: "5",
      sec: 5 * 60,
      title: "Quedan 5 minutos",
      text: "Quedan 5 minutos para finalizar el examen.",
    },
  ];

  function examRubricData(sup) {
    const rubrica = Array.isArray(sup.rubrica) ? sup.rubrica : [];
    if (rubrica.length) return { source: "rubrica", items: rubrica };
    const criterios = Array.isArray(sup.criterios_correccion) ? sup.criterios_correccion : [];
    return { source: "criterios", items: criterios };
  }

  function renderExamRubricaHtml(sup, saved) {
    const info = examRubricData(sup);
    const items = info.items.map(function (it, idx) {
      return {
        criterio: String((it && it.criterio) || `Criterio ${idx + 1}`),
        descripcion: String((it && it.descripcion) || ""),
        puntos: Math.max(0, Number(it && it.puntos) || 0),
      };
    });
    if (!items.length) {
      return `<section class="card exam-eval-card" data-exam-rubric="${esc(sup.id)}" data-rubric-source="none">
        <div class="card-header"><h2>Autoevaluación · ${esc(sup.titulo || sup.id)}</h2></div>
        <p class="muted small">Este supuesto no tiene rúbrica ni criterios de corrección definidos.</p>
      </section>`;
    }
    let checked = items.map(function () {
      return false;
    });
    let hasSavedChecked = false;
    if (saved && Array.isArray(saved.checked)) {
      hasSavedChecked = true;
      checked = items.map(function (_it, idx) {
        return Boolean(saved.checked[idx]);
      });
    } else if (saved && saved.checked && typeof saved.checked === "object") {
      hasSavedChecked = true;
      checked = items.map(function (_it, idx) {
        return Boolean(saved.checked[idx] != null ? saved.checked[idx] : saved.checked[String(idx)]);
      });
    }
    const maxTotal = Math.round(
      items.reduce(function (acc, it) {
        return acc + it.puntos;
      }, 0) * 100,
    ) / 100;
    let total = 0;
    if (hasSavedChecked) {
      items.forEach(function (it, idx) {
        if (checked[idx]) total += it.puntos;
      });
    } else if (saved && Number.isFinite(Number(saved.total))) {
      total = Number(saved.total);
    }
    total = Math.round(total * 100) / 100;
    const passed = total >= 5;
    return `<section class="card exam-eval-card" data-exam-rubric="${esc(sup.id)}" data-rubric-source="${esc(info.source)}">
      <div class="practico-eval-head">
        <div>
          <h2>Autoevaluación · ${esc(sup.titulo || sup.id)}</h2>
          <p class="muted small">${
            info.source === "rubrica"
              ? "Marca los apartados de la rúbrica que consideres cumplidos en tu respuesta."
              : "Este supuesto no trae rúbrica propia; se usan sus criterios de corrección como lista de comprobación."
          } La puntuación se suma sobre 10 y el mínimo para superar la prueba es 5.</p>
        </div>
      </div>
      <div class="practico-eval-items exam-rubric-items">
        ${items
          .map(function (it, idx) {
            return `<label class="practico-eval-row exam-rubric-row">
              <span class="exam-rubric-label">
                <input type="checkbox" data-rubric-idx="${idx}" data-rubric-puntos="${esc(it.puntos)}" ${checked[idx] ? "checked" : ""}>
                <span><strong>${idx + 1}. ${esc(it.criterio)}</strong>${
                  it.descripcion ? `<span class="muted small exam-rubric-desc"> ${esc(it.descripcion)}</span>` : ""
                }</span>
              </span>
              <span class="badge neutral exam-rubric-points">${esc(formatPuntos(it.puntos))} pts</span>
            </label>`;
          })
          .join("")}
      </div>
      <div class="practico-eval-total">
        <span>Total: <strong data-rubric-total>${esc(formatPuntos(total))}</strong> / 10</span>
        <span class="badge ${passed ? "ok" : "bad"}" data-rubric-status>${passed ? "Supera el mínimo de 5" : "No alcanza el mínimo de 5"}</span>
      </div>
      ${maxTotal !== 10 ? `<p class="muted small">La suma máxima de estos apartados es ${esc(formatPuntos(maxTotal))} puntos.</p>` : ""}
    </section>`;
  }

  function saveExamProgress(session, selfEvalOverride) {
    if (!session || session.id == null) return Promise.resolve(false);
    const data = {
      session_id: session.id,
      finished: Boolean(session.finished_at),
      started_at: session.started_at || null,
      finished_at: session.finished_at || null,
      supuestos: Array.isArray(session.supuestos) ? session.supuestos : [],
      self_eval: selfEvalOverride || (session.data && session.data.self_eval) || {},
    };
    return putProgreso("examen", String(session.id), data);
  }

  function renderExamStart(token) {
    setMain(`
      <div class="page-head practico-head">
        <div>
          <a class="muted-link small" href="#/practicos">Volver a Prácticos</a>
          <p class="eyebrow">Prácticos</p>
          <h1>Modo Examen Práctico (150 min)</h1>
          <p class="muted">Simulación completa del segundo ejercicio con temporizador fijo de 150 minutos.</p>
        </div>
      </div>
      <section class="card">
        <h2>Antes de empezar</h2>
        <ul>
          <li>La sesión dura <strong>150 minutos sin pausa</strong>. La hora límite se guarda en el servidor y se mantiene aunque cierres o recargues la página.</li>
          <li>En este modo no hay pausa: si sales de la página, el tiempo sigue corriendo.</li>
          <li>Se cargan por defecto los supuestos del simulacro completo <code>sim-03</code> (o el simulacro disponible si no existe).</li>
          <li>Tus respuestas se guardan periódicamente en el servidor mientras el examen está activo. Al llegar al límite o pulsar «Finalizar examen», la sesión se cierra y solo podrás revisar y autoevaluarte.</li>
          <li>Al finalizar se muestra una autoevaluación con la rúbrica o los criterios de corrección de cada supuesto.</li>
        </ul>
        <div class="inline-actions">
          <button type="button" class="btn primary" id="btn-exam-start">Comenzar examen (150 min)</button>
          <span class="small muted" id="exam-start-status" aria-live="polite"></span>
        </div>
      </section>
    `);
    const btn = document.getElementById("btn-exam-start");
    const status = document.getElementById("exam-start-status");
    if (!btn) return;
    btn.addEventListener("click", async function () {
      btn.disabled = true;
      if (status) status.textContent = "Creando sesión de examen…";
      try {
        const result = await fetchExamJson("/api/practicos/examen", { method: "POST", body: {} });
        if (token !== appState.routeToken) return;
        if (result.data && result.data.replayed && status) {
          status.textContent = "Había una sesión activa: se retoma ahora.";
        }
        await viewExamenPractico(token);
      } catch (error) {
        if (token !== appState.routeToken) return;
        btn.disabled = false;
        let message = error.message || "error desconocido";
        if (error.data && error.data.error === "no_practicos") {
          message = "No hay supuestos prácticos cargados para iniciar el examen.";
        }
        if (status) status.textContent = "No se pudo iniciar el examen: " + message;
      }
    });
  }

  function renderExamFinished(token, initialSession, supuestos, reason) {
    clearQuizTimer();
    let session = initialSession;
    const selfEval = Object.assign(
      {},
      session.data && session.data.self_eval && typeof session.data.self_eval === "object" ? session.data.self_eval : {},
    );
    const answers = session.data && session.data.answers && typeof session.data.answers === "object" ? session.data.answers : {};
    const timeUp =
      reason === "timeup" ||
      Boolean(session.finished_at && session.deadline_at && String(session.finished_at) >= String(session.deadline_at));

    const blocks = supuestos
      .map(function (sup, idx) {
        const supId = String(sup.id);
        const preguntas = Array.isArray(sup.preguntas) ? sup.preguntas : [];
        const answersHtml = preguntas.length
          ? preguntas
              .map(function (q, qidx) {
                const qid = String(q.id || `q${qidx + 1}`);
                const value = answers[qid] != null ? String(answers[qid]) : "";
                const puntos = Number(q.puntos) || 0;
                return `<article class="practico-question">
                  <div class="practico-question-head"><span class="badge">Pregunta ${qidx + 1} · ${esc(puntos)} ${puntos === 1 ? "punto" : "puntos"}</span></div>
                  <div class="markdown-body question-text">${markdown(q.enunciado || "")}</div>
                  <div class="practico-answer-label">Tu respuesta</div>
                  ${
                    value.trim()
                      ? `<div class="practico-answer-readonly">${esc(value)}</div>`
                      : '<p class="muted small">Sin respuesta.</p>'
                  }
                </article>`;
              })
              .join("")
          : '<p class="muted">Este supuesto no tiene preguntas definidas.</p>';
        return `<section class="card practico-questions-card exam-finished-sup" data-exam-sup="${esc(supId)}" id="exam-fin-${idx}">
          <div class="practico-supuesto-head">
            <div>
              <span class="badge">Supuesto ${idx + 1} · ${esc(supId)}</span>
              <h2>${esc(sup.titulo || supId)}</h2>
              ${temasChipsHtml(sup.temas)}
            </div>
            <div class="practico-meta-badges">
              <span class="badge ${dificultadBadgeClass(sup.dificultad)}">${esc(dificultadLabel(sup.dificultad))}</span>
              <span class="badge">${esc(Number(sup.puntos_total) || 0)} puntos</span>
            </div>
          </div>
          <h3>Contexto</h3>
          <div class="markdown-body contexto-box">${markdown(sup.contexto || "")}</div>
          <h3>Tu hoja de respuestas</h3>
          ${answersHtml}
          <div class="exam-solutions">
            <h3>Soluciones y corrección</h3>
            ${renderPracticoRevealBlock(sup)}
          </div>
          ${renderExamRubricaHtml(sup, selfEval[supId])}
        </section>`;
      })
      .join("");

    setMain(`
      <div class="exam-finished">
        <div class="page-head practico-head">
          <div>
            <a class="muted-link small" href="#/practicos">Volver a Prácticos</a>
            <p class="eyebrow">Modo Examen Práctico · Sesión #${esc(session.id)}</p>
            <h1>Examen práctico ${timeUp ? "agotado" : "finalizado"}</h1>
            <p class="muted">Inicio: ${esc(fmtDateTime(session.started_at))} · Fin: ${esc(fmtDateTime(session.finished_at || session.deadline_at))}</p>
          </div>
          <div class="practico-meta-badges">
            <button type="button" class="btn secondary small" id="btn-exam-print">Imprimir / Guardar PDF</button>
            <button type="button" class="btn primary small" id="btn-exam-new">Comenzar nuevo examen (150 min)</button>
          </div>
        </div>
        <div class="warning-box${timeUp ? "" : " info"}" role="status">
          <strong>${timeUp ? "Tiempo agotado" : "Examen finalizado"}</strong>
          <p>${
            timeUp
              ? "Se ha agotado el tiempo del examen y la sesión está cerrada: ya no se pueden modificar las respuestas. Puedes revisar tu hoja de respuestas, consultar las soluciones y completar la autoevaluación."
              : "Has finalizado el examen. La sesión está cerrada y solo permite revisar, imprimir y completar la autoevaluación."
          }</p>
        </div>
        <section class="card exam-eval-status-card">
          <div class="card-header">
            <h2>Autoevaluación con rúbrica</h2>
            <span class="small muted" id="exam-eval-status" aria-live="polite">Autoevaluación guardada en el servidor.</span>
          </div>
          <p class="muted small">Marca en cada supuesto los criterios que cumple tu respuesta. La puntuación se suma sobre 10 y se indica si alcanzas el mínimo de 5. El progreso se guarda en el servidor.</p>
        </section>
        ${blocks}
      </div>
    `);

    main.querySelectorAll(".exam-finished-sup").forEach(function (panel) {
      const revealRoot = panel.querySelector(".exam-solutions");
      if (revealRoot) bindPracticeToggles(revealRoot);
    });

    const printBtn = document.getElementById("btn-exam-print");
    if (printBtn) {
      printBtn.addEventListener("click", function () {
        window.print();
      });
    }

    const newBtn = document.getElementById("btn-exam-new");
    if (newBtn) {
      newBtn.addEventListener("click", async function () {
        if (!window.confirm("¿Comenzar un nuevo examen de 150 minutos? La sesión anterior quedará guardada.")) return;
        newBtn.disabled = true;
        try {
          await fetchExamJson("/api/practicos/examen", { method: "POST", body: {} });
          if (token !== appState.routeToken) return;
          await viewExamenPractico(token);
        } catch (error) {
          if (token !== appState.routeToken) return;
          newBtn.disabled = false;
          const evalStatus = document.getElementById("exam-eval-status");
          if (evalStatus) {
            let message = error.message || "error desconocido";
            if (error.data && error.data.error === "no_practicos") {
              message = "No hay supuestos prácticos cargados.";
            }
            evalStatus.textContent = "No se pudo iniciar un nuevo examen: " + message;
          }
        }
      });
    }

    const evalStatusEl = document.getElementById("exam-eval-status");
    let evalSaveTimer = null;
    function scheduleEvalSave() {
      if (evalStatusEl) evalStatusEl.textContent = "Guardando autoevaluación…";
      if (evalSaveTimer) clearTimeout(evalSaveTimer);
      evalSaveTimer = setTimeout(async function () {
        if (token !== appState.routeToken) return;
        try {
          const result = await fetchExamJson(`/api/practicos/examen/${session.id}/autoevaluacion`, {
            method: "POST",
            body: { self_eval: selfEval },
          });
          if (token !== appState.routeToken) return;
          if (result.data && result.data.sesion) session = result.data.sesion;
          if (evalStatusEl) evalStatusEl.textContent = "Autoevaluación guardada en el servidor.";
          saveExamProgress(session, selfEval);
        } catch (error) {
          if (token !== appState.routeToken) return;
          if (evalStatusEl) evalStatusEl.textContent = "No se pudo guardar la autoevaluación; inténtalo de nuevo.";
        }
      }, 350);
    }

    main.querySelectorAll(".exam-eval-card").forEach(function (card) {
      const inputs = Array.from(card.querySelectorAll("input[data-rubric-idx]"));
      if (!inputs.length) return;
      const supId = card.getAttribute("data-exam-rubric") || "";
      const source = card.getAttribute("data-rubric-source") || "";
      const totalEl = card.querySelector("[data-rubric-total]");
      const statusBadge = card.querySelector("[data-rubric-status]");
      inputs.forEach(function (input) {
        input.addEventListener("change", function () {
          if (token !== appState.routeToken) return;
          const checked = inputs.map(function (inp) {
            return Boolean(inp.checked);
          });
          let total = 0;
          inputs.forEach(function (inp) {
            if (inp.checked) total += Number(inp.getAttribute("data-rubric-puntos")) || 0;
          });
          total = Math.round(total * 100) / 100;
          if (totalEl) totalEl.textContent = formatPuntos(total);
          if (statusBadge) {
            const passed = total >= 5;
            statusBadge.className = `badge ${passed ? "ok" : "bad"}`;
            statusBadge.textContent = passed ? "Supera el mínimo de 5" : "No alcanza el mínimo de 5";
          }
          if (supId) {
            selfEval[supId] = {
              total: total,
              checked: checked,
              source: source,
              updated_at: new Date().toISOString(),
            };
            scheduleEvalSave();
          }
        });
      });
    });
  }

  function renderExamActive(token, initialSession, supuestos) {
    let session = initialSession;
    let answers = Object.assign(
      {},
      session.data && session.data.answers && typeof session.data.answers === "object" ? session.data.answers : {},
    );
    let currentSupIdx = 0;
    let finished = false;
    let finishing = false;
    let saving = false;
    let pendingSave = false;
    let dirty = false;
    let saveTimer = null;
    let tickCount = 0;
    const shownWarnings = {};
    let lastWarningKey = "";

    function questionsHtmlFor(sup) {
      const preguntas = Array.isArray(sup.preguntas) ? sup.preguntas : [];
      if (!preguntas.length) return '<p class="muted">Este supuesto no tiene preguntas definidas.</p>';
      return preguntas
        .map(function (q, idx) {
          const qid = String(q.id || `q${idx + 1}`);
          const puntos = Number(q.puntos) || 0;
          const value = answers[qid] != null ? String(answers[qid]) : "";
          return `<article class="practico-question">
            <div class="practico-question-head"><span class="badge">Pregunta ${idx + 1} · ${esc(puntos)} ${puntos === 1 ? "punto" : "puntos"}</span></div>
            <div class="markdown-body question-text">${markdown(q.enunciado || "")}</div>
            <label class="practico-answer-label">Tu respuesta
              <textarea class="practico-textarea exam-answer" rows="8" data-exam-qid="${esc(qid)}" placeholder="Escribe aquí tu respuesta…">${esc(value)}</textarea>
            </label>
          </article>`;
        })
        .join("");
    }

    const panelsHtml = supuestos
      .map(function (sup, idx) {
        const supId = String(sup.id);
        return `<section class="card practico-questions-card exam-sup-panel exam-active-panel${idx === 0 ? "" : " hidden"}" data-exam-sup="${esc(supId)}" id="exam-sup-${idx}">
          <div class="practico-supuesto-head">
            <div>
              <span class="badge">Supuesto ${idx + 1} · ${esc(supId)}</span>
              <h2>${esc(sup.titulo || supId)}</h2>
              ${temasChipsHtml(sup.temas)}
            </div>
            <div class="practico-meta-badges">
              <span class="badge ${dificultadBadgeClass(sup.dificultad)}">${esc(dificultadLabel(sup.dificultad))}</span>
              <span class="badge">${esc(Number(sup.puntos_total) || 0)} puntos</span>
            </div>
          </div>
          <h3>Contexto</h3>
          <div class="markdown-body contexto-box">${markdown(sup.contexto || "")}</div>
          <h3>Preguntas</h3>
          ${questionsHtmlFor(sup)}
        </section>`;
      })
      .join("");

    setMain(`
      <div class="exam-active">
        <div class="page-head practico-head">
          <div>
            <a class="muted-link small" href="#/practicos">Volver a Prácticos</a>
            <p class="eyebrow">Modo Examen Práctico · Sesión #${esc(session.id)}</p>
            <h1>Examen práctico (150 minutos)</h1>
            <p class="muted">Sin pausa · Hora límite del servidor: ${esc(fmtDateTime(session.deadline_at))}</p>
          </div>
          <div class="practico-meta-badges">
            <span class="badge">${supuestos.length} ${supuestos.length === 1 ? "supuesto" : "supuestos"}</span>
            <button type="button" class="btn secondary small" id="btn-exam-print">Imprimir hoja de respuestas</button>
          </div>
        </div>
        <section class="simulacro-bar exam-bar" id="exam-bar">
          <div class="simulacro-timer-wrap">
            <span class="timer" id="exam-timer">${formatClock(examRemainingSeconds(session.deadline_at))}</span>
            <span class="small muted" id="exam-status">Examen en curso. El tiempo restante se calcula desde la hora límite del servidor.</span>
            <span class="small muted" id="exam-save-status" aria-live="polite">Respuestas guardadas</span>
          </div>
          <div class="inline-actions">
            <button type="button" class="btn primary" id="btn-exam-finish">Finalizar examen</button>
          </div>
        </section>
        <div class="warning-box" id="exam-warning" hidden role="status" aria-live="polite">
          <strong id="exam-warning-title"></strong>
          <p id="exam-warning-text"></p>
        </div>
        <nav class="simulacro-nav" aria-label="Navegación entre supuestos del examen">
          <div class="simulacro-nav-controls">
            <button type="button" class="btn secondary small" id="btn-exam-prev" disabled>Anterior</button>
            <span class="small muted" id="exam-nav-pos">Supuesto 1 de ${supuestos.length}</span>
            <button type="button" class="btn secondary small" id="btn-exam-next" ${supuestos.length <= 1 ? "disabled" : ""}>Siguiente</button>
          </div>
          <div class="simulacro-nav-tabs">
            ${supuestos
              .map(function (sup, idx) {
                return `<button type="button" class="chip${idx === 0 ? " active" : ""}" data-exam-goto="${idx}" aria-current="${idx === 0 ? "true" : "false"}">${idx + 1}. ${esc(sup.titulo || sup.id)}</button>`;
              })
              .join("")}
          </div>
        </nav>
        ${panelsHtml}
      </div>
    `);

    const timerEl = document.getElementById("exam-timer");
    const statusEl = document.getElementById("exam-status");
    const saveStatusEl = document.getElementById("exam-save-status");
    const warningEl = document.getElementById("exam-warning");
    const warningTitleEl = document.getElementById("exam-warning-title");
    const warningTextEl = document.getElementById("exam-warning-text");
    const finishBtn = document.getElementById("btn-exam-finish");
    const printBtn = document.getElementById("btn-exam-print");
    const prevBtn = document.getElementById("btn-exam-prev");
    const nextBtn = document.getElementById("btn-exam-next");
    const navPosEl = document.getElementById("exam-nav-pos");
    const navTabs = Array.from(main.querySelectorAll("[data-exam-goto]"));
    const panels = Array.from(main.querySelectorAll(".exam-sup-panel"));
    const textareas = Array.from(main.querySelectorAll("textarea[data-exam-qid]"));

    function updateNav() {
      if (navPosEl) navPosEl.textContent = `Supuesto ${currentSupIdx + 1} de ${panels.length}`;
      if (prevBtn) prevBtn.disabled = currentSupIdx <= 0;
      if (nextBtn) nextBtn.disabled = currentSupIdx >= panels.length - 1;
      navTabs.forEach(function (button) {
        const idx = Number(button.getAttribute("data-exam-goto"));
        const active = idx === currentSupIdx;
        button.classList.toggle("active", active);
        button.setAttribute("aria-current", active ? "true" : "false");
      });
    }

    function showWarning(title, text) {
      if (!warningEl) return;
      warningEl.hidden = false;
      if (warningTitleEl) warningTitleEl.textContent = title;
      if (warningTextEl) warningTextEl.textContent = text;
    }

    function checkWarnings(remaining) {
      if (finished) return;
      let matched = null;
      EXAM_WARNINGS.forEach(function (warning) {
        if (remaining <= warning.sec) {
          shownWarnings[warning.key] = true;
          matched = warning;
        }
      });
      if (matched && matched.key !== lastWarningKey) {
        lastWarningKey = matched.key;
        showWarning(matched.title, matched.text);
      }
    }

    function initWarnings(remaining) {
      EXAM_WARNINGS.forEach(function (warning) {
        if (remaining < warning.sec) shownWarnings[warning.key] = true;
      });
    }

    function closeExam(sesion, reason) {
      if (finished) return;
      finished = true;
      clearQuizTimer();
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (sesion) session = sesion;
      saveExamProgress(session, session.data && session.data.self_eval);
      renderExamFinished(token, session, supuestos, reason);
    }

    let saveChain = Promise.resolve(true);
    let answersRevision = 0;

    function flushAnswers() {
      if (finished) return Promise.resolve(true);
      if (token !== appState.routeToken) return Promise.resolve(false);
      saveChain = saveChain.then(async function () {
        if (finished) return true;
        if (token !== appState.routeToken) return false;
        if (saveStatusEl) saveStatusEl.textContent = "Guardando…";
        const snapshot = Object.assign({}, answers);
        const snapshotRevision = answersRevision;
        try {
          const result = await fetchExamJson(`/api/practicos/examen/${session.id}/respuestas`, {
            method: "POST",
            body: { answers: snapshot },
          });
          if (token !== appState.routeToken) return false;
          appState.examServerDelta = Number(result.serverDelta) || appState.examServerDelta;
          if (result.data && result.data.sesion) {
            session = result.data.sesion;
          }
          if (snapshotRevision === answersRevision) dirty = false;
          if (saveStatusEl) {
            const now = new Date();
            saveStatusEl.textContent = `Respuestas guardadas (${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")})`;
          }
          return true;
        } catch (error) {
          if (token !== appState.routeToken) return false;
          if (error.status === 409) {
            const closedSession = error.data && error.data.sesion ? error.data.sesion : session;
            closeExam(closedSession, "timeup");
            return false;
          }
          if (error.status === 404) {
            finished = true;
            clearQuizTimer();
            setMain(
              emptyState(
                "Sesión no encontrada",
                "La sesión de examen ya no existe en el servidor. Vuelve a Prácticos para iniciar una nueva.",
                '<a class="btn secondary" href="#/practicos">Volver a Prácticos</a>',
              ),
            );
            return false;
          }
          dirty = true;
          if (saveStatusEl) saveStatusEl.textContent = "No se pudo guardar; se reintentará automáticamente";
          return false;
        }
      });
      return saveChain;
    }

    async function handleTimeUp() {
      if (finished) return;
      clearQuizTimer();
      if (timerEl) {
        timerEl.textContent = formatClock(0);
        timerEl.classList.add("timer-expired");
      }
      showWarning("Tiempo agotado", "Se ha agotado el tiempo del examen. La sesión se cierra y pasas a la autoevaluación.");
      if (statusEl) statusEl.textContent = "Tiempo agotado. Cerrando la sesión…";
      try {
        const result = await fetchExamJson(`/api/practicos/examen/${session.id}/finalizar`, {
          method: "POST",
          body: {},
        });
        if (token !== appState.routeToken) return;
        const sesion = result.data && result.data.sesion ? result.data.sesion : session;
        closeExam(sesion, "timeup");
      } catch (_error) {
        if (token !== appState.routeToken) return;
        const closedSession = Object.assign({}, session, {
          finished_at: session.finished_at || session.deadline_at,
        });
        closeExam(closedSession, "timeup");
      }
    }

    function tickExam() {
      if (finished) return;
      const remaining = examRemainingSeconds(session.deadline_at);
      if (timerEl) timerEl.textContent = formatClock(remaining);
      if (remaining <= 0) {
        handleTimeUp();
        return;
      }
      checkWarnings(remaining);
      tickCount++;
      if (dirty && tickCount % 5 === 0 && !saving) flushAnswers();
    }

    function goToSup(idx) {
      if (!panels.length) return;
      const next = Math.max(0, Math.min(panels.length - 1, idx));
      if (next === currentSupIdx) return;
      if (dirty) flushAnswers();
      currentSupIdx = next;
      panels.forEach(function (panel, i) {
        panel.classList.toggle("hidden", i !== currentSupIdx);
      });
      updateNav();
      panels[currentSupIdx].scrollIntoView({ behavior: "smooth", block: "start" });
    }

    navTabs.forEach(function (button) {
      button.addEventListener("click", function () {
        goToSup(Number(button.getAttribute("data-exam-goto")));
      });
    });
    if (prevBtn) {
      prevBtn.addEventListener("click", function () {
        goToSup(currentSupIdx - 1);
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener("click", function () {
        goToSup(currentSupIdx + 1);
      });
    }
    updateNav();

    textareas.forEach(function (textarea) {
      textarea.addEventListener("input", function () {
        if (finished) return;
        const qid = textarea.getAttribute("data-exam-qid");
        answers[qid] = textarea.value;
        answersRevision++;
        dirty = true;
        if (saveStatusEl) saveStatusEl.textContent = "Cambios sin guardar…";
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(function () {
          if (token !== appState.routeToken) return;
          flushAnswers();
        }, 800);
      });
    });

    if (printBtn) {
      printBtn.addEventListener("click", function () {
        window.print();
      });
    }

    if (finishBtn) {
      finishBtn.addEventListener("click", async function () {
        if (finished || finishing) return;
        if (!window.confirm("¿Finalizar el examen? Se cerrará la sesión y pasarás a la autoevaluación.")) return;
        finishing = true;
        finishBtn.disabled = true;
        if (statusEl) statusEl.textContent = "Guardando respuestas y finalizando…";
        if (dirty) {
          const saved = await flushAnswers();
          if (finished) return;
          if (!saved) {
            finishing = false;
            finishBtn.disabled = false;
            if (statusEl) statusEl.textContent = "No se pudieron guardar las respuestas. Comprueba la conexión e inténtalo de nuevo.";
            return;
          }
        }
        try {
          const result = await fetchExamJson(`/api/practicos/examen/${session.id}/finalizar`, {
            method: "POST",
            body: {},
          });
          if (token !== appState.routeToken) return;
          const sesion = result.data && result.data.sesion ? result.data.sesion : session;
          closeExam(sesion, "finished");
        } catch (error) {
          if (token !== appState.routeToken) return;
          if (error.status === 404) {
            finished = true;
            clearQuizTimer();
            setMain(
              emptyState(
                "Sesión no encontrada",
                "La sesión de examen ya no existe en el servidor. Vuelve a Prácticos para iniciar una nueva.",
                '<a class="btn secondary" href="#/practicos">Volver a Prácticos</a>',
              ),
            );
            return;
          }
          finishing = false;
          finishBtn.disabled = false;
          if (statusEl) {
            statusEl.textContent = "No se pudo finalizar en el servidor: " + (error.message || "error desconocido") + ". Inténtalo de nuevo.";
          }
        }
      });
    }

    const initialRemaining = examRemainingSeconds(session.deadline_at);
    if (timerEl) timerEl.textContent = formatClock(initialRemaining);
    if (initialRemaining <= 0) {
      handleTimeUp();
    } else {
      initWarnings(initialRemaining);
      checkWarnings(initialRemaining);
      clearQuizTimer();
      appState.quizTimer = setInterval(function () {
        if (token !== appState.routeToken) {
          clearQuizTimer();
          return;
        }
        tickExam();
      }, 1000);
    }
  }

  async function viewExamenPractico(token) {
    clearQuizTimer();
    setMain('<div class="loading">Cargando Modo Examen Práctico…</div>');
    let stateRes;
    try {
      stateRes = await fetchExamJson("/api/practicos/examen");
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudo cargar el Modo Examen Práctico",
          error.message || "Ha ocurrido un error al consultar la sesión de examen.",
          '<a class="btn secondary" href="#/practicos">Volver a Prácticos</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;
    appState.examServerDelta = Number(stateRes.serverDelta) || 0;
    const state = stateRes.data || {};
    const activo = state.activo && !state.activo.finished_at ? state.activo : null;
    const ultimo = state.ultimo && typeof state.ultimo === "object" ? state.ultimo : null;
    if (!activo && !ultimo) {
      renderExamStart(token);
      return;
    }
    let session = activo || ultimo;
    const supIds = Array.isArray(session.supuestos) ? session.supuestos : [];
    let detalles = [];
    if (supIds.length) {
      detalles = await Promise.all(
        supIds.map(function (sid) {
          return api(`/api/practicos/${encodeURIComponent(sid)}`).catch(function () {
            return null;
          });
        }),
      );
    }
    if (token !== appState.routeToken) return;
    const supuestos = detalles.filter(function (s) {
      return s && typeof s === "object";
    });
    if (!supuestos.length) {
      setMain(
        emptyState(
          "Sin supuestos disponibles",
          "No se han podido cargar los supuestos de esta sesión de examen. Comprueba que el contenido de prácticos está cargado.",
          '<a class="btn secondary" href="#/practicos">Volver a Prácticos</a>',
        ),
      );
      return;
    }
    const remaining = examRemainingSeconds(session.deadline_at);
    const expired = !activo || Boolean(session.finished_at) || remaining <= 0;
    if (expired && activo && !session.finished_at) {
      try {
        const result = await fetchExamJson(`/api/practicos/examen/${session.id}/finalizar`, {
          method: "POST",
          body: {},
        });
        if (result.data && result.data.sesion) session = result.data.sesion;
      } catch (_error) {
        // se muestra como finalizada igualmente
      }
      if (token !== appState.routeToken) return;
      renderExamFinished(token, session, supuestos, "timeup");
      return;
    }
    if (expired || session.finished_at) {
      renderExamFinished(token, session, supuestos, "finished");
      return;
    }
    renderExamActive(token, session, supuestos);
  }

  // ---------- Modelos de documentos administrativos ----------
  function tipoModeloLabel(tipo) {
    const labels = {
      instancia: "Instancia o solicitud",
      recurso_alzada: "Recurso de alzada",
      recurso_reposicion: "Recurso de reposición",
      alegaciones: "Alegaciones",
      certificado: "Certificado",
      oficio: "Oficio",
      providencia: "Providencia",
      comunicacion_interior: "Comunicación interior",
      requerimiento_subsanacion: "Requerimiento de subsanación",
      acta: "Acta",
    };
    const key = String(tipo || "").trim();
    if (labels[key]) return labels[key];
    if (!key) return "Documento administrativo";
    return key.replace(/_/g, " ").replace(/^\w/, function (ch) {
      return ch.toUpperCase();
    });
  }

  function renderEstructuraHtml(estructura) {
    const items = Array.isArray(estructura) ? estructura.filter(Boolean) : [];
    if (!items.length) return '<p class="muted small">Sin estructura detallada.</p>';
    return `<div class="table-wrap">
      <table class="criterios-table">
        <thead><tr><th>Apartado</th><th>Contenido</th></tr></thead>
        <tbody>${items
          .map(function (item) {
            return `<tr><td><strong>${esc(item.apartado || "")}</strong></td><td>${esc(item.contenido || "")}</td></tr>`;
          })
          .join("")}</tbody>
      </table>
    </div>`;
  }

  async function viewModelos(token) {
    setMain('<div class="loading">Cargando modelos de documentos…</div>');
    let data;
    let progressItems = [];
    try {
      const results = await Promise.all([api("/api/practicos/modelos"), getProgresoItems()]);
      data = results[0];
      progressItems = results[1];
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudieron cargar los modelos",
          error.message || "Ha ocurrido un error al cargar los modelos de documentos administrativos.",
          '<a class="btn secondary" href="#/practicos">Volver a Prácticos</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;
    const modelos = Array.isArray(data && data.modelos) ? data.modelos : [];
    const progressMap = buildProgressMap(progressItems);
    const cardsHtml = modelos.length
      ? `<div class="practico-grid">${modelos
          .map(function (modelo, idx) {
            const id = String(modelo.id || `mod-${idx + 1}`);
            const prog = progressMap.get(`modelo:${id}`);
            const practiced = Boolean(prog && (prog.practiced || prog.practicado));
            return `<article class="practico-card modelo-card">
              <div class="practico-card-head">
                <span class="badge">${esc(id)}</span>
                <span class="practico-card-badges">
                  ${practiced ? '<span class="badge ok">Practicada</span>' : ""}
                  <span class="badge neutral">${esc(tipoModeloLabel(modelo.tipo))}</span>
                </span>
              </div>
              <h3>${esc(modelo.nombre || id)}</h3>
              <span class="badge origen-ia">Material de práctica (IA)</span>
              ${modelo.cuando_usar ? `<p class="muted small">${esc(modelo.cuando_usar)}</p>` : ""}
              <a class="btn primary" href="#/practicos/modelos/${encodeURIComponent(id)}">Ver plantilla</a>
            </article>`;
          })
          .join("")}</div>`
      : '<div class="notice">Todavía no hay modelos de documentos administrativos cargados. Cuando estén disponibles aparecerán aquí automáticamente.</div>';
    setMain(`
      <div class="page-head practico-head">
        <div>
          <a class="muted-link small" href="#/practicos">Volver a Prácticos</a>
          <p class="eyebrow">Prácticos</p>
          <h1>Modelos de documentos administrativos</h1>
          <p class="muted">Plantillas con estructura, base legal, consejos y errores frecuentes para preparar la prueba teórico-práctica.</p>
        </div>
      </div>
      <section class="practico-section">
        <div class="block-heading">
          <h2>Banco de modelos</h2>
          <span class="muted">${modelos.length} ${modelos.length === 1 ? "modelo disponible" : "modelos disponibles"}</span>
        </div>
        ${cardsHtml}
      </section>
    `);
  }

  async function viewModelo(token, id) {
    setMain('<div class="loading">Cargando modelo de documento…</div>');
    let data;
    let progressItems = [];
    try {
      const results = await Promise.all([api("/api/practicos/modelos"), getProgresoItems()]);
      data = results[0];
      progressItems = results[1];
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudo cargar el modelo",
          error.message || "Ha ocurrido un error al cargar el modelo de documento.",
          '<a class="btn secondary" href="#/practicos/modelos">Volver a los modelos</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;
    const modelos = Array.isArray(data && data.modelos) ? data.modelos : [];
    const modelo = modelos.find(function (m) {
      return String(m.id) === String(id);
    });
    if (!modelo) {
      setMain(
        emptyState(
          "Modelo no disponible",
          "No se ha encontrado este modelo de documento administrativo en el contenido cargado.",
          '<a class="btn secondary" href="#/practicos/modelos">Volver a los modelos</a>',
        ),
      );
      return;
    }
    const modelId = String(modelo.id || id);
    const progressMap = buildProgressMap(progressItems);
    const prog = progressMap.get(`modelo:${modelId}`);
    let practiced = Boolean(prog && (prog.practicado === true || prog.practiced === true));

    setMain(`
      ${renderPrintHeaderHtml(
        `Modelo · ${modelId}`,
        modelo.nombre || modelId,
        `Tipo: ${tipoModeloLabel(modelo.tipo)} · Material de práctica (IA)`,
      )}
      <div class="page-head practico-head">
        <div>
          <a class="muted-link small" href="#/practicos/modelos">Volver a los modelos</a>
          <p class="eyebrow">Modelo · ${esc(modelId)}</p>
          <h1>${esc(modelo.nombre || modelId)}</h1>
          <div class="practico-meta-badges">
            <span class="badge neutral">${esc(tipoModeloLabel(modelo.tipo))}</span>
            <span class="badge origen-ia">Material de práctica (IA)</span>
            <span class="badge ok" id="modelo-practiced-badge" ${practiced ? "" : "hidden"}>Practicada</span>
          </div>
        </div>
        <div class="inline-actions no-print">
          <label class="checkbox-row modelo-practiced-toggle">
            <input type="checkbox" id="modelo-practiced-checkbox" ${practiced ? "checked" : ""}>
            <span>Marcar como practicada</span>
          </label>
          <button type="button" class="btn primary" id="btn-modelo-copy">Copiar plantilla</button>
          <button type="button" class="btn secondary" id="btn-modelo-print">Imprimir / Guardar PDF</button>
          ${reportButtonHtml("otro", modelId, modelo.nombre || modelId)}
        </div>
      </div>
      <p class="small muted" id="modelo-status" aria-live="polite"></p>

      <section class="card">
        <h2>¿Cuándo usarlo?</h2>
        <p>${esc(modelo.cuando_usar || "Sin descripción de uso.")}</p>
        <h2>Base legal</h2>
        ${renderListaHtml(modelo.base_legal, "Sin base legal indicada.")}
      </section>

      <section class="card modelo-sheet">
        <div class="card-header">
          <h2>Plantilla</h2>
          <span class="small muted" id="modelo-copy-status" aria-live="polite"></span>
        </div>
        <div class="markdown-body" id="modelo-md">${markdown(modelo.modelo_md || "")}</div>
      </section>

      <section class="card">
        <h2>Estructura</h2>
        ${renderEstructuraHtml(modelo.estructura)}
      </section>

      <div class="two-columns">
        <section class="card">
          <h2>Consejos</h2>
          ${renderListaHtml(modelo.consejos, "Sin consejos indicados.")}
        </section>
        <section class="card">
          <h2>Errores frecuentes</h2>
          ${renderListaHtml(modelo.errores_frecuentes, "Sin errores frecuentes indicados.")}
        </section>
      </div>
    `);

    const statusEl = document.getElementById("modelo-status");
    const copyStatusEl = document.getElementById("modelo-copy-status");
    const copyBtn = document.getElementById("btn-modelo-copy");
    const printBtn = document.getElementById("btn-modelo-print");
    const markedCheckbox = document.getElementById("modelo-practiced-checkbox");
    const badgeEl = document.getElementById("modelo-practiced-badge");

    function updateMarkedUi() {
      if (markedCheckbox) {
        markedCheckbox.checked = practiced;
      }
      if (badgeEl) badgeEl.hidden = !practiced;
    }

    if (copyBtn) {
      copyBtn.addEventListener("click", async function () {
        const ok = await copyToClipboard(modelo.modelo_md || "");
        if (token !== appState.routeToken) return;
        if (copyStatusEl) copyStatusEl.textContent = ok ? "Plantilla copiada al portapapeles." : "No se pudo copiar; selecciona el texto manualmente.";
        if (statusEl) statusEl.textContent = ok ? "Plantilla copiada." : "";
      });
    }
    if (printBtn) {
      printBtn.addEventListener("click", function () {
        window.print();
      });
    }
    if (markedCheckbox) {
      markedCheckbox.addEventListener("change", async function () {
        const next = markedCheckbox.checked;
        markedCheckbox.disabled = true;
        if (statusEl) {
          statusEl.className = "small save-status saving";
          statusEl.textContent = "Guardando…";
        }
        try {
          await requestProgreso("modelo", modelId, { practicado: next });
          if (token !== appState.routeToken) return;
          practiced = next;
          updateMarkedUi();
          if (statusEl) {
            statusEl.className = "small save-status ok";
            statusEl.textContent = next ? "Modelo marcado como practicada. Guardado." : "Marca de practicada eliminada. Guardado.";
          }
        } catch (error) {
          if (token !== appState.routeToken) return;
          markedCheckbox.checked = practiced;
          if (statusEl) {
            statusEl.className = "small save-status bad";
            statusEl.textContent = "No se pudo guardar el progreso: " + (error.message || "error desconocido");
          }
        } finally {
          markedCheckbox.disabled = false;
        }
      });
    }
  }

  // ---------- Preguntas cortas ----------
  function renderCortaCardHtml(pregunta, state, opts) {
    const options = opts || {};
    const id = String(pregunta.id || options.fallbackId || "");
    const answer = state && typeof state.answer === "string" ? state.answer : "";
    const ok = Boolean(state && state.self_eval && state.self_eval.ok);
    const tiempo = Number(pregunta.tiempo_recomendado_min) || 0;
    const esquema = Array.isArray(pregunta.esquema_respuesta) ? pregunta.esquema_respuesta : [];
    const normas = Array.isArray(pregunta.normas) ? pregunta.normas : [];
    const esquemaHtml = esquema.length
      ? `<ol class="corta-esquema">${esquema
          .map(function (item) {
            return `<li>${esc(item)}</li>`;
          })
          .join("")}</ol>`
      : '<p class="muted small">Sin esquema de respuesta indicado.</p>';
    return `<article class="card corta-card" data-corta-id="${esc(id)}">
      <div class="corta-card-head">
        <div class="practico-meta-badges">
          <span class="badge">${esc(id)}</span>
          <span class="badge neutral">Tema ${esc(pregunta.tema != null ? pregunta.tema : "")}</span>
          <span class="badge">Tiempo orientativo: ${esc(tiempo)} min</span>
        </div>
        ${reportButtonHtml("pregunta", id, pregunta.enunciado || "")}
      </div>
      <div class="markdown-body question-text">${markdown(pregunta.enunciado || "")}</div>
      <label class="practico-answer-label">Tu respuesta
        <textarea class="practico-textarea" rows="7" data-corta-answer="${esc(id)}" placeholder="Escribe aquí tu respuesta…">${esc(answer)}</textarea>
      </label>
      <div class="practico-actions corta-actions">
        <span class="save-status small" data-corta-status aria-live="polite">${answer ? "Guardado" : ""}</span>
        <label class="checkbox-row corta-ok">
          <input type="checkbox" data-corta-ok ${ok ? "checked" : ""}>
          <span>¿La he respondido bien?</span>
        </label>
        <button type="button" class="btn secondary small" data-corta-toggle aria-expanded="false">Ver esquema de respuesta y respuesta modelo</button>
        <button type="button" class="btn ghost small" data-corta-clear>Borrar mis respuestas</button>
      </div>
      <div class="practico-panel corta-panel" data-corta-panel hidden>
        <h3>Esquema de respuesta</h3>
        ${esquemaHtml}
        <h3>Respuesta modelo</h3>
        <p class="solucion-disclaimer small">Respuesta orientativa de estudio elaborada con IA: <strong>no es la respuesta oficial</strong> del tribunal. Contrasta siempre con la normativa vigente y las bases.</p>
        <div class="markdown-body">${markdown(pregunta.respuesta_modelo_md || "")}</div>
        <h3>Normas</h3>
        ${renderListaHtml(normas, "No hay normas indicadas para esta pregunta.")}
      </div>
    </article>`;
  }

  function bindCortaCard(card, pregunta, state, token) {
    const id = String(pregunta.id || card.getAttribute("data-corta-id") || "");
    const statusEl = card.querySelector("[data-corta-status]");
    const textarea = card.querySelector("[data-corta-answer]");
    const okCheckbox = card.querySelector("[data-corta-ok]");
    const toggleBtn = card.querySelector("[data-corta-toggle]");
    const panel = card.querySelector("[data-corta-panel]");
    const clearBtn = card.querySelector("[data-corta-clear]");
    const legacyKey = `opo.corta.${id}`;
    const legacyKeys = [];
    if (!state.answer) {
      const legacy = storageGet(legacyKey);
      if (legacy) {
        state.answer = legacy;
        legacyKeys.push(legacyKey);
        if (textarea) textarea.value = legacy;
        if (statusEl) statusEl.textContent = "Guardado";
      }
    }
    const saver = makeProgressSaver(
      "corta",
      id,
      function () {
        return {
          answer: state.answer,
          self_eval: { ok: Boolean(state.self_eval && state.self_eval.ok) },
        };
      },
      function (status, error) {
        updateSaveStatus(statusEl, status, error);
        if (status === "saved") legacyKeys.splice(0).forEach(storageRemove);
      },
    );
    registerProgressFlush(function (options) {
      return saver.flush(options);
    });
    if (textarea) {
      textarea.addEventListener("input", function () {
        state.answer = textarea.value;
        saver.schedule();
      });
    }
    if (okCheckbox) {
      okCheckbox.addEventListener("change", function () {
        state.self_eval = { ok: Boolean(okCheckbox.checked) };
        saver.schedule();
      });
    }
    if (toggleBtn && panel) {
      toggleBtn.addEventListener("click", function () {
        const show = panel.hidden;
        panel.hidden = !show;
        toggleBtn.setAttribute("aria-expanded", show ? "true" : "false");
        toggleBtn.textContent = show ? "Ocultar esquema de respuesta y respuesta modelo" : "Ver esquema de respuesta y respuesta modelo";
      });
    }
    if (clearBtn) {
      clearBtn.addEventListener("click", async function () {
        if (!window.confirm("¿Borrar tu respuesta y la marca de esta pregunta corta?")) return;
        clearBtn.disabled = true;
        saver.cancel();
        await saver.flush();
        try {
          await requestDeleteProgreso("corta", id);
        } catch (error) {
          clearBtn.disabled = false;
          updateSaveStatus(
            statusEl,
            "error",
            new Error("No se pudieron borrar las respuestas: " + (error.message || "error desconocido")),
          );
          return;
        }
        if (token !== appState.routeToken) return;
        state.answer = "";
        state.self_eval = { ok: false };
        if (textarea) textarea.value = "";
        if (okCheckbox) okCheckbox.checked = false;
        storageRemove(legacyKey);
        legacyKeys.splice(0);
        updateSaveStatus(statusEl, "Respuestas borradas.");
        clearBtn.disabled = false;
      });
    }
    if (legacyKeys.length) saver.schedule();
    return saver;
  }

  async function viewCortas(token) {
    clearQuizTimer();
    setMain('<div class="loading">Cargando preguntas cortas…</div>');
    let data;
    let progressItems = [];
    try {
      const results = await Promise.all([api("/api/practicos/cortas"), getProgresoItems()]);
      data = results[0];
      progressItems = results[1];
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudieron cargar las preguntas cortas",
          error.message || "Ha ocurrido un error al cargar las preguntas cortas.",
          '<a class="btn secondary" href="#/practicos">Volver a Prácticos</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;
    const preguntas = Array.isArray(data && data.preguntas) ? data.preguntas : [];
    const progressMap = buildProgressMap(progressItems);
    const states = {};
    preguntas.forEach(function (pregunta, idx) {
      const id = String(pregunta.id || `corta-${idx + 1}`);
      const prog = progressMap.get(`corta:${id}`) || {};
      states[id] = {
        answer: typeof prog.answer === "string" ? prog.answer : "",
        self_eval: { ok: Boolean(prog.self_eval && typeof prog.self_eval === "object" && prog.self_eval.ok) },
      };
    });
    const cardsHtml = preguntas.length
      ? preguntas
          .map(function (pregunta, idx) {
            const id = String(pregunta.id || `corta-${idx + 1}`);
            return renderCortaCardHtml(pregunta, states[id], { fallbackId: `corta-${idx + 1}` });
          })
          .join("")
      : '<div class="notice">Todavía no hay preguntas cortas cargadas. Cuando estén disponibles aparecerán aquí automáticamente.</div>';
    setMain(`
      ${renderPrintHeaderHtml(
        "Prácticos · Preguntas cortas",
        "Preguntas cortas del segundo ejercicio",
        `Material de práctica (IA) — soluciones orientativas no oficiales · ${preguntas.length} preguntas · Temas 5–20`,
      )}
      <div class="page-head practico-head">
        <div>
          <a class="muted-link small" href="#/practicos">Volver a Prácticos</a>
          <p class="eyebrow">Prácticos</p>
          <h1>Preguntas cortas</h1>
          <p class="muted">Preguntas cortas del segundo ejercicio (temas 5–20) con tiempo orientativo, respuesta autoguardada en la base de datos local, esquema de respuesta, respuesta modelo y normas. <span class="badge origen-ia">Material de práctica (IA)</span></p>
        </div>
        <div class="inline-actions no-print">
          <button type="button" class="btn secondary" id="btn-cortas-print">Imprimir / Guardar PDF</button>
        </div>
      </div>
      <section class="practico-section">
        <div class="block-heading">
          <h2>Banco de preguntas cortas</h2>
          <span class="muted">${preguntas.length} ${preguntas.length === 1 ? "pregunta disponible" : "preguntas disponibles"}</span>
        </div>
        <div class="corta-list">${cardsHtml}</div>
      </section>
    `);

    const printBtn = document.getElementById("btn-cortas-print");
    if (printBtn) {
      printBtn.addEventListener("click", function () {
        main.querySelectorAll("[data-corta-panel]").forEach(function (panel) {
          panel.hidden = false;
        });
        main.querySelectorAll("[data-corta-toggle]").forEach(function (button) {
          button.setAttribute("aria-expanded", "true");
          button.textContent = "Ocultar esquema de respuesta y respuesta modelo";
        });
        window.print();
      });
    }
    const cardsById = new Map();
    main.querySelectorAll(".corta-card").forEach(function (card) {
      cardsById.set(card.getAttribute("data-corta-id"), card);
    });
    preguntas.forEach(function (pregunta, idx) {
      const id = String(pregunta.id || `corta-${idx + 1}`);
      const card = cardsById.get(id);
      if (card) bindCortaCard(card, pregunta, states[id], token);
    });
  }

  async function viewCorta(token, id) {
    clearQuizTimer();
    setMain('<div class="loading">Cargando pregunta corta…</div>');
    let data;
    let progressItems = [];
    try {
      const results = await Promise.all([api("/api/practicos/cortas"), getProgresoItems()]);
      data = results[0];
      progressItems = results[1];
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudo cargar la pregunta corta",
          error.message || "Ha ocurrido un error al cargar la pregunta corta.",
          '<a class="btn secondary" href="#/practicos/cortas">Volver a preguntas cortas</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;
    const preguntas = Array.isArray(data && data.preguntas) ? data.preguntas : [];
    const pregunta = preguntas.find(function (p) {
      return String(p.id) === String(id);
    });
    if (!pregunta) {
      setMain(
        emptyState(
          "Pregunta corta no disponible",
          "No se ha encontrado esta pregunta corta en el contenido cargado.",
          '<a class="btn secondary" href="#/practicos/cortas">Volver a preguntas cortas</a>',
        ),
      );
      return;
    }
    const preguntaId = String(pregunta.id || id);
    const progressMap = buildProgressMap(progressItems);
    const prog = progressMap.get(`corta:${preguntaId}`) || {};
    const state = {
      answer: typeof prog.answer === "string" ? prog.answer : "",
      self_eval: { ok: Boolean(prog.self_eval && typeof prog.self_eval === "object" && prog.self_eval.ok) },
    };
    setMain(`
      ${renderPrintHeaderHtml(
        `Pregunta corta · ${preguntaId}`,
        `Pregunta corta · Tema ${pregunta.tema != null ? pregunta.tema : ""}`,
        `Material de práctica (IA) — solución orientativa no oficial · Tiempo orientativo: ${Number(pregunta.tiempo_recomendado_min) || 0} min`,
      )}
      <div class="page-head practico-head">
        <div>
          <a class="muted-link small" href="#/practicos/cortas">Volver a preguntas cortas</a>
          <p class="eyebrow">Pregunta corta · ${esc(preguntaId)}</p>
          <h1>Pregunta corta · Tema ${esc(pregunta.tema != null ? pregunta.tema : "")}</h1>
          <div class="practico-meta-badges">
            <span class="badge origen-ia">Material de práctica (IA)</span>
          </div>
        </div>
        <div class="inline-actions no-print">
          <button type="button" class="btn secondary" id="btn-corta-print">Imprimir / Guardar PDF</button>
        </div>
      </div>
      ${renderCortaCardHtml(pregunta, state, { fallbackId: preguntaId })}
    `);

    const printBtn = document.getElementById("btn-corta-print");
    if (printBtn) {
      printBtn.addEventListener("click", function () {
        const panel = main.querySelector("[data-corta-panel]");
        if (panel) panel.hidden = false;
        const toggle = main.querySelector("[data-corta-toggle]");
        if (toggle) {
          toggle.setAttribute("aria-expanded", "true");
          toggle.textContent = "Ocultar esquema de respuesta y respuesta modelo";
        }
        window.print();
      });
    }
    const card = main.querySelector(".corta-card");
    if (card) bindCortaCard(card, pregunta, state, token);
  }

  // ---------- Profe IA: tutorial integrado ----------
  function buildProfeTutorialMarkdown() {
    return [
      "# Tutorial del Profe IA: cómo conseguir una clave gratuita de Google Gemini",
      "",
      "El Profe IA es opcional. El resto de la aplicación (temario, tests, simulacros, prácticos, flashcards y repasos) funciona sin clave y sin conexión.",
      "",
      "## Pasos para conseguir la clave",
      "1. Entra en https://aistudio.google.com/apikey desde tu navegador.",
      "2. Inicia sesión con tu cuenta de Google (si no tienes, crea una).",
      "3. Pulsa el botón para crear una clave de API («Create API key» o «Crear clave de API») y elige un proyecto.",
      "4. Copia la clave completa: es una cadena larga que empieza por «AIza…». No la compartas con nadie.",
      "5. En Opo Estudia entra en Ajustes → Profe IA.",
      "6. En «Proveedor» elige «Gemini (recomendado, clave gratuita)».",
      "7. Pega la clave en «Clave de API».",
      "8. Pulsa «Ver modelos» y elige el modelo recomendado «gemini-2.5-flash» o el que aparezca disponible.",
      "9. Pulsa «Guardar ajustes».",
      "10. Pulsa «Probar conexión» para comprobar que todo funciona y, si quieres, empieza a preguntar en Profe IA.",
      "",
      "## Avisos importantes",
      "- La capa gratuita de Gemini no requiere tarjeta de crédito dentro de sus límites gratuitos. Si superas los límites, Google puede pedirte esperar o activar un plan de pago.",
      "- Privacidad: la clave se guarda solo en la base de datos local de este ordenador (data/opo.db o la base del perfil correspondiente, por ejemplo data/estado/opo.db). No se envía a terceros; solo se envía a Google Gemini cuando usas el chat.",
      "- Si compartes la aplicación con otra persona: no compartas la carpeta data/ ni tu clave. Comparte una copia limpia sin la carpeta data/ (o borra antes tu base de datos y tus ajustes).",
      "- La clave es personal: si sospechas que se ha filtrado, bórrala en Google AI Studio y crea otra.",
      "",
      "## Problemas frecuentes y cómo resolverlos",
      "- Clave incompleta o con espacios: vuelve a copiarla completa desde Google AI Studio, sin espacios al principio ni al final, y pégala de nuevo en Ajustes → Profe IA. Debe empezar por AIza.",
      "- Error 403: la clave no tiene permiso para usar ese modelo o la API de IA. Comprueba que la clave es de Gemini (Generative Language API) y que el modelo está disponible en tu cuenta.",
      "- Error 404: no se encontró el modelo o la dirección del proveedor. Pulsa «Ver modelos» y elige uno de la lista; revisa la URL base si usas un proveedor OpenAI-compatible.",
      "- Error 429 (cuota): has superado el límite de peticiones o la cuota gratuita. Espera unos minutos o revisa los límites de tu plan.",
      "- Error 401: la clave no es válida o está mal copiada. Crea una nueva clave y vuelve a pegarla.",
      "- No aparecen modelos: comprueba que hay Internet, que elegiste Gemini y que la clave es correcta; pulsa «Ver modelos» de nuevo.",
      "- Olvidaste guardar: después de pegar la clave o elegir el modelo pulsa «Guardar ajustes». Si no, la app no la usará.",
      "- Proveedor incorrecto: en Ajustes → Profe IA debe estar seleccionado «Gemini». Si está en «Ninguna», el Profe IA estará desactivado.",
      "- Si el chat falla: copia el mensaje de error que aparece y revisa esta lista; también puedes probar «Probar conexión» en Ajustes.",
      "",
    ].join("\n");
  }

  async function viewTutorialProfe(token, query) {
    clearQuizTimer();
    setMain(`
      ${renderPrintHeaderHtml(
        "Tutorial del Profe IA",
        "Cómo conseguir una clave gratuita de Google Gemini",
        "Guía paso a paso para personas que no programan · Opo Estudia",
      )}
      <div class="page-head no-print">
        <div>
          <a class="muted-link small" href="#/profe">← Volver a Profe IA</a>
          <p class="eyebrow">Tutorial del Profe IA</p>
          <h1>Cómo conseguir tu clave gratuita de Gemini</h1>
          <p class="muted">Guía pensada para personas que no programan ni conocen términos técnicos.</p>
        </div>
        <div class="inline-actions">
          <button type="button" class="btn secondary" id="btn-tutorial-download">Descargar Markdown (.md)</button>
          <button type="button" class="btn primary" id="btn-tutorial-print">Imprimir / Guardar PDF</button>
        </div>
      </div>
      <section class="card tutorial-card">
        <div class="notice"><strong>El Profe IA es opcional.</strong> El resto de la aplicación (temario, tests, simulacros, prácticos, flashcards y repasos) funciona sin clave y sin conexión.</div>

        <h2>Pasos numerados</h2>
        <ol class="tutorial-steps">
          <li><strong>Entra en la web de claves de Gemini:</strong> ${extLink("https://aistudio.google.com/apikey", "https://aistudio.google.com/apikey")}.</li>
          <li><strong>Inicia sesión con tu cuenta de Google.</strong> Si no tienes una, puedes crear una gratis.</li>
          <li><strong>Crea una clave de API:</strong> pulsa “Create API key” o “Crear clave de API” y elige un proyecto.</li>
          <li><strong>Copia la clave completa.</strong> Es una cadena larga que empieza por <code>AIza…</code>. No la compartas con nadie.</li>
          <li><strong>Ve a Ajustes → Profe IA.</strong> <a href="#/ajustes">Abrir Ajustes</a>.</li>
          <li><strong>Elige el proveedor «Gemini»</strong> (recomendado, clave gratuita).</li>
          <li><strong>Pega la clave</strong> en el campo «Clave de API».</li>
          <li><strong>Pulsa «Ver modelos»</strong> y selecciona el modelo recomendado <code>gemini-2.5-flash</code> o el que aparezca disponible.</li>
          <li><strong>Pulsa «Guardar ajustes»</strong>.</li>
          <li><strong>Pulsa «Probar conexión»</strong> para comprobar que todo funciona. Si va bien, ya puedes preguntar en <a href="#/profe">Profe IA</a>.</li>
        </ol>

        <h2>Avisos importantes</h2>
        <div class="tutorial-warning"><strong>Gratis sin tarjeta:</strong> la capa gratuita de Gemini no requiere tarjeta de crédito dentro de sus límites gratuitos. Si superas los límites, Google puede pedirte esperar o activar un plan de pago.</div>
        <div class="tutorial-warning"><strong>Privacidad:</strong> la clave se guarda solo en la base de datos local de este ordenador (<code>data/opo.db</code> o la base del perfil correspondiente, por ejemplo <code>data/estado/opo.db</code>). No se envía a terceros: solo se envía a Google Gemini cuando usas el chat.</div>
        <div class="tutorial-warning"><strong>Si compartes la aplicación:</strong> no compartas la carpeta <code>data/</code> ni tu clave. Para compartirla, usa una copia limpia sin <code>data/</code> (o borra antes tu base de datos y tus ajustes).</div>
        <div class="tutorial-warning"><strong>Clave personal:</strong> si sospechas que se ha filtrado, bórrala en Google AI Studio y crea otra.</div>

        <h2 id="problemas">Problemas frecuentes y cómo resolverlos</h2>
        <dl class="faq-list">
          <dt>La clave está incompleta o tiene espacios</dt>
          <dd>Vuelve a copiarla completa desde Google AI Studio, sin espacios al principio ni al final, y pégala de nuevo en Ajustes → Profe IA. Debe empezar por <code>AIza</code>.</dd>
          <dt>Error 403</dt>
          <dd>La clave no tiene permiso para usar ese modelo o la API de IA. Comprueba que es una clave de Gemini (Generative Language API) y que el modelo está disponible en tu cuenta.</dd>
          <dt>Error 404</dt>
          <dd>No se encontró el modelo o la dirección del proveedor. Pulsa «Ver modelos» y elige uno de la lista; si usas un proveedor OpenAI-compatible, revisa también la URL base.</dd>
          <dt>Error 429: cuota superada</dt>
          <dd>Has superado el límite de peticiones o la cuota gratuita. Espera unos minutos y vuelve a intentarlo, o revisa los límites de tu plan.</dd>
          <dt>Error 401: clave no válida</dt>
          <dd>La clave está mal copiada o ya no es válida. Crea una nueva clave y pégala de nuevo.</dd>
          <dt>No aparecen modelos</dt>
          <dd>Comprueba que tienes conexión a Internet, que el proveedor es «Gemini» y que la clave es correcta. Después pulsa «Ver modelos» otra vez.</dd>
          <dt>Olvidé guardar</dt>
          <dd>Después de pegar la clave o elegir el modelo pulsa «Guardar ajustes». Si no, la aplicación no usará la clave nueva.</dd>
          <dt>Proveedor incorrecto</dt>
          <dd>En Ajustes → Profe IA debe estar seleccionado «Gemini». Si está en «Ninguna», el Profe IA estará desactivado.</dd>
        </dl>
        <div class="inline-actions no-print">
          <a class="btn primary" href="#/ajustes">Ir a Ajustes → Profe IA</a>
          <a class="btn secondary" href="#/profe">Volver a Profe IA</a>
        </div>
      </section>
    `);
    const printBtn = document.getElementById("btn-tutorial-print");
    if (printBtn) printBtn.addEventListener("click", function () { window.print(); });
    const dlBtn = document.getElementById("btn-tutorial-download");
    if (dlBtn) {
      dlBtn.addEventListener("click", function () {
        downloadBlob(
          new Blob([buildProfeTutorialMarkdown()], { type: "text/markdown;charset=utf-8" }),
          "tutorial-profe-ia.md",
        );
      });
    }
    if (query && query.seccion === "problemas") {
      const target = document.getElementById("problemas");
      if (target && typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start" });
    }
  }

  // ---------- Profe IA ----------
  async function viewProfe(token, query) {
    clearQuizTimer();
    setMain('<div class="loading">Cargando Profe IA…</div>');
    const results = await Promise.all([api("/api/ai/status"), api("/api/ai/history").catch(function () { return { messages: [] }; })]);
    if (token !== appState.routeToken) return;
    const status = results[0];
    const history = Array.isArray(results[1].messages) ? results[1].messages : [];

    if (status.disabled) {
      setMain(`
        <div class="page-head"><div><p class="eyebrow">Profe IA</p><h1>Profe IA desactivado en este modo</h1></div></div>
        <section class="card setup-card">
          <div class="notice" role="status"><strong>Profe IA desactivado:</strong> ${esc(status.reason || "El modo invitado o el acceso en red no permiten usar el Profe IA ni guardar claves de API.")}</div>
          <p>El resto de la aplicación (temario, tests, simulacros, prácticos, flashcards, audio-repaso y repasos) sigue funcionando con normalidad.</p>
          <div class="inline-actions">
            <a class="btn primary" href="#/inicio">Volver al inicio</a>
            <a class="btn secondary" href="#/temario">Ir al temario</a>
          </div>
        </section>
      `);
      return;
    }
    if (!status.configured) {
      setMain(`
        <div class="page-head"><div><p class="eyebrow">Profe IA</p><h1>Tu tutor personal de la oposición</h1></div></div>
        <section class="card setup-card">
          <h2>El Profe IA es opcional</h2>
          <p>El Profe IA te explica el temario y responde tus dudas usando tus apuntes y las leyes descargadas, pero necesita una <strong>clave gratuita de Google Gemini</strong> para funcionar.</p>
          <p><strong>El resto de la aplicación funciona sin clave y sin conexión:</strong> temario, tests, simulacros, prácticos, flashcards, audio-repaso y repasos.</p>
          <p>Si quieres activarlo, tienes un tutorial paso a paso pensado para personas que no programan: cómo conseguir la clave, dónde pegarla, cómo probar la conexión y qué hacer si algo falla.</p>
          <div class="inline-actions">
            <a class="btn primary" href="#/profe/tutorial">Cómo conseguir mi clave gratis</a>
            <a class="btn secondary" href="#/ajustes">Ya tengo clave, ir a Ajustes</a>
          </div>
          <p class="muted small">La clave es gratuita dentro de los límites de la capa gratuita de Gemini y se guarda solo en este ordenador.</p>
        </section>
        <section class="card">
          <h2>Ejemplos de preguntas que podrás hacer</h2>
          <div class="suggestions">
            <span class="chip">Explícame el artículo 14 de la Constitución</span>
            <span class="chip">Diferencia entre recurso de alzada y recurso potestativo de reposición</span>
            <span class="chip">Hazme un mini-test de 3 preguntas sobre el tema 1</span>
            <span class="chip">¿Cómo se calcula la nota de un test con penalización de 1/3?</span>
          </div>
        </section>
      `);
      return;
    }

    const prefilled = appState.pendingPrompt || query.q || "";
    appState.pendingPrompt = "";
    const messages = history.slice();
    const suggestions = [
      "Explícame el tema 1 de forma clara",
      "¿Cuál es la diferencia entre recurso de alzada y potestativo de reposición?",
      "Hazme un mini-test de 3 preguntas sobre el tema 2",
      "¿Cómo se calcula la nota de un test con penalización de 1/3?",
    ];

    setMain(`
      <div class="page-head">
        <div><p class="eyebrow">Profe IA</p><h1>Pregunta al Profe IA</h1><p class="muted">Proveedor: ${esc(status.provider)} · Modelo: ${esc(status.model)}</p></div>
        <div class="inline-actions">
          <a class="btn secondary small" href="#/profe/tutorial">Ayuda y solución de problemas</a>
          <button type="button" class="btn secondary small" id="btn-clear-chat">Borrar conversación</button>
        </div>
      </div>
      <section class="card profe-modes-card" aria-labelledby="profe-modes-title">
        <div class="card-header"><h2 id="profe-modes-title">Simulación de examen oral</h2><span class="badge neutral">Profe IA · Game Master</span></div>
        <p class="muted small">Dos modos usan solo el temario y las leyes indexadas; si un dato no consta, el Profe IA debe responder «no figura en el material».</p>
        <div class="card-grid pro-fe-modes">
          <article class="card arcade-card"><div class="inline-actions"><span class="badge">Cronómetro</span></div><h3>Modo oral</h3><p class="muted small">Preguntas encadenadas con cronómetro; el tutor repregunta por artículo y plazo.</p><a class="btn primary" href="#/profe/oral">Empezar modo oral</a></article>
          <article class="card arcade-card"><div class="inline-actions"><span class="badge">Exigente</span></div><h3>Tribunal hostil</h3><p class="muted small">La IA busca la trampa o el punto débil de tu respuesta y te obliga a precisar.</p><a class="btn secondary" href="#/profe/tribunal">Entrar al tribunal</a></article>
        </div>
      </section>

      <section class="chat-layout card">
        <div class="chat-messages" id="chat-messages"></div>
        <div class="suggestions" id="chat-suggestions">
          ${suggestions.map((s) => `<button type="button" class="chip" data-suggestion="${esc(s)}">${esc(s)}</button>`).join("")}
        </div>
        <form class="chat-form" id="chat-form">
          <textarea id="chat-input" rows="2" placeholder="Escribe tu duda sobre el temario o las leyes…" aria-label="Mensaje para el Profe IA">${esc(prefilled)}</textarea>
          <button type="submit" class="btn primary" id="chat-send">Enviar</button>
        </form>
        <p class="muted small">Las respuestas pueden contener errores: contrasta siempre con las bases oficiales y los textos legales de la Biblioteca.</p>
      </section>
    `);

    const messagesEl = document.getElementById("chat-messages");
    const inputEl = document.getElementById("chat-input");
    const formEl = document.getElementById("chat-form");
    const sendBtn = document.getElementById("chat-send");

    function bubbleHtml(message, sources) {
      const isUser = message.role === "user";
      const content = isUser ? `<p>${esc(message.content).replace(/\n/g, "<br>")}</p>` : `<div class="markdown-body">${markdown(message.content)}</div>`;
      let sourcesHtml = "";
      if (Array.isArray(sources) && sources.length > 0) {
        sourcesHtml = `<div class="sources"><span class="muted small">Fuentes:</span> ${sources
          .map(function (source) {
            const label = source.type === "law" ? `Ley: ${source.title}` : `Tema ${source.ref}: ${source.title}`;
            return `<span class="chip small">${esc(label)}</span>`;
          })
          .join(" ")}</div>`;
      }
      return `<div class="chat-bubble ${isUser ? "user" : "assistant"}">${content}${sourcesHtml}</div>`;
    }

    function renderMessages() {
      messagesEl.innerHTML = messages.length
        ? messages.map((m) => bubbleHtml(m, m.sources)).join("")
        : '<div class="empty-chat"><p class="muted">Todavía no hay mensajes. Escribe una duda o elige una sugerencia para empezar.</p></div>';
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    renderMessages();

    async function sendMessage(text) {
      const message = String(text || "").trim();
      if (!message || sendBtn.disabled) return;
      messages.push({ role: "user", content: message });
      renderMessages();
      inputEl.value = "";
      sendBtn.disabled = true;
      sendBtn.textContent = "Pensando…";
      const thinking = document.createElement("div");
      thinking.className = "chat-bubble assistant thinking";
      thinking.textContent = "El Profe IA está pensando…";
      messagesEl.appendChild(thinking);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      try {
        const response = await api("/api/ai/chat", { method: "POST", body: { message } });
        if (token !== appState.routeToken) return;
        messages.push({ role: "assistant", content: response.reply, sources: response.sources });
        thinking.remove();
        renderMessages();
      } catch (error) {
        thinking.remove();
        const data = error.data || {};
        let errorText;
        if (data.error === "no_key") {
          errorText = data.detail || "No hay ninguna clave de IA configurada. Configúrala en Ajustes → Profe IA o sigue el tutorial.";
        } else {
          errorText = "No se pudo obtener respuesta del Profe IA. " + (data.detail || data.raw_detail || error.message || "Error desconocido");
        }
        messages.push({
          role: "assistant",
          content: "**Aviso:** " + errorText + "\n\n[Ver solución de problemas del Profe IA](#/profe/tutorial?seccion=problemas)",
          isError: true,
        });
        renderMessages();
      } finally {
        sendBtn.disabled = false;
        sendBtn.textContent = "Enviar";
      }
    }

    formEl.addEventListener("submit", function (event) {
      event.preventDefault();
      sendMessage(inputEl.value);
    });
    inputEl.addEventListener("keydown", function (event) {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        sendMessage(inputEl.value);
      }
    });
    document.querySelectorAll("[data-suggestion]").forEach(function (button) {
      button.addEventListener("click", function () {
        const text = button.getAttribute("data-suggestion") || "";
        inputEl.value = text;
        inputEl.focus();
      });
    });
    const clearBtn = document.getElementById("btn-clear-chat");
    if (clearBtn) {
      clearBtn.addEventListener("click", async function () {
        if (!window.confirm("¿Quieres borrar todo el historial del Profe IA?")) return;
        try {
          await api("/api/ai/clear", { method: "POST", body: {} });
          await viewProfe(token, {});
        } catch (error) {
          window.alert("No se pudo borrar el historial: " + error.message);
        }
      });
    }
  }

  function clearProfeGameTimer() {
    if (appState.profeGameTimer) {
      clearInterval(appState.profeGameTimer);
      appState.profeGameTimer = null;
    }
  }

  async function viewProfeGame(token, mode) {
    clearProfeGameTimer();
    const isTribunal = mode === "tribunal";
    const modeTitle = isTribunal ? "Tribunal hostil" : "Modo oral con cronómetro";
    setMain('<div class="loading">Preparando simulación…</div>');
    const results = await Promise.all([
      api("/api/ai/status"),
      api("/api/topics").catch(function () { return []; }),
    ]);
    if (token !== appState.routeToken) return;
    const status = results[0] || {};
    const topics = Array.isArray(results[1]) ? results[1] : [];
    if (status.disabled || !status.configured) {
      setMain(`
        <div class="page-head"><div><p class="eyebrow">Profe IA</p><h1>${esc(modeTitle)}</h1></div></div>
        <section class="card setup-card">
          <div class="notice"><strong>Este modo necesita el Profe IA configurado.</strong> ${esc(status.disabled ? (status.reason || "El modo invitado o el acceso en red lo mantiene desactivado.") : "Configura una clave de API gratuita en Ajustes → Profe IA para practicar el oral o el tribunal hostil.")}</div>
          <p>El resto de la aplicación sigue funcionando sin clave y sin conexión.</p>
          <div class="inline-actions"><a class="btn primary" href="#/ajustes">Ir a Ajustes</a><a class="btn secondary" href="#/profe">Volver a Profe IA</a></div>
        </section>
      `);
      return;
    }
    const maxTopic = topics.reduce(function (max, t) { return Math.max(max, Number(t.id) || 0); }, 0) || 20;
    const topicOptions = [];
    for (let i = 1; i <= maxTopic; i++) {
      const t = topics.find(function (x) { return Number(x.id) === i; });
      topicOptions.push(`<option value="${i}">Tema ${i}${t && t.title ? ` — ${esc(t.title)}` : ""}</option>`);
    }
    setMain(`
      <div class="page-head">
        <div><p class="eyebrow">Profe IA · Game Master</p><h1>${esc(modeTitle)}</h1><p class="muted">${isTribunal ? "Responde con fundamento normativo; la IA buscará la trampa o el punto débil." : "Cadena de preguntas con cronómetro; tras responder te repreguntará por artículo y plazo."}</p></div>
        <div class="inline-actions"><a class="btn secondary small" href="#/profe">← Volver a Profe IA</a></div>
      </div>
      <section class="card profe-game-setup">
        <h2>Elige el tema de la sesión</h2>
        <div class="form-stack">
          <label>Tema <select id="profe-game-topic">${topicOptions.join("")}</select></label>
          <div class="inline-actions"><button type="button" class="btn primary" id="profe-game-start">Comenzar ${esc(modeTitle.toLowerCase())}</button><span class="muted small">Solo se usará el material del temario y las leyes indexadas.</span></div>
        </div>
      </section>
      <section class="card profe-game hidden" id="profe-game-panel">
        <div class="card-header"><h2 id="profe-game-heading">${esc(modeTitle)}</h2><div class="inline-actions"><span class="timer" id="profe-game-timer" aria-live="polite">01:30</span><button type="button" class="btn ghost small" id="profe-game-next">Siguiente pregunta</button></div></div>
        <div class="chat-messages" id="profe-game-messages"></div>
        <form class="chat-form" id="profe-game-form">
          <textarea id="profe-game-input" rows="3" placeholder="Escribe tu respuesta…" aria-label="Respuesta para el tribunal"></textarea>
          <button type="submit" class="btn primary" id="profe-game-send">Responder</button>
        </form>
        <p class="muted small">Material de práctica: contrasta siempre con las leyes y las bases oficiales.</p>
        <div id="profe-game-message" class="form-message" role="status" aria-hidden="true" hidden></div>
      </section>
    `);
    const startBtn = document.getElementById("profe-game-start");
    const topicSelect = document.getElementById("profe-game-topic");
    const panel = document.getElementById("profe-game-panel");
    const messagesEl = document.getElementById("profe-game-messages");
    const formEl = document.getElementById("profe-game-form");
    const inputEl = document.getElementById("profe-game-input");
    const sendBtn = document.getElementById("profe-game-send");
    const timerEl = document.getElementById("profe-game-timer");
    const nextBtn = document.getElementById("profe-game-next");
    const msgEl = document.getElementById("profe-game-message");
    const state = { topic: 1, history: [], messages: [], busy: false, started: false };

    function bubbleHtml(message) {
      const isUser = message.role === "user";
      const content = isUser ? `<p>${esc(message.content).replace(/\n/g, "<br>")}</p>` : `<div class="markdown-body">${markdown(message.content)}</div>`;
      let sourcesHtml = "";
      if (Array.isArray(message.sources) && message.sources.length) {
        sourcesHtml = `<div class="sources"><span class="muted small">Fuentes:</span> ${message.sources.map(function (source) {
          const label = source.type === "law" ? `Ley: ${source.title}` : `Tema ${source.ref}: ${source.title}`;
          return `<span class="chip small">${esc(label)}</span>`;
        }).join(" ")}</div>`;
      }
      return `<div class="chat-bubble ${isUser ? "user" : "assistant"}">${content}${sourcesHtml}</div>`;
    }
    function renderMessages() {
      if (!messagesEl) return;
      messagesEl.innerHTML = state.messages.length
        ? state.messages.map(bubbleHtml).join("")
        : '<div class="empty-chat"><p class="muted">Preparando la primera pregunta…</p></div>';
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
    function setTimer(seconds) {
      let remaining = seconds;
      if (timerEl) timerEl.textContent = formatClock(remaining);
      clearProfeGameTimer();
      appState.profeGameTimer = setInterval(function () {
        remaining = Math.max(0, remaining - 1);
        if (timerEl) timerEl.textContent = formatClock(remaining);
        if (remaining <= 0) {
          clearProfeGameTimer();
          if (timerEl) timerEl.textContent = "00:00";
          if (msgEl) {
            msgEl.hidden = false;
            msgEl.className = "form-message info";
            msgEl.textContent = "Tiempo agotado. Puedes responder igualmente o pasar a la siguiente pregunta.";
          }
        }
      }, 1000);
    }
    function showError(text) {
      if (!msgEl) return;
      msgEl.hidden = false;
      msgEl.className = "form-message error";
      msgEl.textContent = text;
    }
    async function askGame(message, isStart) {
      if (state.busy) return;
      state.busy = true;
      if (sendBtn) { sendBtn.disabled = true; sendBtn.textContent = "Pensando…"; }
      if (msgEl) msgEl.hidden = true;
      if (!isStart) {
        state.messages.push({ role: "user", content: message });
        renderMessages();
      }
      const thinking = document.createElement("div");
      thinking.className = "chat-bubble assistant thinking";
      thinking.textContent = "El tribunal está pensando…";
      if (messagesEl) { messagesEl.appendChild(thinking); messagesEl.scrollTop = messagesEl.scrollHeight; }
      try {
        const res = await api("/api/ai/game", {
          method: "POST",
          body: { mode: mode, message: message, topic: state.topic, history: state.history.slice(-8) },
        });
        if (token !== appState.routeToken) return;
        thinking.remove();
        state.history.push({ role: "user", content: message });
        state.history.push({ role: "assistant", content: res.reply });
        state.messages.push({ role: "assistant", content: res.reply, sources: res.sources });
        if (res.gamification) showGamificationToast(res.gamification);
        renderMessages();
        setTimer(90);
      } catch (error) {
        thinking.remove();
        const detail = (error.data && (error.data.detail || error.data.raw_detail)) || error.message || "Error desconocido";
        showError("No se pudo continuar la simulación: " + detail);
      } finally {
        state.busy = false;
        if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = "Responder"; }
        if (inputEl) inputEl.focus();
      }
    }
    if (startBtn) {
      startBtn.addEventListener("click", function () {
        if (state.started) return;
        state.started = true;
        state.topic = Number(topicSelect ? topicSelect.value : 1) || 1;
        const topic = topics.find(function (t) { return Number(t.id) === state.topic; });
        if (panel) panel.classList.remove("hidden");
        if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
        const intro = `Inicia el modo ${mode} sobre el Tema ${state.topic}${topic && topic.title ? ": " + topic.title : ""}. Hazme la primera pregunta.`;
        askGame(intro, true);
      });
    }
    if (formEl) {
      formEl.addEventListener("submit", function (event) {
        event.preventDefault();
        const text = inputEl ? inputEl.value.trim() : "";
        if (!text || state.busy) return;
        if (inputEl) inputEl.value = "";
        askGame(text, false);
      });
    }
    if (inputEl) {
      inputEl.addEventListener("keydown", function (event) {
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
          event.preventDefault();
          if (formEl) formEl.requestSubmit();
        }
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener("click", function () {
        if (state.busy) return;
        askGame("Paso a la siguiente pregunta. Hazme una pregunta nueva sobre el mismo tema o relacionada.", false);
      });
    }
  }

  // ---------- Técnicas ----------
  async function viewTecnicas(token) {
    setMain('<div class="loading">Cargando técnicas de estudio…</div>');
    const results = await Promise.all([
      api("/api/state"),
      api("/api/plan").catch(function () {
        return { config: { horas_dia: 2, fecha_examen: null }, days: [] };
      }),
    ]);
    if (token !== appState.routeToken) return;
    const state = results[0];
    const plan = results[1];
    const examDateDefault = (plan.config && plan.config.fecha_examen) || state.exam_date || "";
    let diasLibres = Array.isArray(plan.config && plan.config.dias_libres) ? plan.config.dias_libres.slice() : [];

    setMain(`
      <div class="page-head"><div><p class="eyebrow">Técnicas</p><h1>Cómo estudiar esta oposición</h1><p class="muted">Método práctico para rendir más con el tiempo que tengas.</p></div></div>

      <div class="two-columns">
        <div class="guide-content">
          <section class="card">
            <h2>1. Método Opo Alicante: 5 pasos por tema</h2>
            <p>El examen es un test de 60 preguntas con cuatro opciones: tu cerebro debe practicar recordar y discriminar entre opciones parecidas, no solo reconocer texto. Por eso cada tema se estudia en este orden:</p>
            <ol>
              <li><strong>Mira el esquema e intenta reconstruirlo de memoria.</strong> Tapa el esquema y di en voz alta o escribe en un folio los bloques, cifras y plazos que recuerdes. No pasa nada si te dejas la mitad: ese esfuerzo es el que fija la información.</li>
              <li><strong>Lee los apuntes fijándote en lo subrayado.</strong> Comprueba qué acertaste al reconstruir el esquema y corrige los huecos. Lo subrayado te ayuda a localizar cifras, plazos y artículos, pero no sustituye al recuerdo.</li>
              <li><strong>Cierra los apuntes y haz el test del tema.</strong> Contesta sin mirar, marca las dudas y no te quedes atascado en una pregunta.</li>
              <li><strong>Corrige cada error y anota por qué falló.</strong> Clasifícalo en la hoja de errores como «no lo sabía», «lo confundí» o «leí mal», y decide qué vas a hacer con él.</li>
              <li><strong>Repasa a las 24 horas, a los 3 días y a los 7 días.</strong> Basta con reconstruir el esquema en blanco y repetir las preguntas falladas. La app usa seis cajas de repaso: si aciertas una pregunta vuelve a aparecer a los 1, 3, 7, 15 o 30 días; si fallas, vuelve a la caja inicial y te la propone a los 10 minutos.</li>
            </ol>
            <p>Entra a diario en <strong>Repaso</strong> y dedica 10–15 minutos a las preguntas pendientes antes de empezar materia nueva. Repasar poco y a menudo es mucho más eficaz que atracar el temario en un solo día.</p>
          </section>

          <section class="card">
            <h2>2. Sesión de 60 minutos</h2>
            <p>Si tienes una hora, este reparto evita que la lectura se coma la práctica:</p>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr><th>Bloque</th><th>Tiempo</th><th>Qué haces</th></tr>
                </thead>
                <tbody>
                  <tr><td>Repaso espaciado</td><td>10 min</td><td>Preguntas pendientes de Repaso y fallos de días anteriores.</td></tr>
                  <tr><td>Tema</td><td>25 min</td><td>Reconstruyes el esquema, lees los apuntes subrayados y haces el test del tema.</td></tr>
                  <tr><td>Corregir errores</td><td>10 min</td><td>Revisas cada fallo y anotas en la hoja de errores por qué falló.</td></tr>
                  <tr><td>Resumen en voz alta (Feynman)</td><td>5 min</td><td>Explicas el tema como si se lo contaras a alguien que no lo sabe; lo que no sepas explicar es lo que falta repasar.</td></tr>
                  <tr><td>Repaso rápido</td><td>10 min</td><td>Reconstruyes el esquema en blanco y compruebas qué has olvidado.</td></tr>
                </tbody>
              </table>
            </div>
            <p class="muted small">Si solo tienes 20–30 minutos, reduce el bloque del tema y no te saltes el test ni la corrección. Silencia el móvil, cierra pestañas que no uses y descansa unos minutos entre sesiones.</p>
          </section>

          <section class="card">
            <h2>3. Cómo subrayar y usar los esquemas</h2>
            <ul>
              <li><strong>Subraya solo lo que no sabes:</strong> cifras, plazos, artículos, excepciones y palabras que cambian el sentido de la norma. Si pintas todo, nada destaca.</li>
              <li><strong>Primero intenta recordar, luego lee.</strong> El esquema funciona mejor cuando lo usas como prueba: mira el título, intenta reconstruirlo en blanco y solo después comprueba qué te faltaba.</li>
              <li><strong>Reconstruye el esquema en blanco.</strong> Coge un folio o dilo en voz alta e intenta reproducir los bloques y los datos clave. Repite hasta que salga sin mirar.</li>
              <li><strong>Explica en voz alta.</strong> Si te trabas al explicar un apartado, ahí tienes el hueco que debes volver a estudiar.</li>
            </ul>
            <p>El subrayado sirve para localizar y comprobar, no para aprender por sí solo. El aprendizaje aparece cuando intentas recuperar la información sin tenerla delante.</p>
          </section>

          <section class="card">
            <h2>4. Técnicas que funcionan (y las que no)</h2>
            <p><strong>Funcionan:</strong></p>
            <ul>
              <li><strong>Práctica de recuperación:</strong> intentar responder antes de mirar la solución. Tapa las opciones, di la respuesta en voz alta o escríbela y después compruébala.</li>
              <li><strong>Repetición espaciada:</strong> repasar a las 24 horas, a los 3 días y a los 7 días, y usar a diario las preguntas pendientes de la app.</li>
              <li><strong>Intercalado:</strong> mezclar temas y tipos de pregunta en lugar de estudiar siempre uno solo de principio a fin.</li>
              <li><strong>Preguntas «¿por qué?»:</strong> pregúntate por qué la norma es así y por qué las otras opciones son falsas.</li>
              <li><strong>Autoexplicación:</strong> explicar el tema con tus propias palabras y sin mirar los apuntes.</li>
              <li><strong>Práctica con exámenes reales:</strong> simulacros de 60 preguntas y preguntas de convocatorias anteriores, con límite de tiempo.</li>
              <li><strong>Dormir:</strong> 7–8 horas. El descanso consolida lo aprendido y mantiene la atención al día siguiente.</li>
            </ul>
            <p><strong>No funcionan:</strong></p>
            <ul>
              <li><strong>Releer pasivamente</strong> los apuntes una y otra vez: da sensación de control y deja poco recuerdo duradero.</li>
              <li><strong>Subrayar o copiar sin recuperar:</strong> es actividad mecánica, no práctica de memoria.</li>
              <li><strong>El atracón de última hora:</strong> estudiar muchas horas seguidas la víspera produce cansancio y olvido rápido.</li>
            </ul>
          </section>

          <section class="card">
            <h2>5. Hoja de errores</h2>
            <p>Un error corregido vale más que un tema nuevo. Cada fallo de un test se clasifica en uno de estos tres tipos y se le da un tratamiento distinto:</p>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr><th>Tipo de fallo</th><th>Qué haces</th></tr>
                </thead>
                <tbody>
                  <tr><td><strong>No lo sabía</strong><br>No conocías el dato o la norma.</td><td>Conviértelo en una pregunta corta o una tarjeta mental, con la respuesta en una frase. Repásalo a las 24 horas, a los 3 días y a los 7 días.</td></tr>
                  <tr><td><strong>Lo confundí</strong><br>Mezclaste dos ideas parecidas: plazos, órganos, competencias.</td><td>Crea una tabla o una frase que contraste las dos ideas y repite la diferencia en voz alta.</td></tr>
                  <tr><td><strong>Leí mal</strong><br>Sabías la respuesta, pero el enunciado te llevó a otra opción.</td><td>Anota la palabra clave que se te escapó («no», «siempre», «excepto», «plazo») y practica marcar el enunciado antes de responder.</td></tr>
                </tbody>
              </table>
            </div>
            <p>Revisa la hoja de errores cada semana y antes de cada simulacro. Un error que se repite es un tema pendiente: vuelve al esquema y a los apuntes solo de ese punto.</p>
          </section>

          <section class="card">
            <h2>6. Simulacro semanal</h2>
            <p>Una vez por semana, haz el <strong>Simulacro oficial de 60 preguntas</strong> en 60 minutos, sin apuntes y sin pausas. Hazlo como si fuera el día real: respeta el tiempo, no mires el móvil y decide cada pregunta en menos de un minuto.</p>
            <p>Después revisa todas las respuestas, también las que acertaste con dudas. Anota en la hoja de errores los fallos repetidos y vuelve a los apuntes solo de esos puntos.</p>
          </section>

          <section class="card">
            <h2>7. Reglas de penalización: cuándo arriesgar</h2>
            <p>En el turno libre cada error resta 1/3 de una correcta. Con cuatro opciones, contestar al azar una pregunta de la que no tienes idea tiene un valor esperado de <code>1/4 − (1/3)·(3/4) = 0</code>: ni gana ni pierde de media. Pero si descartas al menos una opción, el valor esperado pasa a ser positivo (<code>1/3 − (1/3)·(2/3) = 1/9</code>).</p>
            <ul>
              <li><strong>Contesta</strong> si sabes la respuesta o si puedes descartar una o más opciones.</li>
              <li><strong>Déjala en blanco</strong> solo si no tienes ninguna pista de las cuatro opciones.</li>
              <li>Desconfía de las opciones con palabras absolutas («siempre», «nunca», «todos») salvo que conozcas la norma que las justifica.</li>
              <li>En preguntas de plazos, comprueba si se trata de días hábiles o naturales y si el plazo se cuenta desde la notificación o desde el día siguiente.</li>
            </ul>
          </section>

          <section class="card">
            <h2>8. Rutina diaria y semanal</h2>
            <ul>
              <li><strong>Diario (45–90 min):</strong> repaso espaciado pendiente, un tema nuevo o repasado con apuntes y su test.</li>
              <li><strong>Día laborable corto (20 min):</strong> solo repaso y preguntas falladas.</li>
              <li><strong>Semanal (1 sesión):</strong> simulacro de 60 preguntas y revisión completa.</li>
              <li><strong>Semanal (1 sesión):</strong> repaso de los temas vistos hace más tiempo y puesta al día de novedades oficiales.</li>
            </ul>
          </section>

          <section class="card">
            <h2>9. Trucos de memoria</h2>
            <p>Agrupa los números en series (por ejemplo, los plazos de 10 días hábiles suelen aparecer juntos), crea siglas con las iniciales y asócialas a una imagen absurda, y convierte las listas en historias breves. Las reglas mnemotécnicas de cada tema están en su propia ficha.</p>
          </section>
        </div>

        <aside class="card plan-generator">
          <h2>Generador de plan</h2>
          <p class="muted small">El plan se adapta a tus horas diarias y a la fecha del examen (si la conoces).</p>
          <form id="plan-form" class="form-stack">
            <label>Horas al día
              <input type="number" id="plan-hours" min="0.5" max="12" step="0.5" value="${esc(plan.config?.horas_dia || 2)}" required>
            </label>
            <label>Fecha del examen (opcional)
              <input type="date" id="plan-date" value="${esc(examDateDefault)}">
            </label>
            <div class="plan-free-editor">
              <label>Días libres (opcional)
                <div class="input-row">
                  <input type="date" id="plan-free-date" aria-label="Fecha de día libre">
                  <button type="button" class="btn secondary small" id="plan-add-free">Añadir día libre</button>
                </div>
              </label>
              <div id="plan-free-list" class="chip-list" aria-live="polite"></div>
            </div>
            <button type="submit" class="btn primary">Generar plan</button>
          </form>
          <div id="plan-message" class="form-message" hidden></div>
          <div id="plan-insights"></div>
          <h3>Tu plan</h3>
          <div id="plan-days" class="plan-days"></div>
        </aside>
      </div>
    `);

    const daysEl = document.getElementById("plan-days");
    const messageEl = document.getElementById("plan-message");

    function renderDays(days) {
      if (!Array.isArray(days) || days.length === 0) {
        daysEl.innerHTML = '<p class="muted">Todavía no hay plan generado.</p>';
        return;
      }
      daysEl.innerHTML = days
        .map(function (day) {
          const isToday = day.date === todayLocalIso();
          return `<article class="plan-day ${day.done ? "done" : ""} ${isToday ? "today" : ""}">
            <label class="plan-day-head"><input type="checkbox" data-plan-toggle="${esc(day.date)}" ${day.done ? "checked" : ""}><strong>${esc(fmtDate(day.date))}</strong>${isToday ? '<span class="badge">Hoy</span>' : ""}</label>
            <ul>${(day.tasks || []).map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
          </article>`;
        })
        .join("");
      daysEl.querySelectorAll("[data-plan-toggle]").forEach(function (checkbox) {
        checkbox.addEventListener("change", async function () {
          const date = checkbox.getAttribute("data-plan-toggle");
          try {
            await api("/api/plan/toggle", { method: "POST", body: { date } });
            const updated = await api("/api/plan");
            if (token !== appState.routeToken) return;
            renderDays(updated.days);
          } catch (error) {
            window.alert("No se pudo actualizar el plan: " + error.message);
            checkbox.checked = !checkbox.checked;
          }
        });
      });
    }

    const freeListEl = document.getElementById("plan-free-list");
    const freeDateInput = document.getElementById("plan-free-date");
    const addFreeBtn = document.getElementById("plan-add-free");
    const insightsEl = document.getElementById("plan-insights");

    function renderFreeList() {
      if (!freeListEl) return;
      freeListEl.innerHTML = diasLibres.length
        ? diasLibres
            .map(function (d) {
              return `<span class="chip chip-static">${esc(fmtDate(d))} <button type="button" class="chip-remove" data-remove-free="${esc(d)}" aria-label="Quitar día libre ${esc(fmtDate(d))}">×</button></span>`;
            })
            .join("")
        : '<span class="muted small">Sin días libres marcados.</span>';
      freeListEl.querySelectorAll("[data-remove-free]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          const d = btn.getAttribute("data-remove-free");
          diasLibres = diasLibres.filter(function (x) { return x !== d; });
          renderFreeList();
        });
      });
    }
    function renderInsights(insights) {
      if (!insightsEl) return;
      const aMedias = Array.isArray(insights && insights.a_medias) ? insights.a_medias : [];
      const olvidados = Array.isArray(insights && insights.olvidados) ? insights.olvidados : [];
      if (!aMedias.length && !olvidados.length) {
        insightsEl.innerHTML = "";
        return;
      }
      const listHtml = function (items, type) {
        return `<ul class="insight-list">${items
          .map(function (t) {
            return `<li><a href="#/temario/${encodeURIComponent(t.id)}">Tema ${esc(t.id)} — ${esc(t.title)}</a> <span class="muted small">${type === "medias" ? `${esc(String(t.seen))} preguntas vistas` : t.last_touched ? `última vez ${esc(fmtDate(t.last_touched))}` : "sin actividad reciente"}</span> <a class="btn ghost small" href="#/tests/topic/${encodeURIComponent(t.id)}">Test</a></li>`;
          })
          .join("")}</ul>`;
      };
      insightsEl.innerHTML = `<div class="plan-insights-box">
        ${aMedias.length ? `<div><h3>Temas a medias</h3><p class="muted small">Has practicado preguntas pero aún no los marcaste como estudiados.</p>${listHtml(aMedias, "medias")}</div>` : ""}
        ${olvidados.length ? `<div><h3>Temas olvidados</h3><p class="muted small">Llevan más de 10 días sin tocarse: conviene un repaso corto.</p>${listHtml(olvidados, "olvidados")}</div>` : ""}
      </div>`;
    }
    if (addFreeBtn && freeDateInput) {
      addFreeBtn.addEventListener("click", function () {
        const value = freeDateInput.value;
        if (!value) return;
        if (diasLibres.indexOf(value) < 0) diasLibres.push(value);
        diasLibres.sort();
        freeDateInput.value = "";
        renderFreeList();
      });
    }
    renderFreeList();
    renderInsights(plan.insights);

    renderDays(plan.days || []);

    const form = document.getElementById("plan-form");
    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      const horas = Number(document.getElementById("plan-hours").value);
      const fecha = document.getElementById("plan-date").value || null;
      messageEl.hidden = true;
      try {
        const response = await api("/api/plan", {
          method: "POST",
          body: { horas_dia: horas, fecha_examen: fecha, dias_libres: diasLibres, reset: true },
        });
        if (token !== appState.routeToken) return;
        diasLibres = Array.isArray(response.config && response.config.dias_libres) ? response.config.dias_libres.slice() : diasLibres;
        renderFreeList();
        renderInsights(response.insights);
        renderDays(response.days || []);
        messageEl.hidden = false;
        messageEl.className = "form-message ok";
        messageEl.textContent = "Plan generado correctamente.";
      } catch (error) {
        messageEl.hidden = false;
        messageEl.className = "form-message error";
        messageEl.textContent = "No se pudo generar el plan: " + error.message;
      }
    });
  }

  // ---------- Fechas y novedades ----------
  async function viewFechas(token) {
    setMain('<div class="loading">Cargando fechas y novedades…</div>');
    const results = await Promise.all([api("/api/state"), api("/api/news")]);
    if (token !== appState.routeToken) return;
    const state = results[0];
    const news = results[1];
    updateNewsBell(state.news_unread);
    const o = state.oposicion || {};
    const hitos = Array.isArray(o.hitos) ? o.hitos : [];
    const items = Array.isArray(news.items) ? news.items : [];
    const sede = o.sede_tribunal;

    const hitosHtml = hitos.length
      ? `<ol class="timeline">${hitos
          .map(function (hito) {
            const isPending = hito.estado === "pendiente" || !hito.fecha;
            return `<li class="timeline-item ${isPending ? "pending" : "done"}">
              <span class="timeline-dot"></span>
              <div class="timeline-content">
                <div class="timeline-top"><strong>${esc(hito.fecha ? fmtDate(hito.fecha) : "Fecha pendiente")}</strong><span class="badge ${isPending ? "neutral" : "ok"}">${esc(hito.estado || (isPending ? "pendiente" : "hecho"))}</span></div>
                <h3>${esc(hito.titulo)}</h3>
                <p>${esc(hito.descripcion)}</p>
                ${hito.fuente_url ? `<p class="small">${extLink(hito.fuente_url, "Ver fuente oficial")}</p>` : ""}
              </div>
            </li>`;
          })
          .join("")}</ol>`
      : '<p class="muted">No hay hitos cargados en la convocatoria.</p>';

    const newsHtml = items.length
      ? `<ul class="news-list">${items
          .map(function (item) {
            return `<li class="news-item ${item.read ? "read" : "unread"}">
              <div class="news-item-head"><span class="badge">${esc(newsTypeLabel(item.tipo))}</span> <span class="muted small">${esc(fmtDate(item.fecha))}</span>${item.read ? "" : '<span class="unread-dot" title="Sin leer"></span>'}</div>
              <h3>${item.url ? extLink(item.url, item.titulo) : esc(item.titulo)}</h3>
              ${item.detalle ? `<p class="muted">${esc(item.detalle)}</p>` : ""}
            </li>`;
          })
          .join("")}</ul>`
      : '<p class="muted">Todavía no hay novedades registradas. Pulsa «Comprobar novedades» para consultar las fuentes oficiales.</p>';

    setMain(`
      <div class="page-head"><div><p class="eyebrow">Fechas</p><h1>Calendario y novedades oficiales</h1></div></div>

      <div class="two-columns">
        <section class="card">
          <h2>Hitos de la convocatoria</h2>
          ${hitosHtml}
        </section>

        <div class="side-stack">
          <section class="card">
            <h2>Sede del tribunal</h2>
            ${
              sede
                ? `<p><strong>${esc(sede.nombre || "")}</strong><br>${esc(sede.direccion || "")}</p>${sede.nota ? `<p class="muted small">${esc(sede.nota)}</p>` : ""}`
                : '<p class="muted">No consta la sede del tribunal en la convocatoria.</p>'
            }
          </section>
          <section class="card notice-card">
            <h2>Sobre estas novedades</h2>
            <p class="small">Las novedades se consultan en fuentes oficiales: el <strong>BOE</strong> (sumario diario y metadatos de legislación consolidada), el <strong>RSS de la Diputación</strong> y la <strong>página de seguimiento de la sede electrónica</strong>. La aplicación solo muestra avisos automáticos: confirma siempre los datos en la fuente oficial enlazada.</p>
          </section>
          <section class="card desktop-notif-card">
            <h2>Avisos de escritorio</h2>
            <p class="muted small">Recibe una notificación del navegador cuando la comprobación encuentre novedades.</p>
            <button type="button" class="btn secondary small" id="btn-enable-notifications">Activar avisos de escritorio</button>
            <p class="small notif-status" id="notification-status" aria-live="polite">${esc(notificationStatusLabel())}</p>
          </section>
        </div>
      </div>

      <section class="card" id="news-section">
        <div class="card-header">
          <div>
            <h2>Novedades</h2>
            <p class="muted small">Última comprobación: ${news.last_check ? esc(fmtDateTime(news.last_check)) : "nunca"}</p>
          </div>
          <div class="inline-actions">
            <button type="button" class="btn primary" id="btn-check-news">Comprobar novedades</button>
            <button type="button" class="btn secondary small" id="btn-read-news">Marcar todas como leídas</button>
          </div>
        </div>
        <div id="news-feedback" class="form-message" hidden></div>
        ${newsHtml}
      </section>
    `);

    const checkBtn = document.getElementById("btn-check-news");
    const feedback = document.getElementById("news-feedback");
    const notifBtn = document.getElementById("btn-enable-notifications");
    const notifStatus = document.getElementById("notification-status");
    if (notifBtn) {
      notifBtn.addEventListener("click", async function () {
        notifBtn.disabled = true;
        const permission = await requestDesktopNotifications();
        if (token !== appState.routeToken) return;
        if (notifStatus) notifStatus.textContent = notificationStatusLabel(permission);
        notifBtn.disabled = permission === "granted" || permission === "unsupported";
        if (permission === "granted") notifBtn.textContent = "Avisos de escritorio activados";
      });
      if (notificationPermissionState() === "granted" || notificationPermissionState() === "unsupported") {
        notifBtn.disabled = true;
        notifBtn.textContent =
          notificationPermissionState() === "granted" ? "Avisos de escritorio activados" : "Avisos no disponibles";
      }
    }
    if (appState.flash) {
      feedback.hidden = false;
      feedback.className = "form-message " + appState.flash.type;
      feedback.textContent = appState.flash.text;
      appState.flash = null;
    }
    checkBtn.addEventListener("click", async function () {
      checkBtn.disabled = true;
      checkBtn.textContent = "Comprobando…";
      feedback.hidden = true;
      try {
        const result = await api("/api/news/check", { method: "POST", body: {} });
        if (token !== appState.routeToken) return;
        if (Number(result.new_items) > 0) notifyDesktopNews(result.new_items);
        let text = `Comprobación terminada: ${result.new_items} ${Number(result.new_items) === 1 ? "novedad nueva" : "novedades nuevas"}.`;
        if (result.error) text += ` Avisos: ${result.error}`;
        appState.flash = { type: result.ok ? "ok" : "warn", text };
        await viewFechas(token);
      } catch (error) {
        if (token !== appState.routeToken) return;
        feedback.hidden = false;
        feedback.className = "form-message error";
        feedback.textContent = "No se pudo comprobar las novedades: " + error.message;
        checkBtn.disabled = false;
        checkBtn.textContent = "Comprobar novedades";
      }
    });

    const readBtn = document.getElementById("btn-read-news");
    readBtn.addEventListener("click", async function () {
      readBtn.disabled = true;
      try {
        await api("/api/news/read", { method: "POST", body: { all: true } });
        if (token !== appState.routeToken) return;
        await viewFechas(token);
      } catch (error) {
        window.alert("No se pudo marcar como leídas: " + error.message);
        readBtn.disabled = false;
      }
    });
  }

  // ---------- Guía de inscripción ----------
  async function viewGuia(token) {
    setMain('<div class="loading">Cargando guía de inscripción…</div>');
    const state = await api("/api/state");
    if (token !== appState.routeToken) return;
    const o = state.oposicion || {};
    const guia = o.guia_inscripcion;
    if (!guia || typeof guia !== "object") {
      setMain(
        emptyState(
          "La guía de inscripción todavía no está disponible",
          "No se ha encontrado la información de inscripción en la convocatoria cargada.",
          '<a class="btn secondary" href="#/inicio">Volver al inicio</a>',
        ),
      );
      return;
    }

    const hitos = Array.isArray(o.hitos) ? o.hitos : [];
    const today = todayLocalIso();
    const closed = hitos.some(function (h) {
      const title = String(h.titulo || "").toLowerCase();
      const isDeadline = title.includes("cierre") && (title.includes("plazo") || title.includes("solicitud"));
      const past = h.fecha && String(h.fecha).slice(0, 10) <= today;
      return isDeadline && (h.estado === "hecho" || past);
    });

    const warningHtml =
      closed || guia.aviso
        ? `<div class="warning-box ${closed ? "" : "info"}">
            <strong>${closed ? "Atención: el plazo de inscripción está cerrado" : "Aviso sobre la inscripción"}</strong>
            <p>${esc(guia.aviso || "El plazo de presentación de solicitudes de esta convocatoria ya ha finalizado.")}</p>
          </div>`
        : "";

    const pasosHtml = Array.isArray(guia.pasos)
      ? `<ol class="steps">${guia.pasos
          .map(function (paso) {
            const links = Array.isArray(paso.enlaces) && paso.enlaces.length
              ? `<p class="small">${paso.enlaces
                  .map(function (enlace) {
                    return extLink(enlace.url, enlace.titulo || enlace.url);
                  })
                  .join(" · ")}</p>`
              : "";
            return `<li><h3>${esc(paso.titulo)}</h3><p>${esc(paso.texto)}</p>${links}</li>`;
          })
          .join("")}</ol>`
      : '<p class="muted">No hay pasos detallados.</p>';

    const requisitos = Array.isArray(o.requisitos) ? o.requisitos : [];
    let savedChecks = {};
    try {
      savedChecks = JSON.parse(window.localStorage.getItem("opo_requisitos_check") || "{}") || {};
    } catch (_e) {
      savedChecks = {};
    }
    const requisitosHtml = requisitos.length
      ? `<ul class="checklist">${requisitos
          .map(function (req, idx) {
            return `<li><label><input type="checkbox" data-req="${idx}" ${savedChecks[idx] ? "checked" : ""}><span>${esc(req)}</span></label></li>`;
          })
          .join("")}</ul>`
      : '<p class="muted">No hay requisitos cargados.</p>';

    const listOrEmpty = function (items, emptyText) {
      return Array.isArray(items) && items.length
        ? `<ul>${items.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>`
        : `<p class="muted">${esc(emptyText)}</p>`;
    };

    const enlacesHtml = Array.isArray(o.enlaces) && o.enlaces.length
      ? `<ul class="link-list">${o.enlaces
          .map(function (enlace) {
            return `<li>${extLink(enlace.url, enlace.titulo || enlace.url)}</li>`;
          })
          .join("")}</ul>`
      : '<p class="muted">No hay enlaces oficiales cargados.</p>';

    const tasa = o.tasa;

    setMain(`
      <div class="page-head"><div><p class="eyebrow">Guía</p><h1>Cómo apuntarte paso a paso</h1></div></div>
      ${warningHtml}

      <div class="two-columns">
        <div class="guide-content">
          <section class="card">
            <h2>Pasos de la inscripción</h2>
            ${pasosHtml}
          </section>

          <section class="card">
            <h2>Documentos que necesitas</h2>
            ${listOrEmpty(guia.documentos, "No hay documentos listados.")}
          </section>

          <section class="card">
            <h2>Formas de presentación</h2>
            ${listOrEmpty(guia.formas_presentacion, "No hay formas de presentación listadas.")}
          </section>

          <section class="card">
            <h2>Después de la solicitud</h2>
            ${listOrEmpty(guia.despues, "No hay información sobre las fases posteriores.")}
          </section>
        </div>

        <div class="side-stack">
          <section class="card">
            <h2>Comprueba que cumples los requisitos</h2>
            <p class="muted small">Marca cada requisito cuando lo hayas verificado. Las marcas se guardan solo en este navegador.</p>
            ${requisitosHtml}
          </section>
          ${
            tasa
              ? `<section class="card">
                  <h2>Tasa</h2>
                  <p><strong>Importe:</strong> ${esc(tasa.importe || "")}</p>
                  ${Array.isArray(tasa.notas) && tasa.notas.length ? `<ul>${tasa.notas.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
                </section>`
              : ""
          }
          <section class="card">
            <h2>Enlaces oficiales</h2>
            ${enlacesHtml}
          </section>
        </div>
      </div>
    `);

    main.querySelectorAll("[data-req]").forEach(function (checkbox) {
      checkbox.addEventListener("change", function () {
        const idx = checkbox.getAttribute("data-req");
        savedChecks[idx] = checkbox.checked;
        try {
          window.localStorage.setItem("opo_requisitos_check", JSON.stringify(savedChecks));
        } catch (_e) {
          // almacenamiento local no disponible
        }
      });
    });
  }

  // ---------- Biblioteca ----------
  async function viewBiblioteca(token) {
    setMain('<div class="loading">Cargando biblioteca…</div>');
    const results = await Promise.all([
      api("/api/library"),
      api("/api/topics").catch(function () {
        return [];
      }),
    ]);
    if (token !== appState.routeToken) return;
    const library = results[0];
    const topics = results[1];
    const topicMap = new Map();
    topics.forEach(function (t) {
      topicMap.set(Number(t.id), t);
    });

    const laws = Array.isArray(library.laws) ? library.laws : [];
    const exams = Array.isArray(library.exams) ? library.exams : [];

    const groups = new Map();
    laws.forEach(function (law) {
      const lawTopics = Array.isArray(law.topics) && law.topics.length ? law.topics : [0];
      lawTopics.forEach(function (topicId) {
        const key = Number(topicId);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(law);
      });
    });
    const sortedGroups = [...groups.entries()].sort(function (a, b) {
      if (a[0] === 0) return 1;
      if (b[0] === 0) return -1;
      return a[0] - b[0];
    });
    const lawsHtml = sortedGroups.length
      ? sortedGroups
          .map(function (entry) {
            const topicId = entry[0];
            const topic = topicMap.get(topicId);
            const heading = topicId === 0 ? "Otros" : `Tema ${topicId}${topic ? ": " + topic.title : ""}`;
            const items = entry[1]
              .map(function (law) {
                const pubDate = fmtLawDate(law.fecha_publicacion);
                const updDate = fmtLawDate(law.fecha_actualizacion);
                const descDate = law.fecha_descarga ? fmtLawDate(law.fecha_descarga) : "Enlace externo";
                const checkDate = law.fecha_comprobacion ? fmtLawDate(law.fecha_comprobacion) : "Sin comprobar todavía";
                return `<article class="law-card${law.actualizacion_pendiente ? " law-outdated" : ""}">
                  <div>
                    <h3><a href="#/biblioteca/ley/${encodeURIComponent(law.id)}">${esc(law.short || law.title)}</a> ${origenBadge("oficial")}${law.actualizacion_pendiente ? ' <span class="badge warn">Actualización pendiente</span>' : ""}</h3>
                    <p class="muted small">${esc(law.title)} · ${esc(law.rango || "")}</p>
                    <p class="muted small law-dates">${pubDate ? `Publicada: ${esc(pubDate)} · ` : ""}${updDate ? `Versión BOE: ${esc(updDate)} · ` : ""}Descarga: ${esc(descDate)} · Última comprobación: ${esc(checkDate)}</p>
                    ${
                      law.actualizacion_pendiente
                        ? `<div class="warning-box law-warning" role="status"><strong>Ley desactualizada:</strong> El BOE tiene una versión más reciente de esta ley que el texto descargado. Ejecuta <code>./actualizar.sh</code> o consulta la fuente oficial.</div>`
                        : ""
                    }
                  </div>
                  <div class="inline-actions">
                    <a class="btn small primary" href="#/biblioteca/ley/${encodeURIComponent(law.id)}">Leer</a>
                    ${law.url_boe ? `<a class="btn small ghost" href="${esc(safeUrl(law.url_boe))}" target="_blank" rel="noopener noreferrer">BOE</a>` : ""}
                  </div>
                </article>`;
              })
              .join("");
            return `<section class="law-group"><h2>${esc(heading)}</h2>${items}</section>`;
          })
          .join("")
      : '<p class="muted">Todavía no hay leyes cargadas en la biblioteca.</p>';

    const examsHtml = exams.length
      ? `<ul class="exam-list">${exams
          .map(function (exam) {
            const pdf = exam.fuente_url
              ? `<a class="btn small secondary" href="${esc(safeUrl(exam.fuente_url))}" target="_blank" rel="noopener noreferrer">Ver PDF oficial</a>`
              : "";
            const play = Number(exam.scorable_count) > 0
              ? `<a class="btn small primary" href="#/tests/official/${encodeURIComponent(exam.id)}">Hacer test</a>`
              : "";
            return `<li><div><span class="exam-title-line"><strong>${esc(exam.titulo)}</strong> ${origenBadge(exam.origen || "oficial")}</span><br><span class="muted small">${esc(fmtDate(exam.fecha))} · ${esc(exam.organismo)}</span></div><div class="inline-actions">${play}${pdf}</div></li>`;
          })
          .join("")}</ul>`
      : '<p class="muted">Todavía no hay exámenes oficiales cargados.</p>';

    setMain(`
      <div class="page-head"><div><p class="eyebrow">Biblioteca</p><h1>Leyes y exámenes oficiales</h1></div></div>

      <section class="card">
        <h2>Buscar en temario y leyes</h2>
        <form id="lib-search-form" class="search-form">
          <input type="search" id="lib-search-input" placeholder="Busca un artículo, un plazo, una materia…" aria-label="Buscar en temario y leyes">
          <button type="submit" class="btn primary">Buscar</button>
        </form>
        <div id="lib-search-results" class="search-results"></div>
      </section>

      ${library.bases_url ? `<section class="card bases-card"><div><h2>Bases de la convocatoria</h2><p class="muted small">Documento oficial que rige la convocatoria. En caso de duda, prevalecen las bases.</p></div><a class="btn secondary" href="${esc(safeUrl(library.bases_url))}" target="_blank" rel="noopener noreferrer">Abrir bases (PDF)</a></section>` : ""}

      <section class="card">
        <h2>Exámenes oficiales anteriores</h2>
        ${examsHtml}
      </section>

      <div class="page-head small-head"><div><h2>Leyes consolidadas del BOE</h2><p class="muted small">Agrupadas por tema del temario. Pulsa «Leer» para consultar el texto completo.</p></div></div>
      ${lawsHtml}
    `);

    const searchForm = document.getElementById("lib-search-form");
    const searchInput = document.getElementById("lib-search-input");
    const searchResults = document.getElementById("lib-search-results");
    searchForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      const q = searchInput.value.trim();
      if (!q) {
        searchResults.innerHTML = "";
        return;
      }
      searchResults.innerHTML = '<p class="muted small">Buscando…</p>';
      try {
        const data = await api("/api/library/search?q=" + encodeURIComponent(q));
        if (token !== appState.routeToken) return;
        const results = Array.isArray(data.results) ? data.results : [];
        if (results.length === 0) {
          searchResults.innerHTML = '<p class="muted">No se han encontrado resultados para esa búsqueda.</p>';
          return;
        }
        searchResults.innerHTML = results
          .map(function (r) {
            const href = r.type === "law" ? `#/biblioteca/ley/${encodeURIComponent(r.ref)}` : `#/temario/${encodeURIComponent(r.ref)}`;
            const typeBadge =
              r.type === "law"
                ? `<span class="badge">Ley</span> ${origenBadge("oficial")}`
                : `<span class="badge">Tema ${esc(r.ref)}</span> ${origenBadge("ia")}`;
            return `<a class="search-result" href="${href}">
              <span class="search-result-badges">${typeBadge}</span>
              <strong>${esc(r.title)}</strong>
              <span class="muted small">${esc(r.snippet)}</span>
            </a>`;
          })
          .join("");
      } catch (error) {
        if (token !== appState.routeToken) return;
        searchResults.innerHTML = `<p class="muted">No se pudo completar la búsqueda: ${esc(error.message)}</p>`;
      }
    });
  }

  async function viewLaw(token, id) {
    setMain('<div class="loading">Cargando ley…</div>');
    let data;
    try {
      data = await api(`/api/library/law/${encodeURIComponent(id)}`);
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "Ley no disponible",
          error.status === 404 ? "No se ha encontrado esta ley en la biblioteca." : error.message,
          '<a class="btn secondary" href="#/biblioteca">Volver a la biblioteca</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;
    const meta = data.meta || {};
    const text = data.text || "";
    const lawDateParts = [];
    if (meta.fecha_publicacion) lawDateParts.push(`Publicación en el BOE: ${fmtLawDate(meta.fecha_publicacion)}`);
    if (meta.fecha_actualizacion) lawDateParts.push(`Versión BOE: ${fmtLawDate(meta.fecha_actualizacion)}`);
    lawDateParts.push(meta.fecha_descarga ? `Texto descargado: ${fmtLawDate(meta.fecha_descarga)}` : "Enlace externo");
    lawDateParts.push(
      `Última comprobación: ${meta.fecha_comprobacion ? fmtLawDate(meta.fecha_comprobacion) : "Sin comprobar todavía"}`,
    );
    const metaHtml = `
      <div class="page-head">
        <div>
          <a class="muted-link small" href="#/biblioteca">Volver a la biblioteca</a>
          <p class="eyebrow">${esc(meta.rango || "Norma")} · ${esc(meta.id || "")} ${origenBadge("oficial")}${meta.actualizacion_pendiente ? ' <span class="badge warn">Actualización pendiente</span>' : ""}</p>
          <h1>${esc(meta.title || meta.id || "Ley")}</h1>
          <p class="muted">${esc(lawDateParts.join(" · "))}</p>
        </div>
        ${meta.url_boe ? `<a class="btn secondary" href="${esc(safeUrl(meta.url_boe))}" target="_blank" rel="noopener noreferrer">Ver en el BOE</a>` : ""}
      </div>
    `;
    const outdatedHtml = meta.actualizacion_pendiente
      ? `<div class="warning-box law-warning" role="status"><strong>Ley desactualizada:</strong> El BOE tiene una versión más reciente de esta ley que el texto descargado. Ejecuta <code>./actualizar.sh</code> o consulta la fuente oficial.</div>`
      : "";
    const emptyText = text.trim().length === 0;
    setMain(`
      ${metaHtml}
      ${outdatedHtml}
      <section class="card law-reader-card">
        <div class="law-toolbar">
          <label>Buscar en el texto
            <input type="search" id="law-highlight" placeholder="Palabra o artículo…" aria-label="Buscar en el texto de la ley">
          </label>
          <span class="muted small">${esc(String(meta.chars || text.length))} caracteres</span>
        </div>
        ${
          emptyText
            ? '<p class="muted">El texto completo de esta ley todavía no está descargado. Puedes consultarlo en el enlace del BOE.</p>'
            : '<div id="law-text" class="law-text"></div>'
        }
      </section>
    `);

    const textEl = document.getElementById("law-text");
    const highlightInput = document.getElementById("law-highlight");
    function escapeRegex(value) {
      return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
    function renderLawText(query) {
      if (!textEl) return;
      const words = String(query || "")
        .trim()
        .split(/\s+/)
        .filter(function (w) {
          return w.length >= 2;
        })
        .slice(0, 8);
      if (words.length === 0) {
        textEl.innerHTML = `<pre>${esc(text)}</pre>`;
        return;
      }
      const regex = new RegExp("(" + words.map(escapeRegex).join("|") + ")", "gi");
      const parts = text.split(regex);
      const html = parts
        .map(function (part, index) {
          if (index % 2 === 1) return `<mark>${esc(part)}</mark>`;
          return esc(part);
        })
        .join("");
      textEl.innerHTML = `<pre>${html}</pre>`;
    }
    renderLawText("");
    if (highlightInput) {
      highlightInput.addEventListener("input", function () {
        renderLawText(highlightInput.value);
      });
    }
  }

  // ---------- Ajustes ----------
  function formatImportResumen(resumen) {
    if (!resumen || typeof resumen !== "object") return "sin detalle";
    const labels = {
      settings: "ajustes",
      topics: "temas",
      questions: "preguntas",
      attempts: "intentos",
      reviews: "repasos",
      plan_days: "días de plan",
      chat_messages: "mensajes del Profe IA",
      fallos_anotaciones: "notas de fallos",
      practico_progress: "prácticos",
      practico_exams: "exámenes prácticos",
    };
    const parts = Object.keys(labels)
      .filter(function (key) {
        return Number(resumen[key]) > 0;
      })
      .map(function (key) {
        return `${resumen[key]} ${labels[key]}`;
      });
    return parts.length ? parts.join(", ") : "sin registros";
  }

  function renderBackupStatusHtml(status) {
    if (!status || status.error) {
      return `<div class="warning-box backup-error">No se pudo consultar el estado de las copias de seguridad${
        status && status.error ? `: ${esc(status.error)}` : "."
      }</div>`;
    }
    const retention = Number(status.retention_days) || 7;
    const last = status.last_backup;
    const backups = Array.isArray(status.backups) ? status.backups : [];
    const lastHtml = last
      ? `<div class="backup-last">
          <p><strong>Última copia de seguridad:</strong> ${esc(fmtDateTime(last.fecha))}</p>
          <p><strong>Archivo:</strong> <code>${esc(last.file)}</code> · <strong>Tamaño:</strong> ${esc(formatBytes(last.size_bytes))}</p>
        </div>`
      : '<div class="warning-box backup-error"><strong>Todavía no hay ninguna copia de seguridad.</strong> Se creará automáticamente una copia diaria al usar la aplicación.</div>';
    const backupsHtml = backups.length
      ? `<h3>Últimas copias disponibles</h3><ul class="backup-list">${backups
          .map(function (backup) {
            return `<li class="backup-item"><span>${esc(fmtDateTime(backup.fecha))}</span><span class="muted small backup-item-file">${esc(backup.file)}</span><strong>${esc(formatBytes(backup.size_bytes))}</strong></li>`;
          })
          .join("")}</ul>`
      : '<p class="muted small">No hay copias diarias disponibles en este momento.</p>';
    return `${lastHtml}
      <p class="muted small">Las copias se guardan en la carpeta local de datos de la aplicación (<code>data/backups/</code>). Por privacidad no se muestran rutas del sistema.</p>
      ${backupsHtml}`;
  }

  async function viewAjustes(token) {
    setMain('<div class="loading">Cargando ajustes…</div>');
    const resultsAjustes = await Promise.all([
      api("/api/state"),
      api("/api/backup/status").catch(function (error) {
        return { error: error.message || "error desconocido" };
      }),
      api("/api/tts/status").catch(function () {
        return null;
      }),
      api("/api/mobile").catch(function () {
        return { lan_enabled: false, urls: [], local_url: "http://localhost:4780" };
      }),
    ]);
    if (token !== appState.routeToken) return;
    const state = resultsAjustes[0];
    const backupStatus = resultsAjustes[1];
    const audioStatus = resultsAjustes[2] || { settings: { engine: "auto" }, cache: { count: 0, bytes: 0 } };
    const mobileInfo = resultsAjustes[3] || { lan_enabled: false, urls: [] };
    updateNewsBell(state.news_unread);
    const settings = state.settings || {};
    const profile = settings.profile || { name: "" };
    const ai = settings.ai || { configured: false, provider: "gemini", model: "gemini-2.5-flash" };
    const currentProvider = ai.provider || "gemini";
    const examDate = settings.exam_date || state.exam_date || "";
    const gState = state.gamification || {};
    const gSettings = normalizeGamificationSettings(gState.settings);
    const mobileUrls = Array.isArray(mobileInfo.urls) ? mobileInfo.urls : [];
    const a11yPrefs = loadAccessibilityPrefs();
    const mobileCardHtml = mobileInfo.offline_mode
      ? `<section class="card" id="mobile-sync-card">
          <h2>App instalada en tu dispositivo</h2>
          <p class="muted small">Esta copia funciona 100 % en el iPhone/Android, sin PC ni internet. Tu progreso se guarda solo en este dispositivo.</p>
          <p class="muted small">Para pasarlo al ordenador o copiarlo, usa <strong>Copias de seguridad y progreso → Exportar/Importar (.json)</strong>. El formato JSON es compatible entre el móvil y el PC.</p>
        </section>`
      : mobileInfo.lan_enabled
      ? `<section class="card" id="mobile-sync-card">
          <h2>Usar en iPhone/Android y sincronizar</h2>
          <p class="muted small">La app ya está sirviendo en red local. Abre una de estas direcciones en el navegador del móvil (misma WiFi que este ordenador):</p>
          ${
            mobileUrls.length
              ? `<ul class="mobile-url-list">${mobileUrls.map(function (u) { return `<li><code>${esc(u)}</code></li>`; }).join("")}</ul>`
              : '<p class="notice">No se ha detectado una IP WiFi/Ethernet utilizable. Comprueba que el ordenador está conectado a la red.</p>'
          }
          <ol class="mobile-steps">
            <li><strong>iPhone:</strong> abre la dirección en <strong>Safari</strong> → botón Compartir → <strong>Añadir a pantalla de inicio</strong> → Añadir.</li>
            <li><strong>Android:</strong> abre la dirección en Chrome → menú ⋮ → <strong>Instalar aplicación</strong> o Añadir a pantalla de inicio.</li>
            <li>Los cambios de progreso se guardan en la base de datos de este ordenador y se ven en PC y móvil al recargar o cambiar de sección.</li>
          </ol>
          <p class="muted small"><strong>Importante:</strong> el PC debe estar encendido y en la misma red WiFi. En red local no hay autenticación: usa solo una red de confianza y no lo expongas a Internet.</p>
        </section>`
      : `<section class="card" id="mobile-sync-card">
          <h2>Usar en iPhone/Android y sincronizar</h2>
          <p class="muted small">Para abrir la app en el móvil y sincronizar el progreso con este ordenador, activa la red local.</p>
          <ul>
            <li>En Windows con la carpeta de la app: cierra la app y abre <strong>Opo Estudia - Red local.exe</strong>.</li>
            <li>En WSL/Linux: ejecuta <code>OPO_LAN=1 ./iniciar.sh</code> o <code>./iniciar-red-local.sh</code>.</li>
          </ul>
          <p class="muted small">Después vuelve a esta tarjeta para ver la dirección que debes abrir en el móvil. El PC debe estar encendido y en la misma WiFi; no hay autenticación, así que úsalo solo en una red de confianza.</p>
        </section>`;

    setMain(`
      <div class="page-head"><div><p class="eyebrow">Ajustes</p><h1>Configuración</h1><p class="muted">Tus datos y tu clave de IA se guardan solo en este ordenador.</p></div></div>

      <form id="settings-form" class="settings-layout">
        <section class="card">
          <h2>Perfil y fecha del examen</h2>
          <div class="form-stack">
            <label>Nombre
              <input type="text" id="set-name" value="${esc(profile.name || "")}" placeholder="Tu nombre">
            </label>
            <label>Fecha del examen (opcional)
              <input type="date" id="set-exam-date" value="${esc(examDate)}">
            </label>
            <p class="muted small">Si la fecha oficial aún no se ha publicado, déjala vacía. La fecha se mostrará en la cuenta atrás del inicio.</p>
          </div>
        </section>

        <section class="card" id="ai-settings-card">
          <h2>Profe IA</h2>
          ${ai.disabled ? `<div class="notice" role="alert"><strong>Profe IA desactivado:</strong> ${esc(ai.reason || "El modo invitado o el acceso en red local sin autenticación no permiten configurar ni guardar claves de API.")}</div>` : ""}
          <p class="muted small">El Profe IA es opcional: el resto de la app funciona sin clave. Para usarlo necesitas una clave gratuita de Google Gemini. Tienes una guía paso a paso en <a href="#/profe/tutorial">el tutorial del Profe IA</a> y la web oficial es ${extLink("https://aistudio.google.com/apikey", "https://aistudio.google.com/apikey")}.</p>
          <div class="form-stack">
            <label>Proveedor
              <select id="set-provider">
                <option value="gemini" ${currentProvider === "gemini" ? "selected" : ""}>Gemini (recomendado, clave gratuita)</option>
                <option value="openai" ${currentProvider === "openai" ? "selected" : ""}>OpenAI-compatible (OpenAI, OpenRouter, DeepSeek, Groq, Ollama)</option>
                <option value="none" ${currentProvider === "none" ? "selected" : ""}>Ninguna (desactivar Profe IA)</option>
              </select>
            </label>
            <label>Clave de API
              <div class="input-row">
                <input type="password" id="set-api-key" autocomplete="off" placeholder="${ai.configured ? "Hay una clave guardada; déjala en blanco para conservarla" : "Pega aquí tu clave de API (empieza por AIza...)"}">
                <button type="button" class="btn secondary small" id="btn-toggle-api-key" aria-label="Mostrar clave de API">Mostrar</button>
              </div>
            </label>
            <p class="muted small">La clave se guarda solo en la base de datos local de este ordenador y nunca se muestra después de guardarla. <a href="#/profe/tutorial?seccion=problemas">¿Problemas? Ver solución de problemas</a>.</p>
            <label>Modelo
              <div class="input-row">
                <select id="set-model">
                  <option value="${esc(ai.model || "gemini-2.5-flash")}">${esc(ai.model || "gemini-2.5-flash")}</option>
                </select>
                <button type="button" class="btn secondary" id="btn-load-models">Ver modelos</button>
              </div>
            </label>
            <label id="base-url-label" class="${currentProvider === "openai" ? "" : "hidden"}">URL base (solo OpenAI-compatible)
              <input type="url" id="set-base-url" placeholder="https://api.openai.com/v1">
            </label>
            <label>Instrucción del tutor (system prompt, opcional)
              <textarea id="set-system-prompt" rows="5" placeholder="Déjalo vacío para usar la instrucción recomendada">${esc(ai.custom_system_prompt && ai.custom_system_prompt.trim() ? ai.custom_system_prompt : ai.default_system_prompt || ai.system_prompt || "")}</textarea>
            </label>
            <div class="inline-actions">
              <button type="button" class="btn secondary small" id="btn-reset-system-prompt">Restaurar instrucción recomendada</button>
              <span class="muted small">Si la dejas vacía se usará la recomendada.</span>
            </div>
            <div class="inline-actions">
              <button type="button" class="btn secondary" id="btn-test-ai">Probar conexión</button>
              <span class="muted small" id="ai-current-status">${ai.configured ? "Profe IA configurado" : "Profe IA sin configurar"}</span>
            </div>
            <div id="ai-message" class="form-message" role="status" aria-live="polite" hidden></div>
          </div>
        </section>

        <div class="settings-actions">
          <button type="submit" class="btn primary" id="btn-save-settings">Guardar ajustes</button>
          <span id="settings-message" class="form-message" hidden></span>
        </div>
      </form>

      <section class="card backup-card" id="backup-card">
        <div class="card-header">
          <h2>Copias de seguridad y progreso</h2>
          <span class="badge">Local</span>
        </div>
        <p>La aplicación guarda tu progreso y tus ajustes en <code>data/opo.db</code> y crea una copia automática diaria en <code>data/backups/</code> con rotación de ${esc(Number(backupStatus && backupStatus.retention_days) || 7)} días. También puedes exportar tu progreso a un archivo o importarlo desde una copia.</p>
        <div class="backup-status">${renderBackupStatusHtml(backupStatus)}</div>
        <div class="backup-actions">
          <button type="button" class="btn secondary" id="btn-backup-export-json">Exportar progreso (.json)</button>
          <button type="button" class="btn secondary" id="btn-backup-export-db">Exportar progreso (.db)</button>
          <label class="btn primary backup-import-btn" for="backup-import-input">Importar progreso (.json o .db)</label>
          <input type="file" id="backup-import-input" class="backup-file-input" accept=".json,.db,application/json,application/octet-stream" aria-label="Archivo de progreso para importar">
          <button type="button" class="btn secondary" id="btn-backup-share">Descargar copia para compartir (ZIP sin datos personales)</button>
        </div>
        <label class="backup-key-option" for="backup-include-key">
          <input type="checkbox" id="backup-include-key">
          Incluir clave de API en la copia (no recomendado)
        </label>
        <p class="muted small backup-note">Por defecto las copias automáticas y las exportaciones <strong>NO incluyen tu clave de API</strong>. Si marcas la casilla anterior, la clave se incluirá cifrada y solo será legible en este equipo al exportar ahora (nunca en las copias automáticas); guarda ese archivo en un lugar seguro y no lo compartas. El ZIP para compartir excluye siempre <code>data/</code>, la clave y cualquier dato personal.</p>
        <div id="backup-message" class="form-message" role="status" aria-live="polite" hidden></div>
        <p class="muted small backup-note">Al importar se reemplaza el progreso actual, pero antes se guarda automáticamente una copia de seguridad en <code>data/backups/pre-import-*.db</code> y el contenido de estudio (temario, leyes, tests y prácticos) no se toca. Si la copia importada no trae clave, se conserva tu clave local. Reiniciar el progreso no borra las copias de seguridad.</p>
      </section>

      ${mobileCardHtml}

      <section class="card" id="gamification-settings-card">
        <h2>Gamificación y modo concentración</h2>
        <p class="muted small">La gamificación es opcional y nunca bloquea contenido ni resta vidas. Puedes ocultar XP, rachas, insignias y animaciones cuando quieras concentrarte.</p>
        <div class="form-stack">
          <label class="checkbox-row"><input type="checkbox" id="set-focus-mode" ${gSettings.focusMode ? "checked" : ""}> <span><strong>Modo concentración:</strong> oculta XP, rachas, insignias y animaciones.</span></label>
          <label class="checkbox-row"><input type="checkbox" id="set-gam-animations" ${gSettings.animations ? "checked" : ""}> <span>Animaciones y confeti (opcional; se desactivan con movimiento reducido).</span></label>
          <label class="checkbox-row"><input type="checkbox" id="set-gam-sounds" ${gSettings.sounds ? "checked" : ""}> <span>Sonidos opcionales (desactivados por defecto).</span></label>
          <label>Objetivo diario
            <select id="set-goal-mode">
              <option value="minutes" ${gSettings.goalMode === "minutes" ? "selected" : ""}>Minutos de estudio estimados</option>
              <option value="combo" ${gSettings.goalMode === "combo" ? "selected" : ""}>1 tema + 1 test</option>
            </select>
          </label>
          <label>Minutos al día (si eliges modo minutos)
            <input type="number" id="set-goal-minutes" min="5" max="180" step="5" value="${esc(String(gSettings.goalMinutes))}">
          </label>
          <div class="inline-actions">
            <button type="button" class="btn primary" id="btn-save-gamification">Guardar preferencias de gamificación</button>
            <span id="gamification-message" class="form-message" role="status" aria-live="polite" hidden></span>
          </div>
        </div>
      </section>

      <section class="card" id="accessibility-card">
        <h2>Accesibilidad visual</h2>
        <p class="muted small">Opciones pensadas para estudiar con más comodidad en pantalla grande, móvil o con baja visión. Se guardan en este dispositivo.</p>
        <div class="form-stack">
          <label class="checkbox-row"><input type="checkbox" id="set-large-text" ${a11yPrefs.largeText ? "checked" : ""}> <span>Texto más grande</span></label>
          <label class="checkbox-row"><input type="checkbox" id="set-high-contrast" ${a11yPrefs.highContrast ? "checked" : ""}> <span>Alto contraste</span></label>
          <div class="inline-actions"><button type="button" class="btn secondary" id="btn-save-accessibility">Aplicar accesibilidad</button><span id="accessibility-message" class="form-message" role="status" hidden></span></div>
        </div>
      </section>

      <section class="card" id="audio-settings-card">
        <h2>Voz y Audio-repaso</h2>
        <p class="muted small">El Audio-repaso usa por defecto la voz neuronal online gratuita de Microsoft Edge (la primera vez necesita internet; después el audio queda guardado en caché local). Si falla, se usa automáticamente el siguiente nivel (Piper offline si está instalado o la voz del navegador). Aquí puedes borrar la caché; para cambiar motor, voz, velocidad, tono y pausa entra en <a href="#/flashcards/audio">Audio-repaso</a>.</p>
        <p class="muted small">Motor actual: <strong>${esc(audioEngineLabel(audioStatus.settings && audioStatus.settings.engine))}</strong> · Caché local: <span id="settings-audio-cache-info">${esc(String(Number(audioStatus.cache && audioStatus.cache.count) || 0))} archivos (${esc(friendlyBytes(audioStatus.cache && audioStatus.cache.bytes))})</span></p>
        <div class="inline-actions">
          <a class="btn secondary small" href="#/flashcards/audio">Configurar voz y probar</a>
          <button type="button" class="btn secondary small" id="btn-settings-clear-audio-cache">Limpiar caché de audio</button>
        </div>
        <div id="settings-audio-cache-message" class="form-message" role="status" aria-live="polite" hidden></div>
      </section>

      <section class="card danger-zone">
        <h2>Reiniciar progreso</h2>
        <p class="muted">Borra los temas marcados como estudiados, los intentos de test, las estadísticas, las preguntas programadas para repaso, el plan y el historial del Profe IA. Conserva el contenido y tus ajustes. No borra las copias de seguridad de <code>data/backups/</code>.</p>
        <button type="button" class="btn danger" id="btn-reset-progress">Reiniciar todo el progreso</button>
        <div id="reset-message" class="form-message" hidden></div>
      </section>

      <section class="card" id="security-privacy-card">
        <h2>Seguridad y privacidad</h2>
        <ul>
          <li><strong>Clave de API:</strong> nunca se guarda en texto plano en <code>data/opo.db</code> (ni en la base de cada perfil). Se cifra con AES-256-GCM usando una clave derivada del identificador del equipo y de un archivo local protegido (permisos 600 en la carpeta de configuración del usuario). Solo se descifra en memoria y se envía al proveedor elegido cuando usas el Profe IA.</li>
          <li><strong>No se muestra nunca completa:</strong> el campo está enmascarado y los registros de errores/consola no incluyen la clave.</li>
          <li><strong>Copias y exportación:</strong> las copias automáticas diarias y las exportaciones <strong>no incluyen la clave de API por defecto</strong>. Solo se incluye si marcas expresamente «Incluir clave de API en la copia» al exportar (y se incluye cifrada). Al importar una copia sin clave se conserva tu clave local.</li>
          <li><strong>Copia para compartir:</strong> el ZIP «compartir app» excluye siempre <code>data/</code> (progreso, backups, caché de audio y claves), <code>.git</code>, <code>bin/</code>, <code>odd/</code>, incidencias personales y archivos de clave; la otra persona empieza con una base de datos limpia y sin rutas ni datos del equipo.</li>
          <li><strong>Sin rutas del equipo:</strong> la interfaz y las APIs no muestran rutas absolutas de Windows, WSL ni Ubuntu.</li>
          <li><strong>Modo invitado:</strong> usa una base de datos temporal sin clave de API y con el Profe IA desactivado; no toca tu progreso real. Se abre con <code>./iniciar-invitado.sh</code> o <code>abrir-invitado-windows.bat</code>.</li>
          <li><strong>Red:</strong> el servidor escucha solo en <code>127.0.0.1</code> (este ordenador) por defecto. Si se activa acceso LAN (<code>OPO_LAN=1 ./iniciar.sh</code>), la app muestra un aviso muy visible: <strong>no hay autenticación</strong>, cualquiera con la URL puede entrar y modificar el progreso; el Profe IA se desactiva y las copias no pueden incluir la clave. No expongas la app con un túnel sin protección.</li>
          <li><strong>Contenido:</strong> el texto de temas, preguntas, leyes y notas se escapa al mostrarse en pantalla; no se interpreta HTML ni scripts.</li>
          <li>La aplicación no tiene inicio de sesión, no envía telemetría y no usa servicios externos para estudiar. Todo el progreso se guarda en SQLite local dentro de <code>data/</code>.</li>
        </ul>
      </section>
    `);

    const backupMessage = document.getElementById("backup-message");
    function showBackupMessage(type, text) {
      if (!backupMessage) return;
      backupMessage.hidden = false;
      backupMessage.className = "form-message " + type;
      backupMessage.textContent = text;
    }
    if (appState.backupFlash) {
      showBackupMessage(appState.backupFlash.type, appState.backupFlash.text);
      appState.backupFlash = null;
    }

    async function exportBackup(format) {
      const includeKeyBox = document.getElementById("backup-include-key");
      const includeKey = Boolean(includeKeyBox && includeKeyBox.checked);
      if (includeKey) {
        const ok = window.confirm(
          "Vas a exportar una copia que incluye tu clave de API (cifrada). Guarda el archivo en un lugar seguro y no lo compartas. ¿Continuar?",
        );
        if (!ok) return;
      }
      showBackupMessage("info", "Preparando la exportación…");
      try {
        const res = await fetch(
          `/api/backup/export?format=${encodeURIComponent(format)}${includeKey ? "&include_key=1" : ""}`,
        );
        if (!res.ok) {
          let detail = `Error ${res.status}`;
          try {
            const data = await res.json();
            detail = data.detail || data.error || detail;
          } catch (_error) {
            // sin detalle JSON
          }
          throw new Error(detail);
        }
        const blob = await res.blob();
        const disposition = res.headers.get("content-disposition") || "";
        const match = disposition.match(/filename="?([^";]+)"?/i);
        const filename = match ? match[1] : `opo-progreso-${todayLocalIso()}.${format}`;
        downloadBlob(blob, filename);
        if (token === appState.routeToken) showBackupMessage("ok", `Progreso exportado como ${filename}.`);
      } catch (error) {
        if (token === appState.routeToken) {
          showBackupMessage("error", "No se pudo exportar el progreso: " + (error.message || "error desconocido"));
        }
      }
    }

    const exportJsonBtn = document.getElementById("btn-backup-export-json");
    if (exportJsonBtn) {
      exportJsonBtn.addEventListener("click", function () {
        exportBackup("json");
      });
    }
    const exportDbBtn = document.getElementById("btn-backup-export-db");
    if (exportDbBtn) {
      exportDbBtn.addEventListener("click", function () {
        exportBackup("db");
      });
    }
    const shareAppBtn = document.getElementById("btn-backup-share");
    if (shareAppBtn) {
      shareAppBtn.addEventListener("click", async function () {
        showBackupMessage("info", "Preparando el ZIP para compartir (sin datos personales)…");
        shareAppBtn.disabled = true;
        try {
          const res = await fetch("/api/backup/share");
          if (!res.ok) {
            let detail = `Error ${res.status}`;
            try {
              const data = await res.json();
              detail = data.detail || data.error || detail;
            } catch (_error) {
              // sin detalle
            }
            throw new Error(detail);
          }
          const blob = await res.blob();
          downloadBlob(blob, "opo-estudia-para-compartir.zip");
          if (token === appState.routeToken) {
            showBackupMessage(
              "ok",
              "ZIP para compartir descargado. Incluye la app y el contenido, pero NO tu carpeta data/ ni tus claves o progreso.",
            );
          }
        } catch (error) {
          if (token === appState.routeToken) {
            showBackupMessage("error", "No se pudo crear el ZIP para compartir: " + (error.message || "error"));
          }
        } finally {
          shareAppBtn.disabled = false;
        }
      });
    }
    const importInput = document.getElementById("backup-import-input");
    if (importInput) {
      importInput.addEventListener("change", async function () {
        const file = importInput.files && importInput.files[0];
        if (!file) return;
        const lowerName = String(file.name || "").toLowerCase();
        const format = lowerName.endsWith(".json") ? "json" : lowerName.endsWith(".db") ? "db" : "";
        if (!format) {
          showBackupMessage("error", "Formato no compatible. Elige un archivo .json o .db.");
          importInput.value = "";
          return;
        }
        const confirmed = window.confirm(
          `¿Importar "${file.name}"? Se reemplazará tu progreso actual. Antes se guardará una copia de seguridad automática y el contenido de estudio no se toca.`,
        );
        if (!confirmed) {
          importInput.value = "";
          return;
        }
        showBackupMessage("info", "Importando progreso…");
        try {
          let res;
          if (format === "json") {
            const text = await file.text();
            let parsed;
            try {
              parsed = JSON.parse(text);
            } catch (_error) {
              throw new Error("El archivo no es un JSON válido.");
            }
            res = await fetch("/api/backup/import?format=json", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(parsed),
            });
          } else {
            const bytes = await file.arrayBuffer();
            res = await fetch("/api/backup/import?format=db", {
              method: "POST",
              headers: { "content-type": "application/octet-stream" },
              body: bytes,
            });
          }
          let data = null;
          try {
            data = await res.json();
          } catch (_error) {
            data = null;
          }
          if (!res.ok) throw new Error((data && (data.detail || data.error)) || `Error ${res.status}`);
          if (token !== appState.routeToken) return;
          const resumen = data && data.resumen ? formatImportResumen(data.resumen) : "sin detalle";
          const backupPath = data && data.backup_seguridad ? data.backup_seguridad : "no disponible";
          appState.backupFlash = {
            type: "ok",
            text: `Progreso importado correctamente (${resumen}). Copia de seguridad previa: ${backupPath}`,
          };
          await viewAjustes(token);
        } catch (error) {
          if (token === appState.routeToken) {
            showBackupMessage("error", "No se pudo importar el progreso: " + (error.message || "error desconocido"));
          }
        } finally {
          importInput.value = "";
        }
      });
    }

    if (ai.disabled) {
      document
        .querySelectorAll("#ai-settings-card input, #ai-settings-card select, #ai-settings-card textarea, #ai-settings-card button")
        .forEach(function (el) {
          el.disabled = true;
        });
    }

    const settingsClearAudioBtn = document.getElementById("btn-settings-clear-audio-cache");
    const settingsAudioMessage = document.getElementById("settings-audio-cache-message");
    if (settingsClearAudioBtn) {
      settingsClearAudioBtn.addEventListener("click", async function () {
        if (!window.confirm("¿Quieres borrar la caché local de audio? Se volverá a generar cuando la necesites.")) return;
        settingsClearAudioBtn.disabled = true;
        try {
          const res = await api("/api/tts/cache/clear", { method: "POST", body: {} });
          if (token !== appState.routeToken) return;
          if (settingsAudioMessage) {
            settingsAudioMessage.hidden = false;
            settingsAudioMessage.className = "form-message ok";
            settingsAudioMessage.textContent = `Caché de audio borrada (${Number(res.removed) || 0} archivos, ${friendlyBytes(res.bytes)}).`;
          }
          const info = document.getElementById("settings-audio-cache-info");
          if (info) info.textContent = `0 archivos (${friendlyBytes(0)})`;
        } catch (error) {
          if (settingsAudioMessage) {
            settingsAudioMessage.hidden = false;
            settingsAudioMessage.className = "form-message error";
            settingsAudioMessage.textContent = "No se pudo borrar la caché de audio: " + (error.message || "error");
          }
        } finally {
          settingsClearAudioBtn.disabled = false;
        }
      });
    }

    const providerSelect = document.getElementById("set-provider");
    const keyInput = document.getElementById("set-api-key");
    const modelSelect = document.getElementById("set-model");
    const baseUrlInput = document.getElementById("set-base-url");
    const baseUrlLabel = document.getElementById("base-url-label");
    const aiMessage = document.getElementById("ai-message");
    const settingsMessage = document.getElementById("settings-message");
    const loadModelsBtn = document.getElementById("btn-load-models");
    const testAiBtn = document.getElementById("btn-test-ai");
    const systemPromptInput = document.getElementById("set-system-prompt");
    const toggleKeyBtn = document.getElementById("btn-toggle-api-key");
    const resetPromptBtn = document.getElementById("btn-reset-system-prompt");
    const defaultTutorPrompt = ai.default_system_prompt || ai.system_prompt || "";

    providerSelect.addEventListener("change", function () {
      baseUrlLabel.classList.toggle("hidden", providerSelect.value !== "openai");
    });

    if (toggleKeyBtn) {
      toggleKeyBtn.addEventListener("click", function () {
        const visible = keyInput.type === "text";
        keyInput.type = visible ? "password" : "text";
        toggleKeyBtn.textContent = visible ? "Mostrar" : "Ocultar";
        toggleKeyBtn.setAttribute("aria-label", visible ? "Mostrar clave de API" : "Ocultar clave de API");
      });
    }
    if (resetPromptBtn) {
      resetPromptBtn.addEventListener("click", function () {
        if (!systemPromptInput) return;
        systemPromptInput.value = defaultTutorPrompt;
        systemPromptInput.focus();
        showAiMessage("info", "Instrucción recomendada restaurada en el campo. Pulsa «Guardar ajustes» para guardarla.");
      });
    }

    function showAiMessage(type, text) {
      aiMessage.hidden = false;
      aiMessage.className = "form-message " + type;
      aiMessage.textContent = text;
    }

    async function fetchModels() {
      const provider = providerSelect.value;
      if (provider === "none") {
        showAiMessage("error", "Elige Gemini o un proveedor OpenAI-compatible para ver los modelos.");
        return null;
      }
      showAiMessage("info", "Consultando modelos disponibles…");
      try {
        const data = await api("/api/ai/models", {
          method: "POST",
          body: {
            provider,
            api_key: keyInput.value.trim(),
            base_url: baseUrlInput.value.trim(),
          },
        });
        if (token !== appState.routeToken) return null;
        const models = Array.isArray(data.models) ? data.models : [];
        if (models.length === 0) {
          showAiMessage("warn", "El proveedor no devolvió modelos compatibles.");
          return models;
        }
        const previous = modelSelect.value;
        modelSelect.innerHTML = models
          .map(function (m) {
            return `<option value="${esc(m.id)}">${esc(m.label || m.id)}${m.label && m.label !== m.id ? ` (${esc(m.id)})` : ""}</option>`;
          })
          .join("");
        if (models.some(function (m) { return m.id === previous; })) modelSelect.value = previous;
        showAiMessage("ok", `Conexión correcta. Se han encontrado ${models.length} modelos.`);
        return models;
      } catch (error) {
        if (token !== appState.routeToken) return null;
        if (error.data && error.data.error === "no_key") {
          showAiMessage("error", "Introduce una clave de API para consultar los modelos.");
        } else {
          showAiMessage("error", "No se pudo conectar: " + (error.data?.detail || error.message));
        }
        return null;
      }
    }

    loadModelsBtn.addEventListener("click", fetchModels);

    async function testConnection() {
      const provider = providerSelect.value;
      if (provider === "none") {
        showAiMessage("error", "Elige Gemini o un proveedor OpenAI-compatible antes de probar la conexión.");
        return;
      }
      const originalText = testAiBtn.textContent;
      testAiBtn.disabled = true;
      testAiBtn.textContent = "Probando…";
      showAiMessage("info", "Haciendo una consulta breve de prueba al proveedor de IA…");
      try {
        const data = await api("/api/ai/test", {
          method: "POST",
          body: {
            provider,
            api_key: keyInput.value.trim(),
            model: modelSelect.value,
            base_url: baseUrlInput.value.trim(),
          },
        });
        if (token !== appState.routeToken) return;
        showAiMessage("ok", data.detail || "Conexión correcta con el proveedor de IA.");
      } catch (error) {
        if (token !== appState.routeToken) return;
        const detail =
          (error.data && (error.data.detail || error.data.raw_detail)) ||
          error.message ||
          "No se pudo probar la conexión.";
        showAiMessage("error", "No se pudo conectar: " + detail + " Puedes revisar la solución de problemas en el tutorial del Profe IA.");
      } finally {
        testAiBtn.disabled = false;
        testAiBtn.textContent = originalText;
      }
    }
    testAiBtn.addEventListener("click", testConnection);

    document.getElementById("settings-form").addEventListener("submit", async function (event) {
      event.preventDefault();
      settingsMessage.hidden = true;
      const saveBtn = document.getElementById("btn-save-settings");
      saveBtn.disabled = true;
      const provider = providerSelect.value;
      const aiPayload = {
        provider,
        model: modelSelect.value || ai.model,
      };
      if (baseUrlInput.value.trim()) aiPayload.base_url = baseUrlInput.value.trim();
      if (provider !== "none" && keyInput.value.trim()) aiPayload.api_key = keyInput.value.trim();
      if (systemPromptInput) aiPayload.system_prompt = systemPromptInput.value.trim();
      const body = {
        profile: { name: document.getElementById("set-name").value.trim() },
        exam_date: document.getElementById("set-exam-date").value || null,
        ai: aiPayload,
      };
      try {
        const result = await api("/api/settings", { method: "POST", body });
        if (token !== appState.routeToken) return;
        settingsMessage.hidden = false;
        settingsMessage.className = "form-message ok";
        settingsMessage.textContent = result.ai_configured
          ? "Ajustes guardados. El Profe IA está configurado."
          : "Ajustes guardados. El Profe IA no está configurado.";
        keyInput.value = "";
        keyInput.placeholder = result.ai_configured
          ? "Hay una clave guardada; déjala en blanco para conservarla"
          : "Pega aquí tu clave de API";
        document.getElementById("ai-current-status").textContent = result.ai_configured
          ? "Profe IA configurado"
          : "Profe IA sin configurar";
      } catch (error) {
        settingsMessage.hidden = false;
        settingsMessage.className = "form-message error";
        settingsMessage.textContent = "No se pudieron guardar los ajustes: " + error.message;
      } finally {
        saveBtn.disabled = false;
      }
    });

    const gamificationSaveBtn = document.getElementById("btn-save-gamification");
    const gamificationMessage = document.getElementById("gamification-message");
    if (gamificationSaveBtn) {
      gamificationSaveBtn.addEventListener("click", async function () {
        gamificationSaveBtn.disabled = true;
        if (gamificationMessage) gamificationMessage.hidden = true;
        const payload = {
          focusMode: Boolean(document.getElementById("set-focus-mode") && document.getElementById("set-focus-mode").checked),
          animations: Boolean(document.getElementById("set-gam-animations") && document.getElementById("set-gam-animations").checked),
          sounds: Boolean(document.getElementById("set-gam-sounds") && document.getElementById("set-gam-sounds").checked),
          goalMode: document.getElementById("set-goal-mode") ? document.getElementById("set-goal-mode").value : "minutes",
          goalMinutes: Number(document.getElementById("set-goal-minutes") ? document.getElementById("set-goal-minutes").value : 20),
        };
        try {
          const result = await api("/api/gamification/settings", { method: "POST", body: payload });
          if (token !== appState.routeToken) return;
          const savedSettings = result.gamification && result.gamification.settings;
          appState.gamificationSummary = result.gamification || null;
          applyGamificationChrome(savedSettings);
          if (gamificationMessage) {
            gamificationMessage.hidden = false;
            gamificationMessage.className = "form-message ok";
            gamificationMessage.textContent = payload.focusMode
              ? "Preferencias guardadas. Modo concentración activado."
              : "Preferencias de gamificación guardadas.";
          }
        } catch (error) {
          if (gamificationMessage) {
            gamificationMessage.hidden = false;
            gamificationMessage.className = "form-message error";
            gamificationMessage.textContent = "No se pudieron guardar: " + (error.message || "error");
          }
        } finally {
          gamificationSaveBtn.disabled = false;
        }
      });
    }

    const saveAccessibilityBtn = document.getElementById("btn-save-accessibility");
    if (saveAccessibilityBtn) {
      saveAccessibilityBtn.addEventListener("click", function () {
        saveAccessibilityPrefs({
          largeText: Boolean(document.getElementById("set-large-text") && document.getElementById("set-large-text").checked),
          highContrast: Boolean(document.getElementById("set-high-contrast") && document.getElementById("set-high-contrast").checked),
        });
        const msg = document.getElementById("accessibility-message");
        if (msg) {
          msg.hidden = false;
          msg.className = "form-message ok";
          msg.textContent = "Accesibilidad aplicada.";
        }
      });
    }

    const resetBtn = document.getElementById("btn-reset-progress");
    const resetMessage = document.getElementById("reset-message");
    resetBtn.addEventListener("click", async function () {
      if (!window.confirm("¿Seguro que quieres borrar todo tu progreso? Esta acción no se puede deshacer.")) return;
      resetBtn.disabled = true;
      try {
        await api("/api/reset-progress", { method: "POST", body: {} });
        if (token !== appState.routeToken) return;
        resetMessage.hidden = false;
        resetMessage.className = "form-message ok";
        resetMessage.textContent = "Progreso reiniciado. Puedes empezar de nuevo cuando quieras.";
      } catch (error) {
        resetMessage.hidden = false;
        resetMessage.className = "form-message error";
        resetMessage.textContent = "No se pudo reiniciar el progreso: " + error.message;
      } finally {
        resetBtn.disabled = false;
      }
    });
  }

  // ---------- Mis Fallos ----------
  const FALLO_MOTIVOS = [
    { value: "no_lo_sabia", label: "No lo sabía" },
    { value: "lo_confundi", label: "Lo confundí" },
    { value: "lei_mal", label: "Leí mal" },
    { value: "dude_entre_dos", label: "Dudé entre dos" },
  ];

  function falloMotivoLabel(value) {
    if (!value) return "Sin clasificar";
    const found = FALLO_MOTIVOS.find(function (m) {
      return m.value === value;
    });
    return found ? found.label : String(value);
  }

  function falloModoLabel(mode) {
    return (
      {
        topic: "Test por tema",
        block: "Test por bloque",
        exam: "Simulacro",
        exam60: "Simulacro",
        official: "Examen oficial",
        review: "Repaso espaciado",
        fallos: "Mis Fallos",
        arcade_blitz: "Reto 60 segundos",
        arcade_legal: "Cazar el error legal",
        arcade_truefalse: "Verdadero / Falso",
        arcade_order: "Ordenar pasos",
        question_of_day: "Pregunta del día",
      }[mode] || String(mode)
    );
  }

  function buildFallosParams(filters) {
    const params = new URLSearchParams();
    ["topic", "motivo", "frecuencia", "origen", "estado", "desde", "hasta", "q", "articulo"].forEach(function (key) {
      const value = filters[key];
      if (value !== undefined && value !== null && String(value).trim() !== "") params.set(key, String(value).trim());
    });
    return params;
  }

  async function viewFallos(token, query) {
    setMain('<div class="loading">Cargando Mis Fallos…</div>');
    const filters = {
      topic: query.topic || "",
      motivo: query.motivo || "",
      frecuencia: query.frecuencia || "",
      origen: query.origen || "",
      estado: query.estado || "",
      desde: query.desde || "",
      hasta: query.hasta || "",
      q: query.q || "",
      articulo: query.articulo || "",
    };
    const params = buildFallosParams(filters);
    let data;
    let topics = [];
    try {
      const fallosResults = await Promise.all([
        api(`/api/fallos${params.toString() ? "?" + params.toString() : ""}`),
        api("/api/topics").catch(function () {
          return [];
        }),
      ]);
      data = fallosResults[0];
      topics = Array.isArray(fallosResults[1]) ? fallosResults[1] : [];
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudo cargar Mis Fallos",
          error.message || "Ha ocurrido un error al consultar el cuaderno de fallos.",
          '<a class="btn secondary" href="#/fallos">Reintentar</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;
    const items = Array.isArray(data.items) ? data.items : [];
    const weakPoints = Array.isArray(data.weak_points) ? data.weak_points : [];
    const stats = data.stats || {};
    const porMotivo = stats.por_motivo || {};
    const totalFiltered = Number(data.total) || items.length;
    const hasAnyFallo = Number(stats.total_fallos) > 0;
    const poolQuery = params.toString();
    const withPoolQuery = function (base) {
      return poolQuery ? `${base}?${poolQuery}` : base;
    };

    const falloTopicIds = topics
      .map(function (t) { return Number(t && t.id); })
      .filter(function (n) { return Number.isFinite(n); })
      .sort(function (a, b) { return a - b; });
    const falloTopicList = falloTopicIds.length ? falloTopicIds : Array.from({ length: 20 }, function (_v, i) { return i + 1; });
    const topicOptions = ['<option value="">Todos los temas</option>']
      .concat(
        falloTopicList.map(function (n) {
          return `<option value="${n}" ${String(filters.topic) === String(n) ? "selected" : ""}>Tema ${n}</option>`;
        }),
      )
      .join("");
    const motivoFilterOptions = [
      ["", "Todos los motivos"],
      ["sin_clasificar", "Sin clasificar"],
      ...FALLO_MOTIVOS.map(function (m) {
        return [m.value, m.label];
      }),
    ]
      .map(function (pair) {
        return `<option value="${pair[0]}" ${filters.motivo === pair[0] ? "selected" : ""}>${esc(pair[1])}</option>`;
      })
      .join("");
    const frecuenciaOptions = [
      ["", "Cualquier frecuencia"],
      ["1", "1 vez"],
      ["2", "2 veces"],
      ["3plus", "3 o más veces"],
      ["repetidos", "Repetidos (2 o más)"],
    ]
      .map(function (pair) {
        return `<option value="${pair[0]}" ${filters.frecuencia === pair[0] ? "selected" : ""}>${esc(pair[1])}</option>`;
      })
      .join("");
    const origenOptions = [
      ["", "Todos los orígenes"],
      ["ia", "Práctica IA"],
      ["oficial", "Oficial"],
    ]
      .map(function (pair) {
        return `<option value="${pair[0]}" ${filters.origen === pair[0] ? "selected" : ""}>${esc(pair[1])}</option>`;
      })
      .join("");
    const estadoOptions = [
      ["", "Todos los estados"],
      ["pendientes", "Pendientes"],
      ["recuperados", "Recuperados"],
    ]
      .map(function (pair) {
        return `<option value="${pair[0]}" ${filters.estado === pair[0] ? "selected" : ""}>${esc(pair[1])}</option>`;
      })
      .join("");

    const statCards = [
      ["Fallos distintos", stats.total_fallos || 0],
      ["Intentos fallados", stats.total_eventos || 0],
      ["Recuperados", stats.recuperados || 0],
      ["Fallos repetidos", stats.fallos_repetidos || 0],
      ["Repetidos ya aciertas", stats.repetidos_recuperados || 0],
    ]
      .map(function (pair) {
        return `<article class="stat-card"><p class="stat-label">${esc(pair[0])}</p><p class="stat-value">${esc(String(pair[1]))}</p></article>`;
      })
      .join("");

    const motivoKeys = [
      "sin_clasificar",
      "no_lo_sabia",
      "lo_confundi",
      "lei_mal",
      "dude_entre_dos",
    ];
    const motivoStatsHtml = motivoKeys
      .map(function (key) {
        const label = key === "sin_clasificar" ? "Sin clasificar" : falloMotivoLabel(key);
        return `<span class="motivo-stat"><span class="badge neutral">${esc(label)}</span> <strong>${esc(String(porMotivo[key] || 0))}</strong></span>`;
      })
      .join("");

    const cardsHtml = items.length
      ? items
          .map(function (item) {
            const options = Array.isArray(item.options) ? item.options : [];
            const failDates = Array.isArray(item.fail_dates) ? item.fail_dates : [];
            const modos = Array.isArray(item.modos) ? item.modos : [];
            const answerIdx = typeof item.answer === "number" ? item.answer : -1;
            const correctText =
              answerIdx >= 0 && options[answerIdx] !== undefined
                ? `${String.fromCharCode(65 + answerIdx)}. ${options[answerIdx]}`
                : "Respuesta no disponible";
            const optionsHtml = options
              .map(function (opt, idx) {
                const isCorrect = idx === answerIdx;
                return `<li class="${isCorrect ? "correct" : ""}"><span class="option-letter">${String.fromCharCode(65 + idx)}</span><span>${esc(opt)}${isCorrect ? ' <span class="tag">Correcta</span>' : ""}</span></li>`;
              })
              .join("");
            const motivoOptions = [`<option value="">Sin clasificar</option>`]
              .concat(
                FALLO_MOTIVOS.map(function (m) {
                  return `<option value="${m.value}" ${item.motivo === m.value ? "selected" : ""}>${esc(m.label)}</option>`;
                }),
              )
              .join("");
            const modosHtml = modos
              .map(function (mode) {
                return `<span class="chip chip-static">${esc(falloModoLabel(mode))}</span>`;
              })
              .join("");
            const datesHtml =
              failDates.length > 1
                ? `<details class="fallo-dates"><summary class="muted small">${failDates.length} fallos registrados</summary><ul>${failDates
                    .map(function (d) {
                      return `<li class="muted small">${esc(fmtDateTime(d))}</li>`;
                    })
                    .join("")}</ul></details>`
                : "";
            return `<article class="card fallo-card ${item.recovered ? "is-recovered" : "is-pending"}" data-fallo-card data-qid="${esc(item.id)}">
              <header class="fallo-head">
                <div class="fallo-badges">
                  ${origenBadge(item.origen)}
                  ${item.topic ? `<span class="badge neutral">Tema ${esc(item.topic)}</span>` : ""}
                  <span class="badge bad">${esc(String(item.fail_count || 0))} ${Number(item.fail_count) === 1 ? "fallo" : "fallos"}</span>
                  ${
                    item.recovered
                      ? '<span class="badge ok">Recuperado · Ya la aciertas</span>'
                      : '<span class="badge neutral">Pendiente</span>'
                  }
                </div>
                <div class="inline-actions">
                  ${reportButtonHtml("pregunta", item.id, item.question)}
                  <button type="button" class="btn ghost small" data-fallo-reveal aria-expanded="false">Mostrar respuesta</button>
                </div>
              </header>
              <h3 class="fallo-question">${esc(item.question)}</h3>
              <p class="muted small">Último fallo: ${esc(fmtDateTime(item.last_failed_at))}${
                item.recovered && item.recovered_at ? ` · Recuperada: ${esc(fmtDateTime(item.recovered_at))}` : ""
              }${item.correct_since_last_fail ? ` · Aciertos seguidos: ${esc(String(item.correct_since_last_fail))}` : ""}</p>
              <div class="fallo-meta-row">
                ${modosHtml ? `<div class="fallo-modos"><span class="muted small">Modos:</span> <div class="chip-list">${modosHtml}</div></div>` : ""}
                ${datesHtml}
              </div>
              <div class="fallo-reveal" hidden>
                <p><strong>Respuesta correcta:</strong> ${esc(correctText)}</p>
                ${optionsHtml ? `<ul class="fallo-options">${optionsHtml}</ul>` : ""}
                ${
                  item.explanation
                    ? `<div class="explanation"><strong>Explicación:</strong> ${esc(item.explanation)}</div>`
                    : '<p class="muted small">Sin explicación disponible.</p>'
                }
              </div>
              <div class="fallo-edit">
                <label>Motivo del fallo
                  <select data-fallo-motivo>${motivoOptions}</select>
                </label>
                <label>Nota personal
                  <textarea data-fallo-nota rows="2" maxlength="2000" placeholder="Ej.: Repasar plazos y plazos de alegaciones…">${esc(item.nota || "")}</textarea>
                </label>
                <span class="fallo-save-status muted small" data-fallo-status aria-live="polite"></span>
              </div>
            </article>`;
          })
          .join("")
      : "";

    setMain(`
      <div class="page-head">
        <div>
          <p class="eyebrow">Mis Fallos</p>
          <h1>Cuaderno global de errores</h1>
          <p class="muted">Aquí se reúnen todos tus fallos en los tests por tema, por bloque, simulacros y exámenes oficiales. Se alimenta automáticamente de los intentos guardados.</p>
        </div>
        <a class="btn secondary" href="#/tests">Volver a Tests</a>
      </div>

      <section class="stat-grid fallos-stats">
        ${statCards}
      </section>

      ${
        filters.articulo
          ? `<div class="notice"><strong>Filtrado por artículo o plazo:</strong> ${esc(filters.articulo)} · <a href="#/fallos">Quitar filtro</a></div>`
          : ""
      }

      ${
        weakPoints.length
          ? `<section class="card weak-points-card">
              <div class="card-header"><h2>Artículos y plazos que más fallas</h2><span class="badge neutral">${weakPoints.length} puntos débiles</span></div>
              <p class="muted small">Calculado con tus fallos guardados. Pulsa uno para filtrar Mis Fallos y practicar solo esas preguntas.</p>
              <div class="weak-points-list">${weakPoints
                .map(function (w) {
                  return `<a class="weak-point-chip" href="#/fallos?articulo=${encodeURIComponent(w.articulo)}" title="${esc(String(w.fallos))} fallos · ${esc(String(w.preguntas))} preguntas · ${esc(String(w.pendientes))} pendientes"><strong>${esc(w.articulo)}</strong><span>${esc(String(w.fallos))} fallos · ${esc(String(w.preguntas))} preg.</span></a>`;
                })
                .join("")}</div>
            </section>`
          : ""
      }

      <section class="card fallos-motivos-card">
        <div class="card-header"><h2>Reparto por motivo</h2><span class="muted small">Clasifica tus fallos para detectar patrones</span></div>
        <div class="fallos-motivos">${motivoStatsHtml}</div>
      </section>

      <section class="card">
        <h2>Filtros</h2>
        <form id="fallos-filters" class="fallos-filters">
          <label>Tema
            <select id="fallos-topic" name="topic">${topicOptions}</select>
          </label>
          <label>Motivo
            <select id="fallos-motivo" name="motivo">${motivoFilterOptions}</select>
          </label>
          <label>Frecuencia
            <select id="fallos-frecuencia" name="frecuencia">${frecuenciaOptions}</select>
          </label>
          <label>Origen
            <select id="fallos-origen" name="origen">${origenOptions}</select>
          </label>
          <label>Estado
            <select id="fallos-estado" name="estado">${estadoOptions}</select>
          </label>
          <label>Desde
            <input type="date" id="fallos-desde" name="desde" value="${esc(filters.desde)}">
          </label>
          <label>Hasta
            <input type="date" id="fallos-hasta" name="hasta" value="${esc(filters.hasta)}">
          </label>
          <label class="fallos-filter-search">Texto a buscar
            <input type="search" id="fallos-q" name="q" value="${esc(filters.q)}" placeholder="Enunciado o id de pregunta…">
          </label>
          <div class="fallos-filter-actions">
            <button type="submit" class="btn primary">Aplicar filtros</button>
            <a class="btn ghost" href="#/fallos">Limpiar filtros</a>
          </div>
        </form>
      </section>

      <section class="card fallos-test-card">
        <div class="card-header">
          <h2>Practicar con mis fallos</h2>
          <span class="muted small">${esc(String(totalFiltered))} ${totalFiltered === 1 ? "fallo coincide" : "fallos coinciden"} con los filtros</span>
        </div>
        ${
          items.length > 0
            ? `<p class="muted small">Se usan las preguntas que cumplen los filtros actuales, en modo práctica con corrección inmediata y explicación. Se muestran badges de origen en cada pregunta.</p>
              <div class="inline-actions">
                <a class="btn primary" href="${withPoolQuery("#/tests/fallos")}">Test solo de mis fallos (${esc(String(totalFiltered))})</a>
                <a class="btn secondary" href="${withPoolQuery("#/tests/fallos-quick")}">Repaso rápido de 10 fallos</a>
              </div>`
            : `<p class="muted">${
                hasAnyFallo
                  ? "No hay fallos que coincidan con los filtros actuales. Prueba a quitar algún filtro o pulsa «Limpiar filtros»."
                  : "Todavía no tienes fallos registrados. Haz tests en la sección Tests: cada respuesta incorrecta se guardará aquí automáticamente."
              }</p>
              <div class="inline-actions">
                <a class="btn secondary" href="#/tests">Ir a Tests</a>
                ${hasAnyFallo ? '<a class="btn ghost" href="#/fallos">Limpiar filtros</a>' : ""}
              </div>`
        }
      </section>

      ${
        items.length > 0
          ? `<section class="fallos-list-section">
              <h2>Preguntas falladas (${esc(String(totalFiltered))})</h2>
              <div class="fallos-list">${cardsHtml}</div>
            </section>`
          : ""
      }
    `);

    const form = document.getElementById("fallos-filters");
    if (form) {
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        const nextFilters = {
          topic: document.getElementById("fallos-topic").value,
          motivo: document.getElementById("fallos-motivo").value,
          frecuencia: document.getElementById("fallos-frecuencia").value,
          origen: document.getElementById("fallos-origen").value,
          estado: document.getElementById("fallos-estado").value,
          desde: document.getElementById("fallos-desde").value,
          hasta: document.getElementById("fallos-hasta").value,
          q: document.getElementById("fallos-q").value,
        };
        const nextParams = buildFallosParams(nextFilters);
        const qs = nextParams.toString();
        location.hash = `#/fallos${qs ? "?" + qs : ""}`;
      });
    }

    const savedNotas = new Map();
    items.forEach(function (item) {
      savedNotas.set(item.id, item.nota || "");
    });
    const saveQueues = new Map();

    function saveFallo(qid, patch, statusEl) {
      statusEl.textContent = "Guardando…";
      statusEl.className = "fallo-save-status muted small";
      const previous = saveQueues.get(qid) || Promise.resolve();
      const next = previous
        .catch(function () {})
        .then(function () {
          return api(`/api/fallos/${encodeURIComponent(qid)}`, { method: "PUT", body: patch });
        })
        .then(function () {
          statusEl.textContent = "Guardado";
          statusEl.className = "fallo-save-status ok small";
          return true;
        })
        .catch(function (error) {
          statusEl.textContent = "No se pudo guardar: " + (error.message || "error");
          statusEl.className = "fallo-save-status bad small";
          return false;
        });
      saveQueues.set(qid, next);
      return next;
    }

    main.querySelectorAll("[data-fallo-card]").forEach(function (card) {
      const qid = card.getAttribute("data-qid");
      const statusEl = card.querySelector("[data-fallo-status]");
      const motivoSelect = card.querySelector("[data-fallo-motivo]");
      const notaInput = card.querySelector("[data-fallo-nota]");
      const revealBtn = card.querySelector("[data-fallo-reveal]");
      const revealBox = card.querySelector(".fallo-reveal");

      if (revealBtn && revealBox) {
        revealBtn.addEventListener("click", function () {
          const willShow = revealBox.hidden;
          revealBox.hidden = !willShow;
          revealBtn.setAttribute("aria-expanded", willShow ? "true" : "false");
          revealBtn.textContent = willShow ? "Ocultar respuesta" : "Mostrar respuesta";
        });
      }
      if (motivoSelect) {
        motivoSelect.addEventListener("change", function () {
          saveFallo(qid, { motivo: motivoSelect.value }, statusEl);
        });
      }
      if (notaInput) {
        notaInput.addEventListener("input", function () {
          if (notaInput.value !== savedNotas.get(qid)) {
            statusEl.textContent = "Cambios sin guardar";
            statusEl.className = "fallo-save-status muted small";
          }
        });
        notaInput.addEventListener("blur", function () {
          const value = notaInput.value;
          if (value === savedNotas.get(qid)) return;
          saveFallo(qid, { nota: value }, statusEl).then(function (ok) {
            if (ok) savedNotas.set(qid, value);
          });
        });
      }
    });
  }

  // ---------- Auditoría de contenido ----------
  function incidenciaSeccionLabel(seccion) {
    return (
      {
        pregunta: "Pregunta",
        apunte: "Apunte",
        esquema: "Esquema",
        practico: "Supuesto práctico",
        simulacro: "Simulacro",
        tema: "Tema",
      }[seccion] || String(seccion || "Contenido")
    );
  }

  function articulosChipsHtml(list) {
    const items = Array.isArray(list) ? list.filter(Boolean) : [];
    if (items.length === 0) return '<span class="muted small">Sin artículos citados</span>';
    return `<div class="chip-list">${items
      .map(function (item) {
        return `<span class="chip chip-static">${esc(item)}</span>`;
      })
      .join("")}</div>`;
  }

  async function viewAuditoria(token) {
    setMain('<div class="loading">Cargando auditoría de contenido…</div>');
    let audit;
    let incidenciasData;
    try {
      const results = await Promise.all([api("/api/auditoria"), api("/api/incidencias")]);
      audit = results[0];
      incidenciasData = results[1];
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudo cargar la auditoría",
          error.message || "Ha ocurrido un error al consultar el contenido.",
          '<a class="btn secondary" href="#/auditoria">Reintentar</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;

    const stats = audit.stats || {};
    const temas = Array.isArray(audit.temas) ? audit.temas : [];
    const preguntasIa = Array.isArray(audit.preguntas_ia) ? audit.preguntas_ia : [];
    const leyes = Array.isArray(audit.leyes) ? audit.leyes : [];

    const statCards = [
      ["Temas IA", stats.temas_ia || 0, "audit-stat-temas"],
      ["Preguntas IA", stats.preguntas_ia || 0, "audit-stat-preguntas-ia"],
      ["Preguntas oficiales", stats.preguntas_oficiales || 0, "audit-stat-preguntas-oficiales"],
      ["Exámenes oficiales", stats.examenes_oficiales || 0, "audit-stat-examenes"],
      ["Leyes", stats.leyes || 0, "audit-stat-leyes"],
      ["Incidencias pendientes", stats.incidencias_pendientes || 0, "audit-stat-pendientes"],
    ]
      .map(function (entry) {
        return `<article class="stat-card"><p class="stat-label">${esc(entry[0])}</p><p class="stat-value" id="${entry[2]}">${esc(String(entry[1]))}</p></article>`;
      })
      .join("");

    const leyesHtml = leyes.length
      ? `<div class="table-wrap">
          <table class="audit-table">
            <thead>
              <tr><th>Ley</th><th>Rango</th><th>Publicación</th><th>Versión BOE</th><th>Descarga</th></tr>
            </thead>
            <tbody>
              ${leyes
                .map(function (law) {
                  const pub = fmtLawDate(law.fecha_publicacion);
                  const upd = fmtLawDate(law.fecha_actualizacion);
                  const desc = law.fecha_descarga ? fmtLawDate(law.fecha_descarga) : "";
                  return `<tr>
                    <td><a href="#/biblioteca/ley/${encodeURIComponent(law.id)}">${esc(law.short || law.title || law.id)}</a><br><span class="muted small">${esc(law.title || law.id)}</span></td>
                    <td>${esc(law.rango || "—")}</td>
                    <td>${esc(pub || "—")}</td>
                    <td>${esc(upd || "—")}</td>
                    <td>${desc ? esc(desc) : '<span class="badge neutral">Enlace externo</span>'}</td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>`
      : '<p class="muted">No hay leyes cargadas en la biblioteca.</p>';

    const temasHtml = temas.length
      ? `<div class="audit-topic-list">${temas
          .map(function (t) {
            const norms = Array.isArray(t.key_norms) ? t.key_norms : [];
            return `<details class="audit-topic">
              <summary>
                <span class="audit-topic-title">
                  <strong>Tema ${esc(t.id)} · ${esc(t.title)}</strong>
                  <span class="muted small">Bloque ${esc(t.block || "")}${t.block_name ? ": " + esc(t.block_name) : ""}${t.updated ? " · Actualizado " + esc(fmtDate(t.updated)) : ""}</span>
                </span>
                ${origenBadge(t.origen || "ia")}
              </summary>
              <div class="audit-topic-body">
                <p><a class="btn small secondary" href="#/temario/${esc(t.id)}">Abrir tema</a></p>
                <h3>Normas clave</h3>
                ${norms.length ? `<ul>${norms.map(function (n) { return `<li>${esc(n)}</li>`; }).join("")}</ul>` : '<p class="muted small">Sin normas clave registradas.</p>'}
                <h3>Artículos citados</h3>
                ${articulosChipsHtml(t.articulos_citados)}
              </div>
            </details>`;
          })
          .join("")}</div>`
      : '<p class="muted">No hay temas cargados.</p>';

    const topicValues = [...new Set(preguntasIa.map(function (q) { return q.topic; }).filter(function (t) { return t !== null && t !== undefined; }))].sort(function (a, b) {
      return Number(a) - Number(b);
    });
    const auditTopicOptions = ['<option value="">Todos los temas</option>']
      .concat(
        topicValues.map(function (t) {
          return `<option value="${esc(String(t))}">Tema ${esc(String(t))}</option>`;
        }),
      )
      .join("");

    setMain(`
      <div class="page-head">
        <div>
          <p class="eyebrow">Auditoría</p>
          <h1>Auditoría de contenido</h1>
          <p class="muted">Material de práctica (IA) vs material oficial; revisa citas y reporta errores.</p>
          ${audit.generado_en ? `<p class="muted small">Generado el ${esc(fmtDateTime(audit.generado_en))}</p>` : ""}
        </div>
        <a class="btn secondary" href="#/tests">Ver exámenes oficiales</a>
      </div>

      <section class="stat-grid audit-stats">${statCards}</section>

      <div class="notice origen-notice">
        Los <strong>exámenes oficiales</strong> se consultan en <a href="#/tests">Tests</a> y en <a href="#/biblioteca">Biblioteca</a> con la etiqueta <strong>Oficial</strong>. El material de apuntes, esquemas y preguntas de práctica lleva la etiqueta <strong>Práctica (IA)</strong> y conviene contrastarlo con las leyes y las bases oficiales.
      </div>

      <section class="card">
        <div class="card-header">
          <h2>Incidencias reportadas</h2>
          <span class="muted small" id="auditoria-incidencias-count"></span>
        </div>
        <p class="muted small">Reportes enviados desde los botones «Reportar error». Se guardan en <code>content/incidencias/errores.json</code>.</p>
        <div id="auditoria-incidencias"></div>
      </section>

      <section class="card">
        <div class="card-header"><h2>Leyes y fechas</h2>${origenBadge("oficial")}</div>
        <p class="muted small">Publicación, versión del BOE y fecha de descarga del texto en la Biblioteca. Si no hay descarga local se indica «Enlace externo».</p>
        ${leyesHtml}
      </section>

      <section class="card">
        <div class="card-header"><h2>Apuntes y esquemas IA</h2>${origenBadge("ia")}</div>
        <p class="muted small">${esc(String(temas.length))} temas revisables con sus normas clave y artículos citados.</p>
        ${temasHtml}
      </section>

      <section class="card">
        <div class="card-header"><h2>Preguntas IA</h2>${origenBadge("ia")}</div>
        <p class="muted small">${esc(String(preguntasIa.length))} preguntas de práctica. Filtra por tema o texto y revisa opciones, respuesta correcta, explicación y artículos citados.</p>
        <div class="audit-question-filters">
          <label>Tema
            <select id="audit-q-topic">${auditTopicOptions}</select>
          </label>
          <label>Buscar texto
            <input type="search" id="audit-q-search" placeholder="Enunciado, explicación o id…">
          </label>
        </div>
        <div id="audit-questions"></div>
      </section>
    `);

    const incidenciasContainer = document.getElementById("auditoria-incidencias");
    const incidenciasCount = document.getElementById("auditoria-incidencias-count");

    function incidenciaCardHtml(inc) {
      const resuelta = Boolean(inc.resuelta);
      return `<article class="incidencia-card ${resuelta ? "resuelta" : "pendiente"}">
        <div class="incidencia-head">
          <div class="inline-actions">
            <span class="badge ${resuelta ? "ok" : "bad"}">${resuelta ? "Resuelta" : "Pendiente"}</span>
            <span class="badge neutral">${esc(incidenciaSeccionLabel(inc.seccion))}</span>
            ${inc.ref ? `<span class="muted small">Ref.: ${esc(inc.ref)}</span>` : ""}
          </div>
          <span class="muted small">${esc(fmtDateTime(inc.fecha))}</span>
        </div>
        ${inc.texto ? `<p class="incidencia-texto muted small">${esc(inc.texto)}</p>` : ""}
        <p class="incidencia-comentario">${esc(inc.comentario || "")}</p>
        <div class="incidencia-actions">
          <button type="button" class="btn small ${resuelta ? "secondary" : "primary"}" data-incidencia-id="${esc(inc.id)}" data-incidencia-resuelta="${resuelta ? "0" : "1"}">${resuelta ? "Reabrir" : "Marcar como resuelta"}</button>
          ${resuelta && inc.resuelta_en ? `<span class="muted small">Resuelta el ${esc(fmtDateTime(inc.resuelta_en))}</span>` : ""}
        </div>
      </article>`;
    }

    function bindIncidenciaButtons() {
      main.querySelectorAll("[data-incidencia-id]").forEach(function (btn) {
        btn.addEventListener("click", async function () {
          const id = btn.getAttribute("data-incidencia-id");
          const resuelta = btn.getAttribute("data-incidencia-resuelta") === "1";
          btn.disabled = true;
          try {
            await api(`/api/incidencias/${encodeURIComponent(id)}`, {
              method: "PUT",
              body: { resuelta },
            });
            if (token !== appState.routeToken) return;
            const fresh = await api("/api/incidencias");
            if (token !== appState.routeToken) return;
            renderIncidencias(fresh);
          } catch (error) {
            window.alert("No se pudo actualizar la incidencia: " + (error.message || "error"));
            btn.disabled = false;
          }
        });
      });
    }

    function renderIncidencias(data) {
      const errores = Array.isArray(data.errores) ? data.errores : [];
      const pendientes = errores.filter(function (e) { return !e.resuelta; });
      const resueltas = errores.filter(function (e) { return e.resuelta; });
      if (incidenciasCount) {
        incidenciasCount.textContent = `${pendientes.length} ${pendientes.length === 1 ? "pendiente" : "pendientes"} · ${resueltas.length} ${resueltas.length === 1 ? "resuelta" : "resueltas"}`;
      }
      const pendingStat = document.getElementById("audit-stat-pendientes");
      if (pendingStat) pendingStat.textContent = String(pendientes.length);
      if (!incidenciasContainer) return;
      if (errores.length === 0) {
        incidenciasContainer.innerHTML = '<p class="muted">Todavía no hay incidencias reportadas. Usa el botón «Reportar error» en una pregunta, apunte o esquema.</p>';
        return;
      }
      incidenciasContainer.innerHTML = `
        <div class="incidencias-group">
          <h3>Pendientes (${pendientes.length})</h3>
          ${pendientes.length ? pendientes.map(incidenciaCardHtml).join("") : '<p class="muted small">No hay incidencias pendientes.</p>'}
        </div>
        <div class="incidencias-group">
          <h3>Resueltas (${resueltas.length})</h3>
          ${resueltas.length ? resueltas.map(incidenciaCardHtml).join("") : '<p class="muted small">Todavía no hay incidencias resueltas.</p>'}
        </div>
      `;
      bindIncidenciaButtons();
    }

    renderIncidencias(incidenciasData);

    let visibleQuestions = 50;
    const questionsContainer = document.getElementById("audit-questions");
    const topicSelect = document.getElementById("audit-q-topic");
    const searchInput = document.getElementById("audit-q-search");

    function questionCardHtml(q) {
      const options = Array.isArray(q.options) ? q.options : [];
      const answerIdx = typeof q.answer === "number" ? q.answer : -1;
      const optionsHtml = options
        .map(function (opt, idx) {
          const isCorrect = idx === answerIdx;
          return `<li class="audit-option ${isCorrect ? "correct" : ""}"><span class="option-letter">${String.fromCharCode(65 + idx)}</span><span>${esc(opt)}${isCorrect ? ' <span class="tag">Correcta</span>' : ""}</span></li>`;
        })
        .join("");
      return `<article class="card audit-question-card">
        <div class="audit-question-head">
          <div class="inline-actions">
            <span class="badge neutral">${esc(q.id)}</span>
            ${q.topic !== null && q.topic !== undefined ? `<span class="badge">Tema ${esc(String(q.topic))}</span>` : ""}
            ${origenBadge(q.origen || "ia")}
            ${q.difficulty ? `<span class="badge neutral">${esc(dificultadLabel(q.difficulty))}</span>` : ""}
          </div>
          ${reportButtonHtml("pregunta", q.id, q.question)}
        </div>
        <h3 class="audit-question-text">${esc(q.question)}</h3>
        ${optionsHtml ? `<ul class="audit-options">${optionsHtml}</ul>` : ""}
        ${q.explanation ? `<div class="explanation"><strong>Explicación:</strong> ${esc(q.explanation)}</div>` : '<p class="muted small">Sin explicación disponible.</p>'}
        <div class="audit-articulos">
          <span class="muted small">Artículos citados:</span>
          ${articulosChipsHtml(q.articulos_citados)}
        </div>
      </article>`;
    }

    function renderQuestions() {
      if (!questionsContainer) return;
      const topicValue = topicSelect ? topicSelect.value : "";
      const searchValue = searchInput ? searchInput.value.trim().toLowerCase() : "";
      const filtered = preguntasIa.filter(function (q) {
        if (topicValue && String(q.topic) !== String(topicValue)) return false;
        if (!searchValue) return true;
        const haystack = `${q.id || ""} ${q.question || ""} ${q.explanation || ""}`.toLowerCase();
        return haystack.includes(searchValue);
      });
      if (filtered.length === 0) {
        questionsContainer.innerHTML = '<p class="muted">No hay preguntas IA que coincidan con los filtros.</p>';
        return;
      }
      const shown = filtered.slice(0, visibleQuestions);
      const remaining = filtered.length - shown.length;
      questionsContainer.innerHTML = `
        <p class="muted small audit-question-count">Mostrando ${shown.length} de ${filtered.length} preguntas</p>
        <div class="audit-question-list">${shown.map(questionCardHtml).join("")}</div>
        ${
          remaining > 0
            ? `<div class="audit-load-more"><button type="button" class="btn secondary" id="audit-load-more">Mostrar ${Math.min(50, remaining)} más</button><span class="muted small">${remaining} restantes</span></div>`
            : ""
        }
      `;
      const loadMore = document.getElementById("audit-load-more");
      if (loadMore) {
        loadMore.addEventListener("click", function () {
          visibleQuestions += 50;
          renderQuestions();
        });
      }
    }

    if (topicSelect) {
      topicSelect.addEventListener("change", function () {
        visibleQuestions = 50;
        renderQuestions();
      });
    }
    if (searchInput) {
      searchInput.addEventListener("input", function () {
        visibleQuestions = 50;
        renderQuestions();
      });
    }
    renderQuestions();
  }

  // ---------- Flashcards (cloze) y Audio-repaso ----------
  const FLASHCARD_SUBTIPO_OPTIONS = [
    ["articulo", "Artículo"],
    ["plazo", "Plazo"],
    ["cifra", "Cifra"],
    ["competencia", "Competencia"],
    ["concepto", "Concepto"],
  ];
  const FLASHCARD_ORIGEN_OPTIONS = [
    ["subrayado", "Subrayado"],
    ["must_know", "Lo que debes memorizar"],
  ];
  const FLASHCARD_SESSION_LIMIT = 50;

  function flashcardSubtipoLabel(value) {
    const match = FLASHCARD_SUBTIPO_OPTIONS.find(function (pair) {
      return pair[0] === value;
    });
    return match ? match[1] : "Concepto";
  }

  function flashcardOrigenLabel(value) {
    const match = FLASHCARD_ORIGEN_OPTIONS.find(function (pair) {
      return pair[0] === value;
    });
    return match ? match[1] : "Subrayado";
  }

  function flashcardFrontHtml(front) {
    return esc(front).replace(/_{3,}/g, '<span class="fc-blank">_____</span>');
  }

  function normalizeFlashcardAnswer(value) {
    return String(value == null ? "" : value)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[“”"'`]/g, "")
      .replace(/[.,;:!?¡¿]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function flashcardAnswersMatch(userAnswer, expectedAnswer) {
    const user = normalizeFlashcardAnswer(userAnswer);
    const expected = normalizeFlashcardAnswer(expectedAnswer);
    if (!user || !expected) return false;
    return user === expected;
  }

  function flashcardFrontInputHtml(front) {
    const parts = String(front == null ? "" : front).split(/_{3,}/);
    let html = "";
    parts.forEach(function (part, idx) {
      if (idx > 0) {
        html += `<input type="text" class="fc-blank-input" data-fc-blank="${idx - 1}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Escribe la respuesta del hueco ${idx}" placeholder="Escribe aquí…">`;
      }
      html += esc(part).replace(/\n/g, "<br>");
    });
    return html;
  }

  function flashcardFiltersFromQuery(query) {
    const q = query || {};
    const topic = /^\d+$/.test(String(q.topic || "")) && Number(q.topic) >= 1 && Number(q.topic) <= 100 ? String(Number(q.topic)) : "";
    const block = q.block ? String(q.block) : "";
    const subtipo = FLASHCARD_SUBTIPO_OPTIONS.some(function (pair) {
      return pair[0] === q.subtipo;
    })
      ? q.subtipo
      : "todos";
    const origen = q.origen_dato === "subrayado" || q.origen_dato === "must_know" ? q.origen_dato : "";
    return { topic: topic, block: block, subtipo: subtipo, origen_dato: origen };
  }

  function flashcardFilterCards(cards, filters, dueOnly) {
    return (Array.isArray(cards) ? cards : []).filter(function (card) {
      if (filters.topic && String(card.topic) !== String(filters.topic)) return false;
      if (filters.block && String(card.block || "") !== String(filters.block)) return false;
      if (filters.subtipo && filters.subtipo !== "todos" && card.subtipo !== filters.subtipo) return false;
      if (filters.origen_dato && card.origen_dato !== filters.origen_dato) return false;
      if (dueOnly && !(card.review && card.review.due)) return false;
      return true;
    });
  }

  function flashcardQueryString(filters, extra) {
    const params = new URLSearchParams();
    if (filters && filters.topic) params.set("topic", filters.topic);
    if (filters && filters.block) params.set("block", filters.block);
    if (filters && filters.subtipo && filters.subtipo !== "todos") params.set("subtipo", filters.subtipo);
    if (filters && filters.origen_dato) params.set("origen_dato", filters.origen_dato);
    if (extra) {
      Object.keys(extra).forEach(function (key) {
        if (extra[key] !== undefined && extra[key] !== null && extra[key] !== "") params.set(key, extra[key]);
      });
    }
    const queryString = params.toString();
    return queryString ? `?${queryString}` : "";
  }

  async function viewFlashcards(token, query) {
    const filters = flashcardFiltersFromQuery(query);
    if (query && query.due === "1") {
      await startFlashcardSession(token, { mode: "due", filters: filters });
      return;
    }
    setMain('<div class="loading">Cargando flashcards…</div>');
    let data;
    let topics = [];
    let state = {};
    try {
      const results = await Promise.all([
        api("/api/flashcards"),
        api("/api/topics").catch(function () {
          return [];
        }),
        api("/api/state").catch(function () {
          return {};
        }),
      ]);
      data = results[0] || {};
      topics = Array.isArray(results[1]) ? results[1] : [];
      state = results[2] || {};
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudieron cargar las flashcards",
          error.message || "Ha ocurrido un error al consultar las tarjetas.",
          '<a class="btn secondary" href="#/inicio">Volver al inicio</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;

    const cards = Array.isArray(data.cards) ? data.cards : [];
    const stats = data.stats || {};
    const total = Number(stats.total) || cards.length;
    const dueCount = Number.isFinite(Number(stats.due)) ? Number(stats.due) : cards.filter((c) => c.review && c.review.due).length;
    const seenCount = Number(stats.seen) || 0;
    const masteredCount = Number(stats.mastered) || 0;

    const topicMap = new Map();
    topics.forEach(function (t) {
      topicMap.set(Number(t.id), t);
    });
    const flashcardTopicIds = topics
      .map(function (t) { return Number(t && t.id); })
      .filter(function (n) { return Number.isFinite(n); })
      .sort(function (a, b) { return a - b; });
    const flashcardTopicList = flashcardTopicIds.length ? flashcardTopicIds : Array.from({ length: 20 }, function (_v, i) { return i + 1; });
    const topicOptions = ['<option value="">Todos los temas</option>']
      .concat(
        flashcardTopicList.map(function (n) {
          const t = topicMap.get(n);
          const label = t && t.title ? `Tema ${n} — ${t.title}` : `Tema ${n}`;
          return `<option value="${n}" ${String(filters.topic) === String(n) ? "selected" : ""}>${esc(label)}</option>`;
        }),
      )
      .join("");
    const o = state.oposicion || {};
    const configuredBlocks = Array.isArray(o.temario_bloques) && o.temario_bloques.length
      ? o.temario_bloques
      : ["A", "B", "C", "D", "E", "F", "G"].map(function (id) {
          return { id: id, nombre: "" };
        });
    const blockOptions = ['<option value="">Todos los bloques</option>']
      .concat(
        configuredBlocks.map(function (b) {
          const id = String(b.id);
          const label = b.nombre ? `Bloque ${id} — ${b.nombre}` : `Bloque ${id}`;
          return `<option value="${esc(id)}" ${String(filters.block) === id ? "selected" : ""}>${esc(label)}</option>`;
        }),
      )
      .join("");
    const subtipoOptions = ['<option value="todos">Todos los tipos</option>']
      .concat(
        FLASHCARD_SUBTIPO_OPTIONS.map(function (pair) {
          return `<option value="${pair[0]}" ${filters.subtipo === pair[0] ? "selected" : ""}>${esc(pair[1])}</option>`;
        }),
      )
      .join("");
    const origenOptions = ['<option value="">Todo el origen</option>']
      .concat(
        FLASHCARD_ORIGEN_OPTIONS.map(function (pair) {
          return `<option value="${pair[0]}" ${filters.origen_dato === pair[0] ? "selected" : ""}>${esc(pair[1])}</option>`;
        }),
      )
      .join("");

    const filteredAll = flashcardFilterCards(cards, filters, false);
    const filteredDue = flashcardFilterCards(cards, filters, true);

    setMain(`
      <div class="page-head">
        <div>
          <p class="eyebrow">Flashcards</p>
          <h1>Flashcards para completar huecos</h1>
          <p class="muted">Tarjetas breves creadas a partir de lo subrayado y de «Lo que debes memorizar». Lee la frase, escribe tu respuesta en la casilla y pulsa «Comprobar» para compararla con la respuesta correcta.</p>
        </div>
        <div class="inline-actions">${origenBadge("ia")}<span class="muted small">Material de práctica (IA)</span></div>
      </div>

      <div class="notice fc-audio-notice">
        <strong>¿Prefieres escuchar?</strong> Usa el <a href="#/flashcards/audio">Audio-repaso</a> para oír el esquema y los datos clave con la voz del navegador (sin internet ni claves).
      </div>

      <section class="stat-grid" aria-label="Resumen de flashcards">
        <article class="stat-card"><p class="stat-label">Tarjetas totales</p><p class="stat-value">${total}</p></article>
        <article class="stat-card"><p class="stat-label">Pendientes de repaso</p><p class="stat-value">${dueCount}</p></article>
        <article class="stat-card"><p class="stat-label">Vistas</p><p class="stat-value">${seenCount}</p></article>
        <article class="stat-card"><p class="stat-label">Dominadas</p><p class="stat-value">${masteredCount}</p></article>
      </section>

      <section class="card" aria-labelledby="fc-filter-title">
        <div class="card-header"><h2 id="fc-filter-title">Filtrar tarjetas</h2><span class="badge neutral">Opcional</span></div>
        <form class="flashcard-filters" id="fc-filter-form">
          <label>Tema
            <select id="fc-filter-topic" name="topic">${topicOptions}</select>
          </label>
          <label>Bloque
            <select id="fc-filter-block" name="block">${blockOptions}</select>
          </label>
          <label>Tipo
            <select id="fc-filter-subtipo" name="subtipo">${subtipoOptions}</select>
          </label>
          <label>Origen del dato
            <select id="fc-filter-origen" name="origen_dato">${origenOptions}</select>
          </label>
          <div class="flashcard-filter-actions">
            <button type="submit" class="btn secondary">Aplicar filtros</button>
            <a class="btn ghost" href="#/flashcards">Quitar filtros</a>
          </div>
        </form>
        <p class="muted small fc-filter-count" id="fc-filter-count" aria-live="polite">Con estos filtros hay <strong>${filteredAll.length}</strong> ${filteredAll.length === 1 ? "tarjeta" : "tarjetas"} (${filteredDue.length} ${filteredDue.length === 1 ? "vencida" : "vencidas"}).</p>
      </section>

      <section class="card" aria-labelledby="fc-start-title">
        <div class="card-header"><h2 id="fc-start-title">Empezar a estudiar</h2><span class="muted small">Tus resultados se guardan en este ordenador</span></div>
        <p class="muted">Las tarjetas vencidas son las que ya toca repasar según tu último resultado. «Estudiar todas» carga hasta ${FLASHCARD_SESSION_LIMIT} tarjetas por sesión; si hay más, te lo indicaremos al terminar.</p>
        <div class="fc-start-actions">
          <button type="button" class="btn primary" id="fc-start-due">Estudiar tarjetas vencidas</button>
          <button type="button" class="btn secondary" id="fc-start-all">Estudiar todas</button>
          <button type="button" class="btn secondary" id="fc-start-repaso">Repaso de 5 minutos</button>
          <a class="btn ghost" href="#/flashcards/audio">Audio-repaso</a>
        </div>
        <p class="muted small">El repaso de 5 minutos mezcla 10–15 tarjetas al azar y prioriza tus fallos, puntos débiles y datos clave.</p>
      </section>
    `);

    const form = document.getElementById("fc-filter-form");
    if (form) {
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        const next = {
          topic: document.getElementById("fc-filter-topic").value,
          block: document.getElementById("fc-filter-block").value,
          subtipo: document.getElementById("fc-filter-subtipo").value,
          origen_dato: document.getElementById("fc-filter-origen").value,
        };
        const qs = flashcardQueryString(next, null);
        const nextHash = `#/flashcards${qs}`;
        if (location.hash === nextHash) {
          viewFlashcards(token, parseHash().query);
        } else {
          location.hash = nextHash;
        }
      });
    }
    const startDueBtn = document.getElementById("fc-start-due");
    if (startDueBtn) {
      startDueBtn.addEventListener("click", function () {
        startFlashcardSession(token, { mode: "due", filters: filters });
      });
    }
    const startAllBtn = document.getElementById("fc-start-all");
    if (startAllBtn) {
      startAllBtn.addEventListener("click", function () {
        startFlashcardSession(token, { mode: "all", filters: filters });
      });
    }
    const startRepasoBtn = document.getElementById("fc-start-repaso");
    if (startRepasoBtn) {
      startRepasoBtn.addEventListener("click", function () {
        startFlashcardSession(token, { mode: "repaso5", filters: {} });
      });
    }
  }

  function flashcardModeInfo(session) {
    if (session.mode === "repaso5") {
      return {
        eyebrow: "Repaso rápido",
        title: "Repaso de 5 minutos",
        hint: "Mezcla aleatoria que prioriza tus fallos, puntos débiles y datos clave. La cuenta atrás es una ayuda: al llegar a cero puedes terminar las tarjetas que queden.",
      };
    }
    if (session.mode === "due") {
      return {
        eyebrow: "Repaso espaciado",
        title: "Tarjetas vencidas",
        hint: "Estas tarjetas ya toca repasarlas según tus resultados anteriores. Marca «Acerté» si recordaste el hueco y «Fallé» si no.",
      };
    }
    return {
      eyebrow: "Sesión de estudio",
      title: "Estudiar flashcards",
      hint: "Lee la frase, escribe tu respuesta en la casilla y pulsa «Comprobar» para compararla con la respuesta correcta. También puedes usar «Ver respuesta».",
    };
  }

  function scheduleFlashcardFeedbackClear() {
    if (appState.flashFeedbackTimer) {
      clearTimeout(appState.flashFeedbackTimer);
      appState.flashFeedbackTimer = null;
    }
    appState.flashFeedbackTimer = setTimeout(function () {
      appState.flashFeedbackTimer = null;
      const feedback = document.getElementById("fc-feedback");
      if (feedback) feedback.hidden = true;
    }, 3200);
  }

  function startFlashcardCountdown(token, session) {
    if (appState.flashTimer) {
      clearInterval(appState.flashTimer);
      appState.flashTimer = null;
    }
    appState.flashTimer = setInterval(function () {
      if (token !== appState.routeToken) {
        clearFlashcardTimers();
        return;
      }
      session.remainingSeconds = Math.max(0, session.remainingSeconds - 1);
      const timerEl = document.getElementById("fc-timer");
      if (timerEl) timerEl.textContent = formatClock(session.remainingSeconds);
      if (session.remainingSeconds <= 0) {
        if (appState.flashTimer) {
          clearInterval(appState.flashTimer);
          appState.flashTimer = null;
        }
        session.timeUp = true;
        const timeUpEl = document.getElementById("fc-timeup");
        if (timeUpEl) timeUpEl.hidden = false;
        if (timerEl) {
          timerEl.classList.add("timer-expired");
          timerEl.setAttribute("aria-label", "Tiempo terminado");
        }
      }
    }, 1000);
  }

  function renderFlashcardStage(token, session) {
    const stage = document.getElementById("fc-stage");
    if (!stage) return;
    const card = session.cards[session.index];
    if (!card) return;
    const positionEl = document.getElementById("fc-position");
    if (positionEl) positionEl.textContent = `Tarjeta ${session.index + 1} / ${session.cards.length}`;
    const badges = [
      `<span class="badge">Tema ${esc(String(card.topic))}</span>`,
      card.block ? `<span class="badge neutral">Bloque ${esc(String(card.block))}</span>` : "",
      `<span class="badge neutral">${esc(flashcardSubtipoLabel(card.subtipo))}</span>`,
      `<span class="badge neutral">${esc(flashcardOrigenLabel(card.origen_dato))}</span>`,
    ]
      .filter(Boolean)
      .join("");
    stage.innerHTML = `
      <article class="card flashcard-card" aria-label="Tarjeta ${session.index + 1} de ${session.cards.length}">
        <div class="fc-card-badges">${badges}</div>
        <p class="fc-front">${flashcardFrontInputHtml(card.front)}</p>
        <div id="fc-answer" class="fc-answer" aria-live="polite" hidden></div>
        <div id="fc-card-actions" class="fc-card-actions">
          <button type="button" class="btn primary fc-btn-big" id="fc-check">Comprobar</button>
          <button type="button" class="btn secondary fc-btn-big" id="fc-reveal">Ver respuesta</button>
        </div>
      </article>
    `;
    const feedback = document.getElementById("fc-feedback");
    function showStageFeedback(text, isError) {
      if (!feedback) return;
      feedback.hidden = !text;
      feedback.className = `form-message ${isError ? "error" : "ok"} fc-feedback`;
      feedback.textContent = text || "";
    }
    if (session.feedback) showStageFeedback(session.feedback, session.feedbackError);
    else if (feedback) {
      feedback.hidden = true;
      feedback.textContent = "";
    }
    const inputs = Array.from(stage.querySelectorAll("[data-fc-blank]"));
    const answerEl = document.getElementById("fc-answer");
    const actionsEl = document.getElementById("fc-card-actions");

    function setInputsDisabled(disabled) {
      inputs.forEach(function (input) { input.disabled = disabled; });
    }
    function showCorrectAnswer() {
      if (!answerEl) return;
      answerEl.innerHTML = `<p class="fc-answer-label">Respuesta correcta</p><p class="fc-back">${esc(card.back)}</p>`;
      answerEl.hidden = false;
    }
    function showSelfAssessment() {
      if (actionsEl) {
        actionsEl.innerHTML = `<button type="button" class="btn primary fc-btn-big" id="fc-correct">Acerté</button><button type="button" class="btn danger fc-btn-big" id="fc-wrong">Fallé</button>`;
        const correctBtn = document.getElementById("fc-correct");
        const wrongBtn = document.getElementById("fc-wrong");
        if (correctBtn) {
          correctBtn.addEventListener("click", function () {
            submitFlashcardAnswer(token, session, true);
          });
        }
        if (wrongBtn) {
          wrongBtn.addEventListener("click", function () {
            submitFlashcardAnswer(token, session, false);
          });
        }
        if (correctBtn) correctBtn.focus();
      }
    }
    function revealOnly() {
      if (session.revealed || session.reviewBusy) return;
      session.revealed = true;
      setInputsDisabled(true);
      showCorrectAnswer();
      showSelfAssessment();
    }
    function checkTypedAnswer() {
      if (session.revealed || session.reviewBusy) return;
      const values = inputs.map(function (input) { return input.value.trim(); });
      if (values.some(function (v) { return !v; })) {
        showStageFeedback("Escribe tu respuesta en la casilla antes de comprobar.", true);
        const emptyInput = inputs.find(function (input) { return !input.value.trim(); });
        if (emptyInput) emptyInput.focus();
        return;
      }
      const typed = values.join(" ");
      const isMatch = flashcardAnswersMatch(typed, card.back);
      session.revealed = true;
      setInputsDisabled(true);
      inputs.forEach(function (input) {
        input.classList.add(isMatch ? "correct" : "wrong");
      });
      showCorrectAnswer();
      if (answerEl) {
        answerEl.innerHTML += `<p class="fc-user-answer"><span class="muted small">Tu respuesta:</span> <strong>${esc(typed)}</strong></p>`;
      }
      showStageFeedback(
        isMatch
          ? "¡Correcto! Coincide con la respuesta correcta."
          : "No coincide con la respuesta correcta. Revisa la respuesta mostrada abajo.",
        !isMatch,
      );
      if (actionsEl) {
        actionsEl.innerHTML = isMatch
          ? '<button type="button" class="btn primary fc-btn-big" id="fc-next">Siguiente</button>'
          : '<button type="button" class="btn secondary fc-btn-big" id="fc-accept">Contar como acierto</button><button type="button" class="btn primary fc-btn-big" id="fc-next">Siguiente (contar fallo)</button>';
        const nextBtn = document.getElementById("fc-next");
        if (nextBtn) {
          nextBtn.addEventListener("click", function () {
            submitFlashcardAnswer(token, session, isMatch);
          });
        }
        const acceptBtn = document.getElementById("fc-accept");
        if (acceptBtn) {
          acceptBtn.addEventListener("click", function () {
            submitFlashcardAnswer(token, session, true);
          });
        }
        if (nextBtn) nextBtn.focus();
      }
    }

    inputs.forEach(function (input) {
      input.addEventListener("keydown", function (event) {
        if (event.key === "Enter") {
          event.preventDefault();
          checkTypedAnswer();
        }
      });
    });
    const checkBtn = document.getElementById("fc-check");
    if (checkBtn) checkBtn.addEventListener("click", checkTypedAnswer);
    const revealBtn = document.getElementById("fc-reveal");
    if (revealBtn) revealBtn.addEventListener("click", revealOnly);
    if (inputs.length) {
      try { inputs[0].focus(); } catch (_e) {}
    }
  }

  async function submitFlashcardAnswer(token, session, correct) {
    if (session.reviewBusy || session.finished) return;
    const card = session.cards[session.index];
    if (!card) return;
    session.reviewBusy = true;
    const correctBtn = document.getElementById("fc-correct");
    const wrongBtn = document.getElementById("fc-wrong");
    if (correctBtn) correctBtn.disabled = true;
    if (wrongBtn) wrongBtn.disabled = true;
    try {
      const result = await api(`/api/flashcards/${encodeURIComponent(card.id)}/review`, {
        method: "POST",
        body: { correct: correct },
      });
      if (token !== appState.routeToken) return;
      if (correct) session.correct += 1;
      else session.wrong += 1;
      const box = result && result.box !== undefined ? result.box : card.review ? card.review.box : 0;
      const dueText = result && result.due_at ? ` Próximo repaso: ${fmtDate(result.due_at)}.` : "";
      session.feedback = correct
        ? `Acertaste. Caja ${box}.${dueText}`
        : `Fallaste. La tarjeta volverá pronto a tu repaso (caja ${box}).${dueText}`;
      session.feedbackError = false;
      session.index += 1;
      session.revealed = false;
      session.reviewBusy = false;
      if (session.index >= session.cards.length) {
        session.finished = true;
        clearFlashcardTimers();
        renderFlashcardSessionSummary(token, session);
      } else {
        renderFlashcardStage(token, session);
        scheduleFlashcardFeedbackClear();
      }
    } catch (error) {
      if (token !== appState.routeToken) return;
      session.reviewBusy = false;
      session.feedbackError = true;
      session.feedback = `No se pudo guardar tu respuesta: ${error.message || "error desconocido"}. Inténtalo de nuevo.`;
      const feedback = document.getElementById("fc-feedback");
      if (feedback) {
        feedback.hidden = false;
        feedback.className = "form-message error fc-feedback";
        feedback.textContent = session.feedback;
      }
      if (correctBtn) correctBtn.disabled = false;
      if (wrongBtn) wrongBtn.disabled = false;
    }
  }

  function renderFlashcardSessionSummary(token, session) {
    const info = flashcardModeInfo(session);
    const remainingNote = session.mode !== "repaso5" && session.totalMatched > session.cards.length
      ? `<p class="muted">Había ${session.totalMatched} tarjetas con estos filtros. En esta sesión has estudiado ${session.cards.length}; las demás quedan para la próxima sesión.</p>`
      : "";
    setMain(`
      <section class="card fc-summary" aria-labelledby="fc-summary-title">
        <p class="eyebrow">${esc(info.eyebrow)}</p>
        <h1 id="fc-summary-title">Resumen del repaso</h1>
        <p class="muted">Has terminado las tarjetas de esta sesión.</p>
        <div class="stat-grid fc-summary-grid">
          <article class="stat-card"><p class="stat-label">Acertadas</p><p class="stat-value fc-ok-text">${session.correct}</p></article>
          <article class="stat-card"><p class="stat-label">Falladas</p><p class="stat-value fc-bad-text">${session.wrong}</p></article>
          <article class="stat-card"><p class="stat-label">Tarjetas</p><p class="stat-value">${session.cards.length}</p></article>
        </div>
        ${remainingNote}
        <div class="inline-actions">
          <button type="button" class="btn primary" id="fc-repeat">Repetir</button>
          <a class="btn secondary" href="#/flashcards">Volver a Flashcards</a>
          <a class="btn ghost" href="#/flashcards/audio">Audio-repaso</a>
        </div>
      </section>
    `);
    const repeatBtn = document.getElementById("fc-repeat");
    if (repeatBtn) {
      repeatBtn.addEventListener("click", function () {
        startFlashcardSession(token, {
          mode: session.mode,
          filters: session.filters,
          limit: session.limit,
        });
      });
    }
  }

  function renderFlashcardSessionShell(token, session) {
    const info = flashcardModeInfo(session);
    const timerHtml = session.timerSeconds > 0
      ? `<div class="fc-timer-wrap"><span class="muted small">Tiempo restante</span><span class="timer fc-timer${session.timeUp ? " timer-expired" : ""}" id="fc-timer" role="timer" aria-label="${session.timeUp ? "Tiempo terminado" : "Tiempo restante"}">${formatClock(session.remainingSeconds)}</span></div>`
      : "";
    const timeUpHtml = session.timerSeconds > 0
      ? `<div class="notice fc-timeup" id="fc-timeup" role="status" aria-live="polite" ${session.timeUp ? "" : "hidden"}><strong>Tiempo terminado.</strong> Puedes terminar las tarjetas que queden o volver a Flashcards cuando quieras.</div>`
      : "";
    setMain(`
      <section class="flashcard-session" id="fc-session-shell" aria-labelledby="fc-session-title">
        <div class="page-head">
          <div>
            <a class="muted-link small" href="#/flashcards">← Volver a Flashcards</a>
            <p class="eyebrow">${esc(info.eyebrow)}</p>
            <h1 id="fc-session-title">${esc(info.title)}</h1>
          </div>
          <div class="fc-session-meta">
            ${timerHtml}
            <span class="badge" id="fc-position">Tarjeta 1 / ${session.cards.length}</span>
          </div>
        </div>
        ${timeUpHtml}
        <div id="fc-feedback" class="form-message ok fc-feedback" role="status" aria-live="polite" hidden></div>
        <div id="fc-stage"></div>
        <p class="muted small fc-hint">${esc(info.hint)}</p>
      </section>
    `);
    renderFlashcardStage(token, session);
  }

  async function startFlashcardSession(token, config) {
    clearFlashcardTimers();
    setMain('<div class="loading">Cargando tarjetas…</div>');
    const filters = config.filters || {};
    let cards = [];
    let totalMatched = 0;
    try {
      if (config.mode === "repaso5") {
        const res = await api("/api/flashcards/repaso5?limit=15");
        cards = Array.isArray(res.cards) ? res.cards : [];
        totalMatched = Number(res.disponibles) || cards.length;
      } else {
        const extra = config.mode === "due" ? { due: "1" } : null;
        const res = await api(`/api/flashcards${flashcardQueryString(filters, extra)}`);
        const allMatched = Array.isArray(res.cards) ? res.cards : [];
        totalMatched = allMatched.length;
        cards = allMatched.slice(0, config.limit || FLASHCARD_SESSION_LIMIT);
      }
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudieron cargar las tarjetas",
          error.message || "Ha ocurrido un error al consultar las tarjetas.",
          '<a class="btn secondary" href="#/flashcards">Volver a Flashcards</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;
    if (!cards.length) {
      const isRepaso = config.mode === "repaso5";
      const title = isRepaso
        ? "No hay tarjetas para el repaso"
        : config.mode === "due"
          ? "No tienes tarjetas vencidas ahora mismo"
          : "No hay tarjetas con esos filtros";
      const text = isRepaso
        ? "Todavía no hay flashcards disponibles para repasar."
        : "Puedes cambiar los filtros, estudiar todas las tarjetas o probar el repaso de 5 minutos.";
      setMain(`
        <div class="page-head">
          <div>
            <a class="muted-link small" href="#/flashcards">← Volver a Flashcards</a>
            <p class="eyebrow">Flashcards</p>
            <h1>Repaso con flashcards</h1>
          </div>
        </div>
        ${emptyState(
          title,
          text,
          '<a class="btn primary" href="#/flashcards">Elegir tarjetas</a> <button type="button" class="btn secondary" id="fc-empty-repaso">Repaso de 5 minutos</button> <a class="btn ghost" href="#/flashcards/audio">Audio-repaso</a>',
        )}
      `);
      const emptyRepasoBtn = document.getElementById("fc-empty-repaso");
      if (emptyRepasoBtn) {
        emptyRepasoBtn.addEventListener("click", function () {
          startFlashcardSession(token, { mode: "repaso5", filters: {} });
        });
      }
      return;
    }
    const session = {
      mode: config.mode,
      filters: filters,
      limit: config.limit || FLASHCARD_SESSION_LIMIT,
      cards: cards,
      totalMatched: totalMatched,
      index: 0,
      revealed: false,
      correct: 0,
      wrong: 0,
      feedback: "",
      feedbackError: false,
      reviewBusy: false,
      finished: false,
      timerSeconds: config.mode === "repaso5" ? 300 : 0,
      remainingSeconds: config.mode === "repaso5" ? 300 : 0,
      timeUp: false,
    };
    renderFlashcardSessionShell(token, session);
    if (session.timerSeconds > 0) startFlashcardCountdown(token, session);
  }

  function audioDocLabel(documento) {
    if (documento === "esquema") return "Esquema rápido";
    if (documento === "datos") return "Datos clave";
    if (documento === "ambos") return "Ambos";
    return String(documento || "");
  }

  function markdownToPlainText(md) {
    let text = String(md == null ? "" : md).replace(/\r\n?/g, "\n");
    text = text.replace(/```[^\n]*\n?([\s\S]*?)```/g, "$1");
    text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
    text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
    text = text.replace(/<[^>]+>/g, " ");
    text = text.replace(/^\s{0,3}#{1,6}\s+/gm, "");
    text = text.replace(/\*\*([\s\S]*?)\*\*/g, "$1");
    text = text.replace(/__([\s\S]*?)__/g, "$1");
    text = text.replace(/==([\s\S]*?)==/g, "$1");
    text = text.replace(/`([^`]+)`/g, "$1");
    text = text.replace(/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/gm, "");
    text = text.replace(/\|/g, " ");
    text = text.replace(/^\s*[-*+]\s+/gm, "");
    text = text.replace(/^\s*\d+\.\s+/gm, "");
    text = text.replace(/^\s*>\s?/gm, "");
    text = text.replace(/\*([^*\n]+)\*/g, "$1");
    text = text
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"');
    return text
      .replace(/[ \t]+/g, " ")
      .replace(/ *\n */g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function buildAudioText(topic, documento) {
    const title = String(topic && topic.title ? topic.title : "").trim();
    const parts = [`Tema ${topic && topic.id !== undefined ? topic.id : ""}${title ? `: ${title}` : ""}.`];
    if (documento === "esquema" || documento === "ambos") {
      const esquema = markdownToPlainText(topic && topic.esquema_md ? topic.esquema_md : "");
      if (esquema) parts.push(`Esquema rápido. ${esquema}`);
    }
    if (documento === "datos" || documento === "ambos") {
      const mustKnow = Array.isArray(topic && topic.must_know) ? topic.must_know : [];
      const cleanItems = mustKnow
        .map(function (item) {
          return String(item == null ? "" : item)
            .replace(/\s+/g, " ")
            .trim();
        })
        .filter(Boolean);
      if (cleanItems.length) {
        const datos = cleanItems
          .map(function (item, idx) {
            return `Punto ${idx + 1}: ${item}${/[.!?]$/.test(item) ? "" : "."}`;
          })
          .join(" ");
        parts.push(`Lo que debes memorizar. ${datos}`);
      }
    }
    return parts.join("\n\n");
  }

  function chunkTextForSpeech(text, maxLength) {
    const max = maxLength || 220;
    const clean = String(text == null ? "" : text)
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (!clean) return [];
    const paragraphs = clean
      .split(/\n{2,}/)
      .map(function (paragraph) {
        return paragraph.replace(/\n+/g, " ").replace(/\s+/g, " ").trim();
      })
      .filter(Boolean);
    const chunks = [];
    paragraphs.forEach(function (paragraph) {
      const sentences = paragraph.match(/[^.!?]+[.!?]*/g) || [paragraph];
      const pieces = [];
      sentences.forEach(function (rawSentence) {
        const sentence = rawSentence.trim();
        if (!sentence) return;
        if (sentence.length <= max) {
          pieces.push(sentence);
          return;
        }
        const words = sentence.split(/\s+/);
        let buffer = "";
        words.forEach(function (word) {
          if (!buffer) buffer = word;
          else if (`${buffer} ${word}`.length <= max) buffer += ` ${word}`;
          else {
            pieces.push(buffer);
            buffer = word;
          }
        });
        if (buffer) pieces.push(buffer);
      });
      let acc = "";
      pieces.forEach(function (piece) {
        if (!acc) {
          acc = piece;
          return;
        }
        if (`${acc} ${piece}`.length <= max) acc += ` ${piece}`;
        else {
          chunks.push(acc);
          acc = piece;
        }
      });
      if (acc) chunks.push(acc);
    });
    return chunks;
  }

  function audioProgressListHtml(items, topicMap) {
    if (!Array.isArray(items) || items.length === 0) {
      return '<p class="muted">Aún no hay progreso de audio guardado. Cuando escuches un tema aparecerá aquí.</p>';
    }
    const byTopic = new Map();
    items.forEach(function (item) {
      if (!item || !Number.isFinite(Number(item.topic))) return;
      const key = Number(item.topic);
      if (!byTopic.has(key)) byTopic.set(key, []);
      byTopic.get(key).push(item);
    });
    const rows = [];
    Array.from(byTopic.keys())
      .sort(function (a, b) {
        return a - b;
      })
      .forEach(function (topicId) {
        const topic = topicMap.get(topicId);
        const title = topic && topic.title ? ` — ${esc(topic.title)}` : "";
        const docRows = byTopic
          .get(topicId)
          .map(function (item) {
            const data = item.data || {};
            const progressValue = Math.max(0, Math.min(1, Number(data.progress) || 0));
            const completed = Boolean(data.completed) || progressValue >= 1;
            const pctValue = Math.round(progressValue * 100);
            const status = completed ? "Escuchado" : "En curso";
            const rate = Number(data.rate);
            const rateText = Number.isFinite(rate) ? ` · ${rate.toFixed(1).replace(".", ",")}×` : "";
            const last = item.updated_at ? ` · última vez: ${esc(fmtDateTime(item.updated_at))}` : "";
            return `<li><span class="badge ${completed ? "ok" : ""}">${esc(status)}</span> <strong>${esc(audioDocLabel(item.documento))}</strong> · ${pctValue}%${esc(rateText)}${last}</li>`;
          })
          .join("");
        rows.push(`<li class="audio-progress-topic"><strong>Tema ${topicId}${title}</strong><ul>${docRows}</ul></li>`);
      });
    if (!rows.length) return '<p class="muted">Aún no hay progreso de audio guardado.</p>';
    return `<ul class="audio-progress-list">${rows.join("")}</ul>`;
  }

  function rankBrowserVoices() {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : null;
    let voices = [];
    try {
      voices = synth && typeof synth.getVoices === "function" ? synth.getVoices() : [];
    } catch (_error) {
      voices = [];
    }
    const spanish = (Array.isArray(voices) ? voices : []).filter(function (v) {
      if (!v) return false;
      const lang = String(v.lang || "").toLowerCase();
      const name = String(v.name || "");
      return lang.indexOf("es") === 0 || /spanish|español|espanol/i.test(name);
    });
    const goodRe = /natural|neural|google|online|premium|enhanced|wavenet|azure/i;
    const badRe = /desktop|sapi|pablo|helena|espeak|david|zira|raul|horatio|sabina|laura|microsoft/i;
    return spanish
      .map(function (v) {
        const name = String(v.name || "");
        const uri = String(v.voiceURI || v.name || "");
        let score = 0;
        if (/^es-es/i.test(String(v.lang || ""))) score += 2;
        if (goodRe.test(name) || goodRe.test(uri)) score += 10;
        if (badRe.test(name) || badRe.test(uri)) score -= 5;
        if (v.localService === false) score += 1;
        const isGood = goodRe.test(name) || goodRe.test(uri);
        return { voice: v, id: uri || name, name: name, lang: String(v.lang || ""), score: score, isGood: isGood };
      })
      .sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        return a.name.localeCompare(b.name);
      });
  }

  function friendlyBytes(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1).replace(".", ",")} KB`;
    return `${(value / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
  }

  function audioEngineLabel(engine) {
    return (
      {
        auto: "Automático (recomendado)",
        edge: "Neuronal online gratis (Microsoft Edge)",
        piper: "Neuronal offline (Piper TTS)",
        browser: "Voz del navegador (respaldo offline)",
      }[engine] || String(engine || "Automático")
    );
  }

  async function viewAudioRepaso(token, query) {
    setMain('<div class="loading">Cargando audio-repaso…</div>');
    try {
      if (window.speechSynthesis && typeof window.speechSynthesis.cancel === "function") window.speechSynthesis.cancel();
    } catch (_error) {
      // Navegador sin síntesis de voz.
    }
    let topics = [];
    let progressItems = [];
    let ttsStatus = null;
    try {
      const results = await Promise.all([
        api("/api/topics").catch(function () {
          return [];
        }),
        api("/api/audio/progreso").catch(function () {
          return { items: [] };
        }),
        api("/api/tts/status").catch(function () {
          return null;
        }),
      ]);
      topics = Array.isArray(results[0]) ? results[0] : [];
      progressItems = results[1] && Array.isArray(results[1].items) ? results[1].items : [];
      ttsStatus = results[2];
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "No se pudo cargar el audio-repaso",
          error.message || "Ha ocurrido un error al consultar el contenido.",
          '<a class="btn secondary" href="#/flashcards">Volver a Flashcards</a>',
        ),
      );
      return;
    }
    if (token !== appState.routeToken) return;
    if (!ttsStatus) {
      ttsStatus = {
        settings: { engine: "auto", edgeVoice: "es-ES-AlvaroNeural", piperVoice: "es_ES-davefx-medium", browserVoice: "", rate: 1, pitch: 1, pauseMs: 350 },
        engines: {
          edge: { available: true, voices: [{ id: "es-ES-AlvaroNeural", label: "Álvaro — España, hombre (neuronal)" }] },
          piper: { available: false, installed: false, voices: [] },
          browser: { available: true, offline: true },
        },
        cache: { count: 0, bytes: 0 },
      };
    }

    const topicMap = new Map();
    topics.forEach(function (topic) {
      topicMap.set(Number(topic.id), topic);
    });
    const audioTopicIds = topics
      .map(function (t) { return Number(t && t.id); })
      .filter(function (n) { return Number.isFinite(n); })
      .sort(function (a, b) { return a - b; });
    const requestedTopic = Number(query && query.topic);
    const defaultTopic = Number.isInteger(requestedTopic) && topics.some(function (t) { return Number(t.id) === requestedTopic; })
      ? requestedTopic
      : (audioTopicIds.length ? audioTopicIds[0] : 1);
    const requestedDoc = query && (query.doc === "esquema" || query.doc === "datos" || query.doc === "ambos") ? query.doc : "esquema";
    const speechSupported =
      typeof window !== "undefined" &&
      !!window.speechSynthesis &&
      typeof window.SpeechSynthesisUtterance === "function";

    let ttsSettings = Object.assign(
      { engine: "auto", edgeVoice: "es-ES-AlvaroNeural", piperVoice: "es_ES-davefx-medium", browserVoice: "", rate: 1, pitch: 1, pauseMs: 350 },
      ttsStatus.settings || {},
    );
    let localCache = Object.assign({ count: 0, bytes: 0 }, ttsStatus.cache || {});
    let browserVoices = rankBrowserVoices();
    let prefsTimer = null;

    const audioTopicList = audioTopicIds.length ? audioTopicIds : Array.from({ length: 20 }, function (_v, i) { return i + 1; });
    const topicOptions = audioTopicList.map(function (n) {
      const topic = topicMap.get(n);
      const label = topic && topic.title ? `Tema ${n} — ${topic.title}` : `Tema ${n}`;
      return `<option value="${n}" ${n === defaultTopic ? "selected" : ""}>${esc(label)}</option>`;
    }).join("");
    const docOptions = [
      ["esquema", "Esquema rápido"],
      ["datos", "Datos clave (Lo que debes memorizar)"],
      ["ambos", "Ambos"],
    ]
      .map(function (pair) {
        return `<option value="${pair[0]}" ${requestedDoc === pair[0] ? "selected" : ""}>${esc(pair[1])}</option>`;
      })
      .join("");

    setMain(`
      <div class="page-head">
        <div>
          <a class="muted-link small" href="#/flashcards">← Volver a Flashcards</a>
          <p class="eyebrow">Audio-repaso</p>
          <h1>Audio-repaso de un tema</h1>
          <p class="muted">Escucha el <strong>esquema rápido</strong> y los <strong>datos clave</strong> con una voz neuronal mucho más natural. Si no hay internet, la app usará automáticamente la voz offline de respaldo.</p>
        </div>
        <div class="inline-actions">${origenBadge("ia")}</div>
      </div>
      <section class="card audio-controls-card" aria-labelledby="audio-controls-title">
        <div class="card-header"><h2 id="audio-controls-title">Elegir qué escuchar</h2><span class="badge neutral" id="audio-engine-badge">Voz</span></div>
        <div class="audio-controls-grid">
          <label>Tema
            <select id="audio-topic" aria-label="Tema para el audio-repaso">${topicOptions}</select>
          </label>
          <label>Contenido
            <select id="audio-doc" aria-label="Contenido que se va a leer">${docOptions}</select>
          </label>
          <label class="audio-rate-label">Velocidad de lectura
            <span class="audio-rate-row">
              <input type="range" id="audio-rate" min="0.8" max="1.5" step="0.1" value="${esc(Number(ttsSettings.rate) || 1)}" aria-label="Velocidad de lectura" aria-describedby="audio-rate-value">
              <output id="audio-rate-value" for="audio-rate">${esc((Number(ttsSettings.rate) || 1).toFixed(1).replace(".", ","))}×</output>
            </span>
          </label>
        </div>
        <div class="inline-actions audio-buttons">
          <button type="button" class="btn primary" id="audio-play">Reproducir</button>
          <button type="button" class="btn secondary" id="audio-pause">Pausar</button>
          <button type="button" class="btn secondary" id="audio-stop">Detener</button>
          <button type="button" class="btn ghost small" id="audio-prev">Anterior</button>
          <button type="button" class="btn ghost small" id="audio-next">Siguiente</button>
        </div>

        <div class="audio-status-box" role="status" aria-live="polite" id="audio-status">
          <p id="audio-status-title" class="audio-status-title">Listo para escuchar.</p>
          <p id="audio-current" class="audio-current muted small"></p>
          <p id="audio-engine-live" class="small audio-engine-live"></p>
          <p id="audio-progress-text" class="small"></p>
          <div class="audio-progress-track" aria-hidden="true"><div class="audio-progress-fill" id="audio-progress-fill"></div></div>
        </div>
        <p class="muted small">La lectura se detiene automáticamente si cambias de sección. La velocidad recomendada para repasar es 1,0×; bájala a 0,8× si quieres tomar notas.</p>
      </section>

      <section class="card audio-voice-settings" aria-labelledby="audio-voice-settings-title">
        <div class="card-header"><h2 id="audio-voice-settings-title">Motor y voz</h2><span class="muted small" id="audio-prefs-msg" role="status" aria-live="polite"></span></div>
        <div class="audio-controls-grid">
          <label>Motor de voz
            <select id="audio-engine" aria-label="Motor de voz">
              <option value="auto" ${ttsSettings.engine === "auto" ? "selected" : ""}>Automático (recomendado): neuronal online y si falla, navegador</option>
              <option value="edge" ${ttsSettings.engine === "edge" ? "selected" : ""}>Neuronal online gratis (Microsoft Edge)</option>
              <option value="piper" ${ttsSettings.engine === "piper" ? "selected" : ""}>Neuronal offline (Piper TTS)</option>
              <option value="browser" ${ttsSettings.engine === "browser" ? "selected" : ""}>Voz del navegador (respaldo offline)</option>
            </select>
          </label>
          <label>Voz
            <span class="input-row">
              <select id="audio-voice" aria-label="Voz para el audio-repaso"></select>
              <button type="button" class="btn secondary small" id="audio-test-voice">Probar voz</button>
            </span>
          </label>
        </div>
        <p id="audio-engine-info" class="muted small audio-engine-info"></p>
        <div class="tutorial-warning" id="audio-browser-warning" hidden></div>
        <div class="audio-advanced-grid">
          <label>Tono (voz del navegador y neuronal online; Piper no aplica)
            <span class="audio-rate-row">
              <input type="range" id="audio-pitch" min="0.8" max="1.2" step="0.05" value="${esc(Number(ttsSettings.pitch) || 1)}" aria-label="Tono de la voz">
              <output id="audio-pitch-value" for="audio-pitch">${esc((Number(ttsSettings.pitch) || 1).toFixed(2).replace(".", ","))}</output>
            </span>
          </label>
          <label>Pausa entre frases (milisegundos)
            <span class="audio-rate-row">
              <input type="range" id="audio-pause-ms" min="0" max="1000" step="50" value="${esc(Number(ttsSettings.pauseMs) || 0)}" aria-label="Pausa entre frases">
              <output id="audio-pause-value" for="audio-pause-ms">${esc(String(Number(ttsSettings.pauseMs) || 0))} ms</output>
            </span>
          </label>
        </div>
        <div class="inline-actions audio-cache-actions">
          <span id="audio-cache-info" class="muted small"></span>
          <button type="button" class="btn secondary small" id="audio-clear-cache">Limpiar caché de audio</button>
          <button type="button" class="btn secondary small" id="audio-install-piper" hidden>Instalar voz offline (Piper)</button>
        </div>
        <div id="audio-voice-message" class="form-message" role="status" aria-live="polite" hidden></div>
      </section>

      <section class="card" aria-labelledby="audio-progress-title">
        <div class="card-header"><h2 id="audio-progress-title">Tu progreso de audio</h2><span class="muted small">Se guarda en este ordenador</span></div>
        <div id="audio-progress-list">${audioProgressListHtml(progressItems, topicMap)}</div>
      </section>
    `);

    const topicSelect = document.getElementById("audio-topic");
    const docSelect = document.getElementById("audio-doc");
    const rateInput = document.getElementById("audio-rate");
    const rateOutput = document.getElementById("audio-rate-value");
    const pitchInput = document.getElementById("audio-pitch");
    const pitchOutput = document.getElementById("audio-pitch-value");
    const pauseInput = document.getElementById("audio-pause-ms");
    const pauseOutput = document.getElementById("audio-pause-value");
    const engineSelect = document.getElementById("audio-engine");
    const voiceSelect = document.getElementById("audio-voice");
    const playBtn = document.getElementById("audio-play");
    const pauseBtn = document.getElementById("audio-pause");
    const stopBtn = document.getElementById("audio-stop");
    const prevBtn = document.getElementById("audio-prev");
    const nextBtn = document.getElementById("audio-next");
    const testVoiceBtn = document.getElementById("audio-test-voice");
    const clearCacheBtn = document.getElementById("audio-clear-cache");
    const installPiperBtn = document.getElementById("audio-install-piper");
    const engineInfoEl = document.getElementById("audio-engine-info");
    const engineLiveEl = document.getElementById("audio-engine-live");
    const engineBadgeEl = document.getElementById("audio-engine-badge");
    const browserWarningEl = document.getElementById("audio-browser-warning");
    const cacheInfoEl = document.getElementById("audio-cache-info");
    const prefsMsgEl = document.getElementById("audio-prefs-msg");
    const voiceMsgEl = document.getElementById("audio-voice-message");

    const audioEl = new Audio();
    audioEl.preload = "auto";
    function unlockAudioElement() {
      try {
        if (!audioEl.src) {
          audioEl.src = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
          const p = audioEl.play();
          if (p && typeof p.catch === "function") p.catch(function () {});
        }
      } catch (_error) {
        // Algunos navegadores no permiten desbloquear hasta el primer clic; se mostrará aviso.
      }
    }

    const runtime = {
      active: false,
      paused: false,
      completed: false,
      isTest: false,
      chunks: [],
      index: 0,
      topic: defaultTopic,
      documento: requestedDoc,
      listenedMs: 0,
      activeSince: null,
      sessionId: 0,
      activeEngine: null,
      previousEngine: null,
      prefetch: new Map(),
      failedEngines: new Set(),
      pauseTimer: null,
      pendingNext: null,
      currentMode: null,
    };
    const topicCache = new Map();
    let topicPreparing = false;

    function formatRate(value) {
      return `${Number(value).toFixed(1).replace(".", ",")}×`;
    }
    function currentRate() {
      const value = rateInput ? Number(rateInput.value) : Number(ttsSettings.rate) || 1;
      return Number.isFinite(value) && value >= 0.5 ? Math.min(5, Math.max(0.5, value)) : 1;
    }
    function currentPitch() {
      const value = pitchInput ? Number(pitchInput.value) : Number(ttsSettings.pitch) || 1;
      return Number.isFinite(value) && value > 0 ? Math.min(2, Math.max(0.5, value)) : 1;
    }
    function currentPauseMs() {
      const value = pauseInput ? Number(pauseInput.value) : Number(ttsSettings.pauseMs) || 0;
      return Number.isFinite(value) ? Math.min(3000, Math.max(0, value)) : 0;
    }
    function currentEngineChoice() {
      return engineSelect ? engineSelect.value : ttsSettings.engine || "auto";
    }
    function effectiveEngineKind() {
      const choice = currentEngineChoice();
      return choice === "browser" ? "browser" : choice === "piper" ? "piper" : "edge";
    }
    function syncRateOutput() {
      if (rateOutput) rateOutput.textContent = formatRate(currentRate());
    }
    function syncPitchOutput() {
      if (pitchOutput) pitchOutput.textContent = currentPitch().toFixed(2).replace(".", ",");
    }
    function syncPauseOutput() {
      if (pauseOutput) pauseOutput.textContent = `${Math.round(currentPauseMs())} ms`;
    }
    function setAudioStatus(title, current, progressText, fraction) {
      const titleEl = document.getElementById("audio-status-title");
      if (titleEl) titleEl.textContent = title || "";
      const currentEl = document.getElementById("audio-current");
      if (currentEl) currentEl.textContent = current || "";
      const progressEl = document.getElementById("audio-progress-text");
      if (progressEl) progressEl.textContent = progressText || "";
      const fillEl = document.getElementById("audio-progress-fill");
      if (fillEl) {
        const ratio = Math.max(0, Math.min(1, Number(fraction) || 0));
        fillEl.style.width = `${Math.round(ratio * 100)}%`;
      }
    }
    function showVoiceMessage(kind, text) {
      if (!voiceMsgEl) return;
      voiceMsgEl.hidden = false;
      voiceMsgEl.className = "form-message " + kind;
      voiceMsgEl.textContent = text || "";
    }
    function showPrefsMessage(text) {
      if (prefsMsgEl) prefsMsgEl.textContent = text || "";
    }
    function updateButtons() {
      if (playBtn) playBtn.disabled = topicPreparing;
      if (pauseBtn) {
        pauseBtn.textContent = runtime.paused ? "Reanudar" : "Pausar";
        pauseBtn.disabled = !runtime.active;
      }
      if (stopBtn) stopBtn.disabled = !runtime.active;
      if (prevBtn) prevBtn.disabled = !runtime.active || runtime.index <= 0;
      if (nextBtn) nextBtn.disabled = !runtime.active || runtime.index >= runtime.chunks.length - 1;
    }

    function browserVoiceIdFromOption() {
      if (voiceSelect && voiceSelect.value) return voiceSelect.value;
      return ttsSettings.browserVoice || (browserVoices[0] ? browserVoices[0].id : "");
    }
    function saveVoicePrefs(patch) {
      Object.assign(ttsSettings, patch || {});
      if (prefsTimer) clearTimeout(prefsTimer);
      prefsTimer = setTimeout(async function () {
        prefsTimer = null;
        try {
          const res = await api("/api/tts/settings", { method: "PUT", body: patch || {} });
          if (res && res.settings) Object.assign(ttsSettings, res.settings);
          showPrefsMessage("Preferencias guardadas.");
        } catch (error) {
          showPrefsMessage("No se pudieron guardar las preferencias: " + (error.message || "error"));
        }
      }, 250);
    }

    function renderVoiceOptions() {
      if (!voiceSelect) return;
      const choice = currentEngineChoice();
      const kind = effectiveEngineKind();
      const selected = kind === "piper"
        ? ttsSettings.piperVoice || (ttsStatus.engines.piper.voices[0] ? ttsStatus.engines.piper.voices[0].id : "")
        : kind === "browser"
          ? browserVoiceIdFromOption()
          : ttsSettings.edgeVoice;
      let options = [];
      if (kind === "piper") {
        const piperVoices = (ttsStatus.engines.piper && Array.isArray(ttsStatus.engines.piper.voices)) ? ttsStatus.engines.piper.voices : [];
        if (piperVoices.length) {
          options = piperVoices.map(function (v) {
            return { id: v.id, label: v.label || v.id };
          });
        } else {
          options = [{ id: "", label: "(Piper no instalado: instálalo abajo o usa Automático/Navegador)" }];
        }
      } else if (kind === "browser") {
        if (browserVoices.length) {
          options = browserVoices.map(function (v) {
            return { id: v.id, label: `${v.name} (${v.lang || "es"})${v.isGood ? " — recomendada" : " — voz básica"}` };
          });
        } else {
          options = [{ id: "", label: "(No se han detectado voces en el navegador)" }];
        }
      } else {
        const edgeVoices = (ttsStatus.engines.edge && Array.isArray(ttsStatus.engines.edge.voices)) ? ttsStatus.engines.edge.voices : [];
        options = edgeVoices.map(function (v) {
          return { id: v.id, label: v.label || v.id };
        });
        if (choice === "auto") {
          options = options.map(function (o) { return { id: o.id, label: `${o.label} [se usa si hay internet]` }; });
        }
      }
      if (!options.length) options = [{ id: "", label: "(Sin voces disponibles)" }];
      voiceSelect.innerHTML = options
        .map(function (o) {
          const isSelected = o.id && (o.id === selected || (kind === "browser" && String(o.id) === String(selected)));
          return `<option value="${esc(o.id)}"${isSelected ? " selected" : ""}>${esc(o.label)}</option>`;
        })
        .join("");
      if (!options.some(function (o) { return o.id && o.id === selected; }) && options[0] && options[0].id) {
        voiceSelect.value = options[0].id;
      }
    }

    function updateEngineInfo() {
      const choice = currentEngineChoice();
      const kind = effectiveEngineKind();
      const piperInstalled = Boolean(ttsStatus.engines.piper && ttsStatus.engines.piper.installed);
      if (engineBadgeEl) engineBadgeEl.textContent = engineBadgeText(choice, piperInstalled);
      if (engineInfoEl) engineInfoEl.textContent = engineInfoText(choice, piperInstalled);
      if (browserWarningEl) {
        const browserLow = kind === "browser" && browserVoices.length > 0 && !browserVoices.some(function (v) { return v.isGood; });
        if (kind === "browser" && (browserLow || !browserVoices.length)) {
          browserWarningEl.hidden = false;
          browserWarningEl.innerHTML =
            "<strong>Aviso:</strong> " +
            (browserVoices.length ? "solo se han detectado voces básicas del navegador, que pueden sonar robóticas." : "no se han detectado voces del navegador.") +
            " Para mejor voz nativa, abre la app en <strong>Microsoft Edge</strong> o instala voces naturales en Windows. También puedes usar la voz neuronal online gratis o Piper offline.";
        } else {
          browserWarningEl.hidden = true;
          browserWarningEl.textContent = "";
        }
      }
      if (cacheInfoEl) {
        cacheInfoEl.textContent = `Caché local de audio: ${Number(localCache.count) || 0} archivos (${friendlyBytes(localCache.bytes)})`;
      }
      if (installPiperBtn) installPiperBtn.hidden = piperInstalled;
    }
    function engineBadgeText(choice, piperInstalled) {
      if (choice === "auto") return "Automático · online con respaldo offline";
      if (choice === "edge") return "Neuronal online · requiere internet la 1.ª vez";
      if (choice === "piper") return piperInstalled ? "Offline · sin internet" : "Piper no instalado";
      return "Navegador · offline";
    }
    function engineInfoText(choice, piperInstalled) {
      if (choice === "auto") {
        return "Automático: intenta primero la voz neuronal online gratis (Microsoft Edge). La primera vez necesita internet; después queda guardada en caché local. Si no hay internet o falla, pasa automáticamente a Piper offline si está instalado y, si no, a la voz del navegador.";
      }
      if (choice === "edge") {
        return "Neuronal online gratis (Microsoft Edge): voces muy naturales. La primera vez necesita internet; el audio queda guardado en caché local por frase y se puede reproducir sin conexión. Si falla, la app usará automáticamente el siguiente nivel sin bloquearse.";
      }
      if (choice === "piper") {
        return piperInstalled
          ? "Neuronal offline (Piper TTS): funciona sin internet usando una voz neuronal instalada en este ordenador. La caché de audio también es local."
          : "Piper TTS no está instalado. Puedes pulsar «Instalar voz offline (Piper)» (necesita internet solo para la descarga) o usar la voz neuronal online / voz del navegador.";
      }
      return "Voz del navegador (respaldo offline): funciona sin internet y respeta la privacidad, pero la calidad depende de las voces instaladas en Windows. Se priorizan automáticamente las voces Natural, Neural, Google, Online, Premium o Enhanced. Para mejor voz nativa, abre la app en Microsoft Edge o instala voces naturales en Windows.";
    }
    function updateEngineLive(engine, cached) {
      if (!engineLiveEl) return;
      const label = engine === "edge" ? "Neuronal online gratis (Microsoft Edge)" : engine === "piper" ? "Neuronal offline (Piper TTS)" : "Voz del navegador";
      const cacheText = engine === "browser" ? "solo necesitas este ordenador" : cached ? "desde caché local (sin internet)" : "generada ahora y guardada en caché local";
      engineLiveEl.textContent = `Voz activa: ${label} · ${cacheText}.`;
    }
    function resetEngineLive() {
      if (engineLiveEl) engineLiveEl.textContent = "";
    }

    function saveAudioProgress(completed, silent) {
      if (runtime.isTest || !runtime.chunks.length) return Promise.resolve(null);
      const total = runtime.chunks.length;
      const elapsedMs = runtime.listenedMs + (runtime.activeSince ? Math.max(0, Date.now() - runtime.activeSince) : 0);
      const progressValue = completed ? 1 : Math.max(0, Math.min(1, runtime.index / total));
      const body = {
        topic: runtime.topic,
        documento: runtime.documento,
        data: {
          rate: Math.round(currentRate() * 100) / 100,
          progress: Math.round(progressValue * 1000) / 1000,
          listened_seconds: Math.max(0, Math.round(elapsedMs / 1000)),
          completed: Boolean(completed),
          engine: runtime.activeEngine || currentEngineChoice(),
          last_played_at: new Date().toISOString(),
        },
      };
      return api("/api/audio/progreso", { method: "PUT", body: body })
        .then(function (res) {
          if (!silent && token === appState.routeToken) refreshAudioProgressList();
          return res;
        })
        .catch(function () {
          return null;
        });
    }

    async function refreshAudioProgressList() {
      try {
        const res = await api("/api/audio/progreso");
        if (token !== appState.routeToken) return;
        const listEl = document.getElementById("audio-progress-list");
        if (listEl) {
          listEl.innerHTML = audioProgressListHtml(res && Array.isArray(res.items) ? res.items : [], topicMap);
        }
      } catch (_error) {
        // Si falla la recarga, se conserva la lista visible.
      }
    }

    function accumulateListenTime() {
      if (runtime.activeSince) {
        runtime.listenedMs += Math.max(0, Date.now() - runtime.activeSince);
        runtime.activeSince = null;
      }
    }

    function stopAudioElement() {
      try {
        audioEl.onended = null;
        audioEl.onerror = null;
        audioEl.pause();
        audioEl.currentTime = 0;
        audioEl.removeAttribute("src");
        if (typeof audioEl.load === "function") audioEl.load();
      } catch (_error) {
        // ignora
      }
    }
    function cancelSpeech() {
      try {
        if (window.speechSynthesis && typeof window.speechSynthesis.cancel === "function") window.speechSynthesis.cancel();
      } catch (_error) {
        // navegador sin síntesis
      }
    }
    function stopAnyPlayback() {
      if (runtime.pauseTimer) {
        clearTimeout(runtime.pauseTimer);
        runtime.pauseTimer = null;
      }
      stopAudioElement();
      cancelSpeech();
      runtime.currentMode = null;
    }

    function preferredEngineOrder() {
      const choice = currentEngineChoice();
      if (choice === "browser") return ["browser"];
      if (choice === "piper") return ["piper", "browser"];
      return ["edge", "piper", "browser"];
    }

    function currentVoiceFor(engine) {
      if (engine === "edge") return ttsSettings.edgeVoice || "es-ES-AlvaroNeural";
      if (engine === "piper") {
        const piperVoices = (ttsStatus.engines.piper && Array.isArray(ttsStatus.engines.piper.voices)) ? ttsStatus.engines.piper.voices : [];
        return ttsSettings.piperVoice || (piperVoices[0] ? piperVoices[0].id : "es_ES-davefx-medium");
      }
      return browserVoiceIdFromOption();
    }

    function findBrowserVoice(id) {
      if (!id) return browserVoices[0] ? browserVoices[0].voice : null;
      const found = browserVoices.find(function (v) {
        return String(v.id) === String(id) || String(v.name) === String(id);
      });
      return found ? found.voice : (browserVoices[0] ? browserVoices[0].voice : null);
    }

    async function prepareChunk(sessionId, chunk) {
      const fullOrder = preferredEngineOrder();
      const filtered = fullOrder.filter(function (e) { return !runtime.failedEngines.has(e); });
      const order = filtered.length ? filtered : fullOrder;
      const errors = [];
      for (const engine of order) {
        if (sessionId !== runtime.sessionId) throw new Error("cancelado");
        if (engine === "piper") {
          const installed = Boolean(ttsStatus.engines.piper && ttsStatus.engines.piper.installed);
          if (!installed) {
            errors.push("Piper no está instalado");
            runtime.failedEngines.add("piper");
            continue;
          }
        }
        if (engine === "browser") {
          if (!speechSupported) {
            errors.push("El navegador no permite la lectura en voz alta");
            runtime.failedEngines.add("browser");
            continue;
          }
          return { mode: "browser", engine: "browser", voice: currentVoiceFor("browser"), cached: true };
        }
        try {
          const result = await api("/api/tts/synthesize", {
            method: "POST",
            body: {
              engine,
              text: chunk,
              voice: currentVoiceFor(engine),
              rate: currentRate(),
              pitch: currentPitch(),
            },
          });
          if (sessionId !== runtime.sessionId) throw new Error("cancelado");
          if (!result || !result.url) throw new Error("respuesta sin audio");
          if (!result.cached) {
            localCache.count = (Number(localCache.count) || 0) + 1;
            localCache.bytes = (Number(localCache.bytes) || 0) + (Number(result.bytes) || 0);
          }
          return { mode: "audio", engine, url: result.url, cached: Boolean(result.cached), bytes: Number(result.bytes) || 0 };
        } catch (error) {
          if (error && error.message === "cancelado") throw error;
          runtime.failedEngines.add(engine);
          const reason = error && error.data ? (error.data.detail || error.data.raw_detail || error.data.error) : error && error.message;
          errors.push(`${engine}: ${reason || "error"}`);
        }
      }
      throw new Error(errors.join(" | ") || "No hay ningún motor de voz disponible");
    }

    function prefetchChunk(sessionId, index) {
      if (index >= runtime.chunks.length || runtime.prefetch.has(index)) return;
      const promise = prepareChunk(sessionId, runtime.chunks[index]).catch(function (error) {
        return { error: error };
      });
      runtime.prefetch.set(index, promise);
    }

    async function getPreparedChunk(sessionId, index) {
      if (runtime.prefetch.has(index)) {
        const promise = runtime.prefetch.get(index);
        runtime.prefetch.delete(index);
        const prepared = await promise;
        if (prepared && prepared.error) throw prepared.error;
        return prepared;
      }
      return await prepareChunk(sessionId, runtime.chunks[index]);
    }

    function finishAudio() {
      if (runtime.pauseTimer) {
        clearTimeout(runtime.pauseTimer);
        runtime.pauseTimer = null;
      }
      const wasTest = runtime.isTest;
      runtime.active = false;
      runtime.paused = false;
      runtime.isTest = false;
      runtime.currentMode = null;
      runtime.pendingNext = null;
      if (wasTest) {
        setAudioStatus("Prueba de voz terminada", "Así sonará el audio-repaso con la voz seleccionada.", "", 1);
        updateButtons();
        return;
      }
      accumulateListenTime();
      runtime.completed = true;
      runtime.index = runtime.chunks.length;
      saveAudioProgress(true, false);
      setAudioStatus(
        "Lectura terminada",
        "Has escuchado todo el contenido seleccionado.",
        `Párrafo ${runtime.chunks.length} de ${runtime.chunks.length}`,
        1,
      );
      updateButtons();
    }

    function handleChunkError(sessionId, message) {
      if (sessionId !== runtime.sessionId) return;
      const wasTest = runtime.isTest;
      stopAnyPlayback();
      runtime.sessionId += 1;
      accumulateListenTime();
      runtime.active = false;
      runtime.paused = false;
      runtime.isTest = false;
      runtime.prefetch.clear();
      if (!wasTest) saveAudioProgress(false, false);
      const total = runtime.chunks.length || 1;
      const idx = Math.min(runtime.index, total - 1);
      setAudioStatus(
        wasTest ? "No se pudo probar la voz." : "No se pudo reproducir el audio.",
        message || "Prueba a pulsar Reproducir de nuevo o elige otro motor de voz.",
        `Párrafo ${idx + 1} de ${total}`,
        idx / total,
      );
      showVoiceMessage("error", message || "No se pudo reproducir el audio.");
      updateButtons();
    }

    function noteEngineFallback(prepared) {
      const choice = currentEngineChoice();
      if (choice === "auto" && prepared.engine === "browser") {
        showVoiceMessage("warn", "No se pudo usar la voz neuronal online; se está usando la voz del navegador como respaldo offline.");
      } else if (choice === "auto" && prepared.engine === "piper") {
        showVoiceMessage("warn", "No se pudo usar la voz neuronal online; se está usando Piper offline como respaldo.");
      } else if (choice === "auto" && runtime.previousEngine && runtime.previousEngine !== prepared.engine) {
        showVoiceMessage("warn", "El motor de voz anterior falló; se ha cambiado automáticamente al siguiente nivel disponible.");
      } else if (choice === "edge" && prepared.engine !== "edge") {
        showVoiceMessage("warn", "No se pudo usar la voz neuronal online; la app ha cambiado automáticamente al siguiente nivel de voz disponible.");
      } else if (choice === "piper" && prepared.engine === "browser") {
        showVoiceMessage("warn", "No se pudo usar Piper offline; la app ha cambiado automáticamente a la voz del navegador.");
      }
      runtime.previousEngine = prepared.engine;
    }

    function playAudioChunk(sessionId, index, chunk, prepared) {
      runtime.currentMode = "audio";
      runtime.activeEngine = prepared.engine;
      noteEngineFallback(prepared);
      const total = runtime.chunks.length;
      updateEngineLive(prepared.engine, prepared.cached);
      setAudioStatus(
        `Leyendo con ${prepared.engine === "piper" ? "voz offline Piper" : "voz neuronal online"}…`,
        `«${chunk}»`,
        `Párrafo ${index + 1} de ${total}`,
        index / total,
      );
      try {
        audioEl.onended = null;
        audioEl.onerror = null;
        audioEl.src = prepared.url;
        audioEl.playbackRate = 1;
        audioEl.currentTime = 0;
        audioEl.onended = function () {
          if (sessionId !== runtime.sessionId || !runtime.active) return;
          if (runtime.paused) return;
          onChunkEnded(sessionId, index);
        };
        audioEl.onerror = function () {
          if (sessionId !== runtime.sessionId || !runtime.active) return;
          handleChunkError(sessionId, "No se pudo reproducir el audio generado. Prueba con la voz del navegador o vuelve a intentarlo.");
        };
        const playPromise = audioEl.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(function (error) {
            if (sessionId !== runtime.sessionId || !runtime.active) return;
            if (error && error.name === "AbortError") return;
            handleChunkError(sessionId, "El navegador no dejó reproducir el audio automáticamente. Pulsa «Reproducir» de nuevo. " + (error.message || ""));
          });
        }
        saveAudioProgress(false, true);
        prefetchChunk(sessionId, index + 1);
      } catch (error) {
        handleChunkError(sessionId, "No se pudo iniciar la reproducción del audio: " + (error.message || "error"));
      }
    }

    function playBrowserChunk(sessionId, index, chunk, prepared) {
      runtime.currentMode = "browser";
      runtime.activeEngine = "browser";
      noteEngineFallback(prepared);
      const total = runtime.chunks.length;
      updateEngineLive("browser", true);
      setAudioStatus(
        "Leyendo con la voz del navegador…",
        `«${chunk}»`,
        `Párrafo ${index + 1} de ${total}`,
        index / total,
      );
      const utterance = new window.SpeechSynthesisUtterance(chunk);
      utterance.lang = "es-ES";
      utterance.rate = currentRate();
      utterance.pitch = currentPitch();
      utterance.volume = 1;
      const voice = findBrowserVoice(prepared.voice);
      if (voice) utterance.voice = voice;
      utterance.onend = function () {
        if (sessionId !== runtime.sessionId || !runtime.active) return;
        if (runtime.paused) return;
        onChunkEnded(sessionId, index);
      };
      utterance.onerror = function (event) {
        if (sessionId !== runtime.sessionId) return;
        const name = event && event.error ? String(event.error) : "";
        if (name === "interrupted" || name === "canceled") return;
        handleChunkError(sessionId, "La voz del navegador no pudo leer el texto. Prueba otro navegador, Microsoft Edge o la voz neuronal online.");
      };
      try {
        cancelSpeech();
        window.speechSynthesis.speak(utterance);
        saveAudioProgress(false, true);
        prefetchChunk(sessionId, index + 1);
      } catch (_error) {
        handleChunkError(sessionId, "El navegador ha rechazado la lectura en voz alta.");
      }
    }

    async function speakChunk(sessionId, index) {
      if (sessionId !== runtime.sessionId || !runtime.active) return;
      if (runtime.paused) return;
      if (index >= runtime.chunks.length) {
        finishAudio();
        return;
      }
      runtime.index = index;
      runtime.currentMode = null;
      const chunk = runtime.chunks[index];
      const total = runtime.chunks.length;
      setAudioStatus("Preparando voz…", `«${chunk}»`, `Párrafo ${index + 1} de ${total}`, index / total);
      try {
        const prepared = await getPreparedChunk(sessionId, index);
        if (sessionId !== runtime.sessionId || !runtime.active) return;
        if (runtime.paused) {
          runtime.pendingNext = index;
          return;
        }
        if (prepared.mode === "audio") playAudioChunk(sessionId, index, chunk, prepared);
        else playBrowserChunk(sessionId, index, chunk, prepared);
        updateButtons();
      } catch (error) {
        if (sessionId !== runtime.sessionId) return;
        if (error && error.message === "cancelado") return;
        handleChunkError(sessionId, "No se pudo preparar la voz: " + (error.message || "error desconocido") + " Puedes elegir otra voz o motor en «Motor y voz».");
      }
    }

    function onChunkEnded(sessionId, index) {
      if (sessionId !== runtime.sessionId || !runtime.active) return;
      if (runtime.index !== index) runtime.index = index;
      saveAudioProgress(false, true);
      if (runtime.paused) {
        runtime.pendingNext = index + 1;
        return;
      }
      if (index + 1 >= runtime.chunks.length) {
        finishAudio();
        return;
      }
      const delay = currentPauseMs();
      if (delay > 0) {
        if (runtime.pauseTimer) clearTimeout(runtime.pauseTimer);
        runtime.pauseTimer = setTimeout(function () {
          runtime.pauseTimer = null;
          if (sessionId === runtime.sessionId && runtime.active && !runtime.paused) speakChunk(sessionId, index + 1);
        }, delay);
      } else {
        speakChunk(sessionId, index + 1);
      }
    }

    function stopActiveRuntime(save, silent) {
      if (!runtime.active && !runtime.paused) {
        return;
      }
      const wasTest = runtime.isTest;
      runtime.sessionId += 1;
      stopAnyPlayback();
      runtime.prefetch.clear();
      accumulateListenTime();
      runtime.active = false;
      runtime.paused = false;
      runtime.isTest = false;
      runtime.pendingNext = null;
      runtime.index = Math.min(runtime.index, Math.max(0, runtime.chunks.length - 1));
      if (save && !wasTest) saveAudioProgress(false, silent);
      if (!silent) {
        const total = runtime.chunks.length || 1;
        const idx = Math.min(runtime.index, total - 1);
        setAudioStatus(
          "Lectura detenida",
          runtime.chunks[idx] ? `Te quedaste en el párrafo ${idx + 1} de ${total}.` : "Puedes pulsar Reproducir para empezar de nuevo.",
          `Párrafo ${idx + 1} de ${total}`,
          runtime.index / total,
        );
        updateButtons();
      }
    }

    function startSpeaking(topicDetail, topicId, documento) {
      const text = buildAudioText(topicDetail, documento);
      const chunks = chunkTextForSpeech(text, 220);
      if (!chunks.length) {
        setAudioStatus("Este tema no tiene texto para leer en el contenido elegido.", "Prueba con «Ambos» o con otro tema.", "", 0);
        updateButtons();
        return;
      }
      stopActiveRuntime(true, true);
      runtime.sessionId += 1;
      runtime.active = true;
      runtime.paused = false;
      runtime.completed = false;
      runtime.isTest = false;
      runtime.chunks = chunks;
      runtime.index = 0;
      runtime.topic = topicId;
      runtime.documento = documento;
      runtime.listenedMs = 0;
      runtime.activeSince = Date.now();
      runtime.prefetch.clear();
      runtime.failedEngines.clear();
      runtime.previousEngine = null;
      runtime.activeEngine = null;
      runtime.pendingNext = null;
      showVoiceMessage("info", "Reproduciendo. Si es la primera vez con voz neuronal, se guardará en caché local para próximas reproducciones sin internet.");
      saveAudioProgress(false, false);
      speakChunk(runtime.sessionId, 0);
      updateButtons();
    }

    function preloadTopic(topicId) {
      if (topicCache.has(topicId)) return;
      api(`/api/topics/${encodeURIComponent(topicId)}`)
        .then(function (detail) {
          if (token !== appState.routeToken) return;
          topicCache.set(topicId, detail);
        })
        .catch(function () {
          // Se volverá a intentar al pulsar Reproducir.
        });
    }

    function startAudio() {
      unlockAudioElement();
      const topicId = Number(topicSelect && topicSelect.value) || defaultTopic;
      const documento = docSelect && (docSelect.value === "esquema" || docSelect.value === "datos" || docSelect.value === "ambos")
        ? docSelect.value
        : "esquema";
      if (runtime.active && !runtime.isTest && runtime.topic === topicId && runtime.documento === documento) {
        if (runtime.paused) togglePauseAudio();
        return;
      }
      if (runtime.active) stopActiveRuntime(true, true);
      const cached = topicCache.get(topicId);
      if (cached) {
        startSpeaking(cached, topicId, documento);
        return;
      }
      topicPreparing = true;
      updateButtons();
      setAudioStatus("Cargando el tema…", "Preparando el texto para leerlo en voz alta.", "", 0);
      api(`/api/topics/${encodeURIComponent(topicId)}`)
        .then(function (detail) {
          if (token !== appState.routeToken) return;
          topicCache.set(topicId, detail);
          topicPreparing = false;
          startSpeaking(detail, topicId, documento);
        })
        .catch(function (error) {
          if (token !== appState.routeToken) return;
          topicPreparing = false;
          setAudioStatus("No se pudo cargar el tema.", error.message || "Inténtalo de nuevo.", "", 0);
          updateButtons();
        });
    }

    function togglePauseAudio() {
      if (!runtime.active) return;
      const total = runtime.chunks.length || 1;
      const idx = Math.min(runtime.index, total - 1);
      if (!runtime.paused) {
        runtime.paused = true;
        if (runtime.pauseTimer) {
          clearTimeout(runtime.pauseTimer);
          runtime.pauseTimer = null;
          runtime.pendingNext = idx + 1;
        }
        if (runtime.currentMode === "audio") {
          try { audioEl.pause(); } catch (_error) { /* ignora */ }
        } else if (runtime.currentMode === "browser") {
          try { window.speechSynthesis.pause(); } catch (_error) { /* ignora */ }
        }
        accumulateListenTime();
        if (!runtime.isTest) saveAudioProgress(false, false);
        setAudioStatus("En pausa", runtime.chunks[idx] ? `«${runtime.chunks[idx]}»` : "", `Párrafo ${idx + 1} de ${total}`, idx / total);
      } else {
        runtime.paused = false;
        runtime.activeSince = runtime.isTest ? null : Date.now();
        if (runtime.pendingNext !== null) {
          const nextIndex = runtime.pendingNext;
          runtime.pendingNext = null;
          speakChunk(runtime.sessionId, nextIndex);
        } else if (runtime.currentMode === "audio") {
          const playPromise = audioEl.play();
          if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch(function (error) {
              if (error && error.name !== "AbortError") handleChunkError(runtime.sessionId, "No se pudo reanudar el audio: " + (error.message || ""));
            });
          }
        } else if (runtime.currentMode === "browser") {
          try { window.speechSynthesis.resume(); } catch (_error) { /* ignora */ }
        }
        if (!runtime.isTest) saveAudioProgress(false, false);
        setAudioStatus("Leyendo…", runtime.chunks[idx] ? `«${runtime.chunks[idx]}»` : "", `Párrafo ${idx + 1} de ${total}`, idx / total);
      }
      updateButtons();
    }

    function stopAudio() {
      if (runtime.active || runtime.paused) {
        stopActiveRuntime(true, false);
        return;
      }
      stopAnyPlayback();
      resetEngineLive();
      setAudioStatus("Detenido", "No hay ninguna lectura en curso.", "", 0);
      updateButtons();
    }

    function skipChunk(delta) {
      if (!runtime.active) return;
      const total = runtime.chunks.length || 1;
      const target = Math.max(0, Math.min(total - 1, runtime.index + delta));
      if (target === runtime.index) return;
      runtime.sessionId += 1;
      if (runtime.pauseTimer) { clearTimeout(runtime.pauseTimer); runtime.pauseTimer = null; }
      runtime.pendingNext = null;
      stopAnyPlayback();
      runtime.paused = false;
      runtime.active = true;
      runtime.index = target;
      runtime.prefetch.clear();
      runtime.activeSince = runtime.isTest ? null : Date.now();
      speakChunk(runtime.sessionId, target);
      updateButtons();
    }

    async function testVoice() {
      stopActiveRuntime(true, true);
      unlockAudioElement();
      runtime.sessionId += 1;
      runtime.active = true;
      runtime.paused = false;
      runtime.completed = false;
      runtime.isTest = true;
      runtime.chunks = ["Hola, soy la voz de Opo Estudia. Así sonará tu audio-repaso."];
      runtime.index = 0;
      runtime.listenedMs = 0;
      runtime.activeSince = null;
      runtime.prefetch.clear();
      runtime.failedEngines.clear();
      runtime.previousEngine = null;
      runtime.activeEngine = null;
      runtime.pendingNext = null;
      showVoiceMessage("info", "Probando la voz seleccionada…");
      speakChunk(runtime.sessionId, 0);
      updateButtons();
    }

    async function clearAudioCacheFromUi() {
      if (!window.confirm("¿Quieres borrar la caché local de audio? Se volverá a generar cuando lo necesites.")) return;
      try {
        const res = await api("/api/tts/cache/clear", { method: "POST", body: {} });
        if (token !== appState.routeToken) return;
        if (res && res.cache) localCache = Object.assign(localCache, res.cache);
        updateEngineInfo();
        showVoiceMessage("ok", `Caché de audio borrada (${Number(res.removed) || 0} archivos, ${friendlyBytes(res.bytes)}).`);
      } catch (error) {
        showVoiceMessage("error", "No se pudo borrar la caché de audio: " + (error.message || "error"));
      }
    }

    async function installPiperFromUi() {
      if (!installPiperBtn) return;
      if (!window.confirm("Se descargará Piper TTS y la voz española es_ES-davefx-medium (puede tardar varios minutos y necesita internet). ¿Continuar?")) return;
      installPiperBtn.disabled = true;
      const original = installPiperBtn.textContent;
      installPiperBtn.textContent = "Instalando… puede tardar";
      showVoiceMessage("info", "Instalando voz offline Piper. No cierres la aplicación mientras se descarga…");
      try {
        const res = await api("/api/tts/piper/install", { method: "POST", body: {} });
        if (token !== appState.routeToken) return;
        if (res && res.status) ttsStatus = res.status;
        renderVoiceOptions();
        updateEngineInfo();
        if (res && res.ok) {
          showVoiceMessage("ok", "Voz offline Piper instalada correctamente. Ya puedes elegir «Neuronal offline (Piper TTS)».");
        } else {
          showVoiceMessage("error", (res && res.detail) || "No se pudo instalar Piper. Puedes usar la voz neuronal online o la del navegador.");
        }
      } catch (error) {
        showVoiceMessage("error", "No se pudo instalar Piper: " + (error.message || "error") + ". Puedes seguir usando la voz neuronal online o la del navegador.");
      } finally {
        installPiperBtn.disabled = false;
        installPiperBtn.textContent = original;
      }
    }

    if (window.speechSynthesis) {
      try {
        window.speechSynthesis.onvoiceschanged = function () {
          browserVoices = rankBrowserVoices();
          if (currentEngineChoice() === "browser") renderVoiceOptions();
          updateEngineInfo();
        };
      } catch (_error) {
        // ignora
      }
    }

    if (rateInput) {
      syncRateOutput();
      rateInput.addEventListener("input", function () {
        syncRateOutput();
        saveVoicePrefs({ rate: currentRate() });
      });
    }
    if (pitchInput) {
      syncPitchOutput();
      pitchInput.addEventListener("input", function () {
        syncPitchOutput();
        saveVoicePrefs({ pitch: currentPitch() });
      });
    }
    if (pauseInput) {
      syncPauseOutput();
      pauseInput.addEventListener("input", function () {
        syncPauseOutput();
        saveVoicePrefs({ pauseMs: currentPauseMs() });
      });
    }
    if (engineSelect) {
      engineSelect.addEventListener("change", function () {
        if (runtime.active) stopActiveRuntime(true, false);
        runtime.failedEngines.clear();
        renderVoiceOptions();
        updateEngineInfo();
        saveVoicePrefs({ engine: currentEngineChoice() });
      });
    }
    if (voiceSelect) {
      voiceSelect.addEventListener("change", function () {
        if (runtime.active) stopActiveRuntime(true, false);
        runtime.failedEngines.clear();
        const kind = effectiveEngineKind();
        const value = voiceSelect.value;
        if (kind === "piper") saveVoicePrefs({ piperVoice: value });
        else if (kind === "browser") saveVoicePrefs({ browserVoice: value });
        else saveVoicePrefs({ edgeVoice: value });
        updateEngineInfo();
      });
    }
    if (testVoiceBtn) testVoiceBtn.addEventListener("click", testVoice);
    if (playBtn) playBtn.addEventListener("click", startAudio);
    if (pauseBtn) pauseBtn.addEventListener("click", togglePauseAudio);
    if (stopBtn) stopBtn.addEventListener("click", stopAudio);
    if (prevBtn) prevBtn.addEventListener("click", function () { skipChunk(-1); });
    if (nextBtn) nextBtn.addEventListener("click", function () { skipChunk(1); });
    if (clearCacheBtn) clearCacheBtn.addEventListener("click", clearAudioCacheFromUi);
    if (installPiperBtn) installPiperBtn.addEventListener("click", installPiperFromUi);
    if (topicSelect) {
      topicSelect.addEventListener("change", function () {
        if (runtime.active) stopActiveRuntime(true, false);
        const selectedTopic = Number(topicSelect.value) || defaultTopic;
        preloadTopic(selectedTopic);
      });
    }
    if (docSelect) {
      docSelect.addEventListener("change", function () {
        if (runtime.active) stopActiveRuntime(true, false);
      });
    }

    appState.audioStop = function () {
      const wasTest = runtime.isTest;
      if (runtime.active || runtime.paused) {
        runtime.sessionId += 1;
        stopAnyPlayback();
        runtime.prefetch.clear();
        accumulateListenTime();
        runtime.active = false;
        runtime.paused = false;
        runtime.isTest = false;
        if (!wasTest) saveAudioProgress(false, true);
      } else {
        stopAnyPlayback();
      }
      if (prefsTimer) clearTimeout(prefsTimer);
      resetEngineLive();
    };

    renderVoiceOptions();
    updateEngineInfo();
    updateButtons();
    preloadTopic(defaultTopic);
  }

  // ---------- Enrutador ----------
  async function routeTests(token, segments, query) {
    if (!segments[1]) return viewTests(token);
    if (segments[1] === "exam60") return startQuiz(token, { kind: "exam60" });
    if (segments[1] === "blitz") return startQuiz(token, { kind: "blitz" });
    if (segments[1] === "expres") return startQuiz(token, { kind: "expres" });
    if (segments[1] === "arcade") {
      if (segments[2] === "truefalse") return viewArcadeTrueFalse(token);
      if (segments[2] === "legal") return startQuiz(token, { kind: "arcade_legal" });
      if (segments[2] === "order") return viewArcadeOrder(token);
    }
    if (segments[1] === "topic" && segments[2]) return startQuiz(token, { kind: "topic", id: segments[2] });
    if (segments[1] === "block" && segments[2]) return startQuiz(token, { kind: "block", id: segments[2] });
    if (segments[1] === "official" && segments[2]) return startQuiz(token, { kind: "official", id: segments[2] });
    if (segments[1] === "review") return startQuiz(token, { kind: "review" });
    if (segments[1] === "fallos") return startQuiz(token, { kind: "fallos", params: query || {} });
    if (segments[1] === "fallos-quick") return startQuiz(token, { kind: "fallos", params: query || {}, count: 10 });
    if (segments[1] === "hoja-respuestas") return viewHojaRespuestas(token);
    if (segments[1] === "historico") return viewHistorico(token);
    if (segments[1] === "results") return viewResults(token);
    return viewTests(token);
  }

  async function route() {
    const token = ++appState.routeToken;
    clearQuizTimer();
    clearFlashcardTimers();
    clearProfeGameTimer();
    stopAudioForRoute();
    await flushPendingProgress();
    if (token !== appState.routeToken) return;
    const { segments, query } = parseHash();
    const section = segments[0] || "inicio";
    setActiveNav(section);
    refreshNewsBell();
    try {
      switch (section) {
        case "inicio":
          await viewInicio(token);
          break;
        case "mapa":
          await viewMapa(token);
          break;
        case "bandeja":
          await viewInbox(token);
          break;
        case "temario":
          if (segments[1]) await viewTopic(token, segments[1]);
          else await viewTemario(token);
          break;
        case "tests":
          await routeTests(token, segments, query);
          break;
        case "fallos":
          await viewFallos(token, query);
          break;
        case "flashcards":
          if (segments[1] === "audio") await viewAudioRepaso(token, query);
          else await viewFlashcards(token, query);
          break;
        case "practicos":
          if (segments[1] === "examen") await viewExamenPractico(token);
          else if (segments[1] === "modelos") {
            if (segments[2]) await viewModelo(token, segments[2]);
            else await viewModelos(token);
          } else if (segments[1] === "cortas") {
            if (segments[2]) await viewCorta(token, segments[2]);
            else await viewCortas(token);
          } else if (segments[1] === "simulacro" && segments[2]) await viewSimulacro(token, segments[2]);
          else if (segments[1]) await viewPractico(token, segments[1]);
          else await viewPracticos(token);
          break;
        case "profe":
          if (segments[1] === "tutorial") await viewTutorialProfe(token, query);
          else if (segments[1] === "oral") await viewProfeGame(token, "oral");
          else if (segments[1] === "tribunal") await viewProfeGame(token, "tribunal");
          else await viewProfe(token, query);
          break;
        case "tecnicas":
          await viewTecnicas(token);
          break;
        case "fechas":
          await viewFechas(token);
          break;
        case "guia":
          await viewGuia(token);
          break;
        case "biblioteca":
          if (segments[1] === "ley" && segments[2]) await viewLaw(token, segments[2]);
          else await viewBiblioteca(token);
          break;
        case "auditoria":
          await viewAuditoria(token);
          break;
        case "ajustes":
          await viewAjustes(token);
          break;
        default:
          await viewInicio(token);
      }
    } catch (error) {
      if (token !== appState.routeToken) return;
      setMain(
        emptyState(
          "Ha ocurrido un problema",
          error.message || "Error inesperado",
          '<a class="btn secondary" href="#/inicio">Volver al inicio</a>',
        ),
      );
    }
  }

  document.addEventListener("click", function (event) {
    const target = event.target && event.target.closest ? event.target.closest("[data-report-error]") : null;
    if (!target) return;
    event.preventDefault();
    openReportDialog({
      seccion: target.getAttribute("data-seccion") || "contenido",
      ref: target.getAttribute("data-ref") || "",
      texto: target.getAttribute("data-texto") || "",
    });
  });

  document.addEventListener("click", function (event) {
    const skip = event.target && event.target.closest ? event.target.closest(".skip-link") : null;
    if (!skip) return;
    event.preventDefault();
    const content = document.getElementById("main");
    if (content) {
      content.focus();
      if (typeof content.scrollIntoView === "function") content.scrollIntoView();
    }
  });

  window.addEventListener("hashchange", route);
  window.addEventListener("beforeunload", function () {
    try {
      if (window.speechSynthesis && typeof window.speechSynthesis.cancel === "function") {
        window.speechSynthesis.cancel();
      }
    } catch (_error) {
      // Navegador sin síntesis de voz.
    }
    if (appState.pendingFlushes.length) {
      flushPendingProgress({ keepalive: true, clear: false });
    }
  });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden" && appState.pendingFlushes.length) {
      flushPendingProgress({ keepalive: true, clear: false });
    }
  });
  async function initPerfil() {
    try {
      const info = await api("/api/perfil");
      const perfiles = Array.isArray(info && info.perfiles) ? info.perfiles : [];
      if (!perfiles.length) return;
      const activo = perfiles.find(function (p) { return p.id === info.activo; }) || perfiles[0];
      let securityBanner = document.getElementById("global-security-banner");
      const securityMessages = [];
      if (info.invitado) {
        securityMessages.push(
          "Modo invitado: tu progreso es temporal y no se guarda en tu progreso real. El Profe IA y las claves de API están desactivados.",
        );
      }
      if (info.lan) {
        securityMessages.push(
          info.aviso_red ||
            "ACCESO EN RED LOCAL ACTIVADO SIN AUTENTICACIÓN: cualquier persona con la URL puede entrar y modificar tu progreso. El Profe IA está desactivado y las copias no incluyen la clave de API.",
        );
      }
      if (securityMessages.length) {
        if (!securityBanner) {
          securityBanner = document.createElement("div");
          securityBanner.id = "global-security-banner";
          document.body.insertBefore(securityBanner, document.body.firstChild);
        }
        securityBanner.className = "global-security-banner " + (info.lan ? "banner-danger" : "banner-info");
        securityBanner.setAttribute("role", "alert");
        securityBanner.textContent = securityMessages.join(" ");
      } else if (securityBanner) {
        securityBanner.remove();
      }
      const brandTitle = document.querySelector(".brand-title");
      const brandSubtitle = document.querySelector(".brand-subtitle");
      if (brandTitle) brandTitle.textContent = activo.marca || "Opo Estudia";
      if (brandSubtitle) brandSubtitle.textContent = activo.subtitulo || activo.nombre || "";
      document.title = (activo.marca || "Opo Estudia") + " — " + (activo.subtitulo || activo.nombre || "Estudia tu oposición");
      if (perfiles.length > 1) {
        const box = document.getElementById("perfil-switch");
        const select = document.getElementById("perfil-select");
        if (box && select) {
          select.innerHTML = perfiles
            .map(function (p) {
              return `<option value="${esc(p.id)}"${p.id === info.activo ? " selected" : ""}>${esc(p.nombre)}</option>`;
            })
            .join("");
          box.hidden = false;
          select.addEventListener("change", async function () {
            select.disabled = true;
            try {
              await api("/api/perfil", { method: "POST", body: { perfil: select.value } });
              window.location.reload();
            } catch (error) {
              window.alert("No se pudo cambiar de oposición: " + error.message);
              select.disabled = false;
            }
          });
        }
      }
    } catch (_error) {
      // Si el servidor no expone perfiles, se mantiene el perfil único.
    }
  }

  function startApp() {
    initPerfil();
    loadAccessibilityPrefs();
    applyGamificationChrome(appState.gamificationSettings || {});
    loadGamificationChrome().finally(function () {
      route();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startApp);
  else startApp();
})();
