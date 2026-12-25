/**
 * Physarum3D — Direct 3D Lift of MaximilianKlein/physarum
 *
 * Uses:
 *   - 3D RGBA8 tiled volume atlas (128³ desktop / 96³ mobile / 64³ fast)
 *   - gl.blendEquation(gl.MAX) full 1.0 deposit (matches Klein brightness exactly!)
 *   - Exact Klein linear diffusion (diffuseRate=3.0 -> 30%) & decay (-0.024/frame)
 *   - Dual-layer crisp rendering:
 *       1. Subtle translucent volumetric trail aura + wireframe/bio-dome + food/UV orbs
 *       2. Full-resolution instanced 3D filament streaks (gl.LINES, all agents!)
 */

import {
  FULLSCREEN_VERT,
  PASSTHRU_FRAG,
  PARTICLE_UPDATE_VERT,
  PARTICLE_DEPOSIT_VERT,
  PARTICLE_DEPOSIT_FRAG,
  VOLUME_DIFFUSE_FRAG,
  VOLUME_RAYMARCH_FRAG,
  FILAMENT_RENDER_VERT,
  FILAMENT_RENDER_FRAG,
} from './shaders.js';
import { PRESETS, FOOD_LAYOUTS } from './presets.js';
import { OrbitCamera } from './camera.js';

const ATLAS_LAYOUTS = {
  64: { tilesX: 8, tilesY: 8 },   // 512 × 512
  96: { tilesX: 12, tilesY: 8 },  // 1152 × 768
  128: { tilesX: 16, tilesY: 8 }, // 2048 × 1024
};

// 13 floats = 52 bytes per agent: pos(3) + prevPos(3) + vel(3) + meta(4)
const FLOATS_PER_AGENT = 13;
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

    this.gridSize = normalizeGridSize(options.gridSize ?? (this.mobile ? 96 : 128));
    this.numAgents = Math.max(5000, Math.min(350000, Number(options.numAgents ?? (this.mobile ? 75000 : 160000))));
    this.raySteps = this.mobile ? 40 : 56;

    this.currentPresetId = options.preset && PRESETS[options.preset] ? options.preset : 'klein3d';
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
      antialias: true,
      alpha: this.transparentBg,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      this.gl = null;
      this.error = 'WebGL2 is not supported on this browser or device.';
      return;
    }
    this.gl = gl;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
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
    const out = {};
    for (const n of names) out[n] = this.gl.getUniformLocation(prog, n);
    return out;
  }

  _buildPrograms() {
    this.updateProg = this._createProgram(
      PARTICLE_UPDATE_VERT,
      PASSTHRU_FRAG,
      'particleUpdate',
      ['v_Position', 'v_PrevPosition', 'v_Velocity', 'v_Meta']
    );
    this.uUpdate = this._getUniforms(this.updateProg, [
      'u_Volume', 'u_GridSize', 'u_Tiles',
      'u_TimeDelta', 'u_TotalTime', 'u_MoveSpeed',
      'u_SensorOffsetDst', 'u_SensorSize', 'u_SensorAngleRad',
      'u_TurnAngleRad', 'u_SteerRandomness',
      'u_BoundaryMode', 'u_NumSpecies', 'u_CrossSpeciesWeight', 'u_Chemorepulsion',
      'u_FoodAttraction', 'u_OscillationAmp', 'u_OscillationFreq',
      'u_LightEnabled', 'u_LightPos', 'u_LightRadius', 'u_LightStrength',
    ]);

    this.depositProg = this._createProgram(PARTICLE_DEPOSIT_VERT, PARTICLE_DEPOSIT_FRAG, 'particleDeposit');
    this.uDeposit = this._getUniforms(this.depositProg, ['u_GridSize', 'u_Tiles', 'u_NumSpecies']);

    this.diffuseProg = this._createProgram(FULLSCREEN_VERT, VOLUME_DIFFUSE_FRAG, 'volumeDiffuse');
    this.uDiffuse = this._getUniforms(this.diffuseProg, [
      'u_PrevVolume', 'u_GridSize', 'u_Tiles', 'u_BoundaryMode',
      'u_DiffuseRate', 'u_DecayRate',
      'u_NumFoodNodes', 'u_FoodNodes', 'u_FoodDiffusion', 'u_FoodDecay',
      'u_LightEnabled', 'u_LightPos', 'u_LightRadius', 'u_LightStrength',
    ]);

    this.raymarchProg = this._createProgram(FULLSCREEN_VERT, VOLUME_RAYMARCH_FRAG, 'volumeRaymarch');
    this.uRaymarch = this._getUniforms(this.raymarchProg, [
      'u_Volume', 'u_GridSize', 'u_Tiles', 'u_BoundaryMode',
      'u_Resolution', 'u_CamPos', 'u_CamBasis', 'u_FovTan', 'u_Time',
      'u_RaySteps', 'u_VolumeGlow', 'u_CutawayZ',
      'u_Palette', 'u_ShowBounds', 'u_TransparentBg', 'u_ShowFood',
      'u_NumFoodNodes', 'u_FoodNodes',
      'u_LightEnabled', 'u_LightPos', 'u_LightRadius',
    ]);

    this.filamentProg = this._createProgram(FILAMENT_RENDER_VERT, FILAMENT_RENDER_FRAG, 'filamentRender');
    this.uFilament = this._getUniforms(this.filamentProg, [
      'u_CamPos', 'u_CamBasis', 'u_FovTan', 'u_Aspect',
      'u_CutawayZ', 'u_StreakLength', 'u_FilamentBrightness',
      'u_NumSpecies', 'u_Palette',
    ]);

    this.emptyVAO = this.gl.createVertexArray();
  }

  _disposeVolumeBuffers() {
    const gl = this.gl;
    this.volumeTex?.forEach((t) => gl.deleteTexture(t));
    this.volumeFBO?.forEach((f) => gl.deleteFramebuffer(f));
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

    this.volumeTex = [gl.createTexture(), gl.createTexture()];
    this.volumeFBO = [gl.createFramebuffer(), gl.createFramebuffer()];

    for (let i = 0; i < 2; i++) {
      gl.bindTexture(gl.TEXTURE_2D, this.volumeTex[i]);
      gl.texImage2D(
        gl.TEXTURE_2D, 0, gl.RGBA,
        this.atlasWidth, this.atlasHeight, 0,
        gl.RGBA, gl.UNSIGNED_BYTE, null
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
    this.agentBuffers?.forEach((b) => gl.deleteBuffer(b));
    this.agentVAOs?.forEach((v) => gl.deleteVertexArray(v));
    this.filamentVAOs?.forEach((v) => gl.deleteVertexArray(v));
    this.agentBuffers = [];
    this.agentVAOs = [];
    this.filamentVAOs = [];
  }

  _generateInitialAgents(spawnPattern = 'cube') {
    const n = this.numAgents;
    const data = new Float32Array(n * FLOATS_PER_AGENT);
    const numSpecies = Math.max(1, Math.min(3, Math.round(this.params.numSpecies || 1)));
    const initStep = 0.30 / 60.0;

    for (let i = 0; i < n; i++) {
      const o = i * FLOATS_PER_AGENT;
      let px = 0.5, py = 0.5, pz = 0.5;
      let dx = 0, dy = 0, dz = 0;

      if (spawnPattern === 'center') {
        const r = Math.cbrt(Math.random()) * 0.16;
        const dir = randomUnitVec3();
        px = 0.5 + dir[0] * r;
        py = 0.5 + dir[1] * r;
        pz = 0.5 + dir[2] * r;
        dx = dir[0]; dy = dir[1]; dz = dir[2];
      } else if (spawnPattern === 'sphere') {
        const r = Math.cbrt(Math.random()) * 0.43;
        const pDir = randomUnitVec3();
        px = 0.5 + pDir[0] * r;
        py = 0.5 + pDir[1] * r;
        pz = 0.5 + pDir[2] * r;
        dx = -pDir[0]; dy = -pDir[1]; dz = -pDir[2];
      } else {
        px = Math.random();
        py = Math.random();
        pz = Math.random();
        dx = -(px - 0.5);
        dy = -(py - 0.5);
        dz = -(pz - 0.5);
      }

      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len; dy /= len; dz /= len;

      data[o + 0] = px;
      data[o + 1] = py;
      data[o + 2] = pz;
      data[o + 3] = px - dx * initStep;
      data[o + 4] = py - dy * initStep;
      data[o + 5] = pz - dz * initStep;
      data[o + 6] = dx;
      data[o + 7] = dy;
      data[o + 8] = dz;
      data[o + 9] = numSpecies > 1 ? (i % numSpecies) : 0;
      data[o + 10] = Math.random();
      data[o + 11] = 0.25;
      data[o + 12] = Math.random();
    }
    return data;
  }

  _buildAgentBuffers(spawnPattern = 'cube') {
    const gl = this.gl;
    this._disposeAgentBuffers();

    const data = this._generateInitialAgents(spawnPattern);
    this.agentBuffers = [gl.createBuffer(), gl.createBuffer()];
    this.agentVAOs = [gl.createVertexArray(), gl.createVertexArray()];
    this.filamentVAOs = [gl.createVertexArray(), gl.createVertexArray()];

    for (let i = 0; i < 2; i++) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.agentBuffers[i]);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

      gl.bindVertexArray(this.agentVAOs[i]);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, BYTES_PER_AGENT, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, BYTES_PER_AGENT, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 3, gl.FLOAT, false, BYTES_PER_AGENT, 24);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 4, gl.FLOAT, false, BYTES_PER_AGENT, 36);

      gl.bindVertexArray(this.filamentVAOs[i]);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, BYTES_PER_AGENT, 0);
      gl.vertexAttribDivisor(0, 1);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, BYTES_PER_AGENT, 12);
      gl.vertexAttribDivisor(1, 1);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 3, gl.FLOAT, false, BYTES_PER_AGENT, 24);
      gl.vertexAttribDivisor(2, 1);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 4, gl.FLOAT, false, BYTES_PER_AGENT, 36);
      gl.vertexAttribDivisor(3, 1);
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

  _stepSimulation() {
    const gl = this.gl;
    const readAgent = this._pingPong;
    const writeAgent = 1 - readAgent;
    const readVol = this._volIdx;
    const writeVol = 1 - readVol;
    const dt = 1.0 / 60.0;

    const foodCount = this._syncFoodUniform();
    const p = this.params;

    gl.disable(gl.BLEND);
    gl.colorMask(true, true, true, true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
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
    gl.uniform1f(this.uUpdate.u_TurnAngleRad, p.turnAngleRad);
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

    // DEPOSIT FULL 1.0 TRAIL VIA gl.MAX
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.volumeFBO[readVol]);
    gl.viewport(0, 0, this.atlasWidth, this.atlasHeight);
    gl.colorMask(true, true, true, false);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.depositProg);
    gl.uniform1i(this.uDeposit.u_GridSize, this.gridSize);
    gl.uniform2i(this.uDeposit.u_Tiles, this.tilesX, this.tilesY);
    gl.uniform1i(this.uDeposit.u_NumSpecies, Math.round(p.numSpecies));
    gl.bindVertexArray(this.agentVAOs[writeAgent]);
    gl.drawArrays(gl.POINTS, 0, this.numAgents);
    gl.bindVertexArray(null);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);
    gl.colorMask(true, true, true, true);

    // 3D DIFFUSE & LINEAR DECAY
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.volumeFBO[writeVol]);
    gl.viewport(0, 0, this.atlasWidth, this.atlasHeight);
    gl.useProgram(this.diffuseProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.volumeTex[readVol]);
    gl.uniform1i(this.uDiffuse.u_PrevVolume, 0);
    gl.uniform1i(this.uDiffuse.u_GridSize, this.gridSize);
    gl.uniform2i(this.uDiffuse.u_Tiles, this.tilesX, this.tilesY);
    gl.uniform1i(this.uDiffuse.u_BoundaryMode, Math.round(p.boundaryMode));
    gl.uniform1f(this.uDiffuse.u_DiffuseRate, p.diffuseRate);
    gl.uniform1f(this.uDiffuse.u_DecayRate, p.decayRate);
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

    // LAYER 1: Subtle Volumetric Aura + Bounds + Food/UV Orbs
    gl.disable(gl.BLEND);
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
    gl.uniform1f(this.uRaymarch.u_VolumeGlow, p.volumeGlow);
    gl.uniform1f(this.uRaymarch.u_CutawayZ, p.cutawayZ);
    gl.uniform1i(this.uRaymarch.u_Palette, paletteId);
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

    // LAYER 2: Crisp Full-Resolution Instanced 3D Filament Streaks
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.filamentProg);
    gl.uniform3fv(this.uFilament.u_CamPos, this.camera.position);
    gl.uniformMatrix3fv(this.uFilament.u_CamBasis, false, this.camera.basis);
    gl.uniform1f(this.uFilament.u_FovTan, this.camera.fovTan);
    gl.uniform1f(this.uFilament.u_Aspect, w / Math.max(1, h));
    gl.uniform1f(this.uFilament.u_CutawayZ, p.cutawayZ);
    gl.uniform1f(this.uFilament.u_StreakLength, p.streakLength);
    gl.uniform1f(this.uFilament.u_FilamentBrightness, p.filamentBrightness);
    gl.uniform1i(this.uFilament.u_NumSpecies, Math.round(p.numSpecies));
    gl.uniform1i(this.uFilament.u_Palette, paletteId);

    gl.bindVertexArray(this.filamentVAOs[this._pingPong]);
    gl.drawArraysInstanced(gl.LINES, 0, 2, this.numAgents);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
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
      this._stepSimulation();
      this.manualStepQueued = false;
    }

    this._renderFrame();
  }

  _bindContextEvents() {
    this._onLost = (e) => { e.preventDefault(); this.contextLost = true; };
    this._onRestored = () => {
      this.contextLost = false;
      this._buildPrograms();
      this._buildVolumeBuffers();
      this._buildAgentBuffers(PRESETS[this.currentPresetId]?.spawnPattern || 'cube');
    };
    this.canvas.addEventListener('webglcontextlost', this._onLost);
    this.canvas.addEventListener('webglcontextrestored', this._onRestored);
  }

  resize() {
    if (!this.gl) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, this.mobile ? 1.5 : 2.0);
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

  reset(spawnPattern) {
    if (!this.gl) return;
    const pat = spawnPattern || PRESETS[this.currentPresetId]?.spawnPattern || 'cube';
    this._clearVolume();
    this._buildAgentBuffers(pat);
    this.frameCount = 0;
  }

  applyPreset(id) {
    const preset = PRESETS[id];
    if (!preset || !this.gl) return false;
    this.currentPresetId = id;
    const prevBoundary = this.params.boundaryMode;
    this.params = { ...this.params, ...preset.params };
    this.setFoodLayout(preset.foodLayout);
    if (prevBoundary !== this.params.boundaryMode) {
      this.camera.reset(this.params.boundaryMode);
    }
    this._clearVolume();
    this._buildAgentBuffers(preset.spawnPattern);
    this.frameCount = 0;
    return true;
  }

  setParam(key, value) {
    if (!(key in this.params)) return;
    const prev = this.params[key];
    this.params[key] = value;
    if (key === 'numSpecies' && Math.round(prev) !== Math.round(value)) {
      this.reset();
    } else if (key === 'boundaryMode' && Math.round(prev) !== Math.round(value)) {
      this.camera.reset(value);
      this.reset(value === 2 ? 'sphere' : 'cube');
    }
  }

  setResolution(newGridSize) {
    const g = normalizeGridSize(newGridSize);
    if (!this.gl || g === this.gridSize) return;
    this.gridSize = g;
    this._buildVolumeBuffers();
    this._buildAgentBuffers(PRESETS[this.currentPresetId]?.spawnPattern || 'cube');
  }

  setAgentCount(count) {
    const n = Math.max(5000, Math.min(350000, Math.round(Number(count) || 160000)));
    if (!this.gl || n === this.numAgents) return;
    this.numAgents = n;
    this._buildAgentBuffers(PRESETS[this.currentPresetId]?.spawnPattern || 'cube');
  }

  setFoodLayout(layoutName) {
    const src = FOOD_LAYOUTS[layoutName] || [];
    this.foodNodes = src.map((n) => ({ x: n.x, y: n.y, z: n.z, r: n.r }));
  }

  addFoodNode(x, y, z, r = 0.045) {
    if (this.foodNodes.length >= MAX_FOOD_NODES) this.foodNodes.shift();
    this.foodNodes.push({ x, y, z, r });
    this.params.showFood = 1;
    if (this.params.foodAttraction < 0.12) {
      this.params.foodAttraction = 0.28;
    }
  }

  clearFoodNodes() { this.foodNodes = []; }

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
      mode: '3d',
      fps: this.fps,
      agents: this.numAgents,
      gridSize: this.gridSize,
      voxels: this.gridSize * this.gridSize * this.gridSize,
      precision: 'RGBA8+MAX',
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
    [this.updateProg, this.depositProg, this.diffuseProg, this.raymarchProg, this.filamentProg]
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
