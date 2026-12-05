/**
 * LACUNA: The Living Erratum — World Scale, Physics, Combat, and Visual Constants.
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
export const PLAYER_SPAWN_X = -12.0;
export const PLAYER_SPAWN_Y = 0.0;

/** Horizontal Movement */
export const MAX_RUN_SPEED = 5.31; // 340px/s
export const GROUND_ACCEL = 52.0; // units/s²
export const GROUND_DECEL = 64.0; // units/s²
export const AIR_ACCEL = 45.0; // units/s²
export const AIR_DECEL = 45.0; // units/s²
export const TURN_SKID_DURATION = 0.08; // 80ms turn-around skid window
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
export const SLASH_ACTIVE_DURATION = 0.075; // 75ms
export const SLASH_COOLDOWN = 0.24; // 240ms
export const SLASH_ARC_DURATION = 0.14; // 140ms visual arc sweep
export const POGO_VELOCITY = 13.8; // units/s

/** Game Feel (Juice) & Camera */
export const HITSTOP_DURATION = 0.045; // 45ms
export const CAMERA_FOV = 45;
export const CAMERA_Z = 18;
export const CAMERA_Y_OFFSET = 2.2;
export const CAMERA_LOOK_AHEAD_X = 1.65;
export const CAMERA_SMOOTH_X = 8.5;
export const CAMERA_SMOOTH_Y = 7.0;
export const CAMERA_SHAKE_HIT_INTENSITY = 0.28;
export const CAMERA_SHAKE_DECAY = 18.0;

/** Visual Palette */
export const PALETTE = {
  INK_BLACK: 0x08080a,
  INK_SILHOUETTE: 0x060608,
  MIST_BG: 0xcfd4d8,
  FOG_DENSITY: 0.032,
  PORCELAIN: 0xf2efe9,
  GOLD_CRACK: 0xe5b84b,
  NAVY_CAPE: 0x111524,
  NAVY_CAPE_EDGE: 0x8c929d,
  LANTERN_AMBER: 0xffaa44,
  FAR_ARCH_GRAY: 0x8d949c,
  MID_STONE_GRAY: 0x3a3f46,
  PLATFORM_INK: 0x090a0d,
  PLATFORM_RIM: 0x1e222b,
} as const;

/** Test Arena Geometry & Interactive Targets (X: -20 to +25) */
export const ARENA_MIN_X = -20;
export const ARENA_MAX_X = 25;

export const POGO_LANTERN_1 = {
  id: 'pogo-lantern-1',
  x: 11.0,
  y: 2.5,
  radius: 0.56,
} as const;

export const POGO_LANTERN_2 = {
  id: 'pogo-lantern-2',
  x: 14.5,
  y: 3.5,
  radius: 0.56,
} as const;

export const TRAINING_DUMMY = {
  id: 'training-dummy',
  x: 18.0,
  y: 0.0,
  width: 0.85,
  height: 1.85,
} as const;

/** Mobile Virtual Stick Constants */
export const STICK_VERTICAL_TILT_DEG = 35;
export const STICK_DEADZONE = 0.22;
