/**
 * GLSL ES 3.00 (#version 300 es) Shaders for Physarum 3D
 *
 * Faithful 3D volumetric upgrade of:
 *   - MaximilianKlein/physarum (https://github.com/MaximilianKlein/physarum)
 *   - SebLague/Slime-Simulation (https://github.com/SebLague/Slime-Simulation)
 *   - Jeff Jones (2010), Artificial Life 16(2): 127–153
 *   - Alim et al. (2013), PNAS (peristaltic shuttle streaming)
 *   - Elek et al. (2021), Polyphorm / MCPM (3D volumetric visualization)
 *
 * The G x G x G 3D trail + nutrient volume is packed into a 2D tiled slice atlas
 * so it runs with full speed and RGBA16F/RGBA8 compatibility on every WebGL2 GPU
 * (desktop, iOS Safari, Android Chrome, embedded iframes).
 */

export const COMMON_VOLUME_GLSL = /* glsl */ `
vec2 sliceTileOrigin(int zSlice, ivec2 tiles) {
  int tx = zSlice - (zSlice / tiles.x) * tiles.x;
  int ty = zSlice / tiles.x;
  return vec2(float(tx), float(ty));
}

// Trilinear sample from a 2D tiled Z-slice atlas representing a G x G x G volume.
// Local XY is clamped to [0.5/G, 1.0 - 0.5/G] to guarantee zero tile bleeding.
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

  vec4 c0 = texture(atlas, uv0);
  vec4 c1 = texture(atlas, uv1);
  return mix(c0, c1, fracZ);
}

// Fetch an exact integer voxel (cx, cy, cz) from the atlas.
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
 * PARTICLE UPDATE (Transform Feedback)
 * Interleaved 10 floats per agent:
 *   loc 0: vec3 i_Position  (in [0,1]^3)
 *   loc 1: vec3 i_Direction (unit heading vector)
 *   loc 2: vec4 i_Meta      (x=speciesIdx, y=oscPhase, z=energy/pulse, w=seed)
 */
export const PARTICLE_UPDATE_VERT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 i_Position;
layout(location = 1) in vec3 i_Direction;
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
uniform float u_TurnSpeed;
uniform float u_SteerRandomness;

uniform int u_BoundaryMode;        // 0: cube bounce, 1: cube wrap, 2: bio-dome sphere, 3: 2D slab
uniform int u_NumSpecies;          // 1..3
uniform float u_CrossSpeciesWeight;// -1 (SebLague mutual repulsion) .. +1 (symbiosis)
uniform float u_Chemorepulsion;    // 0: attract, 1: repel (Turing patterns)

uniform float u_FoodAttraction;    // chemotaxis weight toward alpha (nutrient field)
uniform float u_OscillationAmp;    // Alim et al. 2013 shuttle streaming amplitude
uniform float u_OscillationFreq;   // oscillation angular frequency (rad/s)

uniform float u_LightEnabled;
uniform vec3 u_LightPos;
uniform float u_LightRadius;
uniform float u_LightStrength;

out vec3 v_Position;
out vec3 v_Direction;
out vec4 v_Meta;

${COMMON_VOLUME_GLSL}

// Exact hash function from MaximilianKlein/physarum & SebLague/Slime-Simulation
// (Schechter & Bridson 2008: www.cs.ubc.ca/~rbridson/docs/schechter-sca08-turbulence.pdf)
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
  if (u_BoundaryMode == 3) {
    sp.z = (float(u_GridSize / 2) + 0.5) / float(u_GridSize);
  }
  vec4 tex = sampleVolumeTrilinear(u_Volume, sp, u_GridSize, u_Tiles);

  // Trail weight: +1 for own species, u_CrossSpeciesWeight for others
  vec3 otherMask = vec3(1.0) - speciesMask;
  vec3 senseWeight = speciesMask + otherMask * u_CrossSpeciesWeight;
  if (u_NumSpecies == 1) {
    senseWeight = vec3(1.0, 0.0, 0.0);
  }
  float trailSign = (u_Chemorepulsion > 0.5) ? -1.0 : 1.0;
  float score = dot(senseWeight, tex.rgb) * trailSign;

  // Positive chemotaxis toward diffused nutrient field (alpha channel)
  score += tex.a * u_FoodAttraction;

  // Negative phototaxis (UV/blue light avoidance)
  if (u_LightEnabled > 0.5) {
    float dLight = length(sp - u_LightPos);
    float falloff = exp(-(dLight * dLight) / max(0.0004, u_LightRadius * u_LightRadius));
    score -= u_LightStrength * falloff;
  }

  return score;
}

// O(1) GPU-friendly 3D sensing kernel matching u_SensorSize (1..10)
float senseDirection(vec3 pos, vec3 sensorDir, vec3 speciesMask) {
  vec3 center = pos + sensorDir * u_SensorOffsetDst;
  if (u_SensorSize <= 1) {
    return evaluateSample(center, speciesMask);
  }

  float r = float(u_SensorSize - 1) / float(u_GridSize);
  float sum = evaluateSample(center, speciesMask) * 2.0;
  sum += evaluateSample(center + vec3( r, 0.0, 0.0), speciesMask);
  sum += evaluateSample(center + vec3(-r, 0.0, 0.0), speciesMask);
  sum += evaluateSample(center + vec3(0.0,  r, 0.0), speciesMask);
  sum += evaluateSample(center + vec3(0.0, -r, 0.0), speciesMask);

  if (u_BoundaryMode == 3) {
    return sum / 6.0;
  }

  sum += evaluateSample(center + vec3(0.0, 0.0,  r), speciesMask);
  sum += evaluateSample(center + vec3(0.0, 0.0, -r), speciesMask);
  return sum / 8.0;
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
  vec3 dir = length(i_Direction) > 0.0001 ? normalize(i_Direction) : vec3(1.0, 0.0, 0.0);
  vec4 meta = i_Meta;

  float speciesIdx = meta.x;
  vec3 speciesMask = vec3(
    speciesIdx < 0.5 ? 1.0 : 0.0,
    (speciesIdx >= 0.5 && speciesIdx < 1.5) ? 1.0 : 0.0,
    speciesIdx >= 1.5 ? 1.0 : 0.0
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

  vec3 right, up;
  if (u_BoundaryMode == 3) {
    // Classic 2D Slab (1:1 parity with MaximilianKlein/physarum)
    pos.z = 0.5;
    dir.z = 0.0;
    dir = length(dir) > 0.0001 ? normalize(dir) : vec3(1.0, 0.0, 0.0);
    right = vec3(-dir.y, dir.x, 0.0);
    up = vec3(0.0, 0.0, 1.0);
  } else {
    // Isotropic 3D cone basis: randomly roll (right, up) around heading each step
    // to eliminate cubic axis bias (matching 3D MCPM / Polyphorm).
    vec3 r0, u0;
    buildOrthonormalBasis(dir, r0, u0);
    float roll = rand2 * 6.2831853;
    float cr = cos(roll);
    float sr = sin(roll);
    right = r0 * cr + u0 * sr;
    up = -r0 * sr + u0 * cr;
  }

  float sa = u_SensorAngleRad;
  float ca = cos(sa);
  float ssa = sin(sa);

  vec3 dirF = dir;
  vec3 dirL = normalize(dir * ca - right * ssa);
  vec3 dirR = normalize(dir * ca + right * ssa);

  float wF = senseDirection(pos, dirF, speciesMask);
  float wL = senseDirection(pos, dirL, speciesMask);
  float wR = senseDirection(pos, dirR, speciesMask);

  float turnScale = mix(1.0, rand1, clamp(u_SteerRandomness, 0.0, 1.0));
  float turnAngle = clamp(turnScale * u_TurnSpeed * u_TimeDelta, 0.0, 1.5707);

  if (u_BoundaryMode == 3) {
    // Exact Jones 2010 / Klein / Lague 3-sensor decision
    if (wF > wL && wF > wR) {
      // Keep heading
    } else if (wF < wL && wF < wR) {
      float side = (rand3 - 0.5) * 2.0;
      dir = rotateTowards(dir, right, side * turnAngle);
    } else if (wR > wL) {
      dir = rotateTowards(dir, right, turnAngle);
    } else if (wL > wR) {
      dir = rotateTowards(dir, right, -turnAngle);
    }
    dir.z = 0.0;
    dir = normalize(dir);
  } else {
    vec3 dirU = normalize(dir * ca + up * ssa);
    vec3 dirD = normalize(dir * ca - up * ssa);
    float wU = senseDirection(pos, dirU, speciesMask);
    float wD = senseDirection(pos, dirD, speciesMask);

    float maxSide = max(max(wL, wR), max(wU, wD));
    float minSide = min(min(wL, wR), min(wU, wD));

    if (wF > maxSide) {
      // Forward is strongest: tiny organic wander
      float jitter = (rand3 - 0.5) * 0.04 * turnAngle;
      dir = rotateTowards(dir, right, jitter);
    } else if (wF < minSide) {
      // Forward is weakest: turn in random tangent direction (exact 3D generalization)
      float phi = rand3 * 6.2831853;
      vec3 randTan = normalize(right * cos(phi) + up * sin(phi));
      dir = rotateTowards(dir, randTan, turnAngle);
    } else {
      // Gradient-weighted steering toward lateral/vertical chemoattractants
      vec3 steer = (wR - wL) * right + (wU - wD) * up;
      float sLen = length(steer);
      if (sLen > 1e-6) {
        dir = rotateTowards(dir, steer / sLen, turnAngle);
      } else {
        float phi = rand3 * 6.2831853;
        vec3 randTan = normalize(right * cos(phi) + up * sin(phi));
        dir = rotateTowards(dir, randTan, turnAngle * 0.35);
      }
    }
  }

  // Peristaltic shuttle streaming (Alim et al. 2013, PNAS)
  float wave = sin(u_TotalTime * u_OscillationFreq + dot(pos, vec3(9.0, 7.0, 8.0)) + meta.y * 6.2831853);
  float osc = 1.0 + u_OscillationAmp * wave;
  float speed = u_MoveSpeed * max(0.25, osc);

  vec3 newPos = pos + dir * speed * u_TimeDelta;

  // Boundary handling
  if (u_BoundaryMode == 0) {
    // Cube Bounce (Klein-style reflection inside [0.006, 0.994]^3)
    const float lo = 0.006;
    const float hi = 0.994;
    if (newPos.x < lo) { newPos.x = lo; dir.x = abs(dir.x); }
    if (newPos.x > hi) { newPos.x = hi; dir.x = -abs(dir.x); }
    if (newPos.y < lo) { newPos.y = lo; dir.y = abs(dir.y); }
    if (newPos.y > hi) { newPos.y = hi; dir.y = -abs(dir.y); }
    if (newPos.z < lo) { newPos.z = lo; dir.z = abs(dir.z); }
    if (newPos.z > hi) { newPos.z = hi; dir.z = -abs(dir.z); }
  } else if (u_BoundaryMode == 1) {
    // Periodic 3D Torus
    newPos = fract(newPos);
  } else if (u_BoundaryMode == 2) {
    // Bio-Dome Sphere
    vec3 c = newPos - vec3(0.5);
    float d = length(c);
    const float rad = 0.468;
    if (d > rad) {
      vec3 n = c / d;
      newPos = vec3(0.5) + n * rad;
      if (dot(dir, n) > 0.0) {
        dir = reflect(dir, n);
      }
      // Slight inward stochastic scatter to keep dome shell alive
      vec3 r0, u0;
      buildOrthonormalBasis(dir, r0, u0);
      float phi = rand3 * 6.2831853;
      dir = normalize(mix(dir, -n, 0.25) + 0.1 * (r0 * cos(phi) + u0 * sin(phi)));
    }
  } else {
    // Classic 2D Slab
    const float lo = 0.006;
    const float hi = 0.994;
    if (newPos.x < lo) { newPos.x = lo; dir.x = abs(dir.x); }
    if (newPos.x > hi) { newPos.x = hi; dir.x = -abs(dir.x); }
    if (newPos.y < lo) { newPos.y = lo; dir.y = abs(dir.y); }
    if (newPos.y > hi) { newPos.y = hi; dir.y = -abs(dir.y); }
    newPos.z = 0.5;
    dir.z = 0.0;
  }

  // Soft direct UV light avoidance turn so agents flee intense light immediately
  if (u_LightEnabled > 0.5) {
    vec3 away = newPos - u_LightPos;
    float dLight = length(away);
    if (dLight < u_LightRadius * 1.4 && dLight > 1e-4) {
      float repel = (1.0 - dLight / (u_LightRadius * 1.4));
      vec3 awayDir = away / dLight;
      dir = normalize(mix(dir, awayDir, clamp(repel * u_LightStrength * 0.12 * u_TimeDelta * 60.0, 0.0, 0.45)));
      if (u_BoundaryMode == 3) {
        dir.z = 0.0;
        dir = normalize(dir);
      }
    }
  }

  // Update metabolic pulse value in meta.z for visual shuttle streaming
  float energy = clamp(0.55 + 0.45 * wave, 0.1, 1.0);
  v_Position = newPos;
  v_Direction = normalize(dir);
  v_Meta = vec4(meta.x, meta.y, energy, meta.w);
}
`;

/**
 * PARTICLE DEPOSIT INTO 2D VOLUME ATLAS (Additive blending gl.ONE, gl.ONE)
 */
export const PARTICLE_DEPOSIT_VERT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 i_Position;
layout(location = 1) in vec3 i_Direction;
layout(location = 2) in vec4 i_Meta;

uniform int u_GridSize;
uniform ivec2 u_Tiles;
uniform int u_BoundaryMode;
uniform int u_NumSpecies;
uniform float u_DepositWeight;
uniform float u_OscillationAmp;

out vec3 v_Color;

void main() {
  vec3 pos = clamp(i_Position, vec3(0.0), vec3(1.0));
  int zSlice = (u_BoundaryMode == 3)
    ? (u_GridSize / 2)
    : clamp(int(floor(pos.z * float(u_GridSize))), 0, u_GridSize - 1);

  int tx = zSlice - (zSlice / u_Tiles.x) * u_Tiles.x;
  int ty = zSlice / u_Tiles.x;

  float g = float(u_GridSize);
  float halfTex = 0.5 / g;
  vec2 localXY = clamp(pos.xy, vec2(halfTex), vec2(1.0 - halfTex));

  vec2 atlasUV = (vec2(float(tx), float(ty)) + localXY) / vec2(u_Tiles);
  gl_Position = vec4(atlasUV * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 1.0;

  float sIdx = i_Meta.x;
  vec3 mask = vec3(1.0, 0.0, 0.0);
  if (u_NumSpecies >= 2) {
    mask = vec3(
      sIdx < 0.5 ? 1.0 : 0.0,
      (sIdx >= 0.5 && sIdx < 1.5) ? 1.0 : 0.0,
      (u_NumSpecies >= 3 && sIdx >= 1.5) ? 1.0 : 0.0
    );
    if (u_NumSpecies == 2 && sIdx >= 1.5) {
      mask = vec3(0.0, 1.0, 0.0);
    }
  }

  float pulse = mix(1.0, 0.55 + 0.9 * i_Meta.z, clamp(u_OscillationAmp * 1.4, 0.0, 1.0));
  v_Color = mask * u_DepositWeight * pulse;
}
`;

export const PARTICLE_DEPOSIT_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec3 v_Color;
out vec4 o_Color;
void main() {
  o_Color = vec4(v_Color, 0.0);
}
`;

/**
 * 3D VOLUME DIFFUSION, DECAY & NUTRIENT FIELD UPDATE
 * Single fullscreen pass across the entire tiled 2D slice atlas.
 */
export const VOLUME_DIFFUSE_FRAG = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D u_PrevVolume;
uniform int u_GridSize;
uniform ivec2 u_Tiles;
uniform int u_BoundaryMode;

uniform float u_TimeDelta;
uniform float u_DiffuseRate;
uniform float u_DecayRate;
uniform float u_MinDecaySub;   // tiny floor subtraction so RGBA8 never stalls

// Diffusing nutrient / food field stored in Alpha channel
uniform int u_NumFoodNodes;
uniform vec4 u_FoodNodes[16];  // xyz = position [0,1]^3, w = radius
uniform float u_FoodDiffusion;
uniform float u_FoodDecay;

// Phototoxic UV light inhibition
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

  ivec3 c = ivec3(lx, ly, lz);
  vec4 center = texelFetch(u_PrevVolume, px, 0);

  int maxIdx = u_GridSize - 1;
  bool wrap = (u_BoundaryMode == 1);

  int xm = wrap ? ((lx == 0) ? maxIdx : lx - 1) : max(0, lx - 1);
  int xp = wrap ? ((lx == maxIdx) ? 0 : lx + 1) : min(maxIdx, lx + 1);
  int ym = wrap ? ((ly == 0) ? maxIdx : ly - 1) : max(0, ly - 1);
  int yp = wrap ? ((ly == maxIdx) ? 0 : ly + 1) : min(maxIdx, ly + 1);

  vec4 sum = center * 2.0;
  sum += fetchVoxel(u_PrevVolume, ivec3(xm, ly, lz), u_GridSize, u_Tiles);
  sum += fetchVoxel(u_PrevVolume, ivec3(xp, ly, lz), u_GridSize, u_Tiles);
  sum += fetchVoxel(u_PrevVolume, ivec3(lx, ym, lz), u_GridSize, u_Tiles);
  sum += fetchVoxel(u_PrevVolume, ivec3(lx, yp, lz), u_GridSize, u_Tiles);

  vec4 blurred;
  if (u_BoundaryMode == 3) {
    // Classic 2D Slab: diffuse strictly within XY slice
    blurred = sum / 6.0;
  } else {
    int zm = wrap ? ((lz == 0) ? maxIdx : lz - 1) : max(0, lz - 1);
    int zp = wrap ? ((lz == maxIdx) ? 0 : lz + 1) : min(maxIdx, lz + 1);
    sum += fetchVoxel(u_PrevVolume, ivec3(lx, ly, zm), u_GridSize, u_Tiles);
    sum += fetchVoxel(u_PrevVolume, ivec3(lx, ly, zp), u_GridSize, u_Tiles);
    blurred = sum / 8.0;
  }

  float diffW = clamp(u_DiffuseRate * u_TimeDelta, 0.0, 1.0);
  vec3 trail = mix(center.rgb, blurred.rgb, diffW);

  // Exponential decay + optional tiny linear floor for RGBA8 zero convergence
  float decayFactor = exp(-u_DecayRate * u_TimeDelta);
  trail = max(vec3(0.0), trail * decayFactor - vec3(u_MinDecaySub));

  // Bio-Dome sphere soft interior clamp
  vec3 pos = (vec3(c) + 0.5) / float(u_GridSize);
  if (u_BoundaryMode == 2) {
    float dSphere = length(pos - vec3(0.5));
    if (dSphere > 0.478) {
      trail *= 0.6;
    }
  } else if (u_BoundaryMode == 3 && lz != (u_GridSize / 2)) {
    trail *= 0.0;
  }

  // UV Light phototoxic trail suppression
  if (u_LightEnabled > 0.5) {
    float dL = length(pos - u_LightPos);
    if (dL < u_LightRadius) {
      float kill = 1.0 - smoothstep(0.0, u_LightRadius, dL);
      trail *= (1.0 - clamp(kill * u_LightStrength * 0.25 * u_TimeDelta * 6.0, 0.0, 0.65));
    }
  }

  // Diffusing nutrient / food chemoattractant field in Alpha channel
  float foodDiffW = clamp(u_FoodDiffusion * u_TimeDelta, 0.0, 1.0);
  float food = mix(center.a, blurred.a, foodDiffW) * exp(-u_FoodDecay * u_TimeDelta);
  for (int i = 0; i < 16; i++) {
    if (i >= u_NumFoodNodes) break;
    vec4 node = u_FoodNodes[i];
    vec3 fPos = node.xyz;
    if (u_BoundaryMode == 3) fPos.z = 0.5;
    float d = length(pos - fPos);
    float rad = max(0.015, node.w);
    if (d < rad) {
      float emit = (1.0 - d / rad);
      food = max(food, emit * emit * 1.15);
    } else if (d < rad * 3.0) {
      // Soft ambient gradient halo so agents sense distant oat flakes faster
      float halo = exp(-((d - rad) * (d - rad)) / (rad * rad * 1.8));
      food = max(food, halo * 0.22);
    }
  }
  food = clamp(food, 0.0, 1.0);

  o_Color = vec4(clamp(trail, vec3(0.0), vec3(24.0)), food);
}
`;

/**
 * 3D VOLUMETRIC RAYMARCHER
 * Interactive orbital rendering with front-to-back emission-absorption compositing,
 * organic wet-surface gradient shading, food nodes, UV light, wireframe, and cutaway.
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
uniform mat3 u_CamBasis;    // columns: right, up, forward
uniform float u_FovTan;
uniform float u_Time;

uniform int u_RaySteps;
uniform float u_Exposure;
uniform float u_DensityScale;
uniform float u_CutawayZ;    // 0..1 max Z slice visible
uniform int u_Palette;       // 0: Plasmodium Gold, 1: Steck Mode, 2: Multi-Species, 3: Cosmic, 4: Monochrome
uniform float u_SurfaceShading; // 0..1 organic specular/rim lighting
uniform float u_ShowBounds;
uniform float u_TransparentBg;
uniform float u_ShowFood;

uniform int u_NumFoodNodes;
uniform vec4 u_FoodNodes[16];

uniform float u_LightEnabled;
uniform vec3 u_LightPos;
uniform float u_LightRadius;

${COMMON_VOLUME_GLSL}

// Interleaved gradient noise (Jimenez 2014) to eliminate raymarch banding
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

vec2 intersectAABB(vec3 ro, vec3 rd, vec3 bMin, vec3 bMax) {
  vec3 inv = 1.0 / rd;
  vec3 t0 = (bMin - ro) * inv;
  vec3 t1 = (bMax - ro) * inv;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float enter = max(max(tmin.x, tmin.y), tmin.z);
  float exit = min(min(tmax.x, tmax.y), tmax.z);
  return vec2(enter, exit);
}

vec2 intersectSphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float h = b * b - c;
  if (h < 0.0) return vec2(1.0, -1.0);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}

// ACES Filmic Tone Mapping (Narkowicz 2015)
vec3 aces(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 mapPalette(vec3 rgb, float total) {
  float t = clamp(total / 1.45, 0.0, 1.0);
  if (u_Palette == 0) {
    // Natural Physarum polycephalum: deep amber -> vibrant biological yellow -> warm ivory core
    vec3 c0 = vec3(0.32, 0.09, 0.01);
    vec3 c1 = vec3(0.95, 0.54, 0.05);
    vec3 c2 = vec3(1.00, 0.90, 0.24);
    vec3 c3 = vec3(1.00, 0.98, 0.78);
    if (t < 0.35) return mix(c0, c1, t / 0.35);
    if (t < 0.72) return mix(c1, c2, (t - 0.35) / 0.37);
    return mix(c2, c3, (t - 0.72) / 0.28);
  }
  if (u_Palette == 1) {
    // Steck Mode 😎 — exact tribute to MaximilianKlein/physarum vec4(1.0, 1.0, 0.5, 1.0)
    vec3 c0 = vec3(0.35, 0.35, 0.06);
    vec3 c1 = vec3(1.0, 1.0, 0.5);
    vec3 c2 = vec3(1.0, 1.0, 0.92);
    return (t < 0.65) ? mix(c0, c1, t / 0.65) : mix(c1, c2, (t - 0.65) / 0.35);
  }
  if (u_Palette == 2) {
    // Multi-Species Bio-Fluorescence (Cyan / Magenta / Warm Gold)
    vec3 s0 = vec3(0.10, 0.88, 1.00);
    vec3 s1 = vec3(1.00, 0.22, 0.62);
    vec3 s2 = vec3(1.00, 0.82, 0.18);
    vec3 blended = rgb.r * s0 + rgb.g * s1 + rgb.b * s2;
    return blended / max(0.001, total);
  }
  if (u_Palette == 3) {
    // Cosmic Filament / Polyphorm (Indigo -> Violet -> Cyan -> White)
    vec3 c0 = vec3(0.10, 0.04, 0.28);
    vec3 c1 = vec3(0.36, 0.18, 0.85);
    vec3 c2 = vec3(0.24, 0.86, 1.00);
    vec3 c3 = vec3(0.96, 0.98, 1.00);
    if (t < 0.33) return mix(c0, c1, t / 0.33);
    if (t < 0.70) return mix(c1, c2, (t - 0.33) / 0.37);
    return mix(c2, c3, (t - 0.70) / 0.30);
  }
  // Classic Monochrome (Klein white-on-black)
  return vec3(mix(0.42, 1.0, t));
}

float drawBoxWire(vec3 p, float thickness) {
  vec3 d = 0.5 - abs(p);
  float ex = max(d.y, d.z);
  float ey = max(d.x, d.z);
  float ez = max(d.x, d.y);
  float edge = min(min(ex, ey), ez);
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

  // Background gradient
  float bgV = clamp(ndc.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 bgCol = (u_Palette == 4)
    ? mix(vec3(0.015, 0.015, 0.02), vec3(0.04, 0.045, 0.055), bgV)
    : mix(vec3(0.025, 0.028, 0.042), vec3(0.06, 0.055, 0.085), bgV);
  float radial = length(ndc * vec2(aspect * 0.65, 0.9));
  bgCol *= mix(1.18, 0.72, clamp(radial, 0.0, 1.0));

  vec3 bMin = vec3(-0.5);
  vec3 bMax = vec3(0.5, 0.5, -0.5 + clamp(u_CutawayZ, 0.05, 1.0));
  if (u_BoundaryMode == 3) {
    // Classic 2D Slab: crisp glowing sheet at z = 0
    bMin = vec3(-0.5, -0.5, -0.022);
    bMax = vec3(0.5, 0.5, 0.022);
  }

  vec2 hit = intersectAABB(ro, rd, bMin, bMax);
  vec3 acc = vec3(0.0);
  float trans = 1.0;

  // Subtle ambient rim around Bio-Dome sphere
  vec3 domeOverlay = vec3(0.0);
  float domeAlpha = 0.0;
  if (u_ShowBounds > 0.5 && u_BoundaryMode == 2) {
    vec2 sh = intersectSphere(ro, rd, 0.478);
    if (sh.x < sh.y && sh.y > 0.0) {
      float tHit = max(0.0, sh.x);
      vec3 sp = ro + rd * tHit;
      float fres = pow(1.0 - abs(dot(normalize(sp), rd)), 3.2);
      domeOverlay = vec3(0.58, 0.68, 0.92) * fres * 0.34;
      domeAlpha = fres * 0.25;
    }
  }

  if (hit.x < hit.y && hit.y > 0.0) {
    float tStart = max(0.0, hit.x);
    float tEnd = hit.y;
    float rayLen = tEnd - tStart;

    // Front-edge wireframe highlight
    if (u_ShowBounds > 0.5 && u_BoundaryMode != 2) {
      vec3 pEnter = ro + rd * tStart;
      float wEnter = drawBoxWire(pEnter, 0.0085);
      acc += vec3(0.45, 0.58, 0.78) * wEnter * 0.28 * trans;
    }

    int steps = max(24, u_RaySteps);
    if (u_BoundaryMode == 3) {
      steps = max(6, min(steps, 12));
    }
    float dt = rayLen / float(steps);
    float jitter = ign(gl_FragCoord.xy + fract(u_Time * 0.37) * 97.0);
    float t = tStart + jitter * dt;

    vec3 lightDir = normalize(vec3(0.55, 0.75, 0.45));
    float eps = 1.0 / float(u_GridSize);

    for (int i = 0; i < 160; i++) {
      if (i >= steps) break;
      vec3 wp = ro + rd * t;
      vec3 uvw = wp + 0.5;
      if (u_BoundaryMode == 3) {
        uvw.z = (float(u_GridSize / 2) + 0.5) / float(u_GridSize);
      }

      bool inside = true;
      if (u_BoundaryMode == 2 && length(wp) > 0.482) {
        inside = false;
      }

      if (inside) {
        vec4 s = sampleVolumeTrilinear(u_Volume, uvw, u_GridSize, u_Tiles);
        float dens = s.r + s.g + s.b;
        float foodVal = s.a;

        if (dens > 0.022) {
          vec3 baseCol = mapPalette(s.rgb, dens);

          // Fast 3-tap finite-difference normal for wet organic surface shading
          float shade = 1.0;
          vec3 spec = vec3(0.0);
          if (u_SurfaceShading > 0.02 && u_BoundaryMode != 3 && dens > 0.08 && trans > 0.25) {
            float dx = dot(sampleVolumeTrilinear(u_Volume, uvw + vec3(eps, 0.0, 0.0), u_GridSize, u_Tiles).rgb, vec3(1.0));
            float dy = dot(sampleVolumeTrilinear(u_Volume, uvw + vec3(0.0, eps, 0.0), u_GridSize, u_Tiles).rgb, vec3(1.0));
            float dz = dot(sampleVolumeTrilinear(u_Volume, uvw + vec3(0.0, 0.0, eps), u_GridSize, u_Tiles).rgb, vec3(1.0));
            vec3 gVec = vec3(dens - dx, dens - dy, dens - dz);
            float gLen = length(gVec);
            if (gLen > 0.002) {
              vec3 n = gVec / gLen;
              float ndl = clamp(dot(n, lightDir) * 0.5 + 0.5, 0.0, 1.0);
              vec3 hVec = normalize(lightDir - rd);
              float spc = pow(max(0.0, dot(n, hVec)), 22.0);
              float rim = pow(1.0 - max(0.0, dot(n, -rd)), 2.8);
              shade = mix(1.0, 0.55 + 0.85 * ndl, u_SurfaceShading);
              spec = (vec3(1.0, 0.96, 0.86) * spc * 0.65 + baseCol * rim * 0.45) * u_SurfaceShading;
            }
          }

          float dClean = max(0.0, dens - 0.022);
          float shaped = pow(clamp(dClean, 0.0, 8.0), 1.32);
          float alphaScale = (u_BoundaryMode == 3) ? 14.0 : 2.8;
          float stepAlpha = 1.0 - exp(-shaped * u_DensityScale * alphaScale * dt);
          vec3 emit = (baseCol * shade + spec) * (0.45 + 0.95 * min(dens, 2.5)) * u_Exposure;

          acc += trans * stepAlpha * emit;
          trans *= (1.0 - stepAlpha);
          if (trans < 0.012) break;
        }

        // Subtle nutrient halo tint when food nodes are active
        if (u_ShowFood > 0.5 && foodVal > 0.08) {
          float fAlpha = 1.0 - exp(-foodVal * 0.35 * dt);
          vec3 fCol = vec3(0.22, 0.95, 0.52) * 0.55;
          acc += trans * fAlpha * fCol;
        }
      }

      t += dt;
    }

    // Back-edge wireframe highlight
    if (u_ShowBounds > 0.5 && u_BoundaryMode != 2) {
      vec3 pExit = ro + rd * tEnd;
      float wExit = drawBoxWire(pExit, 0.0085);
      acc += vec3(0.32, 0.44, 0.64) * wExit * 0.16 * trans;
    }
  }

  // Render crisp glowing 3D Food Node spheres (oat flakes)
  if (u_ShowFood > 0.5) {
    float pulse = 0.88 + 0.12 * sin(u_Time * 3.4);
    for (int i = 0; i < 16; i++) {
      if (i >= u_NumFoodNodes) break;
      vec4 node = u_FoodNodes[i];
      vec3 nPos = node.xyz - 0.5;
      if (u_BoundaryMode == 3) nPos.z = 0.0;
      float r = clamp(node.w * 0.36, 0.016, 0.042);
      vec2 sh = intersectSphere(ro - nPos, rd, r);
      if (sh.x < sh.y && sh.y > 0.0) {
        float tHit = max(0.0, sh.x);
        vec3 n = normalize((ro + rd * tHit) - nPos);
        float core = pow(max(0.0, dot(n, -rd)), 1.4);
        vec3 fc = mix(vec3(0.18, 0.88, 0.48), vec3(0.95, 1.0, 0.86), core) * 1.45 * pulse;
        acc += fc * 0.72 * (0.35 + 0.65 * trans);
        trans *= 0.42;
      }
    }
  }

  // Render translucent UV Light Repeller orb
  if (u_LightEnabled > 0.5) {
    vec3 lPos = u_LightPos - 0.5;
    float lR = clamp(u_LightRadius * 0.32, 0.028, 0.065);
    vec2 sh = intersectSphere(ro - lPos, rd, lR);
    if (sh.x < sh.y && sh.y > 0.0) {
      float tHit = max(0.0, sh.x);
      vec3 n = normalize((ro + rd * tHit) - lPos);
      float fres = pow(1.0 - max(0.0, dot(n, -rd)), 1.8);
      float core = pow(max(0.0, dot(n, -rd)), 2.2);
      vec3 lc = vec3(0.68, 0.38, 1.0) * (0.55 + fres * 1.2) + vec3(0.92, 0.86, 1.0) * core * 1.1;
      acc += lc * 0.65;
    }
  }

  acc += domeOverlay;

  vec3 mapped = aces(acc);
  // Subtle gamma correction for rich bio-luminescent darks
  mapped = pow(mapped, vec3(1.0 / 2.2));

  if (u_TransparentBg > 0.5) {
    float alpha = clamp(1.0 - trans + domeAlpha + dot(acc, vec3(0.33)) * 0.6, 0.0, 1.0);
    o_Color = vec4(mapped, alpha);
  } else {
    vec3 bgLinear = pow(bgCol, vec3(2.2));
    vec3 comp = aces(bgLinear * trans + acc);
    comp = pow(comp, vec3(1.0 / 2.2));
    o_Color = vec4(comp, 1.0);
  }
}
`;

/**
 * OPTIONAL 3D AGENT POINT-CLOUD OVERLAY
 * Shows individual live slime-mold agents streaming inside the 3D volume.
 */
export const AGENT_OVERLAY_VERT = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 i_Position;
layout(location = 1) in vec3 i_Direction;
layout(location = 2) in vec4 i_Meta;

uniform vec3 u_CamPos;
uniform mat3 u_CamBasis;
uniform float u_FovTan;
uniform float u_Aspect;
uniform int u_BoundaryMode;
uniform int u_NumSpecies;
uniform int u_Palette;
uniform float u_CutawayZ;

out vec3 v_Col;
out float v_Alpha;

void main() {
  vec3 wp = i_Position - 0.5;
  if (u_BoundaryMode == 3) {
    wp.z = 0.0;
  }

  float clipped = (i_Position.z > u_CutawayZ + 0.01 && u_BoundaryMode != 3) ? 0.0 : 1.0;

  vec3 rel = wp - u_CamPos;
  float vx = dot(rel, u_CamBasis[0]);
  float vy = dot(rel, u_CamBasis[1]);
  float vz = dot(rel, u_CamBasis[2]);

  if (vz <= 0.05 || clipped < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    v_Alpha = 0.0;
    v_Col = vec3(0.0);
    return;
  }

  vec2 ndc = vec2(vx / (vz * u_FovTan * u_Aspect), vy / (vz * u_FovTan));
  gl_Position = vec4(ndc, clamp(vz / 5.0, -1.0, 1.0), 1.0);
  gl_PointSize = clamp(2.8 / vz, 1.0, 2.6);

  if (u_Palette == 2 && u_NumSpecies >= 2) {
    float s = i_Meta.x;
    v_Col = (s < 0.5) ? vec3(0.3, 0.95, 1.0)
          : (s < 1.5) ? vec3(1.0, 0.35, 0.72)
          : vec3(1.0, 0.88, 0.3);
  } else if (u_Palette == 1) {
    v_Col = vec3(1.0, 1.0, 0.65);
  } else if (u_Palette == 3) {
    v_Col = vec3(0.55, 0.85, 1.0);
  } else if (u_Palette == 4) {
    v_Col = vec3(0.95, 0.95, 0.95);
  } else {
    v_Col = vec3(1.0, 0.88, 0.35);
  }
  v_Alpha = clamp(0.18 + 0.25 * i_Meta.z, 0.0, 0.45);
}
`;

export const AGENT_OVERLAY_FRAG = /* glsl */ `#version 300 es
precision highp float;
in vec3 v_Col;
in float v_Alpha;
out vec4 o_Color;
void main() {
  if (v_Alpha <= 0.001) discard;
  o_Color = vec4(v_Col * v_Alpha, v_Alpha);
}
`;
