export interface LocomotionInputState {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  walkHold: boolean;
  jumpHeld: boolean;
  jumpQueued: boolean;
  jumpReleased: boolean;
  dashQueued: boolean;
  attackQueued: boolean;
}

export const locomotionInput: LocomotionInputState = {
  left: false,
  right: false,
  up: false,
  down: false,
  walkHold: false,
  jumpHeld: false,
  jumpQueued: false,
  jumpReleased: false,
  dashQueued: false,
  attackQueued: false,
};

export function triggerJumpInput(): void {
  locomotionInput.jumpHeld = true;
  locomotionInput.jumpQueued = true;
}

export function releaseJumpInput(): void {
  if (locomotionInput.jumpHeld) {
    locomotionInput.jumpReleased = true;
  }
  locomotionInput.jumpHeld = false;
}

export function triggerDashInput(): void {
  locomotionInput.dashQueued = true;
}

export function triggerAttackInput(): void {
  locomotionInput.attackQueued = true;
}

export function hasDirectionalOrActionInput(): boolean {
  return (
    locomotionInput.left ||
    locomotionInput.right ||
    locomotionInput.jumpQueued ||
    locomotionInput.dashQueued ||
    locomotionInput.attackQueued
  );
}
