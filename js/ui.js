/**
 * Minimal, Zero-Cutoff UI Controller for Physarum 2D (exact 1:1 Klein) & Physarum 3D (Depth-Cued MIP).
 */
import { Physarum2D, detectMobile } from './physarum2d.js';
import { Physarum3D } from './physarum3d.js';
import { PRESETS, PRESET_LIST, SCIENCE_REFERENCES } from './presets.js';

const HOSTED_DEFAULT = 'https://a-vip.github.io/physarum-3d/';

const qs = new URLSearchParams(window.location.search);
const isEmbed = qs.get('embed') === '1' || qs.get('embed') === 'true';
const controlsParam = qs.get('controls') || (isEmbed ? 'minimal' : 'full');
const initialMode = qs.get('mode') === '2d' ? '2d' : '3d';
const presetParam = qs.get('preset');
const themeParam = qs.get('theme');
const autoRotateParam = qs.get('autorotate');
const qualityParam = qs.get('quality') || 'auto';
const transparentBg = qs.get('bg') === 'transparent';

if (transparentBg) document.body.classList.add('transparent-bg');
if (isEmbed) {
  document.body.classList.add('embed-mode');
  document.body.classList.add(`embed-controls-${controlsParam === 'full' ? 'full' : controlsParam === '0' ? '0' : 'minimal'}`);
}

const fallback = document.getElementById('webgl-fallback');
const telemetryEl = document.getElementById('telemetry');
const drawer = document.getElementById('control-drawer');
const drawerHeading = document.getElementById('drawer-heading');
const drawerSub = document.getElementById('drawer-sub');
const activeToolPill = document.getElementById('active-tool-pill');
const activeToolText = document.getElementById('active-tool-text');
const recPill = document.getElementById('rec-pill');
const recTimerEl = document.getElementById('rec-timer');
const recordBtn = document.getElementById('btn-record-video');

// Video Recording State (MediaRecorder + canvas.captureStream)
let mediaRecorder = null;
let recordedChunks = [];
let recordStream = null;
let recordInterval = 0;
let recordStartTs = 0;
let recordExt = 'webm';

function pickSupportedMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = [
    { mime: 'video/webm;codecs=vp9', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
    { mime: 'video/mp4;codecs=avc1', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
  ];
  for (const c of candidates) {
    if (!MediaRecorder.isTypeSupported || MediaRecorder.isTypeSupported(c.mime)) {
      return c;
    }
  }
  return { mime: '', ext: 'webm' };
}

function formatRecTime(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
  if (recordInterval) {
    clearInterval(recordInterval);
    recordInterval = 0;
  }
  recPill.classList.add('hidden');
  recordBtn.classList.remove('recording');
  recordBtn.textContent = '🎥 Record Video';
}

function startRecording() {
  if (!canvas || typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
    recordBtn.textContent = 'Video N/A';
    recordBtn.disabled = true;
    return;
  }
  const choice = pickSupportedMime();
  if (!choice) {
    recordBtn.textContent = 'Video N/A';
    recordBtn.disabled = true;
    return;
  }
  recordExt = choice.ext;
  const fps = detectMobile() ? 30 : 60;
  recordStream = canvas.captureStream(fps);
  recordedChunks = [];
  try {
    mediaRecorder = choice.mime
      ? new MediaRecorder(recordStream, { mimeType: choice.mime, videoBitsPerSecond: 6_000_000 })
      : new MediaRecorder(recordStream);
  } catch {
    mediaRecorder = new MediaRecorder(recordStream);
  }
  mediaRecorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
  };
  mediaRecorder.onstop = () => {
    const type = choice.mime || 'video/webm';
    const blob = new Blob(recordedChunks, { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `physarum-${activeMode}-${Date.now()}.${recordExt}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    recordStream?.getTracks().forEach((t) => t.stop());
    recordStream = null;
    mediaRecorder = null;
    recordedChunks = [];
  };
  mediaRecorder.start(250);
  recordStartTs = Date.now();
  recTimerEl.textContent = 'REC 00:00';
  recPill.classList.remove('hidden');
  recordBtn.classList.add('recording');
  recordBtn.textContent = '⏹ Stop Video';
  recordInterval = setInterval(() => {
    recTimerEl.textContent = `REC ${formatRecTime(Date.now() - recordStartTs)}`;
  }, 500);
}

function toggleRecording() {
  if (mediaRecorder && mediaRecorder.state === 'recording') stopRecording();
  else startRecording();
}

let activeMode = initialMode;
let currentQuality = qualityParam;
let sim = null;
let canvas = document.getElementById('sim-canvas');
let pointerMode = 'orbit';
const pointers = new Map();
let lastTapTime = 0;
let lastPinchDist = 0;
let lastMidX = 0;
let lastMidY = 0;

function recreateCanvas() {
  const next = document.createElement('canvas');
  next.id = 'sim-canvas';
  next.setAttribute('aria-label', 'Interactive Physarum WebGL2 Simulation');
  canvas.replaceWith(next);
  canvas = next;
  bindCanvasEvents(canvas);
  return next;
}

function setPointerMode(mode) {
  pointerMode = mode;
  canvas.classList.toggle('mode-food', mode === 'food');
  canvas.classList.toggle('mode-light', mode === 'light');
  if (mode === 'orbit') {
    activeToolPill.classList.add('hidden');
  } else {
    activeToolText.textContent = mode === 'food' ? 'Tap canvas to place 3D food' : 'Drag canvas to move UV light';
    activeToolPill.classList.remove('hidden');
    if (mode === 'light' && activeMode === '3d' && sim && !sim.params.lightEnabled) {
      sim.setParam('lightEnabled', 1);
      document.getElementById('ctrl-lightEnabled').checked = true;
    }
  }
}

function mountEngine(mode) {
  if (mediaRecorder && mediaRecorder.state === 'recording') stopRecording();
  if (sim) {
    sim.dispose();
    sim = null;
  }
  activeMode = mode;
  setPointerMode('orbit');
  document.body.classList.toggle('mode-2d', mode === '2d');
  document.body.classList.toggle('mode-3d', mode === '3d');
  document.getElementById('switch-2d').classList.toggle('active', mode === '2d');
  document.getElementById('switch-2d').setAttribute('aria-checked', String(mode === '2d'));
  document.getElementById('switch-3d').classList.toggle('active', mode === '3d');
  document.getElementById('switch-3d').setAttribute('aria-checked', String(mode === '3d'));
  drawerHeading.textContent = mode === '2d' ? 'Physarum 2D' : 'Physarum 3D';
  document.getElementById('embed-btn-mode').textContent = mode.toUpperCase();

  const freshCanvas = recreateCanvas();

  if (mode === '2d') {
    sim = new Physarum2D(freshCanvas, {
      transparentBg,
      quality: currentQuality,
      params: readKlein2DParams(),
      onStats: (st) => {
        telemetryEl.textContent = `${st.fps} FPS · ${Math.round(st.agents / 1000)}k agents`;
        drawerSub.textContent = `${st.agents.toLocaleString()} unique agents`;
      },
    });
    drawerSub.textContent = `${sim.numAgents.toLocaleString()} unique agents`;
  } else {
    sim = new Physarum3D(freshCanvas, {
      preset: presetParam && PRESETS[presetParam] ? presetParam : 'klein3d',
      theme: themeParam !== null ? Number(themeParam) : undefined,
      autoRotate: autoRotateParam !== null ? autoRotateParam !== '0' : true,
      quality: currentQuality,
      gridSize: qs.get('res') ? Number(qs.get('res')) : undefined,
      numAgents: qs.get('agents') ? Number(qs.get('agents')) : undefined,
      transparentBg,
      onStats: (st) => {
        telemetryEl.textContent = `${st.fps} FPS · ${Math.round(st.agents / 1000)}k · ${st.gridSize}³`;
        drawerSub.textContent = `${st.agents.toLocaleString()} unique agents`;
      },
    });
    drawerSub.textContent = `${sim.numAgents.toLocaleString()} unique agents`;
    sync3DControlsFromSim();
  }

  if (!sim || !sim.gl) fallback.classList.remove('hidden');
  else fallback.classList.add('hidden');
  syncPlayState();
  updateOpenFullLink();
}

function readKlein2DParams() {
  return {
    sensorOffsetDst: Number(document.getElementById('k2d-sensorOffsetDst').value) * 0.001,
    sensorSize: Number(document.getElementById('k2d-sensorSize').value),
    sensorAngleRad: Number(document.getElementById('k2d-sensorAngleRad').value) * 0.01,
    turnSpeed: Number(document.getElementById('k2d-turnSpeed').value),
    steckMode: document.getElementById('k2d-steckMode').checked ? 1 : 0,
  };
}

// Drawer always starts collapsed so the view is completely unobstructed!
let drawerOpen = false;
function setDrawerOpen(open) {
  drawerOpen = open;
  drawer.classList.toggle('collapsed', !open);
  document.getElementById('btn-drawer-toggle')?.setAttribute('aria-expanded', String(open));
}
setDrawerOpen(false);

// Build Preset Chips & Science List & Embed Selects
const presetGrid = document.getElementById('preset-grid');
const embedOptPreset = document.getElementById('embed-opt-preset');
for (const preset of PRESET_LIST) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'preset-card';
  card.dataset.preset = preset.id;
  card.textContent = preset.shortName;
  card.title = preset.description;
  card.addEventListener('click', () => {
    if (activeMode !== '3d' || !sim) return;
    sim.applyPreset(preset.id);
    sync3DControlsFromSim();
  });
  presetGrid.appendChild(card);
  embedOptPreset.add(new Option(preset.name, preset.id));
}

const scienceList = document.getElementById('science-list');
for (const ref of SCIENCE_REFERENCES) {
  const item = document.createElement('article');
  item.className = 'science-item';
  item.innerHTML = `
    <a href="${ref.url}" target="_blank" rel="noopener">${ref.title}</a>
    <span class="science-journal">${ref.journal}</span>
    <p>${ref.summary}</p>
  `;
  scienceList.appendChild(item);
}

// 2D Controls (exact Klein scaling)
[
  { id: 'k2d-sensorOffsetDst', val: 'k2d-val-sensorOffsetDst', key: 'sensorOffsetDst', factor: 0.001, fmt: (v) => v.toFixed(3) },
  { id: 'k2d-sensorSize', val: 'k2d-val-sensorSize', key: 'sensorSize', factor: 1, fmt: (v) => `${Math.round(v)}` },
  { id: 'k2d-sensorAngleRad', val: 'k2d-val-sensorAngleRad', key: 'sensorAngleRad', factor: 0.01, fmt: (v) => v.toFixed(2) },
  { id: 'k2d-turnSpeed', val: 'k2d-val-turnSpeed', key: 'turnSpeed', factor: 1, fmt: (v) => `${Math.round(v)}` },
].forEach((b) => {
  const el = document.getElementById(b.id);
  const valEl = document.getElementById(b.val);
  el.addEventListener('input', () => {
    const scaled = Number(el.value) * b.factor;
    valEl.textContent = b.fmt(scaled);
    if (activeMode === '2d' && sim) sim.setParam(b.key, scaled);
  });
});
document.getElementById('k2d-steckMode').addEventListener('change', (e) => {
  if (activeMode === '2d' && sim) sim.setParam('steckMode', e.target.checked ? 1 : 0);
});

// 3D Controls
const SLIDERS_3D = [
  { id: 'sensorOffsetDst', fmt: (v) => v.toFixed(3) },
  { id: 'sensorSize', fmt: (v) => `${Math.round(v)}` },
  { id: 'sensorAngleRad', fmt: (v) => `${v.toFixed(2)} rad` },
  { id: 'turnAngleRad', fmt: (v) => `${v.toFixed(2)} rad` },
  { id: 'divergence', fmt: (v) => v.toFixed(3) },
  { id: 'scatterFlux', fmt: (v) => v.toFixed(2) },
  { id: 'moveSpeed', fmt: (v) => v.toFixed(2) },
  { id: 'diffuseRate', fmt: (v) => v.toFixed(1) },
  { id: 'decayRate', fmt: (v) => v.toFixed(2) },
  { id: 'agentBrightness', fmt: (v) => v.toFixed(2) },
  { id: 'pointSize', fmt: (v) => v.toFixed(2) },
  { id: 'depthCue', fmt: (v) => v.toFixed(2) },
  { id: 'cameraFov', fmt: (v) => `${Math.round(v)}°` },
  { id: 'trailAura', fmt: (v) => v.toFixed(2) },
  { id: 'brightness', fmt: (v) => v.toFixed(2) },
  { id: 'cutawayZ', fmt: (v) => v.toFixed(2) },
  { id: 'foodAttraction', fmt: (v) => v.toFixed(2) },
  { id: 'oscillationAmp', fmt: (v) => v.toFixed(2) },
];
const TOGGLES_3D = ['steckMode', 'showFood', 'lightEnabled', 'chemorepulsion', 'showBounds'];
const SELECTS_3D = ['boundaryMode', 'numSpecies', 'palette'];

function sync3DControlsFromSim() {
  if (activeMode !== '3d' || !sim) return;
  const p = sim.params;
  for (const s of SLIDERS_3D) {
    const el = document.getElementById(`ctrl-${s.id}`);
    const valEl = document.getElementById(`val-${s.id}`);
    if (el) el.value = p[s.id];
    if (valEl) valEl.textContent = s.fmt(Number(p[s.id]));
  }
  for (const t of TOGGLES_3D) {
    const el = document.getElementById(`ctrl-${t}`);
    if (el) el.checked = Boolean(p[t]);
  }
  for (const sel of SELECTS_3D) {
    const el = document.getElementById(`ctrl-${sel}`);
    if (el) el.value = String(Math.round(p[sel]));
  }
  document.getElementById('ctrl-autoRotate').checked = sim.camera.autoRotate;
  document.getElementById('ctrl-agentCount').value = String(sim.numAgents);
  document.getElementById('val-agentCount').textContent = sim.numAgents.toLocaleString();
  drawerSub.textContent = `${sim.numAgents.toLocaleString()} unique agents`;
  document.querySelectorAll('.preset-card').forEach((c) => {
    c.classList.toggle('active', c.dataset.preset === sim.currentPresetId);
  });
  updateOpenFullLink();
  syncPlayState();
}

function updateOpenFullLink() {
  const link = document.getElementById('embed-open-full');
  if (!link) return;
  const q = new URLSearchParams({ mode: activeMode });
  if (activeMode === '3d' && sim?.currentPresetId) q.set('preset', sim.currentPresetId);
  link.href = `${window.location.origin}${window.location.pathname}?${q.toString()}`;
}

function syncPlayState() {
  const running = Boolean(sim?.running);
  document.getElementById('icon-play').textContent = running ? '⏸' : '▶';
  document.getElementById('btn-play').classList.toggle('active', running);
  document.getElementById('btn-auto-update').classList.toggle('active', running);
  document.getElementById('embed-btn-play').textContent = running ? '⏸' : '▶';
}

for (const s of SLIDERS_3D) {
  const el = document.getElementById(`ctrl-${s.id}`);
  const valEl = document.getElementById(`val-${s.id}`);
  if (!el) continue;
  el.addEventListener('input', () => {
    const v = Number(el.value);
    if (activeMode === '3d' && sim) sim.setParam(s.id, v);
    if (valEl) valEl.textContent = s.fmt(v);
  });
}
for (const t of TOGGLES_3D) {
  const el = document.getElementById(`ctrl-${t}`);
  if (!el) continue;
  el.addEventListener('change', () => {
    if (activeMode !== '3d' || !sim) return;
    sim.setParam(t, el.checked ? 1 : 0);
    if (t === 'steckMode') {
      document.getElementById('ctrl-palette').value = el.checked ? '1' : String(Math.round(sim.params.palette));
    }
  });
}
for (const sel of SELECTS_3D) {
  const el = document.getElementById(`ctrl-${sel}`);
  if (!el) continue;
  el.addEventListener('change', () => {
    if (activeMode !== '3d' || !sim) return;
    const v = Number(el.value);
    sim.setParam(sel, v);
    if (sel === 'palette') {
      sim.setParam('steckMode', v === 1 ? 1 : 0);
      document.getElementById('ctrl-steckMode').checked = v === 1;
    }
  });
}

document.getElementById('ctrl-autoRotate').addEventListener('change', (e) => {
  if (activeMode === '3d' && sim) sim.camera.autoRotate = e.target.checked;
});
document.getElementById('ctrl-quality').value = currentQuality;
document.getElementById('ctrl-quality').addEventListener('change', (e) => {
  currentQuality = e.target.value;
  sim?.setQuality(currentQuality);
  if (sim) {
    drawerSub.textContent = `${sim.numAgents.toLocaleString()} unique agents`;
    if (activeMode === '3d') {
      document.getElementById('ctrl-agentCount').value = String(sim.numAgents);
      document.getElementById('val-agentCount').textContent = sim.numAgents.toLocaleString();
    }
  }
});
document.getElementById('ctrl-agentCount').addEventListener('input', (e) => {
  document.getElementById('val-agentCount').textContent = Number(e.target.value).toLocaleString();
});
document.getElementById('ctrl-agentCount').addEventListener('change', (e) => {
  if (activeMode === '3d' && sim) {
    const n = Number(e.target.value);
    sim.setAgentCount(n);
    drawerSub.textContent = `${sim.numAgents.toLocaleString()} unique agents`;
  }
});

// Biology pointer tools
document.getElementById('btn-place-food').addEventListener('click', () => {
  setPointerMode('food');
  if (detectMobile() || window.innerWidth <= 768) setDrawerOpen(false);
});
document.getElementById('btn-drag-light').addEventListener('click', () => {
  setPointerMode('light');
  if (detectMobile() || window.innerWidth <= 768) setDrawerOpen(false);
});
document.getElementById('btn-tool-done').addEventListener('click', () => setPointerMode('orbit'));

document.querySelectorAll('[data-food]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (activeMode !== '3d' || !sim) return;
    const layout = btn.dataset.food;
    sim.setFoodLayout(layout);
    sim.setParam('showFood', layout === 'none' ? 0 : 1);
    document.getElementById('ctrl-showFood').checked = layout !== 'none';
    if (layout !== 'none' && sim.params.foodAttraction < 0.12) {
      sim.setParam('foodAttraction', 0.28);
      document.getElementById('ctrl-foodAttraction').value = '0.28';
      document.getElementById('val-foodAttraction').textContent = '0.28';
    }
  });
});

// Primary Buttons
document.getElementById('switch-2d').addEventListener('click', () => mountEngine('2d'));
document.getElementById('switch-3d').addEventListener('click', () => mountEngine('3d'));
document.getElementById('btn-play').addEventListener('click', () => { sim?.togglePlay(); syncPlayState(); });
document.getElementById('btn-auto-update').addEventListener('click', () => { sim?.start(); syncPlayState(); });
document.getElementById('btn-manual-update').addEventListener('click', () => { sim?.step(); syncPlayState(); });
document.getElementById('btn-reset').addEventListener('click', () => sim?.reset());
document.getElementById('btn-reset-cam').addEventListener('click', () => {
  if (activeMode === '3d' && sim) sim.camera.reset(sim.params.boundaryMode);
});
document.querySelectorAll('[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (activeMode === '3d' && sim) sim.camera.setView(btn.dataset.view);
  });
});
document.getElementById('btn-drawer-toggle').addEventListener('click', () => setDrawerOpen(!drawerOpen));
document.getElementById('btn-drawer-close').addEventListener('click', () => setDrawerOpen(false));
document.getElementById('btn-snap-png').addEventListener('click', () => {
  if (!sim) return;
  const a = document.createElement('a');
  a.href = sim.capturePNG();
  a.download = `physarum-${activeMode}-${Date.now()}.png`;
  a.click();
});
recordBtn.addEventListener('click', toggleRecording);
document.getElementById('btn-rec-stop').addEventListener('click', stopRecording);

// Embed Corner Controls
document.getElementById('embed-btn-play').addEventListener('click', () => { sim?.togglePlay(); syncPlayState(); });
document.getElementById('embed-btn-reset').addEventListener('click', () => sim?.reset());
document.getElementById('embed-btn-mode').addEventListener('click', () => mountEngine(activeMode === '3d' ? '2d' : '3d'));

// Modals
function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
  if (id === 'modal-embed') updateEmbedSnippets();
}
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }
document.getElementById('btn-science').addEventListener('click', () => openModal('modal-science'));
document.getElementById('btn-embed').addEventListener('click', () => openModal('modal-embed'));
document.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', () => closeModal(el.dataset.close)));

function getBaseUrl() {
  if (window.location.hostname.endsWith('github.io') || window.location.protocol === 'https:') {
    return `${window.location.origin}${window.location.pathname.replace(/index\.html$/, '')}`;
  }
  return HOSTED_DEFAULT;
}
function updateEmbedSnippets() {
  const base = getBaseUrl();
  const mode = document.getElementById('embed-opt-mode').value;
  const preset = embedOptPreset.value || 'klein3d';
  const ctrl = document.getElementById('embed-opt-controls').value;
  const rotate = document.getElementById('embed-opt-rotate').checked ? '1' : '0';
  const q = new URLSearchParams({ embed: '1', mode, controls: ctrl });
  if (mode === '3d') {
    q.set('preset', preset);
    q.set('autorotate', rotate);
  }
  const url = `${base}?${q.toString()}`;
  document.getElementById('snippet-iframe').textContent =
`<iframe
  src="${url}"
  title="Physarum Simulation"
  style="width:100%;aspect-ratio:16/10;border:0;border-radius:12px;overflow:hidden;background:#000;"
  allow="fullscreen"
  loading="lazy">
</iframe>`;
  document.getElementById('snippet-wc').textContent =
`<script src="${base}embed.js"></script>
<physarum-3d
  mode="${mode}"${mode === '3d' ? `\n  preset="${preset}"\n  autorotate="${rotate}"` : ''}
  controls="${ctrl}"
  style="display:block;width:100%;aspect-ratio:16/10;border-radius:12px;overflow:hidden;">
</physarum-3d>`;
}
embedOptPreset.value = presetParam && PRESETS[presetParam] ? presetParam : 'klein3d';
['embed-opt-mode', 'embed-opt-preset', 'embed-opt-controls', 'embed-opt-rotate'].forEach((id) => {
  document.getElementById(id).addEventListener('change', updateEmbedSnippets);
});
document.querySelectorAll('.copy-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(document.getElementById(btn.dataset.copy).textContent);
      const orig = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = orig; }, 1400);
    } catch {
      btn.textContent = 'Select manually';
    }
  });
});

// Pointer Events (3D Orbit / Pinch Zoom / Pan / Food / UV Light)
function bindCanvasEvents(target) {
  target.addEventListener('pointerdown', (e) => {
    if (activeMode !== '3d' || !sim) return;
    target.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey });

    if (pointers.size === 1) {
      if (pointerMode === 'food') {
        const pt = sim.camera.screenToVolumePoint(e.clientX, e.clientY, target.getBoundingClientRect(), false);
        if (pt) {
          sim.addFoodNode(pt.x, pt.y, pt.z);
          document.getElementById('ctrl-showFood').checked = true;
          document.getElementById('ctrl-foodAttraction').value = sim.params.foodAttraction;
          document.getElementById('val-foodAttraction').textContent = sim.params.foodAttraction.toFixed(2);
        }
        return;
      }
      if (pointerMode === 'light') {
        const pt = sim.camera.screenToVolumePoint(e.clientX, e.clientY, target.getBoundingClientRect(), false);
        if (pt) sim.setLightPos(pt.x, pt.y, pt.z);
        return;
      }
      sim.isDragging = true;
      const now = performance.now();
      if (now - lastTapTime < 280) sim.camera.reset(sim.params.boundaryMode);
      lastTapTime = now;
    } else if (pointers.size === 2) {
      sim.isDragging = true;
      const [a, b] = [...pointers.values()];
      lastPinchDist = Math.hypot(b.x - a.x, b.y - a.y);
      lastMidX = (a.x + b.x) * 0.5;
      lastMidY = (a.y + b.y) * 0.5;
    }
  });

  target.addEventListener('pointermove', (e) => {
    if (activeMode !== '3d' || !sim) return;
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: prev.button, shift: e.shiftKey });

    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const midX = (a.x + b.x) * 0.5;
      const midY = (a.y + b.y) * 0.5;
      if (lastPinchDist > 0) {
        sim.camera.zoom((lastPinchDist - dist) * 4.5);
        sim.camera.pan(midX - lastMidX, midY - lastMidY);
      }
      lastPinchDist = dist; lastMidX = midX; lastMidY = midY;
      return;
    }
    if (pointerMode === 'light') {
      const pt = sim.camera.screenToVolumePoint(e.clientX, e.clientY, target.getBoundingClientRect(), false);
      if (pt) sim.setLightPos(pt.x, pt.y, pt.z);
      return;
    }
    if (pointerMode === 'orbit') {
      if (prev.button === 2 || prev.shift) sim.camera.pan(dx, dy);
      else sim.camera.orbit(dx, dy);
    }
  });

  const endPtr = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 0 && sim && activeMode === '3d') {
      sim.isDragging = false;
      lastPinchDist = 0;
    }
  };
  target.addEventListener('pointerup', endPtr);
  target.addEventListener('pointercancel', endPtr);
  target.addEventListener('contextmenu', (e) => e.preventDefault());
  target.addEventListener('wheel', (e) => {
    if (activeMode !== '3d' || !sim) return;
    e.preventDefault();
    sim.camera.zoom(e.deltaY);
  }, { passive: false });
}

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') { e.preventDefault(); sim?.togglePlay(); syncPlayState(); }
  else if (e.key === '.') { sim?.step(); syncPlayState(); }
  else if (e.key.toLowerCase() === 'r') { sim?.reset(); }
  else if (e.key === 'Escape') { closeModal('modal-science'); closeModal('modal-embed'); setDrawerOpen(false); }
});

window.addEventListener('resize', () => sim?.resize());

// postMessage API for Embedded Websites
window.addEventListener('message', (e) => {
  const msg = e.data;
  if (!msg || typeof msg !== 'object' || msg.source === 'physarum-3d') return;
  switch (msg.type) {
    case 'play': sim?.start(); syncPlayState(); break;
    case 'pause': sim?.pause(); syncPlayState(); break;
    case 'step': sim?.step(); syncPlayState(); break;
    case 'reset': sim?.reset(); break;
    case 'setMode':
      if (msg.mode === '2d' || msg.mode === '3d') mountEngine(msg.mode);
      break;
    case 'setPreset':
      if (activeMode !== '3d') mountEngine('3d');
      if (sim?.applyPreset(msg.preset)) sync3DControlsFromSim();
      break;
    case 'setParam':
      sim?.setParam(msg.key, msg.value);
      if (activeMode === '3d') sync3DControlsFromSim();
      break;
    case 'addFood':
      if (activeMode === '3d') sim?.addFoodNode(msg.x ?? 0.5, msg.y ?? 0.5, msg.z ?? 0.5, msg.r ?? 0.045);
      break;
    case 'clearFood':
      if (activeMode === '3d') sim?.clearFoodNodes();
      break;
    default: break;
  }
});

if (window.parent !== window) {
  window.parent.postMessage({ source: 'physarum-3d', type: 'ready', mode: activeMode }, '*');
}

mountEngine(initialMode);
