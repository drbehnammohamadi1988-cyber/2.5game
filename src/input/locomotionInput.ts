export interface LocomotionInputState {
  left: boolean;
  right: boolean;
  walkHold: boolean;
  jumpHeld: boolean;
  jumpQueued: boolean;
  jumpReleased: boolean;
  dashQueued: boolean;
}

export const locomotionInput: LocomotionInputState = {
  left: false,
  right: false,
  walkHold: false,
  jumpHeld: false,
  jumpQueued: false,
  jumpReleased: false,
  dashQueued: false,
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

export function hasDirectionalOrActionInput(): boolean {
  return (
    locomotionInput.left ||
    locomotionInput.right ||
    locomotionInput.jumpQueued ||
    locomotionInput.dashQueued
  );
}
