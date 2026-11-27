// world.js — the Kepulauan Kobar archipelago for Sayap Kobar.
// A seeded heightfield: one big home island with a runway, a volcanic
// island (Gunung Api Kobar) with a smoking crater, and smaller islets.
// All positions are metres, origin at the home airstrip. The same seed
// always builds the same world, so screenshots are reproducible.

import { fbm2d } from './random.js';

export const WORLD_SEED = 20261126;

// Gaussian island bumps: {x, z, radius, height}.
export const ISLANDS = [
  { x: 0, z: 0, r: 1500, h: 210 }, // home island — Pulau Kobar Besar
  { x: 1500, z: -1750, r: 1050, h: 640 }, // volcano island — Gunung Api Kobar
  { x: -1900, z: -900, r: 850, h: 150 }, // Pulau Hijau
  { x: 2100, z: 1100, r: 700, h: 120 }, // Pulau Karang
  { x: -900, z: 1900, r: 600, h: 90 }, // Pulau Pasir
  { x: 900, z: 2400, r: 450, h: 70 }, // Pulau Kecil
];

export const VOLCANO = { x: 1500, z: -1750, craterR: 170, peakH: 640 };

// Home runway: flat strip on the home island, heading east (+x).
export const RUNWAY = {
  x: -150, z: 350, len: 720, wid: 46, heading: 0, // heading radians, 0 = east
  surfaceH: 6,
};

export const RESCUE_BEACON = { x: 1080, z: -1080, label: 'CLIMBERS' };

// Lava fire zones on the volcano's flanks (mission 2 targets).
export const FIRE_ZONES = [
  { x: 1180, z: -1420, r: 90 },
  { x: 1820, z: -1380, r: 90 },
];

// Cargo pickup strip on Pulau Karang and delivery strip on Pulau Pasir.
export const CARGO_PICKUP = { x: 2100, z: 1100 };
export const CARGO_DROP = { x: -900, z: 1900 };

function gauss(x, z, isl) {
  const dx = (x - isl.x) / isl.r, dz = (z - isl.z) / isl.r;
  const d2 = dx * dx + dz * dz;
  return isl.h * Math.exp(-d2 * 1.6);
}

// Flatten the ground under the runway so landings read cleanly.
function flattenRunway(x, z, h) {
  const dx = x - RUNWAY.x, dz = z - RUNWAY.z;
  const along = Math.abs(dx), across = Math.abs(dz);
  if (along < RUNWAY.len / 2 + 60 && across < RUNWAY.wid / 2 + 60) {
    const t = Math.max(along / (RUNWAY.len / 2 + 60), across / (RUNWAY.wid / 2 + 60));
    const k = Math.min(1, Math.max(0, (t - 0.55) / 0.45));
    return h * k + RUNWAY.surfaceH * (1 - k);
  }
  return h;
}

export function heightAt(x, z) {
  let h = 0;
  for (const isl of ISLANDS) h += gauss(x, z, isl);
  // Rolling detail, strongest on land, fades to zero at sea.
  const detail = fbm2d(x * 0.0016, z * 0.0016, WORLD_SEED);
  h += detail * 46 * Math.min(1, Math.max(0, h / 60));
  // Sharpen the volcano cone and hollow its crater.
  const dvx = x - VOLCANO.x, dvz = z - VOLCANO.z;
  const dv = Math.sqrt(dvx * dvx + dvz * dvz);
  if (dv < VOLCANO.craterR) {
    const k = dv / VOLCANO.craterR;
    h = h * (0.35 + 0.65 * k) - 40 * (1 - k);
  }
  h = flattenRunway(x, z, h);
  return h;
}

export function groundHeight(x, z) {
  return Math.max(0, heightAt(x, z));
}

// Is this point on dry land (above the surf line)?
export function isLand(x, z) { return heightAt(x, z) > 1.5; }

// Is this point on the runway strip?
export function onRunway(x, z) {
  const dx = x - RUNWAY.x, dz = z - RUNWAY.z;
  return Math.abs(dx) < RUNWAY.len / 2 && Math.abs(dz) < RUNWAY.wid / 2;
}

// --- Rings -----------------------------------------------------------------
// A ring is a glowing hoop the plane flies through. Each mission strings
// its rings into a route; rings are placed by hand, not generated.

export function makeRings(missionIndex) {
  if (missionIndex === 0) {
    // Rescue route: out over the sea, curving up the volcano's flank.
    return [
      { x: 350, z: -350, y: 260, r: 55, label: 'RING 1/3' },
      { x: 750, z: -700, y: 340, r: 55, label: 'RING 2/3' },
      { x: 1050, z: -1020, y: 430, r: 60, label: 'RESCUE RING' },
    ];
  }
  if (missionIndex === 1) {
    // Water-drop route: scoop low over the bay, then climb to the fires.
    return [
      { x: 500, z: 700, y: 40, r: 50, label: 'SCOOP — FLY LOW' },
      { x: 1150, z: -1250, y: 520, r: 70, label: 'FIRE ZONE A' },
      { x: 1800, z: -1250, y: 520, r: 70, label: 'FIRE ZONE B' },
    ];
  }
  // Cargo route: pickup ring over Pulau Karang, delivery ring over Pulau Pasir.
  return [
    { x: 2100, z: 1100, y: 180, r: 60, label: 'PICK UP CARGO' },
    { x: 600, z: 1500, y: 300, r: 55, label: 'RING 1/2' },
    { x: -900, z: 1900, y: 180, r: 60, label: 'DELIVER CARGO' },
  ];
}

// --- Missions ---------------------------------------------------------------
export const MISSIONS = [
  {
    id: 'rescue',
    name: 'MISSION 1 — RESCUE ON THE SLOPE',
    brief: 'Three climbers are stranded on Gunung Api Kobar. Fly the ring route, then slow to 90 kt over the orange beacon to winch them up.',
    objective: 'Fly through the rings, then hover-slow over the rescue beacon',
    weather: 'day',
    start: { x: -500, z: 900, y: 380, heading: 2.55, speed: 52, throttle: 0.72 },
  },
  {
    id: 'waterdrop',
    name: 'MISSION 2 — DOUSE THE LAVA',
    brief: 'Lava is spilling toward the village. Scoop water low over the bay, then drop it on both fire zones on the volcano flank.',
    objective: 'Scoop water low over the sea, then drop on both fire zones',
    weather: 'storm',
    start: { x: -300, z: 1200, y: 120, heading: 2.13, speed: 48, throttle: 0.7 },
  },
  {
    id: 'cargo',
    name: 'MISSION 3 — ISLAND CARGO RUN',
    brief: 'Medicine for Pulau Pasir. Pick up the crate over Pulau Karang, fly the dusk route, and land on the home runway — wheels down, gentle.',
    objective: 'Pick up cargo, then land on the home runway',
    weather: 'dusk',
    start: { x: 1500, z: 1800, y: 260, heading: 2.43, speed: 50, throttle: 0.7 },
  },
];
