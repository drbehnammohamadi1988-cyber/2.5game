import { STICK_DEADZONE, STICK_VERTICAL_TILT_DEG } from './constants';

export interface TouchInputSnapshot {
  moveX: number; // -1 | 0 | 1
  aimY: number; // -1 | 0 | 1
  jumpHeld: boolean;
  jumpJustPressed: boolean;
  jumpJustReleased: boolean;
  slashJustPressed: boolean;
  dashJustPressed: boolean;
  transcribeHeld: boolean;
}

const TAN_VERTICAL_THRESHOLD = Math.tan((STICK_VERTICAL_TILT_DEG * Math.PI) / 180);

/**
 * Responsive multi-touch overlay using PointerEvent with pointerId isolation.
 * - Left: 8-way translucent ink virtual thumbstick with >35° vertical tilt detection
 * - Right: Ergonomic JUMP (Z), SLASH (X), DASH (C), and TRANSCRIBE (A) buttons
 * - Top Corner: Minimalist Reset (R) and Touch UI Toggle controls
 */
export class MobileControls {
  private readonly root: HTMLDivElement;
  private readonly touchLayer: HTMLDivElement;
  private readonly stickBase: HTMLDivElement;
  private readonly stickKnob: HTMLDivElement;
  private readonly dirIndicators: Record<'up' | 'down' | 'left' | 'right', HTMLSpanElement>;

  private readonly jumpBtn: HTMLButtonElement;
  private readonly slashBtn: HTMLButtonElement;
  private readonly dashBtn: HTMLButtonElement;
  private readonly transcribeBtn: HTMLButtonElement;
  private readonly toggleBtn: HTMLButtonElement;
  private readonly resetBtn: HTMLButtonElement;

  private touchUiVisible: boolean;
  private stickPointerId: number | null = null;
  private jumpPointerId: number | null = null;
  private slashPointerId: number | null = null;
  private dashPointerId: number | null = null;
  private transcribePointerId: number | null = null;

  private moveX = 0;
  private aimY = 0;
  private jumpHeld = false;
  private transcribeHeld = false;
  private queuedJumpPress = false;
  private queuedJumpRelease = false;
  private queuedSlashPress = false;
  private queuedDashPress = false;

  private readonly onResetCallback: () => void;

  constructor(container: HTMLElement, onReset: () => void) {
    this.onResetCallback = onReset;
    this.touchUiVisible = this.detectTouchOrNarrowViewport();

    this.root = document.createElement('div');
    this.root.className = 'lacuna-controls-root';

    // Top-right minimalist corner bar (Touch UI Toggle + Reset)
    const topBar = document.createElement('div');
    topBar.className = 'lacuna-top-bar';

    this.toggleBtn = document.createElement('button');
    this.toggleBtn.type = 'button';
    this.toggleBtn.className = 'lacuna-corner-btn';
    this.toggleBtn.setAttribute('aria-label', 'Toggle Touch Controls');
    this.toggleBtn.title = 'Toggle Touch Controls';
    this.toggleBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="4"/><path d="M7 12h4M9 10v4M15.5 11h.01M18 13h.01"/></svg><span>Touch UI</span>`;

    this.resetBtn = document.createElement('button');
    this.resetBtn.type = 'button';
    this.resetBtn.className = 'lacuna-corner-btn';
    this.resetBtn.setAttribute('aria-label', 'Reset Position (R)');
    this.resetBtn.title = 'Reset Arena (R)';
    this.resetBtn.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg><span>Reset (R)</span>`;

    topBar.append(this.toggleBtn, this.resetBtn);
    this.root.appendChild(topBar);

    // Multi-touch gameplay layer
    this.touchLayer = document.createElement('div');
    this.touchLayer.className = 'lacuna-touch-layer';

    // Left 8-Way Virtual Thumbstick
    const stickZone = document.createElement('div');
    stickZone.className = 'lacuna-stick-zone';

    this.stickBase = document.createElement('div');
    this.stickBase.className = 'lacuna-stick-base';

    const makeArrow = (cls: string, glyph: string): HTMLSpanElement => {
      const span = document.createElement('span');
      span.className = `lacuna-stick-dir ${cls}`;
      span.textContent = glyph;
      this.stickBase.appendChild(span);
      return span;
    };

    this.dirIndicators = {
      up: makeArrow('dir-up', '▲'),
      down: makeArrow('dir-down', '▼'),
      left: makeArrow('dir-left', '◀'),
      right: makeArrow('dir-right', '▶'),
    };

    this.stickKnob = document.createElement('div');
    this.stickKnob.className = 'lacuna-stick-knob';
    this.stickBase.appendChild(this.stickKnob);
    stickZone.appendChild(this.stickBase);

    // Right Ergonomic Action Cluster (JUMP, SLASH, DASH, TRANSCRIBE)
    const actionCluster = document.createElement('div');
    actionCluster.className = 'lacuna-action-cluster';

    this.transcribeBtn = this.createActionButton('HEAL', 'lacuna-btn-transcribe', 'A');
    this.dashBtn = this.createActionButton('DASH', 'lacuna-btn-dash', 'C');
    this.slashBtn = this.createActionButton('SLASH', 'lacuna-btn-slash', 'X');
    this.jumpBtn = this.createActionButton('JUMP', 'lacuna-btn-jump', 'Z');

    actionCluster.append(this.transcribeBtn, this.dashBtn, this.slashBtn, this.jumpBtn);

    this.touchLayer.append(stickZone, actionCluster);
    this.root.appendChild(this.touchLayer);
    container.appendChild(this.root);

    this.syncVisibility();
    this.bindEvents(stickZone);
  }

  private createActionButton(
    label: string,
    extraClass: string,
    subHint: string
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `lacuna-action-btn ${extraClass}`;
    btn.innerHTML = `<span class="btn-label">${label}</span><span class="btn-hint">${subHint}</span>`;
    return btn;
  }

  private detectTouchOrNarrowViewport(): boolean {
    const coarse =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    const hasTouch = (navigator.maxTouchPoints ?? 0) > 0;
    return coarse || hasTouch || window.innerWidth <= 900;
  }

  public isTouchUiVisible(): boolean {
    return this.touchUiVisible;
  }

  public setTouchUiVisible(visible: boolean): void {
    this.touchUiVisible = visible;
    if (!visible) {
      this.releaseAllPointers();
    }
    this.syncVisibility();
  }

  private syncVisibility(): void {
    this.touchLayer.style.display = this.touchUiVisible ? 'flex' : 'none';
    this.toggleBtn.classList.toggle('is-active', this.touchUiVisible);
  }

  private bindEvents(stickZone: HTMLDivElement): void {
    this.toggleBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.setTouchUiVisible(!this.touchUiVisible);
    });

    this.resetBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onResetCallback();
    });

    // Stick pointer isolation
    stickZone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.stickPointerId !== null) return;
      this.stickPointerId = e.pointerId;
      this.safeSetCapture(stickZone, e.pointerId);
      this.updateStickFromEvent(e);
    });

    stickZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointerId) return;
      e.preventDefault();
      this.updateStickFromEvent(e);
    });

    const releaseStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointerId) return;
      e.preventDefault();
      this.stickPointerId = null;
      this.resetStick();
    };
    stickZone.addEventListener('pointerup', releaseStick);
    stickZone.addEventListener('pointercancel', releaseStick);

    // JUMP button
    this.jumpBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.jumpPointerId !== null) return;
      this.jumpPointerId = e.pointerId;
      this.safeSetCapture(this.jumpBtn, e.pointerId);
      this.jumpHeld = true;
      this.queuedJumpPress = true;
      this.jumpBtn.classList.add('is-pressed');
    });

    const releaseJump = (e: PointerEvent) => {
      if (e.pointerId !== this.jumpPointerId) return;
      e.preventDefault();
      this.jumpPointerId = null;
      if (this.jumpHeld) {
        this.jumpHeld = false;
        this.queuedJumpRelease = true;
      }
      this.jumpBtn.classList.remove('is-pressed');
    };
    this.jumpBtn.addEventListener('pointerup', releaseJump);
    this.jumpBtn.addEventListener('pointercancel', releaseJump);

    // SLASH button
    this.slashBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.slashPointerId !== null) return;
      this.slashPointerId = e.pointerId;
      this.safeSetCapture(this.slashBtn, e.pointerId);
      this.queuedSlashPress = true;
      this.slashBtn.classList.add('is-pressed');
    });

    const releaseSlash = (e: PointerEvent) => {
      if (e.pointerId !== this.slashPointerId) return;
      e.preventDefault();
      this.slashPointerId = null;
      this.slashBtn.classList.remove('is-pressed');
    };
    this.slashBtn.addEventListener('pointerup', releaseSlash);
    this.slashBtn.addEventListener('pointercancel', releaseSlash);

    // DASH button
    this.dashBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.dashPointerId !== null) return;
      this.dashPointerId = e.pointerId;
      this.safeSetCapture(this.dashBtn, e.pointerId);
      this.queuedDashPress = true;
      this.dashBtn.classList.add('is-pressed');
    });

    const releaseDash = (e: PointerEvent) => {
      if (e.pointerId !== this.dashPointerId) return;
      e.preventDefault();
      this.dashPointerId = null;
      this.dashBtn.classList.remove('is-pressed');
    };
    this.dashBtn.addEventListener('pointerup', releaseDash);
    this.dashBtn.addEventListener('pointercancel', releaseDash);

    // TRANSCRIBE (HEAL / A) hold button
    this.transcribeBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.transcribePointerId !== null) return;
      this.transcribePointerId = e.pointerId;
      this.safeSetCapture(this.transcribeBtn, e.pointerId);
      this.transcribeHeld = true;
      this.transcribeBtn.classList.add('is-pressed');
    });

    const releaseTranscribe = (e: PointerEvent) => {
      if (e.pointerId !== this.transcribePointerId) return;
      e.preventDefault();
      this.transcribePointerId = null;
      this.transcribeHeld = false;
      this.transcribeBtn.classList.remove('is-pressed');
    };
    this.transcribeBtn.addEventListener('pointerup', releaseTranscribe);
    this.transcribeBtn.addEventListener('pointercancel', releaseTranscribe);
  }

  private safeSetCapture(el: Element, pointerId: number): void {
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // Ignore if synthetic pointer cannot be captured
    }
  }

  private updateStickFromEvent(e: PointerEvent): void {
    const rect = this.stickBase.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const maxRadius = Math.max(rect.width * 0.44, 24);

    const rawDx = e.clientX - cx;
    const rawDy = e.clientY - cy;
    const dist = Math.hypot(rawDx, rawDy);

    const clamped = Math.min(dist, maxRadius);
    const angle = Math.atan2(rawDy, rawDx);
    const knobX = Math.cos(angle) * clamped;
    const knobY = Math.sin(angle) * clamped;
    this.stickKnob.style.transform = `translate3d(${knobX.toFixed(1)}px, ${knobY.toFixed(1)}px, 0)`;

    if (dist < maxRadius * STICK_DEADZONE) {
      this.moveX = 0;
      this.aimY = 0;
    } else {
      const absDx = Math.abs(rawDx);
      const absDy = Math.abs(rawDy);

      if (absDy > absDx * TAN_VERTICAL_THRESHOLD) {
        this.aimY = rawDy < 0 ? 1 : -1;
      } else {
        this.aimY = 0;
      }

      if (absDx > maxRadius * 0.20 && absDx > absDy * 0.25) {
        this.moveX = rawDx > 0 ? 1 : -1;
      } else {
        this.moveX = 0;
      }
    }

    this.syncStickIndicators();
  }

  private resetStick(): void {
    this.moveX = 0;
    this.aimY = 0;
    this.stickKnob.style.transform = 'translate3d(0px, 0px, 0)';
    this.syncStickIndicators();
  }

  private syncStickIndicators(): void {
    this.dirIndicators.up.classList.toggle('is-lit', this.aimY > 0);
    this.dirIndicators.down.classList.toggle('is-lit', this.aimY < 0);
    this.dirIndicators.left.classList.toggle('is-lit', this.moveX < 0);
    this.dirIndicators.right.classList.toggle('is-lit', this.moveX > 0);
  }

  private releaseAllPointers(): void {
    this.stickPointerId = null;
    this.jumpPointerId = null;
    this.slashPointerId = null;
    this.dashPointerId = null;
    this.transcribePointerId = null;
    this.jumpHeld = false;
    this.transcribeHeld = false;
    this.jumpBtn.classList.remove('is-pressed');
    this.slashBtn.classList.remove('is-pressed');
    this.dashBtn.classList.remove('is-pressed');
    this.transcribeBtn.classList.remove('is-pressed');
    this.resetStick();
  }

  public consumeSnapshot(): TouchInputSnapshot {
    const snap: TouchInputSnapshot = {
      moveX: this.moveX,
      aimY: this.aimY,
      jumpHeld: this.jumpHeld,
      jumpJustPressed: this.queuedJumpPress,
      jumpJustReleased: this.queuedJumpRelease,
      slashJustPressed: this.queuedSlashPress,
      dashJustPressed: this.queuedDashPress,
      transcribeHeld: this.transcribeHeld,
    };

    this.queuedJumpPress = false;
    this.queuedJumpRelease = false;
    this.queuedSlashPress = false;
    this.queuedDashPress = false;
    return snap;
  }
}
