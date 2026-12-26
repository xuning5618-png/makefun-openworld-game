// Aurora Archipelago — original pinhole-camera 3D renderer on Canvas 2D:
// heightfield terrain, painter-sorted solids, depth fog, aurora sky,
// day/night cycle, landmarks, character + hover-skiff, HUD/minimap/chart.
(function () {
  'use strict';
  const W = window.OW_WORLD;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  function hexRgb(h) {
    if (h[0] !== '#') { const m = h.match(/\d+/g); return [ +m[0], +m[1], +m[2] ]; }
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  }
  function mix(c1, c2, t) {
    const a = hexRgb(c1), b = hexRgb(c2);
    return 'rgb(' + a.map((v, i) => Math.round(lerp(v, b[i], clamp(t, 0, 1)))).join(',') + ')';
  }
  function shade(hex, f, fog, fogT) {
    const a = hexRgb(hex).map(v => clamp(v * f, 0, 255));
    const b = hexRgb(fog);
    return 'rgb(' + a.map((v, i) => Math.round(lerp(v, b[i], clamp(fogT, 0, 1)))).join(',') + ')';
  }

  // Precomputed terrain grid.
  const STEP = 8, EXT = 256, N = Math.floor(EXT * 2 / STEP) + 1;
  const gridH = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++)
    gridH[j * N + i] = W.height(-EXT + i * STEP, -EXT + j * STEP);
  const BIOME_COLORS = {
    meadow: '#4d9e57', sakura: '#69a860', desert: '#d9b26a', snow: '#e8f1f8',
    rock: '#7d8494', falls: '#3f9668', sand: '#e6cf96',
  };

  // Day cycle palettes keyed by sun height (-1..1).
  function palette(sun) {
    const day = clamp((sun + 0.25) / 0.75, 0, 1);
    const dusk = clamp(1 - Math.abs(sun) * 2.6, 0, 1);
    return {
      day, dusk,
      skyTop: mix('#0a1030', '#3a7bd5', day),
      skyMid: mix('#1b2a5e', '#8ec9e8', day),
      horizon: dusk > 0.25 ? mix(mix('#24306e', '#cfe8f5', day), '#ff9a5c', dusk * 0.75)
                           : mix('#24306e', '#cfe8f5', day),
      fog: dusk > 0.25 ? mix(mix('#1c2a55', '#bcd9ea', day), '#e8a06a', dusk * 0.55)
                       : mix('#1c2a55', '#bcd9ea', day),
      light: 0.58 + day * 0.62 + dusk * 0.14,
      water: mix('#123a63', '#2e7fb8', day),
    };
  }

  function draw(ctx, cw, ch, S) {
    const t = S.t;
    const sunAngle = (S.timeOfDay - 0.25) * Math.PI * 2;
    const sunH = Math.sin(sunAngle);
    const pal = palette(sunH);
    // ---- sky ----
    const sky = ctx.createLinearGradient(0, 0, 0, ch * 0.72);
    sky.addColorStop(0, pal.skyTop); sky.addColorStop(0.55, pal.skyMid); sky.addColorStop(1, pal.horizon);
    ctx.fillStyle = sky; ctx.fillRect(0, 0, cw, ch);
    const night = clamp(1 - pal.day * 1.6, 0, 1);
    if (night > 0.03) { // stars
      ctx.save(); ctx.globalAlpha = night;
      for (let i = 0; i < 170; i++) {
        const sx = ((i * 137.5 + S.cam.yaw * 260) % cw + cw) % cw;
        const sy = (i * 89.3) % (ch * 0.52);
        const tw = 0.5 + 0.5 * Math.sin(t * 2 + i * 1.7);
        ctx.fillStyle = 'rgba(255,255,255,' + (0.35 + tw * 0.6) + ')';
        ctx.fillRect(sx, sy, i % 7 === 0 ? 2.4 : 1.4, i % 7 === 0 ? 2.4 : 1.4);
      }
      ctx.restore();
    }
    // aurora ribbons
    const auroraA = clamp(night * 0.85 + (S.beaconLit ? 0.35 : 0), 0, 1);
    if (auroraA > 0.04) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (let band = 0; band < 3; band++) {
        ctx.beginPath();
        const baseY = ch * (0.05 + band * 0.055);
        for (let x = -40; x <= cw + 40; x += 26) {
          const y = baseY + Math.sin(x * 0.006 + t * (0.35 + band * 0.12) + band * 2.1) * 34
                  + Math.sin(x * 0.017 - t * 0.22) * 12;
          x === -40 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        for (let x = cw + 40; x >= -40; x -= 26) {
          const y = baseY + 74 + band * 26 + Math.sin(x * 0.006 + t * (0.35 + band * 0.12) + band * 2.1) * 34;
          ctx.lineTo(x, y);
        }
        ctx.closePath();
        const g = ctx.createLinearGradient(0, baseY - 30, 0, baseY + 130);
        const cols = [['rgba(64,255,170,', 'rgba(64,180,255,'], ['rgba(120,255,190,', 'rgba(170,90,255,'], ['rgba(64,220,255,', 'rgba(255,110,200,']][band];
        g.addColorStop(0, cols[0] + (0.13 * auroraA) + ')');
        g.addColorStop(1, cols[1] + '0)');
        ctx.fillStyle = g; ctx.fill();
      }
      ctx.restore();
    }
    // sun / moon
    const sunX = cw * (0.5 + Math.cos(sunAngle) * 0.62), sunY = ch * 0.62 - sunH * ch * 0.52;
    if (sunH > -0.12) {
      const g = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 130);
      g.addColorStop(0, 'rgba(255,236,180,0.95)'); g.addColorStop(0.18, 'rgba(255,190,110,0.55)'); g.addColorStop(1, 'rgba(255,170,90,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sunX, sunY, 130, 0, 7); ctx.fill();
      ctx.fillStyle = '#fff3cf'; ctx.beginPath(); ctx.arc(sunX, sunY, 25, 0, 7); ctx.fill();
    } else {
      const mx = cw * 0.78, my = ch * 0.16;
      const g = ctx.createRadialGradient(mx, my, 4, mx, my, 80);
      g.addColorStop(0, 'rgba(220,235,255,0.8)'); g.addColorStop(1, 'rgba(200,220,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(mx, my, 80, 0, 7); ctx.fill();
      ctx.fillStyle = '#eef4ff'; ctx.beginPath(); ctx.arc(mx, my, 21, 0, 7); ctx.fill();
      ctx.fillStyle = pal.skyTop; ctx.beginPath(); ctx.arc(mx + 9, my - 5, 18, 0, 7); ctx.fill();
    }
    // distant mountain silhouettes (parallax by yaw)
    ctx.save();
    for (let layer = 0; layer < 2; layer++) {
      ctx.fillStyle = layer === 0 ? mix(pal.fog, '#5a76a8', 0.45) : mix(pal.fog, '#3d5a86', 0.55);
      ctx.globalAlpha = 0.55 + layer * 0.3;
      ctx.beginPath(); ctx.moveTo(0, ch * 0.66);
      for (let x = 0; x <= cw; x += 32) {
        const ph = (x + S.cam.yaw * (120 + layer * 90)) * (0.008 + layer * 0.004);
        const y = ch * 0.66 - (Math.abs(Math.sin(ph)) * 90 + Math.abs(Math.sin(ph * 2.7 + 1)) * 42) * (1 - layer * 0.25);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(cw, ch * 0.66); ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    // ---- camera & projection ----
    const P = S.player;
    const camDist = S.cam.dist, camPitch = S.cam.pitch, camYaw = S.cam.yaw;
    const focusY = P.y + 4.5;
    const camX = P.x - Math.sin(camYaw) * Math.cos(camPitch) * camDist;
    const camZ = P.z - Math.cos(camYaw) * Math.cos(camPitch) * camDist;
    const camY = Math.max(focusY + Math.sin(camPitch) * camDist, W.height(camX, camZ) + 3.2);
    const focal = ch * 1.12;
    const sy = Math.sin(camYaw), cy = Math.cos(camYaw);
    const sp = Math.sin(camPitch), cp = Math.cos(camPitch);
    function project(x, y, z) {
      const dx = x - camX, dy = y - camY, dz = z - camZ;
      const rx = dx * cy - dz * sy;
      const rz = dx * sy + dz * cy;
      const ry = dy * cp + rz * sp;
      const depth = -dy * sp + rz * cp;
      if (depth < 1.2) return null;
      return { x: cw / 2 + rx / depth * focal, y: ch / 2 - ry / depth * focal, d: depth, s: focal / depth };
    }
    const fogT = d => clamp((d - 95) / 240, 0, 0.88);
    const items = [];
    const push = (d, fn) => { if (d > 1.2 && d < 520) items.push([d, fn]); };

    // ---- terrain + water quads ----
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const x0 = -EXT + i * STEP, z0 = -EXT + j * STEP;
      const cxm = x0 + STEP / 2, czm = z0 + STEP / 2;
      const dc = Math.hypot(cxm - camX, czm - camZ);
      if (dc > 340) continue;
      const h00 = gridH[j * N + i], h10 = gridH[j * N + i + 1];
      const h01 = gridH[(j + 1) * N + i], h11 = gridH[(j + 1) * N + i + 1];
      const hm = (h00 + h10 + h01 + h11) / 4;
      if (hm < -1.6) continue; // deep sea floor hidden by water
      const pts = [project(x0, h00, z0), project(x0 + STEP, h10, z0),
                   project(x0 + STEP, h11, z0 + STEP), project(x0, h01, z0 + STEP)];
      if (pts.some(p => !p)) continue;
      const d = (pts[0].d + pts[2].d) / 2;
      const slope = clamp(1 - Math.abs(h10 - h01) * 0.10, 0.55, 1.05);
      const base = BIOME_COLORS[W.biomeAt(cxm, czm, hm)] || '#4d9e57';
      const checker = ((i + j) % 2 === 0) ? 1 : 0.94;
      const col = shade(base, pal.light * slope * checker, pal.fog, fogT(d));
      push(d, () => {
        ctx.fillStyle = col; ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let k = 1; k < 4; k++) ctx.lineTo(pts[k].x, pts[k].y);
        ctx.closePath(); ctx.fill();
      });
    }
    // water surface
    const WSTEP = 16;
    for (let z0 = -EXT; z0 < EXT; z0 += WSTEP) for (let x0 = -EXT; x0 < EXT; x0 += WSTEP) {
      const cxm = x0 + WSTEP / 2, czm = z0 + WSTEP / 2;
      if (Math.hypot(cxm - camX, czm - camZ) > 350) continue;
      if (W.height(cxm, czm) > 1.2) continue;
      const wave = Math.sin(t * 1.6 + cxm * 0.08 + czm * 0.06) * 0.14;
      const pts = [project(x0, wave, z0), project(x0 + WSTEP, wave, z0),
                   project(x0 + WSTEP, wave, z0 + WSTEP), project(x0, wave, z0 + WSTEP)];
      if (pts.some(p => !p)) continue;
      const d = (pts[0].d + pts[2].d) / 2;
      const sparkle = 0.5 + 0.5 * Math.sin(t * 2.2 + cxm * 0.35 + czm * 0.5);
      const col = shade(pal.water, (0.94 + sparkle * 0.16) * (0.55 + pal.day * 0.55), pal.fog, fogT(d));
      push(d - 0.4, () => {
        ctx.globalAlpha = 0.88; ctx.fillStyle = col; ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let k = 1; k < 4; k++) ctx.lineTo(pts[k].x, pts[k].y);
        ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
      });
    }
    // ---- roads ----
    for (const road of W.ROADS) for (let i = 0; i < road.length - 1; i++) {
      const [ax, az] = road[i], [bx, bz] = road[i + 1];
      const len = Math.hypot(bx - ax, bz - az), segs = Math.max(2, Math.floor(len / 6));
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      for (let sgm = 0; sgm < segs; sgm++) {
        const t0 = sgm / segs, t1 = (sgm + 1) / segs;
        const x0 = lerp(ax, bx, t0), z0 = lerp(az, bz, t0);
        const x1 = lerp(ax, bx, t1), z1 = lerp(az, bz, t1);
        if (Math.hypot(x0 - camX, z0 - camZ) > 300) continue;
        const y0 = Math.max(W.height(x0, z0), 0.55) + 0.22;
        const y1 = Math.max(W.height(x1, z1), 0.55) + 0.22;
        const bridge = W.height(x0, z0) < 0.4 || W.height(x1, z1) < 0.4;
        const wdt = bridge ? 3.0 : 3.6;
        const pts = [project(x0 + nx * wdt, y0, z0 + nz * wdt), project(x0 - nx * wdt, y0, z0 - nz * wdt),
                     project(x1 - nx * wdt, y1, z1 - nz * wdt), project(x1 + nx * wdt, y1, z1 + nz * wdt)];
        if (pts.some(p => !p)) continue;
        const d = (pts[0].d + pts[2].d) / 2;
        const col = shade(bridge ? '#8a6844' : '#c9a86a', pal.light, pal.fog, fogT(d));
        push(d - 0.25, () => {
          ctx.fillStyle = col; ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let k = 1; k < 4; k++) ctx.lineTo(pts[k].x, pts[k].y);
          ctx.closePath(); ctx.fill();
          if (bridge) { // plank stripes + posts
            ctx.strokeStyle = 'rgba(60,40,20,0.5)'; ctx.lineWidth = Math.max(1, pts[0].s * 0.14);
            ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(pts[1].x, pts[1].y); ctx.stroke();
          }
        });
      }
    }

    // ---- helpers for solids ----
    function poly(pts, col) {
      ctx.fillStyle = col; ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
      ctx.closePath(); ctx.fill();
    }
    function box(x, y, z, w, h, dep, rot, colTop, colSide, colFront) {
      const c = Math.cos(rot || 0), s = Math.sin(rot || 0);
      const corner = (lx, ly, lz) => project(x + lx * c - lz * s, y + ly, z + lx * s + lz * c);
      const a = corner(-w / 2, 0, -dep / 2), b = corner(w / 2, 0, -dep / 2);
      const cc = corner(w / 2, 0, dep / 2), dd = corner(-w / 2, 0, dep / 2);
      const a2 = corner(-w / 2, h, -dep / 2), b2 = corner(w / 2, h, -dep / 2);
      const c2 = corner(w / 2, h, dep / 2), d2 = corner(-w / 2, h, dep / 2);
      if ([a, b, cc, dd, a2, b2, c2, d2].some(p => !p)) return;
      const d = (a.d + cc.d) / 2, ft = fogT(d);
      const faces = [
        [[a, b, b2, a2], shade(colFront, pal.light * 0.82, pal.fog, ft)],
        [[b, cc, c2, b2], shade(colSide, pal.light * 0.66, pal.fog, ft)],
        [[cc, dd, d2, c2], shade(colFront, pal.light * 0.95, pal.fog, ft)],
        [[dd, a, a2, d2], shade(colSide, pal.light * 0.74, pal.fog, ft)],
        [[a2, b2, c2, d2], shade(colTop, pal.light * 1.08, pal.fog, ft)],
      ];
      faces.sort((f1, f2) => (f2[0][0].d + f2[0][2].d) - (f1[0][0].d + f1[0][2].d));
      for (const [pts, col] of faces) poly(pts, col);
    }
    function cone(x, y, z, r, h, col, seg) {
      const apex = project(x, y + h, z);
      if (!apex) return;
      const ft = fogT(apex.d);
      const n = seg || 8;
      for (let i = 0; i < n; i++) {
        const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2;
        const p0 = project(x + Math.cos(a0) * r, y, z + Math.sin(a0) * r);
        const p1 = project(x + Math.cos(a1) * r, y, z + Math.sin(a1) * r);
        if (!p0 || !p1) continue;
        const lightF = 0.62 + 0.5 * Math.abs(Math.sin(a0 + camYaw));
        poly([p0, p1, apex], shade(col, pal.light * lightF, pal.fog, ft));
      }
    }
    function glow(x, y, z, r, color, alpha) {
      const p = project(x, y, z); if (!p) return;
      const rad = Math.max(2, r * p.s);
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rad);
      g.addColorStop(0, color.replace('A', String(alpha)));
      g.addColorStop(1, color.replace('A', '0'));
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, 7); ctx.fill(); ctx.restore();
    }
    function beam(x, y, z, hgt, color) {
      const base = project(x, y, z), top = project(x, y + hgt, z);
      if (!base || !top) return;
      const wdt = Math.max(1.6, base.s * 0.62);
      const g = ctx.createLinearGradient(0, top.y, 0, base.y);
      g.addColorStop(0, color.replace('A', '0'));
      g.addColorStop(1, color.replace('A', '0.55'));
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(base.x - wdt, base.y); ctx.lineTo(base.x + wdt, base.y);
      ctx.lineTo(top.x + wdt * 0.35, top.y); ctx.lineTo(top.x - wdt * 0.35, top.y);
      ctx.closePath(); ctx.fill(); ctx.restore();
    }

    const nearCam = (x, z, r) => Math.hypot(x - camX, z - camZ) < (r || 260);
    const depthOf = (x, y, z) => { const p = project(x, y, z); return p ? p.d : 9999; };

    // ---- decoration ----
    for (const tr of W.TREES) {
      if (!nearCam(tr.x, tr.z)) continue;
      push(depthOf(tr.x, tr.h, tr.z), () => {
        const sway = Math.sin(t * 1.3 + tr.ph) * 0.14;
        const base = project(tr.x, tr.h, tr.z);
        const top = project(tr.x + sway, tr.h + 3.4 * tr.s, tr.z);
        if (!base || !top) return;
        ctx.strokeStyle = shade('#5d4230', pal.light, pal.fog, fogT(base.d));
        ctx.lineWidth = Math.max(1, base.s * 0.34 * tr.s);
        ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(top.x, top.y); ctx.stroke();
        if (tr.kind === 'pine') {
          cone(tr.x + sway, tr.h + 2.2 * tr.s, tr.z, 2.1 * tr.s, 3.6 * tr.s, '#1f5c46', 7);
          cone(tr.x + sway, tr.h + 4.0 * tr.s, tr.z, 1.5 * tr.s, 2.8 * tr.s, '#27755a', 7);
        } else {
          const cols = tr.kind === 'sakura' ? ['#f2a7c3', '#f7c3d8', '#e88bb2'] : ['#3d8b4f', '#55a862', '#2f7340'];
          for (let k = 0; k < 3; k++) {
            const cxp = project(tr.x + sway + (k - 1) * 1.15 * tr.s, tr.h + (4.6 + (k % 2) * 1.1) * tr.s, tr.z + (k - 1) * 0.5);
            if (!cxp) continue;
            ctx.fillStyle = shade(cols[k], pal.light, pal.fog, fogT(cxp.d));
            ctx.beginPath(); ctx.arc(cxp.x, cxp.y, Math.max(2, 1.75 * tr.s * cxp.s), 0, 7); ctx.fill();
          }
          if (tr.kind === 'sakura') glow(tr.x, tr.h + 5 * tr.s, tr.z, 3.2 * tr.s, 'rgba(255,170,210,A)', 0.10 + night * 0.12);
        }
      });
    }
    for (const r of W.ROCKS) {
      if (!nearCam(r.x, r.z, 220)) continue;
      push(depthOf(r.x, r.h, r.z), () => cone(r.x, r.h - 0.3, r.z, r.s * 1.3, r.s * 1.7, '#8b93a3', 6));
    }
    for (const f of W.FLOWERS) {
      if (!nearCam(f.x, f.z, 130)) continue;
      push(depthOf(f.x, f.h, f.z), () => {
        const p = project(f.x, f.h + 0.55 + Math.sin(t * 2.4 + f.ph) * 0.08, f.z);
        if (!p) return;
        ctx.fillStyle = ['#ffd166', '#ff8fab', '#c3a6ff', '#ffffff'][f.c];
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.2, p.s * 0.20), 0, 7); ctx.fill();
      });
    }
    for (const c of W.CACTI) {
      if (!nearCam(c.x, c.z, 220)) continue;
      push(depthOf(c.x, c.h, c.z), () => {
        const b = project(c.x, c.h, c.z), tp = project(c.x, c.h + 3.2 * c.s, c.z);
        if (!b || !tp) return;
        ctx.strokeStyle = shade('#3e7d4e', pal.light, pal.fog, fogT(b.d));
        ctx.lineCap = 'round'; ctx.lineWidth = Math.max(2, b.s * 0.55 * c.s);
        ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(tp.x, tp.y); ctx.stroke();
        ctx.lineWidth = Math.max(1.5, b.s * 0.38 * c.s);
        const mid = project(c.x, c.h + 1.9 * c.s, c.z);
        ctx.beginPath(); ctx.moveTo(mid.x, mid.y);
        ctx.lineTo(mid.x - b.s * 0.9 * c.s, mid.y); ctx.lineTo(mid.x - b.s * 0.9 * c.s, mid.y - b.s * 1.0 * c.s); ctx.stroke();
      });
    }
    for (const l of W.LANTERNS) {
      if (!nearCam(l.x, l.z, 240)) continue;
      push(depthOf(l.x, l.h, l.z), () => {
        const b = project(l.x, l.h, l.z), tp = project(l.x, l.h + 3.1, l.z);
        if (!b || !tp) return;
        ctx.strokeStyle = shade('#4a3826', pal.light, pal.fog, fogT(b.d));
        ctx.lineWidth = Math.max(1, b.s * 0.16);
        ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(tp.x, tp.y); ctx.stroke();
        const flick = 0.85 + Math.sin(t * 7 + l.x) * 0.15;
        glow(l.x, l.h + 3.3, l.z, 2.6, 'rgba(255,190,90,A)', (0.16 + night * 0.5) * flick);
        ctx.fillStyle = '#ffca7a';
        ctx.beginPath(); ctx.arc(tp.x, tp.y - b.s * 0.2, Math.max(1.6, b.s * 0.34), 0, 7); ctx.fill();
      });
    }

    // ---- village houses ----
    for (const hs of W.HOUSES) {
      const y = W.height(hs.x, hs.z);
      push(depthOf(hs.x, y, hs.z), () => {
        const wall = ['#f3e2c7', '#e8d3b0', '#f7ead2'][Math.floor(hs.hue * 3) % 3];
        const roof = ['#b5502f', '#8c4a63', '#3f6d8e'][Math.floor(hs.hue * 3) % 3];
        box(hs.x, y, hs.z, 7 * hs.s, 4.6 * hs.s, 6 * hs.s, hs.rot, wall, wall, wall);
        cone(hs.x, y + 4.6 * hs.s, hs.z, 5.4 * hs.s, 3.4 * hs.s, roof, 4);
        // lit windows
        const wp = project(hs.x + Math.sin(hs.rot) * 3.1 * hs.s, y + 2.4 * hs.s, hs.z + Math.cos(hs.rot) * 3.1 * hs.s);
        if (wp) {
          ctx.fillStyle = night > 0.25 ? '#ffd98a' : '#9fc6d8';
          const ws = Math.max(2, wp.s * 0.85);
          ctx.fillRect(wp.x - ws / 2, wp.y - ws / 2, ws, ws * 1.2);
          if (night > 0.25) glow(hs.x, y + 2.6 * hs.s, hs.z, 4.5, 'rgba(255,200,110,A)', 0.22);
        }
      });
    }
    // dock + moored skiff marker
    push(depthOf(-6, 0, 8), () => {
      box(-6, 0.2, 14, 5, 0.7, 16, 0.3, '#9a7448', '#7d5c36', '#8a6844');
      for (const [px, pz] of [[-9, 8], [-3, 8], [-9, 20], [-3, 20]])
        box(px, -0.6, pz, 0.7, 2.2, 0.7, 0, '#6d4f2e', '#5d4230', '#6d4f2e');
    });

    // ---- landmarks ----
    // Gullspire Lighthouse
    push(depthOf(-155, 20, -125), () => {
      const y = W.height(-155, -125);
      for (let i = 0; i < 5; i++)
        cone(-155, y + i * 4.6, -125, 4.6 - i * 0.55, 4.8, i % 2 ? '#e8e2d4' : '#c94f4f', 10);
      cone(-155, y + 23, -125, 3.4, 4.2, '#33415e', 8);
      const lampY = y + 22.2;
      glow(-155, lampY, -125, 9, 'rgba(255,230,160,A)', 0.35 + night * 0.5);
      ctx.fillStyle = '#ffe9a8';
      const lp = project(-155, lampY, -125);
      if (lp) { ctx.beginPath(); ctx.arc(lp.x, lp.y, Math.max(3, lp.s * 1.1), 0, 7); ctx.fill(); }
      // rotating light sweep
      const ang = t * 0.55;
      const ex = -155 + Math.cos(ang) * 85, ez = -125 + Math.sin(ang) * 85;
      const a = project(-155, lampY, -125), b = project(ex, Math.max(W.height(ex, ez), 0) + 1, ez);
      if (a && b) {
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = 'rgba(255,236,170,' + (0.10 + night * 0.30) + ')';
        ctx.lineWidth = Math.max(3, a.s * 2.4); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.restore();
      }
    });
    // Aurora Observatory + Ninth Beacon
    push(depthOf(155, 38, -145), () => {
      const y = W.height(155, -145);
      box(155, y, -145, 13, 6, 13, 0.4, '#dfe7f2', '#b9c6da', '#cdd9ea');
      cone(155, y + 6, -145, 8.5, 6.5, '#4a6fa5', 10);
      box(155, y + 11, -145, 3.2, 7, 3.2, 0.4, '#e8eef7', '#c3d0e4', '#d5e0ef');
      const cryY = y + 20.5 + Math.sin(t * 1.8) * 0.5;
      const cp2 = project(155, cryY, -145);
      if (cp2) {
        const s = Math.max(4, cp2.s * 1.9);
        ctx.save(); ctx.translate(cp2.x, cp2.y); ctx.rotate(Math.sin(t * 0.9) * 0.25);
        ctx.fillStyle = S.beaconLit ? '#a8ffd8' : '#7fd8ff';
        ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(s * 0.62, 0); ctx.lineTo(0, s); ctx.lineTo(-s * 0.62, 0);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(s * 0.62, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      glow(155, cryY, -145, S.beaconLit ? 17 : 10, 'rgba(140,255,205,A)', S.beaconLit ? 0.55 : 0.30);
      if (S.beaconLit) beam(155, y + 18, -145, 150, 'rgba(140,255,205,A)');
    });
    // Windmill
    push(depthOf(-60, 10, -55), () => {
      const y = W.height(-60, -55);
      cone(-60, y, -55, 5.2, 13, '#e8dcc4', 8);
      cone(-60, y + 13, -55, 4.2, 3.6, '#8c4a3a', 8);
      const hub = project(-60, y + 12.4, -55 + 4.4);
      if (hub) {
        ctx.save(); ctx.translate(hub.x, hub.y);
        ctx.strokeStyle = shade('#f3ead8', pal.light, pal.fog, fogT(hub.d));
        ctx.lineWidth = Math.max(2, hub.s * 0.5); ctx.lineCap = 'round';
        for (let i = 0; i < 4; i++) {
          const a = t * 0.9 + i * Math.PI / 2;
          ctx.beginPath(); ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * hub.s * 6.4, Math.sin(a) * hub.s * 6.4); ctx.stroke();
        }
        ctx.fillStyle = '#8c4a3a'; ctx.beginPath(); ctx.arc(0, 0, Math.max(2.5, hub.s * 0.7), 0, 7); ctx.fill();
        ctx.restore();
      }
    });
    // Blossom shrine torii + Tide shrine torii
    for (const [tx, tz, col] of [[175, 75, '#c94f6d'], [95, -35, '#3f8f8a']]) {
      push(depthOf(tx, 8, tz), () => {
        const y = W.height(tx, tz);
        box(tx - 4.6, y, tz, 1.1, 10, 1.1, 0, col, col, col);
        box(tx + 4.6, y, tz, 1.1, 10, 1.1, 0, col, col, col);
        box(tx, y + 10, tz, 15, 1.3, 1.6, 0, col, col, col);
        box(tx, y + 7.8, tz, 11.5, 1.0, 1.2, 0, col, col, col);
        glow(tx, y + 9, tz, 7, 'rgba(255,190,210,A)', 0.14 + night * 0.25);
      });
    }
    // Sunken Court ruins
    push(depthOf(-175, 10, 95), () => {
      const y = W.height(-175, 95);
      const pillars = [[-9, -6, 11], [9, -6, 8], [-9, 7, 6], [9, 7, 12], [0, -10, 9], [-14, 0, 5], [14, 0, 7]];
      for (const [ox, oz, ph] of pillars)
        box(-175 + ox, W.height(-175 + ox, 95 + oz), 95 + oz, 2.6, ph, 2.6, ox * 0.05, '#e3d3ac', '#cbb98d', '#d9c69c');
      box(-175, y + 11, 89, 21, 1.8, 3.4, 0, '#e3d3ac', '#cbb98d', '#d9c69c');
      cone(-175, y, 95, 4.2, 6.5, '#d9c69c', 6);
      glow(-175, y + 8, 95, 8, 'rgba(255,215,140,A)', 0.12 + night * 0.3);
    });
    // Mirrorfall waterfall
    push(depthOf(25, 16, -185), () => {
      const y = W.height(25, -185);
      cone(25, y - 1, -185, 13, 15, '#6f87a0', 8);
      const top = project(25, y + 13.5, -176), bot = project(25, 0.4, -168);
      if (top && bot) {
        const wdt = Math.max(4, top.s * 3.4);
        const g = ctx.createLinearGradient(0, top.y, 0, bot.y);
        g.addColorStop(0, 'rgba(190,235,255,0.85)'); g.addColorStop(1, 'rgba(140,210,250,0.25)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(top.x - wdt / 2, top.y); ctx.lineTo(top.x + wdt / 2, top.y);
        ctx.lineTo(bot.x + wdt * 0.8, bot.y); ctx.lineTo(bot.x - wdt * 0.8, bot.y);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.4;
        for (let i = 0; i < 4; i++) {
          const fx = top.x - wdt / 2 + (i + 0.5) * wdt / 4;
          const off = ((t * 90 + i * 37) % Math.max(10, bot.y - top.y));
          ctx.beginPath(); ctx.moveTo(fx, top.y + off); ctx.lineTo(fx + (bot.x - top.x) * 0.1, top.y + off + 16); ctx.stroke();
        }
        glow(25, 1.5, -168, 9, 'rgba(170,225,255,A)', 0.30);
      }
    });
    // Wreck of the Ninth Bell
    push(depthOf(-95, 2, 165), () => {
      box(-95, -0.4, 165, 22, 3.6, 6.5, 0.65, '#7a5a3c', '#5f4530', '#6d5136');
      box(-88, 2.6, 159, 1.0, 13, 1.0, 0.65, '#5f4530', '#4e3a28', '#5f4530');
      const bell = project(-88, 12.5, 159);
      if (bell) {
        ctx.fillStyle = '#e8c15a';
        ctx.beginPath(); ctx.arc(bell.x, bell.y, Math.max(3, bell.s * 1.15), Math.PI, 0);
        ctx.lineTo(bell.x + Math.max(3, bell.s * 1.3), bell.y + Math.max(3, bell.s * 0.9));
        ctx.lineTo(bell.x - Math.max(3, bell.s * 1.3), bell.y + Math.max(3, bell.s * 0.9));
        ctx.closePath(); ctx.fill();
        glow(-88, 12.5, 159, 6, 'rgba(255,215,120,A)', 0.25 + night * 0.3);
      }
    });

    // ---- shards, gates, NPCs ----
    for (const sh of W.SHARDS) {
      if (sh.taken || !nearCam(sh.x, sh.z, 300)) continue;
      push(depthOf(sh.x, sh.h + 3, sh.z), () => {
        const bobY = sh.h + 3.1 + Math.sin(t * 2.2 + sh.id * 1.3) * 0.55;
        beam(sh.x, sh.h + 0.5, sh.z, 26, 'rgba(255,215,120,A)');
        const p = project(sh.x, bobY, sh.z); if (!p) return;
        const s = Math.max(4, p.s * 1.05);
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.sin(t * 2 + sh.id) * 0.4);
        ctx.fillStyle = '#ffd166';
        ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(s * 0.6, 0); ctx.lineTo(0, s); ctx.lineTo(-s * 0.6, 0);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#fff3cf';
        ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(s * 0.6, 0); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
        ctx.restore();
        glow(sh.x, bobY, sh.z, 5, 'rgba(255,215,120,A)', 0.55);
      });
    }
    W.GATES.forEach((g, gi) => {
      const done = S.gatesDone > gi, isNext = S.quest === 3 && S.gatesDone === gi;
      push(depthOf(g.x, 4, g.z), () => {
        for (const side of [-1, 1]) {
          const bx = g.x + side * 9;
          cone(bx, -0.4, g.z, 2.2, 3.4, done ? '#5fae7a' : '#e0654a', 8);
          glow(bx, 3.4, g.z, 4, done ? 'rgba(120,255,170,A)' : 'rgba(255,150,90,A)', 0.4 + night * 0.3);
        }
        const a = project(g.x - 9, 9.5, g.z), b = project(g.x + 9, 9.5, g.z), mid = project(g.x, 13.5, g.z);
        if (a && b && mid) {
          ctx.strokeStyle = done ? 'rgba(120,255,170,0.75)' : 'rgba(255,190,110,0.9)';
          ctx.lineWidth = Math.max(2, a.s * 0.55);
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(mid.x, mid.y, b.x, b.y); ctx.stroke();
        }
        if (isNext) beam(g.x, 0, g.z, 44, 'rgba(255,215,120,A)');
      });
    });
    for (const npc of W.NPCS) {
      if (!nearCam(npc.x, npc.z, 200)) continue;
      const y = W.height(npc.x, npc.z);
      push(depthOf(npc.x, y + 2, npc.z), () => {
        drawFigure(npc.x, y, npc.z, Math.atan2(P.x - npc.x, P.z - npc.z), 0, npc.color, '#f2c9a0', false);
        const p = project(npc.x, y + 6.4 + Math.sin(t * 2.4 + npc.x) * 0.18, npc.z);
        if (p && p.d < 95 && S.mode !== 'title') {
          ctx.font = '700 ' + clamp(p.s * 1.05, 10, 17) + 'px "Segoe UI",system-ui,sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(10,16,38,0.55)';
          const tw = ctx.measureText(npc.name).width;
          ctx.beginPath(); ctx.roundRect(p.x - tw / 2 - 7, p.y - 15, tw + 14, 21, 9); ctx.fill();
          ctx.fillStyle = '#fff'; ctx.fillText(npc.name, p.x, p.y);
          if (S.quest === 0 && npc.id === 'mara') {
            ctx.fillStyle = '#ffd166'; ctx.font = '900 22px "Segoe UI",system-ui,sans-serif';
            ctx.fillText('!', p.x, p.y - 22);
          }
        }
      });
    }

    // ---- player / skiff ----
    function drawFigure(x, y, z, facing, phase, coat, skin, isPlayer) {
      const base = project(x, y, z); if (!base) return;
      const s = base.s;
      // shadow
      const sh = project(x, Math.max(W.height(x, z), 0) + 0.15, z);
      if (sh) {
        ctx.fillStyle = 'rgba(8,14,30,0.35)';
        ctx.beginPath(); ctx.ellipse(sh.x, sh.y, Math.max(3, s * 1.15), Math.max(1.5, s * 0.42), 0, 0, 7); ctx.fill();
      }
      const swing = Math.sin(phase) * (isPlayer && S.moving ? 1 : 0.12);
      const hip = project(x, y + 2.15, z), chest = project(x, y + 3.9, z), head = project(x, y + 4.95, z);
      if (!hip || !chest || !head) return;
      const sideX = Math.cos(facing - camYaw), fwd = Math.sin(facing - camYaw);
      ctx.lineCap = 'round';
      // legs
      ctx.strokeStyle = '#33415e'; ctx.lineWidth = Math.max(2, s * 0.52);
      for (const side of [-1, 1]) {
        const foot = project(x + Math.sin(facing) * swing * side * 1.15 + Math.cos(facing) * side * 0.42,
                             y + Math.max(0, Math.cos(phase) * side) * 0.5,
                             z + Math.cos(facing) * swing * side * 1.15 - Math.sin(facing) * side * 0.42);
        if (foot) { ctx.beginPath(); ctx.moveTo(hip.x, hip.y); ctx.lineTo(foot.x, foot.y); ctx.stroke(); }
      }
      // coat body
      ctx.fillStyle = shade(coat, pal.light + 0.25, pal.fog, fogT(base.d) * 0.5);
      ctx.beginPath();
      ctx.moveTo(chest.x - s * 0.95, chest.y);
      ctx.lineTo(chest.x + s * 0.95, chest.y);
      ctx.lineTo(hip.x + s * 1.15, hip.y + s * 0.5);
      ctx.lineTo(hip.x - s * 1.15, hip.y + s * 0.5);
      ctx.closePath(); ctx.fill();
      // arms
      ctx.strokeStyle = shade(coat, pal.light, pal.fog, fogT(base.d) * 0.5);
      ctx.lineWidth = Math.max(2, s * 0.44);
      for (const side of [-1, 1]) {
        const hand = project(x + Math.sin(facing) * -swing * side * 1.0 + Math.cos(facing) * side * 1.15,
                             y + 2.5, z + Math.cos(facing) * -swing * side * 1.0 - Math.sin(facing) * side * 1.15);
        if (hand) { ctx.beginPath(); ctx.moveTo(chest.x + side * s * 0.8, chest.y + s * 0.2); ctx.lineTo(hand.x, hand.y); ctx.stroke(); }
      }
      // scarf + head + hat
      ctx.fillStyle = '#ffd166';
      ctx.beginPath(); ctx.ellipse(chest.x, chest.y - s * 0.18, s * 0.85, s * 0.34, 0, 0, 7); ctx.fill();
      ctx.fillStyle = skin;
      ctx.beginPath(); ctx.arc(head.x, head.y, Math.max(2.5, s * 0.78), 0, 7); ctx.fill();
      ctx.fillStyle = isPlayer ? '#2e6f8e' : '#5b4a68';
      ctx.beginPath(); ctx.ellipse(head.x, head.y - s * 0.55, s * 1.05, s * 0.30, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(head.x, head.y - s * 0.62, s * 0.66, Math.PI, 0); ctx.fill();
      if (isPlayer) glow(x, y + 3.4, z, 4.2, 'rgba(255,210,130,A)', 0.20 + night * 0.4);
      void sideX; void fwd;
    }
    function drawSkiff(x, y, z, facing) {
      const bob = Math.sin(t * 2.6) * 0.22;
      box(x, y + bob, z, 4.6, 1.5, 10.5, facing, '#a9713f', '#7d5228', '#96652f');
      box(x, y + 1.5 + bob, z, 3.8, 0.8, 8.6, facing, '#c98d4e', '#a9713f', '#b87f42');
      const mx = x - Math.sin(facing) * 0.6, mz = z - Math.cos(facing) * 0.6;
      box(mx, y + 2 + bob, mz, 0.45, 8.6, 0.45, facing, '#6d4f2e', '#5d4230', '#6d4f2e');
      // sail
      const top = project(mx, y + 10.4 + bob, mz);
      const bl = project(mx - Math.cos(facing) * 3.4, y + 3.2 + bob, mz + Math.sin(facing) * 3.4);
      const br = project(mx + Math.cos(facing) * 3.4, y + 3.2 + bob, mz - Math.sin(facing) * 3.4);
      if (top && bl && br) {
        poly([top, bl, br], shade('#f6ead2', pal.light + 0.15, pal.fog, fogT(top.d) * 0.5));
        const mid = project(mx, y + 6.4 + bob, mz);
        if (mid) {
          ctx.fillStyle = '#c94f6d';
          ctx.beginPath(); ctx.arc(mid.x, mid.y, Math.max(2.5, mid.s * 0.95), 0, 7); ctx.fill();
          ctx.fillStyle = '#ffd166';
          ctx.beginPath(); ctx.arc(mid.x, mid.y, Math.max(1.2, mid.s * 0.45), 0, 7); ctx.fill();
        }
      }
      // bow lantern + hover glow
      const bx = x + Math.sin(facing) * 5.2, bz = z + Math.cos(facing) * 5.2;
      glow(bx, y + 2.6 + bob, bz, 4.6, 'rgba(255,200,110,A)', 0.5 + night * 0.4);
      glow(x, y + 0.4, z, 8.5, 'rgba(110,220,255,A)', 0.28);
      const lp = project(bx, y + 2.6 + bob, bz);
      if (lp) { ctx.fillStyle = '#ffca7a'; ctx.beginPath(); ctx.arc(lp.x, lp.y, Math.max(2, lp.s * 0.5), 0, 7); ctx.fill(); }
    }
    // parked skiff (when not riding)
    if (!S.riding) push(depthOf(S.skiff.x, S.skiff.y + 2, S.skiff.z),
      () => drawSkiff(S.skiff.x, S.skiff.y, S.skiff.z, S.skiff.yaw));
    push(depthOf(P.x, P.y + 2, P.z), () => {
      if (S.riding) {
        drawSkiff(P.x, P.y, P.z, P.yaw);
        drawFigure(P.x - Math.sin(P.yaw) * 1.6, P.y + 2.1, P.z - Math.cos(P.yaw) * 1.6, P.yaw, 0, '#2e8f86', '#f2c9a0', true);
      } else {
        drawFigure(P.x, P.y, P.z, P.yaw, P.walkPhase, '#2e8f86', '#f2c9a0', true);
      }
    });
    // quest target beam
    const target = S.questTarget;
    if (target && S.mode === 'play') {
      push(depthOf(target.x, 6, target.z), () => {
        beam(target.x, Math.max(W.height(target.x, target.z), 0), target.z, 85, 'rgba(255,215,120,A)');
        const p = project(target.x, Math.max(W.height(target.x, target.z), 0) + 9 + Math.sin(t * 3) * 1.2, target.z);
        if (p) {
          ctx.fillStyle = '#ffd166';
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.PI / 4);
          const s = clamp(p.s * 1.15, 5, 16); ctx.fillRect(-s / 2, -s / 2, s, s); ctx.restore();
        }
      });
    }

    items.sort((a, b) => b[0] - a[0]);
    for (const [, fn] of items) fn();

    // particles + fireflies (screen-space finish)
    for (const pt of S.particles) {
      const p = project(pt.x, pt.y, pt.z); if (!p) continue;
      ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.2, p.s * pt.size), 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (night > 0.15) {
      for (let i = 0; i < 42; i++) {
        const fx = P.x + Math.sin(i * 37.7 + t * 0.35) * 42;
        const fz = P.z + Math.cos(i * 53.1 + t * 0.28) * 42;
        const fy = Math.max(W.height(fx, fz), 0) + 2 + Math.sin(t * 1.7 + i * 2.3) * 1.4;
        const p = project(fx, fy, fz); if (!p || p.d > 90) continue;
        ctx.fillStyle = 'rgba(190,255,170,' + (night * (0.35 + 0.4 * Math.sin(t * 3 + i))) + ')';
        ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1.1, p.s * 0.16), 0, 7); ctx.fill();
      }
    }
    // vignette
    const vg = ctx.createRadialGradient(cw / 2, ch / 2, ch * 0.42, cw / 2, ch / 2, ch * 0.95);
    vg.addColorStop(0, 'rgba(6,10,28,0)'); vg.addColorStop(1, 'rgba(6,10,28,0.38)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, cw, ch);

    drawHUD(ctx, cw, ch, S, pal, night);
  }

  function panel(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r || 12);
    ctx.fillStyle = 'rgba(10,18,42,0.62)'; ctx.fill();
    ctx.strokeStyle = 'rgba(160,220,255,0.35)'; ctx.lineWidth = 1.2; ctx.stroke();
  }
  function drawHUD(ctx, cw, ch, S, pal, night) {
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

    // quest tracker
    const q = W.QUESTS[Math.min(S.quest, W.QUESTS.length - 1)];
    panel(ctx, 16, 16, 318, 86, 14);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffd166'; ctx.font = '800 13px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('✦ QUEST ' + (Math.min(S.quest + 1, 6)) + ' / 6 — ' + q.title.toUpperCase(), 32, 40);
    ctx.fillStyle = '#eaf4ff'; ctx.font = '600 15.5px "Segoe UI",system-ui,sans-serif';
    wrapText(ctx, S.questText, 32, 63, 288, 19, 2);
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
    ctx.fillText('WASD move · drag mouse look · SHIFT sprint · SPACE jump/glide · E talk · F skiff · M chart', cw - 232, ch - 18);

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
      wrapText(ctx, S.dialogue.text, x + 24, y + 57, wdt - 48, 22, 2);
      ctx.fillStyle = 'rgba(230,244,255,0.7)'; ctx.font = '600 12.5px "Segoe UI",system-ui,sans-serif'; ctx.textAlign = 'right';
      ctx.fillText('E / click ▸', x + wdt - 20, y + 90);
    }
    if (S.mapOpen) drawChart(ctx, cw, ch, S);
    if (S.mode === 'complete') drawComplete(ctx, cw, ch, S);
    void pal;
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
    ctx.fillStyle = '#173d63'; ctx.fillRect(cx - R, cy - R, size, size);
    const scale = R / 275;
    // land blobs
    for (const isl of W.ISLANDS) {
      const [ix, iy] = mapXY(isl.x, isl.z, cx, cy, scale);
      ctx.fillStyle = { meadow: '#4d9e57', sakura: '#7ab56a', desert: '#d9b26a', snow: '#dfeaf4', rock: '#8b93a3', falls: '#3f9668' }[isl.biome] || '#4d9e57';
      ctx.beginPath(); ctx.arc(ix, iy, isl.r * scale * 0.92, 0, 7); ctx.fill();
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
    ctx.strokeStyle = 'rgba(180,225,255,0.65)'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.stroke();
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
      if (h < 0.2) continue;
      const [mx, my] = mapXY(gx, gz, cx, cy, scale);
      ctx.fillStyle = h > 24 ? '#eef4fa' : h > 12 ? '#8aa86a' : '#6fae62';
      if (W.biomeAt(gx, gz, h) === 'desert') ctx.fillStyle = '#dec084';
      if (W.biomeAt(gx, gz, h) === 'sakura') ctx.fillStyle = '#a8c48a';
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
    ctx.fillStyle = '#ffe9b8'; ctx.font = 'italic 700 21px Georgia,serif';
    ctx.fillText('— The Ninth Beacon —', cw / 2, ch * 0.285 + Math.min(96, cw * 0.076) + 40);
    ctx.fillStyle = 'rgba(240,248,255,0.94)'; ctx.font = '600 16.5px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('Cross nine isles on foot and by hover-skiff. Gather star shards, ride the buoy trial,', cw / 2, ch * 0.635);
    ctx.fillText('and relight the beacon before the aurora fades.', cw / 2, ch * 0.635 + 24);
    const chips = ['9 LANDMARKS', '6-QUEST STORY', 'FOOT + SKIFF', 'DAY / NIGHT AURORA', 'LIVE CHART'];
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
    ctx.fillText('WASD move · drag mouse to look · SHIFT sprint · SPACE jump / glide · E talk · F board skiff · M chart · P pause', cw / 2, ch * 0.875);
  }
  function drawComplete(ctx, cw, ch, S) {
    ctx.fillStyle = 'rgba(6,12,34,0.55)'; ctx.fillRect(0, 0, cw, ch);
    const wdt = 560, x = cw / 2 - wdt / 2, y = ch / 2 - 190;
    panel(ctx, x, y, wdt, 380, 22);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd166'; ctx.font = '800 15px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('✦  T H E   A U R O R A   S I N G S   A G A I N  ✦', cw / 2, y + 52);
    ctx.fillStyle = '#fff'; ctx.font = '900 46px Georgia,serif';
    ctx.fillText('Beacon Restored!', cw / 2, y + 108);
    ctx.fillStyle = '#eaf4ff'; ctx.font = '600 16.5px "Segoe UI",system-ui,sans-serif';
    const mins = Math.floor(S.elapsed / 60), secs = Math.floor(S.elapsed % 60);
    ctx.fillText('You crossed the archipelago and relit the Ninth Beacon.', cw / 2, y + 148);
    ctx.font = '700 17px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('◆ Star shards  ' + S.shards + ' / 12      ⌂ Landmarks  ' + S.discovered.size + ' / 9', cw / 2, y + 196);
    ctx.fillText('⏱ Time  ' + mins + ':' + String(secs).padStart(2, '0') + '      ⛵ Distance  ' + (S.distance / 1000).toFixed(2) + ' km', cw / 2, y + 230);
    ctx.fillStyle = '#ffd166'; ctx.font = '900 20px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('ENTER — keep exploring      R — new voyage', cw / 2, y + 300);
    ctx.fillStyle = 'rgba(230,244,255,0.75)'; ctx.font = '600 13.5px "Segoe UI",system-ui,sans-serif';
    ctx.fillText('The isles are yours: every shard, shrine and sunset still waits.', cw / 2, y + 336);
  }

  window.OW_RENDER = { draw };
})();
