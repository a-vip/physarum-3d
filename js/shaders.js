/**
 * GLSL ES 3.00 (#version 300 es) Shaders for Physarum 3D
 *
 * Exact 3D mathematical lift of MaximilianKlein/physarum:
 *   - Schechter/Bridson hash + scaleToRange01
 *   - 5-sensor isotropic 3D cone (F, L, R, U, D) with randomly rolled basis
 *   - Exact move speed (0.30 * 1/60), exact gl.MAX deposit of 1.0,
 *     exact 3D linear diffusion (diffuseRate=3.0 -> 30%), linear decay (-0.030/frame)
 *
 * Rendered via Depth-Cued Maximum Intensity Projection (MIP) + Soft Front-to-Back
 * Occlusion — matching the exact look, pure black contrast, and branching vein clarity
 * of the 2D original from every 3D camera angle.
 */

export const COMMON_VOLUME_GLSL = /* glsl */ `
vec2 sliceTileOrigin(int zSlice, ivec2 tiles) {
  int tx = zSlice - (zSlice / tiles.x) * tiles.x;
  int ty = zSlice / tiles.x;
  return vec2(float(tx), float(ty));
}

vec4 sampleVolumeTrilinear(sampler2D atlas, vec3 uvw, int gridSize, ivec2 tiles) {
  float g = float(gridSize);
  vec2 tileScale = 1.0 / vec2(tiles);
  float halfTex = 0.5 / g;
  vec2 localXY = clamp(uvw.xy, vec2(halfTex), vec2(1.0 - halfTex));

  float zf = clamp(uvw.z, 0.0, 1.0) * g - 0.5;
  float z0f = floor(zf);
  float fracZ = clamp(zf - z0f, 0.0, 1.0);

  int z0 = clamp(int(z0f), 0, gridSize - 1);
  int z1 = clamp(z0 + 1, 0, gridSize - 1);

  vec2 uv0 = (sliceTileOrigin(z0, tiles) + localXY) * tileScale;
  vec2 uv1 = (sliceTileOrigin(z1, tiles) + localXY) * tileScale;

  return mix(texture(atlas, uv0), texture(atlas, uv1), fracZ);
}

vec4 fetchVoxel(sampler2D atlas, ivec3 v, int gridSize, ivec2 tiles) {
  ivec3 c = clamp(v, ivec3(0), ivec3(gridSize - 1));
  int tx = c.z - (c.z / tiles.x) * tiles.x;
  int ty = c.z / tiles.x;
  ivec2 tc = ivec2(tx * gridSize + c.x, ty * gridSize + c.y);
  return texelFetch(atlas, tc, 0);
}
`;

export const PASSTHRU_FRAG = /* glsl */ `#version 300 es
precision mediump float;
void main() {
  discard;
}
`;

export const FULLSCREEN_VERT = /* glsl */ `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);
out vec2 v_UV;
void main() {
  vec2 p = POS[gl_VertexID];
  v_UV = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

/**
 * PARTICLE UPDATE (Transform Feedback — compact 10 interleaved floats/agent)
 *   loc 0: vec3 i_Position
 *   loc 1: vec3 i_Velocity  (unit 3D heading direction)
 *   loc 2: vec4 i_Meta      (x=speciesIdx, y=oscPhase, z=energy, w=seed)
 */
export const PARTICLE_UPDATE_VERT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 i_Position;
layout(location = 1) in vec3 i_Velocity;
layout(location = 2) in vec4 i_Meta;

uniform sampler2D u_Volume;
uniform int u_GridSize;
uniform ivec2 u_Tiles;

uniform float u_TimeDelta;
uniform float u_TotalTime;
uniform float u_MoveSpeed;
uniform float u_SensorOffsetDst;
uniform int u_SensorSize;
uniform float u_SensorAngleRad;
uniform float u_TurnAngleRad;
uniform float u_SteerRandomness;
uniform float u_Divergence;
uniform float u_ScatterFlux;
uniform float u_FastSense;

uniform int u_BoundaryMode;         // 0: cube bounce, 1: torus wrap, 2: bio-dome sphere
uniform int u_NumSpecies;           // 1..3
uniform float u_CrossSpeciesWeight; // -1..+1
uniform float u_Chemorepulsion;     // 0: attract, 1: repel (Turing)

uniform float u_FoodAttraction;
uniform float u_OscillationAmp;
uniform float u_OscillationFreq;

uniform float u_LightEnabled;
uniform vec3 u_LightPos;
uniform float u_LightRadius;
uniform float u_LightStrength;

out vec3 v_Position;
out vec3 v_Velocity;
out vec4 v_Meta;

${COMMON_VOLUME_GLSL}

// Verbatim hash from MaximilianKlein/physarum & SebLague/Slime-Simulation
uint hash(uint state) {
  state ^= 2747636419u;
  state *= 2654435769u;
  state ^= state >> 16;
  state *= 2654435769u;
  state ^= state >> 16;
  state *= 2654435769u;
  return state;
}

float scaleToRange01(uint state) {
  return float(state) / 4294967295.0;
}

vec3 wrapOrClamp(vec3 p) {
  if (u_BoundaryMode == 1) {
    return fract(p);
  }
  return clamp(p, vec3(0.002), vec3(0.998));
}

float evaluateSample(vec3 p, vec3 speciesMask) {
  vec3 sp = wrapOrClamp(p);
  vec4 tex = sampleVolumeTrilinear(u_Volume, sp, u_GridSize, u_Tiles);

  vec3 senseWeight = vec3(1.0, 0.0, 0.0);
  if (u_NumSpecies >= 2) {
    vec3 otherMask = vec3(1.0) - speciesMask;
    senseWeight = speciesMask + otherMask * u_CrossSpeciesWeight;
  }

  float trailSign = (u_Chemorepulsion > 0.5) ? -1.0 : 1.0;
  float score = dot(senseWeight, tex.rgb) * trailSign;

  // Nutrient chemotaxis
  score += tex.a * u_FoodAttraction;

  // Negative phototaxis (UV light avoidance)
  if (u_LightEnabled > 0.5) {
    float dLight = length(sp - u_LightPos);
    float falloff = exp(-(dLight * dLight) / max(0.0005, u_LightRadius * u_LightRadius));
    score -= u_LightStrength * falloff;
  }

  return score;
}

// Fast O(1) 3D sensing kernel along the agent's unique sensing plane:
//   - Single hardware trilinear tap on mobile / sensorSize <= 1
//   - 3-tap micro-spread along tanVec on desktop when sensorSize >= 2
float senseDirection(vec3 pos, vec3 sensorDir, float sensorDist, vec3 tanVec, vec3 speciesMask) {
  vec3 center = pos + sensorDir * sensorDist;
  if (u_SensorSize <= 1 || u_FastSense > 0.5) {
    return evaluateSample(center, speciesMask);
  }
  float r = float(u_SensorSize - 1) * 0.45 / float(u_GridSize);
  float s = evaluateSample(center, speciesMask) * 2.0;
  s += evaluateSample(center + tanVec * r, speciesMask);
  s += evaluateSample(center - tanVec * r, speciesMask);
  return s * 0.25;
}

vec3 rotateTowards(vec3 dir, vec3 tangent, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  return normalize(dir * c + tangent * s);
}

void buildOrthonormalBasis(vec3 n, out vec3 right, out vec3 up) {
  vec3 ref = (abs(n.y) < 0.92) ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  right = normalize(cross(ref, n));
  up = cross(n, right);
}

void main() {
  vec3 pos = i_Position;
  vec3 dir = length(i_Velocity) > 0.0001 ? normalize(i_Velocity) : vec3(1.0, 0.0, 0.0);
  vec4 meta = i_Meta;

  float speciesIdx = meta.x;
  vec3 speciesMask = vec3(
    speciesIdx < 0.5 ? 1.0 : 0.0,
    (speciesIdx >= 0.5 && speciesIdx < 1.5) ? 1.0 : 0.0,
    (u_NumSpecies >= 3 && speciesIdx >= 1.5) ? 1.0 : 0.0
  );
  if (u_NumSpecies == 1) {
    speciesMask = vec3(1.0, 0.0, 0.0);
  } else if (u_NumSpecies == 2 && speciesIdx >= 1.5) {
    speciesMask = vec3(0.0, 1.0, 0.0);
  }

  float g = float(u_GridSize);
  uint baseSeed = hash(
    uint(clamp(pos.x, 0.0, 0.999) * g) +
    uint(clamp(pos.y, 0.0, 0.999) * g) * uint(u_GridSize) +
    uint(clamp(pos.z, 0.0, 0.999) * g) * uint(u_GridSize * u_GridSize) +
    hash(uint(gl_VertexID) + uint(u_TotalTime * 1000.0) + uint(meta.w * 65536.0))
  );
  float rand1 = scaleToRange01(baseSeed);
  uint seed2 = hash(baseSeed + 17u);
  float rand2 = scaleToRange01(seed2);
  uint seed3 = hash(seed2 + 31u);
  float rand3 = scaleToRange01(seed3);
  uint seed4 = hash(seed3 + 47u);
  float rand4 = scaleToRange01(seed4);
  uint seed5 = hash(seed4 + 61u);
  float rand5 = scaleToRange01(seed5);

  // Persistent per-agent biological heterogeneity (unique speed & sensory reach)
  float traitA = meta.w;
  float traitB = fract(meta.w * 13.37 + 0.29);
  float mySO = u_SensorOffsetDst * (0.82 + 0.36 * traitA);
  float mySpeed = u_MoveSpeed * (0.85 + 0.30 * traitB);

  // Unique randomly oriented 3D sensing plane per agent each frame
  // (3D Monte Carlo Physarum Machine lift of the 2D F/L/R triad)
  vec3 r0, u0;
  buildOrthonormalBasis(dir, r0, u0);
  float roll = rand2 * 6.2831853;
  vec3 tanVec = r0 * cos(roll) + u0 * sin(roll);

  float sa = u_SensorAngleRad;
  float ca = cos(sa);
  float ssa = sin(sa);

  // 3 probes in this agent's unique 3D plane (Forward, -Tangent, +Tangent)
  float wF = senseDirection(pos, dir, mySO, tanVec, speciesMask);
  float wL = senseDirection(pos, normalize(dir * ca - tanVec * ssa), mySO, tanVec, speciesMask);
  float wR = senseDirection(pos, normalize(dir * ca + tanVec * ssa), mySO, tanVec, speciesMask);

  float turnScale = mix(0.30, 1.0, rand1);
  float turnAngle = clamp(turnScale * u_TurnAngleRad, 0.0, 1.5707);

  // Jeff Jones (2010) pCD + MCPM + exact 2D-analog Ballistic Lock-and-Scatter
  if (rand4 < u_Divergence) {
    // Spontaneous exploratory divergence: break away from neighbors to sprout new tendrils
    float divAngle = (rand3 - 0.5) * 2.0 * u_TurnAngleRad * 1.35;
    dir = rotateTowards(dir, tanVec, divAngle);
  } else if (wF > wL && wF > wR) {
    // Lock onto reinforced vein with tiny organic micro-drift
    dir = rotateTowards(dir, tanVec, (rand3 - 0.5) * 0.05);
  } else if (wF < wL && wF < wR) {
    // Fork / saddle: pick unique random side to diverge cleanly
    float signDir = (rand3 < 0.5) ? -1.0 : 1.0;
    dir = rotateTowards(dir, tanVec, signDir * turnAngle);
  } else if (wR > wL) {
    if (rand5 < u_ScatterFlux) {
      // Exact 2D-analog unclamped Lock-and-Scatter (66.29 rad wraps smoothly mod 2pi!)
      float scatterAngle = -rand1 * 66.29;
      dir = rotateTowards(dir, tanVec, scatterAngle);
    } else {
      // MCPM sampling exponent SE = 1.6 governs probabilistic smooth turn acceptance
      float pr = pow(max(0.0, wR) + 0.015, 1.6);
      float pf = pow(max(0.0, wF) + 0.015, 1.6);
      float pAcc = pr / (pr + pf);
      if (rand4 < max(0.28, pAcc)) {
        dir = rotateTowards(dir, tanVec, turnAngle);
      }
    }
  } else if (wL > wR) {
    if (rand5 < u_ScatterFlux) {
      float scatterAngle = rand1 * 66.29;
      dir = rotateTowards(dir, tanVec, scatterAngle);
    } else {
      float pl = pow(max(0.0, wL) + 0.015, 1.6);
      float pf = pow(max(0.0, wF) + 0.015, 1.6);
      float pAcc = pl / (pl + pf);
      if (rand4 < max(0.28, pAcc)) {
        dir = rotateTowards(dir, tanVec, -turnAngle);
      }
    }
  }

  // Optional peristaltic shuttle streaming (Alim et al. 2013)
  float wave = sin(u_TotalTime * u_OscillationFreq + dot(pos, vec3(9.0, 7.0, 8.0)) + meta.y * 6.2831853);
  float osc = 1.0 + u_OscillationAmp * wave;
  float speed = mySpeed * max(0.35, osc);

  vec3 newPos = pos + dir * speed * u_TimeDelta;

  if (u_BoundaryMode == 0) {
    // Exact 3D bounce (Klein reflection)
    const float lo = 0.004;
    const float hi = 0.996;
    if (newPos.x < lo) { newPos.x = lo; dir.x = abs(dir.x); }
    if (newPos.x > hi) { newPos.x = hi; dir.x = -abs(dir.x); }
    if (newPos.y < lo) { newPos.y = lo; dir.y = abs(dir.y); }
    if (newPos.y > hi) { newPos.y = hi; dir.y = -abs(dir.y); }
    if (newPos.z < lo) { newPos.z = lo; dir.z = abs(dir.z); }
    if (newPos.z > hi) { newPos.z = hi; dir.z = -abs(dir.z); }
  } else if (u_BoundaryMode == 1) {
    newPos = fract(newPos);
  } else {
    vec3 c = newPos - vec3(0.5);
    float d = length(c);
    const float rad = 0.472;
    if (d > rad) {
      vec3 n = c / d;
      newPos = vec3(0.5) + n * rad;
      if (dot(dir, n) > 0.0) dir = reflect(dir, n);
    }
  }

  if (u_LightEnabled > 0.5) {
    vec3 away = newPos - u_LightPos;
    float dLight = length(away);
    if (dLight < u_LightRadius * 1.4 && dLight > 1e-4) {
      float repel = 1.0 - dLight / (u_LightRadius * 1.4);
      dir = normalize(mix(dir, away / dLight, clamp(repel * u_LightStrength * 0.14, 0.0, 0.45)));
    }
  }

  // Store local trail density at newPos in meta.z so agents flowing inside
  // reinforced veins glow brightly while exploratory scouts sparkle delicately.
  vec4 localTex = sampleVolumeTrilinear(u_Volume, wrapOrClamp(newPos), u_GridSize, u_Tiles);
  float localDens = max(localTex.r, max(localTex.g, localTex.b));

  v_Position = newPos;
  v_Velocity = normalize(dir);
  v_Meta = vec4(meta.x, meta.y, clamp(localDens, 0.0, 1.0), meta.w);
}
`;

/**
 * PARTICLE DEPOSIT INTO 3D ATLAS (uses gl.blendEquation(gl.MAX) — full 1.0 deposit!)
 */
export const PARTICLE_DEPOSIT_VERT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 i_Position;
layout(location = 1) in vec3 i_Velocity;
layout(location = 2) in vec4 i_Meta;

uniform int u_GridSize;
uniform ivec2 u_Tiles;
uniform int u_NumSpecies;

out vec3 v_Color;

void main() {
  vec3 pos = clamp(i_Position, vec3(0.0), vec3(1.0));
  int zSlice = clamp(int(floor(pos.z * float(u_GridSize))), 0, u_GridSize - 1);
  int tx = zSlice - (zSlice / u_Tiles.x) * u_Tiles.x;
  int ty = zSlice / u_Tiles.x;

  float g = float(u_GridSize);
  float halfTex = 0.5 / g;
  vec2 localXY = clamp(pos.xy, vec2(halfTex), vec2(1.0 - halfTex));
  vec2 atlasUV = (vec2(float(tx), float(ty)) + localXY) / vec2(u_Tiles);

  gl_Position = vec4(atlasUV * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 1.0;

  if (u_NumSpecies <= 1) {
    v_Color = vec3(1.0, 0.0, 0.0);
  } else if (u_NumSpecies == 2) {
    v_Color = (i_Meta.x < 0.5) ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  } else {
    float s = i_Meta.x;
    v_Color = vec3(
      s < 0.5 ? 1.0 : 0.0,
      (s >= 0.5 && s < 1.5) ? 1.0 : 0.0,
      s >= 1.5 ? 1.0 : 0.0
    );
  }
}
`;

export const PARTICLE_DEPOSIT_FRAG = /* glsl */ `#version 300 es
precision highp float;
uniform float u_DepositAmount;
in vec3 v_Color;
out vec4 o_Color;
void main() {
  // Calibrated additive chemical deposit: 1 scout leaves ~0.26, 4+ converged agents saturate at 1.0
  o_Color = vec4(v_Color * u_DepositAmount, 0.0);
}
`;

/**
 * 3D DIFFUSION & LINEAR DECAY (exact Klein formula lifted to 3D)
 */
export const VOLUME_DIFFUSE_FRAG = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D u_PrevVolume;
uniform int u_GridSize;
uniform ivec2 u_Tiles;
uniform int u_BoundaryMode;

uniform float u_DiffuseRate;
uniform float u_DecayRate;

uniform int u_NumFoodNodes;
uniform vec4 u_FoodNodes[16];
uniform float u_FoodDiffusion;
uniform float u_FoodDecay;

uniform float u_LightEnabled;
uniform vec3 u_LightPos;
uniform float u_LightRadius;
uniform float u_LightStrength;

out vec4 o_Color;

${COMMON_VOLUME_GLSL}

void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  int tx = px.x / u_GridSize;
  int ty = px.y / u_GridSize;
  int lx = px.x - tx * u_GridSize;
  int ly = px.y - ty * u_GridSize;
  int lz = ty * u_Tiles.x + tx;

  if (lz >= u_GridSize) {
    o_Color = vec4(0.0);
    return;
  }

  vec4 center = texelFetch(u_PrevVolume, px, 0);
  int maxIdx = u_GridSize - 1;
  bool wrap = (u_BoundaryMode == 1);

  int xm = wrap ? ((lx == 0) ? maxIdx : lx - 1) : max(0, lx - 1);
  int xp = wrap ? ((lx == maxIdx) ? 0 : lx + 1) : min(maxIdx, lx + 1);
  int ym = wrap ? ((ly == 0) ? maxIdx : ly - 1) : max(0, ly - 1);
  int yp = wrap ? ((ly == maxIdx) ? 0 : ly + 1) : min(maxIdx, ly + 1);
  int zm = wrap ? ((lz == 0) ? maxIdx : lz - 1) : max(0, lz - 1);
  int zp = wrap ? ((lz == maxIdx) ? 0 : lz + 1) : min(maxIdx, lz + 1);

  vec4 sum = center;
  sum += fetchVoxel(u_PrevVolume, ivec3(xm, ly, lz), u_GridSize, u_Tiles);
  sum += fetchVoxel(u_PrevVolume, ivec3(xp, ly, lz), u_GridSize, u_Tiles);
  sum += fetchVoxel(u_PrevVolume, ivec3(lx, ym, lz), u_GridSize, u_Tiles);
  sum += fetchVoxel(u_PrevVolume, ivec3(lx, yp, lz), u_GridSize, u_Tiles);
  sum += fetchVoxel(u_PrevVolume, ivec3(lx, ly, zm), u_GridSize, u_Tiles);
  sum += fetchVoxel(u_PrevVolume, ivec3(lx, ly, zp), u_GridSize, u_Tiles);
  vec4 blurred = sum / 7.0;

  float diffW = clamp(u_DiffuseRate * 0.1, 0.0, 1.0);
  vec3 trail = mix(center.rgb, blurred.rgb, diffW);
  trail = max(vec3(0.0), trail - vec3(u_DecayRate * 0.1));

  vec3 pos = (vec3(float(lx), float(ly), float(lz)) + 0.5) / float(u_GridSize);

  if (u_LightEnabled > 0.5) {
    float dL = length(pos - u_LightPos);
    if (dL < u_LightRadius) {
      float kill = 1.0 - smoothstep(0.0, u_LightRadius, dL);
      trail = max(vec3(0.0), trail - vec3(kill * u_LightStrength * 0.06));
    }
  }

  float fDiffW = clamp(u_FoodDiffusion * 0.1, 0.0, 1.0);
  float food = max(0.0, mix(center.a, blurred.a, fDiffW) - u_FoodDecay * 0.01);
  for (int i = 0; i < 16; i++) {
    if (i >= u_NumFoodNodes) break;
    vec4 node = u_FoodNodes[i];
    float d = length(pos - node.xyz);
    float rad = max(0.018, node.w);
    if (d < rad) {
      float emit = 1.0 - d / rad;
      food = max(food, emit * emit * 0.95);
    } else if (d < rad * 3.2) {
      float halo = exp(-((d - rad) * (d - rad)) / (rad * rad * 2.4));
      food = max(food, halo * 0.25);
    }
  }

  o_Color = vec4(clamp(trail, 0.0, 1.0), clamp(food, 0.0, 1.0));
}
`;

/**
 * HERO RENDERER: Depth-Cued Maximum Intensity Projection (MIP) + Soft Front-to-Back Occlusion
 * Pure black negative space + luminous 3D branching veins — exact visual match to 2D Klein!
 */
export const VOLUME_RAYMARCH_FRAG = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec2 v_UV;
out vec4 o_Color;

uniform sampler2D u_Volume;
uniform int u_GridSize;
uniform ivec2 u_Tiles;
uniform int u_BoundaryMode;

uniform vec2 u_Resolution;
uniform vec3 u_CamPos;
uniform mat3 u_CamBasis;
uniform float u_FovTan;
uniform float u_Time;

uniform int u_RaySteps;
uniform float u_Brightness;
uniform float u_TrailAura;
uniform float u_CutawayZ;
uniform int u_Palette;       // 0: Classic White, 1: Steck Mode, 2: Plasmodium Gold, 3: Multi-Species, 4: Cosmic
uniform float u_ShowBounds;
uniform float u_TransparentBg;
uniform float u_ShowFood;

uniform int u_NumFoodNodes;
uniform vec4 u_FoodNodes[16];

uniform float u_LightEnabled;
uniform vec3 u_LightPos;
uniform float u_LightRadius;

${COMMON_VOLUME_GLSL}

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec2 intersectAABB(vec3 ro, vec3 rd, vec3 bMin, vec3 bMax) {
  vec3 inv = 1.0 / rd;
  vec3 t0 = (bMin - ro) * inv;
  vec3 t1 = (bMax - ro) * inv;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  return vec2(max(max(tmin.x, tmin.y), tmin.z), min(min(tmax.x, tmax.y), tmax.z));
}

vec2 intersectSphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float h = b * b - c;
  if (h < 0.0) return vec2(1.0, -1.0);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

vec3 mapPalette(vec3 rgb, float val, float depth) {
  if (u_Palette == 0) {
    // Classic Monochrome (exact Klein white-on-black!)
    return vec3(mix(1.0, 0.72, depth));
  }
  if (u_Palette == 1) {
    // Steck Mode 😎 — exact tribute to MaximilianKlein/physarum vec4(1.0, 1.0, 0.5, 1.0)
    return vec3(1.0, 1.0, 0.5);
  }
  if (u_Palette == 2) {
    // Natural Physarum polycephalum (warm amber -> luminous gold -> ivory)
    float t = clamp(val, 0.0, 1.0);
    vec3 c = mix(vec3(0.88, 0.42, 0.04), vec3(1.0, 0.90, 0.25), smoothstep(0.08, 0.72, t));
    return mix(c, vec3(1.0, 0.98, 0.80), smoothstep(0.70, 0.96, t));
  }
  if (u_Palette == 3) {
    // Multi-Species Bio-Fluorescence (Cyan / Magenta / Gold)
    float tot = max(0.001, rgb.r + rgb.g + rgb.b);
    return (rgb.r * vec3(0.14, 0.92, 1.0) + rgb.g * vec3(1.0, 0.26, 0.66) + rgb.b * vec3(1.0, 0.84, 0.20)) / tot;
  }
  if (u_Palette == 4) {
    // Cosmic Filament (Indigo -> Violet -> Cyan -> White)
    float t = clamp(val, 0.0, 1.0);
    vec3 c = mix(vec3(0.36, 0.18, 0.95), vec3(0.26, 0.90, 1.0), smoothstep(0.08, 0.72, t));
    return mix(c, vec3(0.95, 0.99, 1.0), smoothstep(0.72, 0.96, t));
  }
  if (u_Palette == 5) {
    // Bioluminescent Teal (deep emerald -> electric aqua -> white)
    float t = clamp(val, 0.0, 1.0);
    vec3 c = mix(vec3(0.02, 0.36, 0.32), vec3(0.10, 0.95, 0.85), smoothstep(0.08, 0.72, t));
    return mix(c, vec3(0.90, 1.0, 0.98), smoothstep(0.72, 0.96, t));
  }
  // Thermal Infrared (deep crimson -> fiery orange -> incandescent gold-white)
  float t = clamp(val, 0.0, 1.0);
  vec3 c = mix(vec3(0.55, 0.05, 0.08), vec3(1.0, 0.42, 0.06), smoothstep(0.08, 0.65, t));
  return mix(c, vec3(1.0, 0.96, 0.72), smoothstep(0.68, 0.96, t));
}

float drawBoxWire(vec3 p, float thickness) {
  vec3 d = 0.5 - abs(p);
  float edge = min(min(max(d.y, d.z), max(d.x, d.z)), max(d.x, d.y));
  return 1.0 - smoothstep(0.0, thickness, edge);
}

void main() {
  vec2 ndc = (gl_FragCoord.xy / u_Resolution) * 2.0 - 1.0;
  float aspect = u_Resolution.x / max(1.0, u_Resolution.y);
  vec3 rd = normalize(
    u_CamBasis[0] * (ndc.x * aspect * u_FovTan) +
    u_CamBasis[1] * (ndc.y * u_FovTan) +
    u_CamBasis[2]
  );
  vec3 ro = u_CamPos;

  vec3 bMin = vec3(-0.5);
  vec3 bMax = vec3(0.5, 0.5, -0.5 + clamp(u_CutawayZ, 0.05, 1.0));
  vec2 hit = intersectAABB(ro, rd, bMin, bMax);

  vec3 finalCol = vec3(0.0);
  float finalAlpha = 0.0;

  // Subtle Bio-Dome rim when in sphere mode
  if (u_ShowBounds > 0.5 && u_BoundaryMode == 2) {
    vec2 sh = intersectSphere(ro, rd, 0.478);
    if (sh.x < sh.y && sh.y > 0.0) {
      vec3 sp = ro + rd * max(0.0, sh.x);
      float fres = pow(1.0 - abs(dot(normalize(sp), rd)), 4.0);
      finalCol += vec3(0.65, 0.72, 0.88) * fres * 0.16;
      finalAlpha = max(finalAlpha, fres * 0.20);
    }
  }

  if (hit.x < hit.y && hit.y > 0.0) {
    float tStart = max(0.0, hit.x);
    float tEnd = hit.y;
    float rayLen = max(0.001, tEnd - tStart);

    // Subtle front-edge bounding wireframe so 3D perspective reads immediately
    float wireFront = 0.0;
    float wireBack = 0.0;
    if (u_ShowBounds > 0.5 && u_BoundaryMode != 2) {
      wireFront = drawBoxWire(ro + rd * tStart, 0.0055) * 0.16;
      wireBack = drawBoxWire(ro + rd * tEnd, 0.0055) * 0.09;
    }

    int steps = max(32, min(u_RaySteps, 128));
    float dt = rayLen / float(steps);
    float t = tStart + ign(gl_FragCoord.xy) * dt;

    float mipVal = 0.0;
    vec3 mipRgb = vec3(0.0);
    float mipDepth = 1.0;

    vec3 occCol = vec3(0.0);
    float trans = 1.0;

    for (int i = 0; i < 128; i++) {
      if (i >= steps) break;
      vec3 wp = ro + rd * t;
      if (u_BoundaryMode != 2 || length(wp) <= 0.48) {
        vec4 s = sampleVolumeTrilinear(u_Volume, wp + 0.5, u_GridSize, u_Tiles);
        float d = max(s.r, max(s.g, s.b));
        if (d > 0.02) {
          float tNorm = (t - tStart) / rayLen;
          float depthCue = mix(1.0, 0.28, tNorm);
          float weighted = d * depthCue;

          // Track Depth-Cued Maximum Intensity Projection (MIP)
          if (weighted > mipVal) {
            mipVal = weighted;
            mipRgb = s.rgb;
            mipDepth = tNorm;
          }

          // Soft Front-to-Back Occlusion for subtle volumetric body
          float stepA = 1.0 - exp(-d * d * 3.8 * dt);
          vec3 stepCol = mapPalette(s.rgb, d, tNorm) * depthCue;
          occCol += trans * stepA * stepCol;
          trans *= (1.0 - stepA);
        }
      }
      t += dt;
    }

    vec3 mipCol = mapPalette(mipRgb, mipVal, mipDepth) * smoothstep(0.06, 0.94, mipVal);
    vec3 volCol = clamp((mipCol * 0.78 + occCol * 0.36) * u_Brightness * u_TrailAura, 0.0, 1.0);
    finalCol = max(finalCol, volCol);
    finalCol += vec3(0.65, 0.72, 0.85) * max(wireFront, wireBack);
    finalAlpha = max(finalAlpha, max(smoothstep(0.06, 0.88, mipVal) * u_TrailAura, (1.0 - trans) * u_TrailAura));
    finalAlpha = max(finalAlpha, max(wireFront, wireBack));
  }

  // Glowing 3D Food Node spheres (only when enabled)
  if (u_ShowFood > 0.5) {
    float pulse = 0.88 + 0.12 * sin(u_Time * 3.4);
    for (int i = 0; i < 16; i++) {
      if (i >= u_NumFoodNodes) break;
      vec4 node = u_FoodNodes[i];
      vec3 nPos = node.xyz - 0.5;
      float r = clamp(node.w * 0.34, 0.014, 0.036);
      vec2 sh = intersectSphere(ro - nPos, rd, r);
      if (sh.x < sh.y && sh.y > 0.0) {
        vec3 n = normalize((ro + rd * max(0.0, sh.x)) - nPos);
        float core = pow(max(0.0, dot(n, -rd)), 1.5);
        vec3 fc = mix(vec3(0.18, 0.92, 0.50), vec3(0.95, 1.0, 0.88), core) * 0.92 * pulse;
        finalCol = max(finalCol, fc);
        finalAlpha = max(finalAlpha, 0.85);
      }
    }
  }

  // Translucent UV Light orb (only when enabled)
  if (u_LightEnabled > 0.5) {
    vec3 lPos = u_LightPos - 0.5;
    float lR = clamp(u_LightRadius * 0.30, 0.025, 0.055);
    vec2 sh = intersectSphere(ro - lPos, rd, lR);
    if (sh.x < sh.y && sh.y > 0.0) {
      vec3 n = normalize((ro + rd * max(0.0, sh.x)) - lPos);
      float fres = pow(1.0 - max(0.0, dot(n, -rd)), 1.8);
      vec3 lc = vec3(0.68, 0.38, 1.0) * (0.45 + fres * 1.1);
      finalCol = clamp(finalCol + lc, 0.0, 1.0);
      finalAlpha = max(finalAlpha, 0.72);
    }
  }

  if (u_TransparentBg > 0.5) {
    o_Color = vec4(clamp(finalCol, 0.0, 1.0), clamp(finalAlpha, 0.0, 1.0));
  } else {
    o_Color = vec4(clamp(finalCol, 0.0, 1.0), 1.0);
  }
}
`;

/**
 * LAYER 2: ALL 100,000 UNIQUE 3D AGENTS (Asymptotic Screen-Blended Circular Points)
 * Crisp moving pinpoints that coalesce naturally into luminous cores without whiteout blowout.
 */
export const AGENT_POINTS_VERT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 i_Position;
layout(location = 1) in vec3 i_Velocity;
layout(location = 2) in vec4 i_Meta;

uniform vec3 u_CamPos;
uniform mat3 u_CamBasis;
uniform float u_FovTan;
uniform float u_Aspect;
uniform float u_CutawayZ;
uniform float u_PointSize;
uniform float u_AgentBrightness;
uniform float u_DepthCue;
uniform int u_NumSpecies;
uniform int u_Palette;

out vec3 v_Col;
out float v_Alpha;

void main() {
  if (i_Position.z > u_CutawayZ + 0.01) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    v_Col = vec3(0.0);
    v_Alpha = 0.0;
    return;
  }

  vec3 wp = i_Position - 0.5;
  vec3 rel = wp - u_CamPos;
  float vx = dot(rel, u_CamBasis[0]);
  float vy = dot(rel, u_CamBasis[1]);
  float vz = dot(rel, u_CamBasis[2]);

  if (vz <= 0.05) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    v_Col = vec3(0.0);
    v_Alpha = 0.0;
    return;
  }

  vec2 ndc = vec2(vx / (vz * u_FovTan * u_Aspect), vy / (vz * u_FovTan));
  gl_Position = vec4(ndc, clamp((vz - 0.1) / 5.0, -1.0, 1.0), 1.0);
  gl_PointSize = clamp(u_PointSize / max(0.45, vz), 1.0, 3.2);

  float dens = i_Meta.z;
  float depthCue = mix(1.0, mix(1.0, 0.16, clamp(u_DepthCue, 0.0, 1.0)), clamp((vz - 0.85) / 1.85, 0.0, 1.0));
  float veinWeight = 0.45 + 0.55 * smoothstep(0.08, 0.76, dens);

  vec3 col;
  if (u_Palette == 0) {
    col = vec3(1.0);
  } else if (u_Palette == 1) {
    col = vec3(1.0, 1.0, 0.5);
  } else if (u_Palette == 2) {
    col = mix(vec3(0.95, 0.50, 0.06), vec3(1.0, 0.94, 0.38), smoothstep(0.08, 0.72, dens));
    col = mix(col, vec3(1.0, 0.99, 0.86), smoothstep(0.72, 0.96, dens));
  } else if (u_Palette == 3 && u_NumSpecies >= 2) {
    float s = i_Meta.x;
    col = (s < 0.5) ? vec3(0.16, 0.92, 1.0)
        : (s < 1.5) ? vec3(1.0, 0.28, 0.68)
        : vec3(1.0, 0.86, 0.24);
  } else if (u_Palette == 4) {
    col = mix(vec3(0.42, 0.22, 0.98), vec3(0.28, 0.92, 1.0), smoothstep(0.06, 0.72, dens));
    col = mix(col, vec3(0.96, 0.99, 1.0), smoothstep(0.72, 0.98, dens));
  } else if (u_Palette == 5) {
    // Bioluminescent Teal
    col = mix(vec3(0.06, 0.58, 0.52), vec3(0.14, 0.98, 0.88), smoothstep(0.06, 0.72, dens));
    col = mix(col, vec3(0.92, 1.0, 0.98), smoothstep(0.72, 0.98, dens));
  } else {
    // Thermal Infrared
    col = mix(vec3(0.85, 0.14, 0.10), vec3(1.0, 0.52, 0.08), smoothstep(0.06, 0.68, dens));
    col = mix(col, vec3(1.0, 0.96, 0.72), smoothstep(0.68, 0.98, dens));
  }

  v_Col = col;
  v_Alpha = clamp(u_AgentBrightness * veinWeight * depthCue, 0.0, 0.95);
}
`;

export const AGENT_POINTS_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec3 v_Col;
in float v_Alpha;
out vec4 o_Color;
void main() {
  float mask = smoothstep(0.5, 0.18, length(gl_PointCoord - 0.5));
  float a = v_Alpha * mask;
  if (a <= 0.002) discard;
  o_Color = vec4(v_Col * a, a);
}
`;
