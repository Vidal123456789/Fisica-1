const API_BASE = "";
let authToken = localStorage.getItem("bpf_token") || "";
let serverOnline = false;
let pollTimer = null;
let plotPaused = false;
let liveSamples = [];
const MAX_SAMPLES = 120;

const TEAM_ACCOUNTS = [
  { username: "jcamacho", pass: "camacho2026", display_name: "José Camacho", role: "Administrador de Laboratorio" },
  { username: "jvidal", pass: "vidal2026", display_name: "José Vidal", role: "Investigador Principal" },
  { username: "davendano", pass: "avendano2026", display_name: "Diego Avendaño", role: "Ingeniero de Telemetría" },
  { username: "adelima", pass: "delima2026", display_name: "Abraham Delima", role: "Analista de Ondas y Datos" },
];

const DEFAULT_PORTFOLIO = [
  {
    id: "pf-1",
    title: "Prototipo Inicial ESP32 + Sensor Ultrasónico",
    stage: "Etapa 01 • Hardware Base",
    desc: "Pruebas de alimentación, pines TRIG/ECHO y lectura serial estable a 115200 baudios.",
    img: "assets/portfolio/stage1_proto.svg",
  },
  {
    id: "pf-2",
    title: "Módulo de Ondas y Frecuencia",
    stage: "Etapa 02 • Señales y Osciloscopio",
    desc: "Integración de tramas de onda senoidal, pulsos y ultrasonido con temporizador y gráfica en vivo.",
    img: "assets/portfolio/stage2_waves.svg",
  },
  {
    id: "pf-3",
    title: "Bitácora SQLite WAL y Exportación CSV",
    stage: "Etapa 03 • Persistencia de Datos",
    desc: "Cálculo automático de media, desviación estándar, mínimo y máximo por experimento.",
    img: "assets/portfolio/stage3_sqlite.svg",
  },
  {
    id: "pf-4",
    title: "Kakareta IA Multi-Tema",
    stage: "Etapa 04 • Asistente Conversacional",
    desc: "Consultas de física, matemáticas, química, telemetría y conversación normal.",
    img: "assets/portfolio/stage4_kakareta.svg",
  },
];

const DEFAULT_LISTS = [
  {
    id: "list-materiales",
    name: "Materiales de Práctica Física",
    items: [
      { id: "m-1", text: "Placa ESP32 + cable USB datos", done: true },
      { id: "m-2", text: "Sensor ultrasónico HC-SR04 y jumpers", done: true },
      { id: "m-3", text: "Hilo inextensible, masas calibradas y regla métrica", done: false },
    ],
  },
  {
    id: "list-pendientes",
    name: "Pendientes del Equipo",
    items: [
      { id: "p-1", text: "Validar medición en puerto COM físico con ESP32", done: false },
      { id: "p-2", text: "Subir fotos reales de cada montaje al Portafolio", done: false },
    ],
  },
];

const DEFAULT_CHECKLIST = [
  { id: "c-1", text: "Confirmar puerto COM o seleccionar SIMULACION", done: true },
  { id: "c-2", text: "Ejecutar comando PING y ZERO (tara) antes de medir", done: false },
  { id: "c-3", text: "Capturar al menos 30 muestras y exportar CSV de respaldo", done: false },
];

let chatSessions = JSON.parse(localStorage.getItem("bpf_kakareta_sessions") || "null") || [
  {
    id: "sess-1",
    title: "Charla General & Ciencias",
    messages: [
      {
        sender: "ai",
        text: "¡Hola! Soy Kakareta IA. Podemos platicar de cosas normales del día a día o resolver temas de física, matemáticas, química, electrónica y programación. ¿De qué te gustaría hablar hoy?",
      },
    ],
  },
];
let activeSessionId = localStorage.getItem("bpf_active_session") || chatSessions[0].id;
let portfolioItems = JSON.parse(localStorage.getItem("bpf_portfolio_items") || "null") || DEFAULT_PORTFOLIO;
let customLists = JSON.parse(localStorage.getItem("bpf_custom_lists") || "null") || DEFAULT_LISTS;
let checklistItems = JSON.parse(localStorage.getItem("bpf_checklist_items") || "null") || DEFAULT_CHECKLIST;

const $ = (id) => document.getElementById(id);

function persistState() {
  localStorage.setItem("bpf_kakareta_sessions", JSON.stringify(chatSessions));
  localStorage.setItem("bpf_active_session", activeSessionId);
  localStorage.setItem("bpf_portfolio_items", JSON.stringify(portfolioItems));
  localStorage.setItem("bpf_custom_lists", JSON.stringify(customLists));
  localStorage.setItem("bpf_checklist_items", JSON.stringify(checklistItems));
}

function showToast(message, type = "info") {
  const container = $("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

async function apiFetch(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Error HTTP ${response.status}`);
  return data;
}

async function detectBackend() {
  try {
    const res = await fetch("/api/health", { cache: "no-store" });
    serverOnline = res.ok;
  } catch {
    serverOnline = false;
  }
  const badge = $("runtime-mode-badge");
  if (badge) badge.textContent = serverOnline ? "Servidor Python + SQLite" : "Web Standalone";
  return serverOnline;
}

function buildTelemetrySnapshot() {
  const vals = liveSamples.map((s) => Number(s.value) || 0);
  if (!vals.length) return null;
  const n = vals.length;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const avg = vals.reduce((a, b) => a + b, 0) / n;
  const std = Math.sqrt(vals.reduce((acc, v) => acc + (v - avg) ** 2, 0) / n);
  return { n, min, max, avg, std, pk2pk: max - min };
}

function generateKakaretaResponse(promptText) {
  const raw = (promptText || "").trim();
  const q = raw.toLowerCase();
  const snap = buildTelemetrySnapshot();
  const freq = parseFloat($("wave-freq-input")?.value || "2.0") || 2.0;
  const period = 1 / freq;
  const lambdaSound = 343.0 / freq;
  const persona = $("ai-persona-select")?.value || "claude_analytical";

  const prefix =
    persona === "gemini_interactive"
      ? "¡Claro! Vamos paso a paso:"
      : persona === "lab_report"
      ? "Nota técnica de Kakareta IA:"
      : "Kakareta IA:";

  // Telemetría / Gravedad / Ondas
  if (q.includes("telemetr") || q.includes("señal") || q.includes("muestra") || q.includes("osciloscopio")) {
    if (!snap) {
      return `${prefix}

Todavía no hay muestras en el búfer de este navegador. Ve a "Pruebas del Proyecto", inicia la simulación o conecta tu ESP32, y luego vuelve aquí para analizar la señal.`;
    }
    return `${prefix}

• Muestras: ${snap.n}
• Promedio: ${snap.avg.toFixed(3)} | Desviación estándar: ±${snap.std.toFixed(3)}
• Mínimo: ${snap.min.toFixed(3)} | Máximo: ${snap.max.toFixed(3)} | Pico-Pico: ${snap.pk2pk.toFixed(3)}

La dispersión es ${snap.std < 0.1 ? "baja (señal bastante estable)" : "moderada/alta (revisa ruido, fijación o muestreo)"}.`;
  }

  if (q.includes("gravedad") || q.includes("péndulo") || q.includes("pendulo")) {
    const baseG = snap ? snap.avg : 9.81;
    const errPct = (Math.abs(baseG - 9.80665) / 9.80665) * 100;
    return `${prefix}

• Fórmula del péndulo simple: T = 2π·√(L / g)  ⇒  g = 4π²·L / T².
• Estimación actual: ${baseG.toFixed(4)} m/s² (error relativo vs 9.8067 m/s²: ${errPct.toFixed(2)}%).
• Consejo práctico: mantén amplitudes pequeñas (< 15°), mide al menos 10 oscilaciones completas para reducir error de cronómetro y evita corrientes de aire.`;
  }

  if (q.includes("onda") || q.includes("frecuencia") || q.includes("longitud de onda") || q.includes("λ")) {
    return `${prefix}

• Relaciones fundamentales: T = 1 / f   y   v = λ · f   ⇒   λ = v / f.
• Con f = ${freq.toFixed(2)} Hz: período T = ${period.toFixed(4)} s y longitud de onda en aire (v ≈ 343 m/s) λ ≈ ${lambdaSound.toFixed(2)} m.`;
  }

  // Matemáticas
  if (q.includes("matem") || q.includes("derivad") || q.includes("integral") || q.includes("ecuación") || q.includes("ecuacion") || q.includes("álgebra") || q.includes("algebra")) {
    return `${prefix}

En matemáticas, la clave es leer qué representa cada término antes de aplicar reglas:
• Derivada d/dx: mide la tasa de cambio instantánea (pendiente de la recta tangente). Ejemplo: d/dx(x³) = 3x².
• Integral ∫: acumula magnitudes o calcula áreas/desplazamientos bajo una curva.
• Si tienes un ejercicio concreto, escríbelo tal cual y lo resolvemos paso a paso.`;
  }

  // Química
  if (q.includes("quím") || q.includes("quim") || q.includes("reacción") || q.includes("reaccion") || q.includes("enlace") || q.includes("mol") || q.includes("ph")) {
    return `${prefix}

En química:
• Enlace iónico: transferencia de electrones entre metales y no metales con atracción electrostática.
• Enlace covalente: compartición de pares de electrones (polar si hay diferencia de electronegatividad, no polar si es simétrico).
• Ejemplo de balanceo: 2H₂ + O₂ → 2H₂O (4 hidrógenos y 2 oxígenos en ambos lados).

¿Quieres revisar estequiometría, molaridad, pH o algún compuesto específico?`;
  }

  // Física general
  if (q.includes("física") || q.includes("fisica") || q.includes("fuerza") || q.includes("energía") || q.includes("energia") || q.includes("cinemática") || q.includes("cinematica")) {
    return `${prefix}

En física:
• Segunda ley de Newton: F_neta = m · a.
• Energía cinética y potencial: K = ½mv² y U_g = mgh.
• Siempre revisa unidades (SI: metros, segundos, kilogramos, newtons) antes de sustituir números.

Cuéntame qué tema o problema estás estudiando y lo trabajamos juntos.`;
  }

  // Conversación normal / cotidiana
  if (q.includes("hola") || q.includes("cómo estás") || q.includes("como estas") || q.includes("qué tal") || q.includes("que tal")) {
    return `${prefix}

¡Todo excelente por aquí! Listo para platicar de cualquier cosa normal, organizar ideas, estudiar o revisar el proyecto. ¿Cómo va tu día y en qué te echo una mano?`;
  }

  return `${prefix}

Recibí tu mensaje: "${raw}".

Puedo ayudarte tanto con temas normales (ideas, organización, estudio, explicaciones claras) como con física, matemáticas, química, electrónica o telemetría.

¿Qué enfoque quieres darle a esto?`;
}

function getActiveSession() {
  let sess = chatSessions.find((s) => s.id === activeSessionId);
  if (!sess) {
    sess = chatSessions[0];
    activeSessionId = sess.id;
  }
  return sess;
}

function renderSessionsList() {
  const box = $("chat-sessions-list");
  if (!box) return;
  box.innerHTML = "";
  chatSessions.forEach((s) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `session-item ${s.id === activeSessionId ? "active" : ""}`;
    btn.innerHTML = `<span>${s.title}</span><small>${s.messages.length}</small>`;
    btn.onclick = () => {
      activeSessionId = s.id;
      persistState();
      renderSessionsList();
      renderChatMessages();
    };
    box.appendChild(btn);
  });
}

function renderChatMessages() {
  const box = $("chat-messages");
  if (!box) return;
  const sess = getActiveSession();
  box.innerHTML = "";
  sess.messages.forEach((m) => {
    const div = document.createElement("div");
    div.className = `msg msg-${m.sender}`;
    div.textContent = m.text;
    box.appendChild(div);
  });
  box.scrollTop = box.scrollHeight;
}

function pushMessage(text, sender = "ai") {
  const sess = getActiveSession();
  sess.messages.push({ sender, text });
  if (sender === "user" && sess.messages.filter((x) => x.sender === "user").length === 1) {
    sess.title = text.slice(0, 30) + (text.length > 30 ? "..." : "");
  }
  persistState();
  renderSessionsList();
  renderChatMessages();
}

function updateStatsSummary() {
  const minMaxEl = $("stat-minmax");
  const avgStdEl = $("stat-avgstd");
  const countEl = $("sample-count-badge");
  const snap = buildTelemetrySnapshot();
  if (countEl) countEl.textContent = `${snap ? snap.n : 0} muestras`;
  if (!snap) {
    if (minMaxEl) minMaxEl.textContent = "0.00 / 0.00";
    if (avgStdEl) avgStdEl.textContent = "0.00 ± 0.00";
    return;
  }
  if (minMaxEl) minMaxEl.textContent = `${snap.min.toFixed(2)} / ${snap.max.toFixed(2)}`;
  if (avgStdEl) avgStdEl.textContent = `${snap.avg.toFixed(2)} ± ${snap.std.toFixed(2)}`;
}

function drawChart() {
  const canvas = $("telemetry-chart");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const padL = 46, padR = 16, padT = 16, padB = 24;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#060d1b";
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "#172747";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 5; i++) {
    const y = padT + (plotH / 5) * i;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
  }
  for (let j = 0; j <= 10; j++) {
    const x = padL + (plotW / 10) * j;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, h - padB);
    ctx.stroke();
  }

  if (liveSamples.length < 2) return;

  const values = liveSamples.map((s) => Number(s.value) || 0);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (Math.abs(max - min) < 0.001) { min -= 1; max += 1; }
  const margin = (max - min) * 0.1;
  min -= margin;
  max += margin;

  ctx.fillStyle = "#7e95be";
  ctx.font = "11px monospace";
  ctx.textAlign = "right";
  for (let i = 0; i <= 4; i++) {
    const val = max - ((max - min) / 4) * i;
    const y = padT + (plotH / 4) * i + 4;
    ctx.fillText(val.toFixed(2), padL - 6, y);
  }

  ctx.beginPath();
  values.forEach((val, idx) => {
    const x = padL + (idx / (MAX_SAMPLES - 1)) * plotW;
    const norm = (val - min) / (max - min);
    const y = padT + plotH - norm * plotH;
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = "#38bdf8";
  ctx.lineWidth = 2.4;
  ctx.stroke();
}

function updateFormulaCalculator() {
  const L = parseFloat($("calc-length")?.value || "1") || 1;
  const T = parseFloat($("calc-period")?.value || "2.01") || 2.01;
  const v = parseFloat($("calc-speed")?.value || "343") || 343;
  const g = (4 * Math.PI * Math.PI * L) / (T * T);
  const f = 1 / T;
  const lambda = v / f;
  const out = $("formula-output");
  if (out) out.textContent = `g = ${g.toFixed(3)} m/s² • f = ${f.toFixed(3)} Hz • λ = ${lambda.toFixed(2)} m`;
}

async function refreshPorts() {
  const select = $("port-select");
  if (!select) return;
  select.innerHTML = "";
  if (serverOnline) {
    try {
      const data = await apiFetch("/api/ports");
      (data.ports || []).forEach((p) => {
        const opt = document.createElement("option");
        opt.value = p.device;
        opt.textContent = `${p.device} — ${p.description}`;
        select.appendChild(opt);
      });
    } catch {}
  }
  const simOpt = document.createElement("option");
  simOpt.value = "SIMULACION";
  simOpt.textContent = "SIMULACION — Banco Virtual Calibrado";
  select.appendChild(simOpt);
}

async function pollTelemetry() {
  if (!serverOnline) return;
  try {
    const data = await apiFetch("/api/serial/latest");
    const r = data.reading;
    if (!r) return;
    const pill = $("connection-pill");
    if (pill) {
      pill.textContent = r.connected ? `Conectado: ${r.mode}` : "ESP32 Desconectado";
      pill.className = `pill ${r.connected ? "pill-on" : "pill-off"}`;
    }
    if ($("rx-packets-badge")) $("rx-packets-badge").textContent = String(r.packets_received || 0);
    if ($("uptime-badge")) $("uptime-badge").textContent = `${Number(r.uptime_sec || 0).toFixed(1)}s`;
    if ($("live-value")) $("live-value").textContent = Number(r.value || 0).toFixed(3);
    if ($("live-raw")) $("live-raw").textContent = r.raw || "Sin datos";

    const waveBadge = $("wave-countdown-badge");
    if (waveBadge) {
      if (r.wave_active) {
        waveBadge.textContent = `Onda activa (${r.wave_type}) • ${r.wave_remaining_sec}s`;
        waveBadge.className = "pill pill-on";
      } else {
        waveBadge.textContent = "En espera";
        waveBadge.className = "pill pill-off";
      }
    }

    if (r.connected && !plotPaused) {
      liveSamples.push({ value: Number(r.value || 0), raw: r.raw || "", timestamp: r.timestamp || Date.now() / 1000 });
      if (liveSamples.length > MAX_SAMPLES) liveSamples.shift();
      updateStatsSummary();
      drawChart();
    }
  } catch {}
}

async function loadExperiments() {
  const list = $("experiments-list");
  if (!list) return;
  let items = [];
  if (serverOnline) {
    try {
      const data = await apiFetch("/api/experiments");
      items = data.experiments || [];
    } catch {}
  } else {
    items = JSON.parse(localStorage.getItem("bpf_local_experiments") || "[]");
  }
  if (!items.length) {
    list.innerHTML = `<p class="exp-meta">No hay experimentos guardados todavía.</p>`;
    return;
  }
  list.innerHTML = "";
  items.forEach((exp) => {
    const readings = typeof exp.readings_json === "string" ? JSON.parse(exp.readings_json || "[]") : (exp.readings || []);
    const stats = typeof exp.stats_json === "string" ? JSON.parse(exp.stats_json || "{}") : (exp.stats || {});
    const card = document.createElement("div");
    card.className = "exp-item";
    card.innerHTML = `
      <div class="exp-item-info">
        <div class="exp-title-row">
          <strong>#${exp.id} — ${exp.title}</strong>
          <span class="cat-tag">${exp.category || "General"}</span>
        </div>
        <span class="exp-meta">${exp.created_at || "Local"} • ${readings.length} muestras ${exp.notes ? "• " + exp.notes : ""}</span>
        <span class="exp-stats-line">Media: ${stats.avg ?? "-"} | Desv: ±${stats.std ?? "-"} | Rango: [${stats.min ?? "-"}, ${stats.max ?? "-"}]</span>
      </div>
      <div class="exp-actions">
        <button class="btn btn-secondary btn-xs btn-load-exp">Cargar gráfica</button>
        <button class="btn btn-danger btn-xs btn-del-exp">Eliminar</button>
      </div>
    `;
    card.querySelector(".btn-load-exp").onclick = () => {
      liveSamples = readings.slice(-MAX_SAMPLES);
      updateStatsSummary();
      drawChart();
      showToast(`Experimento #${exp.id} cargado`, "success");
    };
    card.querySelector(".btn-del-exp").onclick = async () => {
      if (serverOnline) {
        await apiFetch(`/api/experiments/${exp.id}`, { method: "DELETE" });
      } else {
        const local = JSON.parse(localStorage.getItem("bpf_local_experiments") || "[]").filter((x) => x.id !== exp.id);
        localStorage.setItem("bpf_local_experiments", JSON.stringify(local));
      }
      loadExperiments();
    };
    list.appendChild(card);
  });
}

function exportCurrentCsv() {
  if (!liveSamples.length) {
    showToast("No hay muestras para exportar", "error");
    return;
  }
  const rows = ["indice,timestamp,valor,trama_cruda"];
  liveSamples.forEach((s, i) => rows.push(`${i + 1},${s.timestamp},${s.value},"${String(s.raw || "").replaceAll('"', '""')}"`));
  const blob = new Blob([rows.join("
")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `telemetria_${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast("CSV exportado", "success");
}

function renderPortfolio() {
  const grid = $("portfolio-grid");
  if (!grid) return;
  grid.innerHTML = "";
  portfolioItems.forEach((item) => {
    const card = document.createElement("article");
    card.className = "portfolio-card";
    card.innerHTML = `
      <img src="${item.img}" alt="${item.title}" />
      <div class="portfolio-body">
        <span class="portfolio-stage">${item.stage || "Etapa"}</span>
        <h4>${item.title}</h4>
        <p>${item.desc || ""}</p>
        <div class="exp-actions">
          <button type="button" class="btn btn-danger btn-xs btn-del-pf">Quitar</button>
        </div>
      </div>
    `;
    card.querySelector(".btn-del-pf").onclick = () => {
      portfolioItems = portfolioItems.filter((p) => p.id !== item.id);
      persistState();
      renderPortfolio();
    };
    grid.appendChild(card);
  });
}

function renderListsAndChecklist() {
  const listsBox = $("custom-lists-container");
  if (listsBox) {
    listsBox.innerHTML = "";
    customLists.forEach((lst) => {
      const wrap = document.createElement("div");
      wrap.className = "custom-list-box";
      const itemsHtml = (lst.items || [])
        .map(
          (it) => `
          <div class="list-entry-row">
            <label class="check-label">
              <input type="checkbox" ${it.done ? "checked" : ""} data-toggle-item="${it.id}" />
              <span class="${it.done ? "done-text" : ""}">${it.text}</span>
            </label>
            <button type="button" class="btn btn-ghost btn-xs" data-del-item="${it.id}">✕</button>
          </div>`
        )
        .join("");
      wrap.innerHTML = `
        <div class="custom-list-header">
          <strong>${lst.name}</strong>
          <button type="button" class="btn btn-danger btn-xs btn-del-list">Eliminar lista</button>
        </div>
        <div class="custom-list-items">${itemsHtml || `<span class="exp-meta">Lista vacía.</span>`}</div>
        <div class="chat-input-row">
          <input type="text" class="new-entry-input" placeholder="Agregar elemento..." />
          <button type="button" class="btn btn-secondary btn-xs btn-add-entry">+ Añadir</button>
        </div>
      `;
      wrap.querySelector(".btn-del-list").onclick = () => {
        customLists = customLists.filter((x) => x.id !== lst.id);
        persistState();
        renderListsAndChecklist();
      };
      wrap.querySelector(".btn-add-entry").onclick = () => {
        const inp = wrap.querySelector(".new-entry-input");
        const txt = (inp.value || "").trim();
        if (!txt) return;
        lst.items.push({ id: `li-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: txt, done: false });
        inp.value = "";
        persistState();
        renderListsAndChecklist();
      };
      wrap.querySelectorAll("[data-toggle-item]").forEach((chk) => {
        chk.onchange = () => {
          const target = lst.items.find((x) => x.id === chk.dataset.toggleItem);
          if (target) target.done = chk.checked;
          persistState();
          renderListsAndChecklist();
        };
      });
      wrap.querySelectorAll("[data-del-item]").forEach((btn) => {
        btn.onclick = () => {
          lst.items = lst.items.filter((x) => x.id !== btn.dataset.delItem);
          persistState();
          renderListsAndChecklist();
        };
      });
      listsBox.appendChild(wrap);
    });
  }

  const chkBox = $("checklist-items-box");
  const prog = $("checklist-progress-badge");
  if (chkBox) {
    chkBox.innerHTML = "";
    checklistItems.forEach((c) => {
      const row = document.createElement("div");
      row.className = "check-row";
      row.innerHTML = `
        <label class="check-label">
          <input type="checkbox" ${c.done ? "checked" : ""} />
          <span class="${c.done ? "done-text" : ""}">${c.text}</span>
        </label>
        <button type="button" class="btn btn-ghost btn-xs">✕</button>
      `;
      row.querySelector("input").onchange = (e) => {
        c.done = e.target.checked;
        persistState();
        renderListsAndChecklist();
      };
      row.querySelector("button").onclick = () => {
        checklistItems = checklistItems.filter((x) => x.id !== c.id);
        persistState();
        renderListsAndChecklist();
      };
      chkBox.appendChild(row);
    });
  }
  if (prog) {
    const doneCount = checklistItems.filter((x) => x.done).length;
    prog.textContent = `${doneCount} / ${checklistItems.length} listos`;
  }
}

function setupBackgroundMusic() {
  const audio = $("bg-music-audio");
  const btn = $("bg-music-toggle");
  const vol = $("bg-music-vol");
  if (!audio || !btn) return;
  const savedOn = localStorage.getItem("bpf_music_on") === "1";
  const savedVol = parseFloat(localStorage.getItem("bpf_music_vol") || "0.25");
  audio.volume = Number.isFinite(savedVol) ? savedVol : 0.25;
  if (vol) vol.value = String(audio.volume);

  const syncLabel = () => {
    btn.textContent = audio.paused ? "♪ Música: OFF" : "♪ Música: ON";
  };

  if (savedOn) {
    audio.play().then(syncLabel).catch(syncLabel);
  } else {
    syncLabel();
  }

  btn.addEventListener("click", () => {
    if (audio.paused) {
      audio.play().then(() => {
        localStorage.setItem("bpf_music_on", "1");
        syncLabel();
      }).catch(() => showToast("Haz clic nuevamente o revisa el audio", "info"));
    } else {
      audio.pause();
      localStorage.setItem("bpf_music_on", "0");
      syncLabel();
    }
  });

  vol?.addEventListener("input", () => {
    audio.volume = parseFloat(vol.value || "0.25");
    localStorage.setItem("bpf_music_vol", String(audio.volume));
  });
}

function highlightCurrentNav() {
  const cur = (location.pathname.split("/").pop() || "index.html").toLowerCase();
  document.querySelectorAll(".nav-principal a").forEach((a) => {
    const href = (a.getAttribute("href") || "").toLowerCase();
    if (href === cur) a.classList.add("active-link");
  });
}

document.addEventListener("DOMContentLoaded", async () => {
  highlightCurrentNav();
  setupBackgroundMusic();
  await detectBackend();

  $("menu-toggle")?.addEventListener("click", () => {
    $("menu-desplegable")?.classList.toggle("hidden");
  });

  // Session UI
  const savedUser = JSON.parse(localStorage.getItem("bpf_user") || "null");
  if (savedUser) {
    if ($("user-badge")) $("user-badge").textContent = `Sesión: ${savedUser.display_name || savedUser.username}`;
    if ($("session-status-box")) {
      $("session-status-box").classList.remove("hidden");
      $("session-status-text").textContent = `Sesión iniciada como ${savedUser.display_name || savedUser.username}`;
    }
  }

  async function doLogin(username, password) {
    if ($("login-error")) $("login-error").textContent = "";
    if (serverOnline) {
      try {
        const data = await apiFetch("/api/login", { method: "POST", body: JSON.stringify({ username, password }) });
        authToken = data.token;
        localStorage.setItem("bpf_token", authToken);
        localStorage.setItem("bpf_user", JSON.stringify(data));
        showToast(`Bienvenido, ${data.display_name}`, "success");
        setTimeout(() => (location.href = "pruebas.html"), 350);
        return;
      } catch (err) {
        if ($("login-error")) $("login-error").textContent = err.message;
        return;
      }
    }
    const found = TEAM_ACCOUNTS.find((u) => u.username === username.trim().toLowerCase() && u.pass === password);
    if (!found) {
      if ($("login-error")) $("login-error").textContent = "Usuario o contraseña inválidos.";
      return;
    }
    localStorage.setItem("bpf_user", JSON.stringify(found));
    showToast(`Bienvenido, ${found.display_name}`, "success");
    setTimeout(() => (location.href = "pruebas.html"), 350);
  }

  $("login-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    doLogin($("username").value, $("password").value);
  });

  document.querySelectorAll(".chip-btn").forEach((btn) => {
    btn.addEventListener("click", () => doLogin(btn.dataset.user, btn.dataset.pass));
  });

  $("logout-btn")?.addEventListener("click", async () => {
    if (serverOnline && authToken) await apiFetch("/api/logout", { method: "POST" }).catch(() => {});
    localStorage.removeItem("bpf_token");
    localStorage.removeItem("bpf_user");
    authToken = "";
    showToast("Sesión cerrada", "info");
    if ($("session-status-box")) $("session-status-box").classList.add("hidden");
  });

  // Lab controls
  if ($("telemetry-chart")) {
    refreshPorts();
    loadExperiments();
    updateFormulaCalculator();
    drawChart();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(pollTelemetry, 300);
  }

  $("refresh-ports-btn")?.addEventListener("click", refreshPorts);
  $("connect-btn")?.addEventListener("click", async () => {
    const port = $("port-select").value;
    const baudrate = Number($("baudrate-select").value || 115200);
    const profile = $("sim-profile-select").value;
    if (serverOnline) {
      try {
        await apiFetch("/api/serial/connect", { method: "POST", body: JSON.stringify({ port, baudrate, simulate: port === "SIMULACION", profile }) });
        showToast(`Conectado a ${port}`, "success");
      } catch (err) { showToast(err.message, "error"); }
    }
  });
  $("simulate-btn")?.addEventListener("click", async () => {
    const profile = $("sim-profile-select").value;
    if (serverOnline) {
      await apiFetch("/api/serial/connect", { method: "POST", body: JSON.stringify({ port: "SIMULACION", simulate: true, profile }) });
      showToast(`Simulador activo (${profile})`, "success");
    }
  });
  $("disconnect-btn")?.addEventListener("click", async () => {
    if (serverOnline) {
      await apiFetch("/api/serial/disconnect", { method: "POST" });
      showToast("Desconectado", "info");
    }
  });
  $("send-cmd-btn")?.addEventListener("click", async () => {
    const cmd = $("esp32-cmd-input").value.trim();
    if (!cmd || !serverOnline) return;
    await apiFetch("/api/serial/command", { method: "POST", body: JSON.stringify({ command: cmd }) });
    showToast(`Enviado: ${cmd}`, "success");
    $("esp32-cmd-input").value = "";
  });
  document.querySelectorAll(".cmd-quick").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!serverOnline) return;
      await apiFetch("/api/serial/command", { method: "POST", body: JSON.stringify({ command: btn.dataset.cmd }) });
      showToast(`Comando ${btn.dataset.cmd} enviado`, "success");
    });
  });
  $("start-wave-btn")?.addEventListener("click", async () => {
    if (!serverOnline) return;
    await apiFetch("/api/wave/configure", {
      method: "POST",
      body: JSON.stringify({
        enabled: true,
        wave_type: $("wave-type-select").value,
        frequency_hz: Number($("wave-freq-input").value || 2.0),
        amplitude: Number($("wave-amp-input").value || 1.0),
        countdown_seconds: 20,
      }),
    });
    showToast("Ondas activadas (20s)", "success");
  });
  $("stop-wave-btn")?.addEventListener("click", async () => {
    if (!serverOnline) return;
    await apiFetch("/api/wave/configure", { method: "POST", body: JSON.stringify({ enabled: false }) });
    showToast("Ondas detenidas", "info");
  });
  $("pause-plot-btn")?.addEventListener("click", () => {
    plotPaused = !plotPaused;
    $("pause-plot-btn").textContent = plotPaused ? "Reanudar gráfica" : "Pausar gráfica";
  });
  $("clear-plot-btn")?.addEventListener("click", () => {
    liveSamples = [];
    updateStatsSummary();
    drawChart();
  });
  $("save-exp-btn")?.addEventListener("click", async () => {
    if (!liveSamples.length) { showToast("Captura muestras primero", "error"); return; }
    const payload = {
      title: $("exp-title").value.trim() || "Prueba de Laboratorio",
      category: $("exp-category").value,
      notes: $("exp-notes").value.trim(),
      readings: liveSamples,
    };
    if (serverOnline) {
      const res = await apiFetch("/api/experiments", { method: "POST", body: JSON.stringify(payload) });
      showToast(`Experimento #${res.id} guardado`, "success");
    } else {
      const local = JSON.parse(localStorage.getItem("bpf_local_experiments") || "[]");
      local.unshift({ id: Date.now(), ...payload, created_at: new Date().toLocaleString() });
      localStorage.setItem("bpf_local_experiments", JSON.stringify(local));
      showToast("Guardado localmente", "success");
    }
    $("exp-title").value = "";
    $("exp-notes").value = "";
    loadExperiments();
  });
  $("export-csv-btn")?.addEventListener("click", exportCurrentCsv);
  $("reload-exp-btn")?.addEventListener("click", loadExperiments);

  $("quick-analyze-bridge-btn")?.addEventListener("click", () => {
    const out = $("quick-bridge-output");
    if (out) out.textContent = generateKakaretaResponse("Analiza la telemetría actual y calcula promedio y desviación estándar.");
  });

  ["calc-length", "calc-period", "calc-speed"].forEach((id) => {
    $(id)?.addEventListener("input", updateFormulaCalculator);
  });

  // Kakareta IA page
  if ($("chat-messages")) {
    renderSessionsList();
    renderChatMessages();
  }
  document.addEventListener("submit", (e) => {
    if (e.target && e.target.id === "chat-form") {
      e.preventDefault();
      const inp = $("chat-input");
      const text = (inp.value || "").trim();
      if (!text) return;
      pushMessage(text, "user");
      inp.value = "";
      setTimeout(() => pushMessage(generateKakaretaResponse(text), "ai"), 120);
    }
  });
  document.addEventListener("click", (e) => {
    const chip = e.target.closest(".prompt-chip");
    if (chip) {
      const p = chip.dataset.prompt;
      pushMessage(p, "user");
      setTimeout(() => pushMessage(generateKakaretaResponse(p), "ai"), 120);
    }
  });
  $("new-chat-session-btn")?.addEventListener("click", () => {
    const newId = `sess-${Date.now()}`;
    chatSessions.unshift({ id: newId, title: `Sesión ${chatSessions.length + 1}`, messages: [{ sender: "ai", text: "Nueva conversación lista. ¿De qué hablamos?" }] });
    activeSessionId = newId;
    persistState();
    renderSessionsList();
    renderChatMessages();
  });

  // Portfolio page
  if ($("portfolio-grid")) renderPortfolio();
  $("portfolio-upload-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const file = $("pf-photo-file").files && $("pf-photo-file").files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      portfolioItems.unshift({
        id: `pf-${Date.now()}`,
        title: $("pf-title").value.trim(),
        stage: $("pf-stage").value.trim() || "Armado del Proyecto",
        desc: $("pf-desc").value.trim() || "Foto del proceso de construcción.",
        img: reader.result,
      });
      persistState();
      renderPortfolio();
      $("portfolio-upload-form").reset();
      showToast("Foto agregada al portafolio", "success");
    };
    reader.readAsDataURL(file);
  });

  // Lists page
  if ($("custom-lists-container") || $("checklist-items-box")) renderListsAndChecklist();
  $("add-new-list-btn")?.addEventListener("click", () => {
    const name = ($("new-list-name").value || "").trim();
    if (!name) { showToast("Escribe el nombre de la lista", "error"); return; }
    customLists.unshift({ id: `lst-${Date.now()}`, name, items: [] });
    $("new-list-name").value = "";
    persistState();
    renderListsAndChecklist();
    showToast("Lista creada", "success");
  });
  $("checklist-add-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const txt = ($("checklist-new-item").value || "").trim();
    if (!txt) return;
    checklistItems.push({ id: `chk-${Date.now()}`, text: txt, done: false });
    $("checklist-new-item").value = "";
    persistState();
    renderListsAndChecklist();
  });
});
