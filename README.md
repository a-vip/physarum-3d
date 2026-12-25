# Physarum 3D — 2D Original (1:1) & Depth-Cued MIP 3D Upgrade

Two modes in one zero-dependency WebGL2 app, designed for **desktop, mobile, and website embedding**:

1. **`2D` (Exact 1-to-1 Copy of [`MaximilianKlein/physarum`](https://github.com/MaximilianKlein/physarum))**
   - Desktop runs verbatim (`1000×800`, `100,000` agents, `sensorStep = 1`, exact shaders, `diffuseRate = 3.0`, `decayRate = 0.30`, `vel = 0.3`, `Steck Mode 😎`).
   - Mobile automatically adapts (`640×512`, `42,000` agents, `sensorStep = 2`) to preserve the exact dynamics & sensing footprint at smooth 60 FPS.
2. **`3D` (Exact 3D Lift — Depth-Cued MIP + Soft Occlusion)**
   - Uses the identical math & constants as 2D with an isotropic randomly rolled 5-sensor 3D cone (`F, L, R, U, D`), `gl.blendEquation(gl.MAX)` full `1.0` deposit, 7-point 3D diffusion, and linear decay.
   - Renders the **actual 3D trail volume** via **Depth-Cued Maximum Intensity Projection (MIP)** + soft front-to-back occlusion on pure black — eliminating blurry fog and additive line clutter so the branching 3D veins match the exact visual clarity of the 2D original from every perspective.
   - Adaptive cross-device quality tiers: `Mobile (64³ / 26k agents / 56 steps)`, `Desktop (96³ / 72k agents / 96 steps)`, `Ultra (128³ / 130k agents / 120 steps)`.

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
