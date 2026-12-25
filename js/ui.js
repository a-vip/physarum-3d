/**
 * Unified UI Controller for BOTH:
 *   - 2D Original: Exact 1-to-1 copy of MaximilianKlein/physarum (Physarum2D)
 *   - 3D Volumetric & Filament: Direct 3D lift with razor-sharp instanced streaks (Physarum3D)
 *
 * Cleanly swaps engines on a fresh canvas clone so WebGL2 state never leaks between modes.
 */
import { Physarum2D, KLEIN_DEFAULTS } from './physarum2d.js';
import { Physarum3D, isMobileDevice } from './physarum3d.js';
import { PRESETS, PRESET_LIST, SCIENCE_REFERENCES } from './presets.js';

const HOSTED_DEFAULT = 'https://a-vip.github.io/physarum-3d/';

const qs = new URLSearchParams(window.location.search);
const isEmbed = qs.get('embed') === '1' || qs.get('embed') === 'true';
const controlsParam = qs.get('controls') || (isEmbed ? 'minimal' : 'full');
const initialMode = qs.get('mode') === '2d' ? '2d' : '3d';
const presetParam = qs.get('preset');
const themeParam = qs.get('theme');
const autoRotateParam = qs.get('autorotate');
const agentsParam = qs.get('agents');
const resParam = qs.get('res');
const transparentBg = qs.get('bg') === 'transparent';

if (transparentBg) document.body.classList.add('transparent-bg');
if (isEmbed) {
  document.body.classList.add('embed-mode');
  document.body.classList.add(`embed-controls-${controlsParam === 'full' ? 'full' : controlsParam === '0' ? '0' : 'minimal'}`);
}

const appEl = document.getElementById('app');
const fallback = document.getElementById('webgl-fallback');
const telemetryEl = document.getElementById('telemetry');
const drawer = document.getElementById('control-drawer');
const hintToast = document.getElementById('hint-toast');
const brandDim = document.getElementById('brand-dim');
const drawerHeading = document.getElementById('drawer-heading');

let activeMode = initialMode;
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

function mountEngine(mode) {
  if (sim) {
    sim.dispose();
    sim = null;
  }
  activeMode = mode;
  document.body.classList.toggle('mode-2d', mode === '2d');
  document.body.classList.toggle('mode-3d', mode === '3d');
  document.getElementById('switch-2d').classList.toggle('active', mode === '2d');
  document.getElementById('switch-2d').setAttribute('aria-checked', String(mode === '2d'));
  document.getElementById('switch-3d').classList.toggle('active', mode === '3d');
  document.getElementById('switch-3d').setAttribute('aria-checked', String(mode === '3d'));
  brandDim.textContent = mode === '2d' ? '2D' : '3D';
  drawerHeading.textContent = mode === '2d' ? 'Original 2D (Klein 1:1)' : 'Control Lab (3D)';
  document.getElementById('embed-btn-mode').textContent = mode.toUpperCase();

  const freshCanvas = recreateCanvas();

  if (mode === '2d') {
    sim = new Physarum2D(freshCanvas, {
      transparentBg,
      params: readKlein2DParams(),
      onStats: (st) => {
        telemetryEl.textContent = `${st.fps} FPS · 100k agents · 1000×800 · Klein 1:1`;
      },
    });
  } else {
    sim = new Physarum3D(freshCanvas, {
      preset: presetParam && PRESETS[presetParam] ? presetParam : 'klein3d',
      theme: themeParam !== null ? Number(themeParam) : undefined,
      autoRotate: autoRotateParam !== null ? autoRotateParam !== '0' : true,
      numAgents: agentsParam ? Number(agentsParam) : undefined,
      gridSize: resParam ? Number(resParam) : undefined,
      transparentBg,
      onStats: (st) => {
        telemetryEl.textContent =
          `${st.fps} FPS · ${(st.agents / 1000).toFixed(0)}k filaments · ${st.gridSize}³ · ${st.precision}`;
      },
    });
    sync3DControlsFromSim();
  }

  if (!sim || !sim.gl) {
    fallback.classList.remove('hidden');
  } else {
    fallback.classList.add('hidden');
  }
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

// Drawer open/close
const isMobile = isMobileDevice() || window.innerWidth <= 768;
let drawerOpen = !isMobile && !(isEmbed && controlsParam !== 'full');
function setDrawerOpen(open) {
  drawerOpen = open;
  drawer.classList.toggle('collapsed', !open);
  document.body.classList.toggle('drawer-open-desktop', open && window.innerWidth > 768);
  document.getElementById('btn-drawer-toggle')?.setAttribute('aria-expanded', String(open));
}
setDrawerOpen(drawerOpen);

setTimeout(() => { if (hintToast) hintToast.style.opacity = '0'; }, 5500);

// Populate Preset Cards, Embed Dropdowns, Science List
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
    if (activeMode !== '3d') return;
    sim.applyPreset(preset.id);
    sync3DControlsFromSim();
  });
  presetGrid.appendChild(card);

  embedPresetSelect.add(new Option(preset.shortName, preset.id));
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

// =========================================================================
// 2D Original (1:1 Klein) Controls
// =========================================================================
function bindKlein2DControls() {
  const binds = [
    { id: 'k2d-sensorOffsetDst', val: 'k2d-val-sensorOffsetDst', key: 'sensorOffsetDst', factor: 0.001, fmt: (v) => v.toFixed(3) },
    { id: 'k2d-sensorSize', val: 'k2d-val-sensorSize', key: 'sensorSize', factor: 1, fmt: (v) => `${Math.round(v)}` },
    { id: 'k2d-sensorAngleRad', val: 'k2d-val-sensorAngleRad', key: 'sensorAngleRad', factor: 0.01, fmt: (v) => v.toFixed(2) },
    { id: 'k2d-turnSpeed', val: 'k2d-val-turnSpeed', key: 'turnSpeed', factor: 1, fmt: (v) => `${v.toFixed(1)} * dt` },
  ];
  for (const b of binds) {
    const el = document.getElementById(b.id);
    const valEl = document.getElementById(b.val);
    el.addEventListener('input', () => {
      const scaled = Number(el.value) * b.factor;
      valEl.textContent = b.fmt(scaled);
      if (activeMode === '2d' && sim) sim.setParam(b.key, scaled);
    });
  }
  document.getElementById('k2d-steckMode').addEventListener('change', (e) => {
    if (activeMode === '2d' && sim) sim.setParam('steckMode', e.target.checked ? 1 : 0);
  });
  document.getElementById('k2d-manual').addEventListener('click', () => {
    if (activeMode === '2d' && sim) { sim.step(); syncPlayState(); }
  });
  document.getElementById('k2d-auto').addEventListener('click', () => {
    if (activeMode === '2d' && sim) { sim.start(); syncPlayState(); }
  });
  document.getElementById('k2d-reset').addEventListener('click', () => {
    if (activeMode === '2d' && sim) sim.reset();
  });
  document.getElementById('k2d-go-3d').addEventListener('click', () => mountEngine('3d'));
  void KLEIN_DEFAULTS;
}
bindKlein2DControls();

// =========================================================================
// 3D Volumetric & Filament Controls
// =========================================================================
const SLIDERS_3D = [
  { id: 'sensorOffsetDst', fmt: (v) => v.toFixed(3) },
  { id: 'sensorSize', fmt: (v) => `${Math.round(v)}` },
  { id: 'sensorAngleRad', fmt: (v) => `${v.toFixed(2)} rad (${Math.round((v * 180) / Math.PI)}°)` },
  { id: 'turnAngleRad', fmt: (v) => `${v.toFixed(2)} rad (${Math.round((v * 180) / Math.PI)}°)` },
  { id: 'steerRandomness', fmt: (v) => v.toFixed(2) },
  { id: 'moveSpeed', fmt: (v) => v.toFixed(2) },
  { id: 'diffuseRate', fmt: (v) => v.toFixed(1) },
  { id: 'decayRate', fmt: (v) => v.toFixed(2) },
  { id: 'foodAttraction', fmt: (v) => v.toFixed(2) },
  { id: 'oscillationAmp', fmt: (v) => v.toFixed(2) },
  { id: 'oscillationFreq', fmt: (v) => v.toFixed(1) },
  { id: 'lightRadius', fmt: (v) => v.toFixed(2) },
  { id: 'lightStrength', fmt: (v) => v.toFixed(1) },
  { id: 'crossSpeciesWeight', fmt: (v) => v.toFixed(2) },
  { id: 'filamentBrightness', fmt: (v) => v.toFixed(2) },
  { id: 'streakLength', fmt: (v) => v.toFixed(1) },
  { id: 'volumeGlow', fmt: (v) => v.toFixed(2) },
  { id: 'cutawayZ', fmt: (v) => v.toFixed(2) },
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
  document.getElementById('ctrl-gridSize').value = String(sim.gridSize);
  document.getElementById('ctrl-agentCount').value = String(sim.numAgents);
  document.getElementById('val-agentCount').textContent = sim.numAgents.toLocaleString();
  document.getElementById('ctrl-autoRotate').checked = sim.camera.autoRotate;
  document.getElementById('btn-autorotate').classList.toggle('active', sim.camera.autoRotate);

  document.querySelectorAll('.preset-card').forEach((c) => {
    c.classList.toggle('active', c.dataset.preset === sim.currentPresetId);
  });
  embedPresetSelect.value = sim.currentPresetId;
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
  document.getElementById('k2d-auto').classList.toggle('active', running);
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

document.getElementById('ctrl-gridSize').addEventListener('change', (e) => {
  if (activeMode === '3d' && sim) sim.setResolution(Number(e.target.value));
});
document.getElementById('ctrl-agentCount').addEventListener('input', (e) => {
  document.getElementById('val-agentCount').textContent = Number(e.target.value).toLocaleString();
});
document.getElementById('ctrl-agentCount').addEventListener('change', (e) => {
  if (activeMode === '3d' && sim) sim.setAgentCount(Number(e.target.value));
});
document.getElementById('ctrl-autoRotate').addEventListener('change', (e) => {
  if (activeMode === '3d' && sim) {
    sim.camera.autoRotate = e.target.checked;
    document.getElementById('btn-autorotate').classList.toggle('active', sim.camera.autoRotate);
  }
});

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

// Tabs
document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    const name = tab.dataset.tab;
    document.querySelectorAll('.tab').forEach((t) => {
      t.classList.toggle('active', t === tab);
      t.setAttribute('aria-selected', String(t === tab));
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `tab-${name}`);
    });
  });
});

// Engine switcher buttons
document.getElementById('switch-2d').addEventListener('click', () => mountEngine('2d'));
document.getElementById('switch-3d').addEventListener('click', () => mountEngine('3d'));

// Top action bar
function downloadSnapshot() {
  if (!sim) return;
  const a = document.createElement('a');
  a.href = sim.capturePNG();
  a.download = `physarum-${activeMode}-${Date.now()}.png`;
  a.click();
}
document.getElementById('btn-play').addEventListener('click', () => { sim?.togglePlay(); syncPlayState(); });
document.getElementById('btn-auto-update').addEventListener('click', () => { sim?.start(); syncPlayState(); });
document.getElementById('btn-step').addEventListener('click', () => { sim?.step(); syncPlayState(); });
document.getElementById('btn-manual-update').addEventListener('click', () => { sim?.step(); syncPlayState(); });
document.getElementById('btn-reset').addEventListener('click', () => sim?.reset());
document.getElementById('btn-reset-cam').addEventListener('click', () => {
  if (activeMode === '3d' && sim) sim.camera.reset(sim.params.boundaryMode);
});
document.getElementById('btn-autorotate').addEventListener('click', () => {
  if (activeMode !== '3d' || !sim) return;
  sim.camera.autoRotate = !sim.camera.autoRotate;
  document.getElementById('ctrl-autoRotate').checked = sim.camera.autoRotate;
  document.getElementById('btn-autorotate').classList.toggle('active', sim.camera.autoRotate);
});
document.getElementById('btn-screenshot').addEventListener('click', downloadSnapshot);
document.getElementById('btn-snap-png').addEventListener('click', downloadSnapshot);
document.getElementById('btn-drawer-toggle').addEventListener('click', () => setDrawerOpen(!drawerOpen));
document.getElementById('btn-drawer-close').addEventListener('click', () => setDrawerOpen(false));

// Embed corner controls
document.getElementById('embed-btn-play').addEventListener('click', () => { sim?.togglePlay(); syncPlayState(); });
document.getElementById('embed-btn-reset').addEventListener('click', () => sim?.reset());
document.getElementById('embed-btn-mode').addEventListener('click', () => mountEngine(activeMode === '3d' ? '2d' : '3d'));
embedPresetSelect.addEventListener('change', (e) => {
  if (activeMode === '3d' && sim) {
    sim.applyPreset(e.target.value);
    sync3DControlsFromSim();
  }
});

// Modals & Embed Snippets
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
  style="width:100%;aspect-ratio:16/10;border:0;border-radius:12px;overflow:hidden;background:#080a10;"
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

// Pointer Modes (3D)
document.querySelectorAll('.mode-pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    pointerMode = pill.dataset.mode;
    document.querySelectorAll('.mode-pill').forEach((p) => {
      p.classList.toggle('active', p === pill);
      p.setAttribute('aria-checked', String(p === pill));
    });
    canvas.classList.toggle('mode-food', pointerMode === 'food');
    canvas.classList.toggle('mode-light', pointerMode === 'light');
    if (pointerMode === 'light' && activeMode === '3d' && sim && !sim.params.lightEnabled) {
      sim.setParam('lightEnabled', 1);
      document.getElementById('ctrl-lightEnabled').checked = true;
    }
  });
});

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

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') { e.preventDefault(); sim?.togglePlay(); syncPlayState(); }
  else if (e.key === '.') { sim?.step(); syncPlayState(); }
  else if (e.key.toLowerCase() === 'r') { sim?.reset(); }
  else if (e.key === 'Escape') { closeModal('modal-science'); closeModal('modal-embed'); }
});

window.addEventListener('resize', () => {
  sim?.resize();
  document.body.classList.toggle('drawer-open-desktop', drawerOpen && window.innerWidth > 768);
});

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

void appEl;
mountEngine(initialMode);
