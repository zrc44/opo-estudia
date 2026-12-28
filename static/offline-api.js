(function () {
  "use strict";

  var originalFetch = window.fetch.bind(window);
  var bundlePromise = null;
  var PROFILE_KEY = "opo_mobile_profile_v1";

  function loadBundle() {
    if (!bundlePromise) {
      bundlePromise = originalFetch("data/bundle.json").then(function (r) {
        if (!r.ok) throw new Error("No se pudo cargar el contenido de la app móvil.");
        return r.json();
      });
    }
    return bundlePromise;
  }

  function jsonResponse(data, status) {
    return new Response(JSON.stringify(data), {
      status: status || 200,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
    });
  }

  function pad(n) { return String(n).padStart(2, "0"); }
  function localDateString(d) {
    d = d || new Date();
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function addDays(dateStr, days) {
    var p = dateStr.split("-").map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + days));
    return d.toISOString().slice(0, 10);
  }
  function currentProfile() {
    try {
      var v = window.localStorage.getItem(PROFILE_KEY);
      return v || "diputacion";
    } catch (_e) { return "diputacion"; }
  }
  function stateKey(profile) { return "opo_mobile_state_v1:" + profile; }
  function defaultState() {
    return {
      settings: { profile: { name: "" }, exam_date: null },
      topics: {},
      questions: {},
      reviews: {},
      flashcards: {},
      attempts: [],
      plan_days: {},
      plan_config: { horas_dia: 2, fecha_examen: null, dias_libres: [] },
      gamification: { settings: { focusMode: false, animations: true, sounds: false, goalMode: "minutes", goalMinutes: 20 }, events: [] },
      fallos_anot: {},
      practico_progress: {},
      practico_exams: [],
      chat_messages: [],
      inbox_answers: {},
      audio_progress: {},
      incidencias: [],
    };
  }
  function loadState(profile) {
    try {
      var raw = window.localStorage.getItem(stateKey(profile));
      if (raw) {
        var parsed = JSON.parse(raw);
        var base = defaultState();
        Object.keys(base).forEach(function (k) { if (parsed[k] === undefined) parsed[k] = base[k]; });
        if (!parsed.settings) parsed.settings = base.settings;
        return parsed;
      }
    } catch (_e) {}
    return defaultState();
  }
  function saveState(profile, state) {
    try { window.localStorage.setItem(stateKey(profile), JSON.stringify(state)); } catch (_e) {}
  }
  function nextId(state) {
    var max = 0;
    state.attempts.forEach(function (a) { if (Number(a.id) > max) max = Number(a.id); });
    return max + 1;
  }
  function parseBody(init) {
    if (!init || init.body === undefined || init.body === null) return {};
    if (typeof init.body === "string") {
      try { return JSON.parse(init.body); } catch (_e) { return {}; }
    }
    return init.body || {};
  }
  function shuffle(list) {
    var arr = list.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
    }
    return arr;
  }

  // ---------- Gamificación ----------
  function gamSettings(state) {
    var s = (state.gamification && state.gamification.settings) || {};
    var mins = Number(s.goalMinutes);
    return {
      focusMode: Boolean(s.focusMode),
      animations: s.animations === undefined ? true : Boolean(s.animations),
      sounds: Boolean(s.sounds),
      goalMode: s.goalMode === "combo" ? "combo" : "minutes",
      goalMinutes: Number.isFinite(mins) ? Math.min(180, Math.max(5, Math.round(mins))) : 20,
    };
  }
  var LEVELS = [
    { minXp: 0, name: "Aspirante" },
    { minXp: 100, name: "Memorilla" },
    { minXp: 300, name: "Testeador" },
    { minXp: 650, name: "Caso Práctico" },
    { minXp: 1200, name: "Funcionario en prácticas" },
  ];
  function levelInfo(xp) {
    xp = Math.max(0, Number(xp) || 0);
    var idx = 0;
    for (var i = 0; i < LEVELS.length; i++) if (xp >= LEVELS[i].minXp) idx = i;
    var cur = LEVELS[idx], nxt = LEVELS[idx + 1] || null;
    return {
      level: idx + 1, name: cur.name, minXp: cur.minXp,
      nextXp: nxt ? nxt.minXp : null, nextName: nxt ? nxt.name : null,
      progress: nxt ? Math.round(Math.min(1, (xp - cur.minXp) / (nxt.minXp - cur.minXp)) * 1000) / 1000 : 1,
    };
  }
  function eventsOf(state) { return Array.isArray(state.gamification && state.gamification.events) ? state.gamification.events : []; }
  function totalXp(state) { return eventsOf(state).reduce(function (s, e) { return s + (Number(e.xp) || 0); }, 0); }
  function activeDays(state, now) {
    var days = new Set(eventsOf(state).map(function (e) { return e.day; }).filter(Boolean));
    var today = localDateString(now || new Date());
    var activeToday = days.has(today);
    var streak = 0, cursor = activeToday ? today : addDays(today, -1);
    while (days.has(cursor)) { streak++; cursor = addDays(cursor, -1); }
    var sorted = Array.from(days).sort(), longest = 0, run = 0, prev = "";
    sorted.forEach(function (day) {
      run = prev && addDays(prev, 1) === day ? run + 1 : 1;
      if (run > longest) longest = run;
      prev = day;
    });
    return { days: days, streak: streak, longest: longest, activeToday: activeToday };
  }
  function recordActivity(state, input, now) {
    now = now || new Date();
    var day = localDateString(now);
    var events = state.gamification.events || (state.gamification.events = []);
    var dup = false;
    if (input.dedupe) dup = events.some(function (e) { return e.dedupe === input.dedupe; });
    var recorded = false;
    if (!dup) {
      events.push({
        created_at: now.toISOString(), day: day, kind: input.kind, xp: Math.max(0, Math.round(Number(input.xp) || 0)),
        minutes: Math.max(0, Number(input.minutes) || 0), source: input.source || null, ref: input.ref || null,
        meta: input.meta || {}, dedupe: input.dedupe || null,
      });
      recorded = true;
    }
    var active = activeDays(state, now);
    var xp = totalXp(state);
    return {
      recorded: recorded, xp_gained: recorded ? Math.max(0, Math.round(Number(input.xp) || 0)) : 0,
      total_xp: xp, level: levelInfo(xp), streak_days: active.streak, active_today: active.activeToday,
      new_badges: [], settings: gamSettings(state),
    };
  }
  function gamBadges(state) {
    var active = activeDays(state);
    var exams = state.attempts.filter(function (a) { return a.mode === "exam"; });
    var passed = exams.some(function (a) { return a.passed; });
    var practices = Object.keys(state.practico_progress || {}).length;
    var flashSeen = Object.values(state.flashcards || {}).filter(function (r) { return (r.times_seen || 0) > 0; }).length;
    var saved = new Set();
    (state.inbox_answers ? Object.values(state.inbox_answers) : []).forEach(function (a) { if (a.correct) saved.add(a); });
    var list = [
      ["primer_paso", "Primer paso", "Completa tu primera actividad de estudio.", eventsOf(state).length >= 1],
      ["racha_3", "Racha de 3", "Estudia 3 días seguidos.", active.longest >= 3],
      ["primera_semana", "Primera semana", "Acumula 7 días distintos con actividad real.", active.days.size >= 7],
      ["diez_simulacros", "10 simulacros", "Completa 10 simulacros de 60 preguntas.", exams.length >= 10],
      ["dominio_bloque", "Dominio de bloque", "Alcanza un 80 % de acierto en un bloque con al menos 10 preguntas vistas.", Object.values(state.questions || {}).some(function (q) { return (q.times_seen || 0) >= 1; })],
      ["cero_fallos_repetidos", "Cero fallos repetidos", "Con al menos 10 preguntas vistas, no repitas ningún fallo.", Object.keys(state.questions || {}).length >= 10],
      ["simulacro_aprobado", "Simulacro aprobado", "Aprueba un simulacro con nota igual o superior a 5/10.", passed],
      ["practico_hecho", "Primer práctico", "Guarda el progreso de un supuesto o pregunta corta.", practices >= 1],
      ["veinte_flashcards", "Veinte tarjetas", "Repasa al menos 20 flashcards distintas.", flashSeen >= 20],
      ["bandeja_5", "Bandeja al día", "Resuelve correctamente 5 casos de la bandeja.", saved.size >= 5],
      ["oral_1", "Cara al tribunal", "Completa una sesión de modo oral o tribunal con el Profe IA.", false],
      ["arcade_1", "Modo arcade", "Completa un reto rápido de tests.", eventsOf(state).some(function (e) { return e.kind === "arcade"; })],
    ];
    return list.map(function (b) { return { id: b[0], nombre: b[1], descripcion: b[2], earned: b[3] }; });
  }
  function yesterdayPlan(state) { return state.plan_days || {}; }
  function todaySnapshot(state, settings, now) {
    var today = localDateString(now || new Date());
    var rows = eventsOf(state).filter(function (e) { return e.day === today; });
    var counts = { tests: 0, topics: 0, flashcards: 0, practicos: 0, simulacros: 0, inbox: 0, arcade: 0 };
    var seenP = {};
    var minutes = 0, xp = 0;
    rows.forEach(function (e) {
      minutes += Number(e.minutes) || 0; xp += Number(e.xp) || 0;
      if (e.kind === "test") counts.tests++;
      else if (e.kind === "simulacro") { counts.tests++; counts.simulacros++; }
      else if (e.kind === "arcade") { counts.tests++; counts.arcade++; }
      else if (e.kind === "topic") counts.topics++;
      else if (e.kind === "flashcard") counts.flashcards++;
      else if (e.kind === "practico") { var k = (e.source || "") + ":" + (e.ref || ""); if (!seenP[k]) { seenP[k] = true; counts.practicos++; } }
      else if (e.kind === "inbox") counts.inbox++;
    });
    minutes = Math.round(minutes * 10) / 10;
    var ratio = 0, complete = false, label = "";
    if (settings.goalMode === "combo") {
      ratio = (Math.min(1, counts.topics) + Math.min(1, counts.tests)) / 2;
      complete = counts.topics >= 1 && counts.tests >= 1;
      label = "1 tema + 1 test";
    } else {
      ratio = settings.goalMinutes > 0 ? minutes / settings.goalMinutes : 0;
      complete = minutes >= settings.goalMinutes;
      label = settings.goalMinutes + " min de estudio";
    }
    return { date: today, minutes: minutes, xp: xp, counts: counts, goal: { mode: settings.goalMode, minutes: settings.goalMinutes, label: label, ratio: Math.round(Math.min(1, ratio) * 1000) / 1000, percent: Math.round(Math.min(1, ratio) * 100), completed: complete } };
  }
  function gamSummary(state, now) {
    now = now || new Date();
    var settings = gamSettings(state), xp = totalXp(state), active = activeDays(state, now);
    var badges = gamBadges(state);
    var today = localDateString(now);
    var start = addDays(today, -6);
    var rows = eventsOf(state).filter(function (e) { return e.day >= start && e.day <= today; });
    var labels = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
    var days = [];
    for (var i = 0; i < 7; i++) {
      var date = addDays(start, i);
      var d = new Date(date + "T12:00:00Z");
      var rs = rows.filter(function (e) { return e.day === date; });
      days.push({ date: date, label: labels[d.getUTCDay()], xp: rs.reduce(function (s, e) { return s + (Number(e.xp) || 0); }, 0), minutes: Math.round(rs.reduce(function (s, e) { return s + (Number(e.minutes) || 0); }, 0) * 10) / 10, actions: rs.length });
    }
    var due = Object.values(state.reviews || {}).filter(function (r) { return r.due_at && r.due_at <= now.toISOString(); }).length;
    var rec;
    if (due > 0) rec = { text: "Tienes " + due + " repaso(s) pendiente(s): empieza por el repaso espaciado.", href: "#/tests/review" };
    else {
      var nextTopic = null;
      var data = currentBundleData(state._profile);
      (data ? data.topics : []).forEach(function (t) { if (!nextTopic && !(state.topics[t.id] && state.topics[t.id].studied)) nextTopic = t; });
      if (nextTopic) rec = { text: "Abre el Tema " + nextTopic.id + " (" + (nextTopic.data.title || "") + ") y marca tu primera página del temario.", href: "#/temario/" + nextTopic.id };
      else rec = { text: "Haz un simulacro de 60 preguntas para medir tu nivel actual.", href: "#/tests/exam60" };
    }
    return { settings: settings, total_xp: xp, level: levelInfo(xp), streak_days: active.streak, longest_streak: active.longest, active_today: active.activeToday, today: todaySnapshot(state, settings, now), weekly: { days: days, recommendation: rec }, badges: badges, unlocked_badges: badges.filter(function (b) { return b.earned; }).length };
  }

  // ---------- Datos y preguntas ----------
  function profileData(profile) {
    var b = window.__opoBundle;
    if (!b) return null;
    return b.profiles[profile] || b.profiles.diputacion || null;
  }
  function currentBundleData(profile) { return profileData(profile); }
  function dataFor(state) { return profileData(state._profile || currentProfile()); }
  function publicQ(q, withAnswers) {
    var base = { id: q.id, topic: q.topic == null ? null : q.topic, question: q.question, options: q.options || [], source: q.source || "topic", origen: q.origen || "ia" };
    if (withAnswers) { base.answer = q.answer; base.explanation = q.explanation || ""; }
    return base;
  }
  function questionMapFor(profile) {
    var data = profileData(profile);
    var map = new Map();
    if (data) data.questions.forEach(function (q) { map.set(q.id, q); });
    return map;
  }
  function normalizeBlockId(v) { return String(v == null ? "" : v); }
  function getQuestionPool(profile, params) {
    var data = profileData(profile);
    if (!data) return [];
    var topic = params.get("topic");
    var block = params.get("block");
    var mode = params.get("mode");
    var countParam = params.get("count");
    var source = params.get("source");
    var rows = data.questions.slice();
    if (mode !== "fallos" && source !== "fallos") {
      rows = rows.filter(function (q) { return q.source === "topic"; });
      if (topic !== null && topic !== "") rows = rows.filter(function (q) { return Number(q.topic) === Number(topic); });
      else if (block !== null && block !== "") {
        var bl = (data.oposicion.temario_bloques || []).find(function (b) { return String(b.id) === String(block); });
        var temas = bl && Array.isArray(bl.temas) ? bl.temas.map(Number) : [];
        rows = rows.filter(function (q) { return temas.indexOf(Number(q.topic)) >= 0; });
      } else if (mode === "exam" || countParam !== null) {
        rows = shuffle(rows).slice(0, Math.min(200, Math.max(1, Number(countParam || 60) || 60)));
      }
      if (source === "all") rows = data.questions.slice();
    }
    return rows.filter(function (q) { return q.answer !== null && q.answer !== undefined && Array.isArray(q.options) && q.options.length > 0; });
  }
  function nextReview(currentBox, correct, now) {
    var safe = Math.min(5, Math.max(0, Math.floor(Number(currentBox) || 0)));
    var box = correct ? Math.min(safe + 1, 5) : 0;
    var due = new Date(now.getTime());
    if (box === 0) due.setTime(due.getTime() + 10 * 60 * 1000);
    else due.setTime(due.getTime() + [0, 1, 3, 7, 15, 30][box] * 86400000);
    return { box: box, due_at: due.toISOString() };
  }
  function updateQuestionProgress(state, qid, result, isCorrect, nowIso) {
    var entry = state.questions[qid] || (state.questions[qid] = { times_seen: 0, times_correct: 0, last_result: null, last_seen_at: null });
    entry.times_seen = (entry.times_seen || 0) + 1;
    if (isCorrect === true) entry.times_correct = (entry.times_correct || 0) + 1;
    entry.last_result = result;
    entry.last_seen_at = nowIso;
    if (result === "blank") return;
    var existing = state.reviews[qid];
    var sch = nextReview(existing ? existing.box : 0, result === "correct", new Date(nowIso));
    state.reviews[qid] = { box: sch.box, due_at: sch.due_at, updated_at: nowIso };
  }
  function computeScore(correct, wrong, total, divisor) {
    var raw = correct - wrong / (divisor || 3);
    var score = total > 0 ? Math.max(0, raw) * 10 / total : 0;
    return { correct: correct, wrong: wrong, blank: Math.max(0, total - correct - wrong), total: total, score: score, passed: score >= 5 };
  }
  function parsePenalty(pen) {
    var m = String(pen || "").match(/1\s*\/\s*(\d+)/);
    return m ? Number(m[1]) : 3;
  }

  function gradeAttempt(profile, state, body) {
    var data = profileData(profile);
    var qmap = questionMapFor(profile);
    var answers = body.answers || {};
    var ids = new Set(Object.keys(answers));
    var spec = body.quiz_spec || {};
    if (Array.isArray(spec.qids)) spec.qids.forEach(function (id) { ids.add(String(id)); });
    if (ids.size === 0 && typeof spec.exam_id === "string") {
      var exam = data.exams.find(function (e) { return e.id === spec.exam_id; });
      if (exam) (exam.questions || []).forEach(function (q) { if (q && q.answer !== null && q.answer !== undefined) ids.add(String(q.id)); });
    }
    var questions = Array.from(ids).map(function (id) { return qmap.get(id); }).filter(function (q) { return q && q.answer !== null && q.answer !== undefined && Array.isArray(q.options); });
    if (!questions.length) throw new Error("No hay preguntas válidas para calificar el intento");
    var mode = body.mode || "topic";
    var divisor = 3;
    if (mode === "official" && spec.exam_id) {
      var ex = data.exams.find(function (e) { return e.id === spec.exam_id; });
      if (ex) divisor = parsePenalty(ex.penalizacion);
    }
    var details = [], correct = 0, wrong = 0, blank = 0;
    var now = new Date(), nowIso = now.toISOString();
    var recordProgress = body.update_progress !== false;
    questions.forEach(function (q) {
      var raw = answers[q.id];
      var chosen = typeof raw === "number" && raw >= 0 && raw < q.options.length ? raw : null;
      var isCorrect = null;
      if (chosen === null) { blank++; }
      else {
        isCorrect = chosen === q.answer;
        if (isCorrect) correct++; else wrong++;
      }
      details.push({ id: q.id, question: q.question, options: q.options, chosen: chosen, answer: q.answer, explanation: q.explanation || "", topic: q.topic == null ? null : q.topic, correct: isCorrect, origen: q.origen || "ia" });
      if (recordProgress && chosen !== null) updateQuestionProgress(state, q.id, isCorrect ? "correct" : "wrong", isCorrect, nowIso);
    });
    var total = questions.length;
    var score = computeScore(correct, wrong, total, divisor);
    var prevBest = mode === "exam" ? state.attempts.filter(function (a) { return a.mode === "exam"; }).reduce(function (m, a) { return Math.max(m, Number(a.score) || 0); }, 0) : 0;
    var attempt = {
      id: nextId(state), created_at: nowIso, mode: mode,
      meta: JSON.stringify({ quiz_spec: spec, time_sec: body.time_sec ?? null, time_per_question: body.time_per_question ?? null, penalty_divisor: divisor }),
      total: total, correct: correct, wrong: wrong, blank: blank, score: score.score, passed: score.passed ? 1 : 0, detail: JSON.stringify(details),
    };
    state.attempts.push(attempt);
    var base = activityXp(mode, correct, score.passed, total);
    var minutes = Number(body.time_sec) > 0 ? Math.max(0.5, Math.min(180, Math.round((Number(body.time_sec) / 60) * 10) / 10)) : base.minutes;
    var reward = recordActivity(state, { kind: base.kind, xp: base.xp, minutes: minutes, source: mode });
    var record = mode === "exam" && score.score > prevBest;
    return Object.assign({}, score, { details: details, gamification: reward, record: record });
  }
  function activityXp(mode, correct, passed, total) {
    if (mode === "exam") return { kind: "simulacro", xp: 10 + correct * 2 + (passed ? 15 : 0), minutes: Math.max(1, total) };
    if (mode === "official") return { kind: "test", xp: 8 + correct * 2 + (passed ? 8 : 0), minutes: Math.max(1, total * 0.9) };
    if (String(mode).indexOf("arcade") === 0) return { kind: "arcade", xp: 4 + correct * 2, minutes: Math.max(0.5, total * 0.5) };
    return { kind: "test", xp: 5 + correct + (passed ? 5 : 0), minutes: Math.max(0.5, total * 0.75) };
  }

  // ---------- Fallos ----------
  function extractArticulos(text) {
    var out = [], seen = {};
    var re = /\b(?:artículos?|arts?\.)\s*([0-9]+[0-9a-zA-Z]*(?:\s*(?:,|y|e|-)\s*[0-9]+[0-9a-zA-Z]*)*)/gi;
    var m;
    while ((m = re.exec(String(text || ""))) !== null) {
      var val = "art. " + m[1].trim().replace(/\s+/g, " ");
      if (!seen[val]) { seen[val] = true; out.push(val); }
      if (out.length >= 40) break;
    }
    return out;
  }
  function computeFallos(profile, state) {
    var qmap = questionMapFor(profile);
    var entries = new Map();
    state.attempts.forEach(function (attempt) {
      var details = [];
      try { details = JSON.parse(attempt.detail || "[]"); } catch (_e) {}
      details.forEach(function (d) {
        if (!d || typeof d.id !== "string" || d.chosen === null || d.chosen === undefined) return;
        if (d.correct !== true && d.correct !== false) return;
        var q = qmap.get(d.id);
        var e = entries.get(d.id);
        if (!e) {
          e = {
            id: d.id, topic: q && q.topic != null ? q.topic : d.topic != null ? d.topic : null,
            question: q ? q.question : d.question || "", options: q ? q.options : d.options || [],
            answer: q ? q.answer : d.answer, explanation: q ? q.explanation || "" : d.explanation || "",
            articulos_citados: extractArticulos((q && q.explanation) || d.explanation || ""),
            origen: (q && q.origen) || (d.origen === "oficial" ? "oficial" : "ia"),
            source: (q && q.source) || (d.origen === "oficial" ? "exam" : "topic"),
            fail_events: [], modos: {}, fail_count: 0, recovered: false, recovered_at: null, correct_since_last_fail: 0, first_failed_at: null, last_failed_at: null,
          };
          entries.set(d.id, e);
        }
        if (d.correct === false) {
          e.fail_events.push(attempt.created_at); e.fail_count = e.fail_events.length; e.modos[attempt.mode] = true;
          e.correct_since_last_fail = 0; e.recovered = false; e.recovered_at = null;
          if (!e.first_failed_at) e.first_failed_at = attempt.created_at;
          e.last_failed_at = attempt.created_at;
        } else if (e.fail_count > 0) {
          e.correct_since_last_fail++; if (!e.recovered) { e.recovered = true; e.recovered_at = attempt.created_at; }
        }
      });
    });
    var arr = Array.from(entries.values()).filter(function (e) { return e.fail_count > 0; }).map(function (e) {
      var ann = state.fallos_anot[e.id] || {};
      return Object.assign({}, e, { modos: Object.keys(e.modos), motivo: ann.motivo || "", nota: ann.nota || "" });
    });
    arr.sort(function (a, b) { return b.fail_count - a.fail_count; });
    return arr;
  }
  var FALLO_MOTIVOS = ["no_lo_sabia", "lo_confundi", "lei_mal", "dude_entre_dos"];
  function filterFallos(items, params) {
    var list = items.slice();
    var topic = params.get("topic"); if (topic && /^\d+$/.test(topic)) list = list.filter(function (i) { return i.topic === Number(topic); });
    var origen = params.get("origen"); if (origen === "oficial" || origen === "ia") list = list.filter(function (i) { return i.origen === origen; });
    var motivo = params.get("motivo");
    if (motivo === "sin_clasificar") list = list.filter(function (i) { return !i.motivo; });
    else if (motivo && FALLO_MOTIVOS.indexOf(motivo) >= 0) list = list.filter(function (i) { return i.motivo === motivo; });
    var frecuencia = params.get("frecuencia");
    if (frecuencia === "1") list = list.filter(function (i) { return i.fail_count === 1; });
    else if (frecuencia === "2") list = list.filter(function (i) { return i.fail_count === 2; });
    else if (frecuencia === "3" || frecuencia === "3plus") list = list.filter(function (i) { return i.fail_count >= 3; });
    else if (frecuencia === "repetidos") list = list.filter(function (i) { return i.fail_count >= 2; });
    var estado = params.get("estado");
    if (estado === "recuperados") list = list.filter(function (i) { return i.recovered; });
    else if (estado === "pendientes") list = list.filter(function (i) { return !i.recovered; });
    var q = (params.get("q") || "").trim().toLowerCase();
    if (q) list = list.filter(function (i) { return String(i.question).toLowerCase().indexOf(q) >= 0 || String(i.id).toLowerCase().indexOf(q) >= 0; });
    var art = (params.get("articulo") || "").trim().toLowerCase();
    if (art) list = list.filter(function (i) { return (i.articulos_citados || []).some(function (a) { return a.toLowerCase().indexOf(art) >= 0; }); });
    return list;
  }
  function fallosStats(all) {
    var porMotivo = { sin_clasificar: 0 };
    FALLO_MOTIVOS.forEach(function (m) { porMotivo[m] = 0; });
    var porTema = new Map();
    all.forEach(function (i) {
      if (i.motivo && porMotivo[i.motivo] !== undefined) porMotivo[i.motivo]++; else porMotivo.sin_clasificar++;
      if (typeof i.topic === "number") porTema.set(i.topic, (porTema.get(i.topic) || 0) + 1);
    });
    return {
      total_fallos: all.length,
      total_eventos: all.reduce(function (s, i) { return s + i.fail_count; }, 0),
      recuperados: all.filter(function (i) { return i.recovered; }).length,
      fallos_repetidos: all.filter(function (i) { return i.fail_count >= 2; }).length,
      repetidos_recuperados: all.filter(function (i) { return i.fail_count >= 2 && i.recovered; }).length,
      por_motivo: porMotivo,
      por_tema: Array.from(porTema.entries()).sort(function (a, b) { return a[0] - b[0]; }).map(function (e) { return { topic: e[0], count: e[1] }; }),
    };
  }
  function weakPointsFromFallos(all) {
    var map = {};
    all.forEach(function (item) {
      (item.articulos_citados || []).forEach(function (art) {
        var e = map[art] || (map[art] = { articulo: art, fallos: 0, preguntas: {}, pendientes: 0 });
        e.fallos += item.fail_count || 1; e.preguntas[item.id] = true; if (!item.recovered) e.pendientes++;
      });
    });
    return Object.values(map).sort(function (a, b) { return b.pendientes - a.pendientes || b.fallos - a.fallos; })
      .slice(0, 15).map(function (e) { return { articulo: e.articulo, fallos: e.fallos, preguntas: Object.keys(e.preguntas).length, pendientes: e.pendientes }; });
  }

  // ---------- Plan ----------
  function normalizeDiasLibres(value) {
    if (!Array.isArray(value)) return [];
    var seen = {}, out = [];
    value.forEach(function (d) {
      if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && !seen[d]) { seen[d] = true; out.push(d); }
    });
    return out.sort().slice(0, 120);
  }
  function generatePlan(state, data) {
    var topics = data.topics.slice().sort(function (a, b) { return a.id - b.id; });
    var today = localDateString();
    var totalDays = topics.length || 1;
    var cfg = state.plan_config || {};
    if (cfg.fecha_examen) {
      var diff = Math.floor((Date.parse(cfg.fecha_examen + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86400000);
      if (diff > 0 && diff < topics.length) totalDays = diff;
    }
    totalDays = Math.max(1, totalDays);
    var topicsPerDay = Math.max(1, Math.ceil(topics.length / totalDays));
    var free = {};
    normalizeDiasLibres(cfg.dias_libres).forEach(function (d) { free[d] = true; });
    var days = {}, idx = 0, offset = 0, activeDay = 0;
    var maxDays = Math.max(90, totalDays + Object.keys(free).length + 25);
    while (idx < topics.length && offset < maxDays) {
      var date = addDays(today, offset);
      offset++;
      if (free[date]) {
        days[date] = { date: date, tasks: ["Día libre (descanso): sin tema nuevo"], done: true };
        continue;
      }
      var tasks = [];
      for (var j = 0; j < topicsPerDay && idx < topics.length; j++, idx++) {
        var t = topics[idx];
        tasks.push(t.data.title ? "Tema " + t.id + ": " + t.data.title : "Tema " + t.id);
      }
      if (activeDay > 0) tasks.push("Repaso espaciado: preguntas pendientes");
      if ((activeDay + 1) % 7 === 0) tasks.push("Simulacro oficial de 60 preguntas (60 min)");
      activeDay++;
      days[date] = { date: date, tasks: tasks, done: false };
    }
    state.plan_days = days;
    return days;
  }
  function ensurePlan(state, data) {
    if (!state.plan_config) state.plan_config = { horas_dia: 2, fecha_examen: null, dias_libres: [] };
    var cfg = state.plan_config;
    state.plan_config = {
      horas_dia: Number(cfg.horas_dia) > 0 ? Number(cfg.horas_dia) : 2,
      fecha_examen: cfg.fecha_examen || null,
      dias_libres: normalizeDiasLibres(cfg.dias_libres),
    };
    if (Object.keys(state.plan_days || {}).length === 0) generatePlan(state, data);
    return state.plan_days;
  }
  function planInsights(state, data) {
    var qmap = questionMapFor(state._profile);
    var seen = {}, last = {};
    Object.keys(state.questions || {}).forEach(function (id) {
      var q = qmap.get(id);
      if (!q || q.source !== "topic" || q.topic == null) return;
      var entry = state.questions[id];
      seen[q.topic] = (seen[q.topic] || 0) + (entry.times_seen || 0);
      var ts = entry.last_seen_at;
      if (ts && (!last[q.topic] || ts > last[q.topic])) last[q.topic] = ts;
    });
    var aMedias = data.topics
      .filter(function (t) { return !(state.topics[t.id] && state.topics[t.id].studied) && (seen[t.id] || 0) > 0; })
      .map(function (t) { return { id: t.id, title: t.data.title || ("Tema " + t.id), seen: seen[t.id] || 0 }; })
      .sort(function (a, b) { return b.seen - a.seen; })
      .slice(0, 8);
    var cutoff = Date.now() - 10 * 86400000;
    var olvidados = data.topics
      .filter(function (t) { return Boolean(state.topics[t.id] && state.topics[t.id].studied); })
      .map(function (t) {
        var stamps = [state.topics[t.id] && state.topics[t.id].studied_at, last[t.id]].filter(Boolean).sort();
        var lastTouched = stamps.length ? stamps[stamps.length - 1] : null;
        return { id: t.id, title: t.data.title || ("Tema " + t.id), last_touched: lastTouched };
      })
      .filter(function (t) { return !t.last_touched || new Date(t.last_touched).getTime() < cutoff; })
      .sort(function (a, b) { return String(a.last_touched || "").localeCompare(String(b.last_touched || "")); })
      .slice(0, 8);
    return { a_medias: aMedias, olvidados: olvidados };
  }
  function planPayload(state, data) {
    var days = ensurePlan(state, data);
    return {
      config: state.plan_config,
      days: Object.values(days).sort(function (a, b) { return a.date < b.date ? -1 : 1; }),
      insights: planInsights(state, data),
    };
  }
  function todayPlan(state, data) {
    var days = ensurePlan(state, data);
    var today = localDateString();
    if (days[today]) return days[today];
    var pending = Object.values(days).filter(function (d) { return !d.done; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; })[0];
    return pending || { date: today, tasks: [], done: false };
  }

  // ---------- Flashcards ----------
  function flashcardList(profile, state, params) {
    var data = profileData(profile), nowIso = new Date().toISOString();
    var all = data.flashcards.map(function (card) {
      var r = state.flashcards[card.id];
      var review = r ? { box: r.box, due_at: r.due_at, updated_at: r.updated_at, times_seen: r.times_seen || 0, times_correct: r.times_correct || 0, last_result: r.last_result, due: !r.due_at || r.due_at <= nowIso } : { box: 0, due_at: null, updated_at: null, times_seen: 0, times_correct: 0, last_result: null, due: true };
      return Object.assign({}, card, { review: review });
    });
    var cards = all.slice();
    var topic = params.get("topic"); if (topic && /^\d+$/.test(topic)) cards = cards.filter(function (c) { return c.topic === Number(topic); });
    var block = params.get("block"); if (block) cards = cards.filter(function (c) { return String(c.block) === String(block); });
    var subtipo = params.get("subtipo") || params.get("tipo"); if (subtipo && subtipo !== "todos") cards = cards.filter(function (c) { return c.subtipo === subtipo; });
    var origen = params.get("origen_dato"); if (origen) cards = cards.filter(function (c) { return c.origen_dato === origen; });
    if (params.get("due") === "1") cards = cards.filter(function (c) { return c.review.due; });
    if (params.get("weak") === "1") cards = cards.filter(function (c) { return c.review.times_seen > 0 && (c.review.last_result === "wrong" || c.review.box <= 1); });
    var q = (params.get("q") || "").trim().toLowerCase();
    if (q) cards = cards.filter(function (c) { return String(c.front).toLowerCase().indexOf(q) >= 0 || String(c.back).toLowerCase().indexOf(q) >= 0; });
    if (params.get("limit") && /^\d+$/.test(params.get("limit"))) cards = cards.slice(0, Number(params.get("limit")));
    return {
      cards: cards, total: cards.length,
      due: all.filter(function (c) { return c.review.due; }).length,
      stats: { total: all.length, due: all.filter(function (c) { return c.review.due; }).length, seen: all.filter(function (c) { return c.review.times_seen > 0; }).length, mastered: all.filter(function (c) { return c.review.box >= 5; }).length },
    };
  }
  function repaso5Cards(profile, state, limit) {
    var all = flashcardList(profile, state, new URLSearchParams()).cards;
    var due = all.filter(function (c) { return c.review.due; });
    var weak = all.filter(function (c) { return c.review.times_seen > 0 && (c.review.last_result === "wrong" || c.review.box <= 1); });
    var pick = [], seen = {};
    function add(list) { list.forEach(function (c) { if (!seen[c.id]) { seen[c.id] = true; pick.push(c); } }); }
    add(due); add(weak); add(shuffle(all));
    var sel = shuffle(pick).slice(0, Math.min(Math.max(1, limit || 15), 30));
    return { cards: sel, total: sel.length, disponibles: all.length };
  }

  // ---------- Biblioteca ----------
  function lawsPayload(data) {
    return (data.lawsMeta || []).map(function (law) {
      return {
        id: law.id, short: law.short || law.title || law.id, title: law.title || law.id, rango: law.rango || "",
        topics: Array.isArray(law.topics) ? law.topics : [], url_boe: law.url_boe || ("https://www.boe.es/buscar/act.php?id=" + encodeURIComponent(law.id)),
        fecha_publicacion: law.fecha_publicacion || "", fecha_actualizacion: law.fecha_actualizacion || "", fecha_descarga: null,
        fecha_comprobacion: null, version_detectada: null, actualizacion_pendiente: false, file: law.file || null, chars: law.chars || 0,
      };
    });
  }

  // ---------- Bandeja ----------
  function casesForDay(bundle, day, count) {
    var list = bundle.inbox || [];
    var p = day.split("-").map(Number);
    var n = Math.floor(Date.UTC(p[0] || 2026, (p[1] || 1) - 1, p[2] || 1) / 86400000);
    var start = ((n % list.length) + list.length) % list.length;
    var total = Math.max(1, Math.min(count || 4, list.length));
    var out = [];
    for (var i = 0; i < total; i++) out.push(list[(start + i) % list.length]);
    return out;
  }
  function publicInboxCase(item, answered) {
    var chosenOpt = answered && answered.chosen ? item.opciones.find(function (o) { return o.id === answered.chosen; }) : null;
    return {
      id: item.id, titulo: item.titulo, contexto: item.contexto, pregunta: item.pregunta, practico_id: item.practico_id || null,
      opciones: item.opciones.map(function (o) {
        var base = { id: o.id, texto: o.texto };
        if (answered) { base.correcta = o.correcta; base.consecuencia = o.consecuencia; base.norma = o.norma; }
        return base;
      }),
      answered: Boolean(answered), chosen: answered ? answered.chosen : null, correct: answered ? answered.correct : null,
      consequence: answered && chosenOpt ? { texto: chosenOpt.consecuencia, norma: chosenOpt.norma, correcta: chosenOpt.correcta } : null,
    };
  }

  // ---------- Export / import ----------
  function buildExport(profile, state, data) {
    return {
      version: 1, exported_at: new Date().toISOString(),
      settings: [
        { key: "profile", value: JSON.stringify(state.settings.profile || { name: "" }) },
        { key: "exam_date", value: JSON.stringify(state.settings.exam_date ?? null) },
        { key: "gamification", value: JSON.stringify(state.gamification.settings || {}) },
      ],
      topics: Object.keys(state.topics).map(function (id) { return Object.assign({ id: Number(id) }, state.topics[id]); }),
      questions: Object.keys(state.questions).map(function (id) { return Object.assign({ id: id }, state.questions[id]); }),
      attempts: state.attempts.slice(),
      reviews: Object.keys(state.reviews).map(function (id) { return Object.assign({ question_id: id }, state.reviews[id]); }),
      plan_days: Object.values(state.plan_days || {}),
      chat_messages: [],
      fallos_anotaciones: Object.keys(state.fallos_anot).map(function (id) { return Object.assign({ question_id: id }, state.fallos_anot[id]); }),
      practico_progress: Object.keys(state.practico_progress || {}).map(function (k) { var p = state.practico_progress[k]; return { kind: p.kind, ref: p.ref, data: p.data, updated_at: p.updated_at }; }),
      practico_exams: [],
      gamification_events: eventsOf(state).map(function (e) { return { created_at: e.created_at, day: e.day, kind: e.kind, xp: e.xp, minutes: e.minutes, source: e.source, ref: e.ref, meta: JSON.stringify(e.meta || {}), dedupe: e.dedupe || null }; }),
      inbox_answers: Object.keys(state.inbox_answers || {}).map(function (k) { return Object.assign({}, state.inbox_answers[k]); }),
    };
  }
  function applyImport(profile, state, data) {
    if (!data || typeof data !== "object") throw new Error("Archivo inválido");
    var next = defaultState();
    next.settings = state.settings;
    if (Array.isArray(data.settings)) data.settings.forEach(function (s) {
      if (!s || typeof s.key !== "string") return;
      try {
        var v = JSON.parse(s.value);
        if (s.key === "profile") next.settings.profile = v;
        else if (s.key === "exam_date") next.settings.exam_date = v;
        else if (s.key === "gamification") next.gamification.settings = v;
      } catch (_e) {}
    });
    (Array.isArray(data.topics) ? data.topics : []).forEach(function (t) { if (t && t.id != null) next.topics[t.id] = { studied: Boolean(t.studied), studied_at: t.studied_at || null }; });
    (Array.isArray(data.questions) ? data.questions : []).forEach(function (q) { if (q && q.id) next.questions[q.id] = { times_seen: q.times_seen || 0, times_correct: q.times_correct || 0, last_result: q.last_result || null, last_seen_at: q.last_seen_at || null }; });
    next.attempts = Array.isArray(data.attempts) ? data.attempts.map(function (a) { return Object.assign({}, a); }) : [];
    (Array.isArray(data.reviews) ? data.reviews : []).forEach(function (r) { if (r && r.question_id) next.reviews[r.question_id] = { box: r.box || 0, due_at: r.due_at || null, updated_at: r.updated_at || null }; });
    (Array.isArray(data.plan_days) ? data.plan_days : []).forEach(function (d) { if (d && d.date) next.plan_days[d.date] = { date: d.date, tasks: Array.isArray(d.tasks) ? d.tasks : [], done: Boolean(d.done) }; });
    (Array.isArray(data.fallos_anotaciones) ? data.fallos_anotaciones : []).forEach(function (f) { if (f && f.question_id) next.fallos_anot[f.question_id] = { motivo: f.motivo || "", nota: f.nota || "", updated_at: f.updated_at || null }; });
    (Array.isArray(data.practico_progress) ? data.practico_progress : []).forEach(function (p) { if (p && p.kind && p.ref) { p.data = typeof p.data === "string" ? JSON.parse(p.data) : p.data; next.practico_progress[p.kind + ":" + p.ref] = { kind: p.kind, ref: p.ref, data: p.data, updated_at: p.updated_at }; } });
    next.gamification.events = (Array.isArray(data.gamification_events) ? data.gamification_events : []).map(function (e) { return Object.assign({}, e, { meta: typeof e.meta === "string" ? JSON.parse(e.meta || "{}") : e.meta || {} }); });
    (Array.isArray(data.inbox_answers) ? data.inbox_answers : []).forEach(function (a) { if (a && a.day && a.case_id) next.inbox_answers[a.day + ":" + a.case_id] = a; });
    return next;
  }

  // ---------- Router API ----------
  async function handleApi(url, init) {
    var bundle = await loadBundle();
    window.__opoBundle = bundle;
    var profile = currentProfile();
    if (!bundle.profiles[profile]) profile = "diputacion";
    var data = profileData(profile);
    var state = loadState(profile);
    state._profile = profile;
    var method = String((init && init.method) || "GET").toUpperCase();
    var path = url.pathname;
    var params = url.searchParams;
    var body = parseBody(init);
    var commit = function (result) { saveState(profile, state); return result; };

    if (path === "/api/perfil" || path === "/api/perfiles") {
      var perfiles = Object.keys(bundle.profiles).map(function (id) { var m = bundle.profiles[id].meta; return { id: id, nombre: m.nombre, subtitulo: m.subtitulo, marca: m.marca, invitado: false }; });
      if (method === "POST") {
        var p = typeof body.perfil === "string" ? body.perfil : "";
        if (!bundle.profiles[p]) return jsonResponse({ error: "perfil_invalido", perfiles: perfiles }, 400);
        try { window.localStorage.setItem(PROFILE_KEY, p); } catch (_e) {}
        return jsonResponse({ ok: true, activo: p, perfiles: perfiles, invitado: false, lan: false, aviso_red: "" });
      }
      return jsonResponse({ activo: profile, perfiles: perfiles, invitado: false, lan: false, aviso_red: "" });
    }

    if (path === "/api/state") {
      var blocks = Array.isArray(data.oposicion.temario_bloques) ? data.oposicion.temario_bloques : [];
      var studied = Object.keys(state.topics).filter(function (id) { return state.topics[id].studied; }).length;
      var seenTotal = 0, correctTotal = 0, seenUnique = 0;
      var byTopicMap = {};
      var qmap = questionMapFor(profile);
      Object.keys(state.questions).forEach(function (id) {
        var q = state.questions[id], meta = qmap.get(id);
        seenTotal += q.times_seen || 0; correctTotal += q.times_correct || 0;
        if ((q.times_seen || 0) > 0) seenUnique++;
        if (meta && meta.source === "topic" && meta.topic != null) {
          var e = byTopicMap[meta.topic] || (byTopicMap[meta.topic] = { topic: meta.topic, seen: 0, correct: 0 });
          e.seen += q.times_seen || 0; e.correct += q.times_correct || 0;
        }
      });
      var stats = {
        topics_studied: studied, questions_seen: seenUnique,
        accuracy: seenTotal > 0 ? Math.round((correctTotal / seenTotal) * 1000) / 10 : 0,
        attempts: state.attempts.slice(-10).reverse().map(function (a) { return Object.assign({}, a, { passed: Boolean(a.passed) }); }),
        streak_days: gamSummary(state).streak_days,
        reviews_due: Object.values(state.reviews).filter(function (r) { return r.due_at && r.due_at <= new Date().toISOString(); }).length,
        by_topic: Object.values(byTopicMap).map(function (r) { return { topic: r.topic, seen: r.seen, accuracy: r.seen > 0 ? Math.round((r.correct / r.seen) * 1000) / 10 : 0 }; }),
      };
      var settings = { profile: state.settings.profile || { name: "" }, exam_date: state.settings.exam_date || null, ai: { configured: false, provider: "none", model: "", disabled: true, reason: "En la versión móvil offline el Profe IA está desactivado. Puedes usar el Profe IA en el ordenador." } };
      return jsonResponse({ oposicion: data.oposicion, settings: settings, stats: stats, today: todayPlan(state, data), gamification: gamSummary(state), exam_date: state.settings.exam_date || data.oposicion.fecha_examen || null, news_unread: 0, last_news_check: null, guest: false, network: { lan: false, aviso: "" } });
    }

    if (path === "/api/mobile") {
      return jsonResponse({ lan_enabled: false, offline_mode: true, port: 0, local_url: "app local en el iPhone", urls: [], pwa_manifest: "/manifest.webmanifest" });
    }
    if (path === "/api/ai/status") {
      return jsonResponse({ configured: false, provider: "none", model: "", disabled: true, reason: "En la versión móvil offline el Profe IA está desactivado. Puedes usar el Profe IA en el ordenador.", system_prompt: "", default_system_prompt: "", custom_system_prompt: "" });
    }
    if (path.indexOf("/api/ai/") === 0) return jsonResponse({ error: "ai_disabled", detail: "Profe IA no disponible en la versión móvil offline." }, 403);
    if (path === "/api/tts/status") {
      return jsonResponse({ settings: { engine: "browser", edgeVoice: "", piperVoice: "", browserVoice: "", rate: 1, pitch: 1, pauseMs: 350 }, engines: { edge: { available: false, offline: false, requiresInternet: true, label: "Neuronal online", description: "", voices: [] }, piper: { available: false, installed: false, offline: true, label: "Neuronal offline", description: "", voices: [] }, browser: { available: true, offline: true, requiresInternet: false, label: "Voz del navegador", description: "", voices: [] } }, cache: { count: 0, bytes: 0 } });
    }
    if (path === "/api/tts/settings" && method === "PUT") {
      return jsonResponse({ ok: true, settings: Object.assign({ engine: "browser", edgeVoice: "", piperVoice: "", browserVoice: "", rate: 1, pitch: 1, pauseMs: 350 }, body || {}), status: { settings: Object.assign({ engine: "browser" }, body || {}), cache: { count: 0, bytes: 0 } } });
    }
    if (path === "/api/tts/cache/clear") return jsonResponse({ ok: true, removed: 0, bytes: 0, cache: { count: 0, bytes: 0 } });
    if (path === "/api/tts/synthesize") return jsonResponse({ error: "offline", detail: "En la versión móvil se usa la voz del navegador." }, 503);

    if (path === "/api/gamification") return jsonResponse(gamSummary(state));
    if (path === "/api/gamification/settings" && method === "POST") {
      var s = body || {};
      var cur = gamSettings(state);
      state.gamification.settings = {
        focusMode: s.focusMode !== undefined ? Boolean(s.focusMode) : cur.focusMode,
        animations: s.animations !== undefined ? Boolean(s.animations) : cur.animations,
        sounds: s.sounds !== undefined ? Boolean(s.sounds) : cur.sounds,
        goalMode: s.goalMode === "combo" ? "combo" : s.goalMode === "minutes" ? "minutes" : cur.goalMode,
        goalMinutes: s.goalMinutes !== undefined ? Math.min(180, Math.max(5, Math.round(Number(s.goalMinutes) || 20))) : cur.goalMinutes,
      };
      return commit(jsonResponse({ ok: true, gamification: gamSummary(state) }));
    }

    if (path === "/api/topics") {
      return jsonResponse(data.topics.slice().sort(function (a, b) { return a.id - b.id; }).map(function (t) {
        var d = t.data, count = data.questions.filter(function (q) { return q.source === "topic" && q.topic === t.id; }).length;
        return { id: t.id, block: d.block || "", block_name: d.block_name || "", title: d.title || ("Tema " + t.id), summary: d.summary || "", studied: Boolean(state.topics[t.id] && state.topics[t.id].studied), question_count: count, origen: "ia" };
      }));
    }
    var topicStudied = path.match(/^\/api\/topics\/(\d+)\/studied$/);
    if (topicStudied && method === "POST") {
      var tid = Number(topicStudied[1]);
      state.topics[tid] = { studied: Boolean(body.studied), studied_at: body.studied ? new Date().toISOString() : null };
      var reward = body.studied ? recordActivity(state, { kind: "topic", xp: 8, minutes: 5, source: "temario", ref: String(tid), dedupe: "topic:" + localDateString() + ":" + tid }) : null;
      return commit(jsonResponse({ ok: true, gamification: reward }));
    }
    var topicMatch = path.match(/^\/api\/topics\/(\d+)$/);
    if (topicMatch) {
      var item = data.topics.find(function (t) { return t.id === Number(topicMatch[1]); });
      if (!item) return jsonResponse({ error: "not_found" }, 404);
      var topicData = Object.assign({}, item.data, { studied: Boolean(state.topics[item.id] && state.topics[item.id].studied), studied_at: state.topics[item.id] ? state.topics[item.id].studied_at : null });
      var lawLinks = (data.lawsMeta || []).filter(function (law) { return Array.isArray(law.topics) && law.topics.indexOf(item.id) >= 0; }).map(function (law) { return { id: law.id, title: law.short || law.title, url: law.url_boe || "" }; });
      return jsonResponse(Object.assign({}, topicData, { law_links: lawLinks }));
    }

    if (path === "/api/questions") {
      var pool = getQuestionPool(profile, params);
      if (params.get("source") === "all") pool = data.questions.slice();
      return jsonResponse({ questions: pool.map(function (q) { return publicQ(q, false); }) });
    }
    var hintMatch = path.match(/^\/api\/questions\/([^/]+)\/hint$/);
    if (hintMatch) {
      var hintQ = questionMapFor(profile).get(decodeURIComponent(hintMatch[1]));
      if (!hintQ) return jsonResponse({ error: "not_found" }, 404);
      var hintArts = extractArticulos(hintQ.explanation || "");
      var hintText = hintArts.length
        ? "Pista: revisa " + hintArts.slice(0, 3).join(", ") + " y comprueba si el plazo es en días hábiles o naturales."
        : "Pista: descarta las opciones con plazos, cifras o competencias que no encajen con la norma y vuelve a leer el enunciado.";
      return jsonResponse({ hint: hintText, articulos: hintArts.slice(0, 3) });
    }

    if (path === "/api/attempts/answer" && method === "POST") {
      var qid = typeof body.qid === "string" ? body.qid : "";
      var q = questionMapFor(profile).get(qid);
      if (!q) return jsonResponse({ error: "not_found" }, 404);
      var chosen = typeof body.chosen === "number" && body.chosen >= 0 && body.chosen < q.options.length ? body.chosen : null;
      var correct = q.answer !== null && chosen !== null && chosen === q.answer;
      updateQuestionProgress(state, qid, chosen === null ? "blank" : correct ? "correct" : "wrong", q.answer !== null ? correct : null, new Date().toISOString());
      return commit(jsonResponse({ correct: correct, answer: q.answer, explanation: q.explanation || "", topic: q.topic == null ? null : q.topic }));
    }
    if (path === "/api/attempts" && method === "POST") {
      try { return commit(jsonResponse(gradeAttempt(profile, state, body))); } catch (e) { return jsonResponse({ error: "bad_request", detail: e.message }, 400); }
    }
    if (path === "/api/review-due") {
      var nowIso = new Date().toISOString(), qmap2 = questionMapFor(profile);
      var dueList = Object.keys(state.reviews).filter(function (id) { return state.reviews[id].due_at && state.reviews[id].due_at <= nowIso && qmap2.has(id); }).sort(function (a, b) { return String(state.reviews[a].due_at).localeCompare(String(state.reviews[b].due_at)); }).slice(0, 30).map(function (id) {
        var q2 = qmap2.get(id);
        return Object.assign(publicQ(q2, false), { box: state.reviews[id].box, due_at: state.reviews[id].due_at });
      });
      return jsonResponse({ questions: dueList, total: dueList.length });
    }
    if (path === "/api/exams") {
      return jsonResponse(data.exams.map(function (e) { return { id: e.id, titulo: e.titulo || "", fecha: e.fecha || "", organismo: e.organismo || "", fuente_url: e.fuente_url || "", num_preguntas: e.num_preguntas || (e.questions || []).length, penalizacion: e.penalizacion || "1/3", notas: e.notas || "", origen: "oficial", scorable_count: (e.questions || []).filter(function (q) { return q && q.answer !== null && q.answer !== undefined; }).length }; }));
    }
    var examMatch = path.match(/^\/api\/exams\/([^/]+)$/);
    if (examMatch) {
      var examId = decodeURIComponent(examMatch[1]);
      var exam = data.exams.find(function (e) { return e.id === examId; });
      if (!exam) return jsonResponse({ error: "not_found" }, 404);
      return jsonResponse({ origen: "oficial", id: exam.id, titulo: exam.titulo || "", fecha: exam.fecha || "", organismo: exam.organismo || "", fuente_url: exam.fuente_url || "", num_preguntas: exam.num_preguntas || (exam.questions || []).length, penalizacion: exam.penalizacion || "1/3", notas: exam.notas || "", questions: (exam.questions || []).filter(function (q) { return q && q.answer !== null && q.answer !== undefined; }).map(function (q) { return { id: q.id, question: q.question || "", options: q.options || [], topic: q.topic == null ? null : q.topic, source: "exam", origen: "oficial" }; }) });
    }

    if (path === "/api/flashcards") return jsonResponse(flashcardList(profile, state, params));
    if (path === "/api/flashcards/repaso5") {
      var lim = Number(params.get("limit") || 15);
      return jsonResponse(repaso5Cards(profile, state, Number.isFinite(lim) && lim > 0 ? lim : 15));
    }
    var fcReview = path.match(/^\/api\/flashcards\/([^/]+)\/review$/);
    if (fcReview && method === "POST") {
      var cid = decodeURIComponent(fcReview[1]);
      var card = data.flashcards.find(function (c) { return c.id === cid; });
      if (!card) return jsonResponse({ error: "not_found" }, 404);
      var prev = state.flashcards[cid] || { box: 0, times_seen: 0, times_correct: 0 };
      var sch = nextReview(prev.box || 0, Boolean(body.correct), new Date());
      var seen = (prev.times_seen || 0) + 1, okCount = (prev.times_correct || 0) + (body.correct ? 1 : 0);
      state.flashcards[cid] = { box: sch.box, due_at: sch.due_at, updated_at: new Date().toISOString(), times_seen: seen, times_correct: okCount, last_result: body.correct ? "correct" : "wrong" };
      var rw = recordActivity(state, { kind: "flashcard", xp: body.correct ? 2 : 1, minutes: 0.5, source: "flashcards", ref: cid });
      return commit(jsonResponse({ ok: true, card_id: cid, correct: Boolean(body.correct), box: sch.box, due_at: sch.due_at, times_seen: seen, times_correct: okCount, gamification: rw }));
    }

    if (path === "/api/fallos") {
      var all = computeFallos(profile, state);
      var items = filterFallos(all, params);
      return jsonResponse({ items: items, total: items.length, stats: fallosStats(all), weak_points: weakPointsFromFallos(all) });
    }
    if (path === "/api/fallos/pool") {
      var allF = computeFallos(profile, state);
      var filtered = filterFallos(allF, params);
      var cnt = params.get("count") ? Math.min(200, Math.max(1, Number(params.get("count")) || 10)) : 200;
      var qm = questionMapFor(profile);
      var questions = filtered.slice(0, cnt).map(function (i) { return qm.get(i.id); }).filter(Boolean).map(function (q) { return publicQ(q, false); });
      return jsonResponse({ questions: questions });
    }
    var falloMatch = path.match(/^\/api\/fallos\/([^/]+)$/);
    if (falloMatch && method === "PUT") {
      var fq = decodeURIComponent(falloMatch[1]);
      if (!questionMapFor(profile).has(fq)) return jsonResponse({ error: "not_found" }, 404);
      var prevF = state.fallos_anot[fq] || { motivo: "", nota: "", updated_at: null };
      if ("motivo" in body) prevF.motivo = body.motivo == null ? "" : String(body.motivo).trim();
      if ("nota" in body) prevF.nota = body.nota == null ? "" : String(body.nota).slice(0, 2000);
      prevF.updated_at = new Date().toISOString();
      state.fallos_anot[fq] = prevF;
      return commit(jsonResponse({ ok: true, question_id: fq, motivo: prevF.motivo, nota: prevF.nota, updated_at: prevF.updated_at }));
    }

    if (path === "/api/plan" && method === "GET") return jsonResponse(planPayload(state, data));
    if (path === "/api/plan" && method === "POST") {
      var curCfg = state.plan_config || { horas_dia: 2, fecha_examen: null, dias_libres: [] };
      state.plan_config = {
        horas_dia: Number(body.horas_dia) > 0 ? Number(body.horas_dia) : (Number(curCfg.horas_dia) > 0 ? Number(curCfg.horas_dia) : 2),
        fecha_examen: "fecha_examen" in body ? (body.fecha_examen ? String(body.fecha_examen) : null) : (curCfg.fecha_examen || null),
        dias_libres: Array.isArray(body.dias_libres) ? normalizeDiasLibres(body.dias_libres) : normalizeDiasLibres(curCfg.dias_libres),
      };
      var generated = generatePlan(state, data);
      return commit(jsonResponse({ ok: true, config: state.plan_config, days: Object.values(generated).sort(function (a, b) { return a.date < b.date ? -1 : 1; }), insights: planInsights(state, data) }));
    }
    if (path === "/api/plan/toggle" && method === "POST") {
      var d = String(body.date || ""); if (!d) return jsonResponse({ error: "bad_request" }, 400);
      if (state.plan_days[d]) state.plan_days[d].done = !state.plan_days[d].done;
      return commit(jsonResponse({ ok: true }));
    }
    if (path === "/api/simulacros/history") {
      var itemsH = state.attempts.filter(function (a) { return a.mode === "exam"; }).map(function (a) {
        var meta = {}; try { meta = JSON.parse(a.meta || "{}"); } catch (_e) {}
        return { id: a.id, created_at: a.created_at, total: a.total, correct: a.correct, wrong: a.wrong, blank: a.blank, score: a.score, passed: Boolean(a.passed), time_sec: meta.time_sec || null, time_per_question: meta.time_per_question || {}, penalty_divisor: meta.penalty_divisor || 3 };
      });
      var best = itemsH.reduce(function (m, x) { return Math.max(m, x.score); }, 0);
      var avg = itemsH.length ? itemsH.reduce(function (s, x) { return s + x.score; }, 0) / itemsH.length : null;
      return jsonResponse({ items: itemsH, total: itemsH.length, best: best, average: avg, nota_minima: 5 });
    }

    if (path === "/api/gamification") return jsonResponse(gamSummary(state));
    if (path === "/api/map") {
      var qmap3 = questionMapFor(profile), nowIsoM = new Date().toISOString();
      var dueByTopic = {};
      Object.keys(state.reviews).forEach(function (id) { var q = qmap3.get(id); if (q && q.topic != null && state.reviews[id].due_at <= nowIsoM) dueByTopic[q.topic] = (dueByTopic[q.topic] || 0) + 1; });
      var topicsM = data.topics.map(function (t) {
        var seenM = 0, correctM = 0;
        Object.keys(state.questions).forEach(function (id) { var q = qmap3.get(id); if (q && q.topic === t.id && q.source === "topic") { seenM += state.questions[id].times_seen || 0; correctM += state.questions[id].times_correct || 0; } });
        var acc = seenM > 0 ? Math.round((correctM / seenM) * 1000) / 10 : 0;
        var related = data.practicos.supuestos.filter(function (s) { return Array.isArray(s.data.temas) && s.data.temas.map(Number).indexOf(t.id) >= 0; });
        var done = related.some(function (s) { return Boolean(state.practico_progress["supuesto:" + s.id]); });
        var status = "nuevo"; if (state.topics[t.id] && state.topics[t.id].studied || seenM > 0) status = "explorando";
        if (seenM >= 5) status = "practicando";
        if ((dueByTopic[t.id] || 0) > 0 || (seenM >= 3 && acc < 60)) status = "repasar";
        if (seenM >= 5 && acc >= 80 && !dueByTopic[t.id]) status = "dominado";
        return { id: t.id, title: t.data.title || ("Tema " + t.id), block: t.data.block || "", block_name: t.data.block_name || "", studied: Boolean(state.topics[t.id] && state.topics[t.id].studied), question_count: data.questions.filter(function (q) { return q.source === "topic" && q.topic === t.id; }).length, seen: seenM, accuracy: acc, due_reviews: dueByTopic[t.id] || 0, practico_total: related.length, practico_hecho: done, practico_id: related[0] ? related[0].id : null, status: status };
      });
      return jsonResponse({ topics: topicsM, blocks: data.oposicion.temario_bloques || [] });
    }
    if (path === "/api/question-of-day" && method === "GET") {
      var topicQs = data.questions.filter(function (q) { return q.source === "topic"; });
      if (!topicQs.length) return jsonResponse({ error: "not_found" }, 404);
      var day = localDateString(), hash = 0; for (var i = 0; i < day.length; i++) hash = (hash * 31 + day.charCodeAt(i)) >>> 0;
      var picked = topicQs[hash % topicQs.length];
      var tTitle = ""; var tRow = data.topics.find(function (t) { return t.id === picked.topic; }); if (tRow) tTitle = tRow.data.title || "";
      return jsonResponse(Object.assign({ date: day, topic_title: tTitle }, publicQ(picked, false)));
    }
    if (path === "/api/question-of-day/answer" && method === "POST") {
      var topicQs2 = data.questions.filter(function (q) { return q.source === "topic"; });
      var day2 = localDateString(), hash2 = 0; for (var j = 0; j < day2.length; j++) hash2 = (hash2 * 31 + day2.charCodeAt(j)) >>> 0;
      var q3 = topicQs2[hash2 % topicQs2.length];
      var chosen3 = typeof body.chosen === "number" && body.chosen >= 0 && body.chosen < q3.options.length ? body.chosen : null;
      var ok3 = chosen3 !== null && chosen3 === q3.answer;
      updateQuestionProgress(state, q3.id, chosen3 === null ? "blank" : ok3 ? "correct" : "wrong", ok3, new Date().toISOString());
      var now3 = new Date(); var detail = [{ id: q3.id, question: q3.question, options: q3.options, chosen: chosen3, answer: q3.answer, explanation: q3.explanation || "", topic: q3.topic, correct: ok3, origen: q3.origen || "ia" }];
      state.attempts.push({ id: nextId(state), created_at: now3.toISOString(), mode: "question_of_day", meta: JSON.stringify({ quiz_spec: null, daily: true }), total: 1, correct: ok3 ? 1 : 0, wrong: ok3 ? 0 : 1, blank: 0, score: ok3 ? 10 : 0, passed: ok3 ? 1 : 0, detail: JSON.stringify(detail) });
      var rw3 = recordActivity(state, { kind: "question", xp: ok3 ? 4 : 2, minutes: 1, source: "question_of_day", ref: q3.id, dedupe: "dailyq:" + day2 + ":" + q3.id });
      return commit(jsonResponse({ correct: ok3, answer: q3.answer, explanation: q3.explanation || "", topic: q3.topic == null ? null : q3.topic, question_of_day: true, gamification: rw3 }));
    }

    if (path === "/api/inbox" && method === "GET") {
      var dayI = localDateString(); var cases = casesForDay(bundle, dayI, 4);
      var itemsI = cases.map(function (c) { var ans = state.inbox_answers[dayI + ":" + c.id]; return publicInboxCase(c, ans ? { chosen: ans.chosen, correct: ans.correct } : null); });
      var answeredCount = Object.keys(state.inbox_answers).filter(function (k) { return k.indexOf(dayI + ":") === 0; }).length;
      var correctCount = Object.keys(state.inbox_answers).filter(function (k) { return k.indexOf(dayI + ":") === 0 && state.inbox_answers[k].correct; }).length;
      var hist = Object.values(state.inbox_answers);
      return jsonResponse({ date: dayI, cases: itemsI, stats: { answered: answeredCount, correct: correctCount, total: itemsI.length, historical_answered: hist.length, historical_correct: hist.filter(function (x) { return x.correct; }).length } });
    }
    if (path === "/api/inbox/answer" && method === "POST") {
      var dayA = localDateString(), caseId = String(body.case_id || ""), chosenA = String(body.chosen || "");
      var foundCase = casesForDay(bundle, dayA, 4).find(function (c) { return c.id === caseId; });
      if (!foundCase) return jsonResponse({ error: "not_found", detail: "Caso no disponible hoy" }, 404);
      var opt = foundCase.opciones.find(function (o) { return o.id === chosenA; });
      if (!opt) return jsonResponse({ error: "bad_request" }, 400);
      var keyA = dayA + ":" + caseId;
      if (state.inbox_answers[keyA]) return jsonResponse({ ok: true, already_answered: true, case: publicInboxCase(foundCase, { chosen: state.inbox_answers[keyA].chosen, correct: state.inbox_answers[keyA].correct }) });
      state.inbox_answers[keyA] = { day: dayA, case_id: caseId, chosen: chosenA, correct: opt.correcta, score: opt.correcta ? 10 : 0, updated_at: new Date().toISOString() };
      var rwA = recordActivity(state, { kind: "inbox", xp: opt.correcta ? 4 : 2, minutes: 1, source: "inbox", ref: caseId, dedupe: "inbox:" + dayA + ":" + caseId });
      var dayStats = state.inbox_answers; var ctx = { ok: true, correct: opt.correcta, case: publicInboxCase(foundCase, { chosen: chosenA, correct: opt.correcta }), gamification: rwA };
      return commit(jsonResponse(ctx));
    }

    if (path === "/api/arcade/legal-error" && method === "GET") {
      var countL = Math.min(6, Math.max(1, Number(params.get("count") || 5)));
      return jsonResponse({ questions: shuffle(bundle.arcade.legalError || []).slice(0, countL).map(function (q) { return { id: q.id, topic: q.topic, question: q.question, options: q.options, source: "arcade", origen: "ia" }; }) });
    }
    if (path === "/api/arcade/truefalse" && method === "GET") {
      var countT = Math.min(30, Math.max(1, Number(params.get("count") || 10)));
      var poolT = shuffle(data.questions.filter(function (q) { return q.source === "topic"; })).slice(0, countT);
      var itemsT = [];
      poolT.forEach(function (q) {
        if (!q.options || q.options.length < 2 || typeof q.answer !== "number") return;
        var isTrue = Math.random() >= 0.5;
        var wrongs = q.options.map(function (_, i) { return i; }).filter(function (i) { return i !== q.answer; });
        var idx = isTrue || !wrongs.length ? q.answer : wrongs[Math.floor(Math.random() * wrongs.length)];
        itemsT.push({ id: "tf::" + q.id + "::" + (isTrue ? "1" : "0"), qid: q.id, question: q.question, proposed: q.options[idx], topic: q.topic });
      });
      return jsonResponse({ items: itemsT });
    }
    if (path === "/api/arcade/truefalse/submit" && method === "POST") {
      var entries = []; var qmapTF = questionMapFor(profile);
      (Array.isArray(body.answers) ? body.answers : []).forEach(function (a) {
        if (!a || typeof a.id !== "string") return;
        var m = a.id.match(/^tf::(.+)::([01])$/); if (!m) return;
        var qf = qmapTF.get(m[1]); if (!qf) return;
        var isTrue = m[2] === "1"; var chosenText = String(a.chosen || "").toLowerCase();
        if (chosenText !== "true" && chosenText !== "false") return;
        var chosenBool = chosenText === "true"; var ok = chosenBool === isTrue;
        entries.push({ q: qf, chosen: chosenBool ? 0 : 1, answer: isTrue ? 0 : 1, correct: ok, question: "¿Es correcta esta respuesta propuesta?\n" + qf.question + "\nPropuesta: " + (a.proposed || "") });
      });
      if (!entries.length) return jsonResponse({ error: "bad_request", detail: "Sin respuestas válidas" }, 400);
      var detailsTF = [], correctTF = 0; var nowTF = new Date(), nowIsoTF = nowTF.toISOString();
      entries.forEach(function (e) {
        if (e.correct) correctTF++;
        detailsTF.push({ id: e.q.id, question: e.question, options: ["Verdadero", "Falso"], chosen: e.chosen, answer: e.answer, explanation: (e.q.explanation || "") + " La respuesta propuesta era " + (e.correct ? "correcta." : "incorrecta."), topic: e.q.topic == null ? null : e.q.topic, correct: e.correct, origen: e.q.origen || "ia" });
        updateQuestionProgress(state, e.q.id, e.correct ? "correct" : "wrong", e.correct, nowIsoTF);
      });
      var totalTF = entries.length, scoreTF = Math.round((correctTF / totalTF) * 1000) / 100;
      state.attempts.push({ id: nextId(state), created_at: nowIsoTF, mode: "arcade_truefalse", meta: JSON.stringify({ quiz_spec: null, arcade: true, time_sec: body.time_sec ?? null }), total: totalTF, correct: correctTF, wrong: totalTF - correctTF, blank: 0, score: scoreTF, passed: scoreTF >= 5 ? 1 : 0, detail: JSON.stringify(detailsTF) });
      var rwTF = recordActivity(state, { kind: "arcade", xp: 4 + correctTF * 2, minutes: Math.max(0.5, Math.round(totalTF * 0.35 * 10) / 10), source: "arcade_truefalse" });
      return commit(jsonResponse({ correct: correctTF, wrong: totalTF - correctTF, blank: 0, total: totalTF, score: scoreTF, passed: scoreTF >= 5, details: detailsTF, mode: "arcade_truefalse", gamification: rwTF }));
    }
    if (path === "/api/arcade/order" && method === "GET") {
      return jsonResponse({ items: shuffle(bundle.arcade.orderExercises || []).slice(0, 5).map(function (it) { return { id: it.id, prompt: it.prompt, steps: shuffle(it.steps.slice()), total: it.steps.length }; }) });
    }
    if (path === "/api/arcade/order/submit" && method === "POST") {
      var entriesO = []; var qmapO = questionMapFor(profile);
      (Array.isArray(body.answers) ? body.answers : []).forEach(function (a) {
        if (!a || typeof a.id !== "string" || !Array.isArray(a.order)) return;
        var ex = (bundle.arcade.orderExercises || []).find(function (x) { return x.id === a.id; }); if (!ex) return;
        var chosen = a.order.map(String); var ok = chosen.length === ex.steps.length && ex.steps.every(function (s, i) { return chosen[i] === s; });
        entriesO.push({ qid: ex.id, question: ex.prompt, options: [ex.steps.join(" → "), "Tu orden: " + chosen.join(" → ")], answer: 0, chosen: ok ? 0 : 1, correct: ok, explanation: ex.explanation + " Orden correcto: " + ex.steps.join(" → ") + ".", topic: null, origen: "ia" });
      });
      if (!entriesO.length) return jsonResponse({ error: "bad_request", detail: "Sin respuestas válidas" }, 400);
      var detailsO = [], correctO = 0; var nowO = new Date(), nowIsoO = nowO.toISOString();
      entriesO.forEach(function (e) {
        if (e.correct) correctO++;
        detailsO.push({ id: e.qid, question: e.question, options: e.options, chosen: e.chosen, answer: e.answer, explanation: e.explanation, topic: null, correct: e.correct, origen: "ia" });
        updateQuestionProgress(state, e.qid, e.correct ? "correct" : "wrong", e.correct, nowIsoO);
      });
      var totalO = entriesO.length, scoreO = Math.round((correctO / totalO) * 1000) / 100;
      state.attempts.push({ id: nextId(state), created_at: nowIsoO, mode: "arcade_order", meta: JSON.stringify({ quiz_spec: null, arcade: true, time_sec: body.time_sec ?? null }), total: totalO, correct: correctO, wrong: totalO - correctO, blank: 0, score: scoreO, passed: scoreO >= 5 ? 1 : 0, detail: JSON.stringify(detailsO) });
      var rwO = recordActivity(state, { kind: "arcade", xp: 4 + correctO * 2, minutes: Math.max(0.5, Math.round(totalO * 0.5 * 10) / 10), source: "arcade_order" });
      return commit(jsonResponse({ correct: correctO, wrong: totalO - correctO, blank: 0, total: totalO, score: scoreO, passed: scoreO >= 5, details: detailsO, mode: "arcade_order", gamification: rwO }));
    }

    if (path === "/api/library") return jsonResponse({ laws: lawsPayload(data), exams: data.exams.map(function (e) { return { id: e.id, titulo: e.titulo, origen: "oficial" }; }), bases_url: "" });
    var lawMatch = path.match(/^\/api\/library\/law\/([^/]+)$/);
    if (lawMatch) {
      var lawId = decodeURIComponent(lawMatch[1]);
      var law = (data.lawsMeta || []).find(function (l) { return l.id === lawId; });
      if (!law) return jsonResponse({ error: "not_found" }, 404);
      var text = (data.lawsText && data.lawsText[lawId]) || "";
      return jsonResponse({ meta: Object.assign({}, law, { id: law.id, title: law.title, short: law.short || law.title, fecha_descarga: null, fecha_comprobacion: null, version_detectada: null, actualizacion_pendiente: false }), text: text });
    }
    if (path === "/api/library/search") {
      var qs = (params.get("q") || "").trim().toLowerCase();
      if (!qs) return jsonResponse({ results: [] });
      var results = [];
      (data.lawsMeta || []).forEach(function (l) {
        var txt = (data.lawsText && data.lawsText[l.id]) || "";
        var idx = txt.toLowerCase().indexOf(qs);
        if ((l.title || "").toLowerCase().indexOf(qs) >= 0 || idx >= 0) {
          var snippet = idx >= 0 ? txt.slice(Math.max(0, idx - 80), idx + 200).replace(/\s+/g, " ").trim() : (l.title || "");
          results.push({ type: "law", ref: l.id, title: l.short || l.title || l.id, snippet: snippet });
        }
      });
      data.topics.forEach(function (t) {
        var hay = ((t.data.title || "") + " " + (t.data.summary || "") + " " + (t.data.notes_md || "")).toLowerCase();
        var idx = hay.indexOf(qs);
        if ((t.data.title || "").toLowerCase().indexOf(qs) >= 0 || idx >= 0) results.push({ type: "topic", ref: String(t.id), title: t.data.title || ("Tema " + t.id), snippet: (t.data.summary || "").slice(0, 220) });
      });
      return jsonResponse({ results: results.slice(0, 25) });
    }

    if (path === "/api/practicos") return jsonResponse({ meta: data.practicos.meta, supuestos: data.practicos.supuestos.map(function (s) { return { id: s.id, titulo: s.data.titulo || "", temas: s.data.temas || [], dificultad: s.data.dificultad || "", tiempo_recomendado_min: s.data.tiempo_recomendado_min || 0, puntos_total: s.data.puntos_total || 0, num_preguntas: (s.data.preguntas || []).length }; }), simulacros: data.practicos.simulacros });
    if (path === "/api/practicos/modelos") return jsonResponse({ modelos: data.practicoModelos });
    if (path === "/api/practicos/cortas") return jsonResponse({ preguntas: data.practicoCortas });
    if (path === "/api/practicos/progreso" && method === "GET") return jsonResponse({ items: Object.values(state.practico_progress || {}) });
    if (path === "/api/practicos/progreso" && method === "PUT") {
      var k = body.kind + ":" + body.ref;
      state.practico_progress[k] = { kind: body.kind, ref: body.ref, data: body.data, updated_at: new Date().toISOString() };
      var rwP = recordActivity(state, { kind: "practico", xp: 6, minutes: 5, source: body.kind, ref: body.ref, dedupe: "practico:" + localDateString() + ":" + body.kind + ":" + body.ref });
      return commit(jsonResponse({ ok: true, updated_at: state.practico_progress[k].updated_at, gamification: rwP }));
    }
    if (path === "/api/practicos/progreso" && method === "DELETE") {
      var kindD = params.get("kind"), refD = params.get("ref");
      Object.keys(state.practico_progress || {}).forEach(function (k) { var p = state.practico_progress[k]; if ((!kindD || p.kind === kindD) && (!refD || p.ref === refD)) delete state.practico_progress[k]; });
      return commit(jsonResponse({ ok: true, deleted: 1 }));
    }
    if (path === "/api/practicos/examen") return jsonResponse({ activo: null, ultimo: null });
    var pracMatch = path.match(/^\/api\/practicos\/([^/]+)$/);
    if (pracMatch && method === "GET") {
      var pid = decodeURIComponent(pracMatch[1]);
      var sup = data.practicos.supuestos.find(function (s) { return s.id === pid; });
      if (!sup) return jsonResponse({ error: "not_found" }, 404);
      return jsonResponse(sup.data);
    }

    if (path === "/api/settings" && method === "POST") {
      if (body.profile && typeof body.profile === "object") state.settings.profile = { name: typeof body.profile.name === "string" ? body.profile.name : " " };
      if ("exam_date" in body) state.settings.exam_date = body.exam_date ? String(body.exam_date) : null;
      return commit(jsonResponse({ ok: true, ai_configured: false, ai_disabled: true }));
    }
    if (path === "/api/reset-progress" && method === "POST") {
      var fresh = defaultState();
      fresh.settings = state.settings;
      fresh.plan_config = state.plan_config;
      saveState(profile, fresh);
      return jsonResponse({ ok: true });
    }
    if (path === "/api/backup/status") return jsonResponse({ retention_days: 0, last_backup: null, backups: [] });
    if (path === "/api/backup/export" && method === "GET") {
      var format = (params.get("format") || "json").toLowerCase();
      if (format !== "json") return jsonResponse({ error: "bad_request", detail: "En la app móvil solo se exporta/importa JSON." }, 400);
      var payload = JSON.stringify(buildExport(profile, state, data), null, 2);
      return new Response(payload, { status: 200, headers: { "content-type": "application/json; charset=utf-8", "content-disposition": 'attachment; filename="opo-progreso-movil-' + localDateString() + '.json"', "cache-control": "no-store" } });
    }
    if (path === "/api/backup/import" && method === "POST") {
      var formatI = (params.get("format") || "json").toLowerCase();
      if (formatI !== "json") return jsonResponse({ error: "bad_request", detail: "En la app móvil solo se importa JSON." }, 400);
      try {
        var imported = applyImport(profile, state, body);
        imported._profile = profile;
        saveState(profile, imported);
        return jsonResponse({ ok: true, resumen: {}, backup_seguridad: null });
      } catch (e) { return jsonResponse({ error: "bad_request", detail: e.message }, 400); }
    }
    if (path === "/api/backup/share") return jsonResponse({ error: "not_supported", detail: "La copia para compartir está en el ordenador." }, 501);

    if (path === "/api/audio/progreso" && method === "GET") return jsonResponse({ items: Object.values(state.audio_progress || {}) });
    if (path === "/api/audio/progreso" && method === "PUT") {
      var topicA = Number(body.topic), docA = String(body.documento || "");
      if (!topicA || !docA) return jsonResponse({ error: "bad_request" }, 400);
      state.audio_progress[topicA + ":" + docA] = { topic: topicA, documento: docA, data: body.data || {}, updated_at: new Date().toISOString() };
      return commit(jsonResponse({ ok: true }));
    }
    if (path === "/api/incidencias" && method === "GET") return jsonResponse({ errores: state.incidencias || [], total: (state.incidencias || []).length, pendientes: (state.incidencias || []).filter(function (i) { return !i.resuelta; }).length });
    if (path === "/api/incidencias" && method === "POST") {
      var inc = { id: "inc-" + Date.now(), seccion: body.seccion || "", ref: body.ref || "", texto: body.texto || "", comentario: body.comentario || "", fecha: new Date().toISOString(), resuelta: false };
      state.incidencias = state.incidencias || []; state.incidencias.push(inc);
      return commit(jsonResponse({ ok: true, incidencia: inc }));
    }
    var incMatch = path.match(/^\/api\/incidencias\/([^/]+)$/);
    if (incMatch && method === "PUT") {
      var incId = decodeURIComponent(incMatch[1]);
      var foundInc = (state.incidencias || []).find(function (x) { return x.id === incId; });
      if (!foundInc) return jsonResponse({ error: "not_found" }, 404);
      foundInc.resuelta = body.resuelta !== false; foundInc.resuelta_en = foundInc.resuelta ? new Date().toISOString() : null;
      return commit(jsonResponse({ ok: true, incidencia: foundInc }));
    }
    if (path === "/api/news") return jsonResponse({ items: [], last_check: null, config: { boe_sumario: false, boe_leyes: false, diputacion_rss: false, diputacion_seguimiento: false, rss_url: "", seguimiento_url: "" } });
    if (path === "/api/news/check" && method === "POST") return jsonResponse({ ok: false, new_items: 0, last_check: null, error: "En la versión móvil offline no se consultan novedades." });
    if (path === "/api/news/read" && method === "POST") return jsonResponse({ ok: true });
    if (path === "/api/auditoria") {
      var temasA = data.topics.map(function (t) { return { id: t.id, title: t.data.title || ("Tema " + t.id), block: t.data.block || "", block_name: t.data.block_name || "", origen: "ia", key_norms: t.data.key_norms || [], articulos_citados: [], law_ids: t.data.law_ids || [] }; });
      var preguntasA = data.questions.filter(function (q) { return q.source === "topic"; }).map(function (q) { return { id: q.id, topic: q.topic, question: q.question, options: q.options, answer: q.answer, explanation: q.explanation || "", difficulty: q.difficulty || "", origen: "ia", articulos_citados: extractArticulos(q.explanation || "") }; });
      return jsonResponse({ generado_en: new Date().toISOString(), temas: temasA, preguntas_ia: preguntasA, leyes: lawsPayload(data), stats: { temas_ia: temasA.length, preguntas_ia: preguntasA.length, preguntas_oficiales: data.questions.filter(function (q) { return q.source === "exam"; }).length, examenes_oficiales: data.exams.length, leyes: (data.lawsMeta || []).length, incidencias_pendientes: (state.incidencias || []).filter(function (i) { return !i.resuelta; }).length } });
    }

    return jsonResponse({ error: "not_found" }, 404);
  }

  window.fetch = function (input, init) {
    var raw = typeof input === "string" ? input : input && input.url ? input.url : String(input);
    try {
      var u = new URL(raw, window.location.href);
      if (u.origin === window.location.origin && u.pathname.indexOf("/api/") === 0) {
        return handleApi(u, init);
      }
    } catch (_e) {}
    return originalFetch(input, init);
  };
})();
