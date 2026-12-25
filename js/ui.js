/**
 * Responsive UI, Touch/Mouse Controls, URL Query Embedding, and postMessage API
 * for Physarum 3D.
 */
import { Physarum3D, isMobileDevice } from './physarum3d.js';
import { PRESETS, PRESET_LIST, SCIENCE_REFERENCES } from './presets.js';

const HOSTED_DEFAULT = 'https://a-vip.github.io/physarum-3d/';

const params = new URLSearchParams(window.location.search);
const isEmbed = params.get('embed') === '1' || params.get('embed') === 'true';
const controlsParam = params.get('controls') || (isEmbed ? 'minimal' : 'full');
const presetParam = params.get('preset');
const themeParam = params.get('theme');
const autoRotateParam = params.get('autorotate');
const agentsParam = params.get('agents');
const resParam = params.get('res');
const transparentBg = params.get('bg') === 'transparent';

if (transparentBg) document.body.classList.add('transparent-bg');
if (isEmbed) {
  document.body.classList.add('embed-mode');
  document.body.classList.add(`embed-controls-${controlsParam === 'full' ? 'full' : controlsParam === '0' ? '0' : 'minimal'}`);
}

const canvas = document.getElementById('sim-canvas');
const fallback = document.getElementById('webgl-fallback');
const telemetryEl = document.getElementById('telemetry');
const drawer = document.getElementById('control-drawer');
const hintToast = document.getElementById('hint-toast');

const sim = new Physarum3D(canvas, {
  preset: presetParam && PRESETS[presetParam] ? presetParam : 'plasmodium',
  theme: themeParam !== null ? Number(themeParam) : undefined,
  autoRotate: autoRotateParam !== null ? autoRotateParam !== '0' : true,
  numAgents: agentsParam ? Number(agentsParam) : undefined,
  gridSize: resParam ? Number(resParam) : undefined,
  transparentBg,
  onStats: (st) => {
    telemetryEl.textContent =
      `${st.fps} FPS · ${(st.agents / 1000).toFixed(0)}k agents · ${st.gridSize}³ · ${st.precision}`;
  },
});

if (!sim.gl) {
  fallback.classList.remove('hidden');
}

// =========================================================================
// Drawer Open/Close State
// =========================================================================
const isMobile = isMobileDevice() || window.innerWidth <= 768;
let drawerOpen = !isMobile && !(isEmbed && controlsParam !== 'full');

function setDrawerOpen(open) {
  drawerOpen = open;
  drawer.classList.toggle('collapsed', !open);
  document.body.classList.toggle('drawer-open-desktop', open && window.innerWidth > 768);
  const toggleBtn = document.getElementById('btn-drawer-toggle');
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(open));
}
setDrawerOpen(drawerOpen);

// Fade hint toast after a few seconds
setTimeout(() => {
  if (hintToast) hintToast.style.opacity = '0';
}, 5500);

// =========================================================================
// Build Dynamic UI Lists (Presets, Science References, Embed dropdowns)
// =========================================================================
const presetGrid = document.getElementById('preset-grid');
const embedPresetSelect = document.getElementById('embed-preset-select');
const embedOptPreset = document.getElementById('embed-opt-preset');

for (const preset of PRESET_LIST) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'preset-card';
  card.dataset.preset = preset.id;
  card.innerHTML = `<span class="p-name">${preset.shortName}</span><span class="p-desc">${preset.description}</span>`;
  card.addEventListener('click', () => {
    sim.applyPreset(preset.id);
    syncControlsFromSim();
  });
  presetGrid.appendChild(card);

  const o1 = new Option(preset.shortName, preset.id);
  embedPresetSelect.add(o1);
  const o2 = new Option(preset.name, preset.id);
  embedOptPreset.add(o2);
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

// =========================================================================
// Control Sync Helpers
// =========================================================================
const SLIDERS = [
  { id: 'sensorOffsetDst', fmt: (v) => v.toFixed(3) },
  { id: 'sensorSize', fmt: (v) => `${Math.round(v)}` },
  { id: 'sensorAngleRad', fmt: (v) => `${v.toFixed(2)} rad (${Math.round((v * 180) / Math.PI)}°)` },
  { id: 'turnSpeed', fmt: (v) => v.toFixed(1) },
  { id: 'steerRandomness', fmt: (v) => v.toFixed(2) },
  { id: 'moveSpeed', fmt: (v) => v.toFixed(2) },
  { id: 'diffuseRate', fmt: (v) => v.toFixed(1) },
  { id: 'decayRate', fmt: (v) => v.toFixed(2) },
  { id: 'depositWeight', fmt: (v) => v.toFixed(2) },
  { id: 'foodAttraction', fmt: (v) => v.toFixed(2) },
  { id: 'oscillationAmp', fmt: (v) => v.toFixed(2) },
  { id: 'oscillationFreq', fmt: (v) => v.toFixed(1) },
  { id: 'lightRadius', fmt: (v) => v.toFixed(2) },
  { id: 'lightStrength', fmt: (v) => v.toFixed(1) },
  { id: 'crossSpeciesWeight', fmt: (v) => v.toFixed(2) },
  { id: 'exposure', fmt: (v) => v.toFixed(2) },
  { id: 'densityScale', fmt: (v) => v.toFixed(2) },
  { id: 'surfaceShading', fmt: (v) => v.toFixed(2) },
  { id: 'cutawayZ', fmt: (v) => v.toFixed(2) },
];

const TOGGLES = ['steckMode', 'showFood', 'lightEnabled', 'chemorepulsion', 'showBounds', 'showAgents'];
const SELECTS = ['boundaryMode', 'numSpecies', 'palette'];

function syncControlsFromSim() {
  const p = sim.params;
  for (const s of SLIDERS) {
    const el = document.getElementById(`ctrl-${s.id}`);
    const valEl = document.getElementById(`val-${s.id}`);
    if (el) el.value = p[s.id];
    if (valEl) valEl.textContent = s.fmt(Number(p[s.id]));
  }
  for (const t of TOGGLES) {
    const el = document.getElementById(`ctrl-${t}`);
    if (el) el.checked = Boolean(p[t]);
  }
  for (const sel of SELECTS) {
    const el = document.getElementById(`ctrl-${sel}`);
    if (el) el.value = String(Math.round(p[sel]));
  }
  document.getElementById('ctrl-gridSize').value = String(sim.gridSize);
  document.getElementById('ctrl-agentCount').value = String(sim.numAgents);
  document.getElementById('val-agentCount').textContent = sim.numAgents.toLocaleString();
  document.getElementById('ctrl-autoRotate').checked = sim.camera.autoRotate;
  document.getElementById('btn-autorotate').classList.toggle('active', sim.camera.autoRotate);

  document.querySelectorAll('.preset-card').forEach((c) => {
    c.classList.toggle('active', c.dataset.preset === sim.currentPresetId);
  });
  embedPresetSelect.value = sim.currentPresetId;
  const openFullLink = document.getElementById('embed-open-full');
  if (openFullLink) {
    openFullLink.href = `${window.location.origin}${window.location.pathname}?preset=${encodeURIComponent(sim.currentPresetId)}`;
  }
  syncPlayState();
}

function syncPlayState() {
  const playIcon = document.getElementById('icon-play');
  const btnPlay = document.getElementById('btn-play');
  const btnAuto = document.getElementById('btn-auto-update');
  const embedPlay = document.getElementById('embed-btn-play');
  if (playIcon) playIcon.textContent = sim.running ? '⏸' : '▶';
  if (btnPlay) btnPlay.classList.toggle('active', sim.running);
  if (btnAuto) btnAuto.classList.toggle('active', sim.running);
  if (embedPlay) embedPlay.textContent = sim.running ? '⏸' : '▶';
}

// Bind Sliders
for (const s of SLIDERS) {
  const el = document.getElementById(`ctrl-${s.id}`);
  const valEl = document.getElementById(`val-${s.id}`);
  if (!el) continue;
  el.addEventListener('input', () => {
    const v = Number(el.value);
    sim.setParam(s.id, v);
    if (valEl) valEl.textContent = s.fmt(v);
  });
}

// Bind Toggles
for (const t of TOGGLES) {
  const el = document.getElementById(`ctrl-${t}`);
  if (!el) continue;
  el.addEventListener('change', () => {
    sim.setParam(t, el.checked ? 1 : 0);
    if (t === 'steckMode' && el.checked) {
      document.getElementById('ctrl-palette').value = '1';
    } else if (t === 'steckMode' && !el.checked) {
      document.getElementById('ctrl-palette').value = String(Math.round(sim.params.palette));
    }
  });
}

// Bind Selects
for (const sel of SELECTS) {
  const el = document.getElementById(`ctrl-${sel}`);
  if (!el) continue;
  el.addEventListener('change', () => {
    const v = Number(el.value);
    sim.setParam(sel, v);
    if (sel === 'palette') {
      sim.setParam('steckMode', v === 1 ? 1 : 0);
      document.getElementById('ctrl-steckMode').checked = v === 1;
    }
  });
}

document.getElementById('ctrl-gridSize').addEventListener('change', (e) => {
  sim.setResolution(Number(e.target.value));
});
document.getElementById('ctrl-agentCount').addEventListener('input', (e) => {
  document.getElementById('val-agentCount').textContent = Number(e.target.value).toLocaleString();
});
document.getElementById('ctrl-agentCount').addEventListener('change', (e) => {
  sim.setAgentCount(Number(e.target.value));
});
document.getElementById('ctrl-autoRotate').addEventListener('change', (e) => {
  sim.camera.autoRotate = e.target.checked;
  document.getElementById('btn-autorotate').classList.toggle('active', sim.camera.autoRotate);
});

// Food layout buttons
document.querySelectorAll('[data-food]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const layout = btn.dataset.food;
    sim.setFoodLayout(layout);
    sim.setParam('showFood', layout === 'none' ? 0 : 1);
    document.getElementById('ctrl-showFood').checked = layout !== 'none';
  });
});

// Tabs
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    const name = tab.dataset.tab;
    document.querySelectorAll('.tab').forEach((t) => {
      const active = t === tab;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${name}`);
    });
  });
});

// Action Buttons
function downloadSnapshot() {
  const url = sim.capturePNG();
  const a = document.createElement('a');
  a.href = url;
  a.download = `physarum-3d-${sim.currentPresetId}-${Date.now()}.png`;
  a.click();
}

document.getElementById('btn-play').addEventListener('click', () => { sim.togglePlay(); syncPlayState(); });
document.getElementById('btn-auto-update').addEventListener('click', () => { sim.start(); syncPlayState(); });
document.getElementById('btn-step').addEventListener('click', () => { sim.step(); syncPlayState(); });
document.getElementById('btn-manual-update').addEventListener('click', () => { sim.step(); syncPlayState(); });
document.getElementById('btn-reset').addEventListener('click', () => { sim.reset(); });
document.getElementById('btn-reset-cam').addEventListener('click', () => { sim.camera.reset(sim.params.boundaryMode); });
document.getElementById('btn-autorotate').addEventListener('click', () => {
  sim.camera.autoRotate = !sim.camera.autoRotate;
  document.getElementById('ctrl-autoRotate').checked = sim.camera.autoRotate;
  document.getElementById('btn-autorotate').classList.toggle('active', sim.camera.autoRotate);
});
document.getElementById('btn-screenshot').addEventListener('click', downloadSnapshot);
document.getElementById('btn-snap-png').addEventListener('click', downloadSnapshot);
document.getElementById('btn-drawer-toggle').addEventListener('click', () => setDrawerOpen(!drawerOpen));
document.getElementById('btn-drawer-close').addEventListener('click', () => setDrawerOpen(false));

// Embed corner controls
document.getElementById('embed-btn-play').addEventListener('click', () => { sim.togglePlay(); syncPlayState(); });
document.getElementById('embed-btn-reset').addEventListener('click', () => sim.reset());
embedPresetSelect.addEventListener('change', (e) => {
  sim.applyPreset(e.target.value);
  syncControlsFromSim();
});
document.getElementById('embed-open-full').href = `${window.location.origin}${window.location.pathname}?preset=${encodeURIComponent(sim.currentPresetId)}`;

// Modals
function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
  if (id === 'modal-embed') updateEmbedSnippets();
}
function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

document.getElementById('btn-science').addEventListener('click', () => openModal('modal-science'));
document.getElementById('btn-embed').addEventListener('click', () => openModal('modal-embed'));
document.querySelectorAll('[data-close]').forEach((el) => {
  el.addEventListener('click', () => closeModal(el.dataset.close));
});

// Embed Snippet Generator
function getBaseUrl() {
  if (window.location.hostname.endsWith('github.io') || window.location.protocol === 'https:') {
    return `${window.location.origin}${window.location.pathname.replace(/index\.html$/, '')}`;
  }
  return HOSTED_DEFAULT;
}

function updateEmbedSnippets() {
  const base = getBaseUrl();
  const preset = embedOptPreset.value || sim.currentPresetId;
  const ctrl = document.getElementById('embed-opt-controls').value;
  const rotate = document.getElementById('embed-opt-rotate').checked ? '1' : '0';
  const trans = document.getElementById('embed-opt-transparent').checked;

  const q = new URLSearchParams({ embed: '1', preset, controls: ctrl, autorotate: rotate });
  if (trans) q.set('bg', 'transparent');

  const iframeUrl = `${base}?${q.toString()}`;
  document.getElementById('snippet-iframe').textContent =
`<iframe
  src="${iframeUrl}"
  title="Physarum 3D Simulation"
  style="width:100%;aspect-ratio:16/10;border:0;border-radius:12px;overflow:hidden;${trans ? 'background:transparent;' : 'background:#080a10;'}"
  allow="fullscreen"
  loading="lazy">
</iframe>`;

  document.getElementById('snippet-wc').textContent =
`<script src="${base}embed.js"></script>
<physarum-3d
  preset="${preset}"
  controls="${ctrl}"
  autorotate="${rotate}"${trans ? '\n  transparent="true"' : ''}
  style="display:block;width:100%;aspect-ratio:16/10;border-radius:12px;overflow:hidden;">
</physarum-3d>`;
}

embedOptPreset.value = sim.currentPresetId;
['embed-opt-preset', 'embed-opt-controls', 'embed-opt-rotate', 'embed-opt-transparent'].forEach((id) => {
  document.getElementById(id).addEventListener('change', updateEmbedSnippets);
});

document.querySelectorAll('.copy-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const text = document.getElementById(btn.dataset.copy).textContent;
    try {
      await navigator.clipboard.writeText(text);
      const orig = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = orig; }, 1400);
    } catch {
      btn.textContent = 'Select manually';
    }
  });
});

// =========================================================================
// Interaction Modes (Orbit / Place Food / Move UV Light)
// =========================================================================
let pointerMode = 'orbit';
document.querySelectorAll('.mode-pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    pointerMode = pill.dataset.mode;
    document.querySelectorAll('.mode-pill').forEach((p) => {
      const active = p === pill;
      p.classList.toggle('active', active);
      p.setAttribute('aria-checked', String(active));
    });
    canvas.classList.toggle('mode-food', pointerMode === 'food');
    canvas.classList.toggle('mode-light', pointerMode === 'light');
    if (pointerMode === 'light' && !sim.params.lightEnabled) {
      sim.setParam('lightEnabled', 1);
      document.getElementById('ctrl-lightEnabled').checked = true;
    }
  });
});

// Multi-touch + mouse pointer state machine
const pointers = new Map();
let lastTapTime = 0;
let lastPinchDist = 0;
let lastMidX = 0;
let lastMidY = 0;

function onPointerDown(e) {
  if (e.button === 2 && pointerMode === 'orbit') {
    // right-click pan
  }
  canvas.setPointerCapture?.(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey });

  if (pointers.size === 1) {
    if (pointerMode === 'food') {
      const pt = sim.camera.screenToVolumePoint(e.clientX, e.clientY, canvas.getBoundingClientRect(), sim.params.boundaryMode === 3);
      if (pt) {
        sim.addFoodNode(pt.x, pt.y, pt.z);
        document.getElementById('ctrl-showFood').checked = true;
        document.getElementById('val-foodAttraction').textContent = sim.params.foodAttraction.toFixed(2);
        document.getElementById('ctrl-foodAttraction').value = sim.params.foodAttraction;
      }
      return;
    }
    if (pointerMode === 'light') {
      const pt = sim.camera.screenToVolumePoint(e.clientX, e.clientY, canvas.getBoundingClientRect(), sim.params.boundaryMode === 3);
      if (pt) {
        sim.setLightPos(pt.x, pt.y, pt.z);
        document.getElementById('ctrl-lightEnabled').checked = true;
      }
      return;
    }

    sim.isDragging = true;
    const now = performance.now();
    if (now - lastTapTime < 280) {
      sim.camera.reset(sim.params.boundaryMode);
    }
    lastTapTime = now;
  } else if (pointers.size === 2) {
    sim.isDragging = true;
    const [a, b] = [...pointers.values()];
    lastPinchDist = Math.hypot(b.x - a.x, b.y - a.y);
    lastMidX = (a.x + b.x) * 0.5;
    lastMidY = (a.y + b.y) * 0.5;
  }
}

function onPointerMove(e) {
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
    lastPinchDist = dist;
    lastMidX = midX;
    lastMidY = midY;
    return;
  }

  if (pointerMode === 'light') {
    const pt = sim.camera.screenToVolumePoint(e.clientX, e.clientY, canvas.getBoundingClientRect(), sim.params.boundaryMode === 3);
    if (pt) sim.setLightPos(pt.x, pt.y, pt.z);
    return;
  }

  if (pointerMode === 'orbit') {
    if (prev.button === 2 || prev.shift) {
      sim.camera.pan(dx, dy);
    } else {
      sim.camera.orbit(dx, dy);
    }
  }
}

function onPointerUp(e) {
  pointers.delete(e.pointerId);
  if (pointers.size === 0) {
    sim.isDragging = false;
    lastPinchDist = 0;
  }
}

canvas.addEventListener('pointerdown', onPointerDown);
canvas.addEventListener('pointermove', onPointerMove);
canvas.addEventListener('pointerup', onPointerUp);
canvas.addEventListener('pointercancel', onPointerUp);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  sim.camera.zoom(e.deltaY);
}, { passive: false });

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') {
    e.preventDefault();
    sim.togglePlay();
    syncPlayState();
  } else if (e.key === '.') {
    sim.step();
    syncPlayState();
  } else if (e.key.toLowerCase() === 'r') {
    sim.reset();
  } else if (e.key === 'Escape') {
    closeModal('modal-science');
    closeModal('modal-embed');
  }
});

// Resize handler
window.addEventListener('resize', () => {
  sim.resize();
  document.body.classList.toggle('drawer-open-desktop', drawerOpen && window.innerWidth > 768);
});

// =========================================================================
// postMessage API for Embedded Websites
// =========================================================================
window.addEventListener('message', (e) => {
  const msg = e.data;
  if (!msg || typeof msg !== 'object' || msg.source === 'physarum-3d') return;
  switch (msg.type) {
    case 'play': sim.start(); syncPlayState(); break;
    case 'pause': sim.pause(); syncPlayState(); break;
    case 'step': sim.step(); syncPlayState(); break;
    case 'reset': sim.reset(msg.spawnPattern); break;
    case 'setPreset':
      if (sim.applyPreset(msg.preset)) syncControlsFromSim();
      break;
    case 'setParam':
      sim.setParam(msg.key, msg.value);
      syncControlsFromSim();
      break;
    case 'addFood':
      sim.addFoodNode(msg.x ?? 0.5, msg.y ?? 0.5, msg.z ?? 0.5, msg.r ?? 0.048);
      break;
    case 'clearFood':
      sim.clearFoodNodes();
      break;
    case 'setAutoRotate':
      sim.camera.autoRotate = Boolean(msg.value);
      break;
    default:
      break;
  }
});

// Notify parent frame when embedded
if (window.parent !== window) {
  window.parent.postMessage({ source: 'physarum-3d', type: 'ready', preset: sim.currentPresetId }, '*');
}

syncControlsFromSim();
