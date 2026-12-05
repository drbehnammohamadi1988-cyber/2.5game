import { describe, expect, it } from 'vitest';
import {
  BASE_GRAVITY,
  COYOTE_TIME,
  DASH_DURATION,
  DASH_SPEED,
  FIXED_TIMESTEP,
  GROUND_ACCEL,
  HITSTOP_DURATION,
  JUMP_BUFFER_TIME,
  JUMP_VELOCITY,
  MAX_FALL_SPEED,
  MAX_RUN_SPEED,
  POGO_LANTERN_1,
  POGO_VELOCITY,
  TRAINING_DUMMY,
  TURN_SKID_DURATION,
} from '../src/constants';
import { PhysicsWorld } from '../src/PhysicsWorld';
import { PlayerController, UnifiedInputFrame } from '../src/PlayerController';
import { SlashDirection } from '../src/PlayerVisuals';
import { CombatTarget } from '../src/TestArena';

const EMPTY_INPUT: UnifiedInputFrame = {
  moveX: 0,
  aimY: 0,
  jumpJustPressed: false,
  jumpJustReleased: false,
  dashJustPressed: false,
  slashJustPressed: false,
};

function setupArenaPhysics(): PhysicsWorld {
  const physics = new PhysicsWorld();
  // Split floor into two flush segments at X = 0 to test zero edge-snagging across seams
  physics.addRect('floor-left', -20, -2, 0, 0);
  physics.addRect('floor-right', 0, -2, 25, 0);
  physics.addRect('low-platform', -7.6, 0, -4.4, 1.5);
  physics.addRect('high-platform', -2.4, 2.6, 0.4, 3.0);
  physics.addRect('chasm-left', 1.35, 0, 3.0, 2.0);
  physics.addRect('chasm-right', 8.0, 0, 10.0, 2.0);
  return physics;
}

describe('LACUNA 120Hz Physics & Combat Solver', () => {
  it('reaches target jump apex of ~3.125 units in ~0.36s', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);
    player.state.x = -12;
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
    player.state.x = -12;
    player.state.y = 0;
    player.state.isGrounded = true;

    player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, jumpJustPressed: true }, []);
    expect(player.state.vy).toBeCloseTo(JUMP_VELOCITY - BASE_GRAVITY * FIXED_TIMESTEP, 4);

    // Hold for 5 ticks then release jump button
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
    player.state.x = -12;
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

    // Coyote time: place just off ledge edge (X = 3.5, Y = 2.0) after leaving grounded
    player.state.x = 3.5;
    player.state.y = 2.0;
    player.state.isGrounded = true;
    player.state.coyoteTimer = COYOTE_TIME;

    // Step off ledge for 0.075s (< 0.09s coyote window)
    const coyoteSteps = Math.floor(0.075 / FIXED_TIMESTEP);
    for (let i = 0; i < coyoteSteps; i++) {
      player.stepFixed(FIXED_TIMESTEP, EMPTY_INPUT, []);
    }
    expect(player.state.isGrounded).toBe(false);
    player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, jumpJustPressed: true }, []);
    expect(player.state.vy).toBeGreaterThan(15);

    // Jump buffer: press jump 0.08s (< 0.10s) before hitting floor
    const player2 = new PlayerController(physics, null);
    player2.state.x = -12;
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
    // Should have bounced back up on landing via jump buffer
    expect(player2.state.vy).toBeGreaterThan(10);
  });

  it('slides across flush floor seams and vertical walls with zero edge-snagging', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);
    player.state.x = -1.5;
    player.state.y = 0;
    player.state.isGrounded = true;

    // Run right across X = 0 seam between floor-left and floor-right (stopping before chasm-left at X = 1.2)
    for (let i = 0; i < 45; i++) {
      player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, moveX: 1 }, []);
    }
    expect(player.state.x).toBeGreaterThan(0.15);
    expect(player.state.y).toBe(0);
    expect(player.state.vx).toBeCloseTo(MAX_RUN_SPEED, 3);
    expect(player.state.hitWallRight).toBe(false);

    // Fall flush against left edge of chasm-left wall (minX = 1.35, player halfW = 0.375 -> x = 0.975)
    // Brushing right past chasm-left's corner at Y = 2.0 with zero edge-snagging
    player.state.x = 1.35 - 0.375;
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

  it('executes Ink Dash at 14.84 units/s for 0.17s and clears the 5.0-unit chasm', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);
    player.state.x = 2.6;
    player.state.y = 2.0;
    player.state.isGrounded = true;

    // Jump + run right + air dash at peak
    let dashed = false;
    for (let tick = 0; tick < 120; tick++) {
      const shouldDash = !dashed && tick === 35;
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
      if (player.state.x >= 8.2 && player.state.isGrounded && player.state.y >= 1.99) {
        break;
      }
    }

    expect(DASH_DURATION).toBe(0.17);
    expect(player.state.x).toBeGreaterThanOrEqual(8.0);
    expect(player.state.y).toBeCloseTo(2.0, 2);
  });

  it('bounces at vy = 13.8 and resets air-dash when downward-slashing a pogo lantern', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);

    let hits = 0;
    let lastDir: SlashDirection | null = null;
    const lanternTarget: CombatTarget = {
      id: POGO_LANTERN_1.id,
      centerX: POGO_LANTERN_1.x,
      centerY: POGO_LANTERN_1.y,
      aabb: {
        minX: POGO_LANTERN_1.x - POGO_LANTERN_1.radius,
        maxX: POGO_LANTERN_1.x + POGO_LANTERN_1.radius,
        minY: POGO_LANTERN_1.y - POGO_LANTERN_1.radius,
        maxY: POGO_LANTERN_1.y + POGO_LANTERN_1.radius,
      },
      isPogoable: true,
      onHit: (dir) => {
        hits++;
        lastDir = dir;
      },
    };

    // Position player right above lantern 1 with spent air-dash
    player.state.x = POGO_LANTERN_1.x;
    player.state.y = POGO_LANTERN_1.y + 0.9;
    player.state.vy = -5.0;
    player.state.isGrounded = false;
    player.airDashAvailable = false;

    player.stepFixed(
      FIXED_TIMESTEP,
      { ...EMPTY_INPUT, aimY: -1, slashJustPressed: true },
      [lanternTarget]
    );

    expect(hits).toBe(1);
    expect(lastDir).toBe('down');
    expect(player.hitstopTimer).toBe(HITSTOP_DURATION);
    expect(player.airDashAvailable).toBe(true);
    // After 1 fixed step of gravity following pogo assignment vy = 13.8:
    expect(player.state.vy).toBeCloseTo(POGO_VELOCITY - BASE_GRAVITY * FIXED_TIMESTEP, 3);
  });

  it('hits the Combat Training Dummy across all 4 slash directions', () => {
    const physics = setupArenaPhysics();
    const dirs: SlashDirection[] = ['right', 'left', 'up', 'down'];

    for (const dir of dirs) {
      const player = new PlayerController(physics, null);
      let dummyHits = 0;
      const dummyTarget: CombatTarget = {
        id: TRAINING_DUMMY.id,
        centerX: TRAINING_DUMMY.x,
        centerY: TRAINING_DUMMY.y + TRAINING_DUMMY.height * 0.5,
        aabb: {
          minX: TRAINING_DUMMY.x - TRAINING_DUMMY.width * 0.5,
          maxX: TRAINING_DUMMY.x + TRAINING_DUMMY.width * 0.5,
          minY: TRAINING_DUMMY.y,
          maxY: TRAINING_DUMMY.y + TRAINING_DUMMY.height,
        },
        isPogoable: true,
        onHit: () => {
          dummyHits++;
        },
      };

      if (dir === 'right') {
        player.state.x = TRAINING_DUMMY.x - 1.2;
        player.state.y = 0;
        player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, moveX: 1, slashJustPressed: true }, [dummyTarget]);
      } else if (dir === 'left') {
        player.state.x = TRAINING_DUMMY.x + 1.2;
        player.state.y = 0;
        player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, moveX: -1, slashJustPressed: true }, [dummyTarget]);
      } else if (dir === 'up') {
        player.state.x = TRAINING_DUMMY.x;
        player.state.y = 0;
        player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, aimY: 1, slashJustPressed: true }, [dummyTarget]);
      } else {
        player.state.x = TRAINING_DUMMY.x;
        player.state.y = 1.9;
        player.state.isGrounded = false;
        player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, aimY: -1, slashJustPressed: true }, [dummyTarget]);
      }

      expect(dummyHits).toBe(1);
    }
  });

  it('triggers a weighty turn-around skid when reversing at full run speed', () => {
    const physics = setupArenaPhysics();
    const player = new PlayerController(physics, null);
    player.state.x = -10;
    player.state.y = 0;
    player.state.isGrounded = true;

    // Accelerate right to full run speed (5.31 units/s at 52 units/s²)
    expect(GROUND_ACCEL).toBe(52.0);
    for (let i = 0; i < 30; i++) {
      player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, moveX: 1 }, []);
    }
    expect(player.state.vx).toBeCloseTo(MAX_RUN_SPEED, 3);
    expect(player.turnSkidTimer).toBe(0);

    // Reverse input left -> should enter 0.08s turn-around skid and brake sharply
    player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, moveX: -1 }, []);
    expect(player.turnSkidTimer).toBeCloseTo(TURN_SKID_DURATION, 3);
    expect(player.facing).toBe(-1);
    expect(player.state.vx).toBeGreaterThan(0);

    // After skid completes & reverse accel runs, reaches -MAX_RUN_SPEED cleanly
    for (let i = 0; i < 40; i++) {
      player.stepFixed(FIXED_TIMESTEP, { ...EMPTY_INPUT, moveX: -1 }, []);
    }
    expect(player.turnSkidTimer).toBe(0);
    expect(player.state.vx).toBeCloseTo(-MAX_RUN_SPEED, 3);
  });
});
