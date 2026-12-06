import './style.css';
import * as THREE from 'three';
import {
  CAMERA_FOV,
  CAMERA_LOOK_AHEAD_X,
  CAMERA_SHAKE_DECAY,
  CAMERA_SHAKE_HIT_INTENSITY,
  CAMERA_SMOOTH_X,
  CAMERA_SMOOTH_Y,
  CAMERA_Y_OFFSET,
  CAMERA_Z,
  HITS_PER_INK_PIP,
  MAX_INK_PIPS,
  PLAYER_MAX_LINES,
  PLAYER_SPAWN_X,
  PLAYER_SPAWN_Y,
} from './constants';
import {
  CameraPresetName,
  CharacterInspector,
  InspectorAnimState,
} from './CharacterInspector';
import { MobileControls } from './MobileControls';
import { PhysicsWorld } from './PhysicsWorld';
import { PlayerController, PlayerHudTelemetry } from './PlayerController';
import { PlayerVisuals } from './PlayerVisuals';
import { TestArena } from './TestArena';

function launchCloseUpInspector(): void {
  const container = document.getElementById('app') ?? document.body;

  const ui = document.createElement('div');
  ui.className = 'inspector-ui';
  ui.innerHTML = `
    <div class="inspector-header">
      <div class="lacuna-title-card">
        <span class="lacuna-title">LACUNA</span>
        <span class="lacuna-subtitle">Modular Rig &amp; Cloak Inspection Mode</span>
      </div>
      <div class="inspector-status" id="insp-status">Initializing...</div>
    </div>

    <div class="inspector-top-right">
      <a class="lacuna-corner-btn" href="?mode=sandbox" title="Open 2.5D Platforming &amp; Combat Sandbox">2.5D Sandbox</a>
    </div>

    <div class="inspector-panel">
      <div class="inspector-section">
        <span class="inspector-label">ANIMATION</span>
        <div class="inspector-btn-row" id="insp-anim-row">
          <button type="button" class="insp-btn is-active" data-anim="idle">Idle (1)</button>
          <button type="button" class="insp-btn" data-anim="walk">Walk (2)</button>
          <button type="button" class="insp-btn" data-anim="dash">Dash (3)</button>
          <button type="button" class="insp-btn" data-anim="slash">Slash (4)</button>
        </div>
      </div>

      <div class="inspector-section">
        <span class="inspector-label">CAMERA</span>
        <div class="inspector-btn-row" id="insp-cam-row">
          <button type="button" class="insp-btn is-active" data-cam="closeup">Knees-Head</button>
          <button type="button" class="insp-btn" data-cam="full">Full Body</button>
          <button type="button" class="insp-btn" data-cam="mask">Mask</button>
          <button type="button" class="insp-btn" data-cam="stylus">Stylus Grip</button>
          <button type="button" class="insp-btn" data-cam="cloak">Cloak Back</button>
        </div>
      </div>

      <div class="inspector-section inspector-sliders">
        <label class="insp-slider-label">
          <span>WIND</span>
          <input id="insp-wind" type="range" min="0" max="2.5" step="0.05" value="1.0" />
          <span id="insp-wind-val">1.0x</span>
        </label>
        <label class="insp-toggle-label">
          <input id="insp-float" type="checkbox" checked />
          <span>Law 2 Levitation</span>
        </label>
      </div>

      <div class="inspector-hint">
        Drag: Orbit 360° · Scroll/Pinch: Zoom · Right-Drag: Pan · R: Reset Close-up
      </div>
    </div>
  `;

  document.body.appendChild(ui);

  const statusEl = ui.querySelector('#insp-status') as HTMLDivElement;
  const inspector = new CharacterInspector(container, (msg) => {
    statusEl.textContent = msg;
  });

  const animButtons = Array.from(
    ui.querySelectorAll('#insp-anim-row .insp-btn')
  ) as HTMLButtonElement[];
  const camButtons = Array.from(
    ui.querySelectorAll('#insp-cam-row .insp-btn')
  ) as HTMLButtonElement[];

  const syncAnimActive = (state: InspectorAnimState) => {
    for (const btn of animButtons) {
      btn.classList.toggle('is-active', btn.dataset.anim === state);
    }
  };

  for (const btn of animButtons) {
    btn.addEventListener('click', () => {
      const state = btn.dataset.anim as InspectorAnimState;
      inspector.setAnimationState(state);
      syncAnimActive(state);
    });
  }

  for (const btn of camButtons) {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.cam as CameraPresetName;
      inspector.setCameraPreset(preset);
      for (const b of camButtons) b.classList.toggle('is-active', b === btn);
    });
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Digit1') syncAnimActive('idle');
    else if (e.code === 'Digit2') syncAnimActive('walk');
    else if (e.code === 'Digit3') syncAnimActive('dash');
    else if (e.code === 'Digit4') syncAnimActive('slash');
    else if (e.code === 'KeyR') {
      for (const b of camButtons) {
        b.classList.toggle('is-active', b.dataset.cam === 'closeup');
      }
    }
  });

  const windInput = ui.querySelector('#insp-wind') as HTMLInputElement;
  const windVal = ui.querySelector('#insp-wind-val') as HTMLSpanElement;
  windInput.addEventListener('input', () => {
    const val = parseFloat(windInput.value);
    inspector.setWindMultiplier(val);
    windVal.textContent = `${val.toFixed(1)}x`;
  });

  const floatCheck = ui.querySelector('#insp-float') as HTMLInputElement;
  floatCheck.addEventListener('change', () => {
    inspector.setLevitationEnabled(floatCheck.checked);
  });
}

function createHud(): {
  update: (tel: PlayerHudTelemetry, arenaHits: number) => void;
} {
  const hud = document.createElement('div');
  hud.className = 'lacuna-hud';

  let linesHtml = '';
  for (let i = 0; i < PLAYER_MAX_LINES; i++) {
    linesHtml += `<span class="lacuna-line-bar" data-line="${i}"></span>`;
  }

  let pipsHtml = '';
  for (let i = 0; i < MAX_INK_PIPS; i++) {
    pipsHtml += `<span class="lacuna-ink-pip" data-pip="${i}"><span class="lacuna-ink-pip-fill"></span></span>`;
  }

  hud.innerHTML = `
    <div class="lacuna-title-card">
      <span class="lacuna-title">LACUNA</span>
      <span class="lacuna-subtitle">The Living Erratum · Weeping Cistern</span>
    </div>
    <div class="lacuna-vitals-row">
      <div class="lacuna-lines-group" title="Lines (HP)">
        <span class="lacuna-vital-label">LINES</span>
        ${linesHtml}
      </div>
      <div class="lacuna-ink-group" title="Ink Pips (9 hits = 3 Pips)">
        <span class="lacuna-vital-label">INK</span>
        ${pipsHtml}
      </div>
    </div>
    <div class="lacuna-telemetry">
      <div class="lacuna-pill">
        <span class="lacuna-dot" id="hud-dash-dot"></span>
        <span>DASH</span>
      </div>
      <div class="lacuna-pill" id="hud-hits">HITS 0</div>
      <div class="lacuna-pill" id="hud-pogo">POGO 0</div>
      <div class="lacuna-pill" id="hud-pos">X -11.0 · Y 0.0</div>
      <div class="lacuna-pill is-transcribe-alert" id="hud-torn" style="display:none">TORN LINE · HOLD A</div>
      <a class="lacuna-pill" style="pointer-events:auto; text-decoration:none; color:#e5b84b;" href="./">Inspector</a>
    </div>
    <div class="lacuna-keys-hint">
      Move/Aim: ←/→/↑/↓ · Jump: Z/Space · Slash: X/J · Dash: C/Shift · Transcribe: A · Reset: R
    </div>
  `;

  document.body.appendChild(hud);

  const lineBars = Array.from(hud.querySelectorAll('.lacuna-line-bar')) as HTMLSpanElement[];
  const pipEls = Array.from(hud.querySelectorAll('.lacuna-ink-pip')) as HTMLSpanElement[];
  const pipFills = pipEls.map(
    (p) => p.querySelector('.lacuna-ink-pip-fill') as HTMLSpanElement
  );

  const dashDot = hud.querySelector('#hud-dash-dot') as HTMLSpanElement;
  const hitsEl = hud.querySelector('#hud-hits') as HTMLDivElement;
  const pogoEl = hud.querySelector('#hud-pogo') as HTMLDivElement;
  const posEl = hud.querySelector('#hud-pos') as HTMLDivElement;
  const tornEl = hud.querySelector('#hud-torn') as HTMLDivElement;

  let prevLines = -1;
  let prevInkCharge = -1;
  let prevDashReady = true;
  let prevHits = -1;
  let prevPogo = -1;
  let prevPos = '';
  let prevTornText = '';

  return {
    update(tel, arenaHits) {
      if (tel.lines !== prevLines) {
        prevLines = tel.lines;
        for (let i = 0; i < lineBars.length; i++) {
          lineBars[i].classList.toggle('is-lost', i >= tel.lines);
        }
      }

      if (tel.inkCharge !== prevInkCharge) {
        prevInkCharge = tel.inkCharge;
        for (let i = 0; i < pipEls.length; i++) {
          const pipProgress = Math.max(
            0,
            Math.min(1, (tel.inkCharge - i * HITS_PER_INK_PIP) / HITS_PER_INK_PIP)
          );
          pipFills[i].style.transform = `scaleY(${pipProgress.toFixed(2)})`;
          pipEls[i].classList.toggle('is-full', pipProgress >= 1);
        }
      }

      if (tel.airDashReady !== prevDashReady) {
        prevDashReady = tel.airDashReady;
        dashDot.classList.toggle('is-spent', !tel.airDashReady);
      }

      const displayHits = Math.max(tel.slashHits, arenaHits);
      if (displayHits !== prevHits) {
        prevHits = displayHits;
        hitsEl.textContent = `HITS ${displayHits}`;
      }

      if (tel.pogoCount !== prevPogo) {
        prevPogo = tel.pogoCount;
        pogoEl.textContent = `POGO ${tel.pogoCount}`;
      }

      const nextPos = `X ${tel.x.toFixed(1)} · Y ${tel.y.toFixed(1)}`;
      if (nextPos !== prevPos) {
        prevPos = nextPos;
        posEl.textContent = nextPos;
      }

      const nextTorn = !tel.tornLineActive
        ? ''
        : tel.transcribeProgress > 0.02
          ? `TRANSCRIBING ${Math.round(tel.transcribeProgress * 100)}%`
          : tel.inkPips > 0
            ? 'TORN LINE · HOLD A'
            : 'TORN LINE (NEED 1 INK PIP)';

      if (nextTorn !== prevTornText) {
        prevTornText = nextTorn;
        if (nextTorn) {
          tornEl.style.display = 'inline-flex';
          tornEl.textContent = nextTorn;
        } else {
          tornEl.style.display = 'none';
        }
      }
    },
  };
}

function launchSandbox(): void {
  const container = document.getElementById('app') ?? document.body;

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(
    CAMERA_FOV,
    window.innerWidth / window.innerHeight,
    0.1,
    120
  );

  const physics = new PhysicsWorld();
  const arena = new TestArena(scene, physics);
  const visuals = new PlayerVisuals(scene);

  let camX = PLAYER_SPAWN_X + CAMERA_LOOK_AHEAD_X;
  let camY = PLAYER_SPAWN_Y + CAMERA_Y_OFFSET;
  let lookAheadX = CAMERA_LOOK_AHEAD_X;
  let shakeIntensity = 0;
  let shakeBiasX = 0;
  let shakeBiasY = 0;

  const controller = new PlayerController(physics, visuals, {
    onImpactShake: (dirX, dirY, isPogo) => {
      shakeIntensity = isPogo
        ? CAMERA_SHAKE_HIT_INTENSITY * 1.15
        : CAMERA_SHAKE_HIT_INTENSITY;
      shakeBiasX = dirX * 0.55;
      shakeBiasY = dirY * 0.55;
    },
    onReset: () => {
      arena.resetTargets();
      lookAheadX = CAMERA_LOOK_AHEAD_X;
      camX = PLAYER_SPAWN_X + lookAheadX;
      camY = PLAYER_SPAWN_Y + CAMERA_Y_OFFSET;
      shakeIntensity = 0;
    },
  });

  controller.attachKeyboardListeners(window);

  const mobileControls = new MobileControls(document.body, () => {
    controller.reset();
  });

  const hud = createHud();

  const computeResponsiveCameraZ = (): number => {
    const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
    if (aspect < 1.0) {
      return CAMERA_Z * Math.min(1.58, 1.12 / Math.max(aspect, 0.45));
    }
    return CAMERA_Z;
  };

  let activeCameraZ = computeResponsiveCameraZ();
  camera.position.set(camX, camY, activeCameraZ);

  const handleResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(window.innerHeight, 1);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    activeCameraZ = computeResponsiveCameraZ();
  };

  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', handleResize);

  let prevTimeMs = performance.now();

  const animate = (nowMs: number): void => {
    requestAnimationFrame(animate);

    const frameDt = Math.min((nowMs - prevTimeMs) * 0.001, 0.05);
    prevTimeMs = nowMs;

    if (controller.consumeResetRequest()) {
      controller.reset();
    }

    const touchSnapshot = mobileControls.consumeSnapshot();
    controller.updateFrame(
      frameDt,
      touchSnapshot,
      arena.getCombatTargets(),
      arena.getActiveHazards()
    );

    if (controller.hitstopTimer <= 0) {
      arena.update(frameDt, controller.state.x, controller.state.y);
    }
    arena.syncTornLine(controller.getTornLineRenderState());

    const targetLookAhead = controller.facing * CAMERA_LOOK_AHEAD_X;
    lookAheadX = THREE.MathUtils.lerp(
      lookAheadX,
      targetLookAhead,
      1 - Math.exp(-4.5 * frameDt)
    );

    const desiredX = THREE.MathUtils.clamp(
      controller.state.x + lookAheadX,
      -11.5,
      20.5
    );
    const desiredY = Math.max(2.2, controller.state.y + CAMERA_Y_OFFSET);

    camX = THREE.MathUtils.lerp(camX, desiredX, 1 - Math.exp(-CAMERA_SMOOTH_X * frameDt));
    camY = THREE.MathUtils.lerp(camY, desiredY, 1 - Math.exp(-CAMERA_SMOOTH_Y * frameDt));

    let offsetX = 0;
    let offsetY = 0;
    if (shakeIntensity > 0.002) {
      offsetX = (Math.random() * 2 - 1 + shakeBiasX) * shakeIntensity;
      offsetY = (Math.random() * 2 - 1 + shakeBiasY) * shakeIntensity;
      shakeIntensity *= Math.exp(-CAMERA_SHAKE_DECAY * frameDt);
    } else {
      shakeIntensity = 0;
    }

    camera.position.set(camX + offsetX, camY + offsetY, activeCameraZ);
    camera.lookAt(camX + offsetX * 0.3, camY - 0.35 + offsetY * 0.3, 0);

    hud.update(controller.getTelemetry(), arena.getTotalHitCount());

    renderer.render(scene, camera);
  };

  requestAnimationFrame(animate);
}

const params = new URLSearchParams(window.location.search);
if (params.get('mode') === 'sandbox') {
  launchSandbox();
} else {
  launchCloseUpInspector();
}
