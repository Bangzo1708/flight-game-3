// main.js — Sayap Kobar: game loop, flight physics, mission logic.
// A seaplane rescue game over the Kepulauan Kobar archipelago.
// Three sorties: rescue the climbers, douse the lava, deliver the cargo.
// Land on water or the runway to refuel; fly through rings to score.

import { CFG } from './config.js';
import { MISSIONS, makeRings, heightAt, isLand, onRunway, RESCUE_BEACON, FIRE_ZONES } from './world.js';
import { createRenderer } from './render.js';
import { bindInput, readInput, consumeKey, keyPressed } from './input.js';
import { initAudio, updateEngine, playRing, playScoop, playAlarm, playCrash, playFanfare, playClick, toggleMute } from './audio.js';
import { applyShot, isShotMode, shotTime } from './shots.js';

const canvas = document.getElementById('game');
const statusEl = document.getElementById('status');
const renderer = createRenderer(canvas);
bindInput(canvas);

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function lerp(a, b, t) { return a + (b - a) * t; }

function freshPlane(start) {
  return {
    x: start.x, y: start.y, z: start.z,
    heading: start.heading, pitch: 0, pitchVis: 0, bank: 0,
    speed: start.speed, throttle: start.throttle,
    vspeed: 0, fuel: CFG.fuelMax, damage: 0,
    stalled: false,
  };
}

function freshState(missionIndex) {
  const mission = MISSIONS[missionIndex];
  return {
    mode: 'playing',
    missionIndex,
    mission: { ...mission, water: 0, cargo: false },
    rings: makeRings(missionIndex),
    ringIndex: 0,
    plane: freshPlane(mission.start),
    score: 0,
    totalScore: 0,
    timeLeft: 420, // 7 minutes per sortie
    message: mission.name,
    messageT: 3,
    crashReason: '',
    landedText: '',
    bestScore: Number(localStorage.getItem('sayap-kobar-best') || 0),
    firesOut: [false, false],
    rescued: false,
    delivered: false,
    lowFuelWarned: false,
  };
}

let S = freshState(0);
let tGlobal = 0; // animation clock (fixed in shot mode)
let lastNow = performance.now();
let paused = false;

function say(msg, dur = 2.5) {
  S.message = msg;
  S.messageT = dur;
  if (statusEl) statusEl.textContent = msg;
}

function startMission(i) {
  const keepTotal = S.totalScore;
  const keepBest = S.bestScore;
  S = freshState(i);
  S.totalScore = keepTotal;
  S.bestScore = keepBest;
  say(S.mission.name, 3);
}

function nextMission() {
  S.totalScore += S.score;
  if (S.missionIndex + 1 >= MISSIONS.length) {
    S.mode = 'complete';
    S.bestScore = Math.max(S.bestScore, S.totalScore);
    localStorage.setItem('sayap-kobar-best', String(S.bestScore));
    playFanfare();
    say('ALL MISSIONS COMPLETE', 4);
  } else {
    startMission(S.missionIndex + 1);
  }
}

function crash(reason) {
  if (S.mode !== 'playing') return;
  S.mode = 'crashed';
  S.crashReason = reason;
  playCrash();
  say('PESAWAT JATUH', 3);
}

function landSafely(text) {
  S.mode = 'landed';
  S.landedText = text;
  S.score += CFG.landingBonus;
  S.totalScore += 0; // added in nextMission
  playFanfare();
}

// --- flight step ---------------------------------------------------------------
function step(dt) {
  const p = S.plane;
  const input = readInput();

  // Throttle.
  p.throttle = clamp(p.throttle + input.throttleDelta * dt * 0.45, 0, 1);
  // Target speed follows throttle; the plane accelerates toward it.
  const targetSpeed = CFG.minSpeed + p.throttle * (CFG.maxSpeed - CFG.minSpeed);
  p.speed += clamp(targetSpeed - p.speed, -CFG.accel * dt, CFG.accel * dt);

  // Bank & pitch follow the stick, smoothed.
  const targetBank = input.bank * (CFG.maxBankDeg * Math.PI / 180);
  const targetPitch = -input.pitch * (CFG.maxPitchDeg * Math.PI / 180);
  p.bank = lerp(p.bank, targetBank, Math.min(1, dt * 3.2));
  p.pitch = lerp(p.pitch, targetPitch, Math.min(1, dt * 2.6));

  // Turn rate grows with bank and shrinks with speed.
  const turnRate = (9.81 * Math.tan(p.bank)) / Math.max(20, p.speed) * CFG.turnAuthority;
  p.heading += turnRate * dt;

  // Stall: below min speed the nose drops and the plane sinks.
  p.stalled = p.speed < CFG.minSpeed + 2;
  const liftFactor = clamp((p.speed - CFG.minSpeed) / 18, 0.25, 1);
  p.vspeed = Math.sin(p.pitch) * p.speed * liftFactor - (p.stalled ? CFG.stallSink : 0);
  // Level flight at cruise needs a touch of pitch; sink a little when slow.
  p.vspeed += (p.speed - CFG.cruiseSpeed) * 0.02;

  // Move.
  p.x += Math.sin(p.heading) * Math.cos(p.pitch) * p.speed * dt;
  p.z += Math.cos(p.heading) * Math.cos(p.pitch) * p.speed * dt;
  p.y += p.vspeed * dt;
  p.pitchVis = lerp(p.pitchVis, p.pitch, Math.min(1, dt * 4));

  // Stay inside the playable bowl: gently steer back.
  const distC = Math.hypot(p.x, p.z);
  if (distC > CFG.worldRadius) {
    const back = Math.atan2(-p.x, -p.z);
    let dh = back - p.heading;
    while (dh > Math.PI) dh -= 2 * Math.PI;
    while (dh < -Math.PI) dh += 2 * Math.PI;
    p.heading += clamp(dh, -1, 1) * dt * 0.5;
    if (S.messageT <= 0) say('TURN BACK — LEAVING THE ISLANDS', 1.5);
  }

  // Fuel.
  p.fuel -= (CFG.fuelBurnIdle + p.throttle * CFG.fuelBurnFull) * dt;
  if (p.fuel < 25 && !S.lowFuelWarned) {
    S.lowFuelWarned = true;
    playAlarm();
    say('LOW FUEL — LAND ON WATER OR RUNWAY TO REFUEL', 3);
  }
  if (p.fuel <= 0) {
    p.fuel = 0;
    p.throttle = Math.max(0, p.throttle - dt * 0.5);
    if (p.speed < CFG.minSpeed) p.vspeed -= 6 * dt;
  }

  // Timer.
  S.timeLeft -= dt;
  if (S.timeLeft <= 0) {
    crash('Out of time — the sortie window closed.');
    return;
  }

  checkRings();
  checkMissionEvents(dt);
  checkGround(dt);
  updateEngine(p.throttle, clamp(p.speed / CFG.maxSpeed, 0, 1));
}

function checkRings() {
  const p = S.plane;
  const ring = S.rings[S.ringIndex];
  if (!ring) return;
  const dx = p.x - ring.x, dy = p.y - ring.y, dz = p.z - ring.z;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (dist < ring.r + 14) {
    S.ringIndex++;
    S.score += CFG.ringPoints;
    playRing();
    if (S.ringIndex >= S.rings.length) {
      onRouteComplete();
    } else {
      say(`${ring.label} — +${CFG.ringPoints}`, 2);
    }
  }
}

function onRouteComplete() {
  if (S.missionIndex === 0) {
    say('ROUTE CLEAR — SLOW TO 90 KT OVER THE BEACON', 3.5);
  } else if (S.missionIndex === 1) {
    say('ROUTE CLEAR — DROP THE WATER ON THE FIRES', 3.5);
  } else {
    say('ROUTE CLEAR — LAND ON THE HOME RUNWAY', 3.5);
  }
}

function checkMissionEvents(dt) {
  const p = S.plane;
  // Mission 1: rescue — slow low pass over the beacon after the rings.
  if (S.missionIndex === 0 && S.ringIndex >= 3 && !S.rescued) {
    const d = Math.hypot(p.x - RESCUE_BEACON.x, p.z - RESCUE_BEACON.z);
    const kt = p.speed * 1.944;
    if (d < 70 && p.y < heightAt(p.x, p.z) + 90 && kt < 95) {
      S.rescued = true;
      S.score += CFG.rescuePoints;
      playFanfare();
      say(`CLIMBERS ABOARD — +${CFG.rescuePoints}`, 3);
      setTimeout(() => { if (S.mode === 'playing') landSafely('Climbers rescued. Head home, pilot.'); }, 1200);
    }
  }
  // Mission 2: scoop water low over the sea, then drop on fires with SPACE.
  if (S.missionIndex === 1) {
    const overSea = !isLand(p.x, p.z);
    if (overSea && p.y < 45 && p.speed > 30 && S.mission.water < 1 && S.ringIndex >= 1) {
      S.mission.water = clamp(S.mission.water + dt * 0.8, 0, 1);
      if (S.mission.water >= 1) { playScoop(); say('TANK FULL — DROP ON THE FIRES', 2.5); }
    }
    if (consumeKey(' ')) dropWater();
  }
  // Mission 3: cargo pickup at ring 0, then land.
  if (S.missionIndex === 2) {
    if (S.ringIndex >= 1 && !S.mission.cargo) {
      S.mission.cargo = true;
      say('CARGO ABOARD — DELIVER TO PULAU PASIR', 3);
    }
    if (consumeKey(' ') && S.mission.cargo && S.ringIndex >= 3) {
      S.delivered = true;
      S.score += CFG.deliveryPoints;
      playFanfare();
      say(`CARGO DELIVERED — +${CFG.deliveryPoints}`, 3);
      setTimeout(() => { if (S.mode === 'playing') landSafely('Medicine delivered. Land on the home runway.'); }, 1200);
    }
  }
  // Mission 1 & 3: SPACE does nothing; mission 2 handled above.
  if (S.missionIndex !== 1) consumeKey(' ');
}

function dropWater() {
  const p = S.plane;
  if (S.mission.water < 0.5) { say('TANK EMPTY — SCOOP LOW OVER THE SEA FIRST', 2); return; }
  let hit = false;
  for (let i = 0; i < FIRE_ZONES.length; i++) {
    if (S.firesOut[i]) continue;
    const fz = FIRE_ZONES[i];
    const d = Math.hypot(p.x - fz.x, p.z - fz.z);
    if (d < 260 && p.y < 700) {
      S.firesOut[i] = true;
      S.score += CFG.dropPoints;
      hit = true;
      playScoop();
      say(`FIRE ZONE ${i === 0 ? 'A' : 'B'} OUT — +${CFG.dropPoints}`, 2.5);
    }
  }
  S.mission.water = Math.max(0, S.mission.water - 0.5);
  if (!hit) say('WATER DROPPED — MISSED THE FIRES', 2);
  if (S.firesOut[0] && S.firesOut[1]) {
    setTimeout(() => { if (S.mode === 'playing') landSafely('Both fires out. The village is safe.'); }, 1200);
  }
}

function checkGround(dt) {
  const p = S.plane;
  const ground = heightAt(p.x, p.z);
  const overRunway = onRunway(p.x, p.z);
  const water = !isLand(p.x, p.z);
  const touchdownAlt = overRunway ? 6 : water ? 0 : ground;

  if (p.y <= touchdownAlt + 1.5) {
    const gentle = p.vspeed > -CFG.crashVspeed && p.speed < CFG.crashSpeed;
    const aligned = overRunway ? Math.abs(Math.sin(p.heading)) < 0.35 : true;
    if (gentle && aligned) {
      // Safe touchdown: refuel, and on the runway in mission 3 it ends the sortie.
      p.y = touchdownAlt + 1.5;
      p.fuel = CFG.fuelMax;
      S.lowFuelWarned = false;
      if (overRunway && S.missionIndex === 2 && S.delivered) {
        landSafely('Cargo run complete — smooth landing on the home runway.');
        return;
      }
      if (overRunway && S.missionIndex !== 2) {
        if (S.messageT <= 0) say('REFUELLED ON THE RUNWAY', 1.5);
      } else if (water) {
        if (S.messageT <= 0) say('FLOATING — REFUELLED', 1.5);
      }
      // Rolling on the ground bleeds speed; taking off again needs throttle.
      p.speed = Math.max(18, p.speed - 22 * dt);
      if (p.speed < 30 && p.throttle < 0.4) p.speed = Math.max(0, p.speed - 10 * dt);
      if (p.y <= touchdownAlt + 1.5 && p.speed < 24 && p.throttle > 0.6) {
        p.y += 4 * dt; // lift off again
      }
    } else {
      const reason = p.vspeed <= -CFG.crashVspeed
        ? 'Came down too hard — the floats broke apart.'
        : p.speed >= CFG.crashSpeed
          ? 'Too fast for touchdown — the plane cartwheeled.'
          : overRunway
            ? 'Landed across the runway, not along it.'
            : 'Flew into the mountainside.';
      crash(reason);
    }
  }
  if (p.y < -2) crash('Ditched in the sea.');
}

// --- frame loop -----------------------------------------------------------------
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastNow) / 1000);
  lastNow = now;
  if (SHOT) {
    // Screenshot scene: frozen state, frozen clock — a reproducible render.
    renderer.render(S, shotTime(SHOT));
    return;
  }
  tGlobal += dt;
  if (S.messageT > 0) S.messageT -= dt;

  if (S.mode === 'title') {
    // Slow cinematic orbit for the title backdrop.
    const a = tGlobal * 0.05;
    S.plane.x = Math.sin(a) * 900;
    S.plane.z = Math.cos(a) * 900 + 400;
    S.plane.y = 420;
    S.plane.heading = a + Math.PI / 2 + 0.6;
    S.plane.pitchVis = 0.04;
    S.plane.bank = 0.08;
    S.plane.speed = 52;
    S.plane.throttle = 0.7;
  } else if (S.mode === 'playing' && !paused) {
    step(dt);
  }

  renderer.render(S, SHOT ? shotTime(SHOT) : tGlobal);
}

function resize() {
  renderer.resize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);
resize();

// --- starting, pausing, retrying --------------------------------------------------
function startGame() {
  initAudio();
  if (S.mode === 'title') {
    startMission(0);
    playClick();
  } else if (S.mode === 'landed') {
    nextMission();
    playClick();
  } else if (S.mode === 'complete') {
    S.totalScore = 0;
    startMission(0);
    playClick();
  }
}

window.addEventListener('keydown', (e) => {
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k === 'Enter') startGame();
  if (k === 'r' && (S.mode === 'crashed' || S.mode === 'playing')) {
    const idx = S.missionIndex, total = S.totalScore;
    S = freshState(idx);
    S.totalScore = total;
    say(S.mission.name, 2.5);
  }
  if (k === 'p' && S.mode === 'playing') { paused = !paused; S.mode = paused ? 'paused' : 'playing'; }
  if (k === 'p' && S.mode === 'paused') { paused = false; S.mode = 'playing'; }
  if (k === 'm') { initAudio(); toggleMute(); }
});
canvas.addEventListener('pointerdown', () => {
  initAudio();
  if (S.mode === 'title') startGame();
});

if (SHOT) {
  // Deterministic screenshot scene: fixed state, fixed clock, no title.
  applyShot(S, SHOT);
  S.mode = 'playing';
  tGlobal = shotTime(SHOT);
} else {
  S.mode = 'title';
}

requestAnimationFrame(frame);
