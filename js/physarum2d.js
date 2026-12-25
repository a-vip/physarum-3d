/**
 * Physarum2D — Exact 1-to-1 Copy of MaximilianKlein/physarum
 * Source: https://github.com/MaximilianKlein/physarum
 *
 * Desktop tier: 100% verbatim (1000×800, 100,000 agents, sensorStep=1).
 * Mobile tier:  Identical mathematics & sensing footprint (640×512, 42,000 agents, sensorStep=2)
 *               for smooth 60 FPS performance on phones and tablets.
 */

export const KLEIN_DEFAULTS = {
  sensorOffsetDst: 0.097, // slider 1..200, factor 0.001
  sensorSize: 5,          // slider 1..10
  sensorAngleRad: 0.91,   // slider 1..140, factor 0.01
  turnSpeed: 39775,       // slider 1..50000, passed as / 10.0 to shader
  steckMode: 0,
};

const QUALITY_TIERS_2D = {
  lite:    { width: 640,  height: 512, agents: 42000,  sensorStep: 2, maxDpr: 1.25 },
  mobile:  { width: 640,  height: 512, agents: 65000,  sensorStep: 2, maxDpr: 1.5 },
  desktop: { width: 1000, height: 800, agents: 100000, sensorStep: 1, maxDpr: 2.0 },
  ultra:   { width: 1000, height: 800, agents: 100000, sensorStep: 1, maxDpr: 2.0 },
};

export function detectMobile() {
  if (typeof navigator === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
    || (window.innerWidth <= 768 && ('ontouchstart' in window || navigator.maxTouchPoints > 0));
}

const UPDATE_VERT = /* glsl */ `#version 300 es
precision mediump float;

uniform float u_TimeDelta;
uniform float u_TotalTime;
uniform float u_SensorOffsetDst;
uniform int u_SensorSize;
uniform int u_SensorStep;
uniform float u_SensorAngleRad;
uniform float u_TurnSpeed;
uniform vec2 u_ImgSize;

uniform sampler2D state;

in vec2 i_Position;
in vec2 i_Velocity;

out vec2 v_Position;
out vec2 v_Velocity;

// Hash function www.cs.ubc.ca/~rbridson/docs/schechter-sca08-turbulence.pdf
// https://github.com/SebLague/Slime-Simulation/blob/main/Assets/Scripts/Slime/SlimeSim.compute
uint hash(uint state)
{
    state ^= 2747636419u;
    state *= 2654435769u;
    state ^= state >> 16;
    state *= 2654435769u;
    state ^= state >> 16;
    state *= 2654435769u;
    return state;
}

float scaleToRange01(uint state)
{
    return float(state) / 4294967295.0;
}

float sense(vec2 agentPosition, float agentAngle, float sensorAngleOffset) {
    float sensorAngle = agentAngle + sensorAngleOffset;
    vec2 sensorDir = vec2(cos(sensorAngle), sin(sensorAngle));

    vec2 sensorPos = agentPosition + sensorDir * u_SensorOffsetDst;
    int sensorCentreX = int(sensorPos.x * u_ImgSize.x);
    int sensorCentreY = int(sensorPos.y * u_ImgSize.y);

    float sum = 0.0;
    int stepSz = max(1, u_SensorStep);

    for (int offsetX = -u_SensorSize; offsetX <= u_SensorSize; offsetX += stepSz) {
        for (int offsetY = -u_SensorSize; offsetY <= u_SensorSize; offsetY += stepSz) {
            int sampleX = min(int(u_ImgSize.x) - 1, max(0, sensorCentreX + offsetX));
            int sampleY = min(int(u_ImgSize.y) - 1, max(0, sensorCentreY + offsetY));
            sum += texture(state, vec2(float(sampleX) / u_ImgSize.x, float(sampleY) / u_ImgSize.y)).x;
        }
    }

    return sum;
}

void main() {
    vec2 newVel = normalize(i_Velocity);
    if (i_Position.x < 0.0 && newVel.x < 0.0) {
        newVel.x = -newVel.x;
    }
    if (i_Position.x > 1.0 && newVel.x > 0.0) {
        newVel.x = -newVel.x;
    }
    if (i_Position.y < 0.0 && newVel.y < 0.0) {
        newVel.y = -newVel.y;
    }
    if (i_Position.y > 1.0 && newVel.y > 0.0) {
        newVel.y = -newVel.y;
    }

    float angle = atan(newVel.y, newVel.x);

    float weightForward = sense(i_Position, angle, 0.0);
    float weightLeft = sense(i_Position, angle, -u_SensorAngleRad);
    float weightRight = sense(i_Position, angle, u_SensorAngleRad);

    uint random = hash(uint(i_Position.y * u_ImgSize.x + i_Position.x) + hash(uint(gl_VertexID) + uint(u_TotalTime)));
    float randomSteerStrength = scaleToRange01(random);

    // Continue in same direction
    if (weightForward > weightLeft && weightForward > weightRight) {
        angle += 0.0;
    }
    // Turn right
    else if (weightRight > weightLeft) {
        angle -= randomSteerStrength * u_TurnSpeed * u_TimeDelta;
    }
    // Turn left
    else if (weightLeft > weightRight) {
        angle += randomSteerStrength * u_TurnSpeed * u_TimeDelta;
    }
    newVel = vec2(cos(angle), sin(angle)) * 0.3;

    vec2 newPos = i_Position + newVel * u_TimeDelta;

    v_Position = newPos;
    v_Velocity = newVel;
}
`;

const PASSTHRU_FRAG = /* glsl */ `#version 300 es
precision mediump float;
void main() { discard; }
`;

const RENDER_VERT = /* glsl */ `#version 300 es
precision mediump float;

in vec2 i_Position;
in vec2 i_Velocity;

void main() {
    gl_PointSize = 1.0;
    if (i_Velocity.x > 1000000.0) {
        gl_Position = vec4(i_Position * 2.0 - vec2(1.0, 1.0), 0.0001, 1.0);
    } else {
        gl_Position = vec4(i_Position * 2.0 - vec2(1.0, 1.0), 0.0, 1.0);
    }
}
`;

const RENDER_FRAG = /* glsl */ `#version 300 es
precision mediump float;

uniform int u_SteckMode;

out vec4 o_FragColor;

void main() {
    if (u_SteckMode == 0) {
        o_FragColor = vec4(1.0);
    } else {
        o_FragColor = vec4(1.0, 1.0, 0.5, 1.0);
    }
}
`;

const FULLSCREEN_VERT = /* glsl */ `#version 300 es
in vec2 coord;
void main(void) {
    gl_Position = vec4(coord, 0.0, 1.0);
}
`;

const STEPPER_FRAG = /* glsl */ `#version 300 es
precision mediump float;

uniform vec2 ImgSize;
uniform sampler2D previousState;

out vec4 FragColor;

const float diffuseRate = 3.0;
const float deltaTime = 0.1;
const float decayRate = 0.30000;

float saturate(float x)
{
    return max(0.0, min(1.0, x));
}

void Diffuse(vec2 pos)
{
    if (pos.x < 0.0 || pos.x >= ImgSize.x || pos.y < 0.0 || pos.y >= ImgSize.y) {
        return;
    }

    vec4 originalCol = texture(previousState, vec2(pos.x / ImgSize.x, pos.y / ImgSize.y));
    vec4 sum = vec4(0.0, 0.0, 0.0, 0.0);
    for (int offsetX = -1; offsetX <= 1; offsetX++) {
        for (int offsetY = -1; offsetY <= 1; offsetY++) {
            int sampleX = min(int(ImgSize.x) - 1, max(0, int(pos.x) + offsetX));
            int sampleY = min(int(ImgSize.y) - 1, max(0, int(pos.y) + offsetY));
            sum += texture(previousState, vec2(float(sampleX) / ImgSize.x, float(sampleY) / ImgSize.y));
        }
    }

    vec4 blurredCol = sum / 9.0;
    float diffuseWeight = saturate(diffuseRate * deltaTime);
    blurredCol = originalCol * (1.0 - diffuseWeight) + blurredCol * (diffuseWeight);

    FragColor = vec4(
        max(0.0, blurredCol.x - decayRate * deltaTime),
        max(0.0, blurredCol.y - decayRate * deltaTime),
        max(0.0, blurredCol.z - decayRate * deltaTime),
        1.0
    );
}

void main() {
    Diffuse(vec2(gl_FragCoord.x, gl_FragCoord.y));
}
`;

const DISPLAY_FRAG = /* glsl */ `#version 300 es
precision mediump float;

uniform vec2 u_CanvasSize;
uniform vec2 u_SimSize;
uniform sampler2D state;

out vec4 FragColor;

void main(void) {
    float canvasAspect = u_CanvasSize.x / max(1.0, u_CanvasSize.y);
    float simAspect = u_SimSize.x / u_SimSize.y;

    vec2 uv = gl_FragCoord.xy / u_CanvasSize;
    vec2 boxUV;
    if (canvasAspect > simAspect) {
        float w = simAspect / canvasAspect;
        boxUV = vec2((uv.x - 0.5) / w + 0.5, uv.y);
    } else {
        float h = canvasAspect / simAspect;
        boxUV = vec2(uv.x, (uv.y - 0.5) / h + 0.5);
    }

    if (boxUV.x < 0.0 || boxUV.x > 1.0 || boxUV.y < 0.0 || boxUV.y > 1.0) {
        FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }

    vec2 coord = vec2(boxUV.x, 1.0 - boxUV.y);
    FragColor = texture(state, coord);
}
`;

export class Physarum2D {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.transparentBg = Boolean(options.transparentBg);
    this.onStats = options.onStats || null;

    this.quality = options.quality || 'auto';
    this._applyQualityConfig(this.quality);

    this.params = {
      ...KLEIN_DEFAULTS,
      ...(options.params || {}),
    };

    this.running = true;
    this.manualStepQueued = false;
    this.cnt = 0;
    this.lastDisplayIdx = 0;
    this.fps = 0;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this._lastTs = 0;
    this._rafId = 0;
    this.disposed = false;

    this._initGL();
    if (this.gl) {
      this._buildPrograms();
      this._buildQuad();
      this._buildTexturesAndFBOs();
      this._buildParticles();
      this.resize();
      this._lastTs = performance.now();
      this._loop(this._lastTs);
    }
  }

  _applyQualityConfig(tier) {
    const resolved = tier === 'auto' ? (detectMobile() ? 'mobile' : 'desktop') : (QUALITY_TIERS_2D[tier] ? tier : 'desktop');
    const cfg = QUALITY_TIERS_2D[resolved];
    this.resolvedQuality = resolved;
    this.simWidth = cfg.width;
    this.simHeight = cfg.height;
    this.numAgents = cfg.agents;
    this.sensorStep = cfg.sensorStep;
    this.maxDpr = cfg.maxDpr;
  }

  setQuality(tier) {
    this.quality = tier;
    this._applyQualityConfig(tier);
    if (!this.gl) return;
    this._buildTexturesAndFBOs();
    this._buildParticles();
    this.cnt = 0;
    this.lastDisplayIdx = 0;
    this.resize();
  }

  _initGL() {
    const gl = this.canvas.getContext('webgl2', {
      antialias: false,
      alpha: this.transparentBg,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.gl = gl || null;
  }

  _compileShader(type, src, label) {
    const gl = this.gl;
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error(`[Physarum2D] Shader error (${label}):`, gl.getShaderInfoLog(s));
      throw new Error(`Shader ${label} failed`);
    }
    return s;
  }

  _createProgram(vsSrc, fsSrc, label, tfVaryings = null) {
    const gl = this.gl;
    const vs = this._compileShader(gl.VERTEX_SHADER, vsSrc, `${label}.vert`);
    const fs = this._compileShader(gl.FRAGMENT_SHADER, fsSrc, `${label}.frag`);
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    if (tfVaryings) gl.transformFeedbackVaryings(p, tfVaryings, gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.error(`[Physarum2D] Link error (${label}):`, gl.getProgramInfoLog(p));
      throw new Error(`Program ${label} failed`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return p;
  }

  _getUniforms(prog, names) {
    const out = {};
    for (const n of names) out[n] = this.gl.getUniformLocation(prog, n);
    return out;
  }

  _buildPrograms() {
    this.updateProg = this._createProgram(UPDATE_VERT, PASSTHRU_FRAG, 'kleinUpdate', ['v_Position', 'v_Velocity']);
    this.uUpdate = this._getUniforms(this.updateProg, [
      'state', 'u_TimeDelta', 'u_TotalTime',
      'u_SensorOffsetDst', 'u_SensorSize', 'u_SensorStep', 'u_SensorAngleRad', 'u_TurnSpeed', 'u_ImgSize',
    ]);

    this.renderProg = this._createProgram(RENDER_VERT, RENDER_FRAG, 'kleinRender');
    this.uRender = this._getUniforms(this.renderProg, ['u_SteckMode']);

    this.stepperProg = this._createProgram(FULLSCREEN_VERT, STEPPER_FRAG, 'kleinStepper');
    this.uStepper = this._getUniforms(this.stepperProg, ['ImgSize', 'previousState']);

    this.displayProg = this._createProgram(FULLSCREEN_VERT, DISPLAY_FRAG, 'kleinDisplay');
    this.uDisplay = this._getUniforms(this.displayProg, ['u_CanvasSize', 'u_SimSize', 'state']);
  }

  _buildQuad() {
    const gl = this.gl;
    this.quadVAO = gl.createVertexArray();
    this.quadVBO = gl.createBuffer();
    this.quadEBO = gl.createBuffer();
    gl.bindVertexArray(this.quadVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadVBO);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
    const coordLoc = gl.getAttribLocation(this.stepperProg, 'coord');
    gl.enableVertexAttribArray(coordLoc);
    gl.vertexAttribPointer(coordLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.quadEBO);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array([0, 1, 2, 3]), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  _disposeTexturesAndFBOs() {
    const gl = this.gl;
    this.textures?.forEach((t) => gl.deleteTexture(t));
    this.framebuffers?.forEach((f) => gl.deleteFramebuffer(f));
    this.textures = [];
    this.framebuffers = [];
  }

  _buildTexturesAndFBOs() {
    const gl = this.gl;
    this._disposeTexturesAndFBOs();
    for (let i = 0; i < 3; i++) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.simWidth, this.simHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.viewport(0, 0, this.simWidth, this.simHeight);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.textures.push(tex);
      this.framebuffers.push(fb);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  _initialParticleData() {
    const data = new Float32Array(this.numAgents * 4);
    for (let i = 0; i < this.numAgents; i++) {
      const x = Math.random();
      const y = Math.random();
      const o = i * 4;
      data[o + 0] = x;
      data[o + 1] = y;
      data[o + 2] = -(x - 0.5);
      data[o + 3] = -(y - 0.5);
    }
    return data;
  }

  _buildParticles() {
    const gl = this.gl;
    this.vaos?.forEach((v) => gl.deleteVertexArray(v));
    this.buffers?.forEach((b) => gl.deleteBuffer(b));
    const initData = this._initialParticleData();
    this.vaos = [gl.createVertexArray(), gl.createVertexArray()];
    this.buffers = [gl.createBuffer(), gl.createBuffer()];
    const posLoc = gl.getAttribLocation(this.updateProg, 'i_Position');
    const velLoc = gl.getAttribLocation(this.updateProg, 'i_Velocity');

    for (let i = 0; i < 2; i++) {
      gl.bindVertexArray(this.vaos[i]);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[i]);
      gl.bufferData(gl.ARRAY_BUFFER, initData, gl.STREAM_DRAW);
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(velLoc);
      gl.vertexAttribPointer(velLoc, 2, gl.FLOAT, false, 16, 8);
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  _stepOnce() {
    const gl = this.gl;
    const idx1 = this.cnt % 3;
    const idx2 = (this.cnt + 1) % 3;
    const p = this.params;

    gl.disable(gl.BLEND);
    gl.colorMask(true, true, true, true);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.updateProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[idx1]);
    gl.uniform1i(this.uUpdate.state, 0);
    gl.uniform1f(this.uUpdate.u_TimeDelta, 1.0 / 60.0);
    gl.uniform1f(this.uUpdate.u_TotalTime, (1.0 / 60.0) * this.cnt);
    gl.uniform1f(this.uUpdate.u_SensorOffsetDst, p.sensorOffsetDst);
    gl.uniform1i(this.uUpdate.u_SensorSize, Math.round(p.sensorSize));
    gl.uniform1i(this.uUpdate.u_SensorStep, this.sensorStep);
    gl.uniform1f(this.uUpdate.u_SensorAngleRad, p.sensorAngleRad);
    gl.uniform1f(this.uUpdate.u_TurnSpeed, p.turnSpeed / 10.0);
    gl.uniform2f(this.uUpdate.u_ImgSize, this.simWidth, this.simHeight);

    gl.bindVertexArray(this.vaos[this.cnt % 2]);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.buffers[(this.cnt + 1) % 2]);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, this.numAgents);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffers[idx1]);
    gl.viewport(0, 0, this.simWidth, this.simHeight);
    gl.useProgram(this.renderProg);
    gl.uniform1i(this.uRender.u_SteckMode, p.steckMode ? 1 : 0);
    gl.bindVertexArray(this.vaos[this.cnt % 2]);
    gl.drawArrays(gl.POINTS, 0, this.numAgents);
    gl.bindVertexArray(null);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffers[idx2]);
    gl.viewport(0, 0, this.simWidth, this.simHeight);
    gl.useProgram(this.stepperProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[idx1]);
    gl.uniform1i(this.uStepper.previousState, 0);
    gl.uniform2f(this.uStepper.ImgSize, this.simWidth, this.simHeight);
    gl.bindVertexArray(this.quadVAO);
    gl.drawElements(gl.TRIANGLE_FAN, 4, gl.UNSIGNED_BYTE, 0);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.lastDisplayIdx = idx2;
    this.cnt++;
  }

  _renderDisplay() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.displayProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[this.lastDisplayIdx]);
    gl.uniform1i(this.uDisplay.state, 0);
    gl.uniform2f(this.uDisplay.u_CanvasSize, this.canvas.width, this.canvas.height);
    gl.uniform2f(this.uDisplay.u_SimSize, this.simWidth, this.simHeight);
    gl.bindVertexArray(this.quadVAO);
    gl.drawElements(gl.TRIANGLE_FAN, 4, gl.UNSIGNED_BYTE, 0);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  _loop(ts) {
    if (!this.gl || this.disposed) return;
    this._rafId = requestAnimationFrame((t) => this._loop(t));
    const dt = Math.max(0.001, Math.min(0.05, (ts - this._lastTs) / 1000));
    this._lastTs = ts;
    this._fpsAccum += dt;
    this._fpsFrames++;
    if (this._fpsAccum >= 0.45) {
      this.fps = Math.round(this._fpsFrames / this._fpsAccum);
      this._fpsAccum = 0;
      this._fpsFrames = 0;
      if (this.onStats) this.onStats(this.getStats());
    }
    if (this.running || this.manualStepQueued) {
      this._stepOnce();
      this.manualStepQueued = false;
    }
    this._renderDisplay();
  }

  resize() {
    if (!this.gl) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    const w = Math.max(2, Math.floor(rect.width * dpr));
    const h = Math.max(2, Math.floor(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  start() { this.running = true; }
  pause() { this.running = false; }
  togglePlay() { this.running = !this.running; return this.running; }
  step() { this.running = false; this.manualStepQueued = true; }
  setParam(key, value) { if (key in this.params) this.params[key] = value; }

  reset() {
    if (!this.gl) return;
    const gl = this.gl;
    for (let i = 0; i < 3; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffers[i]);
      gl.viewport(0, 0, this.simWidth, this.simHeight);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this._buildParticles();
    this.cnt = 0;
    this.lastDisplayIdx = 0;
  }

  capturePNG() {
    this._renderDisplay();
    return this.canvas.toDataURL('image/png');
  }

  getStats() {
    return {
      mode: '2d',
      fps: this.fps,
      agents: this.numAgents,
      width: this.simWidth,
      height: this.simHeight,
      quality: this.resolvedQuality,
      frame: this.cnt,
      running: this.running,
    };
  }

  dispose() {
    this.disposed = true;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    if (!this.gl) return;
    const gl = this.gl;
    this._disposeTexturesAndFBOs();
    this.buffers?.forEach((b) => gl.deleteBuffer(b));
    this.vaos?.forEach((v) => gl.deleteVertexArray(v));
    if (this.quadVBO) gl.deleteBuffer(this.quadVBO);
    if (this.quadEBO) gl.deleteBuffer(this.quadEBO);
    if (this.quadVAO) gl.deleteVertexArray(this.quadVAO);
    [this.updateProg, this.renderProg, this.stepperProg, this.displayProg]
      .forEach((pr) => pr && gl.deleteProgram(pr));
  }
}
