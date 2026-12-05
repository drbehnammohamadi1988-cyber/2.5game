import { describe, expect, it } from 'vitest';
import {
  BASE_GRAVITY,
  COYOTE_TIME,
  DASH_DURATION,
  DASH_SPEED,
  FIXED_TIMESTEP,
  GROUND_ACCEL,
  HITSTOP_DURATION,
  HITS_PER_INK_PIP,
  JUMP_BUFFER_TIME,
  JUMP_VELOCITY,
  MAX_FALL_SPEED,
  MAX_INK_CHARGE,
  MAX_INK_PIPS,
  MAX_RUN_SPEED,
  PLAYER_INVULN_DURATION,
  PLAYER_MAX_LINES,
  POGO_BELL_1,
  POGO_VELOCITY,
  SLASH_COOLDOWN,
  SLASH_DAMAGE,
  TARGET_DUMMY,
  TRANSCRIBE_HOLD_DURATION,
  TURN_SKID_DURATION,
} from '../src/constants';
import { PhysicsWorld } from '../src/PhysicsWorld';
import { PlayerController, UnifiedInputFrame } from '../src/PlayerController';
import { SlashDirection } from '../src/PlayerVisuals';
import { CombatTarget, HitOutcome } from '../src/TestArena';

const EMPTY_INPUT: UnifiedInputFrame = {
  moveX: 0,
  aimY: 0,
  jumpJustPressed: false,
  jumpJustReleased: false,
  dashJustPressed: false,
  slashJustPressed: false,
  transcribeHeld: false,
};

function setupArenaPhysics(): PhysicsWorld {
  const physics = new PhysicsWorld();
  physics.addRect('floor-left', -18, -3, 0, 0);
  physics.addRect('floor-right', 0, -3, 27, 0);
  physics.addRect('low-platform', -7.6, 0, -4.4, 1.5);
  physics.addRect('high-platform', -2.4, 2.55, 0.4, 3.0);
  physics.addRect('chasm-launch', 1.5, 0, 3.5, 2.0);
  physics.addRect('pogo-gallery', 10.2, 3.65, 13.6, 4.1);
  return physics;
}

describe('LACUNA 120Hz Physics & Core Combat Solver', () => {
  it('reaches target jump apex of ~3.125 units in ~0.36s', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);
    player.state.x = -8;
    player.state.y = 0;
    player.state.isGrounded = true;

    let maxY = 0;
    let apexTime = 0;

    for (let tick = 0; tick < 120; tick++) {
      player.stepFixed(
        FIXED_TIMESTEP,
        { ...EMPTY_INPUT, jumpJustPressed: tick === 0 },
        []
      );
      if (player.state.y > maxY) {
        maxY = player.state.y;
        apexTime = (tick + 1) * FIXED_TIMESTEP;
      }
    }

    expect(maxY).toBeGreaterThan(3.11);
    expect(maxY).toBeLessThan(3.14);
    expect(apexTime).toBeCloseTo(0.36, 1);
  });

  it('cuts upward velocity by 0.45 on early jump release (variable jump height)', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);
    player.state.x = -8;
    player.state.y = 0;
    player.state.isGrounded = true;

    player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, jumpJustPressed: true }, []);
    expect(player.state.vy).toBeCloseTo(JUMP_VELOCITY - BASE_GRAVITY * FIXED_TIMESTEP, 4);

    for (let i = 0; i < 5; i++) {
      player.stepFixed(FIXED_TIMESTEP, EMPTY_INPUT, []);
    }
    const vyBeforeCut = player.state.vy;
    player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, jumpJustReleased: true }, []);
    expect(player.state.vy).toBeCloseTo(vyBeforeCut * 0.45 - BASE_GRAVITY * FIXED_TIMESTEP, 3);
  });

  it('clamps max fall velocity to -22.0 units/s with 1.4x fall gravity', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);
    player.state.x = -8;
    player.state.y = 60;
    player.state.isGrounded = false;

    for (let i = 0; i < 120; i++) {
      player.stepFixed(FIXED_TIMESTEP, EMPTY_INPUT, []);
    }
    expect(player.state.vy).toBe(MAX_FALL_SPEED);
  });

  it('supports coyote time (0.09s) and jump buffering (0.10s)', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);

    player.state.x = 3.95;
    player.state.y = 2.0;
    player.state.isGrounded = true;
    player.state.coyoteTimer = COYOTE_TIME;

    const coyoteSteps = Math.floor(0.075 / FIXED_TIMESTEP);
    for (let i = 0; i < coyoteSteps; i++) {
      player.stepFixed(FIXED_TIMESTEP, EMPTY_INPUT, []);
    }
    expect(player.state.isGrounded).toBe(false);
    player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, jumpJustPressed: true }, []);
    expect(player.state.vy).toBeGreaterThan(15);

    const player2 = new PlayerController(physics, null);
    player2.state.x = -8;
    player2.state.y = 0.5;
    player2.state.vy = -10;
    player2.state.isGrounded = false;

    const bufferTicks = Math.floor((JUMP_BUFFER_TIME - 0.02) / FIXED_TIMESTEP);
    for (let i = 0; i < bufferTicks; i++) {
      player2.stepFixed(
        FIXED_TIMESTEP,
        { ...EMPTY_INPUT, jumpJustPressed: i === 0 },
        []
      );
    }
    expect(player2.state.vy).toBeGreaterThan(10);
  });

  it('slides across flush floor seams and vertical walls with zero edge-snagging', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);
    player.state.x = -1.5;
    player.state.y = 0;
    player.state.isGrounded = true;

    for (let i = 0; i < 45; i++) {
      player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, moveX: 1 }, []);
    }
    expect(player.state.x).toBeGreaterThan(0.15);
    expect(player.state.y).toBe(0);
    expect(player.state.vx).toBeCloseTo(MAX_RUN_SPEED, 3);
    expect(player.state.hitWallRight).toBe(false);

    player.state.x = 1.5 - 0.375;
    player.state.y = 3.5;
    player.state.vx = 0;
    player.state.vy = 0;
    player.state.isGrounded = false;
    for (let i = 0; i < 36; i++) {
      player.stepFixed(FIXED_TIMESTEP, EMPTY_INPUT, []);
    }
    expect(player.state.y).toBeLessThan(1.5);
    expect(player.state.vy).toBeLessThan(-10);
  });

  it('executes Ink Dash at 14.84 units/s for 0.17s and clears gap to Pogo Bell', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);
    player.state.x = 3.1;
    player.state.y = 2.0;
    player.state.isGrounded = true;

    let dashed = false;
    for (let tick = 0; tick < 80; tick++) {
      const shouldDash = !dashed && tick === 25;
      if (shouldDash) dashed = true;

      player.stepFixed(
        FIXED_TIMESTEP,
        {
          ...EMPTY_INPUT,
          moveX: 1,
          jumpJustPressed: tick === 0,
          dashJustPressed: shouldDash,
        },
        []
      );

      if (shouldDash) {
        expect(player.isDashing).toBe(true);
        expect(player.state.vx).toBeCloseTo(DASH_SPEED, 3);
        expect(player.state.vy).toBe(0);
      }
    }

    expect(DASH_DURATION).toBe(0.17);
    expect(player.state.x).toBeGreaterThan(POGO_BELL_1.x);
  });

  it('bounces at vy = 13.8 and resets air-dash when downward-slashing a Pogo Bell', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);

    let hits = 0;
    let lastDir: SlashDirection | null = null;
    const bellTarget: CombatTarget = {
      id: POGO_BELL_1.id,
      isActive: true,
      centerX: POGO_BELL_1.x,
      centerY: POGO_BELL_1.y,
      aabb: {
        minX: POGO_BELL_1.x - POGO_BELL_1.radius,
        maxX: POGO_BELL_1.x + POGO_BELL_1.radius,
        minY: POGO_BELL_1.y - POGO_BELL_1.radius,
        maxY: POGO_BELL_1.y + POGO_BELL_1.radius,
      },
      isPogoable: true,
      onHit: (dir): HitOutcome => {
        hits++;
        lastDir = dir;
        return { hit: true, deflected: false, pogoable: true, grantsInk: false };
      },
    };

    player.state.x = POGO_BELL_1.x;
    player.state.y = POGO_BELL_1.y + 0.9;
    player.state.vy = -5.0;
    player.state.isGrounded = false;
    player.airDashAvailable = false;

    player.stepFixed(
      FIXED_TIMESTEP,
      { ...EMPTY_INPUT, aimY: -1, slashJustPressed: true },
      [bellTarget]
    );

    expect(hits).toBe(1);
    expect(lastDir).toBe('down');
    expect(player.hitstopTimer).toBe(HITSTOP_DURATION);
    expect(player.airDashAvailable).toBe(true);
    expect(player.state.vy).toBeCloseTo(POGO_VELOCITY - BASE_GRAVITY * FIXED_TIMESTEP, 3);
  });

  it('deals 10 damage across 4 slash directions & fills 3 Ink Pips in 9 hits', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);
    const dirs: SlashDirection[] = ['right', 'left', 'up', 'down'];
    let lastDamage = 0;

    const dummyTarget: CombatTarget = {
      id: TARGET_DUMMY.id,
      isActive: true,
      centerX: TARGET_DUMMY.x,
      centerY: TARGET_DUMMY.y + TARGET_DUMMY.height * 0.5,
      aabb: {
        minX: TARGET_DUMMY.x - TARGET_DUMMY.width * 0.5,
        maxX: TARGET_DUMMY.x + TARGET_DUMMY.width * 0.5,
        minY: TARGET_DUMMY.y,
        maxY: TARGET_DUMMY.y + TARGET_DUMMY.height,
      },
      isPogoable: true,
      onHit: (_dir, damage): HitOutcome => {
        lastDamage = damage;
        return { hit: true, deflected: false, pogoable: true, grantsInk: true };
      },
    };

    for (let i = 0; i < 9; i++) {
      const dir = dirs[i % 4];
      const cooldownTicks = Math.ceil((SLASH_COOLDOWN + 0.02) / FIXED_TIMESTEP);
      for (let c = 0; c < cooldownTicks; c++) {
        player.stepFixed(FIXED_TIMESTEP, EMPTY_INPUT, []);
      }

      player.state.vy = 0;
      if (dir === 'right') {
        player.state.x = TARGET_DUMMY.x - 1.2;
        player.state.y = 0;
        player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, moveX: 1, slashJustPressed: true }, [dummyTarget]);
      } else if (dir === 'left') {
        player.state.x = TARGET_DUMMY.x + 1.2;
        player.state.y = 0;
        player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, moveX: -1, slashJustPressed: true }, [dummyTarget]);
      } else if (dir === 'up') {
        player.state.x = TARGET_DUMMY.x;
        player.state.y = 0;
        player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, aimY: 1, slashJustPressed: true }, [dummyTarget]);
      } else {
        player.state.x = TARGET_DUMMY.x;
        player.state.y = 1.9;
        player.state.isGrounded = false;
        player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, aimY: -1, slashJustPressed: true }, [dummyTarget]);
      }
    }

    expect(lastDamage).toBe(SLASH_DAMAGE);
    expect(player.slashHitCount).toBe(9);
    expect(player.inkCharge).toBe(MAX_INK_CHARGE);
    expect(player.getTelemetry().inkPips).toBe(MAX_INK_PIPS);
  });

  it('detaches a Torn Line on damage and restores +1 Line after 0.65s Transcription', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);
    player.state.x = -5;
    player.state.y = 0;
    player.state.isGrounded = true;
    player.inkCharge = HITS_PER_INK_PIP; // 1 Ink Pip

    expect(player.lines).toBe(PLAYER_MAX_LINES);
    player.applyDamage(1, -4);
    expect(player.lines).toBe(4);
    expect(player.invulnTimer).toBe(PLAYER_INVULN_DURATION);
    expect(player.tornLine.active).toBe(true);

    // Move player into Torn Line position & hold Transcribe (A) for 0.65s
    player.state.x = player.tornLine.x;
    player.state.y = 0;
    player.state.vx = 0;
    player.state.vy = 0;
    player.state.isGrounded = true;

    const holdTicks = Math.ceil((TRANSCRIBE_HOLD_DURATION + 0.02) / FIXED_TIMESTEP);
    for (let i = 0; i < holdTicks; i++) {
      player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, transcribeHeld: true }, []);
    }

    expect(player.lines).toBe(PLAYER_MAX_LINES);
    expect(player.inkCharge).toBe(0);
    expect(player.tornLine.active).toBe(false);
  });

  it('triggers a weighty turn-around skid when reversing at full run speed', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);
    player.state.x = -10;
    player.state.y = 0;
    player.state.isGrounded = true;

    expect(GROUND_ACCEL).toBe(60.0);
    for (let i = 0; i < 30; i++) {
      player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, moveX: 1 }, []);
    }
    expect(player.state.vx).toBeCloseTo(MAX_RUN_SPEED, 3);
    expect(player.turnSkidTimer).toBe(0);

    player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, moveX: -1 }, []);
    expect(player.turnSkidTimer).toBeCloseTo(TURN_SKID_DURATION, 3);
    expect(player.facing).toBe(-1);

    for (let i = 0; i < 40; i++) {
      player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, moveX: -1 }, []);
    }
    expect(player.turnSkidTimer).toBe(0);
    expect(player.state.vx).toBeCloseTo(-MAX_RUN_SPEED, 3);
  });
});
