// shots.js — deterministic screenshot scenes for Sayap Kobar.
// ?shot=cover | rescue | storm | dusk sets the plane, mission, weather
// and camera to a fixed, hand-picked state and freezes the animation
// clock, so a screenshot is a reproducible render of the game's own code.
// The game never reads these presets during normal play.

import { MISSIONS, makeRings } from './world.js';

export function isShotMode() {
  return new URLSearchParams(location.search).has('shot');
}

// Fixed animation time per scene (seconds).
export function shotTime(shot) {
  return { cover: 12.5, rescue: 9.0, storm: 14.0, dusk: 11.0 }[shot] ?? 12.5;
}

// Place the plane and mission exactly where the screenshot wants them.
export function applyShot(S, shot) {
  const put = (missionIndex, plane, opts = {}) => {
    const mission = MISSIONS[missionIndex];
    S.missionIndex = missionIndex;
    S.mission = { ...mission, water: opts.water ?? 0, cargo: opts.cargo ?? false };
    S.rings = makeRings(missionIndex);
    S.ringIndex = opts.ringIndex ?? 0;
    S.plane = {
      ...plane,
      pitch: plane.pitch ?? 0, pitchVis: plane.pitchVis ?? 0.02,
      bank: plane.bank ?? 0.1, vspeed: plane.vspeed ?? 0,
      fuel: opts.fuel ?? 78, damage: 0, stalled: false,
    };
    S.score = opts.score ?? 350;
    S.totalScore = opts.totalScore ?? 350;
    S.timeLeft = opts.timeLeft ?? 320;
    S.message = opts.message ?? '';
    S.messageT = opts.messageT ?? 0;
    S.firesOut = opts.firesOut ?? [false, false];
    S.rescued = false;
    S.delivered = false;
    S.lowFuelWarned = false;
  };

  if (shot === 'cover') {
    // Chase view, day: volcano ahead-left, rescue ring dead ahead,
    // home island and runway below, full HUD lit. No banner — the ring
    // labels stay clean.
    put(0, {
      x: 0, y: 340, z: -50, heading: 2.13, speed: 56, throttle: 0.74,
      pitch: 0.02, pitchVis: 0.02, bank: 0.15,
    }, { ringIndex: 0, score: 200, message: '', messageT: 0 });
  } else if (shot === 'rescue') {
    // Low over the bay, closing on the rescue beacon on the volcano slope.
    put(0, {
      x: 760, y: 300, z: -620, heading: 2.38, speed: 44, throttle: 0.55,
      pitch: -0.03, pitchVis: -0.03, bank: 0.12,
    }, { ringIndex: 3, score: 500, message: '', messageT: 0 });
  } else if (shot === 'storm') {
    // Storm water-drop: rain, dark cloud, lava glow on the flank, tank full.
    put(1, {
      x: 900, y: 480, z: -900, heading: 2.37, speed: 54, throttle: 0.7,
      pitch: 0.0, pitchVis: 0.0, bank: 0.15,
    }, { ringIndex: 1, water: 1, score: 650, message: '', messageT: 0 });
  } else if (shot === 'dusk') {
    // Dusk cargo run: final approach to the lit home runway, offset so the
    // runway strip reads beside the plane instead of under its tail.
    put(2, {
      x: -950, y: 140, z: 520, heading: 1.62, speed: 42, throttle: 0.5,
      pitch: -0.06, pitchVis: -0.06, bank: 0.12,
    }, { ringIndex: 3, cargo: true, score: 1100, message: 'FINAL APPROACH — RUNWAY AHEAD', messageT: 99 });
  } else {
    put(0, {
      x: -500, y: 380, z: 900, heading: 2.55, speed: 52, throttle: 0.72,
    }, {});
  }
}
