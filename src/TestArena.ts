import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import {
  ARENA_MAX_X,
  ARENA_MIN_X,
  PALETTE,
  POGO_LANTERN_1,
  POGO_LANTERN_2,
  TRAINING_DUMMY,
} from './constants';
import { AABB, PhysicsWorld } from './PhysicsWorld';
import { SlashDirection } from './PlayerVisuals';

export interface CombatTarget {
  id: string;
  aabb: AABB;
  isPogoable: boolean;
  centerX: number;
  centerY: number;
  onHit(slashDir: SlashDirection): void;
}

interface HangingPogoLantern extends CombatTarget {
  pivot: THREE.Group;
  cageMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  glowSprite: THREE.Mesh;
  glowMat: THREE.MeshBasicMaterial;
  angle: number;
  angularVel: number;
  flashTimer: number;
  phase: number;
}

interface TrainingDummyState extends CombatTarget {
  pivot: THREE.Group;
  bodyMaterials: THREE.MeshBasicMaterial[];
  baseColors: THREE.Color[];
  angle: number;
  angularVel: number;
  squash: number;
  flashTimer: number;
  hitCount: number;
}

interface InkSplashParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  scale: number;
}

function createRadialGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(
    size * 0.5,
    size * 0.5,
    2,
    size * 0.5,
    size * 0.5,
    size * 0.5
  );
  grad.addColorStop(0, 'rgba(255, 224, 150, 0.92)');
  grad.addColorStop(0.24, 'rgba(255, 170, 68, 0.62)');
  grad.addColorStop(0.58, 'rgba(232, 128, 32, 0.22)');
  grad.addColorStop(1, 'rgba(232, 128, 32, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

const FOREGROUND_STRUT_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FOREGROUND_STRUT_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uSoftness;
  varying vec2 vUv;
  void main() {
    // Soft out-of-focus bokeh blur along both side edges and tapered tips
    float edgeX = min(vUv.x, 1.0 - vUv.x);
    float edgeY = min(vUv.y, 1.0 - vUv.y);
    float alphaX = smoothstep(0.0, uSoftness, edgeX);
    float alphaY = smoothstep(0.0, 0.16, edgeY);
    float alpha = alphaX * alphaY * 0.82;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

/**
 * 2.5D Layered Misty Gothic Cistern Test Arena (X: -20 to +25).
 * Houses static swept-AABB geometry, wet reflective floor at Y=0,
 * multi-depth gothic architecture, hanging pogo lanterns, and the Combat Training Dummy.
 */
export class TestArena {
  private readonly targets: CombatTarget[] = [];
  private readonly pogoLanterns: HangingPogoLantern[] = [];
  private dummy!: TrainingDummyState;
  private readonly midLanternSwingers: { group: THREE.Group; phase: number }[] = [];

  // Ink splash burst particles for hit feedback
  private readonly splashCount = 80;
  private readonly splashes: InkSplashParticle[] = [];
  private readonly splashMesh: THREE.InstancedMesh;
  private readonly splashDummy = new THREE.Object3D();

  private readonly glowTexture: THREE.CanvasTexture;
  private elapsed = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly physics: PhysicsWorld
  ) {
    this.scene.background = new THREE.Color(PALETTE.MIST_BG);
    this.scene.fog = new THREE.FogExp2(PALETTE.MIST_BG, PALETTE.FOG_DENSITY);

    this.glowTexture = createRadialGlowTexture();

    this.setupLighting();
    this.buildFarBackground();
    this.buildMidground();
    this.buildPlayableArchitecture();
    this.buildWetFloor();
    this.buildPogoLanterns();
    this.buildTrainingDummy();
    this.buildForegroundStruts();

    // Initialize ink splash burst instanced mesh
    const splashGeo = new THREE.SphereGeometry(0.055, 6, 5);
    const splashMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_BLACK,
      fog: false,
    });
    this.splashMesh = new THREE.InstancedMesh(splashGeo, splashMat, this.splashCount);
    this.splashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.splashMesh.frustumCulled = false;
    for (let i = 0; i < this.splashCount; i++) {
      this.splashes.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 0.6,
        scale: 1,
      });
      this.splashDummy.position.set(0, -100, 0);
      this.splashDummy.scale.setScalar(0.0001);
      this.splashDummy.updateMatrix();
      this.splashMesh.setMatrixAt(i, this.splashDummy.matrix);
    }
    this.scene.add(this.splashMesh);
  }

  public getCombatTargets(): readonly CombatTarget[] {
    return this.targets;
  }

  public getDummyHitCount(): number {
    return this.dummy.hitCount;
  }

  public resetTargets(): void {
    this.dummy.hitCount = 0;
    this.dummy.angle = 0;
    this.dummy.angularVel = 0;
    this.dummy.squash = 1;
    this.dummy.flashTimer = 0;
    for (const l of this.pogoLanterns) {
      l.angle = 0;
      l.angularVel = 0;
      l.flashTimer = 0;
    }
    for (const p of this.splashes) {
      p.active = false;
    }
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight(0xeef1f5, 0x383d46, 1.35);
    this.scene.add(hemi);

    const keyDir = new THREE.DirectionalLight(0xffffff, 0.75);
    keyDir.position.set(-8, 18, 12);
    this.scene.add(keyDir);

    // Subtle warm amber point lights near midground lanterns & pogo zone
    const lightPositions = [
      [-10, 4.5, -4],
      [2, 5.0, -4.5],
      [12.75, 3.2, -1.5],
      [19.5, 4.2, -4],
    ];
    for (const [lx, ly, lz] of lightPositions) {
      const pLight = new THREE.PointLight(PALETTE.LANTERN_AMBER, 4.5, 14, 1.6);
      pLight.position.set(lx, ly, lz);
      this.scene.add(pLight);
    }
  }

  /**
   * Far Background (Z = -18 to -12): Towering gothic arches & cathedral spires in faint gray mist.
   */
  private buildFarBackground(): void {
    const farGroup = new THREE.Group();
    const farMat = new THREE.MeshBasicMaterial({
      color: PALETTE.FAR_ARCH_GRAY,
      transparent: true,
      opacity: 0.58,
      fog: true,
    });
    const spireMat = new THREE.MeshBasicMaterial({
      color: 0x777e86,
      transparent: true,
      opacity: 0.45,
      fog: true,
    });

    // Towering pointed gothic bays spanning across the arena
    for (let x = -28; x <= 32; x += 6.5) {
      const z = -15.5 + (Math.abs(x) % 2 === 0 ? -1.8 : 0.8);

      // Left & right arch piers
      const pierGeo = new THREE.BoxGeometry(0.95, 22, 1.2);
      const leftPier = new THREE.Mesh(pierGeo, farMat);
      leftPier.position.set(x - 2.6, 10, z);
      farGroup.add(leftPier);

      // Pointed Gothic Arch Crown
      const archShape = new THREE.Shape();
      archShape.moveTo(-3.2, 8.5);
      archShape.lineTo(-3.2, 17.5);
      archShape.lineTo(3.2, 17.5);
      archShape.lineTo(3.2, 8.5);
      archShape.lineTo(2.4, 8.5);
      archShape.quadraticCurveTo(2.3, 12.8, 0, 14.9);
      archShape.quadraticCurveTo(-2.3, 12.8, -2.4, 8.5);
      archShape.closePath();

      const archGeo = new THREE.ExtrudeGeometry(archShape, {
        depth: 0.9,
        bevelEnabled: false,
        curveSegments: 10,
      });
      const archMesh = new THREE.Mesh(archGeo, farMat);
      archMesh.position.set(x, 0, z - 0.45);
      farGroup.add(archMesh);

      // Distant cathedral spire behind every second bay
      if (Math.round(x) % 2 === 0) {
        const spireBase = new THREE.Mesh(
          new THREE.BoxGeometry(1.6, 14, 1.2),
          spireMat
        );
        spireBase.position.set(x + 1.5, 7, -18);
        const spireTip = new THREE.Mesh(
          new THREE.ConeGeometry(1.2, 9, 4),
          spireMat
        );
        spireTip.rotation.y = Math.PI * 0.25;
        spireTip.position.set(x + 1.5, 18.5, -18);
        farGroup.add(spireBase, spireTip);
      }
    }

    this.scene.add(farGroup);
  }

  /**
   * Midground (Z = -6 to -3): Weathered stone pillars & hanging amber lantern chains.
   */
  private buildMidground(): void {
    const midGroup = new THREE.Group();
    const stoneMat = new THREE.MeshStandardMaterial({
      color: PALETTE.MID_STONE_GRAY,
      roughness: 0.92,
      metalness: 0.08,
      fog: true,
    });
    const chainMat = new THREE.MeshBasicMaterial({
      color: 0x22252b,
      fog: true,
    });
    const amberCoreMat = new THREE.MeshBasicMaterial({
      color: PALETTE.LANTERN_AMBER,
      fog: false,
    });

    const pillarXs = [-16, -9.5, -2.5, 5.5, 12.5, 20.5];
    pillarXs.forEach((px, i) => {
      const pz = i % 2 === 0 ? -4.8 : -3.4;
      const col = new THREE.Mesh(new THREE.BoxGeometry(1.05, 16, 1.05), stoneMat);
      col.position.set(px, 8, pz);
      midGroup.add(col);

      // Carved stone plinth & capital
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.85, 1.45), stoneMat);
      base.position.set(px, 0.42, pz);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.65, 1.55), stoneMat);
      cap.position.set(px, 8.2, pz);
      midGroup.add(base, cap);
    });

    // Midground hanging lanterns with warm amber glow
    const lanternXs = [-13, -5, 2.2, 9.2, 16.2, 22.5];
    lanternXs.forEach((lx, i) => {
      const lz = i % 2 === 0 ? -3.6 : -5.2;
      const hangY = 4.2 + (i % 3) * 1.1;
      const chainLen = 13.5 - hangY;

      const pivot = new THREE.Group();
      pivot.position.set(lx, 13.5, lz);

      const chain = new THREE.Mesh(
        new THREE.CylinderGeometry(0.028, 0.028, chainLen, 5),
        chainMat
      );
      chain.position.y = -chainLen * 0.5;
      pivot.add(chain);

      const housing = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.14, 0.42, 6),
        chainMat
      );
      housing.position.y = -chainLen;
      pivot.add(housing);

      const bulb = new THREE.Mesh(
        new THREE.SphereGeometry(0.12, 8, 6),
        amberCoreMat
      );
      bulb.position.y = -chainLen;
      pivot.add(bulb);

      const glowMat = new THREE.MeshBasicMaterial({
        map: this.glowTexture,
        transparent: true,
        opacity: 0.78,
        blending: THREE.NormalBlending,
        depthWrite: false,
        fog: true,
      });
      const glowPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), glowMat);
      glowPlane.position.set(0, -chainLen, 0.1);
      pivot.add(glowPlane);

      midGroup.add(pivot);
      this.midLanternSwingers.push({ group: pivot, phase: i * 1.37 });
    });

    this.scene.add(midGroup);
  }

  /**
   * Playable Layer (Z = 0): Stark ink-black solid architectural platforms & test room layout.
   */
  private buildPlayableArchitecture(): void {
    const platMat = new THREE.MeshBasicMaterial({
      color: PALETTE.PLATFORM_INK,
      fog: false,
    });
    const rimMat = new THREE.MeshBasicMaterial({
      color: PALETTE.PLATFORM_RIM,
      fog: false,
    });

    const addSolidPlatform = (
      id: string,
      minX: number,
      minY: number,
      maxX: number,
      maxY: number,
      label?: string,
      withSupportColumn = false
    ) => {
      this.physics.addRect(id, minX, minY, maxX, maxY, label);

      const w = maxX - minX;
      const h = maxY - minY;
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;

      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, 1.35), platMat);
      mesh.position.set(cx, cy, 0);
      this.scene.add(mesh);

      // Subtle architectural top cornice rim so platform edges stay razor-readable
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.075, 1.44), rimMat);
      cornice.position.set(cx, maxY - 0.037, 0);
      this.scene.add(cornice);

      if (withSupportColumn) {
        const colH = minY;
        const colMat = new THREE.MeshBasicMaterial({ color: 0x16181f, fog: true });
        const support = new THREE.Mesh(
          new THREE.BoxGeometry(0.55, colH, 0.6),
          colMat
        );
        support.position.set(cx, colH * 0.5, -0.55);
        this.scene.add(support);
      }
    };

    // 1. Main Floor at Y = 0 and boundary walls at X = -20 and X = +25
    this.physics.addRect('main-floor', ARENA_MIN_X - 2, -2.5, ARENA_MAX_X + 2, 0, 'Main Floor');
    addSolidPlatform('wall-left', ARENA_MIN_X - 2.5, 0, ARENA_MIN_X, 16, 'Left Wall');
    addSolidPlatform('wall-right', ARENA_MAX_X, 0, ARENA_MAX_X + 2.5, 16, 'Right Wall');

    // 2. Low platform at Y = 1.5, X = -6 (tests short tap-jump)
    addSolidPlatform('low-platform', -7.6, 0, -4.4, 1.5, 'Low Platform');

    // 3. High platform at Y = 3.0, X = -1 (tests full hold-jump apex)
    addSolidPlatform('high-platform', -2.4, 2.6, 0.4, 3.0, 'High Platform', true);

    // 4. 5.0-unit wide chasm between X = 3 and X = 8 at Y = 2.0 (tests Jump + Ink Dash)
    addSolidPlatform('chasm-left', 1.35, 0, 3.0, 2.0, 'Chasm Left Ledge');
    addSolidPlatform('chasm-right', 8.0, 0, 10.0, 2.0, 'Chasm Right Ledge');

    // Optional upper reward perch at X = 16.8..20.4, Y = 4.6 after chain-pogoing Lanterns 1 & 2
    addSolidPlatform('pogo-perch', 16.8, 4.25, 20.4, 4.6, 'Upper Pogo Perch', true);

    // Subtle distance tick markers along chasm & floor cornice
    const markerMat = new THREE.MeshBasicMaterial({ color: 0x262b36, fog: false });
    for (let mx = ARENA_MIN_X + 2; mx < ARENA_MAX_X; mx += 5) {
      const mark = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 1.4), markerMat);
      mark.position.set(mx, 0.005, 0.55);
      this.scene.add(mark);
    }
  }

  /**
   * Wet reflective floor at Y = 0 using low-res planar Reflector + dark ink water glaze.
   */
  private buildWetFloor(): void {
    const floorWidth = ARENA_MAX_X - ARENA_MIN_X + 8;
    const floorDepth = 18;
    const centerX = (ARENA_MIN_X + ARENA_MAX_X) * 0.5;

    const reflectorGeo = new THREE.PlaneGeometry(floorWidth, floorDepth);
    const reflector = new Reflector(reflectorGeo, {
      clipBias: 0.003,
      textureWidth: 512,
      textureHeight: 256,
      color: 0x454a52,
    });
    reflector.rotation.x = -Math.PI * 0.5;
    reflector.position.set(centerX, -0.006, -4.5);
    this.scene.add(reflector);

    // Dark wet ink stone surface glaze directly at Y = 0
    const glazeMat = new THREE.MeshStandardMaterial({
      color: 0x07080b,
      transparent: true,
      opacity: 0.72,
      roughness: 0.12,
      metalness: 0.25,
      fog: false,
    });
    const glaze = new THREE.Mesh(new THREE.PlaneGeometry(floorWidth, floorDepth), glazeMat);
    glaze.rotation.x = -Math.PI * 0.5;
    glaze.position.set(centerX, -0.001, -4.5);
    this.scene.add(glaze);

    // Crisp foreground floor cornice along Z = +0.72
    const edgeLip = new THREE.Mesh(
      new THREE.BoxGeometry(floorWidth, 0.22, 0.28),
      new THREE.MeshBasicMaterial({ color: 0x161922, fog: false })
    );
    edgeLip.position.set(centerX, -0.11, 0.74);
    this.scene.add(edgeLip);

    // Deep subterranean ink-stone foundation beneath Y = 0 so portrait & desktop viewports remain grounded
    const foundationWall = new THREE.Mesh(
      new THREE.PlaneGeometry(floorWidth + 12, 22),
      new THREE.MeshBasicMaterial({ color: PALETTE.INK_BLACK, fog: false })
    );
    foundationWall.position.set(centerX, -11.0, 0.65);
    this.scene.add(foundationWall);

    // Subtle gothic subterranean recessed pilasters below Y = 0
    const pilasterMat = new THREE.MeshBasicMaterial({ color: 0x11131a, fog: false });
    for (let px = ARENA_MIN_X - 4; px <= ARENA_MAX_X + 4; px += 4.5) {
      const pilaster = new THREE.Mesh(new THREE.BoxGeometry(0.65, 16, 0.18), pilasterMat);
      pilaster.position.set(px, -8.2, 0.72);
      this.scene.add(pilaster);
    }
  }

  /**
   * Two suspended Pogo Lanterns at (11, 2.5) and (14.5, 3.5) for chain-pogoing.
   */
  private buildPogoLanterns(): void {
    const configs = [POGO_LANTERN_1, POGO_LANTERN_2];
    const chainMat = new THREE.MeshBasicMaterial({ color: PALETTE.INK_BLACK, fog: false });

    for (let i = 0; i < configs.length; i++) {
      const cfg = configs[i];
      const anchorY = 14.0;
      const chainLen = anchorY - cfg.y;

      const pivot = new THREE.Group();
      pivot.position.set(cfg.x, anchorY, 0);

      // Hanging chain
      const chain = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, chainLen, 6),
        chainMat
      );
      chain.position.y = -chainLen * 0.5;
      pivot.add(chain);

      // Ornate wrought-iron cage
      const cageMat = new THREE.MeshBasicMaterial({
        color: PALETTE.INK_BLACK,
        fog: false,
      });
      const lanternBody = new THREE.Group();
      lanternBody.position.y = -chainLen;

      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.34, 6), cageMat);
      cap.position.y = 0.34;
      const bottom = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.28, 6), cageMat);
      bottom.rotation.x = Math.PI;
      bottom.position.y = -0.34;

      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.045, 6, 16), cageMat);
      lanternBody.add(cap, bottom, ring);

      // Glowing amber pogo core
      const coreMat = new THREE.MeshBasicMaterial({
        color: PALETTE.LANTERN_AMBER,
        fog: false,
      });
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 1), coreMat);
      lanternBody.add(core);

      const glowMat = new THREE.MeshBasicMaterial({
        map: this.glowTexture,
        transparent: true,
        opacity: 0.90,
        blending: THREE.NormalBlending,
        depthWrite: false,
        fog: false,
      });
      const glowSprite = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 2.35), glowMat);
      glowSprite.position.z = -0.05;
      lanternBody.add(glowSprite);

      pivot.add(lanternBody);
      this.scene.add(pivot);

      const lanternState: HangingPogoLantern = {
        id: cfg.id,
        centerX: cfg.x,
        centerY: cfg.y,
        aabb: {
          minX: cfg.x - cfg.radius,
          maxX: cfg.x + cfg.radius,
          minY: cfg.y - cfg.radius,
          maxY: cfg.y + cfg.radius,
        },
        isPogoable: true,
        pivot,
        cageMat,
        coreMat,
        glowSprite,
        glowMat,
        angle: 0,
        angularVel: 0,
        flashTimer: 0,
        phase: i * 1.9,
        onHit: (slashDir: SlashDirection) => {
          lanternState.flashTimer = 0.16;
          if (slashDir === 'right') lanternState.angularVel += 0.85;
          else if (slashDir === 'left') lanternState.angularVel -= 0.85;
          else lanternState.angularVel += (Math.random() - 0.5) * 0.45;
          this.spawnHitBurst(cfg.x, cfg.y, slashDir, 12);
        },
      };

      this.pogoLanterns.push(lanternState);
      this.targets.push(lanternState);
    }
  }

  /**
   * Combat Training Dummy at X = 18, Y = 0: flashes white, recoils, and bursts black ink.
   */
  private buildTrainingDummy(): void {
    const { id, x, y, width, height } = TRAINING_DUMMY;
    const baseGroup = new THREE.Group();
    baseGroup.position.set(x, y, 0);

    const postMat = new THREE.MeshBasicMaterial({ color: PALETTE.INK_BLACK, fog: false });
    const wrapMat = new THREE.MeshBasicMaterial({ color: 0x181c28, fog: false });
    const maskMat = new THREE.MeshBasicMaterial({ color: PALETTE.PORCELAIN, fog: false });
    const scarMat = new THREE.MeshBasicMaterial({ color: PALETTE.GOLD_CRACK, fog: false });

    // Ground iron plinth
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.16, 8), postMat);
    plinth.position.y = 0.08;
    baseGroup.add(plinth);

    // Spring-pivoted torso assembly
    const pivot = new THREE.Group();
    pivot.position.y = 0.16;

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 1.55, 7), postMat);
    pole.position.y = 0.77;
    pivot.add(pole);

    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.12, 0.14), postMat);
    crossbar.position.y = 1.12;
    pivot.add(crossbar);

    const sackTorso = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.30, 0.78, 10),
      wrapMat
    );
    sackTorso.position.y = 0.92;
    pivot.add(sackTorso);

    // Target head mask
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), maskMat);
    head.scale.set(0.92, 1.1, 0.85);
    head.position.y = 1.48;
    pivot.add(head);

    // Painted golden target sigil on chest
    const sigil = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 6, 14), scarMat);
    sigil.position.set(0, 0.96, 0.25);
    pivot.add(sigil);

    baseGroup.add(pivot);
    this.scene.add(baseGroup);

    const bodyMaterials = [postMat, wrapMat, maskMat, scarMat];
    const baseColors = bodyMaterials.map((m) => m.color.clone());

    this.dummy = {
      id,
      centerX: x,
      centerY: y + height * 0.5,
      aabb: {
        minX: x - width * 0.5,
        maxX: x + width * 0.5,
        minY: y,
        maxY: y + height,
      },
      isPogoable: true,
      pivot,
      bodyMaterials,
      baseColors,
      angle: 0,
      angularVel: 0,
      squash: 1,
      flashTimer: 0,
      hitCount: 0,
      onHit: (slashDir: SlashDirection) => {
        this.dummy.hitCount++;
        this.dummy.flashTimer = 0.13;
        this.dummy.squash = slashDir === 'down' ? 0.76 : 1.16;
        if (slashDir === 'right') {
          this.dummy.angularVel = -7.5;
        } else if (slashDir === 'left') {
          this.dummy.angularVel = 7.5;
        } else if (slashDir === 'up') {
          this.dummy.angularVel = (Math.random() > 0.5 ? 1 : -1) * 4.2;
        } else {
          this.dummy.angularVel = (Math.random() > 0.5 ? 1 : -1) * 3.0;
        }
        this.spawnHitBurst(x, y + 1.0, slashDir, 20);
      },
    };

    this.targets.push(this.dummy);
  }

  /**
   * Foreground Parallax (Z = +4.5): Out-of-focus dark silhouettes of giant spider-like struts.
   */
  private buildForegroundStruts(): void {
    const fgGroup = new THREE.Group();
    const makeStrutMat = () =>
      new THREE.ShaderMaterial({
        vertexShader: FOREGROUND_STRUT_VERTEX,
        fragmentShader: FOREGROUND_STRUT_FRAGMENT,
        uniforms: {
          uColor: { value: new THREE.Color(0x040406) },
          uSoftness: { value: 0.34 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });

    const strutSpecs = [
      // Left and right outer vertical-angled framing pillars extending full height
      { x: -19.2, y: 3.0, w: 2.3, h: 24, rotZ: -0.11 },
      { x: -12.8, y: 10.2, w: 1.35, h: 9.5, rotZ: 0.48 },
      { x: -1.8, y: 11.4, w: 1.25, h: 8.5, rotZ: -0.44 },
      { x: 6.4, y: 11.5, w: 1.3, h: 8.5, rotZ: 0.42 },
      { x: 16.5, y: 11.2, w: 1.35, h: 9.0, rotZ: -0.40 },
      { x: 24.8, y: 3.0, w: 2.5, h: 24, rotZ: 0.12 },
    ];

    for (const s of strutSpecs) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), makeStrutMat());
      mesh.position.set(s.x, s.y, 4.5);
      mesh.rotation.z = s.rotZ;
      fgGroup.add(mesh);

      // Secondary upper spider-joint cross rib near the ceiling canopy
      const rib = new THREE.Mesh(
        new THREE.PlaneGeometry(s.w * 0.62, s.h * 0.55),
        makeStrutMat()
      );
      rib.position.set(s.x + (s.rotZ > 0 ? -1.8 : 1.8), Math.max(8.5, s.y + 1.4), 4.65);
      rib.rotation.z = s.rotZ * -1.25;
      fgGroup.add(rib);
    }

    this.scene.add(fgGroup);
  }

  private spawnHitBurst(
    originX: number,
    originY: number,
    slashDir: SlashDirection,
    count: number
  ): void {
    let dirX = 0;
    let dirY = 0.25;
    if (slashDir === 'right') dirX = 1;
    else if (slashDir === 'left') dirX = -1;
    else if (slashDir === 'up') dirY = 1;
    else if (slashDir === 'down') dirY = -0.6;

    let spawned = 0;
    for (const p of this.splashes) {
      if (p.active) continue;
      p.active = true;
      p.age = 0;
      p.maxAge = 0.32 + Math.random() * 0.35;
      p.x = originX + (Math.random() - 0.5) * 0.35;
      p.y = originY + (Math.random() - 0.5) * 0.35;
      p.z = (Math.random() - 0.5) * 0.3;

      const speed = 3.5 + Math.random() * 6.5;
      p.vx = dirX * speed * 0.7 + (Math.random() - 0.5) * 4.5;
      p.vy = dirY * speed * 0.6 + 1.8 + Math.random() * 3.8;
      p.vz = (Math.random() - 0.5) * 2.5;
      p.scale = 0.65 + Math.random() * 1.15;

      spawned++;
      if (spawned >= count) break;
    }
  }

  public update(dt: number): void {
    this.elapsed += dt;

    // Gentle sway on midground lanterns
    for (const item of this.midLanternSwingers) {
      item.group.rotation.z = Math.sin(this.elapsed * 1.15 + item.phase) * 0.032;
    }

    // Update interactive Pogo Lanterns
    for (const l of this.pogoLanterns) {
      const spring = -18.0 * l.angle - 3.2 * l.angularVel;
      l.angularVel += spring * dt;
      l.angle += l.angularVel * dt;
      const idleSway = Math.sin(this.elapsed * 1.6 + l.phase) * 0.015;
      l.pivot.rotation.z = l.angle + idleSway;

      if (l.flashTimer > 0) {
        l.flashTimer = Math.max(0, l.flashTimer - dt);
        const f = l.flashTimer / 0.16;
        l.coreMat.color.setHex(PALETTE.LANTERN_AMBER).lerp(new THREE.Color(0xffffff), f);
        l.cageMat.color.setHex(PALETTE.INK_BLACK).lerp(new THREE.Color(0xf2efe9), f * 0.85);
        l.glowSprite.scale.setScalar(1.0 + f * 0.65);
        l.glowMat.opacity = 0.85 + f * 0.15;
      } else {
        const pulse = 0.96 + Math.sin(this.elapsed * 3.4 + l.phase) * 0.06;
        l.coreMat.color.setHex(PALETTE.LANTERN_AMBER);
        l.cageMat.color.setHex(PALETTE.INK_BLACK);
        l.glowSprite.scale.setScalar(pulse);
        l.glowMat.opacity = 0.82;
      }
    }

    // Update Combat Training Dummy spring recoil & white flash
    const d = this.dummy;
    const dummySpring = -95.0 * d.angle - 11.5 * d.angularVel;
    d.angularVel += dummySpring * dt;
    d.angle += d.angularVel * dt;
    d.squash = THREE.MathUtils.lerp(d.squash, 1.0, 1 - Math.exp(-18 * dt));
    d.pivot.rotation.z = d.angle;
    d.pivot.scale.set(2 - d.squash, d.squash, 1);

    if (d.flashTimer > 0) {
      d.flashTimer = Math.max(0, d.flashTimer - dt);
      const flash = d.flashTimer / 0.13;
      const white = new THREE.Color(0xffffff);
      for (let i = 0; i < d.bodyMaterials.length; i++) {
        d.bodyMaterials[i].color.copy(d.baseColors[i]).lerp(white, flash);
      }
    } else {
      for (let i = 0; i < d.bodyMaterials.length; i++) {
        d.bodyMaterials[i].color.copy(d.baseColors[i]);
      }
    }

    // Update ink burst particles
    for (let i = 0; i < this.splashCount; i++) {
      const p = this.splashes[i];
      if (!p.active) {
        this.splashDummy.position.set(0, -100, 0);
        this.splashDummy.scale.setScalar(0.0001);
        this.splashDummy.updateMatrix();
        this.splashMesh.setMatrixAt(i, this.splashDummy.matrix);
        continue;
      }

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        continue;
      }

      p.vy -= 22.0 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.02) {
        p.y = 0.02;
        p.vy = Math.abs(p.vy) * 0.25;
        p.vx *= 0.65;
      }

      const life = 1 - p.age / p.maxAge;
      this.splashDummy.position.set(p.x, p.y, p.z);
      this.splashDummy.scale.setScalar(p.scale * life);
      this.splashDummy.updateMatrix();
      this.splashMesh.setMatrixAt(i, this.splashDummy.matrix);
    }
    this.splashMesh.instanceMatrix.needsUpdate = true;
  }
}
