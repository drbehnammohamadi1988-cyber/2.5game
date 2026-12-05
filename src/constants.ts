/**
 * LACUNA: The Living Erratum — World Scale, Physics, Combat, and Weeping Cistern Constants.
 * Scale convention: 1 World Unit = 64px.
 */

export const PIXELS_PER_UNIT = 64;

/** Fixed physics simulation rate: 120Hz */
export const FIXED_TIMESTEP = 1 / 120;
export const MAX_FRAME_DELTA = 0.05;

/** Player Collider (locked at Z = 0, bottom-center origin) */
export const PLAYER_WIDTH = 0.75; // 48px
export const PLAYER_HEIGHT = 1.72; // 110px
export const PLAYER_HALF_WIDTH = PLAYER_WIDTH * 0.5;
export const PLAYER_Z = 0;
export const PLAYER_SPAWN_X = -11.0;
export const PLAYER_SPAWN_Y = 0.0;

/** Horizontal Movement */
export const MAX_RUN_SPEED = 5.31; // 340px/s
export const GROUND_ACCEL = 60.0; // units/s²
export const GROUND_DECEL = 72.0; // units/s²
export const AIR_ACCEL = 45.0; // units/s²
export const AIR_DECEL = 45.0; // units/s²
export const TURN_SKID_DURATION = 0.08;
export const TURN_SKID_SPEED_THRESHOLD = MAX_RUN_SPEED * 0.72;

/** Jump & Gravity (Target: 3.125 units / 200px height in 0.36s apex) */
export const BASE_GRAVITY = 48.23; // units/s²
export const JUMP_VELOCITY = 17.36; // units/s
export const JUMP_CUT_MULTIPLIER = 0.45;
export const FALL_GRAVITY_MULTIPLIER = 1.4;
export const MAX_FALL_SPEED = -22.0; // units/s
export const COYOTE_TIME = 0.09; // 90ms
export const JUMP_BUFFER_TIME = 0.10; // 100ms

/** Ink Dash (C or Shift) */
export const DASH_SPEED = 14.84; // 950px/s
export const DASH_DURATION = 0.17; // 170ms
export const DASH_COOLDOWN = 0.40; // 400ms
export const DASH_AFTERIMAGE_INTERVAL = 0.028;

/** 4-Directional Stylus Slash (X or J + Up/Down/Left/Right) */
export const SLASH_RANGE = 1.72; // 110px
export const SLASH_HALF_BREADTH = 0.78;
export const SLASH_DAMAGE = 10;
export const SLASH_ACTIVE_DURATION = 0.075; // 75ms
export const SLASH_COOLDOWN = 0.24; // 240ms
export const SLASH_ARC_DURATION = 0.14; // 140ms visual arc sweep
export const POGO_VELOCITY = 13.8; // units/s

/** Lines (HP), Ink Meter & Floating Line Transcription */
export const PLAYER_MAX_LINES = 5;
export const PLAYER_INVULN_DURATION = 1.2; // seconds
export const MAX_INK_PIPS = 3;
export const HITS_PER_INK_PIP = 3;
export const MAX_INK_CHARGE = MAX_INK_PIPS * HITS_PER_INK_PIP; // 9 hits fills all 3 pips
export const TORN_LINE_DURATION = 6.0; // seconds floating in air
export const TORN_LINE_RADIUS = 1.45; // interaction radius
export const TRANSCRIBE_HOLD_DURATION = 0.65; // seconds holding A / Heal

/** Game Feel (Juice) & Camera */
export const HITSTOP_DURATION = 0.045; // 45ms
export const CAMERA_FOV = 45;
export const CAMERA_Z = 18;
export const CAMERA_Y_OFFSET = 2.25;
export const CAMERA_LOOK_AHEAD_X = 1.65;
export const CAMERA_SMOOTH_X = 8.5;
export const CAMERA_SMOOTH_Y = 7.0;
export const CAMERA_SHAKE_HIT_INTENSITY = 0.28;
export const CAMERA_SHAKE_DECAY = 18.0;

/** Visual Palette (Weeping Cistern & Living Erratum) */
export const PALETTE = {
  INK_BLACK: 0x08080a,
  INK_SILHOUETTE: 0x060608,
  CISTERN_BG: 0x141c24,
  CISTERN_FOG_DENSITY: 0.026,
  MIST_BG: 0x141c24,
  FOG_DENSITY: 0.026,
  PORCELAIN: 0xf2efe9,
  GOLD_CRACK: 0xe5b84b,
  NAVY_CAPE: 0x111524,
  NAVY_CAPE_EDGE: 0x8c929d,
  SILVER_RIM: 0xd8e4f0,
  LANTERN_AMBER: 0xffaa3b,
  SPARK_GOLD: 0xffe49e,
} as const;

/** Test Arena Geometry & Act 1 Combat Targets */
export const ARENA_MIN_X = -18;
export const ARENA_MAX_X = 27;

export const POGO_BELL_1 = {
  id: 'pogo-bell-1',
  x: 5.5,
  y: 2.6,
  radius: 0.56,
} as const;

export const POGO_BELL_2 = {
  id: 'pogo-bell-2',
  x: 8.0,
  y: 3.6,
  radius: 0.56,
} as const;

export const TARGET_DUMMY = {
  id: 'target-dummy',
  x: 10.0,
  y: 0.0,
  width: 0.9,
  height: 1.9,
} as const;

export const BLOT_MOTH = {
  id: 'blot-moth',
  x: 15.0,
  y: 5.0,
  width: 1.15,
  height: 0.95,
  maxHp: 20,
} as const;

export const SHIELD_WARDEN = {
  id: 'shield-warden',
  x: 21.0,
  y: 0.0,
  width: 1.15,
  height: 2.25,
  maxHp: 60,
} as const;

/** Mobile Virtual Stick Constants */
export const STICK_VERTICAL_TILT_DEG = 35;
export const STICK_DEADZONE = 0.22;
