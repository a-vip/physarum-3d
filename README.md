# Physarum 3D — Exact 2D Original (1:1) & 3D Filament Upgrade

Two modes in one zero-dependency WebGL2 app:

1. **`2D Original` (1:1 Verbatim Copy)** — Exact replica of [`MaximilianKlein/physarum`](https://github.com/MaximilianKlein/physarum): `1000×800`, `100,000` agents, identical GLSL ES 3.00 shaders, `diffuseRate = 3.0`, `decayRate = 0.30`, `vel = 0.3`, `Steck Mode 😎`, and `Manual / Automatic Update`.
2. **`3D` (Direct 3D Lift)** — Lifts that exact algorithm into 3D space with:
   - `gl.blendEquation(gl.MAX)` full **`1.0`** trail deposit into a `128³` desktop / `96³` mobile 3D volume atlas (`RGBA8`, exact linear diffusion & decay constants).
   - **Full-resolution instanced 3D filament streaks (`gl.LINES`)** rendering all `160,000` desktop / `75,000` mobile agents crisply at native screen resolution — zero blurry voxel fog!
   - Subtle translucent volumetric trail aura + optional biology modules (nutrient chemotaxis, Alim et al. shuttle streaming, UV negative phototaxis, multi-species masks, chemorepulsion).

**Live App (3D):** https://a-vip.github.io/physarum-3d/  
**Live App (2D Original 1:1):** https://a-vip.github.io/physarum-3d/?mode=2d  
**Embed Demo:** https://a-vip.github.io/physarum-3d/embed-demo.html

---

## Scientific Foundation & References

1. **Maximilian Klein** — [*Physarum in WebGL*](https://github.com/MaximilianKlein/physarum)
2. **Jeff Jones (2010)** — *"Characteristics of Pattern Formation and Evolution in Approximations of Physarum Transport Networks"*, *Artificial Life*, 16(2), 127–153. [UWE Repository #980579](https://uwe-repository.worktribe.com/output/980579)
3. **Toshiyuki Nakagaki, Hiroyasu Yamada & Ágota Tóth (2000)** — *"Maze-solving by an amoeboid organism"*, *Nature*, 407, 470. [DOI](https://doi.org/10.1038/35035159)
4. **Atsushi Tero et al. (2010)** — *"Rules for Biologically Inspired Adaptive Network Design"*, *Science*, 327(5964), 439–442. [DOI](https://doi.org/10.1126/science.1177894)
5. **Karen Alim et al. (2013)** — *"Random network peristalsis in Physarum polycephalum organizes fluid flows across an individual"*, *PNAS*, 110(33), 13306–13311. [DOI](https://doi.org/10.1073/pnas.1305049110)
6. **Oskar Elek et al. (2021)** — *"Polyphorm: Monte Carlo Physarum Machine for 3D Cosmic Web Reconstruction"*, *IEEE TVCG*. [GitHub](https://github.com/CreativeCodingLab/Polyphorm)
7. **Sebastian Lague** — [*Slime-Simulation*](https://github.com/SebLague/Slime-Simulation)

---

## Embed on Your Website

### Standard Responsive `<iframe>`

```html
<iframe
  src="https://a-vip.github.io/physarum-3d/?embed=1&mode=3d&preset=klein3d&controls=minimal&autorotate=1"
  title="Physarum 3D Simulation"
  style="width:100%;aspect-ratio:16/10;border:0;border-radius:12px;overflow:hidden;background:#080a10;"
  allow="fullscreen"
  loading="lazy">
</iframe>
```

*(Change `mode=3d` to `mode=2d` to embed the exact 1-to-1 Klein 2D simulation!)*

### `<physarum-3d>` Web Component

```html
<script src="https://a-vip.github.io/physarum-3d/embed.js"></script>
<physarum-3d
  mode="3d"
  preset="klein3d"
  controls="minimal"
  autorotate="1"
  style="display:block;width:100%;aspect-ratio:16/10;border-radius:12px;overflow:hidden;">
</physarum-3d>
```

---

## License

MIT License — see [LICENSE](LICENSE).
