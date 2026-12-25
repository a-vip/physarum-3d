# Physarum 3D — 2D Original (1:1) & Depth-Cued MIP 3D Upgrade

Two modes in one zero-dependency WebGL2 app, designed for **desktop, mobile, and website embedding**:

1. **`2D` (Exact 1-to-1 Copy of [`MaximilianKlein/physarum`](https://github.com/MaximilianKlein/physarum))**
   - Desktop runs verbatim (`1000×800`, `100,000` agents, `sensorStep = 1`, exact shaders, `diffuseRate = 3.0`, `decayRate = 0.30`, `vel = 0.3`, `Steck Mode 😎`).
   - Mobile automatically adapts (`640×512`, `42,000` agents, `sensorStep = 2`) to preserve the exact dynamics & sensing footprint at smooth 60 FPS.
2. **`3D` (250k–400k Unique Agents — Ballistic Lock-and-Scatter + 3D MCPM + Jones `pCD`)**
   - Unlocks the **exact restless evolution mechanism** of the 2D version via **`u_ScatterFlux` (Lock-and-Scatter)**: agents lock straight onto reinforced trails when their forward sensor wins, and scatter across their unique 3D sensing plane (unclamped mod $2\pi$) when a side sensor wins — verified in benchmarks to triple 3D evolution rate (`22.9%` vs `8.3%`) so pathways continuously form, dissolve, adapt, and fill gaps over time.
   - Combines **persistent per-agent heterogeneity** (`±18%` sensor reach, `±15%` speed), **Jeff Jones (2010) `pCD` spontaneous exploratory divergence**, **MCPM sampling exponent (`SE = 1.6`)**, and **calibrated additive chemical deposit** (`0.26` per agent saturating at `1.0`).
   - Defaults to **MAX Agent Glow (`0.85`)** with **12 scientific presets** (`Classic 3D`, `Living Web`, `Plasmodium`, `Jones 2010`, `Bio-Foraging`, `Multi-Species`, `Turing 3D`, `Cosmic Web`, `Mycelium`, `Mitotic Pulse`, `Neural Storm`, `Solar Eclipse`), 7 palettes, and interactive **3D Camera Views** (`Iso 3D`, `Inside Core`, `Front`, `Top`) + **`Point Size`**, **`3D Depth Cue`**, and **`Camera FOV`**.
   - Built-in **PNG Image & WebM/MP4 Video Capture** (`MediaRecorder` + `canvas.captureStream`) recording the pure unobstructed canvas.
   - Adaptive performance tiers: `Auto (250k desktop / 120k mobile)`, `Mobile Lite (60k / 64³)`, `Mobile (120k / 96³)`, `Desktop (250k / 128³)`, `Ultra (400k / 128³)`.

**Live App (3D):** https://a-vip.github.io/physarum-3d/  
**Live App (2D Original 1:1):** https://a-vip.github.io/physarum-3d/?mode=2d  
**Embed Demo:** https://a-vip.github.io/physarum-3d/embed-demo.html

---

## Minimal Cross-Device UI

- Zero header overlap even on `320px` phones: only **`[ 2D | 3D ]`** top-left and **`[ ⏸ ] [ ⚙ Controls ]`** top-right.
- Controls drawer starts collapsed behind `⚙ Controls` (side panel on desktop, bottom sheet with large touch-friendly sliders on mobile).
- Advanced 3D presets, biology features (food chemotaxis, shuttle streaming, UV light avoidance, multi-species, chemorepulsion), device quality, PNG snapshot, Science citations, and Embed snippets sit cleanly inside collapsible accordions.

## Embed on Your Website

```html
<iframe
  src="https://a-vip.github.io/physarum-3d/?embed=1&mode=3d&preset=klein3d&controls=minimal&autorotate=1"
  title="Physarum 3D Simulation"
  style="width:100%;aspect-ratio:16/10;border:0;border-radius:12px;overflow:hidden;background:#000;"
  allow="fullscreen"
  loading="lazy">
</iframe>
```

```html
<script src="https://a-vip.github.io/physarum-3d/embed.js"></script>
<physarum-3d mode="3d" preset="klein3d" controls="minimal" autorotate="1"
  style="display:block;width:100%;aspect-ratio:16/10;border-radius:12px;overflow:hidden;">
</physarum-3d>
```

## License

MIT License — see [LICENSE](LICENSE).
