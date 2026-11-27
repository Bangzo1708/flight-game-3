// config.js — tuning constants for Sayap Kobar, a seaplane rescue game.
// Everything here is plain numbers: physics limits, camera, colours, scoring.
// No code runs from this file; main.js and world.js read it.

export const CFG = {
  // --- flight model (arcade, forgiving) ---
  minSpeed: 26, // m/s — below this the plane stalls and sinks
  maxSpeed: 78, // m/s at full throttle (~152 kt)
  cruiseSpeed: 52,
  accel: 14, // m/s^2 toward target speed
  maxBankDeg: 42,
  maxPitchDeg: 18,
  turnAuthority: 1.0,
  stallSink: 14, // m/s extra sink when stalled
  // --- fuel & damage ---
  fuelMax: 100,
  fuelBurnIdle: 0.10, // per second
  fuelBurnFull: 0.55, // per second at full throttle
  crashVspeed: 6.0, // m/s downward speed that breaks the plane on touchdown
  crashSpeed: 46, // m/s touchdown speed that breaks the plane
  // --- camera ---
  chaseDistance: 20, // metres behind the plane
  chaseHeight: 4.5, // metres above the plane
  focal: 0.95, // perspective focal length, fraction of canvas height
  // --- world ---
  worldRadius: 3400, // playable radius in metres
  // --- scoring ---
  ringPoints: 100,
  rescuePoints: 500,
  dropPoints: 300,
  deliveryPoints: 600,
  landingBonus: 200,
  // --- screenshots ---
  shotTime: 12.5, // fixed animation time used by ?shot= scenes
};

// Palette: bright tropical day, storm slate, dusk amber.
export const PALETTE = {
  day: {
    skyTop: '#2f7fd0', skyMid: '#7db8e8', skyHorizon: '#cfe8f7',
    seaDeep: '#0d5e8f', seaShallow: '#2fa3c9', seaFoam: '#bfe9f2',
    fog: '#cfe8f7', sun: '#fff3c4',
  },
  storm: {
    skyTop: '#2b3442', skyMid: '#4a5568', skyHorizon: '#7d8aa0',
    seaDeep: '#12283a', seaShallow: '#1d4a63', seaFoam: '#9db8c4',
    fog: '#7d8aa0', sun: '#dfe6ee',
  },
  dusk: {
    skyTop: '#3b2a63', skyMid: '#c65f3c', skyHorizon: '#f7b267',
    seaDeep: '#1d2a52', seaShallow: '#4a5a8f', seaFoam: '#f2b879',
    fog: '#f7b267', sun: '#ffb347',
  },
};

export const TERRAIN_COLORS = [
  { h: 0, c: '#c9a86a' }, // sand
  { h: 6, c: '#3f8f4f' }, // lowland green
  { h: 60, c: '#2f7a3e' }, // jungle
  { h: 160, c: '#5d7a45' }, // high scrub
  { h: 260, c: '#7a6a58' }, // rock
  { h: 380, c: '#4a4038' }, // dark rock
  { h: 520, c: '#7d6a58' }, // ash slope
  { h: 580, c: '#5d4f45' }, // dark crater ash
];
