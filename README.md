# Physarum 3D — Volumetric WebGL2 Slime-Mold Simulation

An interactive, biologically grounded **3D volumetric upgrade** of [`MaximilianKlein/physarum`](https://github.com/MaximilianKlein/physarum) built in pure **WebGL2 (GLSL ES 3.00)** with zero dependencies and zero build step.

**Live App:** https://a-vip.github.io/physarum-3d/  
**Embed Demo:** https://a-vip.github.io/physarum-3d/embed-demo.html  
**Original 2D Inspiration:** https://maximilianklein.github.io/physarum/

---

## What Was Upgraded from 2D → 3D

| Feature | Original `MaximilianKlein/physarum` | **Physarum 3D** |
| :--- | :--- | :--- |
| **Dimensions** | 2D flat texture (`1000 × 800`) | True **`G × G × G` 3D volume** packed into a tiled 2D slice atlas (`64³`, `96³`, `128³`) |
| **Precision** | 8-bit `RGB` | **`RGBA16F` half-float** (with automatic `RGBA8` fallback) |
| **Sensors** | 3 planar sensors (`F, L, R`) | **5-sensor isotropic 3D cone** (`F, L, R, U, D`) with randomized roll + **2D Slab parity mode** |
| **Steering & Hash** | Schechter/Bridson hash + 3-way steering | Exact hash preserved + unit 3D direction vectors (zero gimbal lock) |
| **Biology** | Single-species trail following | **Multi-species masks**, **nutrient chemotaxis (food nodes)**, **Alim et al. shuttle streaming**, **negative phototaxis (UV light)**, **chemorepulsion (Turing mode)** |
| **Rendering** | Direct 2D texture blit | Real-time **orbital volumetric raymarching**, wet-surface gradient shading, ACES tone mapping, cutaway Z-slicing, optional live agent overlay |
| **Controls** | Play/Manual, 4 sliders, Steck Mode 😎 | Full desktop side drawer + mobile bottom sheet + all original Klein controls preserved |
| **Platform** | Desktop HTML | **Desktop, Mobile (touch orbit/pinch-zoom), and Website Embed (`<iframe>` & `<physarum-3d>`)** |

---

## Scientific Foundation & References

This simulation implements mechanisms from the primary *Physarum polycephalum* literature linked in and foundational to the original repository:

1. **Jeff Jones (2010)** — *"Characteristics of Pattern Formation and Evolution in Approximations of Physarum Transport Networks"*, *Artificial Life*, 16(2), 127–153. [UWE Repository #980579](https://uwe-repository.worktribe.com/output/980579)
2. **Toshiyuki Nakagaki, Hiroyasu Yamada & Ágota Tóth (2000)** — *"Maze-solving by an amoeboid organism"*, *Nature*, 407, 470. [DOI](https://doi.org/10.1038/35035159)
3. **Atsushi Tero et al. (2010)** — *"Rules for Biologically Inspired Adaptive Network Design"*, *Science*, 327(5964), 439–442. [DOI](https://doi.org/10.1126/science.1177894)
4. **Karen Alim et al. (2013)** — *"Random network peristalsis in Physarum polycephalum organizes fluid flows across an individual"*, *PNAS*, 110(33), 13306–13311. [DOI](https://doi.org/10.1073/pnas.1305049110)
5. **Oskar Elek et al. (2021)** — *"Polyphorm: Monte Carlo Physarum Machine for 3D Cosmic Web Reconstruction"*, *IEEE TVCG*. [GitHub](https://github.com/CreativeCodingLab/Polyphorm)
6. **Maximilian Klein** — [*Physarum in WebGL*](https://github.com/MaximilianKlein/physarum)
7. **Sebastian Lague** — [*Slime-Simulation*](https://github.com/SebLague/Slime-Simulation)

---

## Embed on Your Website

### Option A: Standard Responsive `<iframe>` (Works Everywhere / WordPress)

```html
<iframe
  src="https://a-vip.github.io/physarum-3d/?embed=1&preset=plasmodium&controls=minimal&autorotate=1"
  title="Physarum 3D Simulation"
  style="width:100%;aspect-ratio:16/10;border:0;border-radius:12px;overflow:hidden;background:#080a10;"
  allow="fullscreen"
  loading="lazy">
</iframe>
```

### Option B: `<physarum-3d>` Web Component (with JS API)

```html
<script src="https://a-vip.github.io/physarum-3d/embed.js"></script>
<physarum-3d
  id="slime"
  preset="plasmodium"
  controls="minimal"
  autorotate="1"
  style="display:block;width:100%;aspect-ratio:16/10;border-radius:12px;overflow:hidden;">
</physarum-3d>

<script>
  const sim = document.getElementById('slime');
  // Control via postMessage:
  // sim.play(); sim.pause(); sim.step(); sim.reset();
  // sim.setPreset('multispecies');
  // sim.addFood(0.5, 0.5, 0.5);
</script>
```

### Supported URL Parameters

- `?embed=1` — Enables compact embed mode
- `?controls=minimal|full|0` — Corner chips, full drawer, or pure art
- `?preset=plasmodium|klein|jones|food|multispecies|turing|cosmic|slab2d`
- `?theme=0|1|2|3|4` — Palette (`1` = Steck Mode 😎)
- `?autorotate=0|1`
- `?res=64|96|128`
- `?agents=150000`
- `?bg=transparent`

---

## Controls & Shortcuts

- **Desktop:** Drag to orbit · Right-drag or Shift-drag to pan · Scroll to zoom · Double-click to reset view
- **Mobile:** 1-finger drag to orbit · 2-finger pinch to zoom & pan · Double-tap to reset view
- **Modes:** `Orbit` · `Place Food` (click/tap to drop 3D oat flakes) · `UV Light` (drag negative phototaxis repeller)
- **Keyboard:** `Space` Play/Pause · `.` Manual Step · `R` Reset Swarm · `Esc` Close Modal

---

## Local Development

Zero build tools required. Serve the directory with any static HTTP server:

```bash
python -m http.server 8765
# Open http://localhost:8765
```

## License

MIT License — see [LICENSE](LICENSE).
