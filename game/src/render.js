// render.js — every pixel of Sayap Kobar is drawn here on one 2D canvas:
// sky, sea, a projected island heightfield, volcano smoke, rings, clouds,
// the chase-view seaplane, and the full glass HUD with lit instruments.
// Projection is a small yaw/pitch camera; the horizon tilt comes from
// rotating the projected points by the bank angle around screen centre.

import { CFG, PALETTE, TERRAIN_COLORS } from './config.js';
import { heightAt, isLand, onRunway, RUNWAY, VOLCANO, RESCUE_BEACON, FIRE_ZONES, ISLANDS } from './world.js';
import { mulberry32 } from './random.js';

const TAU = Math.PI * 2;

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function lerp(a, b, t) { return a + (b - a) * t; }

// Parse #rrggbb or rgb(r,g,b) and mix toward another colour.
function parseColor(c) {
  if (c.startsWith('#')) {
    const p = parseInt(c.slice(1), 16);
    return [(p >> 16) & 255, (p >> 8) & 255, p & 255];
  }
  const m = c.match(/\d+/g);
  return [Number(m[0]), Number(m[1]), Number(m[2])];
}

function mixHex(a, b, t) {
  const pa = parseColor(a), pb = parseColor(b);
  const r = Math.round(lerp(pa[0], pb[0], t));
  const g = Math.round(lerp(pa[1], pb[1], t));
  const bl = Math.round(lerp(pa[2], pb[2], t));
  return `rgb(${r},${g},${bl})`;
}

function terrainColor(h) {
  let c = TERRAIN_COLORS[0].c;
  for (const stop of TERRAIN_COLORS) {
    if (h >= stop.h) c = stop.c;
  }
  return c;
}

// Clouds are fixed by seed so every run paints the same sky.
const CLOUDS = (() => {
  const rnd = mulberry32(777);
  const out = [];
  for (let i = 0; i < 46; i++) {
    const a = rnd() * TAU, d = 400 + rnd() * 3000;
    out.push({
      x: Math.cos(a) * d, z: Math.sin(a) * d - 400,
      y: 720 + rnd() * 420, s: 120 + rnd() * 160, puff: 0.6 + rnd() * 0.7,
    });
  }
  return out;
})();

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, S = 1; // S = scale factor, canvas height / 800

  function resize(w, h) { W = w; H = h; S = h / 800; canvas.width = w; canvas.height = h; }

  // --- camera ---------------------------------------------------------------
  function cameraBasis(plane) {
    const h = plane.heading, p = plane.pitchVis;
    const fwd = [Math.sin(h) * Math.cos(p), Math.sin(p), Math.cos(h) * Math.cos(p)];
    const right = [Math.cos(h), 0, -Math.sin(h)];
    // up = fwd × right (right-handed): y component is +cos(p), pointing up.
    const up = [
      fwd[1] * right[2] - fwd[2] * right[1],
      fwd[2] * right[0] - fwd[0] * right[2],
      fwd[0] * right[1] - fwd[1] * right[0],
    ];
    return { fwd, right, up };
  }

  function project(p, cam, basis, f) {
    const dx = p[0] - cam[0], dy = p[1] - cam[1], dz = p[2] - cam[2];
    const xc = dx * basis.right[0] + dy * basis.right[1] + dz * basis.right[2];
    const yc = dx * basis.up[0] + dy * basis.up[1] + dz * basis.up[2];
    const zc = dx * basis.fwd[0] + dy * basis.fwd[1] + dz * basis.fwd[2];
    if (zc < 6) return null;
    let sx = W / 2 + (xc / zc) * f;
    let sy = H * 0.46 - (yc / zc) * f;
    // Bank tilts the whole picture around the screen centre.
    const bank = cam.bank || 0;
    if (bank) {
      const cx = W / 2, cy = H * 0.46;
      const c = Math.cos(bank), s = Math.sin(bank);
      const rx = sx - cx, ry = sy - cy;
      sx = cx + rx * c - ry * s;
      sy = cy + rx * s + ry * c;
    }
    return { x: sx, y: sy, d: zc };
  }

  // --- sky & sea --------------------------------------------------------------
  function drawSkySea(pal, pitchVis) {
    const horizonY = H * 0.46 - Math.tan(pitchVis) * H * CFG.focal;
    const sky = ctx.createLinearGradient(0, 0, 0, Math.max(1, horizonY));
    sky.addColorStop(0, pal.skyTop); sky.addColorStop(0.65, pal.skyMid); sky.addColorStop(1, pal.skyHorizon);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, Math.max(1, horizonY));
    const sea = ctx.createLinearGradient(0, horizonY, 0, H);
    sea.addColorStop(0, pal.seaShallow); sea.addColorStop(0.25, pal.seaDeep); sea.addColorStop(1, '#082a44');
    ctx.fillStyle = sea;
    ctx.fillRect(0, Math.max(0, horizonY), W, H - Math.max(0, horizonY));
    // Sun / moon disc.
    const sunX = W * 0.78, sunY = Math.max(40, horizonY - H * 0.22);
    const g = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 90 * S);
    g.addColorStop(0, pal.sun); g.addColorStop(0.35, pal.sun + 'cc'); g.addColorStop(1, pal.sun + '00');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(sunX, sunY, 90 * S, 0, TAU); ctx.fill();
    return horizonY;
  }

  // --- terrain ------------------------------------------------------------------
  function drawTerrain(pal, plane, cam, basis, f, t) {
    const depths = [3200, 2800, 2400, 2050, 1750, 1480, 1240, 1040, 870, 720, 590, 480, 390, 310, 245, 190, 145, 110, 82, 60, 44];
    const lats = [];
    for (let l = -2000; l <= 2000; l += 125) lats.push(l);
    // Precompute grid points per row: [x, y, z] world + projected.
    const rows = depths.map((d) => {
      return lats.map((l) => {
        const wx = cam[0] + basis.fwd[0] * d + basis.right[0] * l;
        const wz = cam[2] + basis.fwd[2] * d + basis.right[2] * l;
        const h = heightAt(wx, wz);
        const pt = project([wx, h, wz], cam, basis, f);
        return { h, pt, d };
      });
    });
    // Paint far rows first so near ground overwrites far ground.
    for (let r = 0; r < rows.length - 1; r++) {
      const rowA = rows[r], rowB = rows[r + 1];
      for (let c = 0; c < lats.length - 1; c++) {
        const a = rowA[c], b = rowA[c + 1], cc = rowB[c + 1], d = rowB[c];
        if (!a.pt || !b.pt || !cc.pt || !d.pt) continue;
        const hAvg = (a.h + b.h + cc.h + d.h) / 4;
        if (hAvg < 1.2) continue; // sea shows through here
        const fogT = clamp(a.d / 3400, 0, 0.85);
        let col = mixHex(terrainColor(hAvg), pal.fog, fogT);
        // Subtle per-quad tint breaks the flat banding of the mesh rows.
        const tint = ((r * 7 + c * 13) % 5) / 5 * 0.07;
        col = (r + c) % 2 === 0 ? mixHex(col, '#000000', tint) : mixHex(col, '#ffffff', tint * 0.6);
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(a.pt.x, a.pt.y); ctx.lineTo(b.pt.x, b.pt.y);
        ctx.lineTo(cc.pt.x, cc.pt.y); ctx.lineTo(d.pt.x, d.pt.y);
        ctx.closePath(); ctx.fill();
      }
    }
    // Shoreline foam: a bright rim where land meets sea (near rows only).
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    for (let r = rows.length - 6; r < rows.length - 1; r++) {
      for (let c = 0; c < lats.length - 1; c++) {
        const a = rows[r][c], b = rows[r][c + 1];
        if (!a.pt || !b.pt) continue;
        if ((a.h < 3 && b.h >= 3) || (a.h >= 3 && b.h < 3)) {
          ctx.beginPath(); ctx.moveTo(a.pt.x, a.pt.y); ctx.lineTo(b.pt.x, b.pt.y); ctx.stroke();
        }
      }
    }
    // Wave streaks on the open sea.
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 26; i++) {
      const d = 120 + i * 110;
      const wob = Math.sin(t * 0.7 + i * 1.7) * 30;
      const y = H * 0.46 + (H * CFG.focal) * (8 / d) * 0.9 + wob * 0.02;
      if (y < H * 0.46 + 4 || y > H) continue;
      const len = 60 + (d / 3200) * 320;
      const x0 = ((i * 397) % 1400) - 200 + wob;
      ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + len, y); ctx.stroke();
    }
  }

  function drawRunway(pal, cam, basis, f, weather, t) {
    const hw = RUNWAY.wid / 2, hl = RUNWAY.len / 2;
    const corners = [
      [RUNWAY.x - hl, RUNWAY.surfaceH, RUNWAY.z - hw],
      [RUNWAY.x + hl, RUNWAY.surfaceH, RUNWAY.z - hw],
      [RUNWAY.x + hl, RUNWAY.surfaceH, RUNWAY.z + hw],
      [RUNWAY.x - hl, RUNWAY.surfaceH, RUNWAY.z + hw],
    ].map((p) => project(p, cam, basis, f));
    if (corners.some((p) => !p)) return;
    ctx.fillStyle = weather === 'dusk' ? '#3a3f4a' : '#565d68';
    ctx.beginPath();
    ctx.moveTo(corners[0].x, corners[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(corners[i].x, corners[i].y);
    ctx.closePath(); ctx.fill();
    // Centreline dashes.
    ctx.strokeStyle = '#f5d76e'; ctx.lineWidth = Math.max(1, 2.5 * S);
    for (let i = 0; i < 9; i++) {
      const a = -hl + 40 + i * 72, b = a + 36;
      const p1 = project([RUNWAY.x + a, RUNWAY.surfaceH + 0.4, RUNWAY.z], cam, basis, f);
      const p2 = project([RUNWAY.x + b, RUNWAY.surfaceH + 0.4, RUNWAY.z], cam, basis, f);
      if (!p1 || !p2) continue;
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
    }
    // White threshold bars at both ends so the strip reads from far away.
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(2, 4 * S);
    for (const end of [-hl + 12, hl - 12]) {
      const p1 = project([RUNWAY.x + end, RUNWAY.surfaceH + 0.4, RUNWAY.z - hw + 6], cam, basis, f);
      const p2 = project([RUNWAY.x + end, RUNWAY.surfaceH + 0.4, RUNWAY.z + hw - 6], cam, basis, f);
      if (!p1 || !p2) continue;
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
    }
    // Edge lights glow at dusk.
    if (weather === 'dusk' || weather === 'storm') {
      ctx.fillStyle = '#ffd27d';
      for (let i = 0; i <= 12; i++) {
        for (const side of [-hw, hw]) {
          const p = project([RUNWAY.x - hl + (i / 12) * RUNWAY.len, RUNWAY.surfaceH + 1, RUNWAY.z + side], cam, basis, f);
          if (!p) continue;
          ctx.beginPath(); ctx.arc(p.x, p.y, 2.4 * S, 0, TAU); ctx.fill();
        }
      }
    }
  }

  function drawRings(rings, ringIndex, cam, basis, f, t) {
    rings.forEach((ring, i) => {
      if (i < ringIndex) return; // passed rings disappear
      const c = project([ring.x, ring.y, ring.z], cam, basis, f);
      if (!c) return;
      const isNext = i === ringIndex;
      const rr = Math.max(4, (ring.r * f) / c.d);
      const pulse = isNext ? 0.75 + 0.25 * Math.sin(t * 4) : 0.55;
      const col = isNext ? '255,176,32' : '120,220,255';
      // Guide line down to the ground.
      const g = project([ring.x, Math.max(2, heightAt(ring.x, ring.z)), ring.z], cam, basis, f);
      if (g) {
        ctx.strokeStyle = `rgba(${col},0.35)`;
        ctx.lineWidth = 1.5 * S;
        ctx.setLineDash([6 * S, 6 * S]);
        ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(g.x, g.y); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.lineWidth = Math.max(2, 7 * S);
      ctx.strokeStyle = `rgba(${col},${0.25 * pulse})`;
      ctx.beginPath(); ctx.arc(c.x, c.y, rr, 0, TAU); ctx.stroke();
      ctx.lineWidth = Math.max(1.5, 3 * S);
      ctx.strokeStyle = `rgba(${col},${pulse})`;
      ctx.beginPath(); ctx.arc(c.x, c.y, rr, 0, TAU); ctx.stroke();
      // Only the next ring gets a label, so labels never stack on each other.
      if (!isNext) return;
      ctx.font = `bold ${Math.round(15 * S)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgba(${col},0.95)`;
      ctx.fillText(ring.label, c.x, c.y - rr - 10 * S);
      const dist = Math.round(c.d);
      ctx.font = `${Math.round(13 * S)}px system-ui, sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillText(`${dist} m`, c.x, c.y + rr + 20 * S);
    });
  }

  function drawBeacon(cam, basis, f, t) {
    const b = RESCUE_BEACON;
    const p = project([b.x, heightAt(b.x, b.z) + 6, b.z], cam, basis, f);
    if (!p) return;
    const pulse = 0.6 + 0.4 * Math.sin(t * 5);
    const g = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, 46 * S);
    g.addColorStop(0, `rgba(255,120,40,${0.8 * pulse})`);
    g.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(p.x, p.y, 46 * S, 0, TAU); ctx.fill();
    // Light column.
    const top = project([b.x, heightAt(b.x, b.z) + 160, b.z], cam, basis, f);
    if (top) {
      const lg = ctx.createLinearGradient(p.x, p.y, top.x, top.y);
      lg.addColorStop(0, `rgba(255,150,60,${0.5 * pulse})`);
      lg.addColorStop(1, 'rgba(255,150,60,0)');
      ctx.strokeStyle = lg; ctx.lineWidth = 5 * S;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(top.x, top.y); ctx.stroke();
    }
    ctx.font = `bold ${Math.round(13 * S)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffb066';
    ctx.fillText('CLIMBERS — SLOW TO 90 KT', p.x, p.y - 56 * S);
  }

  function drawFires(cam, basis, f, t) {
    for (const z of FIRE_ZONES) {
      const gy = heightAt(z.x, z.z);
      const p = project([z.x, gy + 8, z.z], cam, basis, f);
      if (!p) continue;
      const flick = 0.7 + 0.3 * Math.sin(t * 9 + z.x);
      const g = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, 60 * S * flick);
      g.addColorStop(0, 'rgba(255,90,20,0.85)');
      g.addColorStop(0.5, 'rgba(255,140,30,0.4)');
      g.addColorStop(1, 'rgba(255,90,20,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, 60 * S * flick, 0, TAU); ctx.fill();
    }
  }

  function drawClouds(weather, cam, basis, f) {
    const dark = weather === 'storm';
    const tint = weather === 'dusk' ? '255,205,170' : '255,255,255';
    for (const c of CLOUDS) {
      const p = project([c.x, c.y, c.z], cam, basis, f);
      if (!p || p.d < 600) continue;
      const r = Math.max(6, (c.s * f) / p.d);
      if (r < 4 || p.x < -r * 2 || p.x > W + r * 2 || p.y < -r || p.y > H + r) continue;
      ctx.fillStyle = dark ? 'rgba(52,60,74,0.88)' : `rgba(${tint},${0.82 * c.puff})`;
      for (let k = 0; k < 4; k++) {
        const ox = (k - 1.5) * r * 0.55, oy = (k % 2 ? -1 : 1) * r * 0.12;
        ctx.beginPath();
        ctx.ellipse(p.x + ox, p.y + oy, r * 0.62, r * 0.34, 0, 0, TAU);
        ctx.fill();
      }
    }
  }

  function drawSmoke(cam, basis, f, t) {
    for (let i = 0; i < 26; i++) {
      const age = (t * 0.045 + i * 0.037) % 1;
      const px = VOLCANO.x + Math.sin(i * 2.3) * 60 * age + age * 260;
      const pz = VOLCANO.z + Math.cos(i * 1.7) * 60 * age + age * 120;
      const py = VOLCANO.peakH + age * 520;
      const p = project([px, py, pz], cam, basis, f);
      if (!p) continue;
      const r = Math.max(3, ((26 + age * 90) * f) / p.d);
      ctx.fillStyle = `rgba(90,84,80,${(1 - age) * 0.42})`;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
    }
    // Crater glow.
    const c = project([VOLCANO.x, VOLCANO.peakH - 20, VOLCANO.z], cam, basis, f);
    if (c) {
      const g = ctx.createRadialGradient(c.x, c.y, 2, c.x, c.y, 40 * S);
      g.addColorStop(0, 'rgba(255,80,20,0.75)');
      g.addColorStop(1, 'rgba(255,80,20,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(c.x, c.y, 40 * S, 0, TAU); ctx.fill();
    }
  }

  function drawRain(t) {
    ctx.strokeStyle = 'rgba(200,215,235,0.35)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 220; i++) {
      const seedX = (i * 977) % 1280, seedY = (i * 571) % 800;
      const x = (seedX + t * 60) % (W + 40) - 20;
      const y = (seedY + t * 620) % (H + 40) - 20;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 6, y + 22); ctx.stroke();
    }
  }

  // --- the seaplane, chase view -------------------------------------------------
  function drawPlane(plane, t) {
    const px = W / 2, py = H * 0.52 - plane.pitchVis * 60 * S;
    const sc = S * (1 + clamp(plane.speed / CFG.maxSpeed, 0, 1) * 0.08);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(plane.bank * 0.85);
    ctx.scale(sc, sc);
    // Prop blur disc at the nose (top, far away).
    ctx.fillStyle = 'rgba(220,230,240,0.28)';
    ctx.beginPath(); ctx.ellipse(0, -118, 16, 46, 0, 0, TAU); ctx.fill();
    // Floats.
    ctx.fillStyle = '#1d5f7a';
    ctx.beginPath(); ctx.roundRect(-52, 58, 26, 12, 6); ctx.roundRect(26, 58, 26, 12, 6); ctx.fill();
    ctx.fillStyle = '#2a7ea3';
    ctx.beginPath(); ctx.roundRect(-52, 54, 26, 8, 4); ctx.roundRect(26, 54, 26, 8, 4); ctx.fill();
    // Wings — wide, slightly swept, orange tips.
    ctx.fillStyle = '#e8eef2';
    ctx.beginPath();
    ctx.moveTo(-14, -58); ctx.lineTo(-168, -18); ctx.lineTo(-168, 2); ctx.lineTo(-14, -30);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(14, -58); ctx.lineTo(168, -18); ctx.lineTo(168, 2); ctx.lineTo(14, -30);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ff7a1a';
    ctx.beginPath(); ctx.moveTo(-168, -18); ctx.lineTo(-146, -21); ctx.lineTo(-146, 0); ctx.lineTo(-168, 2); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(168, -18); ctx.lineTo(146, -21); ctx.lineTo(146, 0); ctx.lineTo(168, 2); ctx.closePath(); ctx.fill();
    // Fuselage — tapered, nose away from camera.
    const body = ctx.createLinearGradient(-20, 0, 20, 0);
    body.addColorStop(0, '#f4f8fa'); body.addColorStop(0.5, '#ffffff'); body.addColorStop(1, '#cfdde6');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(-13, -118); ctx.quadraticCurveTo(-20, -40, -17, 52);
    ctx.quadraticCurveTo(-16, 72, 0, 74); ctx.quadraticCurveTo(16, 72, 17, 52);
    ctx.quadraticCurveTo(20, -40, 13, -118); ctx.quadraticCurveTo(0, -128, -13, -118);
    ctx.closePath(); ctx.fill();
    // Teal cheatline + cockpit windows.
    ctx.fillStyle = '#0f7d8c';
    ctx.beginPath(); ctx.moveTo(-15, -58); ctx.lineTo(15, -58); ctx.lineTo(16, -46); ctx.lineTo(-16, -46); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#12303e';
    ctx.beginPath(); ctx.roundRect(-11, -96, 22, 16, 5); ctx.fill();
    ctx.fillStyle = 'rgba(140,220,255,0.85)';
    ctx.beginPath(); ctx.roundRect(-9, -94, 18, 6, 3); ctx.fill();
    // Registration.
    ctx.fillStyle = '#12303e';
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PK-KBR', 0, 34);
    // Tail fin + stabiliser.
    ctx.fillStyle = '#0f7d8c';
    ctx.beginPath(); ctx.moveTo(-4, 52); ctx.lineTo(-16, 96); ctx.lineTo(16, 96); ctx.lineTo(4, 52); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#e8eef2';
    ctx.beginPath(); ctx.moveTo(-52, 74); ctx.lineTo(52, 74); ctx.lineTo(58, 88); ctx.lineTo(-58, 88); ctx.closePath(); ctx.fill();
    // Nav lights: red port, green starboard, white strobe blinking.
    ctx.fillStyle = '#ff2d2d'; ctx.beginPath(); ctx.arc(-166, -8, 4, 0, TAU); ctx.fill();
    ctx.fillStyle = '#2dff5e'; ctx.beginPath(); ctx.arc(166, -8, 4, 0, TAU); ctx.fill();
    if (Math.sin(t * 6) > 0) {
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 96, 4, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  // --- HUD ----------------------------------------------------------------------
  function text(str, x, y, size, color, align = 'left', bold = true) {
    ctx.font = `${bold ? 'bold ' : ''}${Math.round(size * S)}px system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  }

  function panel(x, y, w, h, alpha = 0.55) {
    ctx.fillStyle = `rgba(8,18,30,${alpha})`;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 10 * S); ctx.fill();
    ctx.strokeStyle = 'rgba(120,200,255,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function drawCompass(headingDeg) {
    const cx = W / 2, w = 460 * S, y = 14 * S;
    panel(cx - w / 2, y, w, 34 * S, 0.5);
    ctx.save();
    ctx.beginPath(); ctx.rect(cx - w / 2, y, w, 34 * S); ctx.clip();
    const labels = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    for (let d = -60; d <= 420; d += 15) {
      const deg = ((Math.round(headingDeg) + d) % 360 + 360) % 360;
      const x = cx + (d / 120) * w;
      if (x < cx - w / 2 - 10 || x > cx + w / 2 + 10) continue;
      const major = deg % 45 === 0;
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = major ? 2 : 1;
      ctx.beginPath(); ctx.moveTo(x, y + 8 * S); ctx.lineTo(x, y + (major ? 20 : 14) * S); ctx.stroke();
      if (major) text(labels[deg] || String(deg), x, y + 31 * S, 11, '#cfe9ff', 'center');
    }
    ctx.restore();
    // Centre caret + readout on a dark pill so it reads against bright cloud.
    ctx.fillStyle = '#ffb020';
    ctx.beginPath(); ctx.moveTo(cx - 6 * S, y + 2 * S); ctx.lineTo(cx + 6 * S, y + 2 * S); ctx.lineTo(cx, y + 9 * S); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(8,18,30,0.65)';
    ctx.beginPath(); ctx.roundRect(cx - 34 * S, y + 36 * S, 68 * S, 20 * S, 5 * S); ctx.fill();
    text(`${String(Math.round(headingDeg)).padStart(3, '0')}°`, cx, y + 36 * S + 15 * S, 13, '#ffffff', 'center');
  }

  function drawTape(x, value, unit, label, format) {
    const w = 86 * S, h = 190 * S, y = H * 0.22;
    panel(x, y, w, h, 0.5);
    text(label, x + w / 2, y + 16 * S, 11, '#9fd4ff', 'center');
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y + 20 * S, w, h - 40 * S); ctx.clip();
    const step = unit === 'kt' ? 10 : 50;
    const range = unit === 'kt' ? 60 : 300;
    for (let v = Math.floor((value - range) / step) * step; v <= value + range; v += step) {
      if (v < 0) continue;
      const dy = (value - v) * ((h - 40 * S) / (range * 2));
      const yy = y + h / 2 + dy;
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.beginPath(); ctx.moveTo(x + 8 * S, yy); ctx.lineTo(x + 18 * S, yy); ctx.stroke();
      text(String(v), x + w - 10 * S, yy + 4 * S, 11, '#dfeeff', 'right');
    }
    ctx.restore();
    // Centre value box.
    ctx.fillStyle = '#ffb020';
    ctx.beginPath(); ctx.roundRect(x + 4 * S, y + h / 2 - 15 * S, w - 8 * S, 30 * S, 5 * S); ctx.fill();
    text(format(value), x + w / 2, y + h / 2 + 5 * S, 15, '#101820', 'center');
  }

  function drawAttitude(plane) {
    const cx = 118 * S, cy = H - 108 * S, r = 62 * S;
    panel(cx - r - 16 * S, cy - r - 16 * S, (r + 16 * S) * 2, (r + 16 * S) * 2, 0.55);
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-plane.bank);
    ctx.translate(0, plane.pitchVis * r * 1.4);
    ctx.fillStyle = '#2f7fd0'; ctx.fillRect(-r, -r * 2, r * 2, r * 2);
    ctx.fillStyle = '#7a5230'; ctx.fillRect(-r, 0, r * 2, r * 2);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-r, 0); ctx.lineTo(r, 0); ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();
    // Fixed aircraft symbol.
    ctx.strokeStyle = '#ffb020'; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - 26 * S, cy); ctx.lineTo(cx - 6 * S, cy); ctx.moveTo(cx + 6 * S, cy); ctx.lineTo(cx + 26 * S, cy);
    ctx.moveTo(cx, cy); ctx.lineTo(cx, cy + 8 * S);
    ctx.stroke();
    ctx.restore();
    text('ATTITUDE', cx, cy + r + 26 * S, 10, '#9fd4ff', 'center');
  }

  function drawGauges(plane, mission, t) {
    const x0 = W / 2 - 190 * S, y0 = H - 96 * S;
    panel(x0, y0, 380 * S, 84 * S, 0.55);
    // Throttle bar.
    const bx = x0 + 18 * S, by = y0 + 14 * S, bw = 22 * S, bh = 56 * S;
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 4 * S); ctx.fill();
    ctx.fillStyle = '#37d67a';
    const th = clamp(plane.throttle, 0, 1);
    ctx.beginPath(); ctx.roundRect(bx, by + bh * (1 - th), bw, bh * th, 4 * S); ctx.fill();
    text('THR', bx + bw / 2, by + bh + 12 * S, 10, '#9fd4ff', 'center');
    text(`${Math.round(th * 100)}%`, bx + bw + 34 * S, by + 18 * S, 13, '#fff', 'left');
    // Fuel bar.
    const fx = bx + 92 * S, fw = 130 * S;
    text('FUEL', fx, by + 12 * S, 10, '#9fd4ff', 'left');
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.beginPath(); ctx.roundRect(fx, by + 18 * S, fw, 12 * S, 6 * S); ctx.fill();
    const fuel = clamp(plane.fuel / CFG.fuelMax, 0, 1);
    const lowFuel = fuel < 0.25 && Math.sin(t * 6) > 0;
    ctx.fillStyle = lowFuel ? '#ff4040' : fuel < 0.25 ? '#ff9040' : '#37b6ff';
    ctx.beginPath(); ctx.roundRect(fx, by + 18 * S, fw * fuel, 12 * S, 6 * S); ctx.fill();
    text(`${Math.round(plane.fuel)}`, fx + fw + 8 * S, by + 29 * S, 12, '#fff', 'left');
    // Water tank / cargo.
    text('TANK', fx, by + 48 * S, 10, '#9fd4ff', 'left');
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.beginPath(); ctx.roundRect(fx, by + 54 * S, fw, 12 * S, 6 * S); ctx.fill();
    ctx.fillStyle = '#4dd2ff';
    ctx.beginPath(); ctx.roundRect(fx, by + 54 * S, fw * clamp(mission.water, 0, 1), 12 * S, 6 * S); ctx.fill();
    text(mission.cargo ? 'CARGO ✓' : mission.water > 0.05 ? 'WATER ✓' : 'EMPTY', fx + fw + 8 * S, by + 65 * S, 12, '#fff', 'left');
    // Vertical speed.
    const vs = plane.vspeed;
    text('V/S', x0 + 330 * S, by + 12 * S, 10, '#9fd4ff', 'left');
    text(`${vs >= 0 ? '+' : ''}${vs.toFixed(1)} m/s`, x0 + 330 * S, by + 30 * S, 13, vs < -4 ? '#ff9040' : '#fff', 'left');
    text(plane.stalled ? 'STALL!' : 'FLAPS UP', x0 + 330 * S, by + 52 * S, 11, plane.stalled ? '#ff4040' : '#9fd4ff', 'left');
  }

  function drawMinimap(plane, rings, ringIndex, mission) {
    const w = 200 * S, h = 132 * S, x = W - w - 16 * S, y = 14 * S;
    panel(x, y, w, h, 0.5);
    const cx = x + w / 2, cy = y + h / 2;
    const scale = (w / 2 - 8 * S) / CFG.worldRadius;
    const px = (wx) => cx + wx * scale;
    const py = (wz) => cy + wz * scale;
    // Islands as blobs.
    ctx.fillStyle = '#2f8f5f';
    for (const isl of ISLANDS) {
      ctx.beginPath(); ctx.ellipse(px(isl.x), py(isl.z), Math.max(3, isl.r * scale), Math.max(3, isl.r * scale * 0.8), 0, 0, TAU); ctx.fill();
    }
    // Volcano marker.
    ctx.fillStyle = '#ff5a20';
    ctx.beginPath(); ctx.moveTo(px(VOLCANO.x), py(VOLCANO.z) - 7 * S); ctx.lineTo(px(VOLCANO.x) + 6 * S, py(VOLCANO.z) + 5 * S); ctx.lineTo(px(VOLCANO.x) - 6 * S, py(VOLCANO.z) + 5 * S); ctx.closePath(); ctx.fill();
    // Runway.
    ctx.strokeStyle = '#f5d76e'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(px(RUNWAY.x - RUNWAY.len / 2), py(RUNWAY.z)); ctx.lineTo(px(RUNWAY.x + RUNWAY.len / 2), py(RUNWAY.z)); ctx.stroke();
    // Next ring target.
    const ring = rings[ringIndex];
    if (ring) {
      ctx.strokeStyle = '#ffb020'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(px(ring.x), py(ring.z), 7 * S, 0, TAU); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,176,32,0.5)';
      ctx.beginPath(); ctx.moveTo(px(plane.x), py(plane.z)); ctx.lineTo(px(ring.x), py(ring.z)); ctx.stroke();
    }
    // Plane arrow.
    ctx.save();
    ctx.translate(px(plane.x), py(plane.z));
    ctx.rotate(Math.PI - plane.heading);
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.moveTo(0, -6 * S); ctx.lineTo(4 * S, 5 * S); ctx.lineTo(-4 * S, 5 * S); ctx.closePath(); ctx.fill();
    ctx.restore();
    text('MAP', x + 8 * S, y + 14 * S, 10, '#9fd4ff', 'left');
  }

  function drawMissionCard(mission, rings, ringIndex, score, timeLeft) {
    const w = 330 * S, x = 16 * S, y = 14 * S;
    panel(x, y, w, 92 * S, 0.55);
    text(mission.name, x + 12 * S, y + 20 * S, 13, '#ffb020', 'left');
    const obj = mission.objective;
    ctx.font = `${Math.round(12 * S)}px system-ui, sans-serif`;
    ctx.textAlign = 'left'; ctx.fillStyle = '#e8f4ff';
    const words = obj.split(' ');
    let line = '', ly = y + 38 * S;
    for (const word of words) {
      if (ctx.measureText(line + word).width > w - 24 * S) { ctx.fillText(line, x + 12 * S, ly); line = ''; ly += 15 * S; }
      line += word + ' ';
    }
    ctx.fillText(line, x + 12 * S, ly);
    // Ring progress dots.
    rings.forEach((_, i) => {
      ctx.fillStyle = i < ringIndex ? '#37d67a' : i === ringIndex ? '#ffb020' : 'rgba(255,255,255,0.3)';
      ctx.beginPath(); ctx.arc(x + 16 * S + i * 18 * S, y + 78 * S, 5 * S, 0, TAU); ctx.fill();
    });
    text(`SCORE ${score}`, x + w - 12 * S, y + 82 * S, 13, '#fff', 'right');
    text(`TIME ${Math.max(0, Math.ceil(timeLeft))}s`, x + w - 12 * S, y + 20 * S, 11, '#9fd4ff', 'right');
  }

  function drawBanner(message, messageT) {
    if (!message || messageT <= 0) return;
    const alpha = clamp(messageT, 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `bold ${Math.round(26 * S)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 8;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(message, W / 2, H * 0.30);
    ctx.restore();
  }

  function drawVignette(color, alpha) {
    const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.85);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, color.replace('A', String(alpha)));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  // --- main render --------------------------------------------------------------
  function render(S, t) {
    const plane = S.plane;
    const mission = S.mission;
    const pal = PALETTE[mission.weather] || PALETTE.day;
    const f = H * CFG.focal;
    const basis = cameraBasis(plane);
    const cam = [
      plane.x - basis.fwd[0] * CFG.chaseDistance,
      plane.y + CFG.chaseHeight - basis.fwd[1] * CFG.chaseDistance,
      plane.z - basis.fwd[2] * CFG.chaseDistance,
    ];
    cam.bank = plane.bank * 0.55;

    drawSkySea(pal, plane.pitchVis);
    drawTerrain(pal, plane, cam, basis, f, t);
    drawFires(cam, basis, f, t);
    drawRunway(pal, cam, basis, f, mission.weather, t);
    drawRings(S.rings, S.ringIndex, cam, basis, f, t);
    if (S.missionIndex === 0 && S.ringIndex >= 3) drawBeacon(cam, basis, f, t);
    drawClouds(mission.weather, cam, basis, f);
    drawSmoke(cam, basis, f, t);
    if (mission.weather === 'storm') drawRain(t);
    if (S.mode !== 'title') drawPlane(plane, t);

    if (S.mode === 'title') { drawTitleScreen(S, t); return; }

    // HUD.
    const headingDeg = ((plane.heading * 180 / Math.PI) % 360 + 360) % 360;
    drawCompass(headingDeg);
    drawTape(16, plane.speed * 1.944, 'kt', 'AIRSPEED', (v) => `${Math.round(v)}`);
    drawTape(W - 102, plane.y, 'm', 'ALTITUDE', (v) => `${Math.round(v)}`);
    drawAttitude(plane);
    drawGauges(plane, mission, t);
    drawMinimap(plane, S.rings, S.ringIndex, mission);
    drawMissionCard(mission, S.rings, S.ringIndex, S.score, S.timeLeft);
    drawBanner(S.message, S.messageT);
    if (plane.fuel <= 0) drawVignette('rgba(255,60,40,A)', 0.25 + 0.1 * Math.sin(t * 6));
    if (S.mode === 'crashed') drawCrash(S);
    if (S.mode === 'landed') drawLanded(S);
    if (S.mode === 'complete') drawComplete(S);
    if (S.mode === 'paused') drawPaused();
  }

  function drawTitleScreen(st, t) {
    ctx.fillStyle = 'rgba(6,16,28,0.45)';
    ctx.fillRect(0, 0, W, H);
    const cx = W / 2;
    text('SAYAP KOBAR', cx, H * 0.30, 64, '#ffffff', 'center');
    text('VOLCANO RESCUE  •  KEPULAUAN KOBAR', cx, H * 0.30 + 44 * S, 18, '#ffd27d', 'center');
    text('Fly the seaplane. Thread the rings. Save the climbers, douse the lava,', cx, H * 0.44, 16, '#e8f4ff', 'center');
    text('deliver the cargo — and bring her home to the runway.', cx, H * 0.44 + 24 * S, 16, '#e8f4ff', 'center');
    panel(cx - 300 * S, H * 0.54, 600 * S, 118 * S, 0.6);
    text('ARROWS / WASD — pitch & bank      SHIFT / CTRL — throttle', cx, H * 0.54 + 30 * S, 14, '#ffffff', 'center');
    text('MOUSE — hold & steer      SPACE — drop water / release cargo', cx, H * 0.54 + 56 * S, 14, '#ffffff', 'center');
    text('P — pause      R — retry sortie      M — mute', cx, H * 0.54 + 82 * S, 14, '#ffffff', 'center');
    text('3 MISSIONS  •  FUEL & DAMAGE MATTER  •  LAND ON WATER OR RUNWAY TO REFUEL', cx, H * 0.54 + 106 * S, 12, '#9fd4ff', 'center');
    if (Math.sin(t * 3) > -0.2) {
      text('PRESS ENTER OR CLICK TO FLY', cx, H * 0.80, 22, '#ffb020', 'center');
    }
    text('Best score: ' + (st.bestScore || 0), cx, H * 0.86, 13, '#9fd4ff', 'center');
  }

  function overlayBox(title, lines, color) {
    const w = 560 * S, h = (120 + lines.length * 26) * S;
    const x = W / 2 - w / 2, y = H / 2 - h / 2;
    ctx.fillStyle = 'rgba(6,16,28,0.82)';
    ctx.beginPath(); ctx.roundRect(x, y, w, h, 14 * S); ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 2;
    ctx.stroke();
    text(title, W / 2, y + 48 * S, 30, color, 'center');
    lines.forEach((ln, i) => text(ln, W / 2, y + 88 * S + i * 26 * S, 15, '#e8f4ff', 'center'));
  }

  function drawCrash(S) {
    overlayBox('PESAWAT JATUH', [
      S.crashReason || 'The seaplane went down.',
      `Score this sortie: ${S.score}`,
      'Press R to retry the sortie',
    ], '#ff5040');
  }

  function drawLanded(S) {
    overlayBox('MISI SELESAI', [
      S.landedText || 'Landed safely. Well flown, pilot.',
      `Sortie score: ${S.score}   •   Total: ${S.totalScore}`,
      'Press ENTER for the next mission',
    ], '#37d67a');
  }

  function drawComplete(S) {
    overlayBox('ALL MISSIONS COMPLETE', [
      'Every island served. The Kobar skies are safe.',
      `Final score: ${S.totalScore}`,
      'Press ENTER to fly again',
    ], '#ffd27d');
  }

  function drawPaused() {
    text('PAUSED — press P to resume', W / 2, H * 0.5, 24, '#ffffff', 'center');
  }

  return { render, resize };
}
