# Physarum 3D — 2D Original (1:1) & Depth-Cued MIP 3D Upgrade

Two modes in one zero-dependency WebGL2 app, designed for **desktop, mobile, and website embedding**:

1. **`2D` (Exact 1-to-1 Copy of [`MaximilianKlein/physarum`](https://github.com/MaximilianKlein/physarum))**
   - Desktop runs verbatim (`1000×800`, `100,000` agents, `sensorStep = 1`, exact shaders, `diffuseRate = 3.0`, `decayRate = 0.30`, `vel = 0.3`, `Steck Mode 😎`).
   - Mobile automatically adapts (`640×512`, `42,000` agents, `sensorStep = 2`) to preserve the exact dynamics & sensing footprint at smooth 60 FPS.
2. **`3D` (250,000 Unique Stochastic Agents — 3D MCPM + Jeff Jones `pCD`)**
   - Uses a unique randomly oriented 3D sensing plane per agent each frame (exact 3D lift of the 2D `F/L/R` triad), **persistent per-agent heterogeneity** (`±18%` sensor reach, `±15%` speed), **Jeff Jones (2010) `pCD` spontaneous exploratory divergence**, and **Elek & Burchett MCPM sampling exponent (`SE = 1.6`)**.
   - **Calibrated additive stigmergic deposit** (`0.26` per agent saturating at `1.0` in `RGBA8`), so a lone diverging scout leaves a delicate wake while converging groups build `4×` stronger highways that pull neighbors into organic convergence over time.
   - Renders **all 250k desktop / 120k mobile / 400k ultra unique agents** as razor-sharp, anti-aliased, asymptotic screen-blended pinpoints over a delicate Depth-Cued trail aura — with live **`Divergence (pCD)`** and **`3D Agent Count`** sliders.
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
