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
  PLAYER_SPAWN_X,
  PLAYER_SPAWN_Y,
} from './constants';
import { MobileControls } from './MobileControls';
import { PhysicsWorld } from './PhysicsWorld';
import { PlayerController } from './PlayerController';
import { PlayerVisuals } from './PlayerVisuals';
import { TestArena } from './TestArena';

function createHud(): {
  update: (
    x: number,
    y: number,
    airDashReady: boolean,
    pogoCount: number,
    dummyHits: number
  ) => void;
} {
  const hud = document.createElement('div');
  hud.className = 'lacuna-hud';

  hud.innerHTML = `
    <div class="lacuna-title-card">
      <span class="lacuna-title">LACUNA</span>
      <span class="lacuna-subtitle">The Living Erratum · 120Hz Sandbox</span>
    </div>
    <div class="lacuna-telemetry">
      <div class="lacuna-pill">
        <span class="lacuna-dot" id="hud-dash-dot"></span>
        <span id="hud-dash-label">INK DASH</span>
      </div>
      <div class="lacuna-pill" id="hud-pos">X -12.0 · Y 0.0</div>
      <div class="lacuna-pill" id="hud-pogo">POGO 0</div>
      <div class="lacuna-pill" id="hud-dummy">HITS 0</div>
    </div>
    <div class="lacuna-keys-hint">
      Move: A/D or ←/→ · Aim: W/S or ↑/↓ · Jump: Space/Z · Slash: X/J · Dash: C/Shift · Reset: R
    </div>
  `;

  document.body.appendChild(hud);

  const dashDot = hud.querySelector('#hud-dash-dot') as HTMLSpanElement;
  const posEl = hud.querySelector('#hud-pos') as HTMLDivElement;
  const pogoEl = hud.querySelector('#hud-pogo') as HTMLDivElement;
  const dummyEl = hud.querySelector('#hud-dummy') as HTMLDivElement;

  let prevPos = '';
  let prevPogo = -1;
  let prevDummy = -1;
  let prevDashReady = true;

  return {
    update(x, y, airDashReady, pogoCount, dummyHits) {
      if (airDashReady !== prevDashReady) {
        prevDashReady = airDashReady;
        dashDot.classList.toggle('is-spent', !airDashReady);
      }
      const nextPos = `X ${x.toFixed(1)} · Y ${y.toFixed(1)}`;
      if (nextPos !== prevPos) {
        prevPos = nextPos;
        posEl.textContent = nextPos;
      }
      if (pogoCount !== prevPogo) {
        prevPogo = pogoCount;
        pogoEl.textContent = `POGO ${pogoCount}`;
      }
      if (dummyHits !== prevDummy) {
        prevDummy = dummyHits;
        dummyEl.textContent = `HITS ${dummyHits}`;
      }
    },
  };
}

function main(): void {
  const container = document.getElementById('app') ?? document.body;

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(
    CAMERA_FOV,
    window.innerWidth / window.innerHeight,
    0.1,
    120
  );

  // Physics, Arena, Character Visuals, Controller, and Mobile Multi-Touch Overlay
  const physics = new PhysicsWorld();
  const arena = new TestArena(scene, physics);
  const visuals = new PlayerVisuals(scene);

  // Camera rig state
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
      // Pull Z slightly back on portrait phones so chasms & pogo lanterns remain cleanly framed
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
    controller.updateFrame(frameDt, touchSnapshot, arena.getCombatTargets());

    // Keep arena animations crisp unless inside 45ms hitstop freeze
    if (controller.hitstopTimer <= 0) {
      arena.update(frameDt);
    }

    // Smooth damped 2.5D camera with facing look-ahead & directional hit shake
    const targetLookAhead = controller.facing * CAMERA_LOOK_AHEAD_X;
    lookAheadX = THREE.MathUtils.lerp(
      lookAheadX,
      targetLookAhead,
      1 - Math.exp(-4.5 * frameDt)
    );

    const desiredX = THREE.MathUtils.clamp(
      controller.state.x + lookAheadX,
      -13.5,
      19.5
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

    const tel = controller.getTelemetry();
    hud.update(
      tel.x,
      tel.y,
      tel.airDashReady,
      tel.pogoCount,
      arena.getDummyHitCount()
    );

    renderer.render(scene, camera);
  };

  requestAnimationFrame(animate);
}

main();
