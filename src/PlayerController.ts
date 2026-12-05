import {
  AIR_ACCEL,
  AIR_DECEL,
  BASE_GRAVITY,
  DASH_AFTERIMAGE_INTERVAL,
  DASH_COOLDOWN,
  DASH_DURATION,
  DASH_SPEED,
  FALL_GRAVITY_MULTIPLIER,
  GROUND_ACCEL,
  GROUND_DECEL,
  HITSTOP_DURATION,
  HITS_PER_INK_PIP,
  JUMP_CUT_MULTIPLIER,
  JUMP_VELOCITY,
  MAX_FALL_SPEED,
  MAX_INK_CHARGE,
  MAX_RUN_SPEED,
  PLAYER_HEIGHT,
  PLAYER_INVULN_DURATION,
  PLAYER_MAX_LINES,
  PLAYER_SPAWN_X,
  PLAYER_SPAWN_Y,
  POGO_VELOCITY,
  SLASH_ACTIVE_DURATION,
  SLASH_COOLDOWN,
  SLASH_DAMAGE,
  SLASH_HALF_BREADTH,
  SLASH_RANGE,
  TORN_LINE_DURATION,
  TORN_LINE_RADIUS,
  TRANSCRIBE_HOLD_DURATION,
  TURN_SKID_DURATION,
  TURN_SKID_SPEED_THRESHOLD,
} from './constants';
import { TouchInputSnapshot } from './MobileControls';
import {
  AABB,
  aabbOverlaps,
  createPlayerPhysicsState,
  getPlayerAABB,
  PhysicsWorld,
  PlayerPhysicsState,
} from './PhysicsWorld';
import { PlayerVisuals, SlashDirection } from './PlayerVisuals';
import { CombatTarget, EnemyHazard, TornLineRenderState } from './TestArena';

export interface UnifiedInputFrame {
  moveX: number; // -1, 0, +1
  aimY: number; // -1, 0, +1
  jumpJustPressed: boolean;
  jumpJustReleased: boolean;
  dashJustPressed: boolean;
  slashJustPressed: boolean;
  transcribeHeld?: boolean;
}

export interface TornLineState {
  active: boolean;
  x: number;
  y: number;
  timer: number;
}

export interface PlayerHudTelemetry {
  x: number;
  y: number;
  vx: number;
  vy: number;
  isGrounded: boolean;
  airDashReady: boolean;
  lines: number;
  maxLines: number;
  inkCharge: number; // 0..9 (3 per pip)
  inkPips: number; // 0..3
  slashHits: number;
  pogoCount: number;
  tornLineActive: boolean;
  transcribeProgress: number;
}

/**
 * Unified Keyboard + Multi-Touch input state machine governing:
 * - 120Hz swept-AABB movement, variable jump, coyote time, jump buffer, Ink Dash
 * - 4-directional Stylus Slash (10 dmg), Pogo bounce & air-dash reset, shield deflection
 * - 5 Lines (HP), 1.2s invulnerability, 3 Ink Pips (9 hits), & 0.65s Floating Torn Line Transcription
 */
export class PlayerController {
  public readonly state: PlayerPhysicsState;
  public facing: 1 | -1 = 1;

  // Dash state
  public isDashing = false;
  public airDashAvailable = true;
  private dashTimer = 0;
  private dashCooldownTimer = 0;
  private afterimageTimer = 0;

  // Weighty turn-around skid & landing feedback
  public turnSkidTimer = 0;
  private frameLandingImpactSpeed = 0;

  // Slash state
  private slashActiveTimer = 0;
  private slashCooldownTimer = 0;
  private slashDirection: SlashDirection = 'right';
  private readonly hitTargetIds = new Set<string>();
  private pogoCount = 0;
  public slashHitCount = 0;

  // Lines (HP), Ink Meter, Invulnerability & Floating Torn Line Transcription
  public lines = PLAYER_MAX_LINES;
  public inkCharge = 0; // 0..9 (each 3 = 1 Ink Pip)
  public invulnTimer = 0;
  public readonly tornLine: TornLineState = {
    active: false,
    x: 0,
    y: 0,
    timer: 0,
  };
  public transcribeTimer = 0;
  public isTranscribing = false;

  // Hitstop freeze
  public hitstopTimer = 0;

  // Keyboard tracking
  private readonly heldKeys = new Set<string>();
  private keyJumpPressed = false;
  private keyJumpReleased = false;
  private keyDashPressed = false;
  private keySlashPressed = false;
  private resetRequested = false;

  private readonly onImpactShake?: (dirX: number, dirY: number, isPogo: boolean) => void;
  private readonly onResetHandler?: () => void;

  constructor(
    private readonly physics: PhysicsWorld,
    private readonly visuals: PlayerVisuals | null,
    options?: {
      onImpactShake?: (dirX: number, dirY: number, isPogo: boolean) => void;
      onReset?: () => void;
    }
  ) {
    this.state = createPlayerPhysicsState(PLAYER_SPAWN_X, PLAYER_SPAWN_Y);
    this.onImpactShake = options?.onImpactShake;
    this.onResetHandler = options?.onReset;
    this.visuals?.snapCapeTo(this.state.x, this.state.y, this.facing);
  }

  public attachKeyboardListeners(target: Window = window): () => void {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        e.preventDefault();
      }
      if (e.repeat) return;

      this.heldKeys.add(e.code);

      if (e.code === 'Space' || e.code === 'KeyZ' || e.code === 'KeyK') {
        this.keyJumpPressed = true;
      } else if (
        e.code === 'KeyC' ||
        e.code === 'ShiftLeft' ||
        e.code === 'ShiftRight' ||
        e.code === 'KeyL'
      ) {
        this.keyDashPressed = true;
      } else if (e.code === 'KeyX' || e.code === 'KeyJ') {
        this.keySlashPressed = true;
      } else if (e.code === 'KeyR') {
        this.resetRequested = true;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      this.heldKeys.delete(e.code);
      if (e.code === 'Space' || e.code === 'KeyZ' || e.code === 'KeyK') {
        this.keyJumpReleased = true;
      }
    };

    const onBlur = () => {
      this.heldKeys.clear();
    };

    target.addEventListener('keydown', onKeyDown, { passive: false });
    target.addEventListener('keyup', onKeyUp);
    target.addEventListener('blur', onBlur);

    return () => {
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
      target.removeEventListener('blur', onBlur);
    };
  }

  public consumeResetRequest(): boolean {
    if (!this.resetRequested) return false;
    this.resetRequested = false;
    return true;
  }

  public reset(): void {
    this.state.x = PLAYER_SPAWN_X;
    this.state.y = PLAYER_SPAWN_Y;
    this.state.vx = 0;
    this.state.vy = 0;
    this.state.isGrounded = true;
    this.state.wasGrounded = true;
    this.state.coyoteTimer = 0;
    this.state.jumpBufferTimer = 0;
    this.facing = 1;
    this.isDashing = false;
    this.airDashAvailable = true;
    this.dashTimer = 0;
    this.dashCooldownTimer = 0;
    this.turnSkidTimer = 0;
    this.frameLandingImpactSpeed = 0;
    this.slashActiveTimer = 0;
    this.slashCooldownTimer = 0;
    this.hitstopTimer = 0;
    this.pogoCount = 0;
    this.slashHitCount = 0;
    this.lines = PLAYER_MAX_LINES;
    this.inkCharge = 0;
    this.invulnTimer = 0;
    this.tornLine.active = false;
    this.tornLine.timer = 0;
    this.transcribeTimer = 0;
    this.isTranscribing = false;
    this.hitTargetIds.clear();
    this.physics.resetAccumulator();
    this.visuals?.snapCapeTo(this.state.x, this.state.y, this.facing);
    this.onResetHandler?.();
  }

  public gatherUnifiedInput(touch: TouchInputSnapshot | null): UnifiedInputFrame {
    const left = this.heldKeys.has('ArrowLeft');
    const right = this.heldKeys.has('ArrowRight');
    const up = this.heldKeys.has('ArrowUp') || this.heldKeys.has('KeyW');
    const down = this.heldKeys.has('ArrowDown') || this.heldKeys.has('KeyS');

    let moveX = (right ? 1 : 0) - (left ? 1 : 0);
    let aimY = (up ? 1 : 0) - (down ? 1 : 0);

    if (touch) {
      if (moveX === 0) moveX = touch.moveX;
      if (aimY === 0) aimY = touch.aimY;
    }

    const transcribeHeld =
      this.heldKeys.has('KeyA') ||
      this.heldKeys.has('KeyH') ||
      (touch?.transcribeHeld ?? false);

    const input: UnifiedInputFrame = {
      moveX: Math.max(-1, Math.min(1, moveX)),
      aimY: Math.max(-1, Math.min(1, aimY)),
      jumpJustPressed: this.keyJumpPressed || (touch?.jumpJustPressed ?? false),
      jumpJustReleased: this.keyJumpReleased || (touch?.jumpJustReleased ?? false),
      dashJustPressed: this.keyDashPressed || (touch?.dashJustPressed ?? false),
      slashJustPressed: this.keySlashPressed || (touch?.slashJustPressed ?? false),
      transcribeHeld,
    };

    this.keyJumpPressed = false;
    this.keyJumpReleased = false;
    this.keyDashPressed = false;
    this.keySlashPressed = false;
    return input;
  }

  public updateFrame(
    frameDt: number,
    touch: TouchInputSnapshot | null,
    targets: readonly CombatTarget[],
    hazards: readonly EnemyHazard[] = []
  ): void {
    const input = this.gatherUnifiedInput(touch);

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - frameDt);
      if (input.jumpJustPressed) this.keyJumpPressed = true;
      if (input.jumpJustReleased) this.keyJumpReleased = true;
      if (input.dashJustPressed) this.keyDashPressed = true;
      if (input.slashJustPressed) this.keySlashPressed = true;
      return;
    }

    this.frameLandingImpactSpeed = 0;
    let firstSubstep = true;
    this.physics.stepAccumulator(frameDt, (fixedDt) => {
      const tickInput: UnifiedInputFrame = firstSubstep
        ? input
        : {
            moveX: input.moveX,
            aimY: input.aimY,
            jumpJustPressed: false,
            jumpJustReleased: false,
            dashJustPressed: false,
            slashJustPressed: false,
            transcribeHeld: input.transcribeHeld,
          };
      firstSubstep = false;
      this.stepFixed(fixedDt, tickInput, targets, hazards);
    });

    this.visuals?.update(frameDt, {
      x: this.state.x,
      y: this.state.y,
      vx: this.state.vx,
      vy: this.state.vy,
      facing: this.facing,
      isGrounded: this.state.isGrounded,
      isDashing: this.isDashing,
      isSkidding: this.turnSkidTimer > 0,
      isSlashing: this.slashActiveTimer > 0,
      slashDirection: this.slashDirection,
      slashTimer: this.slashActiveTimer,
      landingImpactSpeed: this.frameLandingImpactSpeed,
      isInvulnerable: this.invulnTimer > 0,
      isTranscribing: this.isTranscribing,
    });
  }

  public stepFixed(
    dt: number,
    input: UnifiedInputFrame,
    targets: readonly CombatTarget[],
    hazards: readonly EnemyHazard[] = []
  ): void {
    this.dashCooldownTimer = Math.max(0, this.dashCooldownTimer - dt);
    this.slashCooldownTimer = Math.max(0, this.slashCooldownTimer - dt);
    this.turnSkidTimer = Math.max(0, this.turnSkidTimer - dt);
    this.invulnTimer = Math.max(0, this.invulnTimer - dt);

    // Update Floating Torn Line & Transcription
    this.stepTornLineAndTranscribe(dt, Boolean(input.transcribeHeld));

    // 1. Trigger Ink Dash
    if (
      input.dashJustPressed &&
      !this.isDashing &&
      this.dashCooldownTimer <= 0 &&
      (this.state.isGrounded || this.airDashAvailable)
    ) {
      if (input.moveX !== 0) {
        this.facing = input.moveX > 0 ? 1 : -1;
      }
      this.isDashing = true;
      this.turnSkidTimer = 0;
      this.dashTimer = DASH_DURATION;
      this.dashCooldownTimer = DASH_COOLDOWN;
      this.afterimageTimer = 0;
      if (!this.state.isGrounded) {
        this.airDashAvailable = false;
      }
      this.state.vx = this.facing * DASH_SPEED;
      this.state.vy = 0;
    }

    // 2. Trigger 4-Directional Stylus Slash
    if (input.slashJustPressed && this.slashCooldownTimer <= 0) {
      if (input.aimY > 0) {
        this.slashDirection = 'up';
      } else if (input.aimY < 0) {
        this.slashDirection = 'down';
      } else if (input.moveX < 0) {
        this.facing = -1;
        this.slashDirection = 'left';
      } else if (input.moveX > 0) {
        this.facing = 1;
        this.slashDirection = 'right';
      } else {
        this.slashDirection = this.facing === 1 ? 'right' : 'left';
      }

      this.slashActiveTimer = SLASH_ACTIVE_DURATION;
      this.slashCooldownTimer = SLASH_COOLDOWN;
      this.hitTargetIds.clear();
      this.visuals?.spawnSlashArc(this.state.x, this.state.y, this.slashDirection);
    }

    // 3. Evaluate Active Slash Hitbox
    if (this.slashActiveTimer > 0) {
      this.slashActiveTimer = Math.max(0, this.slashActiveTimer - dt);
      this.evaluateSlashHits(targets);
    }

    // 4. Kinematics & Verlet displacement
    let prevVx = this.state.vx;
    let prevVy = this.state.vy;

    if (this.isDashing) {
      this.dashTimer -= dt;
      this.afterimageTimer -= dt;
      if (this.afterimageTimer <= 0) {
        this.visuals?.spawnDashAfterimage(this.state.x, this.state.y, this.facing);
        this.afterimageTimer = DASH_AFTERIMAGE_INTERVAL;
      }

      this.state.vx = this.facing * DASH_SPEED;
      this.state.vy = 0;
      prevVx = this.state.vx;
      prevVy = 0;

      if (this.dashTimer <= 0) {
        this.isDashing = false;
        this.dashTimer = 0;
        this.state.vx = this.facing * MAX_RUN_SPEED;
      }
    } else {
      if (
        this.state.isGrounded &&
        input.moveX !== 0 &&
        Math.abs(this.state.vx) >= TURN_SKID_SPEED_THRESHOLD &&
        Math.sign(input.moveX) !== Math.sign(this.state.vx) &&
        this.turnSkidTimer <= 0
      ) {
        const prevDir = Math.sign(this.state.vx) as 1 | -1;
        this.turnSkidTimer = TURN_SKID_DURATION;
        this.visuals?.onTurnSkid(this.state.x, this.state.y, prevDir);
      }

      if (input.moveX !== 0) {
        this.facing = input.moveX > 0 ? 1 : -1;
      } else {
        this.turnSkidTimer = 0;
      }

      const moveScale = this.isTranscribing ? 0.25 : 1.0;
      const targetVx = input.moveX * MAX_RUN_SPEED * moveScale;
      if (this.turnSkidTimer > 0 && this.state.isGrounded) {
        this.state.vx = moveTowards(this.state.vx, 0, GROUND_DECEL * 1.45 * dt);
        if (Math.abs(this.state.vx) < 0.25) {
          this.turnSkidTimer = 0;
        }
      } else if (input.moveX !== 0) {
        const accel = this.state.isGrounded ? GROUND_ACCEL : AIR_ACCEL;
        this.state.vx = moveTowards(this.state.vx, targetVx, accel * dt);
      } else {
        const decel = this.state.isGrounded ? GROUND_DECEL : AIR_DECEL;
        this.state.vx = moveTowards(this.state.vx, 0, decel * dt);
      }

      // Coyote time & jump buffer
      this.physics.updateJumpTimers(this.state, dt, input.jumpJustPressed);

      if (this.physics.canConsumeJump(this.state)) {
        this.physics.consumeJump(this.state);
        this.turnSkidTimer = 0;
        this.state.vy = JUMP_VELOCITY;
        prevVy = JUMP_VELOCITY;
        this.visuals?.onJumpLaunch(this.state.x, this.state.y);
      }

      // Variable jump height cut
      if (input.jumpJustReleased && this.state.vy > 0) {
        this.state.vy *= JUMP_CUT_MULTIPLIER;
        prevVy = this.state.vy;
      }

      const gravity =
        this.state.vy < 0 ? BASE_GRAVITY * FALL_GRAVITY_MULTIPLIER : BASE_GRAVITY;
      this.state.vy = Math.max(MAX_FALL_SPEED, this.state.vy - gravity * dt);
    }

    const preCollideGrounded = this.state.isGrounded;
    const preCollideVy = this.state.vy;
    const dx = 0.5 * (prevVx + this.state.vx) * dt;
    const dy = 0.5 * (prevVy + this.state.vy) * dt;
    this.physics.moveAndCollide(this.state, dx, dy);

    if (!preCollideGrounded && this.state.isGrounded && preCollideVy < -1.0) {
      this.frameLandingImpactSpeed = Math.max(
        this.frameLandingImpactSpeed,
        Math.abs(preCollideVy)
      );
    }

    if (this.isDashing && (this.state.hitWallLeft || this.state.hitWallRight)) {
      this.isDashing = false;
      this.dashTimer = 0;
    }

    if (this.state.isGrounded) {
      this.airDashAvailable = true;
    } else {
      this.turnSkidTimer = 0;
    }

    // 5. Evaluate Enemy Hazards (Lines & Torn Line detachment)
    if (hazards.length > 0 && this.invulnTimer <= 0 && !this.isDashing) {
      const pBox = getPlayerAABB(this.state);
      for (const h of hazards) {
        if (aabbOverlaps(pBox, h.aabb)) {
          this.applyDamage(h.damage, h.sourceX);
          break;
        }
      }
    }
  }

  private stepTornLineAndTranscribe(dt: number, transcribeHeld: boolean): void {
    if (!this.tornLine.active) {
      this.transcribeTimer = 0;
      this.isTranscribing = false;
      return;
    }

    this.tornLine.timer -= dt;
    if (this.tornLine.timer <= 0) {
      this.tornLine.active = false;
      this.tornLine.timer = 0;
      this.transcribeTimer = 0;
      this.isTranscribing = false;
      return;
    }

    const dist = Math.hypot(
      this.state.x - this.tornLine.x,
      this.state.y + PLAYER_HEIGHT * 0.5 - this.tornLine.y
    );
    const insideLine = dist <= TORN_LINE_RADIUS;
    const hasInkPip = this.inkCharge >= HITS_PER_INK_PIP;
    const needsHeal = this.lines < PLAYER_MAX_LINES;

    if (transcribeHeld && insideLine && hasInkPip && needsHeal) {
      this.isTranscribing = true;
      this.transcribeTimer += dt;
      if (this.transcribeTimer >= TRANSCRIBE_HOLD_DURATION) {
        this.inkCharge = Math.max(0, this.inkCharge - HITS_PER_INK_PIP);
        this.lines = Math.min(PLAYER_MAX_LINES, this.lines + 1);
        this.tornLine.active = false;
        this.tornLine.timer = 0;
        this.transcribeTimer = 0;
        this.isTranscribing = false;
        this.visuals?.onTranscribeSuccess(this.state.x, this.state.y);
      }
    } else {
      this.isTranscribing = false;
      this.transcribeTimer = Math.max(0, this.transcribeTimer - dt * 2.5);
    }
  }

  public applyDamage(damage: number, sourceX: number): void {
    if (this.invulnTimer > 0) return;

    this.lines = Math.max(0, this.lines - damage);
    this.invulnTimer = PLAYER_INVULN_DURATION;
    this.hitstopTimer = HITSTOP_DURATION;

    // Detach glowing handwritten Torn Line at impact spot for 6.0s
    this.tornLine.active = true;
    this.tornLine.x = this.state.x;
    this.tornLine.y = this.state.y + 1.05;
    this.tornLine.timer = TORN_LINE_DURATION;
    this.transcribeTimer = 0;

    // Knockback away from threat
    const knockDir = this.state.x >= sourceX ? 1 : -1;
    this.state.vx = knockDir * 5.2;
    this.state.vy = 6.2;
    this.state.isGrounded = false;
    this.isDashing = false;
    this.dashTimer = 0;

    this.visuals?.onPlayerDamaged(this.state.x, this.state.y);
    this.onImpactShake?.(knockDir, 0.5, false);

    if (this.lines <= 0) {
      this.reset();
    }
  }

  private evaluateSlashHits(targets: readonly CombatTarget[]): void {
    const slashBox = this.getSlashAABB(this.slashDirection);
    for (const target of targets) {
      if (!target.isActive) continue;
      if (this.hitTargetIds.has(target.id)) continue;
      if (!aabbOverlaps(slashBox, target.aabb)) continue;

      this.hitTargetIds.add(target.id);
      const outcome = target.onHit(
        this.slashDirection,
        SLASH_DAMAGE,
        this.state.x,
        this.state.y
      );
      if (!outcome.hit) continue;

      this.hitstopTimer = HITSTOP_DURATION;

      if (outcome.deflected) {
        // Metallic shield deflection recoil
        const away = this.state.x >= target.centerX ? 1 : -1;
        this.state.vx = away * 4.4;
        this.onImpactShake?.(-away, 0, false);
        continue;
      }

      if (outcome.grantsInk) {
        this.slashHitCount++;
        this.inkCharge = Math.min(MAX_INK_CHARGE, this.inkCharge + 1);
      }

      const isPogo = this.slashDirection === 'down' && outcome.pogoable;
      if (isPogo) {
        this.state.vy = POGO_VELOCITY;
        this.state.isGrounded = false;
        this.airDashAvailable = true;
        this.dashCooldownTimer = 0;
        this.isDashing = false;
        this.dashTimer = 0;
        this.pogoCount++;
      }

      const dirX =
        this.slashDirection === 'right' ? 1 : this.slashDirection === 'left' ? -1 : 0;
      const dirY =
        this.slashDirection === 'up' ? 1 : this.slashDirection === 'down' ? -1 : 0;
      this.onImpactShake?.(dirX, dirY, isPogo);
    }
  }

  public getSlashAABB(dir: SlashDirection): AABB {
    const cx = this.state.x;
    const cy = this.state.y + PLAYER_HEIGHT * 0.5;

    switch (dir) {
      case 'right':
        return {
          minX: cx - 0.1,
          maxX: cx + SLASH_RANGE,
          minY: cy - SLASH_HALF_BREADTH,
          maxY: cy + SLASH_HALF_BREADTH,
        };
      case 'left':
        return {
          minX: cx - SLASH_RANGE,
          maxX: cx + 0.1,
          minY: cy - SLASH_HALF_BREADTH,
          maxY: cy + SLASH_HALF_BREADTH,
        };
      case 'up':
        return {
          minX: cx - SLASH_HALF_BREADTH,
          maxX: cx + SLASH_HALF_BREADTH,
          minY: cy - 0.1,
          maxY: cy + SLASH_RANGE,
        };
      case 'down':
        return {
          minX: cx - SLASH_HALF_BREADTH,
          maxX: cx + SLASH_HALF_BREADTH,
          minY: cy - SLASH_RANGE,
          maxY: cy + 0.1,
        };
    }
  }

  public getTornLineRenderState(): TornLineRenderState {
    return {
      active: this.tornLine.active,
      x: this.tornLine.x,
      y: this.tornLine.y,
      remainingRatio: this.tornLine.active
        ? Math.max(0, this.tornLine.timer / TORN_LINE_DURATION)
        : 0,
      transcribeProgress: Math.min(1, this.transcribeTimer / TRANSCRIBE_HOLD_DURATION),
    };
  }

  public getTelemetry(): PlayerHudTelemetry {
    return {
      x: this.state.x,
      y: this.state.y,
      vx: this.state.vx,
      vy: this.state.vy,
      isGrounded: this.state.isGrounded,
      airDashReady: this.airDashAvailable,
      lines: this.lines,
      maxLines: PLAYER_MAX_LINES,
      inkCharge: this.inkCharge,
      inkPips: Math.floor(this.inkCharge / HITS_PER_INK_PIP),
      slashHits: this.slashHitCount,
      pogoCount: this.pogoCount,
      tornLineActive: this.tornLine.active,
      transcribeProgress: Math.min(1, this.transcribeTimer / TRANSCRIBE_HOLD_DURATION),
    };
  }
}

function moveTowards(current: number, target: number, maxDelta: number): number {
  if (Math.abs(target - current) <= maxDelta) {
    return target;
  }
  return current + Math.sign(target - current) * maxDelta;
}
