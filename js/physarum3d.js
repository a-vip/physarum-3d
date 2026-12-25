/**
 * Physarum3D — Pure WebGL2 3D Volumetric Slime-Mold Engine
 *
 * Zero dependencies, zero build step, full desktop + mobile + iframe compatibility.
 * Upgrades MaximilianKlein/physarum to a true G×G×G 3D volumetric simulation with:
 *   - Transform Feedback ping-pong agent update (10 floats/agent)
 *   - 3D tiled slice atlas (RGBA16F preferred, automatic RGBA8 fallback)
 *   - 5-sensor isotropic 3D sensing cone + classic 2D Slab parity mode
 *   - Multi-species ecosystems, nutrient chemotaxis, shuttle streaming, negative phototaxis
 *   - Real-time orbital volumetric raymarching with wet-surface gradient shading
 */

import {
  FULLSCREEN_VERT,
  PASSTHRU_FRAG,
  PARTICLE_UPDATE_VERT,
  PARTICLE_DEPOSIT_VERT,
  PARTICLE_DEPOSIT_FRAG,
  VOLUME_DIFFUSE_FRAG,
  VOLUME_RAYMARCH_FRAG,
  AGENT_OVERLAY_VERT,
  AGENT_OVERLAY_FRAG,
} from './shaders.js';
import { PRESETS, FOOD_LAYOUTS } from './presets.js';
import { OrbitCamera } from './camera.js';

const ATLAS_LAYOUTS = {
  64: { tilesX: 8, tilesY: 8 },   // 512 × 512
  96: { tilesX: 12, tilesY: 8 },  // 1152 × 768
  128: { tilesX: 16, tilesY: 8 }, // 2048 × 1024
};

const FLOATS_PER_AGENT = 10; // pos(3) + dir(3) + meta(4)
const BYTES_PER_AGENT = FLOATS_PER_AGENT * 4;
const MAX_FOOD_NODES = 16;

export function isMobileDevice() {
  if (typeof navigator === 'undefined') return false;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
    || (window.innerWidth <= 768 && ('ontouchstart' in window || navigator.maxTouchPoints > 0));
}

export class Physarum3D {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.mobile = isMobileDevice();
    this.transparentBg = Boolean(options.transparentBg);

    this.gridSize = normalizeGridSize(options.gridSize ?? (this.mobile ? 64 : 96));
    this.numAgents = Math.max(5000, Math.min(400000, Number(options.numAgents ?? (this.mobile ? 65000 : 150000))));
    this.raySteps = this.mobile ? 64 : 104;

    this.currentPresetId = options.preset && PRESETS[options.preset] ? options.preset : 'plasmodium';
    this.params = { ...PRESETS[this.currentPresetId].params };
    if (options.theme !== undefined) {
      this.params.palette = Number(options.theme);
    }

    this.camera = new OrbitCamera();
    if (options.autoRotate !== undefined) {
      this.camera.autoRotate = Boolean(options.autoRotate);
    }

    this.foodNodes = [];
    this.foodUniformArray = new Float32Array(MAX_FOOD_NODES * 4);
    this.lightPos = [0.5, 0.5, 0.5];

    this.running = true;
    this.manualStepQueued = false;
    this.totalTime = 0;
    this.frameCount = 0;
    this.fps = 0;
    this._fpsAccum = 0;
    this._fpsFrames = 0;
    this._lastTs = 0;
    this._rafId = 0;
    this._pingPong = 0;
    this._volIdx = 0;
    this.isDragging = false;
    this.contextLost = false;
    this.useFloatVolume = false;
    this.onStats = options.onStats || null;

    this._initGL();
    if (this.gl) {
      this._buildPrograms();
      this._buildVolumeBuffers();
      this._buildAgentBuffers(PRESETS[this.currentPresetId].spawnPattern);
      this.setFoodLayout(PRESETS[this.currentPresetId].foodLayout);
      this.camera.reset(this.params.boundaryMode);
      this.resize();
      this._bindContextEvents();
      this._lastTs = performance.now();
      this._loop(this._lastTs);
    }
  }

  _initGL() {
    const gl = this.canvas.getContext('webgl2', {
      antialias: false,
      alpha: this.transparentBg,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true, // enables clean PNG screenshots
      powerPreference: 'high-performance',
    });

    if (!gl) {
      this.gl = null;
      this.error = 'WebGL2 is not supported on this browser or device.';
      return;
    }

    this.gl = gl;
    // Detect renderable float/half-float textures by actually testing an FBO
    const extFloat = gl.getExtension('EXT_color_buffer_float');
    const extHalf = gl.getExtension('EXT_color_buffer_half_float');
    this.useFloatVolume = Boolean(extFloat || extHalf) && this._testHalfFloatFBO();
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  _testHalfFloatFBO() {
    const gl = this.gl;
    const tex = gl.createTexture();
    const fb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.deleteFramebuffer(fb);
    gl.deleteTexture(tex);
    return ok;
  }

  _compileShader(type, src, label) {
    const gl = this.gl;
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s);
      console.error(`[Physarum3D] Shader compile error (${label}):`, log);
      throw new Error(`Shader ${label} failed: ${log}`);
    }
    return s;
  }

  _createProgram(vsSrc, fsSrc, label, tfVaryings = null) {
    const gl = this.gl;
    const vs = this._compileShader(gl.VERTEX_SHADER, vsSrc, `${label}.vert`);
    const fs = this._compileShader(gl.FRAGMENT_SHADER, fsSrc, `${label}.frag`);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    if (tfVaryings) {
      gl.transformFeedbackVaryings(prog, tfVaryings, gl.INTERLEAVED_ATTRIBS);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      console.error(`[Physarum3D] Program link error (${label}):`, log);
      throw new Error(`Program ${label} failed: ${log}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return prog;
  }

  _getUniforms(prog, names) {
    const gl = this.gl;
    const out = {};
    for (const n of names) {
      out[n] = gl.getUniformLocation(prog, n);
    }
    return out;
  }

  _buildPrograms() {
    this.updateProg = this._createProgram(
      PARTICLE_UPDATE_VERT,
      PASSTHRU_FRAG,
      'particleUpdate',
      ['v_Position', 'v_Direction', 'v_Meta']
    );
    this.uUpdate = this._getUniforms(this.updateProg, [
      'u_Volume', 'u_GridSize', 'u_Tiles',
      'u_TimeDelta', 'u_TotalTime', 'u_MoveSpeed',
      'u_SensorOffsetDst', 'u_SensorSize', 'u_SensorAngleRad',
      'u_TurnSpeed', 'u_SteerRandomness',
      'u_BoundaryMode', 'u_NumSpecies', 'u_CrossSpeciesWeight', 'u_Chemorepulsion',
      'u_FoodAttraction', 'u_OscillationAmp', 'u_OscillationFreq',
      'u_LightEnabled', 'u_LightPos', 'u_LightRadius', 'u_LightStrength',
    ]);

    this.depositProg = this._createProgram(PARTICLE_DEPOSIT_VERT, PARTICLE_DEPOSIT_FRAG, 'particleDeposit');
    this.uDeposit = this._getUniforms(this.depositProg, [
      'u_GridSize', 'u_Tiles', 'u_BoundaryMode', 'u_NumSpecies',
      'u_DepositWeight', 'u_OscillationAmp',
    ]);

    this.diffuseProg = this._createProgram(FULLSCREEN_VERT, VOLUME_DIFFUSE_FRAG, 'volumeDiffuse');
    this.uDiffuse = this._getUniforms(this.diffuseProg, [
      'u_PrevVolume', 'u_GridSize', 'u_Tiles', 'u_BoundaryMode',
      'u_TimeDelta', 'u_DiffuseRate', 'u_DecayRate', 'u_MinDecaySub',
      'u_NumFoodNodes', 'u_FoodNodes', 'u_FoodDiffusion', 'u_FoodDecay',
      'u_LightEnabled', 'u_LightPos', 'u_LightRadius', 'u_LightStrength',
    ]);

    this.raymarchProg = this._createProgram(FULLSCREEN_VERT, VOLUME_RAYMARCH_FRAG, 'volumeRaymarch');
    this.uRaymarch = this._getUniforms(this.raymarchProg, [
      'u_Volume', 'u_GridSize', 'u_Tiles', 'u_BoundaryMode',
      'u_Resolution', 'u_CamPos', 'u_CamBasis', 'u_FovTan', 'u_Time',
      'u_RaySteps', 'u_Exposure', 'u_DensityScale', 'u_CutawayZ',
      'u_Palette', 'u_SurfaceShading', 'u_ShowBounds', 'u_TransparentBg', 'u_ShowFood',
      'u_NumFoodNodes', 'u_FoodNodes',
      'u_LightEnabled', 'u_LightPos', 'u_LightRadius',
    ]);

    this.overlayProg = this._createProgram(AGENT_OVERLAY_VERT, AGENT_OVERLAY_FRAG, 'agentOverlay');
    this.uOverlay = this._getUniforms(this.overlayProg, [
      'u_CamPos', 'u_CamBasis', 'u_FovTan', 'u_Aspect',
      'u_BoundaryMode', 'u_NumSpecies', 'u_Palette', 'u_CutawayZ',
    ]);

    this.emptyVAO = this.gl.createVertexArray();
  }

  _disposeVolumeBuffers() {
    const gl = this.gl;
    if (this.volumeTex) {
      for (const t of this.volumeTex) gl.deleteTexture(t);
    }
    if (this.volumeFBO) {
      for (const f of this.volumeFBO) gl.deleteFramebuffer(f);
    }
    this.volumeTex = [];
    this.volumeFBO = [];
  }

  _buildVolumeBuffers() {
    const gl = this.gl;
    this._disposeVolumeBuffers();

    const layout = ATLAS_LAYOUTS[this.gridSize] || ATLAS_LAYOUTS[96];
    this.tilesX = layout.tilesX;
    this.tilesY = layout.tilesY;
    this.atlasWidth = this.gridSize * this.tilesX;
    this.atlasHeight = this.gridSize * this.tilesY;

    const internalFormat = this.useFloatVolume ? gl.RGBA16F : gl.RGBA8;
    const type = this.useFloatVolume ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;

    this.volumeTex = [gl.createTexture(), gl.createTexture()];
    this.volumeFBO = [gl.createFramebuffer(), gl.createFramebuffer()];

    for (let i = 0; i < 2; i++) {
      gl.bindTexture(gl.TEXTURE_2D, this.volumeTex[i]);
      gl.texImage2D(
        gl.TEXTURE_2D, 0, internalFormat,
        this.atlasWidth, this.atlasHeight, 0,
        gl.RGBA, type, null
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.volumeFBO[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.volumeTex[i], 0);
      gl.viewport(0, 0, this.atlasWidth, this.atlasHeight);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this._volIdx = 0;
  }

  _disposeAgentBuffers() {
    const gl = this.gl;
    if (this.agentBuffers) {
      for (const b of this.agentBuffers) gl.deleteBuffer(b);
    }
    if (this.agentVAOs) {
      for (const v of this.agentVAOs) gl.deleteVertexArray(v);
    }
    this.agentBuffers = [];
    this.agentVAOs = [];
  }

  _generateInitialAgents(spawnPattern = 'sphere') {
    const n = this.numAgents;
    const data = new Float32Array(n * FLOATS_PER_AGENT);
    const numSpecies = Math.max(1, Math.min(3, Math.round(this.params.numSpecies || 1)));

    for (let i = 0; i < n; i++) {
      const o = i * FLOATS_PER_AGENT;
      let px = 0.5, py = 0.5, pz = 0.5;
      let dx = 0, dy = 0, dz = 0;

      if (spawnPattern === 'cube') {
        px = 0.04 + Math.random() * 0.92;
        py = 0.04 + Math.random() * 0.92;
        pz = 0.04 + Math.random() * 0.92;
        // Inward bias matching MaximilianKlein/physarum
        dx = -(px - 0.5) + (Math.random() - 0.5) * 0.3;
        dy = -(py - 0.5) + (Math.random() - 0.5) * 0.3;
        dz = -(pz - 0.5) + (Math.random() - 0.5) * 0.3;
      } else if (spawnPattern === 'center') {
        const r = Math.cbrt(Math.random()) * 0.14;
        const dir = randomUnitVec3();
        px = 0.5 + dir[0] * r;
        py = 0.5 + dir[1] * r;
        pz = 0.5 + dir[2] * r;
        dx = dir[0];
        dy = dir[1];
        dz = dir[2];
      } else if (spawnPattern === 'slab') {
        px = 0.05 + Math.random() * 0.9;
        py = 0.05 + Math.random() * 0.9;
        pz = 0.5;
        // Inward pointing direction matching Klein's index.js
        dx = -(px - 0.5);
        dy = -(py - 0.5);
        dz = 0;
      } else {
        // Default: biological sphere swarm oriented gently inward
        const r = Math.cbrt(Math.random()) * 0.42;
        const pDir = randomUnitVec3();
        px = 0.5 + pDir[0] * r;
        py = 0.5 + pDir[1] * r;
        pz = 0.5 + pDir[2] * r;
        const tang = randomUnitVec3();
        dx = -pDir[0] * 0.72 + tang[0] * 0.45;
        dy = -pDir[1] * 0.72 + tang[1] * 0.45;
        dz = -pDir[2] * 0.72 + tang[2] * 0.45;
      }

      const len = Math.hypot(dx, dy, dz) || 1;
      data[o + 0] = px;
      data[o + 1] = py;
      data[o + 2] = pz;
      data[o + 3] = dx / len;
      data[o + 4] = dy / len;
      data[o + 5] = dz / len;
      data[o + 6] = numSpecies > 1 ? (i % numSpecies) : 0; // speciesIndex
      data[o + 7] = Math.random();                         // oscillator phase
      data[o + 8] = 0.6 + Math.random() * 0.4;             // energy
      data[o + 9] = Math.random();                         // persistent seed
    }
    return data;
  }

  _buildAgentBuffers(spawnPattern = 'sphere') {
    const gl = this.gl;
    this._disposeAgentBuffers();

    const data = this._generateInitialAgents(spawnPattern);
    this.agentBuffers = [gl.createBuffer(), gl.createBuffer()];
    this.agentVAOs = [gl.createVertexArray(), gl.createVertexArray()];

    for (let i = 0; i < 2; i++) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.agentBuffers[i]);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

      gl.bindVertexArray(this.agentVAOs[i]);
      // location 0: vec3 i_Position
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, BYTES_PER_AGENT, 0);
      // location 1: vec3 i_Direction
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, BYTES_PER_AGENT, 12);
      // location 2: vec4 i_Meta
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, BYTES_PER_AGENT, 24);
    }

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    this._pingPong = 0;
  }

  _clearVolume() {
    const gl = this.gl;
    for (let i = 0; i < 2; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.volumeFBO[i]);
      gl.viewport(0, 0, this.atlasWidth, this.atlasHeight);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this._volIdx = 0;
  }

  _syncFoodUniform() {
    this.foodUniformArray.fill(0);
    const count = Math.min(MAX_FOOD_NODES, this.foodNodes.length);
    for (let i = 0; i < count; i++) {
      const n = this.foodNodes[i];
      this.foodUniformArray[i * 4 + 0] = n.x;
      this.foodUniformArray[i * 4 + 1] = n.y;
      this.foodUniformArray[i * 4 + 2] = n.z;
      this.foodUniformArray[i * 4 + 3] = n.r;
    }
    return count;
  }

  _stepSimulation(dt) {
    const gl = this.gl;
    const readAgent = this._pingPong;
    const writeAgent = 1 - readAgent;
    const readVol = this._volIdx;
    const writeVol = 1 - readVol;

    const foodCount = this._syncFoodUniform();
    const p = this.params;
    const activePalette = p.steckMode ? 1 : p.palette;
    void activePalette;

    // -------------------------------------------------------------
    // PASS 1: Transform Feedback agent sensing + steering + movement
    // -------------------------------------------------------------
    gl.useProgram(this.updateProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.volumeTex[readVol]);
    gl.uniform1i(this.uUpdate.u_Volume, 0);
    gl.uniform1i(this.uUpdate.u_GridSize, this.gridSize);
    gl.uniform2i(this.uUpdate.u_Tiles, this.tilesX, this.tilesY);

    gl.uniform1f(this.uUpdate.u_TimeDelta, dt);
    gl.uniform1f(this.uUpdate.u_TotalTime, this.totalTime);
    gl.uniform1f(this.uUpdate.u_MoveSpeed, p.moveSpeed);
    gl.uniform1f(this.uUpdate.u_SensorOffsetDst, p.sensorOffsetDst);
    gl.uniform1i(this.uUpdate.u_SensorSize, Math.round(p.sensorSize));
    gl.uniform1f(this.uUpdate.u_SensorAngleRad, p.sensorAngleRad);
    gl.uniform1f(this.uUpdate.u_TurnSpeed, p.turnSpeed);
    gl.uniform1f(this.uUpdate.u_SteerRandomness, p.steerRandomness);

    gl.uniform1i(this.uUpdate.u_BoundaryMode, Math.round(p.boundaryMode));
    gl.uniform1i(this.uUpdate.u_NumSpecies, Math.round(p.numSpecies));
    gl.uniform1f(this.uUpdate.u_CrossSpeciesWeight, p.crossSpeciesWeight);
    gl.uniform1f(this.uUpdate.u_Chemorepulsion, p.chemorepulsion ? 1.0 : 0.0);

    gl.uniform1f(this.uUpdate.u_FoodAttraction, p.foodAttraction);
    gl.uniform1f(this.uUpdate.u_OscillationAmp, p.oscillationAmp);
    gl.uniform1f(this.uUpdate.u_OscillationFreq, p.oscillationFreq);

    gl.uniform1f(this.uUpdate.u_LightEnabled, p.lightEnabled ? 1.0 : 0.0);
    gl.uniform3f(this.uUpdate.u_LightPos, this.lightPos[0], this.lightPos[1], this.lightPos[2]);
    gl.uniform1f(this.uUpdate.u_LightRadius, p.lightRadius);
    gl.uniform1f(this.uUpdate.u_LightStrength, p.lightStrength);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(this.agentVAOs[readAgent]);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.agentBuffers[writeAgent]);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, this.numAgents);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    // -------------------------------------------------------------
    // PASS 2: Deposit updated agents into readVol atlas (additive)
    // -------------------------------------------------------------
    // Calibrated, frame-rate-independent deposit scaling across resolutions, agent counts, and 2D Slab mode
    const baseScale = (p.boundaryMode === 3) ? (0.012 / (this.gridSize / 96)) : 0.085;
    const densityFactor = (150000 / Math.max(10000, this.numAgents)) * Math.pow(this.gridSize / 96, p.boundaryMode === 3 ? 1.5 : 2.2);
    const depositScaled = p.depositWeight * baseScale * (dt * 60.0) * Math.min(3.0, Math.max(0.2, densityFactor));

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.volumeFBO[readVol]);
    gl.viewport(0, 0, this.atlasWidth, this.atlasHeight);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.depositProg);
    gl.uniform1i(this.uDeposit.u_GridSize, this.gridSize);
    gl.uniform2i(this.uDeposit.u_Tiles, this.tilesX, this.tilesY);
    gl.uniform1i(this.uDeposit.u_BoundaryMode, Math.round(p.boundaryMode));
    gl.uniform1i(this.uDeposit.u_NumSpecies, Math.round(p.numSpecies));
    gl.uniform1f(this.uDeposit.u_DepositWeight, depositScaled);
    gl.uniform1f(this.uDeposit.u_OscillationAmp, p.oscillationAmp);

    gl.bindVertexArray(this.agentVAOs[writeAgent]);
    gl.drawArrays(gl.POINTS, 0, this.numAgents);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);

    // -------------------------------------------------------------
    // PASS 3: 3D Fickian Diffusion + Decay + Nutrient field update
    // -------------------------------------------------------------
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.volumeFBO[writeVol]);
    gl.viewport(0, 0, this.atlasWidth, this.atlasHeight);
    gl.useProgram(this.diffuseProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.volumeTex[readVol]);
    gl.uniform1i(this.uDiffuse.u_PrevVolume, 0);
    gl.uniform1i(this.uDiffuse.u_GridSize, this.gridSize);
    gl.uniform2i(this.uDiffuse.u_Tiles, this.tilesX, this.tilesY);
    gl.uniform1i(this.uDiffuse.u_BoundaryMode, Math.round(p.boundaryMode));

    gl.uniform1f(this.uDiffuse.u_TimeDelta, dt);
    gl.uniform1f(this.uDiffuse.u_DiffuseRate, p.diffuseRate);
    gl.uniform1f(this.uDiffuse.u_DecayRate, p.decayRate);
    // Tiny linear subtraction guarantees RGBA8 converges to pure zero with zero ghost trails
    gl.uniform1f(this.uDiffuse.u_MinDecaySub, this.useFloatVolume ? 0.0001 : (1.15 / 255.0));

    gl.uniform1i(this.uDiffuse.u_NumFoodNodes, foodCount);
    gl.uniform4fv(this.uDiffuse.u_FoodNodes, this.foodUniformArray);
    gl.uniform1f(this.uDiffuse.u_FoodDiffusion, p.foodDiffusion);
    gl.uniform1f(this.uDiffuse.u_FoodDecay, p.foodDecay);

    gl.uniform1f(this.uDiffuse.u_LightEnabled, p.lightEnabled ? 1.0 : 0.0);
    gl.uniform3f(this.uDiffuse.u_LightPos, this.lightPos[0], this.lightPos[1], this.lightPos[2]);
    gl.uniform1f(this.uDiffuse.u_LightRadius, p.lightRadius);
    gl.uniform1f(this.uDiffuse.u_LightStrength, p.lightStrength);

    gl.bindVertexArray(this.emptyVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this._pingPong = writeAgent;
    this._volIdx = writeVol;
    this.totalTime += dt;
    this.frameCount++;
  }

  _renderFrame() {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const p = this.params;
    const foodCount = this._syncFoodUniform();
    const paletteId = p.steckMode ? 1 : Math.round(p.palette);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    if (this.transparentBg) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    gl.useProgram(this.raymarchProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.volumeTex[this._volIdx]);
    gl.uniform1i(this.uRaymarch.u_Volume, 0);
    gl.uniform1i(this.uRaymarch.u_GridSize, this.gridSize);
    gl.uniform2i(this.uRaymarch.u_Tiles, this.tilesX, this.tilesY);
    gl.uniform1i(this.uRaymarch.u_BoundaryMode, Math.round(p.boundaryMode));

    gl.uniform2f(this.uRaymarch.u_Resolution, w, h);
    gl.uniform3fv(this.uRaymarch.u_CamPos, this.camera.position);
    gl.uniformMatrix3fv(this.uRaymarch.u_CamBasis, false, this.camera.basis);
    gl.uniform1f(this.uRaymarch.u_FovTan, this.camera.fovTan);
    gl.uniform1f(this.uRaymarch.u_Time, this.totalTime);

    gl.uniform1i(this.uRaymarch.u_RaySteps, this.raySteps);
    gl.uniform1f(this.uRaymarch.u_Exposure, p.exposure);
    gl.uniform1f(this.uRaymarch.u_DensityScale, p.densityScale);
    gl.uniform1f(this.uRaymarch.u_CutawayZ, p.cutawayZ);
    gl.uniform1i(this.uRaymarch.u_Palette, paletteId);
    gl.uniform1f(this.uRaymarch.u_SurfaceShading, p.surfaceShading);
    gl.uniform1f(this.uRaymarch.u_ShowBounds, p.showBounds ? 1.0 : 0.0);
    gl.uniform1f(this.uRaymarch.u_TransparentBg, this.transparentBg ? 1.0 : 0.0);
    gl.uniform1f(this.uRaymarch.u_ShowFood, p.showFood ? 1.0 : 0.0);

    gl.uniform1i(this.uRaymarch.u_NumFoodNodes, foodCount);
    gl.uniform4fv(this.uRaymarch.u_FoodNodes, this.foodUniformArray);

    gl.uniform1f(this.uRaymarch.u_LightEnabled, p.lightEnabled ? 1.0 : 0.0);
    gl.uniform3f(this.uRaymarch.u_LightPos, this.lightPos[0], this.lightPos[1], this.lightPos[2]);
    gl.uniform1f(this.uRaymarch.u_LightRadius, p.lightRadius);

    gl.bindVertexArray(this.emptyVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindTexture(gl.TEXTURE_2D, null);

    // Optional live agent point-cloud overlay
    if (p.showAgents) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.useProgram(this.overlayProg);
      gl.uniform3fv(this.uOverlay.u_CamPos, this.camera.position);
      gl.uniformMatrix3fv(this.uOverlay.u_CamBasis, false, this.camera.basis);
      gl.uniform1f(this.uOverlay.u_FovTan, this.camera.fovTan);
      gl.uniform1f(this.uOverlay.u_Aspect, w / Math.max(1, h));
      gl.uniform1i(this.uOverlay.u_BoundaryMode, Math.round(p.boundaryMode));
      gl.uniform1i(this.uOverlay.u_NumSpecies, Math.round(p.numSpecies));
      gl.uniform1i(this.uOverlay.u_Palette, paletteId);
      gl.uniform1f(this.uOverlay.u_CutawayZ, p.cutawayZ);

      gl.bindVertexArray(this.agentVAOs[this._pingPong]);
      const drawCount = Math.min(this.numAgents, this.mobile ? 18000 : 45000);
      gl.drawArrays(gl.POINTS, 0, drawCount);
      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);
    }
  }

  _loop(ts) {
    if (!this.gl || this.disposed) return;
    this._rafId = requestAnimationFrame((t) => this._loop(t));
    if (this.contextLost) return;

    const rawDt = Math.max(0.001, Math.min(0.05, (ts - this._lastTs) / 1000));
    this._lastTs = ts;

    this._fpsAccum += rawDt;
    this._fpsFrames++;
    if (this._fpsAccum >= 0.45) {
      this.fps = Math.round(this._fpsFrames / this._fpsAccum);
      this._fpsAccum = 0;
      this._fpsFrames = 0;
      if (this.onStats) this.onStats(this.getStats());
    }

    this.camera.update(rawDt, this.isDragging);

    if (this.running || this.manualStepQueued) {
      const simDt = Math.min(0.025, Math.max(1 / 90, rawDt));
      this._stepSimulation(simDt);
      this.manualStepQueued = false;
    }

    this._renderFrame();
  }

  _bindContextEvents() {
    this._onLost = (e) => {
      e.preventDefault();
      this.contextLost = true;
    };
    this._onRestored = () => {
      this.contextLost = false;
      this._buildPrograms();
      this._buildVolumeBuffers();
      this._buildAgentBuffers(PRESETS[this.currentPresetId]?.spawnPattern || 'sphere');
    };
    this.canvas.addEventListener('webglcontextlost', this._onLost);
    this.canvas.addEventListener('webglcontextrestored', this._onRestored);
  }

  // =========================================================================
  // Public Control API
  // =========================================================================

  resize() {
    if (!this.gl) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, this.mobile ? 1.5 : 2.0);
    // Keep raymarch fragment cost snappy on huge retina displays
    const maxW = this.mobile ? 900 : 1920;
    const maxH = this.mobile ? 1200 : 1200;
    let w = Math.max(2, Math.floor(rect.width * dpr));
    let h = Math.max(2, Math.floor(rect.height * dpr));
    const scale = Math.min(1, maxW / w, maxH / h);
    w = Math.max(2, Math.floor(w * scale));
    h = Math.max(2, Math.floor(h * scale));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  start() {
    this.running = true;
  }

  pause() {
    this.running = false;
  }

  togglePlay() {
    this.running = !this.running;
    return this.running;
  }

  step() {
    this.running = false;
    this.manualStepQueued = true;
  }

  reset(spawnPattern) {
    if (!this.gl) return;
    const pat = spawnPattern || (this.params.boundaryMode === 3 ? 'slab' : PRESETS[this.currentPresetId]?.spawnPattern || 'sphere');
    this._clearVolume();
    this._buildAgentBuffers(pat);
    this.frameCount = 0;
  }

  applyPreset(id) {
    const preset = PRESETS[id];
    if (!preset || !this.gl) return false;
    this.currentPresetId = id;
    const prevSpecies = this.params.numSpecies;
    const prevBoundary = this.params.boundaryMode;
    this.params = { ...this.params, ...preset.params };
    this.setFoodLayout(preset.foodLayout);
    if (prevBoundary !== this.params.boundaryMode) {
      this.camera.reset(this.params.boundaryMode);
    }
    this._clearVolume();
    this._buildAgentBuffers(preset.spawnPattern);
    if (prevSpecies !== this.params.numSpecies) {
      // already rebuilt above with new numSpecies
    }
    this.frameCount = 0;
    return true;
  }

  setParam(key, value) {
    if (!(key in this.params)) return;
    const prev = this.params[key];
    this.params[key] = value;

    if (key === 'numSpecies' && Math.round(prev) !== Math.round(value)) {
      this.reset(this.params.boundaryMode === 3 ? 'slab' : 'sphere');
    } else if (key === 'boundaryMode' && Math.round(prev) !== Math.round(value)) {
      this.camera.reset(value);
      this.reset(value === 3 ? 'slab' : 'sphere');
    }
  }

  setResolution(newGridSize) {
    const g = normalizeGridSize(newGridSize);
    if (!this.gl || g === this.gridSize) return;
    this.gridSize = g;
    this._buildVolumeBuffers();
    this._buildAgentBuffers(this.params.boundaryMode === 3 ? 'slab' : PRESETS[this.currentPresetId]?.spawnPattern || 'sphere');
  }

  setAgentCount(count) {
    const n = Math.max(5000, Math.min(400000, Math.round(Number(count) || 100000)));
    if (!this.gl || n === this.numAgents) return;
    this.numAgents = n;
    this._buildAgentBuffers(this.params.boundaryMode === 3 ? 'slab' : PRESETS[this.currentPresetId]?.spawnPattern || 'sphere');
  }

  setFoodLayout(layoutName) {
    const src = FOOD_LAYOUTS[layoutName] || [];
    this.foodNodes = src.map((n) => ({ x: n.x, y: n.y, z: n.z, r: n.r }));
  }

  addFoodNode(x, y, z, r = 0.048) {
    if (this.foodNodes.length >= MAX_FOOD_NODES) {
      this.foodNodes.shift();
    }
    this.foodNodes.push({ x, y, z, r });
    this.params.showFood = 1;
    if (this.params.foodAttraction < 0.6) {
      this.params.foodAttraction = 2.0;
    }
  }

  clearFoodNodes() {
    this.foodNodes = [];
  }

  setLightPos(x, y, z) {
    this.lightPos[0] = x;
    this.lightPos[1] = y;
    this.lightPos[2] = z;
    this.params.lightEnabled = 1;
  }

  capturePNG() {
    this._renderFrame();
    return this.canvas.toDataURL('image/png');
  }

  getStats() {
    return {
      fps: this.fps,
      agents: this.numAgents,
      gridSize: this.gridSize,
      voxels: this.gridSize * this.gridSize * this.gridSize,
      precision: this.useFloatVolume ? 'RGBA16F' : 'RGBA8',
      foodNodes: this.foodNodes.length,
      frame: this.frameCount,
      running: this.running,
    };
  }

  dispose() {
    this.disposed = true;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    if (!this.gl) return;
    const gl = this.gl;
    if (this._onLost) this.canvas.removeEventListener('webglcontextlost', this._onLost);
    if (this._onRestored) this.canvas.removeEventListener('webglcontextrestored', this._onRestored);
    this._disposeVolumeBuffers();
    this._disposeAgentBuffers();
    if (this.emptyVAO) gl.deleteVertexArray(this.emptyVAO);
    [this.updateProg, this.depositProg, this.diffuseProg, this.raymarchProg, this.overlayProg]
      .forEach((pr) => pr && gl.deleteProgram(pr));
  }
}

function normalizeGridSize(val) {
  const n = Number(val);
  if (n <= 64) return 64;
  if (n >= 128) return 128;
  return 96;
}

function randomUnitVec3() {
  const u = Math.random() * 2 - 1;
  const phi = Math.random() * Math.PI * 2;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  return [s * Math.cos(phi), s * Math.sin(phi), u];
}
