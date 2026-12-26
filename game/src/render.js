// Aurora Archipelago — original hand-written WebGL 3D renderer.
// True 3D: heightfield terrain mesh, merged low-poly solids for every
// landmark/tree/house, animated water shader, gradient sky dome with
// stars + aurora, directional sunlight, distance fog and a free-orbit
// god camera (yaw / pitch / distance all adjustable, see main.js).
// The 2D canvas on top only draws HUD, minimap, chart and titles.
// Zero libraries, zero network, zero external assets.
(function () {
  'use strict';
  const W = window.OW_WORLD;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rgbCache = new Map();
  function hexRgb(h) {
    if (Array.isArray(h)) return h;
    let v = rgbCache.get(h);
    if (v) return v;
    if (h[0] !== '#') { const m = h.match(/\d+/g); v = [+m[0] / 255, +m[1] / 255, +m[2] / 255]; }
    else v = [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
    if (rgbCache.size > 4000) rgbCache.clear();
    rgbCache.set(h, v);
    return v;
  }
  const mixc = (a, b, t) => { const A = hexRgb(a), B = hexRgb(b); return [lerp(A[0], B[0], t), lerp(A[1], B[1], t), lerp(A[2], B[2], t)]; };
  const hash2 = (i, j) => { const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return v - Math.floor(v); };

  // ---------- WebGL setup ----------
  const glCanvas = document.getElementById('gl');
  const gl = glCanvas && (glCanvas.getContext('webgl', { antialias: false, alpha: false })
    || glCanvas.getContext('experimental-webgl'));
  let glOK = !!gl;

  function compile(type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error('shader:', gl.getShaderInfoLog(sh)); glOK = false;
    }
    return sh;
  }
  function program(vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.error('link:', gl.getProgramInfoLog(p)); glOK = false; }
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
    return { p, u };
  }

  const SOLID_VS = `
    attribute vec3 aPos; attribute vec3 aNorm; attribute vec3 aColor; attribute float aGlow;
    uniform mat4 uMVP; uniform vec3 uOffset;
    varying vec3 vPos; varying vec3 vNorm; varying vec3 vColor; varying float vGlow;
    void main(){ vec3 p = aPos + uOffset; vPos = p; vNorm = aNorm; vColor = aColor; vGlow = aGlow;
      gl_Position = uMVP * vec4(p, 1.0); }`;
  const SOLID_FS = `
    precision mediump float;
    varying vec3 vPos; varying vec3 vNorm; varying vec3 vColor; varying float vGlow;
    uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uSkyAmb; uniform vec3 uGroundAmb;
    uniform vec3 uFogColor; uniform vec2 uFog; uniform vec3 uCamPos; uniform float uAlpha; uniform float uGlowBoost;
    void main(){
      vec3 n = normalize(vNorm);
      float diff = max(dot(n, uSunDir), 0.0);
      vec3 hemi = mix(uGroundAmb, uSkyAmb, n.y * 0.5 + 0.5);
      vec3 col = vColor * (hemi + uSunColor * diff) + vColor * vGlow * uGlowBoost;
      float d = distance(vPos, uCamPos);
      float f = smoothstep(uFog.x, uFog.y, d);
      col = mix(col, uFogColor, f);
      gl_FragColor = vec4(col, uAlpha);
    }`;
  const SKY_VS = `
    attribute vec3 aPos; uniform mat4 uMVP; uniform vec3 uCamPos; varying vec3 vDir;
    void main(){ vDir = aPos; gl_Position = uMVP * vec4(aPos + uCamPos, 1.0); }`;
  const SKY_FS = `
    precision mediump float;
    varying vec3 vDir;
    uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uSunDir;
    uniform float uNight; uniform float uAurora; uniform float uTime; uniform float uDusk;
    float hash(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7))) * 43758.5453); }
    void main(){
      vec3 d = normalize(vDir);
      float h = clamp(d.y, -0.12, 1.0);
      vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h));
      col = mix(col, uTop, smoothstep(0.22, 0.75, h));
      // stars
      if (uNight > 0.03 && d.y > 0.02) {
        vec3 g = floor(d * 160.0);
        float s = hash(g);
        if (s > 0.997) col += vec3(0.9) * uNight * (0.4 + 0.6 * fract(s * 91.7 + uTime * 0.13));
      }
      // sun disc + glow
      float sd = dot(d, uSunDir);
      col += vec3(1.0, 0.82, 0.55) * pow(max(sd, 0.0), 220.0) * 1.6;
      col += vec3(1.0, 0.62, 0.34) * pow(max(sd, 0.0), 7.0) * (0.16 + uDusk * 0.5);
      // moon, opposite-ish the sun azimuth, high
      vec3 moonDir = normalize(vec3(-uSunDir.x * 0.6, 0.72, -uSunDir.z * 0.6 - 0.35));
      float md = dot(d, moonDir);
      col += vec3(0.92, 0.96, 1.0) * smoothstep(0.9993, 0.9997, md) * uNight * 1.2;
      col += vec3(0.55, 0.65, 0.9) * pow(max(md, 0.0), 60.0) * uNight * 0.22;
      // aurora curtains
      if (uAurora > 0.03 && d.y > 0.04) {
        float az = atan(d.x, d.z);
        for (int i = 0; i < 3; i++) {
          float fi = float(i);
          float wave = sin(az * 3.0 + uTime * (0.16 + fi * 0.05) + fi * 2.1) * 0.10
                     + sin(az * 7.0 - uTime * 0.11 + fi) * 0.045;
          float band = 0.34 + fi * 0.17 + wave;
          float curtain = exp(-abs(d.y - band) * (9.0 - fi * 1.6));
          float rays = 0.72 + 0.28 * sin(az * 46.0 + uTime * 0.7 + fi * 3.0);
          vec3 ac = i == 0 ? vec3(0.16, 1.0, 0.58) : (i == 1 ? vec3(0.25, 0.85, 1.0) : vec3(0.72, 0.42, 1.0));
          col += ac * curtain * rays * uAurora * (0.34 - fi * 0.07) * smoothstep(0.04, 0.22, d.y);
        }
      }
      gl_FragColor = vec4(col, 1.0);
    }`;
  const WATER_VS = `
    attribute vec3 aPos; attribute float aShore;
    uniform mat4 uMVP; varying vec3 vPos; varying float vShore;
    void main(){ vPos = aPos; vShore = aShore; gl_Position = uMVP * vec4(aPos, 1.0); }`;
  const WATER_FS = `
    precision mediump float;
    varying vec3 vPos; varying float vShore;
    uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uSunDir; uniform vec3 uCamPos;
    uniform vec3 uFogColor; uniform vec2 uFog; uniform float uTime; uniform float uNight;
    void main(){
      float w1 = sin(vPos.x * 0.55 + uTime * 1.5) * sin(vPos.z * 0.48 - uTime * 1.2);
      float w2 = sin((vPos.x + vPos.z) * 0.22 + uTime * 0.8);
      vec3 n = normalize(vec3(w1 * 0.07 + w2 * 0.03, 1.0, w1 * 0.055 - w2 * 0.025));
      vec3 view = normalize(uCamPos - vPos);
      float fres = pow(1.0 - max(dot(view, n), 0.0), 2.0);
      vec3 col = mix(uDeep, uShallow, clamp(vShore * 0.5 + 0.5, 0.0, 1.0) * 0.75 + fres * 0.35);
      vec3 hv = normalize(view + uSunDir);
      col += vec3(1.0, 0.85, 0.6) * pow(max(dot(n, hv), 0.0), 90.0) * 0.85;
      col += vec3(0.5, 0.95, 0.8) * uNight * 0.05 * (0.5 + 0.5 * w2);
      float foamBand = smoothstep(0.55, 0.05, abs(vShore + 0.12 + sin(uTime * 1.7 + vPos.x * 0.35 + vPos.z * 0.3) * 0.14));
      col = mix(col, vec3(0.96, 0.99, 1.0), foamBand * 0.34);
      float d = distance(vPos, uCamPos);
      col = mix(col, uFogColor, smoothstep(uFog.x, uFog.y, d));
      gl_FragColor = vec4(col, 0.86);
    }`;
  const POINT_VS = `
    attribute vec3 aPos; attribute vec4 aColor; attribute float aSize;
    uniform mat4 uMVP; uniform vec3 uCamPos; varying vec4 vColor;
    void main(){ vColor = aColor;
      float dist = max(distance(aPos, uCamPos), 1.0);
      gl_PointSize = clamp(aSize * 720.0 / dist, 1.0, 26.0);
      gl_Position = uMVP * vec4(aPos, 1.0); }`;
  const POINT_FS = `
    precision mediump float; varying vec4 vColor;
    void main(){ vec2 q = gl_PointCoord - 0.5; float r = length(q);
      if (r > 0.5) discard;
      gl_FragColor = vec4(vColor.rgb, vColor.a * smoothstep(0.5, 0.12, r)); }`;

  let progSolid, progSky, progWater, progPoint;
  if (glOK) {
    progSolid = program(SOLID_VS, SOLID_FS);
    progSky = program(SKY_VS, SKY_FS);
    progWater = program(WATER_VS, WATER_FS);
    progPoint = program(POINT_VS, POINT_FS);
  }

  // ---------- math ----------
  function perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
  }
  function lookAt(eye, center, up) {
    let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
    let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
    let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1];
  }
  function mul(a, b) { // a*b column-major
    const o = new Array(16);
    for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  }

  // ---------- geometry builder (merged, flat-shaded) ----------
  function Builder() { this.data = []; }
  Builder.prototype.tri = function (a, b, c, color, glow) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const col = Array.isArray(color) ? color : hexRgb(color);
    const g = glow || 0, d = this.data;
    for (const p of [a, b, c]) d.push(p[0], p[1], p[2], nx, ny, nz, col[0], col[1], col[2], g);
  };
  Builder.prototype.quad = function (a, b, c, d, color, glow) {
    this.tri(a, b, c, color, glow); this.tri(a, c, d, color, glow);
  };
  // transform helper: yaw around Y, optional pitch (X) / roll (Z) in local space
  function xf(x, y, z, yaw, pitch, roll) {
    return function (p) {
      let [lx, ly, lz] = p;
      if (roll) { const c = Math.cos(roll), s = Math.sin(roll); const t = lx * c - ly * s; ly = lx * s + ly * c; lx = t; }
      if (pitch) { const c = Math.cos(pitch), s = Math.sin(pitch); const t = ly * c - lz * s; lz = ly * s + lz * c; ly = t; }
      if (yaw) { const c = Math.cos(yaw), s = Math.sin(yaw); const t = lx * c + lz * s; lz = -lx * s + lz * c; lx = t; }
      return [x + lx, y + ly, z + lz];
    };
  }
  Builder.prototype.box = function (x, y, z, w, h, dep, yaw, colTop, colSide, glow, pitch, roll) {
    const T = xf(x, y, z, yaw || 0, pitch || 0, roll || 0);
    const a = w / 2, b = dep / 2;
    const c = [[-a, 0, -b], [a, 0, -b], [a, 0, b], [-a, 0, b], [-a, h, -b], [a, h, -b], [a, h, b], [-a, h, b]].map(T);
    const side = colSide || colTop;
    this.quad(c[4], c[5], c[6], c[7], colTop, glow);            // top
    this.quad(c[1], c[0], c[3], c[2], side, glow);              // bottom
    this.quad(c[3], c[2], c[6], c[7], side, glow);              // +z
    this.quad(c[1], c[0], c[4], c[5], side, glow);              // -z
    this.quad(c[2], c[1], c[5], c[6], side, glow);              // +x
    this.quad(c[0], c[3], c[7], c[4], side, glow);              // -x
  };
  Builder.prototype.cone = function (x, y, z, r, h, color, seg, glow, yaw) {
    seg = seg || 8;
    const apex = [x, y + h, z];
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2 + (yaw || 0), a1 = ((i + 1) / seg) * Math.PI * 2 + (yaw || 0);
      this.tri([x + Math.sin(a0) * r, y, z + Math.cos(a0) * r],
               [x + Math.sin(a1) * r, y, z + Math.cos(a1) * r], apex, color, glow);
    }
  };
  Builder.prototype.cyl = function (x, y, z, r0, r1, h, color, seg, glow, capTop) {
    seg = seg || 10;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const shadeF = 0.92 + 0.08 * Math.sin(a0 * 2);
      const col = Array.isArray(color) ? color.map(v => v * shadeF) : hexRgb(color).map(v => v * shadeF);
      this.quad([x + Math.sin(a0) * r0, y, z + Math.cos(a0) * r0],
                [x + Math.sin(a1) * r0, y, z + Math.cos(a1) * r0],
                [x + Math.sin(a1) * r1, y + h, z + Math.cos(a1) * r1],
                [x + Math.sin(a0) * r1, y + h, z + Math.cos(a0) * r1], col, glow);
      if (capTop) this.tri([x, y + h, z],
        [x + Math.sin(a0) * r1, y + h, z + Math.cos(a0) * r1],
        [x + Math.sin(a1) * r1, y + h, z + Math.cos(a1) * r1], color, glow);
    }
  };
  Builder.prototype.sphere = function (x, y, z, r, color, sy, glow, seg, rings) {
    seg = seg || 7;
    rings = rings || 5;
    for (let j = 0; j < rings; j++) {
      const p0 = (j / rings) * Math.PI, p1 = ((j + 1) / rings) * Math.PI;
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        const pt = (p, a) => [x + Math.sin(p) * Math.sin(a) * r, y + Math.cos(p) * r * (sy || 1), z + Math.sin(p) * Math.cos(a) * r];
        const jitter = 0.94 + hash2(i * 3 + j, j * 7 + i) * 0.12;
        const col = (Array.isArray(color) ? color : hexRgb(color)).map(v => Math.min(1, v * jitter));
        this.quad(pt(p0, a0), pt(p0, a1), pt(p1, a1), pt(p1, a0), col, glow);
      }
    }
  };
  Builder.prototype.octa = function (x, y, z, r, h, color, glow, yaw) {
    const T = xf(x, y, z, yaw || 0, 0, 0);
    const top = T([0, h, 0]), bot = T([0, -h, 0]);
    const ring = [[r, 0, 0], [0, 0, r], [-r, 0, 0], [0, 0, -r]].map(T);
    for (let i = 0; i < 4; i++) {
      this.tri(ring[i], ring[(i + 1) % 4], top, color, glow);
      this.tri(ring[(i + 1) % 4], ring[i], bot, color, glow);
    }
  };
  Builder.prototype.disc = function (x, y, z, r, color, glow, seg) {
    seg = seg || 14;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      this.tri([x, y, z], [x + Math.sin(a0) * r, y, z + Math.cos(a0) * r],
               [x + Math.sin(a1) * r, y, z + Math.cos(a1) * r], color, glow);
    }
  };
  Builder.prototype.gable = function (x, y, z, w, h, dep, yaw, color, glow) {
    // prism roof: ridge along local z
    const T = xf(x, y, z, yaw || 0, 0, 0);
    const a = w / 2, b = dep / 2;
    const L0 = T([-a, 0, -b]), L1 = T([-a, 0, b]), R0 = T([a, 0, -b]), R1 = T([a, 0, b]);
    const T0 = T([0, h, -b]), T1 = T([0, h, b]);
    this.quad(L1, L0, T0, T1, color, glow);
    this.quad(R0, R1, T1, T0, color, glow);
    this.tri(L0, R0, T0, color, glow);
    this.tri(R1, L1, T1, color, glow);
  };
  Builder.prototype.buffer = function (dynamic) {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.data), dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    return { buf, count: this.data.length / 10 };
  };

  // ---------- static world geometry ----------
  const BIOME_COLORS = {
    meadow: '#57a75a', sakura: '#74b264', desert: '#e0ba72', snow: '#f4f9ff',
    rock: '#828da0', falls: '#45a06e', sand: '#eed9a4',
  };
  const BIOME_HI = {
    meadow: '#8fce6e', sakura: '#a8d68a', desert: '#f2d894', snow: '#ffffff',
    rock: '#a7b2c4', falls: '#74c48c', sand: '#f8ecc0',
  };
  let staticBuf = null, alphaBuf = null, waterBuf = null, skyBuf = null, cloudBuf = null, flowerPts = null;

  function terrainColor(x, z, h) {
    const biome = W.biomeAt(x, z, h);
    let col = mixc(BIOME_COLORS[biome], BIOME_HI[biome], clamp(h / 26, 0, 1) * 0.7);
    if (h < 0.4) col = mixc('#c9b183', '#8fae9e', clamp((0.4 - h) / 3, 0, 1)); // seabed
    const n = 0.93 + hash2(Math.round(x / 4), Math.round(z / 4)) * 0.14;
    return col.map(v => Math.min(1, v * n));
  }

  function buildStatic() {
    const B = new Builder();       // opaque
    const A = new Builder();       // alpha-blended (shadows, waterfall, rainbow)
    // terrain mesh
    const STEP = 6, EXT = 288, N = Math.floor(EXT * 2 / STEP) + 1;
    const H = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++)
      H[j * N + i] = W.height(-EXT + i * STEP, -EXT + j * STEP);
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const x0 = -EXT + i * STEP, z0 = -EXT + j * STEP;
      const h00 = H[j * N + i], h10 = H[j * N + i + 1], h01 = H[(j + 1) * N + i], h11 = H[(j + 1) * N + i + 1];
      const col = terrainColor(x0 + STEP / 2, z0 + STEP / 2, (h00 + h10 + h01 + h11) / 4);
      B.quad([x0, h00, z0], [x0 + STEP, h10, z0], [x0 + STEP, h11, z0 + STEP], [x0, h01, z0 + STEP], col);
    }
    // roads / causeways as ribbons hugging the terrain
    for (const road of W.ROADS) {
      for (let s = 0; s < road.length - 1; s++) {
        const [ax, az] = road[s], [bx, bz] = road[s + 1];
        const len = Math.hypot(bx - ax, bz - az), steps = Math.ceil(len / 4);
        const nx = -(bz - az) / len, nz = (bx - ax) / len;
        for (let k = 0; k < steps; k++) {
          const t0 = k / steps, t1 = (k + 1) / steps;
          const px0 = ax + (bx - ax) * t0, pz0 = az + (bz - az) * t0;
          const px1 = ax + (bx - ax) * t1, pz1 = az + (bz - az) * t1;
          const wdt = 2.7;
          const y = (x, z) => Math.max(W.height(x, z), 0.12) + 0.16;
          B.quad([px0 + nx * wdt, y(px0 + nx * wdt, pz0 + nz * wdt), pz0 + nz * wdt],
                 [px0 - nx * wdt, y(px0 - nx * wdt, pz0 - nz * wdt), pz0 - nz * wdt],
                 [px1 - nx * wdt, y(px1 - nx * wdt, pz1 - nz * wdt), pz1 - nz * wdt],
                 [px1 + nx * wdt, y(px1 + nx * wdt, pz1 + nz * wdt), pz1 + nz * wdt], '#d9bd8a');
        }
      }
    }
    const shadow = (x, z, r) => A.disc(x, Math.max(W.height(x, z), 0.05) + 0.14, z, r, '#10233a', 0, 12);

    // houses
    const roofCols = ['#b5523c', '#2e7d86', '#8a5aa8', '#c97b3d'];
    W.HOUSES.forEach((hs, idx) => {
      const y = W.height(hs.x, hs.z), s = hs.s;
      shadow(hs.x, hs.z, 7.5 * s);
      B.box(hs.x, y - 0.4, hs.z, 9 * s, 1.2, 8 * s, hs.rot, '#9a8f7d', '#857a68');
      B.box(hs.x, y + 0.6, hs.z, 8.2 * s, 4.6 * s, 7.2 * s, hs.rot, '#f3e3c2', '#e8d3ac');
      B.gable(hs.x, y + 0.6 + 4.6 * s, hs.z, 9.6 * s, 3.4 * s, 8.6 * s, hs.rot, roofCols[idx % 4]);
      const T = xf(hs.x, y, hs.z, hs.rot, 0, 0);
      const door = T([0, 0, 3.66 * s]);
      B.box(door[0], y + 0.6, door[2], 1.7 * s, 3.1 * s, 0.24, hs.rot, '#7a4a28', '#6b3f22');
      for (const wx of [-2.6, 2.6]) {
        const wp = T([wx * s, 0, 3.66 * s]);
        B.box(wp[0], y + 2.7 * s, wp[2], 1.5 * s, 1.5 * s, 0.22, hs.rot, '#ffd98a', '#ffd98a', 0.85);
        const fp = T([wx * s, 0, 3.9 * s]);
        B.box(fp[0], y + 2.25 * s, fp[2], 1.8 * s, 0.5 * s, 0.6 * s, hs.rot, '#c94f6d', '#a83e58');
      }
      for (const tx of [-4.05, 0, 4.05]) {
        const tp = T([tx * s, 0, 3.64 * s]);
        B.box(tp[0], y + 0.6, tp[2], 0.42 * s, 4.6 * s, 0.18, hs.rot, '#8a6238', '#7a5630');
      }
      const ch = T([2.4 * s, 0, -1.6 * s]);
      B.box(ch[0], y + 6.4 * s, ch[2], 1.1 * s, 2.6 * s, 1.1 * s, hs.rot, '#a89a86', '#94876f');
      const lp = T([1.6 * s, 0, 4.1 * s]);
      B.box(lp[0], y + 3.4 * s, lp[2], 0.62, 0.8, 0.62, hs.rot, '#ffca6a', '#ffca6a', 1.1);
    });
    // village plaza + fountain
    const py = W.height(0, 55);
    B.cyl(0, py + 0.05, 55, 11, 11, 0.35, '#cbb489', 24, 0, true);
    B.cyl(0, py + 0.3, 55, 3.4, 3.0, 1.1, '#8fa3b8', 16, 0, true);
    B.cyl(0, py + 0.9, 55, 2.9, 2.9, 0.25, '#57c8e8', 16, 0.25, true);
    B.cyl(0, py + 1.0, 55, 0.42, 0.3, 2.6, '#aebfd2', 8);
    B.sphere(0, py + 4.1, 55, 0.85, '#8fe3ff', 1, 0.5);

    // trees
    for (const tr of W.TREES) {
      const s = tr.s, y = tr.h;
      shadow(tr.x, tr.z, 2.6 * s);
      B.cyl(tr.x, y - 0.3, tr.z, 0.42 * s, 0.3 * s, 2.6 * s, '#7a5230', 6);
      if (tr.kind === 'pine') {
        const cols = ['#2e7d52', '#35915e', '#27704a'];
        B.cone(tr.x, y + 1.6 * s, tr.z, 2.5 * s, 4.4 * s, cols[tr.c], 7, 0, tr.rot);
        B.cone(tr.x, y + 3.8 * s, tr.z, 1.9 * s, 3.8 * s, cols[(tr.c + 1) % 3], 7, 0, tr.rot + 0.4);
        B.cone(tr.x, y + 5.8 * s, tr.z, 1.25 * s, 3.0 * s, cols[tr.c], 7, 0, tr.rot + 0.8);
      } else if (tr.kind === 'sakura') {
        const cols = ['#f6a8c6', '#f9bfd6', '#f28fb8'];
        B.sphere(tr.x, y + 4.6 * s, tr.z, 3.0 * s, cols[tr.c], 0.82, 0.06, 6, 4);
        B.sphere(tr.x + 1.8 * s, y + 3.8 * s, tr.z + 0.7 * s, 2.0 * s, cols[(tr.c + 1) % 3], 0.85, 0.06, 6, 4);
      } else {
        const cols = ['#4d9e57', '#5cb368', '#43914e'];
        B.sphere(tr.x, y + 4.4 * s, tr.z, 2.9 * s, cols[tr.c], 0.88, 0, 6, 4);
        B.sphere(tr.x + 1.9 * s, y + 3.7 * s, tr.z - 0.6 * s, 2.0 * s, cols[(tr.c + 1) % 3], 0.9, 0, 6, 4);
      }
    }
    for (const r of W.ROCKS) {
      shadow(r.x, r.z, 1.8 * r.s);
      B.sphere(r.x, r.h + 0.3 * r.s, r.z, 1.5 * r.s, ['#8b96a8', '#7c8798', '#99a4b4'][r.c], 0.72, 0, 5, 3);
    }
    for (const b of W.BUSHES) {
      const cols = ['#3f9155', '#4da563', '#35804a', '#e79ec0'];
      B.sphere(b.x, b.h + 0.55 * b.s, b.z, 1.25 * b.s, cols[b.c], 0.72, b.c === 3 ? 0.05 : 0, 5, 3);
    }
    for (const g of W.GRASS) {
      const cols = ['#5cb368', '#6fc276', '#d8c27a'];
      B.cone(g.x, g.h, g.z, 0.62 * g.s, 1.25 * g.s, cols[g.c], 5, 0, g.rot);
    }
    for (const l of W.LANTERNS) {
      B.cyl(l.x, l.h, l.z, 0.16, 0.13, 3.1 * l.s, '#5d4630', 6);
      B.box(l.x, l.h + 3.0 * l.s, l.z, 0.85 * l.s, 1.0 * l.s, 0.85 * l.s, 0.4,
        l.c ? '#ffb3c8' : '#ffca6a', l.c ? '#ffb3c8' : '#ffca6a', 1.15);
      B.cone(l.x, l.h + 4.0 * l.s, l.z, 0.85 * l.s, 0.7 * l.s, '#8a4a3a', 4, 0, 0.4);
    }
    for (const c of W.CACTI) {
      const col = c.c ? '#3f9e6a' : '#35915e';
      B.cyl(c.x, c.h, c.z, 0.55 * c.s, 0.48 * c.s, 3.4 * c.s, col, 8, 0, true);
      B.sphere(c.x, c.h + 3.4 * c.s, c.z, 0.48 * c.s, col, 0.7, 0, 8);
      const T = xf(c.x, c.h, c.z, c.rot, 0, 0);
      for (const side of [-1, 1]) {
        const ap = T([side * 1.05 * c.s, 0, 0]);
        B.cyl(ap[0], c.h + 1.5 * c.s, ap[2], 0.34 * c.s, 0.3 * c.s, 1.7 * c.s, col, 7, 0, true);
        const hp = T([side * 0.55 * c.s, 0, 0]);
        B.box(hp[0], c.h + 1.45 * c.s, hp[2], 1.1 * c.s, 0.55 * c.s, 0.6 * c.s, c.rot, col, col);
      }
      B.sphere(c.x, c.h + 3.95 * c.s, c.z, 0.3 * c.s, '#ff8fab', 0.7, 0.2, 7);
    }
    for (const m of W.MUSHROOMS) {
      B.cyl(m.x, m.h, m.z, 0.22 * m.s, 0.3 * m.s, 0.8 * m.s, '#f0e2c8', 6);
      B.cone(m.x, m.h + 0.7 * m.s, m.z, 0.85 * m.s, 0.8 * m.s, ['#e0586a', '#7fd8c8', '#b48ce8'][m.c], 8, 0.35);
    }
    for (const c of W.CRYSTALS) {
      const cols = ['#8fe3ff', '#a8ffd8', '#c3a6ff'];
      B.octa(c.x, c.h + 1.3 * c.s, c.z, 0.75 * c.s, 1.9 * c.s, cols[c.c], 0.55, c.rot);
      B.octa(c.x + 0.9 * c.s, c.h + 0.8 * c.s, c.z + 0.4, 0.45 * c.s, 1.1 * c.s, cols[(c.c + 1) % 3], 0.55, c.rot + 1);
    }
    for (const r of W.REEDS) {
      B.cone(r.x, Math.max(r.h, -0.2), r.z, 0.32 * r.s, 2.3 * r.s, r.c ? '#6fae6a' : '#86bd74', 5, 0, r.rot);
      B.cyl(r.x, Math.max(r.h, -0.2) + 1.9 * r.s, r.z, 0.13 * r.s, 0.11 * r.s, 0.7 * r.s, '#8a6238', 5);
    }
    for (const f of W.FENCES) {
      B.box(f.x, f.h, f.z, 0.34, 1.7, 0.34, 0, '#9a7448', '#87643c');
      const mx = (f.x + f.x2) / 2, mz = (f.z + f.z2) / 2, my = (f.h + f.h2) / 2;
      const yaw = Math.atan2(f.x2 - f.x, f.z2 - f.z);
      B.box(mx, my + 1.15, mz, 0.2, 0.26, f.len, yaw, '#a87f50', '#96703f');
      B.box(mx, my + 0.55, mz, 0.18, 0.22, f.len, yaw, '#a87f50', '#96703f');
    }
    for (const c of W.CRATES) {
      if (c.kind === 'crate') {
        B.box(c.x, c.h, c.z, 1.7 * c.s, 1.7 * c.s, 1.7 * c.s, c.rot, '#b98d55', '#a67c46');
        if (c.stack) B.box(c.x, c.h + 1.7 * c.s, c.z, 1.3 * c.s, 1.3 * c.s, 1.3 * c.s, c.rot + 0.5, '#c49a60', '#b0864c');
      } else {
        B.cyl(c.x, c.h, c.z, 0.85 * c.s, 0.85 * c.s, 1.9 * c.s, '#9a6b40', 10, 0, true);
        B.cyl(c.x, c.h + 0.55 * c.s, c.z, 0.9 * c.s, 0.9 * c.s, 0.18 * c.s, '#6e4c2c', 10);
        B.cyl(c.x, c.h + 1.35 * c.s, c.z, 0.9 * c.s, 0.9 * c.s, 0.18 * c.s, '#6e4c2c', 10);
      }
    }
    const bannerCols = ['#c94f6d', '#2e9e8f', '#e8a13d', '#7a5fc0', '#3d8fc9'];
    for (const b of W.BANNERS) {
      B.cyl(b.x, b.h, b.z, 0.15, 0.11, 6.4 * b.s, '#6e5236', 6);
      const T = xf(b.x, b.h, b.z, b.rot, 0, 0);
      const p0 = T([0, 6.3 * b.s, 0]), p1 = T([0, 4.7 * b.s, 0]), p2 = T([2.6 * b.s, 5.5 * b.s, 0]);
      B.tri(p0, p1, p2, bannerCols[b.c], 0.08);
      B.tri(p1, p0, p2, bannerCols[b.c], 0.08);
      B.sphere(b.x, b.h + 6.55 * b.s, b.z, 0.3, '#ffd166', 1, 0.6, 7);
    }
    // dock planks near skiff spawn
    for (let i = 0; i < 7; i++) {
      const z = 16 - i * 2.1;
      B.box(-6, Math.max(W.height(-6, z), 0.1) + 0.35, z, 5.4, 0.4, 1.9, 0.06, '#a87f50', '#8f6b3e');
    }

    buildLandmarks(B, A, shadow);
    staticBuf = B.buffer(false);
    alphaBuf = A.buffer(false);

    // water plane with shore factor from terrain height
    const wpos = [];
    const WEXT = 760, WSTEP = 19, WN = Math.floor(WEXT * 2 / WSTEP) + 1;
    const shoreAt = (x, z) => clamp(W.height(x, z) / 2.2, -1.4, 1);
    for (let j = 0; j < WN - 1; j++) for (let i = 0; i < WN - 1; i++) {
      const x0 = -WEXT + i * WSTEP, z0 = -WEXT + j * WSTEP;
      const quad = [[x0, z0], [x0 + WSTEP, z0], [x0 + WSTEP, z0 + WSTEP], [x0, z0], [x0 + WSTEP, z0 + WSTEP], [x0, z0 + WSTEP]];
      for (const [x, z] of quad) wpos.push(x, 0.02, z, shoreAt(x, z));
    }
    const wbuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, wbuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(wpos), gl.STATIC_DRAW);
    waterBuf = { buf: wbuf, count: wpos.length / 4 };

    // sky dome sphere (positions only)
    const SB = new Builder();
    SB.sphere(0, 0, 0, 880, '#ffffff', 1, 0, 24);
    const spos = [];
    for (let i = 0; i < SB.data.length; i += 10) spos.push(SB.data[i], SB.data[i + 1], SB.data[i + 2]);
    const sbuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, sbuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(spos), gl.STATIC_DRAW);
    skyBuf = { buf: sbuf, count: spos.length / 3 };

    // clouds: flattened ellipsoid clusters, drift via uOffset
    const CB = new Builder();
    for (let i = 0; i < 34; i++) {
      const cx = -380 + hash2(i, 3) * 760, cz = -380 + hash2(i, 7) * 760;
      const cy = 96 + hash2(i, 11) * 52, s = 7 + hash2(i, 13) * 11;
      CB.sphere(cx, cy, cz, s, '#ffffff', 0.34, 0.25, 7, 4);
      CB.sphere(cx + s * 0.9, cy - s * 0.08, cz + s * 0.3, s * 0.68, '#ffffff', 0.34, 0.25, 7, 4);
      CB.sphere(cx - s * 0.85, cy - s * 0.05, cz - s * 0.25, s * 0.6, '#ffffff', 0.34, 0.25, 7, 4);
    }
    cloudBuf = CB.buffer(false);

    // flowers as points
    const fpos = [];
    const fcols = [[1, 0.55, 0.72], [1, 0.85, 0.4], [0.75, 0.65, 1], [1, 1, 1]];
    for (const f of W.FLOWERS) {
      const c = fcols[f.c];
      fpos.push(f.x, f.h + 0.75 * f.s, f.z, c[0], c[1], c[2], 0.95, 0.34 * f.s);
    }
    const fbuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, fbuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(fpos), gl.STATIC_DRAW);
    flowerPts = { buf: fbuf, count: fpos.length / 8 };
  }

  function torii(B, x, z, yaw, s, color) {
    const y = W.height(x, z);
    const T = xf(x, y, z, yaw, 0, 0);
    for (const side of [-1, 1]) {
      const p = T([side * 3.4 * s, 0, 0]);
      B.cyl(p[0], y - 0.3, p[2], 0.55 * s, 0.48 * s, 8.6 * s, color, 10);
    }
    const top = T([0, 0, 0]);
    B.box(top[0], y + 8.6 * s, top[2], 11.5 * s, 0.95 * s, 1.15 * s, yaw, color, color);
    B.box(top[0], y + 9.55 * s, top[2], 12.6 * s, 0.55 * s, 1.5 * s, yaw, '#5d4630', '#4c3826');
    B.box(top[0], y + 6.7 * s, top[2], 8.6 * s, 0.7 * s, 0.85 * s, yaw, color, color);
    B.box(top[0], y + 7.4 * s, top[2], 0.7 * s, 1.3 * s, 0.7 * s, yaw, color, color);
    // sacred rope + paper streamers
    B.cyl(top[0], y + 6.15 * s, top[2], 0.16 * s, 0.16 * s, 0.2, '#e8d9ae', 6);
    for (let i = -2; i <= 2; i++) {
      const p = T([i * 1.7 * s, 0, 0.35 * s]);
      B.box(p[0], y + 5.3 * s, p[2], 0.5 * s, 1.0 * s, 0.12, yaw, '#ffffff', '#f0ead8', 0.15);
    }
  }

  function buildLandmarks(B, A, shadow) {
    // Gullspire Lighthouse
    {
      const x = -155, z = -125, y = W.height(x, z);
      shadow(x, z, 9);
      B.cyl(x, y - 1, z, 6.4, 5.6, 3, '#8b96a8', 14, 0, true);
      const stripes = ['#f4f0e6', '#c94f4f', '#f4f0e6', '#c94f4f', '#f4f0e6'];
      let yy = y + 2;
      stripes.forEach((col, i) => {
        const r0 = 4.6 - i * 0.42, r1 = 4.6 - (i + 1) * 0.42;
        B.cyl(x, yy, z, r0, r1, 4.6, col, 16);
        yy += 4.6;
      });
      B.cyl(x, yy, z, 3.6, 3.6, 0.8, '#5d6b7d', 16, 0, true);
      B.cyl(x, yy + 0.8, z, 2.1, 2.1, 3.0, '#ffe9a8', 12, 1.2);
      B.cone(x, yy + 3.8, z, 3.0, 3.4, '#37455c', 12);
      B.sphere(x, yy + 7.5, z, 0.55, '#ffd166', 1, 0.8, 8);
      B.box(x, y + 2, z + 4.9, 2.0, 3.6, 0.4, 0, '#6b3f22', '#5d3620');
      for (let i = 0; i < 3; i++)
        B.box(x + Math.sin(i * 2.2) * 3.4, y + 7 + i * 6, z + Math.cos(i * 2.2) * 3.4, 1.1, 1.6, 0.3, i * 2.2, '#ffe9a8', '#ffe9a8', 0.9);
    }
    // Aurora Observatory + beacon plinth (crystal itself is dynamic)
    {
      const x = 155, z = -145, y = W.height(x, z);
      shadow(x, z, 11);
      B.cyl(x, y - 1, z, 9.5, 8.6, 2.4, '#9db4cc', 18, 0, true);
      B.cyl(x, y + 1.2, z, 6.8, 6.0, 7.5, '#dfe9f4', 18);
      B.cyl(x, y + 8.7, z, 6.6, 6.6, 0.9, '#7d94b0', 18, 0, true);
      B.sphere(x, y + 9.4, z, 6.1, '#3d6ea8', 0.78, 0.05, 16);
      B.box(x, y + 1.2, z + 6.4, 2.6, 4.6, 0.5, 0, '#4a3418', '#3d2c14');
      for (let i = 0; i < 6; i++) {
        const a = i / 6 * Math.PI * 2 + 0.4;
        B.box(x + Math.sin(a) * 6.35, y + 4.6, z + Math.cos(a) * 6.35, 1.5, 2.0, 0.35, a, '#ffe9a8', '#ffe9a8', 0.95);
      }
      // telescope
      const T = xf(x + 9, y, z + 5, 0.7, -0.6, 0);
      const p0 = T([0, 2.2, -3.4]), p1 = T([0, 2.2, 3.4]);
      B.cyl(x + 9, y, z + 5, 0.5, 0.4, 2.4, '#5d6b7d', 8);
      B.quad([p0[0] - 0.7, p0[1], p0[2]], [p0[0] + 0.7, p0[1], p0[2]], [p1[0] + 0.45, p1[1], p1[2]], [p1[0] - 0.45, p1[1], p1[2]], '#c9a24d', 0.15);
      // beacon plinth behind observatory
      B.cyl(x, y + 12.5, z, 1.7, 2.3, 3.2, '#8fa8c4', 10, 0, true);
    }
    // Blossom Shrine
    {
      torii(B, 175, 88, Math.PI, 1.15, '#c94f4f');
      const x = 175, z = 75, y = W.height(x, z);
      shadow(x, z, 9);
      B.box(x, y, z, 11, 1.4, 9, 0, '#9a8f7d', '#857a68');
      B.box(x, y + 1.4, z, 8.6, 4.8, 6.8, 0, '#f3e3c2', '#e8d3ac');
      B.gable(x, y + 6.2, z, 10.6, 3.6, 8.8, 0, '#8a4a5e');
      B.box(x, y + 1.4, z + 3.5, 2.6, 3.8, 0.4, 0, '#6b3f22', '#5d3620');
      B.box(x - 2.9, y + 3.4, z + 3.5, 1.6, 1.6, 0.3, 0, '#ffd98a', '#ffd98a', 0.9);
      B.box(x + 2.9, y + 3.4, z + 3.5, 1.6, 1.6, 0.3, 0, '#ffd98a', '#ffd98a', 0.9);
    }
    // Sunken Court Ruins
    {
      const x = -175, z = 95, y = W.height(x, z);
      shadow(x, z, 13);
      B.box(x, y - 0.4, z, 24, 1.2, 18, 0.12, '#d8c096', '#c4ab7e');
      B.box(x, y + 0.8, z, 20, 1.0, 14.5, 0.12, '#e2cc9e', '#cdb586');
      const heights = [9, 6.5, 10.5, 4, 8, 11, 5.5, 9.5];
      for (let i = 0; i < 8; i++) {
        const cx = x - 9 + (i % 4) * 6, cz = z + (i < 4 ? -5.4 : 5.4);
        const gy = W.height(cx, cz);
        B.cyl(cx, gy + 1.6, cz, 1.05, 0.92, heights[i], '#e8d9ae', 10, 0, true);
        B.box(cx, gy + 1.6 + heights[i], cz, 2.5, 0.7, 2.5, 0.12, '#d8c096', '#c4ab7e');
        B.cyl(cx, gy + 1.35, cz, 1.3, 1.3, 0.35, '#c9a24d', 10, 0.25);
      }
      B.box(x - 6, y + 12.6, z - 5.4, 13, 1.1, 2.6, 0.12, '#e2cc9e', '#cdb586');
      B.box(x + 3, y + 11.8, z + 5.4, 11, 1.1, 2.6, 0.12, '#e2cc9e', '#cdb586');
      // fallen column
      const T = xf(x + 4, y + 2.6, z, 0.5, Math.PI / 2 - 0.08, 0);
      for (let i = 0; i < 3; i++) {
        const p = T([0, i * 2.6, 0]);
        B.cyl(p[0], p[1] - 1, p[2], 1.0, 1.0, 2.3, '#e0cd9c', 10);
      }
      B.octa(x, y + 5.2, z, 1.5, 2.6, '#ffd166', 0.7, 0.4);
    }
    // Mirrorfall Lake: waterfall sheet + foam + rainbow
    {
      const x = 25, z = -185, y = W.height(x, z);
      shadow(x, z, 8);
      B.cyl(x, y - 0.5, z, 8.5, 9.5, 1.6, '#7d94a8', 18, 0, true);
      B.cyl(x, y + 0.9, z, 7.6, 7.6, 0.4, '#57c8e8', 18, 0.3, true);
      // falls pour south toward the sea
      const topY = y + 1.0;
      for (let i = 0; i < 9; i++) {
        const t0 = i / 9, t1 = (i + 1) / 9;
        const z0 = z + 7 + t0 * 26, z1 = z + 7 + t1 * 26;
        const y0 = lerp(topY, 0.4, t0 * t0), y1 = lerp(topY, 0.4, t1 * t1);
        const wdt = 3.4 + t0 * 2.4;
        A.quad([x - wdt, y0, z0], [x + wdt, y0, z0], [x + wdt + 0.6, y1, z1], [x - wdt - 0.6, y1, z1], '#bfeaff', 0.35);
      }
      A.disc(x, 0.35, z + 35, 8.5, '#eaf7ff', 0.3, 16);
      const rainbow = ['#ff8a8a', '#ffb36b', '#ffe97a', '#8fe3a8', '#7ab8ff', '#b48ce8'];
      rainbow.forEach((col, band) => {
        const R = 17 - band * 1.15;
        for (let i = 0; i < 14; i++) {
          const a0 = (i / 14) * Math.PI, a1 = ((i + 1) / 14) * Math.PI;
          A.quad([x + Math.cos(a0) * R, 1 + Math.sin(a0) * R, z + 30],
                 [x + Math.cos(a1) * R, 1 + Math.sin(a1) * R, z + 30],
                 [x + Math.cos(a1) * (R - 1.05), 1 + Math.sin(a1) * (R - 1.05), z + 30],
                 [x + Math.cos(a0) * (R - 1.05), 1 + Math.sin(a0) * (R - 1.05), z + 30], col, 0.5);
        }
      });
    }
    // Windmill Knoll (blades dynamic)
    {
      const x = -60, z = -55, y = W.height(x, z);
      shadow(x, z, 8);
      B.cyl(x, y - 0.5, z, 5.6, 4.2, 11, '#f0e2c8', 14);
      B.cone(x, y + 10.5, z, 5.4, 4.6, '#8a5a3a', 14);
      B.box(x, y, z + 5.1, 2.2, 3.8, 0.45, 0, '#6b3f22', '#5d3620');
      B.box(x + 3.9, y + 5.5, z + 2.6, 1.4, 1.7, 0.35, 0.6, '#ffd98a', '#ffd98a', 0.9);
      B.box(x - 3.9, y + 7.5, z + 2.2, 1.4, 1.7, 0.35, -0.6, '#ffd98a', '#ffd98a', 0.9);
    }
    // Tide Shrine
    {
      torii(B, 95, -24, Math.PI, 0.95, '#2e8f86');
      const x = 95, z = -35, y = W.height(x, z);
      shadow(x, z, 7);
      B.box(x, y, z, 8.6, 1.2, 7.4, 0, '#9a8f7d', '#857a68');
      B.box(x, y + 1.2, z, 6.6, 4.0, 5.4, 0, '#eef2e2', '#dde5cc');
      B.gable(x, y + 5.2, z, 8.4, 3.0, 7.2, 0, '#2e6e7d');
      B.box(x, y + 1.2, z + 2.8, 2.0, 3.2, 0.4, 0, '#4a3418', '#3d2c14');
      for (const side of [-1, 1]) {
        B.cyl(x + side * 5.4, y, z + 4.6, 0.5, 0.42, 2.6, '#8b96a8', 8);
        B.box(x + side * 5.4, y + 2.6, z + 4.6, 1.15, 1.15, 1.15, 0.4, '#ffca6a', '#ffca6a', 1.1);
        B.cone(x + side * 5.4, y + 3.75, z + 4.6, 1.15, 0.9, '#5d6b7d', 4, 0, 0.4);
      }
    }
    // Wreck of the Ninth Bell
    {
      const x = -95, z = 165, y = Math.max(W.height(x, z), -0.6);
      const T = xf(x, y, z, 0.65, 0, 0.16);
      const hull = [[-3.4, 0, -10], [3.4, 0, -10], [2.2, 0, 9], [-2.2, 0, 9],
                    [-4.2, 3.6, -10.5], [4.2, 3.6, -10.5], [3.0, 3.6, 10.5], [-3.0, 3.6, 10.5]].map(T);
      B.quad(hull[4], hull[5], hull[6], hull[7], '#8a6238');
      B.quad(hull[3], hull[2], hull[6], hull[7], '#7a5230');
      B.quad(hull[1], hull[0], hull[4], hull[5], '#7a5230');
      B.quad(hull[2], hull[1], hull[5], hull[6], '#6e4a2c');
      B.quad(hull[0], hull[3], hull[7], hull[4], '#6e4a2c');
      const mast = T([0, 3.4, -1]);
      B.cyl(mast[0], mast[1], mast[2], 0.34, 0.24, 13, '#6e5236', 8);
      const yard = T([0, 13.6, -1]);
      B.box(yard[0], yard[1], yard[2], 9.5, 0.34, 0.34, 0.65, '#6e5236', '#5d4630');
      const s0 = T([-4.4, 13.4, -1]), s1 = T([4.4, 13.4, -1]), s2 = T([1.2, 6.4, -0.6]), s3 = T([-3.4, 7.4, -0.8]);
      B.quad(s0, s1, s2, s3, '#f0e6d2', 0.05);
      B.quad(s1, s0, s3, s2, '#e2d4b8', 0.05);
      const bell = T([0, 5.2, 8.6]);
      B.sphere(bell[0], bell[1], bell[2], 1.5, '#ffd166', 1.1, 0.55, 10);
      B.cyl(bell[0], bell[1] + 1.3, bell[2], 0.5, 0.7, 1.0, '#c9a24d', 8, 0.4);
    }
  }

  // ---------- dynamic geometry ----------
  function drawFigure(B, x, y, z, yaw, phase, coat, opts) {
    opts = opts || {};
    const t = opts.t || 0;
    const moving = opts.moving ? 1 : 0;
    const air = opts.air ? 1 : 0;
    // Stride: legs swing from the hip, arms counter-swing from the
    // shoulder; idle keeps a gentle sway + breathing so figures
    // never freeze. Airborne: legs trail, arms spread for balance
    // (or swept wide when gliding).
    const swing = Math.sin(phase) * 0.8 * moving;
    const idleSway = Math.sin(t * 1.9 + x * 0.7 + z * 0.3) * 0.07 * (1 - moving);
    const bob = Math.abs(Math.sin(phase)) * 0.17 * moving
      + Math.sin(t * 2.1 + x) * 0.035 * (1 - moving) * (1 - air);
    const squash = opts.squash || 0;
    const sy = 1 - squash, sxz = 1 + squash * 0.6;
    const T = xf(x, y + bob, z, yaw, opts.leanFwd || 0, opts.lean || 0);
    const P = (lx, ly, lz) => T([lx * sxz, ly * sy, lz * sxz]);
    const sph = (lx, ly, lz, r, col, glow, seg) => {
      const c = P(lx, ly, lz);
      B.sphere(c[0], c[1], c[2], r, col, 1, glow || 0, seg || 9);
    };
    // Local box; pitch swings around X through its base centre,
    // roll around Z. With top=true the box hangs DOWN from cy
    // (limbs pivot at hip/shoulder instead of ankle/wrist).
    const box = (cx, cy, cz, w, h, d, colTop, colSide, glow, pitch, roll, top) => {
      const c = Math.cos(pitch || 0), s = Math.sin(pitch || 0);
      const cr = Math.cos(roll || 0), sr = Math.sin(roll || 0);
      const corner = (lx, ly, lz) => {
        let px = lx, py = ly, pz = lz;
        let tt = px * cr - py * sr; py = px * sr + py * cr; px = tt;
        tt = py * c - pz * s; pz = py * s + pz * c; py = tt;
        return P(cx + px, cy + py, cz + pz);
      };
      const a = w / 2, b = d / 2, y0 = top ? -h : 0, y1 = top ? 0 : h;
      const v = [[-a, y0, -b], [a, y0, -b], [a, y0, b], [-a, y0, b],
                 [-a, y1, -b], [a, y1, -b], [a, y1, b], [-a, y1, b]]
        .map(p => corner(p[0], p[1], p[2]));
      const side = colSide || colTop;
      B.quad(v[4], v[5], v[6], v[7], colTop, glow);
      B.quad(v[3], v[2], v[6], v[7], side, glow);
      B.quad(v[1], v[0], v[4], v[5], side, glow);
      B.quad(v[2], v[1], v[5], v[6], side, glow);
      B.quad(v[0], v[3], v[7], v[4], side, glow);
    };
    const skin = opts.skin || '#f2c49b';
    const hair = opts.hair || '#6b4632';
    const trim = opts.trim || '#ffd166';
    const dark = '#3e3e58';
    // ---- legs: trousers from the hip, cuffed boots with toe caps.
    // Foot lands forward (+z) when its leg swings forward.
    for (const side of [-1, 1]) {
      const legSwing = (side < 0 ? swing : -swing) + idleSway * side;
      const pitch = air ? 0.55 + side * 0.18 : -legSwing;
      box(side * 0.42, 2.02, 0, 0.54, 1.5, 0.6, '#4a4a68', dark, 0, pitch, side * 0.03, true);
      const fy = 2.02 - Math.cos(pitch) * 1.5, fz = -Math.sin(pitch) * 1.5;
      box(side * 0.42, Math.max(fy - 0.42, 0.02), fz + 0.18, 0.58, 0.46, 1.0,
        '#6b4a30', '#54382a', 0, air ? pitch * 0.7 : 0);
      box(side * 0.42, Math.max(fy - 0.02, 0.44), fz + 0.02, 0.62, 0.3, 0.66,
        '#8a6238', '#75522e', 0, air ? pitch * 0.7 : 0); // boot cuff
    }
    // ---- torso: layered coat — skirt, chest, cream shirt front,
    // gold-trimmed lapels, buttons, belt with buckle, satchel strap.
    box(0, 1.8, 0, 1.95, 1.55, 1.22, coat, coat);
    box(0, 1.72, 0, 2.05, 0.3, 1.3, trim, trim, 0.15);            // hem trim
    box(0, 3.18, 0, 1.6, 1.3, 1.05, coat, coat);
    box(0, 3.3, 0.5, 0.78, 1.05, 0.14, '#fdf3dc', '#f0e0bc');     // shirt front
    for (const side of [-1, 1])
      box(side * 0.52, 3.22, 0.52, 0.3, 1.18, 0.12, trim, trim, 0.2, 0, side * 0.16); // lapels
    for (let i = 0; i < 3; i++) sph(0, 3.62 + i * 0.34, 0.6, 0.09, trim, 0.5, 6);    // buttons
    box(0, 2.92, 0, 1.74, 0.36, 1.16, '#6e4a2c', '#5d3e24');      // belt
    box(0, 2.92, 0.6, 0.52, 0.38, 0.12, trim, trim, 0.5);         // buckle
    box(0, 3.55, 0.56, 0.34, 1.7, 0.1, '#8a6238', '#75522e', 0, 0, 0.62); // strap
    box(-1.08, 2.5, 0.18, 0.62, 0.78, 0.5, '#a67c46', '#8a6238'); // satchel
    box(-1.08, 3.08, 0.18, 0.66, 0.22, 0.54, '#c98a4d', '#a67c46');
    sph(-1.08, 2.95, 0.48, 0.11, trim, 0.5, 6);
    // potion bottle glowing at the belt
    sph(0.78, 2.62, 0.42, 0.21, '#7fe0c3', 1.1, 8);
    box(0.78, 2.8, 0.42, 0.16, 0.22, 0.16, '#6e4a2c', '#5d3e24');
    // shoulders + scarf with fluttering tails
    sph(-0.92, 4.32, 0, 0.42, coat, 0, 9);
    sph(0.92, 4.32, 0, 0.42, coat, 0, 9);
    const scarf = opts.scarf || '#ffd166';
    box(0, 4.3, 0, 1.34, 0.44, 1.08, scarf, scarf, 0.12);
    box(0, 4.62, 0.34, 0.62, 0.3, 0.5, scarf, scarf, 0.12);       // scarf knot
    for (const side of [-1, 1]) {
      const flut = Math.sin(t * 5.2 + side * 1.7 + phase) * 0.16;
      const stream = (opts.capeStream || 0) * 0.55;
      const a1 = P(side * 0.3, 4.45, -0.5), a2 = P(side * 0.62, 4.45, -0.5);
      const b1 = P(side * 0.42 + flut, 3.35, -0.95 - stream);
      const b2 = P(side * 0.74 + flut, 3.35, -0.95 - stream);
      B.quad(a1, a2, b2, b1, scarf, 0.1);
      B.quad(a2, a1, b1, b2, scarf, 0.1);
    }
    // ---- arms from the shoulder, counter-swinging; skin hands,
    // gold cuffs. Lantern hand stays steadier than the free arm.
    for (const side of [-1, 1]) {
      const holdsLantern = opts.lantern && side > 0;
      let armSwing = (side < 0 ? -swing : swing) * 0.9 - idleSway * side * 1.6;
      if (holdsLantern) armSwing *= 0.35;
      const pitch = air ? (opts.glide ? 1.25 : 0.75) : -armSwing;
      const roll = side * (air ? (opts.glide ? 1.15 : 0.55) : 0.13 + Math.abs(swing) * 0.05);
      box(side * 1.02, 4.32, 0, 0.48, 1.92, 0.52, coat, coat, 0, pitch, roll, true);
      const hy = 4.32 - Math.cos(pitch) * 1.92, hz = -Math.sin(pitch) * 1.92;
      const hx = side * (1.02 + Math.sin(Math.abs(roll)) * 1.55);
      box(hx, hy + 0.28, hz, 0.56, 0.34, 0.6, trim, trim, 0.2, pitch, roll, true); // cuff
      sph(hx, hy - 0.12, hz + 0.05, 0.27, skin, 0, 8);                              // hand
      if (holdsLantern) opts._lanternAt = [hx, hy - 0.35, hz + 0.3];
    }
    // ---- head: hair mass behind/beside, ears, brows, smile.
    const headTilt = Math.sin(t * 1.3 + x) * 0.03 * (1 - moving);
    sph(0, 5.28 + headTilt, -0.14, 0.84, hair, 0, 11);            // hair back
    if (opts.longHair) box(0, 3.7, -0.62, 1.25, 1.9, 0.42, hair, hair);
    if (opts.bun) sph(0, 6.02, -0.52, 0.42, hair, 0, 9);
    sph(0, 5.26, 0.05, 0.78, skin, 0, 11);                        // face
    for (const side of [-1, 1]) {
      sph(side * 0.74, 5.24, 0.02, 0.19, skin, 0, 7);             // ears
      sph(side * 0.66, 5.5, -0.3, 0.34, hair, 0, 8);              // side hair
      sph(side * 0.29, 5.44, 0.74, 0.105, '#2a2a3a', 0.15, 7);    // eyes
      sph(side * 0.33, 5.5, 0.82, 0.04, '#ffffff', 0.7, 5);       // eye shine
      box(side * 0.29, 5.62, 0.72, 0.3, 0.09, 0.08, hair, hair, 0, 0, side * -0.18); // brows
      sph(side * 0.52, 5.1, 0.62, 0.18, '#f2a0a0', 0.1, 7);       // cheeks
    }
    sph(0, 5.2, 0.82, 0.16, '#e8a87e', 0, 7);                     // nose
    box(0, 4.96, 0.74, 0.34, 0.09, 0.08, '#b45a4a', '#b45a4a');   // smile
    if (opts.beard) {
      sph(0, 4.78, 0.42, 0.58, opts.beard, 0, 10);
      sph(0, 5.02, 0.66, 0.34, opts.beard, 0, 8);
    }
    if (opts.glasses) for (const side of [-1, 1]) {
      const g = P(side * 0.3, 5.44, 0.86);
      B.cyl(g[0], g[1] - 0.24, g[2], 0.25, 0.25, 0.48, '#c9a24d', 10, 0.4);
    }
    // ---- hat: banded brim, tapered crown, two-tone feather.
    const hat = opts.hat || '#2e7d86';
    const brim = P(0, 5.8, 0);
    B.cyl(brim[0], brim[1], brim[2], 1.22, 1.14, 0.17, hat, 14);
    const band = P(0, 5.95, 0);
    B.cyl(band[0], band[1], band[2], 0.86, 0.82, 0.3, trim, 12, 0.25);
    const crown = P(0, 6.08, 0);
    B.cone(crown[0], crown[1], crown[2], 0.8, 1.05, hat, 12);
    sph(0, 7.08, 0, 0.17, trim, 0.6, 7);                          // crown tip bead
    const fBase = P(0.66, 6.35, -0.18);
    B.cone(fBase[0], fBase[1], fBase[2], 0.21, 1.55, '#ff8fab', 7, 0.2);
    const fTip = P(0.8, 7.35, -0.34);
    B.cone(fTip[0], fTip[1], fTip[2], 0.13, 0.85, '#ffd166', 6, 0.35);
    if (opts.flower) {
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        sph(-0.72 + Math.sin(a) * 0.22, 6.0 + Math.cos(a) * 0.22, 0.42, 0.16, '#ffb7d5', 0.35, 6);
      }
      sph(-0.72, 6.0, 0.5, 0.13, '#ffd166', 0.6, 6);
    }
    // ---- cape: three fluttering strips, crimson outside with a
    // gold hem, streaming with speed.
    const capeCol = opts.cape || '#c94f6d';
    const stream = opts.capeStream || 0;
    for (let strip = -1; strip <= 1; strip++) {
      const wave = Math.sin(t * 6.3 + strip * 1.9 + phase * 1.4) * 0.22;
      const topL = P(strip * 0.56 - 0.3, 4.48, -0.58);
      const topR = P(strip * 0.56 + 0.3, 4.48, -0.58);
      const midL = P(strip * 0.68 - 0.36 + wave * 0.5, 2.95, -1.05 - stream * 0.7);
      const midR = P(strip * 0.68 + 0.36 + wave * 0.5, 2.95, -1.05 - stream * 0.7);
      const botL = P(strip * 0.8 - 0.42 + wave, 1.3 + Math.abs(strip) * 0.22, -1.55 - stream);
      const botR = P(strip * 0.8 + 0.42 + wave, 1.3 + Math.abs(strip) * 0.22, -1.55 - stream);
      B.quad(topL, topR, midR, midL, capeCol, 0.05);
      B.quad(topR, topL, midL, midR, capeCol, 0.05);
      B.quad(midL, midR, botR, botL, capeCol, 0.05);
      B.quad(midR, midL, botL, botR, capeCol, 0.05);
      const hemL = P(strip * 0.8 - 0.42 + wave, 1.02 + Math.abs(strip) * 0.22, -1.62 - stream);
      const hemR = P(strip * 0.8 + 0.42 + wave, 1.02 + Math.abs(strip) * 0.22, -1.62 - stream);
      B.quad(botL, botR, hemR, hemL, trim, 0.3);
      B.quad(botR, botL, hemL, hemR, trim, 0.3);
    }
    sph(-0.72, 4.52, -0.42, 0.2, trim, 0.6, 7);                   // cape clasps
    sph(0.72, 4.52, -0.42, 0.2, trim, 0.6, 7);
    // ---- hand lantern: framed glass, warm core, additive halo.
    if (opts.lantern && opts._lanternAt) {
      const [lx, ly, lz] = opts._lanternAt;
      const sway = Math.sin(t * 3.1 + phase) * 0.07;
      const lp = P(lx + sway, ly - 0.55, lz);
      box(lx + sway, ly - 0.12, lz, 0.1, 0.34, 0.1, '#5d3e24', '#4c3428'); // handle stem
      B.box(lp[0], lp[1] + 0.62, lp[2], 0.78, 0.16, 0.78, yaw, '#8a4a3a', '#75402f');
      B.cone(lp[0], lp[1] + 0.78, lp[2], 0.62, 0.5, '#8a4a3a', 4, 0, yaw + Math.PI / 4);
      B.box(lp[0], lp[1], lp[2], 0.64, 0.66, 0.64, yaw, '#ffca6a', '#ffb84d', 1.7);
      B.sphere(lp[0], lp[1] + 0.33, lp[2], 0.27, '#fff3cf', 1.25, 2.2, 9);
      B.box(lp[0], lp[1] - 0.16, lp[2], 0.74, 0.16, 0.74, yaw, '#8a4a3a', '#75402f');
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const post = P(lx + sway + sx * 0.34, ly - 0.55, lz + sz * 0.34);
        B.box(post[0], post[1], post[2], 0.11, 0.78, 0.11, yaw, '#5d3e24', '#4c3428');
      }
      if (opts.alpha) {
        const halo = 1.35 + Math.sin(t * 7.3) * 0.12 + (opts.night || 0) * 0.9;
        opts.alpha.sphere(lp[0], lp[1] + 0.33, lp[2], halo, '#ffca6a', 1, 1.15, 10, 6);
      }
    }
    // ---- signature props for NPCs.
    if (opts.staff) {
      const sp = P(-1.45, 0, 0.35);
      B.cyl(sp[0], sp[1], sp[2], 0.11, 0.09, 6.4, '#6e5236', 7);
      sph(-1.45, 6.62, 0.35, 0.34, '#a8ffd8', 1.5, 9);
      sph(-1.45, 6.62, 0.35, 0.18, '#ffffff', 1.8, 7);
    }
    if (opts.rod) {
      const rp = P(1.3, 2.6, 0.4), tip = P(2.6, 6.4, 2.6);
      B.quad([rp[0] - 0.07, rp[1], rp[2]], [rp[0] + 0.07, rp[1], rp[2]],
             [tip[0] + 0.04, tip[1], tip[2]], [tip[0] - 0.04, tip[1], tip[2]], '#8a6238');
      const bobber = P(2.6, 3.4 + Math.sin(t * 2.4) * 0.14, 3.4);
      B.sphere(bobber[0], bobber[1], bobber[2], 0.2, '#e0586a', 1, 0.4, 7);
    }
    if (opts.glide) {
      // aurora wing, layered feathers
      for (const side of [-1, 1]) {
        for (let f = 0; f < 3; f++) {
          const reach = 4.9 - f * 0.85, drop = f * 0.42;
          const tip = P(side * reach, 5.0 - drop + Math.sin(t * 9 + f) * 0.12, -0.9 - f * 0.35);
          const root = P(side * 0.5, 4.6, 0.35);
          const tail = P(side * (1.6 - f * 0.3), 4.55 - drop * 0.6, -1.7);
          const col = ['#7fe0c3', '#5cc8a8', '#3fae94'][f];
          B.tri(root, tip, tail, col, 0.7);
          B.tri(tip, root, tail, col, 0.7);
        }
      }
    }
  }

  function drawSkiff(B, x, y, z, yaw, roll, pitch, t) {
    const T = xf(x, y, z, yaw, pitch || 0, roll || 0);
    const hull = [[-2.3, 0, -5.6], [2.3, 0, -5.6], [1.1, 0.5, 6.4], [-1.1, 0.5, 6.4],
                  [-3.0, 1.9, -6.0], [3.0, 1.9, -6.0], [1.9, 2.2, 6.8], [-1.9, 2.2, 6.8]].map(T);
    B.quad(hull[4], hull[5], hull[6], hull[7], '#c98a4d');
    B.quad(hull[3], hull[2], hull[6], hull[7], '#2e7d86');
    B.quad(hull[1], hull[0], hull[4], hull[5], '#256b73');
    B.quad(hull[2], hull[1], hull[5], hull[6], '#2e7d86');
    B.quad(hull[0], hull[3], hull[7], hull[4], '#256b73');
    B.quad(hull[0], hull[1], hull[2], hull[3], '#1d565e');
    // painted stripe + deck crates
    const stripe = T([0, 1.55, 0]);
    B.box(stripe[0], stripe[1], stripe[2], 6.15, 0.42, 11.6, yaw, '#ffd166', '#ffd166', 0.25, pitch, roll);
    const crate = T([-1.3, 2.0, -3.6]);
    B.box(crate[0], crate[1], crate[2], 1.7, 1.7, 1.7, yaw + 0.3, '#b98d55', '#a67c46', 0, pitch, roll);
    const barrel = T([1.5, 2.0, -4.2]);
    B.cyl(barrel[0], barrel[1], barrel[2], 0.8, 0.8, 1.8, '#9a6b40', 10, 0, true);
    // mast + sail + pennant
    const mast = T([0, 1.9, 0.8]);
    B.cyl(mast[0], mast[1], mast[2], 0.26, 0.18, 9.6, '#6e5236', 8);
    const s0 = T([0, 11.2, 0.8]), s1 = T([0, 3.2, 0.8]), s2 = T([0, 3.6, -4.9]);
    B.tri(s0, s1, s2, '#fdf3dc', 0.1); B.tri(s1, s0, s2, '#f0e0bc', 0.1);
    const e0 = T([0.06, 8.6, -0.4]), e1 = T([0.06, 5.4, -0.4]), e2 = T([0.06, 7.0, -3.0]);
    B.tri(e0, e1, e2, '#2e9e8f', 0.35);
    const pen = T([0, 11.5, 0.8]);
    const wave = Math.sin(t * 7) * 0.35;
    B.tri(pen, [pen[0] + Math.cos(yaw) * 2.6, pen[1] - 0.35 + wave * 0.3, pen[2] - Math.sin(yaw) * 2.6],
          [pen[0], pen[1] - 0.85, pen[2]], '#c94f6d', 0.2);
    // bow lantern + stern lamp
    const bow = T([0, 2.6, 6.6]);
    B.box(bow[0], bow[1], bow[2], 0.66, 0.88, 0.66, yaw, '#ffca6a', '#ffca6a', 1.5);
    const stern = T([0, 2.7, -5.9]);
    B.box(stern[0], stern[1], stern[2], 0.6, 0.8, 0.6, yaw, '#ffb3c8', '#ffb3c8', 1.3);
    // curled prow
    const prow = T([0, 2.2, 7.0]);
    B.cone(prow[0], prow[1], prow[2], 0.55, 2.2, '#c9a24d', 8, 0.3);
  }

  function buildDynamic(S, t) {
    const B = new Builder();   // opaque dynamic
    const A = new Builder();   // additive / alpha dynamic
    const P = S.player;
    const night = S.night || 0;
    // player (hidden while riding: figure stands on deck instead)
    if (S.riding) {
      drawSkiff(B, P.x, P.y, P.z, P.yaw, S.skiffRoll || 0, S.skiffPitch || 0, t);
      drawFigure(B, P.x, P.y + 2.0, P.z, P.yaw, 0, '#2e7d86',
        { moving: false, lean: (S.lean || 0) * 0.6, leanFwd: S.leanFwd || 0, squash: S.squash || 0,
          lantern: true, alpha: A, night, capeStream: clamp(S.speed / 16, 0, 2.0), t });
    } else {
      drawFigure(B, P.x, P.y, P.z, P.yaw, P.walkPhase, '#2e7d86',
        { moving: S.moving && P.grounded, air: !P.grounded,
          lean: S.lean || 0, leanFwd: S.leanFwd || 0,
          squash: S.squash || 0, lantern: true, alpha: A, night, glide: S.gliding,
          capeStream: clamp(S.speed / 14, 0, 2.2), t });
      drawSkiff(B, S.skiff.x, S.skiff.y, S.skiff.z, S.skiff.yaw, S.skiff.roll || 0, S.skiff.pitch || 0, t);
    }
    // player ground marker (crucial in god view)
    const gy = Math.max(W.height(P.x, P.z), 0.05);
    A.disc(P.x, gy + 0.22, P.z, 2.5 + Math.sin(t * 4) * 0.3, '#ffd166', 0.9, 20);
    A.disc(P.x, gy + 0.24, P.z, 1.7, '#fff3cf', 0.9, 20);
    // NPCs, each with a signature silhouette: Mara's bun + glowing
    // staff + glasses, Pip's fishing rod, Sana's long hair + blossom,
    // Rook's grey beard + lantern.
    const NPC_STYLE = {
      mara: { hair: '#d8d3c8', bun: true, glasses: true, staff: true, scarf: '#ffd166', trim: '#ffd166' },
      pip: { hair: '#3a2e28', rod: true, scarf: '#fdf3dc', trim: '#8fe3a8' },
      sana: { hair: '#4a2c3a', longHair: true, flower: true, scarf: '#ffffff', trim: '#ffb7d5' },
      rook: { hair: '#9aa4b2', beard: '#c8cfd8', lantern: true, alpha: A, night, scarf: '#ffd166', trim: '#ffd166' },
    };
    for (const npc of W.NPCS) {
      const ny = Math.max(W.height(npc.x, npc.z), 0);
      drawFigure(B, npc.x, ny, npc.z, Math.atan2(P.x - npc.x, P.z - npc.z), t * 1.4 + npc.x,
        npc.color, Object.assign({ moving: false, hat: npc.color, cape: npc.color, t },
          NPC_STYLE[npc.id] || {}));
      A.disc(npc.x, ny + 0.2, npc.z, 1.9, '#10233a', 0, 14);
    }
    // star shards: spinning crystals + light pillars
    for (const sh of W.SHARDS) {
      if (sh.taken) continue;
      const bobY = sh.h + 3.1 + Math.sin(t * 2.2 + sh.id * 1.7) * 0.55;
      B.octa(sh.x, bobY, sh.z, 1.05, 1.9, '#ffd166', 1.15, t * 1.8 + sh.id);
      B.octa(sh.x, bobY, sh.z, 0.55, 1.05, '#fff3cf', 1.5, -t * 2.6 + sh.id);
      A.cyl(sh.x, sh.h + 0.2, sh.z, 0.85, 1.5, 15, '#ffd166', 10, 0.9);
      A.disc(sh.x, Math.max(sh.h, 0.05) + 0.25, sh.z, 2.6 + Math.sin(t * 3 + sh.id) * 0.4, '#ffd166', 0.8, 18);
    }
    // buoy gates
    W.GATES.forEach((g, i) => {
      const done = S.quest > 3 || (S.quest === 3 && i < S.gatesDone);
      const next = S.quest === 3 && i === S.gatesDone;
      const bob = Math.sin(t * 2 + i * 2.1) * 0.35;
      for (const side of [-1, 1]) {
        const bx = g.x + side * 7.5, bz = g.z;
        B.cyl(bx, -0.6 + bob, bz, 1.5, 1.15, 3.4, done ? '#7d94a8' : '#e0586a', 10, 0, true);
        B.cyl(bx, 2.8 + bob, bz, 0.2, 0.14, 3.4, '#6e5236', 6);
        B.sphere(bx, 6.6 + bob, bz, 0.62, next ? '#7fe0a8' : '#ffd166', 1, next ? 1.6 : 0.8, 9);
        const T = xf(bx, 5.6 + bob, bz, t * 0.8 + i, 0, 0);
        B.tri(T([0, 0.8, 0]), T([0, -0.5, 0]), T([2.4, 0.15, 0]), next ? '#7fe0a8' : '#e8a13d', 0.3);
      }
      // arch beam between buoys
      B.box(g.x, 7.6 + bob, g.z, 16.5, 0.55, 0.55, 0, next ? '#7fe0a8' : '#c9a24d', next ? '#7fe0a8' : '#c9a24d', next ? 0.9 : 0.3);
      if (next) {
        A.cyl(g.x, 0.2, g.z, 1.5, 2.5, 34, '#7fe0a8', 12, 0.95);
        A.disc(g.x, 0.3, g.z, 8 + Math.sin(t * 3.4) * 1.2, '#7fe0a8', 0.8, 24);
      }
    });
    // quest target pillar (tall: readable from god view)
    if (S.questTarget && S.mode === 'play') {
      const tx = S.questTarget.x, tz = S.questTarget.z;
      const ty = Math.max(W.height(tx, tz), 0);
      A.cyl(tx, ty + 0.2, tz, 1.05, 1.9, 52, '#ffd166', 12, 1.0);
      A.disc(tx, ty + 0.3, tz, 4.6 + Math.sin(t * 4) * 0.8, '#ffd166', 0.9, 22);
      B.octa(tx, ty + 10.5 + Math.sin(t * 2.6) * 0.8, tz, 1.15, 2.0, '#ffd166', 1.5, t * 2.2);
    }
    // lighthouse rotating sweep
    {
      const x = -155, z = -125, y = W.height(x, z) + 27.5;
      const a = t * 0.55;
      for (const dir of [0, Math.PI]) {
        const dx = Math.sin(a + dir), dz = Math.cos(a + dir);
        const tip = [x + dx * 95, y - 13, z + dz * 95];
        const px = Math.cos(a + dir), pz = -Math.sin(a + dir);
        A.tri([x, y, z], [tip[0] + px * 7, tip[1], tip[2] + pz * 7], [tip[0] - px * 7, tip[1], tip[2] - pz * 7],
          '#ffe9a8', 0.55 + night * 0.8);
      }
      B.sphere(x, y, z, 1.7, '#ffe9a8', 1, 1.6, 10);
    }
    // windmill blades
    {
      const x = -60, z = -55, y = W.height(x, z) + 10.6, zz = z + 5.2;
      for (let i = 0; i < 4; i++) {
        const a = t * 0.85 + i * Math.PI / 2;
        const tipX = x + Math.sin(a) * 8.6, tipY = y + Math.cos(a) * 8.6;
        const px = Math.cos(a), py = -Math.sin(a);
        B.quad([x + px * 0.5, y + py * 0.5, zz], [x - px * 0.5, y - py * 0.5, zz],
               [tipX - px * 1.5, tipY - py * 1.5, zz], [tipX + px * 1.5, tipY + py * 1.5, zz], '#fdf3dc', 0.06);
        B.box((x + tipX) / 2, (y + tipY) / 2 - 0.3, zz - 0.15, 0.5, 0.5, 0.3, 0, '#8a6238', '#7a5630');
      }
      B.sphere(x, y, zz + 0.3, 0.85, '#8a5a3a', 1, 0, 9);
    }
    // beacon crystal + beam
    {
      const x = 155, z = -145, y = W.height(x, z);
      const lit = S.beaconLit;
      const cy = y + 18.6 + Math.sin(t * 1.6) * 0.5;
      B.octa(x, cy, z, 2.3, 4.4, lit ? '#a8ffd8' : '#7d94a8', lit ? 1.7 : 0.25, t * (lit ? 0.9 : 0.25));
      B.octa(x, cy, z, 1.25, 2.5, lit ? '#ffffff' : '#aebfd2', lit ? 1.9 : 0.3, -t * 1.3);
      if (lit) {
        A.cyl(x, cy, z, 1.9, 4.0, 95, '#a8ffd8', 14, 1.15);
        A.disc(x, y + 1.6, z, 13 + Math.sin(t * 2.4) * 1.6, '#a8ffd8', 0.7, 26);
      }
    }
    // fountain sparkle column
    A.cyl(0, W.height(0, 55) + 3.6, 55, 0.5, 1.1, 2.6, '#8fe3ff', 8, 0.8);
    return { opaque: B, alpha: A };
  }

  function palette(sun) {
    const day = clamp((sun + 0.25) / 0.75, 0, 1);
    const dusk = clamp(1 - Math.abs(sun) * 2.6, 0, 1);
    return {
      day, dusk,
      skyTop: mixc('#070d2c', '#2f6fd0', day),
      skyMid: mixc('#1a2a63', '#7fc4ec', day),
      horizon: mixc(mixc('#24306e', '#cfe8f5', day), '#ff9a5c', dusk * 0.72),
      fog: mixc(mixc('#1c2a55', '#bcd9ea', day), '#e8a06a', dusk * 0.5),
      sunColor: mixc('#8fa8d8', '#fff0d0', day).map(v => v * (0.35 + day * 0.85 + dusk * 0.25)),
      skyAmb: mixc('#46598f', '#cfe6f7', day).map(v => v * 0.78),
      groundAmb: mixc('#2a3860', '#8fae82', day).map(v => v * 0.68),
      deep: mixc('#0d2c52', '#14608e', day),
      shallow: mixc('#1d5a86', '#2fb3c9', day),
    };
  }

  let dynBuf = null, dynAlphaBuf = null, particleBuf = null;
  function uploadDynamic(builder, existing) {
    const arr = new Float32Array(builder.data);
    if (!existing) existing = { buf: gl.createBuffer(), count: 0 };
    gl.bindBuffer(gl.ARRAY_BUFFER, existing.buf);
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.DYNAMIC_DRAW);
    existing.count = builder.data.length / 10;
    return existing;
  }
  function bindSolid(prog, bufObj, mvp, env, alpha, offset) {
    gl.useProgram(prog.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, bufObj.buf);
    const stride = 40;
    const loc = name => gl.getAttribLocation(prog.p, name);
    const setup = (name, size, off) => {
      const l = loc(name);
      if (l >= 0) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride, off); }
    };
    setup('aPos', 3, 0); setup('aNorm', 3, 12); setup('aColor', 3, 24); setup('aGlow', 1, 36);
    gl.uniformMatrix4fv(prog.u.uMVP, false, mvp);
    gl.uniform3fv(prog.u.uSunDir, env.sunDir);
    gl.uniform3fv(prog.u.uSunColor, env.pal.sunColor);
    gl.uniform3fv(prog.u.uSkyAmb, env.pal.skyAmb);
    gl.uniform3fv(prog.u.uGroundAmb, env.pal.groundAmb);
    gl.uniform3fv(prog.u.uFogColor, env.pal.fog);
    gl.uniform2fv(prog.u.uFog, env.fog);
    gl.uniform3fv(prog.u.uCamPos, env.camPos);
    gl.uniform1f(prog.u.uAlpha, alpha);
    gl.uniform1f(prog.u.uGlowBoost, env.glowBoost);
    gl.uniform3fv(prog.u.uOffset, offset || [0, 0, 0]);
    gl.drawArrays(gl.TRIANGLES, 0, bufObj.count);
  }

  function draw(ctx, cw, ch, S) {
    const t = S.t;
    const sunAngle = (S.timeOfDay - 0.25) * Math.PI * 2;
    const sunH = Math.sin(sunAngle);
    const pal = palette(sunH);
    const night = clamp(1 - pal.day * 1.6, 0, 1);
    ctx.clearRect(0, 0, cw, ch);
    if (!glOK) {
      ctx.fillStyle = '#0a1030'; ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = '#fff'; ctx.font = '700 22px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('WebGL is unavailable in this browser.', cw / 2, ch / 2);
      drawHUD(ctx, cw, ch, S, night);
      return;
    }
    if (!staticBuf) { buildStatic(); window.__owTris = { static: staticBuf.count / 3, alpha: alphaBuf.count / 3, water: waterBuf.count / 3, cloud: cloudBuf.count / 3, flowers: flowerPts.count }; }
    if (glCanvas.width !== cw) { glCanvas.width = cw; glCanvas.height = ch; }
    gl.viewport(0, 0, cw, ch);

    // ---- god-orbit camera: yaw / pitch / distance from main.js ----
    const P = S.player;
    const camYaw = S.cam.yaw, camPitch = clamp(S.cam.pitch, -0.04, 1.46), camDist = S.cam.dist;
    const focus = [S.camFocus ? S.camFocus.x : P.x,
                   (S.camFocus ? S.camFocus.y : P.y + 4.5) - (S.camDip || 0),
                   S.camFocus ? S.camFocus.z : P.z];
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    let camPos = [focus[0] - fx * Math.cos(camPitch) * camDist,
                  focus[1] + Math.sin(camPitch) * camDist,
                  focus[2] - fz * Math.cos(camPitch) * camDist];
    const groundAtCam = W.height(camPos[0], camPos[2]) + 2.6;
    if (camPos[1] < groundAtCam) camPos[1] = groundAtCam;
    if (S.camShake > 0.01) {
      camPos[0] += (Math.random() - 0.5) * S.camShake * 1.6;
      camPos[1] += (Math.random() - 0.5) * S.camShake * 1.2;
    }
    const fov = 0.98 * (1 + (S.fovKick || 0) * 0.13);
    const mvp = mul(perspective(fov, cw / ch, 0.5, 2400), lookAt(camPos, focus, [0, 1, 0]));
    const sunDir = (() => {
      const v = [Math.cos(sunAngle) * 0.72, Math.max(sunH, -0.35) * 0.95 + 0.22, -0.45];
      const l = Math.hypot(v[0], v[1], v[2]);
      return [v[0] / l, v[1] / l, v[2] / l];
    })();
    const fogNear = 120 + camDist * 0.85, fogFar = 540 + camDist * 2.1;
    const env = { pal, sunDir, camPos, fog: [fogNear, fogFar], glowBoost: 0.55 + night * 1.15 };

    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    // sky dome
    gl.depthMask(false);
    gl.useProgram(progSky.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, skyBuf.buf);
    {
      const l = gl.getAttribLocation(progSky.p, 'aPos');
      gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 0, 0);
    }
    gl.uniformMatrix4fv(progSky.u.uMVP, false, mvp);
    gl.uniform3fv(progSky.u.uCamPos, camPos);
    gl.uniform3fv(progSky.u.uTop, pal.skyTop);
    gl.uniform3fv(progSky.u.uMid, pal.skyMid);
    gl.uniform3fv(progSky.u.uHorizon, pal.horizon);
    gl.uniform3fv(progSky.u.uSunDir, sunDir);
    gl.uniform1f(progSky.u.uNight, night);
    gl.uniform1f(progSky.u.uAurora, clamp(night * 0.9 + (S.beaconLit ? 0.4 : 0), 0, 1));
    gl.uniform1f(progSky.u.uTime, t);
    gl.uniform1f(progSky.u.uDusk, pal.dusk);
    gl.drawArrays(gl.TRIANGLES, 0, skyBuf.count);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    // opaque world + dynamic
    bindSolid(progSolid, staticBuf, mvp, env, 1);
    const dyn = buildDynamic(S, t);
    dynBuf = uploadDynamic(dyn.opaque, dynBuf);
    bindSolid(progSolid, dynBuf, mvp, env, 1);

    // water
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(progWater.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, waterBuf.buf);
    {
      const lp = gl.getAttribLocation(progWater.p, 'aPos');
      const ls = gl.getAttribLocation(progWater.p, 'aShore');
      gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 16, 0);
      gl.enableVertexAttribArray(ls); gl.vertexAttribPointer(ls, 1, gl.FLOAT, false, 16, 12);
    }
    gl.uniformMatrix4fv(progWater.u.uMVP, false, mvp);
    gl.uniform3fv(progWater.u.uDeep, pal.deep);
    gl.uniform3fv(progWater.u.uShallow, pal.shallow);
    gl.uniform3fv(progWater.u.uSunDir, sunDir);
    gl.uniform3fv(progWater.u.uCamPos, camPos);
    gl.uniform3fv(progWater.u.uFogColor, pal.fog);
    gl.uniform2fv(progWater.u.uFog, env.fog);
    gl.uniform1f(progWater.u.uTime, t);
    gl.uniform1f(progWater.u.uNight, night);
    gl.drawArrays(gl.TRIANGLES, 0, waterBuf.count);

    // clouds drifting
    const drift = ((t * 2.2) % 820) - 410;
    bindSolid(progSolid, cloudBuf, mvp, env, (0.22 + pal.day * 0.26) * clamp(1 - (camDist - 80) / 200, 0.12, 1), [drift, 0, 0]);
    // static alpha (shadows / waterfall / rainbow)
    bindSolid(progSolid, alphaBuf, mvp, env, 0.34);
    // dynamic additive beams / markers
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    dynAlphaBuf = uploadDynamic(dyn.alpha, dynAlphaBuf);
    bindSolid(progSolid, dynAlphaBuf, mvp, env, 0.20);

    // flowers + particles as points
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const drawPoints = (bufObj, alphaScale) => {
      gl.useProgram(progPoint.p);
      gl.bindBuffer(gl.ARRAY_BUFFER, bufObj.buf);
      const stride = 32;
      const setup = (name, size, off) => {
        const l = gl.getAttribLocation(progPoint.p, name);
        if (l >= 0) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride, off); }
      };
      setup('aPos', 3, 0); setup('aColor', 4, 12); setup('aSize', 1, 28);
      gl.uniformMatrix4fv(progPoint.u.uMVP, false, mvp);
      gl.uniform3fv(progPoint.u.uCamPos, camPos);
      gl.drawArrays(gl.POINTS, 0, bufObj.count);
      void alphaScale;
    };
    drawPoints(flowerPts);
    {
      const arr = [];
      for (const pt of S.particles) {
        const c = hexRgb(pt.color || '#ffffff');
        const lifeT = clamp(pt.life / Math.max(pt.maxLife, 0.01), 0, 1);
        const a = Math.sin(Math.min(lifeT, 1) * Math.PI) * 0.95;
        arr.push(pt.x, pt.y, pt.z, c[0], c[1], c[2], a, (pt.size || 0.25) * 1.5);
      }
      if (!particleBuf) particleBuf = { buf: gl.createBuffer(), count: 0 };
      gl.bindBuffer(gl.ARRAY_BUFFER, particleBuf.buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.DYNAMIC_DRAW);
      particleBuf.count = arr.length / 8;
      if (particleBuf.count) drawPoints(particleBuf);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // screen-space markers: NPC "!" and quest diamond when off-centre
    drawMarkers(ctx, cw, ch, S, mvp, t);
    drawHUD(ctx, cw, ch, S, night);
  }

  function project(mvp, x, y, z, cw, ch) {
    const vx = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
    const vy = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
    const vw = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
    if (vw <= 0.1) return null;
    return { x: (vx / vw * 0.5 + 0.5) * cw, y: (0.5 - vy / vw * 0.5) * ch, behind: false };
  }
  function drawMarkers(ctx, cw, ch, S, mvp, t) {
    if (S.mode !== 'play') return;
    ctx.save();
    ctx.textAlign = 'center';
    for (const npc of W.NPCS) {
      const d = Math.hypot(npc.x - S.player.x, npc.z - S.player.z);
      if (d > 130) continue;
      const p = project(mvp, npc.x, Math.max(W.height(npc.x, npc.z), 0) + 8.2 + Math.sin(t * 3 + npc.x) * 0.35, npc.z, cw, ch);
      if (!p || p.x < -40 || p.x > cw + 40 || p.y < -40 || p.y > ch + 40) continue;
      const questNpc = S.quest === 0 && npc.id === 'mara';
      ctx.fillStyle = questNpc ? '#ffd166' : 'rgba(234,244,255,0.92)';
      ctx.strokeStyle = 'rgba(10,20,44,0.85)'; ctx.lineWidth = 3.4;
      ctx.font = '900 ' + (questNpc ? 30 : 21) + 'px "Segoe UI",system-ui,sans-serif';
      ctx.strokeText(questNpc ? '!' : '·', p.x, p.y);
      ctx.fillText(questNpc ? '!' : '·', p.x, p.y);
    }
    ctx.restore();
  }

  // ---------- HUD (2D overlay) ----------
  function panel(ctx, x, y, w, h, r) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 14; ctx.shadowOffsetY = 4;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r || 12);
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, 'rgba(22,36,72,0.78)'); g.addColorStop(1, 'rgba(8,14,36,0.80)');
    ctx.fillStyle = g; ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,209,102,0.42)'; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r || 12); ctx.stroke();
    ctx.strokeStyle = 'rgba(170,225,255,0.20)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(x + 3, y + 3, w - 6, h - 6, Math.max(4, (r || 12) - 3)); ctx.stroke();
  }
  function drawHUD(ctx, cw, ch, S, night) {
    const t = S.t;
    ctx.textBaseline = 'alphabetic';
    if (S.mode === 'title') { drawTitle(ctx, cw, ch, S); return; }

    // compass strip
    const compW = Math.min(520, cw * 0.44), compX = cw / 2 - compW / 2;
    panel(ctx, compX, 14, compW, 34, 17);
    ctx.save(); ctx.beginPath(); ctx.roundRect(compX, 14, compW, 34, 17); ctx.clip();
    const dirs = [[Math.PI, 'N'], [3 * Math.PI / 4, 'NE'], [Math.PI / 2, 'E'], [Math.PI / 4, 'SE'],
                  [0, 'S'], [-Math.PI / 4, 'SW'], [-Math.PI / 2, 'W'], [-3 * Math.PI / 4, 'NW']];
    ctx.textAlign = 'center'; ctx.font = '700 14px "Segoe UI",system-ui,sans-serif';
    for (const [ang, label] of dirs) {
      let rel = ang - S.cam.yaw;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      const x = cw / 2 + rel / 1.15 * (compW / 2);
      if (x < compX + 12 || x > compX + compW - 12) continue;
      ctx.fillStyle = label === 'N' ? '#ffd166' : 'rgba(230,244,255,0.85)';
      ctx.fillText(label, x, 37);
    }
    ctx.fillStyle = 'rgba(220,240,255,0.4)';
    for (let i = 0; i < 24; i++) {
      let rel = i * Math.PI / 12 - S.cam.yaw;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      const x = cw / 2 + rel / 1.15 * (compW / 2);
      if (x < compX + 8 || x > compX + compW - 8) continue;
      ctx.fillRect(x - 0.7, 42, 1.4, i % 6 === 0 ? 6 : 3.5);
    }
    if (S.questTarget) {
      let rel = Math.atan2(S.questTarget.x - S.player.x, S.questTarget.z - S.player.z) - S.cam.yaw;
      while (rel > Math.PI) rel -= Math.PI * 2;
      while (rel < -Math.PI) rel += Math.PI * 2;
      const x = clamp(cw / 2 + rel / 1.15 * (compW / 2), compX + 14, compX + compW - 14);
      ctx.fillStyle = '#ffd166';
      ctx.save(); ctx.translate(x, 31); ctx.rotate(Math.PI / 4); ctx.fillRect(-5, -5, 10, 10); ctx.restore();
    }
    ctx.restore();
    ctx.fillStyle = '#fff'; ctx.beginPath();
    ctx.moveTo(cw / 2 - 6, 52); ctx.lineTo(cw / 2 + 6, 52); ctx.lineTo(cw / 2, 60); ctx.closePath(); ctx.fill();

    // camera mode chip
    const camLabel = { follow: '🎥 1 · FOLLOW CAM', god: '👁 2 · GOD VIEW — drag / wheel / Q·E', orbit: '🛰 3 · FREE ORBIT' }[S.camMode || 'follow'];
    ctx.font = '800 12.5px "Segoe UI",system-ui,sans-serif';
    const camW = ctx.measureText(camLabel).width + 34;
    panel(ctx, cw / 2 - camW / 2, 56, camW, 28, 14);
    ctx.fillStyle = S.camMode === 'god' ? '#ffd166' : '#dff2ff'; ctx.textAlign = 'center';
    ctx.fillText(camLabel, cw / 2, 74);
    // quest tracker
    const q = W.QUESTS[Math.min(S.quest, W.QUESTS.length - 1)];
    panel(ctx, 16, 16, 318, 86, 14);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffd166'; ctx.font = '800 13px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('✦ QUEST ' + (Math.min(S.quest + 1, 6)) + ' / 6 — ' + q.title.toUpperCase(), 32, 40);
    ctx.fillStyle = '#eaf4ff'; ctx.font = '600 15.5px "Segoe UI",system-ui,sans-serif';
    wrapText(ctx, S.questText, 32, 63, 288, 19, 2);
    for (let i = 0; i < 6; i++) {
      ctx.save(); ctx.translate(38 + i * 22, 92); ctx.rotate(Math.PI / 4);
      ctx.fillStyle = i < S.quest ? '#7fe0a8' : i === S.quest ? '#ffd166' : 'rgba(255,255,255,0.22)';
      const ps = i === S.quest ? 6.4 + Math.sin(t * 5) * 1.1 : 5.2;
      ctx.fillRect(-ps / 2, -ps / 2, ps, ps); ctx.restore();
    }
    // shards + clock
    panel(ctx, cw - 232, 16, 216, 46, 14);
    ctx.fillStyle = '#ffd166'; ctx.font = '800 17px "Segoe UI",system-ui,sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('◆ ' + S.shards + ' / 5 shards', cw - 214, 45);
    const hour = Math.floor(S.timeOfDay * 24), min = Math.floor((S.timeOfDay * 24 - hour) * 60);
    ctx.fillStyle = 'rgba(234,244,255,0.85)'; ctx.font = '600 13px "Segoe UI",system-ui,sans-serif';
    ctx.fillText((night > 0.4 ? '☾ ' : '☀ ') + String(hour).padStart(2, '0') + ':' + String(min).padStart(2, '0'), cw - 72, 45);

    // minimap
    drawMinimap(ctx, cw, ch, S, 196);
    // speed / mode chip
    panel(ctx, 16, ch - 58, 252, 42, 12);
    ctx.fillStyle = '#eaf4ff'; ctx.font = '700 14.5px "Segoe UI",system-ui,sans-serif'; ctx.textAlign = 'left';
    ctx.fillText(S.riding ? '⛵ Hover-skiff · ' + Math.round(S.speed * 3.6) + ' km/h'
                          : '🥾 On foot · ' + Math.round(S.speed * 3.6) + ' km/h', 30, ch - 31);
    // stamina bar
    if (!S.riding) {
      ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.beginPath(); ctx.roundRect(30, ch - 24, 150, 6, 3); ctx.fill();
      ctx.fillStyle = '#7fe0a8'; ctx.beginPath(); ctx.roundRect(30, ch - 24, 150 * clamp(S.stamina, 0, 1), 6, 3); ctx.fill();
    }
    // controls hint
    ctx.fillStyle = 'rgba(230,244,255,0.72)'; ctx.font = '600 12.5px "Segoe UI",system-ui,sans-serif'; ctx.textAlign = 'right';
    ctx.fillText('1 follow · 2 GOD VIEW · 3 orbit · drag rotate · wheel zoom · Q/E tilt · WASD move · E talk · F skiff · M chart', cw - 232, ch - 18);

    // tutorial coach card
    if (S.tutorial) {
      const wdt = 430, x = cw / 2 - wdt / 2, y = ch - 128;
      panel(ctx, x, y, wdt, 56, 14);
      ctx.strokeStyle = 'rgba(255,209,102,' + (0.55 + Math.sin(t * 4) * 0.3) + ')'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(x, y, wdt, 56, 14); ctx.stroke();
      ctx.fillStyle = '#ffd166'; ctx.font = '800 12px "Segoe UI",system-ui,sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('STEP ' + S.tutorial.step + ' / 4', cw / 2, y + 20);
      ctx.fillStyle = '#fff'; ctx.font = '700 16.5px "Segoe UI",system-ui,sans-serif';
      ctx.fillText(S.tutorial.text, cw / 2, y + 43);
    }
    // interact prompt
    if (S.prompt && !S.dialogue) {
      ctx.font = '700 15px "Segoe UI",system-ui,sans-serif';
      const tw = ctx.measureText(S.prompt).width;
      panel(ctx, cw / 2 - tw / 2 - 18, ch - 196, tw + 36, 38, 19);
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
      ctx.fillText(S.prompt, cw / 2, ch - 171);
    }
    // region banner
    if (S.banner && S.banner.alpha > 0.02) {
      ctx.save(); ctx.globalAlpha = clamp(S.banner.alpha, 0, 1); ctx.textAlign = 'center';
      ctx.fillStyle = '#ffd166'; ctx.font = '800 14px "Segoe UI",system-ui,sans-serif';
      ctx.fillText('✦  DISCOVERED  ✦', cw / 2, ch * 0.20);
      ctx.strokeStyle = 'rgba(255,209,102,0.75)'; ctx.lineWidth = 1.6;
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cw / 2 + dir * 108, ch * 0.20 - 5);
        ctx.lineTo(cw / 2 + dir * 238, ch * 0.20 - 5); ctx.stroke();
        ctx.save(); ctx.translate(cw / 2 + dir * 248, ch * 0.20 - 5); ctx.rotate(Math.PI / 4);
        ctx.fillStyle = '#ffd166'; ctx.fillRect(-4, -4, 8, 8); ctx.restore();
      }
      ctx.fillStyle = '#fff'; ctx.font = '900 42px Georgia,"Times New Roman",serif';
      ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = 14;
      ctx.fillText(S.banner.text, cw / 2, ch * 0.20 + 48);
      ctx.restore();
    }
    // dialogue
    if (S.dialogue) {
      const wdt = Math.min(760, cw - 80), x = cw / 2 - wdt / 2, y = ch - 168;
      panel(ctx, x, y, wdt, 104, 16);
      ctx.fillStyle = '#ffd166'; ctx.font = '800 15px "Segoe UI",system-ui,sans-serif'; ctx.textAlign = 'left';
      ctx.fillText(S.dialogue.name, x + 24, y + 30);
      ctx.fillStyle = '#f2f7ff'; ctx.font = '600 17px "Segoe UI",system-ui,sans-serif';
      wrapText(ctx, S.dialogue.shown != null ? S.dialogue.text.slice(0, S.dialogue.shown) : S.dialogue.text, x + 24, y + 57, wdt - 48, 22, 2);
      ctx.fillStyle = 'rgba(230,244,255,0.7)'; ctx.font = '600 12.5px "Segoe UI",system-ui,sans-serif'; ctx.textAlign = 'right';
      ctx.fillText('E / click ▸', x + wdt - 20, y + 90);
    }
    if (S.mapOpen) drawChart(ctx, cw, ch, S);
    if (S.mode === 'complete') drawComplete(ctx, cw, ch, S);
  }
  function wrapText(ctx, text, x, y, maxW, lh, maxLines) {
    const words = String(text).split(' ');
    let line = '', lines = 0;
    for (const word of words) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, y + lines * lh); lines++; line = word;
        if (lines >= maxLines) return;
      } else line = test;
    }
    if (line && lines < maxLines) ctx.fillText(line, x, y + lines * lh);
  }
  function mapXY(x, z, cx, cy, scale) { return [cx + x * scale, cy + z * scale]; }
  function drawMinimap(ctx, cw, ch, S, size) {
    const cx = cw - size / 2 - 18, cy = ch - size / 2 - 44, R = size / 2;
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.clip();
    const seaG = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R);
    seaG.addColorStop(0, '#1d5a86'); seaG.addColorStop(1, '#102f52');
    ctx.fillStyle = seaG; ctx.fillRect(cx - R, cy - R, size, size);
    ctx.strokeStyle = 'rgba(140,210,240,0.20)'; ctx.lineWidth = 1;
    for (let ring = 1; ring <= 3; ring++) { ctx.beginPath(); ctx.arc(cx, cy, R * ring / 3.4, 0, 7); ctx.stroke(); }
    const scale = R / 275;
    // land blobs
    for (const isl of W.ISLANDS) {
      const [ix, iy] = mapXY(isl.x, isl.z, cx, cy, scale);
      ctx.fillStyle = { meadow: '#4d9e57', sakura: '#7ab56a', desert: '#d9b26a', snow: '#dfeaf4', rock: '#8b93a3', falls: '#3f9668' }[isl.biome] || '#4d9e57';
      ctx.beginPath(); ctx.arc(ix, iy, isl.r * scale * 0.92, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(238,217,164,0.75)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(ix, iy, isl.r * scale * 0.92, 0, 7); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.beginPath(); ctx.arc(ix - isl.r * scale * 0.3, iy - isl.r * scale * 0.34, isl.r * scale * 0.42, 0, 7); ctx.fill();
    }
    // roads
    ctx.strokeStyle = 'rgba(240,214,160,0.85)'; ctx.lineWidth = 2;
    for (const road of W.ROADS) {
      ctx.beginPath();
      road.forEach(([x, z], i) => { const [mx, my] = mapXY(x, z, cx, cy, scale); i ? ctx.lineTo(mx, my) : ctx.moveTo(mx, my); });
      ctx.stroke();
    }
    // gold route to target
    if (S.questTarget) {
      const [px, py] = mapXY(S.player.x, S.player.z, cx, cy, scale);
      const [tx, ty] = mapXY(S.questTarget.x, S.questTarget.z, cx, cy, scale);
      ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2.4; ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = -S.t * 26;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffd166';
      ctx.save(); ctx.translate(tx, ty); ctx.rotate(Math.PI / 4);
      const pulse = 6 + Math.sin(S.t * 5) * 1.6; ctx.fillRect(-pulse / 2, -pulse / 2, pulse, pulse); ctx.restore();
    }
    for (const lm of W.LANDMARKS) {
      const [mx, my] = mapXY(lm.x, lm.z, cx, cy, scale);
      ctx.fillStyle = S.discovered.has(lm.id) ? '#fff' : 'rgba(255,255,255,0.45)';
      ctx.beginPath(); ctx.arc(mx, my, 3, 0, 7); ctx.fill();
    }
    for (const sh of W.SHARDS) {
      if (sh.taken) continue;
      const [mx, my] = mapXY(sh.x, sh.z, cx, cy, scale);
      ctx.fillStyle = 'rgba(255,209,102,0.9)';
      ctx.save(); ctx.translate(mx, my); ctx.rotate(Math.PI / 4); ctx.fillRect(-2.4, -2.4, 4.8, 4.8); ctx.restore();
    }
    // player arrow
    const [px, py] = mapXY(S.player.x, S.player.z, cx, cy, scale);
    ctx.save(); ctx.translate(px, py); ctx.rotate(Math.atan2(Math.sin(S.player.yaw), -Math.cos(S.player.yaw)));
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#173d63'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3.4); ctx.lineTo(-6, 7); ctx.closePath();
    ctx.fill(); ctx.stroke(); ctx.restore();
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,209,102,0.75)'; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.stroke();
    ctx.strokeStyle = 'rgba(180,225,255,0.35)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(cx, cy, R - 4, 0, 7); ctx.stroke();
    ctx.fillStyle = '#ffd166'; ctx.font = '800 13px "Segoe UI",system-ui,sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('N', cx, cy - R + 16);
    ctx.fillStyle = 'rgba(234,244,255,0.85)'; ctx.font = '600 11.5px "Segoe UI",system-ui,sans-serif';
    ctx.fillText(S.regionName || 'Aurora Archipelago', cx, cy + R - 8);
  }
  function drawChart(ctx, cw, ch, S) {
    ctx.fillStyle = 'rgba(6,12,30,0.72)'; ctx.fillRect(0, 0, cw, ch);
    const wdt = Math.min(860, cw - 70), hgt = Math.min(640, ch - 70);
    const x0 = cw / 2 - wdt / 2, y0 = ch / 2 - hgt / 2;
    ctx.fillStyle = '#e9dcbc'; ctx.beginPath(); ctx.roundRect(x0, y0, wdt, hgt, 18); ctx.fill();
    ctx.strokeStyle = '#a98d55'; ctx.lineWidth = 3; ctx.stroke();
    ctx.save(); ctx.beginPath(); ctx.roundRect(x0 + 8, y0 + 8, wdt - 16, hgt - 16, 14); ctx.clip();
    ctx.fillStyle = '#a8c8d8'; ctx.fillRect(x0, y0, wdt, hgt);
    const scale = Math.min(wdt, hgt) / 560, cx = cw / 2, cy = ch / 2 + 12;
    // terrain wash
    for (let gz = -260; gz <= 260; gz += 13) for (let gx = -260; gx <= 260; gx += 13) {
      const h = W.height(gx, gz);
      if (h < 0.9) continue;
      const [mx, my] = mapXY(gx, gz, cx, cy, scale);
      const bm = W.biomeAt(gx, gz, h);
      ctx.fillStyle = h < 2.0 ? '#e6d29a'
        : h > 24 ? '#f2f7fc' : h > 15 ? '#9db87e'
        : { meadow: '#79b96a', sakura: '#a9cc8d', desert: '#e2c586', snow: '#e8f0f8', rock: '#a8b0a4', falls: '#5da873', sand: '#e6d29a' }[bm] || '#79b96a';
      ctx.fillRect(mx - 7 * scale * 2, my - 7 * scale * 2, 14 * scale * 2, 14 * scale * 2);
    }
    ctx.strokeStyle = '#b98d4f'; ctx.lineWidth = 3; ctx.setLineDash([7, 5]);
    for (const road of W.ROADS) {
      ctx.beginPath();
      road.forEach(([x, z], i) => { const [mx, my] = mapXY(x, z, cx, cy, scale); i ? ctx.lineTo(mx, my) : ctx.moveTo(mx, my); });
      ctx.stroke();
    }
    ctx.setLineDash([]);
    if (S.questTarget) {
      const [px, py] = mapXY(S.player.x, S.player.z, cx, cy, scale);
      const [tx, ty] = mapXY(S.questTarget.x, S.questTarget.z, cx, cy, scale);
      ctx.strokeStyle = '#c94f6d'; ctx.lineWidth = 3.4; ctx.setLineDash([9, 7]);
      ctx.lineDashOffset = -S.t * 30;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(tx, ty); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.textAlign = 'center';
    for (const lm of W.LANDMARKS) {
      const [mx, my] = mapXY(lm.x, lm.z, cx, cy, scale);
      ctx.fillStyle = '#7a4a21'; ctx.font = '15px "Segoe UI",sans-serif';
      ctx.fillText(lm.icon, mx, my - 8);
      ctx.fillStyle = '#4a3418'; ctx.font = '700 12.5px Georgia,serif';
      ctx.fillText(lm.name, mx, my + 10);
    }
    const [px, py] = mapXY(S.player.x, S.player.z, cx, cy, scale);
    ctx.fillStyle = '#c94f6d'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(px, py, 7 + Math.sin(S.t * 5) * 1.4, 0, 7); ctx.fill(); ctx.stroke();
    ctx.restore();
    // compass rose, bottom-right of the chart
    const crx = x0 + wdt - 74, cry = y0 + hgt - 84;
    ctx.save(); ctx.translate(crx, cry);
    for (let i = 0; i < 8; i++) {
      ctx.save(); ctx.rotate(i * Math.PI / 4);
      ctx.fillStyle = i % 2 ? '#a98d55' : '#7a4a21';
      ctx.beginPath(); ctx.moveTo(0, i % 2 ? -26 : -40); ctx.lineTo(6, 0); ctx.lineTo(-6, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#c94f6d'; ctx.beginPath(); ctx.arc(0, 0, 6, 0, 7); ctx.fill();
    ctx.fillStyle = '#4a3418'; ctx.font = '900 17px Georgia,serif'; ctx.textAlign = 'center';
    ctx.fillText('N', 0, -48);
    ctx.restore();
    ctx.fillStyle = '#4a3418'; ctx.textAlign = 'center';
    ctx.font = '900 30px Georgia,"Times New Roman",serif';
    ctx.fillText('Chart of the Aurora Archipelago', cw / 2, y0 + 42);
    ctx.font = '600 13.5px "Segoe UI",system-ui,sans-serif'; ctx.fillStyle = '#7a5c2e';
    ctx.fillText('Gold dashes on the minimap · crimson route here · M or ESC to close', cw / 2, y0 + hgt - 18);
  }
  function drawTitle(ctx, cw, ch, S) {
    const t = S.t;
    const g = ctx.createLinearGradient(0, ch * 0.42, 0, ch);
    g.addColorStop(0, 'rgba(6,12,34,0)'); g.addColorStop(1, 'rgba(6,12,34,0.82)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, cw, ch);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd166'; ctx.font = '800 16px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('✦  A N   O P E N - W O R L D   A D V E N T U R E  ✦', cw / 2, ch * 0.155);
    ctx.save();
    ctx.shadowColor = 'rgba(80,220,255,0.65)'; ctx.shadowBlur = 34;
    const titleGrad = ctx.createLinearGradient(0, ch * 0.17, 0, ch * 0.36);
    titleGrad.addColorStop(0, '#ffffff'); titleGrad.addColorStop(0.55, '#bfe9ff'); titleGrad.addColorStop(1, '#7fe0c3');
    ctx.fillStyle = titleGrad;
    ctx.font = '900 ' + Math.min(104, cw * 0.082) + 'px Georgia,"Times New Roman",serif';
    ctx.fillText('AURORA', cw / 2, ch * 0.285);
    ctx.fillText('ARCHIPELAGO', cw / 2, ch * 0.285 + Math.min(96, cw * 0.076));
    ctx.restore();
    // ornament rule under subtitle + drifting title sparkles
    ctx.strokeStyle = 'rgba(255,209,102,0.8)'; ctx.lineWidth = 1.6;
    const ornY = ch * 0.285 + Math.min(96, cw * 0.076) + 58;
    for (const dir of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(cw / 2 + dir * 26, ornY); ctx.lineTo(cw / 2 + dir * 190, ornY); ctx.stroke();
    }
    ctx.save(); ctx.translate(cw / 2, ornY); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#ffd166'; ctx.fillRect(-6, -6, 12, 12); ctx.restore();
    for (let i = 0; i < 26; i++) {
      const sx = (i * 197.3 + Math.sin(t * 0.7 + i) * 24) % cw;
      const sy2 = ch * 0.12 + ((i * 89.7 + t * 14) % (ch * 0.55));
      const tw = 0.35 + 0.65 * Math.abs(Math.sin(t * 2.2 + i * 1.9));
      ctx.fillStyle = 'rgba(255,236,180,' + (tw * 0.85) + ')';
      ctx.beginPath(); ctx.arc(sx, sy2, 1.6 + tw * 1.6, 0, 7); ctx.fill();
    }
    ctx.fillStyle = '#ffe9b8'; ctx.font = 'italic 700 21px Georgia,serif';
    ctx.fillText('— The Ninth Beacon —', cw / 2, ch * 0.285 + Math.min(96, cw * 0.076) + 40);
    ctx.fillStyle = 'rgba(240,248,255,0.94)'; ctx.font = '600 16.5px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('Cross nine isles on foot and by hover-skiff. Gather star shards, ride the buoy trial,', cw / 2, ch * 0.635);
    ctx.fillText('and relight the beacon before the aurora fades.', cw / 2, ch * 0.635 + 24);
    const chips = ['9 LANDMARKS', '6-QUEST STORY', 'FOOT + SKIFF', 'DAY / NIGHT AURORA', 'GOD VIEW CAMERA'];
    ctx.font = '800 12.5px "Segoe UI",system-ui,sans-serif';
    const widths = chips.map(c => ctx.measureText(c).width + 30);
    let x = cw / 2 - widths.reduce((a, b) => a + b + 10, -10) / 2;
    chips.forEach((c, i) => {
      panel(ctx, x, ch * 0.705, widths[i], 32, 16);
      ctx.fillStyle = '#dff2ff'; ctx.fillText(c, x + widths[i] / 2, ch * 0.705 + 21);
      x += widths[i] + 10;
    });
    const pulse = 0.72 + Math.sin(t * 3.6) * 0.28;
    ctx.save(); ctx.globalAlpha = pulse;
    ctx.fillStyle = '#ffd166'; ctx.font = '900 27px "Segoe UI",system-ui,sans-serif';
    ctx.shadowColor = 'rgba(255,190,80,0.8)'; ctx.shadowBlur = 18;
    ctx.fillText('▶  PRESS ENTER OR CLICK TO SET SAIL', cw / 2, ch * 0.815);
    ctx.restore();
    ctx.fillStyle = 'rgba(230,244,255,0.78)'; ctx.font = '600 13.5px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('WASD move · drag to orbit · wheel zoom · Q/E tilt · 1 follow / 2 god view / 3 orbit · E talk · F skiff · M chart', cw / 2, ch * 0.875);
  }
  function drawComplete(ctx, cw, ch, S) {
    ctx.fillStyle = 'rgba(6,12,34,0.55)'; ctx.fillRect(0, 0, cw, ch);
    const wdt = 560, x = cw / 2 - wdt / 2, y = ch / 2 - 190;
    panel(ctx, x, y, wdt, 380, 22);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd166'; ctx.font = '800 15px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('✦  T H E   A U R O R A   S I N G S   A G A I N  ✦', cw / 2, y + 52);
    // beacon crystal emblem
    ctx.save(); ctx.translate(cw / 2, y + 84);
    const cg = ctx.createRadialGradient(0, 0, 2, 0, 0, 52);
    cg.addColorStop(0, 'rgba(168,255,216,0.75)'); cg.addColorStop(1, 'rgba(168,255,216,0)');
    ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(0, 0, 52, 0, 7); ctx.fill();
    ctx.rotate(Math.sin(S.t * 1.6) * 0.16);
    ctx.fillStyle = '#a8ffd8';
    ctx.beginPath(); ctx.moveTo(0, -26); ctx.lineTo(15, 0); ctx.lineTo(0, 26); ctx.lineTo(-15, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.moveTo(0, -26); ctx.lineTo(15, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#fff'; ctx.font = '900 46px Georgia,serif';
    ctx.shadowColor = 'rgba(120,255,205,0.6)'; ctx.shadowBlur = 20;
    ctx.fillText('Beacon Restored!', cw / 2, y + 152);
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#eaf4ff'; ctx.font = '600 16.5px "Segoe UI",system-ui,sans-serif';
    const mins = Math.floor(S.elapsed / 60), secs = Math.floor(S.elapsed % 60);
    ctx.fillText('You crossed the archipelago and relit the Ninth Beacon.', cw / 2, y + 186);
    const stats = [['◆', S.shards + ' / 12', 'STAR SHARDS'], ['⌂', S.discovered.size + ' / 9', 'LANDMARKS'],
                   ['⏱', mins + ':' + String(secs).padStart(2, '0'), 'VOYAGE TIME'], ['⛵', (S.distance / 1000).toFixed(2) + ' km', 'DISTANCE']];
    stats.forEach(([icon, val, label], i) => {
      const sx = x + 34 + i * ((wdt - 68) / 4), sw = (wdt - 68) / 4 - 10;
      panel(ctx, sx, y + 208, sw, 76, 14);
      ctx.fillStyle = '#ffd166'; ctx.font = '800 19px "Segoe UI",system-ui,sans-serif';
      ctx.fillText(icon + ' ' + val, sx + sw / 2, y + 242);
      ctx.fillStyle = 'rgba(220,238,255,0.75)'; ctx.font = '700 10.5px "Segoe UI",system-ui,sans-serif';
      ctx.fillText(label, sx + sw / 2, y + 264);
    });
    ctx.fillStyle = '#ffd166'; ctx.font = '900 20px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('ENTER — keep exploring      R — new voyage', cw / 2, y + 322);
    ctx.fillStyle = 'rgba(230,244,255,0.75)'; ctx.font = '600 13.5px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('The isles are yours: every shard, shrine and sunset still waits.', cw / 2, y + 350);
  }


  window.OW_RENDER = { draw };
})();
