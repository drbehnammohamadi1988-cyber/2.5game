import {
  COYOTE_TIME,
  FIXED_TIMESTEP,
  JUMP_BUFFER_TIME,
  MAX_FRAME_DELTA,
  PLAYER_HALF_WIDTH,
  PLAYER_HEIGHT,
  PLAYER_WIDTH,
} from './constants';

export interface AABB {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface StaticCollider extends AABB {
  id: string;
  label?: string;
}

export interface PlayerPhysicsState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  isGrounded: boolean;
  wasGrounded: boolean;
  hitCeiling: boolean;
  hitWallLeft: boolean;
  hitWallRight: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
}

const SKIN = 1e-4;
const GROUND_PROBE_EPS = 0.008;
const CORNER_CORRECTION_MAX = 0.14;

export function createPlayerPhysicsState(x: number, y: number): PlayerPhysicsState {
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    width: PLAYER_WIDTH,
    height: PLAYER_HEIGHT,
    isGrounded: false,
    wasGrounded: false,
    hitCeiling: false,
    hitWallLeft: false,
    hitWallRight: false,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
  };
}

export function getPlayerAABB(state: PlayerPhysicsState): AABB {
  const halfW = state.width * 0.5;
  return {
    minX: state.x - halfW,
    maxX: state.x + halfW,
    minY: state.y,
    maxY: state.y + state.height,
  };
}

export function aabbOverlaps(a: AABB, b: AABB): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

/**
 * Custom 120Hz swept-AABB kinematic 2D collision solver locked on Z = 0.
 * Uses strict axis separation with skin insets to eliminate floor/wall edge-snagging.
 */
export class PhysicsWorld {
  private readonly colliders: StaticCollider[] = [];
  private accumulator = 0;

  public clear(): void {
    this.colliders.length = 0;
  }

  public addCollider(collider: StaticCollider): void {
    this.colliders.push(collider);
  }

  public addRect(
    id: string,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    label?: string
  ): StaticCollider {
    const collider: StaticCollider = { id, minX, minY, maxX, maxY, label };
    this.colliders.push(collider);
    return collider;
  }

  public getColliders(): readonly StaticCollider[] {
    return this.colliders;
  }

  public resetAccumulator(): void {
    this.accumulator = 0;
  }

  /**
   * Advances simulation in exact 120Hz fixed substeps.
   * Returns number of fixed ticks executed this frame.
   */
  public stepAccumulator(frameDt: number, onTick: (fixedDt: number) => void): number {
    const clampedDt = Math.min(Math.max(frameDt, 0), MAX_FRAME_DELTA);
    this.accumulator += clampedDt;
    let ticks = 0;
    while (this.accumulator >= FIXED_TIMESTEP) {
      onTick(FIXED_TIMESTEP);
      this.accumulator -= FIXED_TIMESTEP;
      ticks++;
    }
    return ticks;
  }

  /**
   * Updates coyote time and jump buffer timers based on grounded transitions and input.
   */
  public updateJumpTimers(
    state: PlayerPhysicsState,
    dt: number,
    jumpJustPressed: boolean
  ): void {
    if (state.isGrounded) {
      state.coyoteTimer = COYOTE_TIME;
    } else {
      state.coyoteTimer = Math.max(0, state.coyoteTimer - dt);
    }

    if (jumpJustPressed) {
      state.jumpBufferTimer = JUMP_BUFFER_TIME;
    } else {
      state.jumpBufferTimer = Math.max(0, state.jumpBufferTimer - dt);
    }
  }

  /**
   * Consumes coyote + jump buffer if jump can execute on this fixed tick.
   */
  public canConsumeJump(state: PlayerPhysicsState): boolean {
    return state.jumpBufferTimer > 0 && (state.isGrounded || state.coyoteTimer > 0);
  }

  public consumeJump(state: PlayerPhysicsState): void {
    state.jumpBufferTimer = 0;
    state.coyoteTimer = 0;
    state.isGrounded = false;
  }

  /**
   * Swept-AABB move along X then Y with perpendicular SKIN inset and ceiling corner correction.
   */
  public moveAndCollide(state: PlayerPhysicsState, dx: number, dy: number): void {
    state.wasGrounded = state.isGrounded;
    state.hitCeiling = false;
    state.hitWallLeft = false;
    state.hitWallRight = false;

    const halfW = state.width * 0.5 || PLAYER_HALF_WIDTH;
    const height = state.height;

    // 1. Resolve horizontal swept motion (X axis)
    this.sweepHorizontal(state, dx, halfW, height);

    // 2. Resolve vertical swept motion (Y axis)
    this.sweepVertical(state, dy, halfW, height);

    // 3. Ground contact probe (keeps isGrounded stable at rest and on flat transitions)
    state.isGrounded = this.probeGrounded(state, halfW);
  }

  private sweepHorizontal(
    state: PlayerPhysicsState,
    dx: number,
    halfW: number,
    height: number
  ): void {
    const pMinX = state.x - halfW;
    const pMaxX = state.x + halfW;
    const pMinY = state.y;
    const pMaxY = state.y + height;

    if (dx === 0) {
      // Touching wall probe when stationary
      for (const c of this.colliders) {
        if (pMaxY - SKIN <= c.minY || pMinY + SKIN >= c.maxY) continue;
        if (Math.abs(pMaxX - c.minX) <= SKIN * 2) state.hitWallRight = true;
        if (Math.abs(pMinX - c.maxX) <= SKIN * 2) state.hitWallLeft = true;
      }
      return;
    }

    let minToi = 1.0;
    let hitCollider: StaticCollider | null = null;

    for (const c of this.colliders) {
      // Strict interior Y overlap prevents snagging on floor/ceiling seams
      if (pMaxY - SKIN <= c.minY || pMinY + SKIN >= c.maxY) {
        continue;
      }

      if (dx > 0) {
        if (pMaxX <= c.minX + SKIN) {
          const dist = Math.max(0, c.minX - pMaxX);
          const toi = dist / dx;
          if (toi < minToi) {
            minToi = toi;
            hitCollider = c;
          }
        } else if (pMinX < c.maxX && pMaxX > c.minX) {
          // Safety depenetration if overlapped on left side of collider
          minToi = 0;
          hitCollider = c;
        }
      } else {
        if (pMinX >= c.maxX - SKIN) {
          const dist = Math.max(0, pMinX - c.maxX);
          const toi = dist / -dx;
          if (toi < minToi) {
            minToi = toi;
            hitCollider = c;
          }
        } else if (pMaxX > c.minX && pMinX < c.maxX) {
          minToi = 0;
          hitCollider = c;
        }
      }
    }

    if (hitCollider !== null) {
      if (dx > 0) {
        state.x = hitCollider.minX - halfW;
        state.hitWallRight = true;
      } else {
        state.x = hitCollider.maxX + halfW;
        state.hitWallLeft = true;
      }
      state.vx = 0;
    } else {
      state.x += dx;
    }
  }

  private sweepVertical(
    state: PlayerPhysicsState,
    dy: number,
    halfW: number,
    height: number
  ): void {
    if (dy === 0) {
      return;
    }

    const pMinX = state.x - halfW;
    const pMaxX = state.x + halfW;
    const pMinY = state.y;
    const pMaxY = state.y + height;

    let minToi = 1.0;
    let hitCollider: StaticCollider | null = null;

    for (const c of this.colliders) {
      // Strict interior X overlap prevents snagging when brushing vertical walls
      if (pMaxX - SKIN <= c.minX || pMinX + SKIN >= c.maxX) {
        continue;
      }

      if (dy < 0) {
        if (pMinY >= c.maxY - SKIN) {
          const dist = Math.max(0, pMinY - c.maxY);
          const toi = dist / -dy;
          if (toi < minToi) {
            minToi = toi;
            hitCollider = c;
          }
        } else if (pMaxY > c.minY && pMinY < c.maxY) {
          minToi = 0;
          hitCollider = c;
        }
      } else {
        if (pMaxY <= c.minY + SKIN) {
          const dist = Math.max(0, c.minY - pMaxY);
          const toi = dist / dy;
          if (toi < minToi) {
            minToi = toi;
            hitCollider = c;
          }
        } else if (pMinY < c.maxY && pMaxY > c.minY) {
          minToi = 0;
          hitCollider = c;
        }
      }
    }

    // Precision ceiling corner correction so jumping right next to an overhang doesn't catch
    if (hitCollider !== null && dy > 0) {
      const nudgedX = this.tryCeilingCornerCorrection(state, hitCollider, dy, halfW, height);
      if (nudgedX !== null) {
        state.x = nudgedX;
        state.y += dy;
        return;
      }
    }

    if (hitCollider !== null) {
      if (dy < 0) {
        state.y = hitCollider.maxY;
      } else {
        state.y = hitCollider.minY - height;
        state.hitCeiling = true;
      }
      state.vy = 0;
    } else {
      state.y += dy;
    }
  }

  private tryCeilingCornerCorrection(
    state: PlayerPhysicsState,
    hit: StaticCollider,
    dy: number,
    halfW: number,
    height: number
  ): number | null {
    const pMinX = state.x - halfW;
    const pMaxX = state.x + halfW;

    const overlapLeftEdge = pMaxX - hit.minX;
    const overlapRightEdge = hit.maxX - pMinX;

    let candidateX: number | null = null;
    if (overlapLeftEdge > 0 && overlapLeftEdge <= CORNER_CORRECTION_MAX) {
      candidateX = hit.minX - halfW - SKIN * 2;
    } else if (overlapRightEdge > 0 && overlapRightEdge <= CORNER_CORRECTION_MAX) {
      candidateX = hit.maxX + halfW + SKIN * 2;
    }

    if (candidateX === null) {
      return null;
    }

    const testBox: AABB = {
      minX: candidateX - halfW + SKIN,
      maxX: candidateX + halfW - SKIN,
      minY: state.y + SKIN,
      maxY: state.y + dy + height - SKIN,
    };

    for (const c of this.colliders) {
      if (aabbOverlaps(testBox, c)) {
        return null;
      }
    }
    return candidateX;
  }

  private probeGrounded(state: PlayerPhysicsState, halfW: number): boolean {
    if (state.vy > 0.001) {
      return false;
    }

    const pMinX = state.x - halfW;
    const pMaxX = state.x + halfW;

    for (const c of this.colliders) {
      if (pMaxX - SKIN <= c.minX || pMinX + SKIN >= c.maxX) {
        continue;
      }
      if (state.y <= c.maxY + GROUND_PROBE_EPS && state.y >= c.maxY - 0.025) {
        state.y = c.maxY;
        if (state.vy < 0) state.vy = 0;
        return true;
      }
    }

    return false;
  }
}
