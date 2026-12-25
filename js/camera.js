/**
 * Damped 3D Orbit Camera with full Desktop Mouse & Mobile Touch support.
 * Also supports raycasting screen pointers into normalized [0, 1]^3 volume space
 * for interactive 3D Food Node placement and UV Light dragging.
 */
export class OrbitCamera {
  constructor() {
    this.theta = 0.68;
    this.phi = 0.42;
    this.distance = 1.92;
    this.target = [0, 0, 0];

    this.tTheta = this.theta;
    this.tPhi = this.phi;
    this.tDistance = this.distance;
    this.tTarget = [0, 0, 0];

    this.minDistance = 0.15;
    this.maxDistance = 4.2;
    this.fovDeg = 42;
    this.fovTan = Math.tan((this.fovDeg * Math.PI) / 360);

    this.autoRotate = true;
    this.autoRotateSpeed = 0.18;

    // Reusable basis buffers
    this.position = new Float32Array(3);
    this.basis = new Float32Array(9); // columns: right, up, forward
    this._updateBasis();
  }

  setFov(deg) {
    this.fovDeg = clamp(Number(deg) || 42, 24, 90);
    this.fovTan = Math.tan((this.fovDeg * Math.PI) / 360);
  }

  setView(viewName) {
    if (viewName === 'inside') {
      this.tTheta = 0.45;
      this.tPhi = 0.18;
      this.tDistance = 0.36;
    } else if (viewName === 'front') {
      this.tTheta = 0.0;
      this.tPhi = 0.0;
      this.tDistance = 1.72;
    } else if (viewName === 'top') {
      this.tTheta = 0.0;
      this.tPhi = 1.44;
      this.tDistance = 1.82;
    } else {
      // 'iso'
      this.tTheta = 0.68;
      this.tPhi = 0.42;
      this.tDistance = 1.92;
    }
    this.tTarget = [0, 0, 0];
  }

  reset(presetBoundaryMode = 2) {
    if (presetBoundaryMode === 3) {
      // Top-down / slight tilt view for Classic 2D Slab
      this.tTheta = 0.0;
      this.tPhi = 0.0;
      this.tDistance = 1.55;
    } else {
      this.tTheta = 0.68;
      this.tPhi = 0.42;
      this.tDistance = 1.92;
    }
    this.tTarget = [0, 0, 0];
  }

  orbit(dx, dy) {
    this.tTheta -= dx * 0.0075;
    this.tPhi = Math.max(-1.48, Math.min(1.48, this.tPhi + dy * 0.0075));
  }

  pan(dx, dy) {
    const scale = this.distance * 0.0014;
    const rx = this.basis[0], ry = this.basis[1], rz = this.basis[2];
    const ux = this.basis[3], uy = this.basis[4], uz = this.basis[5];
    this.tTarget[0] = clamp(this.tTarget[0] - (rx * dx - ux * dy) * scale, -0.5, 0.5);
    this.tTarget[1] = clamp(this.tTarget[1] - (ry * dx - uy * dy) * scale, -0.5, 0.5);
    this.tTarget[2] = clamp(this.tTarget[2] - (rz * dx - uz * dy) * scale, -0.5, 0.5);
  }

  zoom(delta) {
    const factor = Math.exp(delta * 0.0012);
    this.tDistance = clamp(this.tDistance * factor, this.minDistance, this.maxDistance);
  }

  update(dt, isDragging = false) {
    if (this.autoRotate && !isDragging) {
      this.tTheta += this.autoRotateSpeed * dt;
    }
    const damp = 1.0 - Math.exp(-dt * 11.0);
    this.theta += (this.tTheta - this.theta) * damp;
    this.phi += (this.tPhi - this.phi) * damp;
    this.distance += (this.tDistance - this.distance) * damp;
    this.target[0] += (this.tTarget[0] - this.target[0]) * damp;
    this.target[1] += (this.tTarget[1] - this.target[1]) * damp;
    this.target[2] += (this.tTarget[2] - this.target[2]) * damp;
    this._updateBasis();
  }

  _updateBasis() {
    const cp = Math.cos(this.phi);
    const sp = Math.sin(this.phi);
    const ct = Math.cos(this.theta);
    const st = Math.sin(this.theta);

    const px = this.target[0] + this.distance * cp * st;
    const py = this.target[1] + this.distance * sp;
    const pz = this.target[2] + this.distance * cp * ct;

    this.position[0] = px;
    this.position[1] = py;
    this.position[2] = pz;

    // forward = normalize(target - position)
    let fx = this.target[0] - px;
    let fy = this.target[1] - py;
    let fz = this.target[2] - pz;
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl; fy /= fl; fz /= fl;

    // worldUp = (0, 1, 0)
    let rx = -fz;
    let ry = 0;
    let rz = fx;
    let rl = Math.hypot(rx, ry, rz);
    if (rl < 1e-4) {
      rx = 1; ry = 0; rz = 0; rl = 1;
    }
    rx /= rl; ry /= rl; rz /= rl;

    // up = cross(right, forward)
    const ux = ry * fz - rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy - ry * fx;

    this.basis[0] = rx; this.basis[1] = ry; this.basis[2] = rz;
    this.basis[3] = ux; this.basis[4] = uy; this.basis[5] = uz;
    this.basis[6] = fx; this.basis[7] = fy; this.basis[8] = fz;
  }

  /**
   * Intersects pointer ray with the plane passing through volume center
   * (or z=0 in 2D Slab mode) and maps result to [0.05, 0.95]^3.
   */
  screenToVolumePoint(clientX, clientY, rect, isSlab2D = false) {
    const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ndcY = -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
    const aspect = rect.width / Math.max(1, rect.height);

    const sx = ndcX * aspect * this.fovTan;
    const sy = ndcY * this.fovTan;

    let rdx = this.basis[0] * sx + this.basis[3] * sy + this.basis[6];
    let rdy = this.basis[1] * sx + this.basis[4] * sy + this.basis[7];
    let rdz = this.basis[2] * sx + this.basis[5] * sy + this.basis[8];
    const rl = Math.hypot(rdx, rdy, rdz) || 1;
    rdx /= rl; rdy /= rl; rdz /= rl;

    const rox = this.position[0];
    const roy = this.position[1];
    const roz = this.position[2];

    let nx, ny, nz;
    if (isSlab2D) {
      nx = 0; ny = 0; nz = 1;
    } else {
      nx = this.basis[6]; ny = this.basis[7]; nz = this.basis[8];
    }

    const denom = rdx * nx + rdy * ny + rdz * nz;
    if (Math.abs(denom) < 1e-5) return null;
    const t = -(rox * nx + roy * ny + roz * nz) / denom;
    if (t <= 0) return null;

    const wx = rox + rdx * t;
    const wy = roy + rdy * t;
    const wz = isSlab2D ? 0 : roz + rdz * t;

    return {
      x: clamp(wx + 0.5, 0.08, 0.92),
      y: clamp(wy + 0.5, 0.08, 0.92),
      z: isSlab2D ? 0.5 : clamp(wz + 0.5, 0.08, 0.92),
    };
  }
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
