import * as THREE from 'three';
import {
  ARENA_MAX_X,
  ARENA_MIN_X,
  BLOT_MOTH,
  PALETTE,
  POGO_BELL_1,
  POGO_BELL_2,
  SHIELD_WARDEN,
  TARGET_DUMMY,
} from './constants';
import { AABB, aabbOverlaps, PhysicsWorld } from './PhysicsWorld';
import { SlashDirection } from './PlayerVisuals';

export interface HitOutcome {
  hit: boolean;
  deflected: boolean;
  pogoable: boolean;
  grantsInk: boolean;
}

export interface CombatTarget {
  id: string;
  aabb: AABB;
  isActive: boolean;
  isPogoable: boolean;
  centerX: number;
  centerY: number;
  onHit(
    slashDir: SlashDirection,
    damage: number,
    attackerX: number,
    attackerY: number
  ): HitOutcome;
}

export interface EnemyHazard {
  id: string;
  aabb: AABB;
  sourceX: number;
  damage: number;
}

export interface TornLineRenderState {
  active: boolean;
  x: number;
  y: number;
  remainingRatio: number;
  transcribeProgress: number;
}

interface HangingBellState extends CombatTarget {
  pivot: THREE.Group;
  bellMat: THREE.MeshStandardMaterial;
  coreMat: THREE.MeshBasicMaterial;
  glowSprite: THREE.Mesh;
  angle: number;
  angularVel: number;
  flashTimer: number;
  phase: number;
}

interface DummyState extends CombatTarget {
  pivot: THREE.Group;
  materials: THREE.MeshStandardMaterial[];
  baseColors: THREE.Color[];
  angle: number;
  angularVel: number;
  squash: number;
  flashTimer: number;
  hitCount: number;
}

type MothPhase = 'hover' | 'telegraph' | 'dive' | 'recover' | 'dead';

interface BlotMothState extends CombatTarget {
  group: THREE.Group;
  wingL: THREE.Mesh;
  wingR: THREE.Mesh;
  bodyMat: THREE.MeshStandardMaterial;
  telegraphMat: THREE.MeshBasicMaterial;
  telegraphRing: THREE.Mesh;
  hpBarFill: THREE.Mesh;
  hpBarGroup: THREE.Group;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  aiPhase: MothPhase;
  phaseTimer: number;
  cooldownTimer: number;
  targetX: number;
  targetY: number;
  flashTimer: number;
  respawnTimer: number;
  bobTime: number;
}

type WardenPhase = 'patrol' | 'telegraph' | 'cleave' | 'recover' | 'dead';

interface ShieldWardenState extends CombatTarget {
  group: THREE.Group;
  facingPivot: THREE.Group;
  shieldMesh: THREE.Mesh;
  shieldMat: THREE.MeshStandardMaterial;
  cleaverArm: THREE.Group;
  cleaverMat: THREE.MeshStandardMaterial;
  bodyMat: THREE.MeshStandardMaterial;
  telegraphArc: THREE.Mesh;
  telegraphMat: THREE.MeshBasicMaterial;
  hpBarFill: THREE.Mesh;
  hpBarGroup: THREE.Group;
  x: number;
  y: number;
  vx: number;
  facing: 1 | -1;
  turnDelayTimer: number;
  hp: number;
  maxHp: number;
  aiPhase: WardenPhase;
  phaseTimer: number;
  flashTimer: number;
  shieldGlintTimer: number;
  respawnTimer: number;
}

interface Particle {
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

interface InkRainDrop {
  x: number;
  y: number;
  z: number;
  speed: number;
  len: number;
}

function createRadialGlowTexture(innerHex: string, outerRgba: string): THREE.CanvasTexture {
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
  grad.addColorStop(0, innerHex);
  grad.addColorStop(0.32, outerRgba);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Adjusts BoxGeometry UVs so ./textures/platform_slate.png maps:
 * - Glistening rain-puddled stone strip (v: 0.59..0.79) onto the +Y top face
 * - Tarnished iron book-binding brackets (v: 0.575 downward) cleanly onto the +Z front edge
 */
function applyPlatformSlateUVs(
  geometry: THREE.BoxGeometry,
  width: number,
  height: number,
  depth: number
): void {
  const uvAttr = geometry.getAttribute('uv') as THREE.BufferAttribute;
  const normAttr = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute;

  const tileWidthUnits = 6.5;
  const uRepeatX = Math.max(0.5, width / tileWidthUnits);
  const uRepeatZ = Math.max(0.35, depth / tileWidthUnits);

  const frontTopV = 0.575;
  const frontBottomV = Math.max(0.03, frontTopV - Math.min(height, 3.2) * 0.165);

  for (let i = 0; i < uvAttr.count; i++) {
    const nx = normAttr.getX(i);
    const ny = normAttr.getY(i);
    const nz = normAttr.getZ(i);

    const px = posAttr.getX(i);
    const py = posAttr.getY(i);
    const pz = posAttr.getZ(i);

    const ux = (px / width + 0.5) * uRepeatX;
    const uyNorm = py / height + 0.5; // 0 (bottom) -> 1 (top)
    const uzNorm = pz / depth + 0.5; // 0 (back) -> 1 (front)

    if (ny > 0.5) {
      // +Y top puddle surface strip (v=0.79 back -> v=0.59 front)
      uvAttr.setXY(i, ux, THREE.MathUtils.lerp(0.79, 0.59, uzNorm));
    } else if (nz > 0.5) {
      // +Z front face: iron clasps aligned cleanly along top front edge (v = 0.575)
      uvAttr.setXY(i, ux, THREE.MathUtils.lerp(frontBottomV, frontTopV, uyNorm));
    } else if (nz < -0.5) {
      uvAttr.setXY(i, ux, THREE.MathUtils.lerp(0.05, 0.50, uyNorm));
    } else if (Math.abs(nx) > 0.5) {
      const sideU = uzNorm * uRepeatZ;
      uvAttr.setXY(i, sideU, THREE.MathUtils.lerp(0.05, 0.52, uyNorm));
    } else {
      uvAttr.setXY(i, ux, 0.25);
    }
  }
  uvAttr.needsUpdate = true;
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
    float edgeX = min(vUv.x, 1.0 - vUv.x);
    float edgeY = min(vUv.y, 1.0 - vUv.y);
    float alpha = smoothstep(0.0, uSoftness, edgeX) * smoothstep(0.0, 0.14, edgeY) * 0.84;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

/**
 * Textured 2.5D "Weeping Cistern" Environment & Act 1 Test Enemies:
 * - Background #141c24 + FogExp2(0x141c24, 0.026)
 * - Far parallax arches (bg_vaults.png at Z=-16 and Z=-10)
 * - Midground inscribed erasure walls & boundary walls (wall_erasure.png + bumpMap)
 * - Wet slate platforms & floor (platform_slate.png with top puddle & front iron-clasp UV mapping)
 * - Fine vertical black ink rain + out-of-focus foreground framing arches (Z=+4.5)
 * - Two Pogo Bells, Target Dummy, Blot-Moth (20 HP), Shielded Warden (60 HP), & Floating Torn Line
 */
export class TestArena {
  private readonly targets: CombatTarget[] = [];
  private readonly bells: HangingBellState[] = [];
  private dummy!: DummyState;
  private blotMoth!: BlotMothState;
  private shieldWarden!: ShieldWardenState;
  private totalSuccessfulHits = 0;

  // Floating Torn Line Transcription Group
  private readonly tornLineGroup = new THREE.Group();
  private readonly tornLineScrollMat: THREE.MeshBasicMaterial;
  private readonly tornLineRingMat: THREE.MeshBasicMaterial;
  private readonly tornLineRing: THREE.Mesh;

  // Ink & Metallic Spark Particle Pools
  private readonly inkSplashes: Particle[] = [];
  private readonly inkSplashMesh: THREE.InstancedMesh;
  private readonly goldSparks: Particle[] = [];
  private readonly goldSparkMesh: THREE.InstancedMesh;
  private readonly tempDummy = new THREE.Object3D();

  // Vertical Black Ink Rain
  private readonly rainCount = 150;
  private readonly rainDrops: InkRainDrop[] = [];
  private rainMesh!: THREE.InstancedMesh;

  private readonly amberGlowTex: THREE.CanvasTexture;
  private readonly warnGlowTex: THREE.CanvasTexture;
  private elapsed = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly physics: PhysicsWorld
  ) {
    this.scene.background = new THREE.Color(PALETTE.CISTERN_BG);
    this.scene.fog = new THREE.FogExp2(PALETTE.CISTERN_BG, PALETTE.CISTERN_FOG_DENSITY);

    this.amberGlowTex = createRadialGlowTexture(
      'rgba(255, 224, 150, 0.92)',
      'rgba(255, 170, 59, 0.45)'
    );
    this.warnGlowTex = createRadialGlowTexture(
      'rgba(255, 140, 90, 0.92)',
      'rgba(215, 65, 45, 0.42)'
    );

    const loader = new THREE.TextureLoader();

    const bgVaultsTex = loader.load('./textures/bg_vaults.png');
    bgVaultsTex.colorSpace = THREE.SRGBColorSpace;
    bgVaultsTex.wrapS = THREE.RepeatWrapping;
    bgVaultsTex.wrapT = THREE.ClampToEdgeWrapping;
    bgVaultsTex.repeat.set(3.2, 1);

    const wallErasureTex = loader.load('./textures/wall_erasure.png');
    wallErasureTex.colorSpace = THREE.SRGBColorSpace;
    wallErasureTex.wrapS = THREE.RepeatWrapping;
    wallErasureTex.wrapT = THREE.RepeatWrapping;

    const platformSlateTex = loader.load('./textures/platform_slate.png');
    platformSlateTex.colorSpace = THREE.SRGBColorSpace;
    platformSlateTex.wrapS = THREE.RepeatWrapping;
    platformSlateTex.wrapT = THREE.ClampToEdgeWrapping;

    this.setupLighting();
    this.buildFarBackground(bgVaultsTex);
    this.buildMidgroundErasureWalls(wallErasureTex);
    this.buildPlayablePlatforms(platformSlateTex, wallErasureTex);
    this.buildForegroundFraming();
    this.buildInkRain();

    this.buildPogoBells();
    this.buildTargetDummy();
    this.buildBlotMoth();
    this.buildShieldedWarden();

    // Floating Torn Line scroll & progress halo
    this.tornLineScrollMat = new THREE.MeshBasicMaterial({
      color: PALETTE.PORCELAIN,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide,
      fog: false,
    });
    this.tornLineRingMat = new THREE.MeshBasicMaterial({
      color: PALETTE.GOLD_CRACK,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      fog: false,
    });
    const scrollStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92, 0.22),
      this.tornLineScrollMat
    );
    const goldRuneLine = new THREE.Mesh(
      new THREE.PlaneGeometry(0.72, 0.035),
      new THREE.MeshBasicMaterial({ color: PALETTE.GOLD_CRACK, fog: false })
    );
    goldRuneLine.position.z = 0.01;
    this.tornLineRing = new THREE.Mesh(
      new THREE.RingGeometry(0.54, 0.62, 32),
      this.tornLineRingMat
    );
    this.tornLineGroup.add(scrollStrip, goldRuneLine, this.tornLineRing);
    this.tornLineGroup.visible = false;
    this.scene.add(this.tornLineGroup);

    // Ink splash particle pool
    const splashGeo = new THREE.SphereGeometry(0.055, 6, 5);
    const splashMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_SILHOUETTE,
      fog: false,
    });
    this.inkSplashMesh = new THREE.InstancedMesh(splashGeo, splashMat, 96);
    this.inkSplashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.inkSplashMesh.frustumCulled = false;
    this.initParticlePool(this.inkSplashes, 96, this.inkSplashMesh);

    // Metallic deflection & pogo spark pool
    const sparkGeo = new THREE.OctahedronGeometry(0.048, 0);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: PALETTE.SPARK_GOLD,
      fog: false,
    });
    this.goldSparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, 64);
    this.goldSparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.goldSparkMesh.frustumCulled = false;
    this.initParticlePool(this.goldSparks, 64, this.goldSparkMesh);

    this.scene.add(this.inkSplashMesh);
    this.scene.add(this.goldSparkMesh);
  }

  private initParticlePool(
    pool: Particle[],
    count: number,
    mesh: THREE.InstancedMesh
  ): void {
    for (let i = 0; i < count; i++) {
      pool.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 0.5,
        scale: 1,
      });
      this.tempDummy.position.set(0, -100, 0);
      this.tempDummy.scale.setScalar(0.0001);
      this.tempDummy.updateMatrix();
      mesh.setMatrixAt(i, this.tempDummy.matrix);
    }
  }

  public getCombatTargets(): readonly CombatTarget[] {
    return this.targets;
  }

  public getActiveHazards(): EnemyHazard[] {
    const hazards: EnemyHazard[] = [];
    if (this.blotMoth.isActive && this.blotMoth.aiPhase !== 'hover') {
      hazards.push({
        id: this.blotMoth.id,
        aabb: this.blotMoth.aabb,
        sourceX: this.blotMoth.x,
        damage: 1,
      });
    } else if (this.blotMoth.isActive) {
      hazards.push({
        id: this.blotMoth.id,
        aabb: this.blotMoth.aabb,
        sourceX: this.blotMoth.x,
        damage: 1,
      });
    }

    if (this.shieldWarden.isActive) {
      hazards.push({
        id: this.shieldWarden.id,
        aabb: this.shieldWarden.aabb,
        sourceX: this.shieldWarden.x,
        damage: 1,
      });

      if (this.shieldWarden.aiPhase === 'cleave') {
        const f = this.shieldWarden.facing;
        const cleaveBox: AABB = {
          minX: f > 0 ? this.shieldWarden.x : this.shieldWarden.x - 2.3,
          maxX: f > 0 ? this.shieldWarden.x + 2.3 : this.shieldWarden.x,
          minY: 0,
          maxY: 2.25,
        };
        hazards.push({
          id: 'warden-cleave',
          aabb: cleaveBox,
          sourceX: this.shieldWarden.x,
          damage: 1,
        });
      }
    }

    return hazards;
  }

  public getTotalHitCount(): number {
    return this.totalSuccessfulHits;
  }

  public getDummyHitCount(): number {
    return this.dummy.hitCount;
  }

  public syncTornLine(state: TornLineRenderState): void {
    this.tornLineGroup.visible = state.active;
    if (!state.active) return;

    const bob = Math.sin(this.elapsed * 3.8) * 0.1;
    this.tornLineGroup.position.set(state.x, state.y + bob, 0.28);
    this.tornLineScrollMat.opacity = 0.45 + 0.5 * state.remainingRatio;
    this.tornLineRing.scale.setScalar(
      0.85 + state.transcribeProgress * 0.55 + Math.sin(this.elapsed * 6) * 0.04
    );
    this.tornLineRingMat.opacity = state.transcribeProgress > 0 ? 0.95 : 0.42;
  }

  public resetTargets(): void {
    this.totalSuccessfulHits = 0;
    this.dummy.hitCount = 0;
    this.dummy.angle = 0;
    this.dummy.angularVel = 0;
    this.dummy.squash = 1;
    this.dummy.flashTimer = 0;

    for (const b of this.bells) {
      b.angle = 0;
      b.angularVel = 0;
      b.flashTimer = 0;
    }

    // Reset Blot-Moth
    this.blotMoth.x = BLOT_MOTH.x;
    this.blotMoth.y = BLOT_MOTH.y;
    this.blotMoth.vx = 0;
    this.blotMoth.vy = 0;
    this.blotMoth.hp = BLOT_MOTH.maxHp;
    this.blotMoth.isActive = true;
    this.blotMoth.aiPhase = 'hover';
    this.blotMoth.phaseTimer = 0;
    this.blotMoth.cooldownTimer = 0.8;
    this.blotMoth.flashTimer = 0;
    this.blotMoth.respawnTimer = 0;
    this.blotMoth.group.visible = true;
    this.updateEnemyHpBar(this.blotMoth.hpBarFill, this.blotMoth.hpBarGroup, 1);

    // Reset Shielded Warden
    this.shieldWarden.x = SHIELD_WARDEN.x;
    this.shieldWarden.y = SHIELD_WARDEN.y;
    this.shieldWarden.vx = 0;
    this.shieldWarden.facing = -1;
    this.shieldWarden.hp = SHIELD_WARDEN.maxHp;
    this.shieldWarden.isActive = true;
    this.shieldWarden.aiPhase = 'patrol';
    this.shieldWarden.phaseTimer = 0;
    this.shieldWarden.turnDelayTimer = 0;
    this.shieldWarden.flashTimer = 0;
    this.shieldWarden.shieldGlintTimer = 0;
    this.shieldWarden.respawnTimer = 0;
    this.shieldWarden.group.visible = true;
    this.updateEnemyHpBar(this.shieldWarden.hpBarFill, this.shieldWarden.hpBarGroup, 1);

    for (const p of this.inkSplashes) p.active = false;
    for (const s of this.goldSparks) s.active = false;
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight(0xaec8df, 0x1b242f, 1.55);
    this.scene.add(hemi);

    const keyDir = new THREE.DirectionalLight(0xe4effa, 1.35);
    keyDir.position.set(-4, 15, 16);
    this.scene.add(keyDir);

    const frontFill = new THREE.DirectionalLight(0x88a5c4, 0.75);
    frontFill.position.set(2, 3, 18);
    this.scene.add(frontFill);

    const rimDir = new THREE.DirectionalLight(0xc2d8ee, 0.8);
    rimDir.position.set(12, 8, -8);
    this.scene.add(rimDir);

    // Warm amber cistern point lights catching wet slate puddles, iron clasps & erasure walls
    const amberPositions = [
      [-10.5, 3.2, 2.8],
      [-3.0, 4.2, 2.8],
      [6.75, 4.0, 2.8],
      [12.5, 3.8, 3.0],
      [20.5, 3.8, 3.0],
    ];
    for (const [lx, ly, lz] of amberPositions) {
      const pLight = new THREE.PointLight(PALETTE.LANTERN_AMBER, 15.0, 18, 1.35);
      pLight.position.set(lx, ly, lz);
      this.scene.add(pLight);
    }
  }

  private buildFarBackground(bgVaultsTex: THREE.Texture): void {
    const farMat = new THREE.MeshBasicMaterial({
      map: bgVaultsTex,
      color: 0xd0deec,
      fog: true,
    });
    const farBackdrop = new THREE.Mesh(new THREE.PlaneGeometry(118, 34), farMat);
    farBackdrop.position.set(5, 11.2, -16);
    this.scene.add(farBackdrop);

    const midParallaxTex = bgVaultsTex.clone();
    midParallaxTex.needsUpdate = true;
    midParallaxTex.repeat.set(2.8, 1);
    midParallaxTex.offset.set(0.22, 0);

    const midVaultMat = new THREE.MeshBasicMaterial({
      map: midParallaxTex,
      color: 0x8ea4ba,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      fog: true,
    });
    const midVaultBackdrop = new THREE.Mesh(new THREE.PlaneGeometry(102, 25), midVaultMat);
    midVaultBackdrop.position.set(4.5, 9.2, -10);
    this.scene.add(midVaultBackdrop);
  }

  private buildMidgroundErasureWalls(wallTex: THREE.Texture): void {
    const makeWallMat = (repeatX: number, repeatY: number) => {
      const t = wallTex.clone();
      t.needsUpdate = true;
      t.repeat.set(repeatX, repeatY);
      return new THREE.MeshStandardMaterial({
        map: t,
        bumpMap: t,
        bumpScale: 0.04,
        roughness: 0.78,
        metalness: 0.12,
        fog: true,
      });
    };

    // Ruined architectural wall segments & tall cistern pillars grounded behind Y = 0 floor
    const ruinedSegments = [
      { x: -13.5, y: 1.4, w: 4.8, h: 5.6, z: -4.4 },
      { x: -3.2, y: 1.6, w: 4.6, h: 6.0, z: -4.1 },
      { x: 13.8, y: 1.8, w: 5.2, h: 6.4, z: -4.3 },
      { x: 23.2, y: 2.3, w: 5.4, h: 7.4, z: -3.8 },
    ];

    for (const seg of ruinedSegments) {
      const mat = makeWallMat(seg.w / 8.5, seg.h / 5.4);
      const wall = new THREE.Mesh(new THREE.BoxGeometry(seg.w, seg.h, 0.9), mat);
      wall.position.set(seg.x, seg.y, seg.z);
      this.scene.add(wall);
    }

    const pillarXs = [-16.0, -8.5, 0.8, 6.8, 11.2, 18.0, 25.2];
    for (let i = 0; i < pillarXs.length; i++) {
      const px = pillarXs[i];
      const pz = i % 2 === 0 ? -4.8 : -3.6;
      const pilaster = new THREE.Mesh(
        new THREE.BoxGeometry(1.15, 16.5, 1.25),
        makeWallMat(0.24, 1.45)
      );
      pilaster.position.set(px, 6.75, pz);
      this.scene.add(pilaster);
    }
  }

  private buildPlayablePlatforms(
    platformTex: THREE.Texture,
    wallTex: THREE.Texture
  ): void {
    const slateMat = new THREE.MeshStandardMaterial({
      map: platformTex,
      bumpMap: platformTex,
      bumpScale: 0.025,
      roughness: 0.28,
      metalness: 0.25,
      fog: true,
    });

    const makeBoundaryMat = (repX: number, repY: number) => {
      const t = wallTex.clone();
      t.needsUpdate = true;
      t.repeat.set(repX, repY);
      return new THREE.MeshStandardMaterial({
        map: t,
        bumpMap: t,
        bumpScale: 0.04,
        roughness: 0.72,
        metalness: 0.14,
        fog: true,
      });
    };

    const addTexturedPlatform = (
      id: string,
      minX: number,
      minY: number,
      maxX: number,
      maxY: number,
      depth: number,
      label?: string,
      useBoundaryWallTex = false
    ) => {
      this.physics.addRect(id, minX, minY, maxX, maxY, label);
      const w = maxX - minX;
      const h = maxY - minY;
      const cx = (minX + maxX) * 0.5;
      const cy = (minY + maxY) * 0.5;

      const geo = new THREE.BoxGeometry(w, h, depth);
      let mat: THREE.MeshStandardMaterial;
      if (useBoundaryWallTex) {
        mat = makeBoundaryMat(Math.max(0.6, depth / 4.5), h / 4.5);
      } else {
        applyPlatformSlateUVs(geo, w, h, depth);
        mat = slateMat;
      }

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cx, cy, 0);
      this.scene.add(mesh);
    };

    // Main floor at Y = 0 (thick slab + deep foundation below so portrait/desktop remain grounded)
    this.physics.addRect('main-floor', ARENA_MIN_X - 2, -3.5, ARENA_MAX_X + 2, 0, 'Main Floor');
    const floorW = ARENA_MAX_X - ARENA_MIN_X + 6;
    const floorH = 3.2;
    const floorD = 3.2;
    const floorGeo = new THREE.BoxGeometry(floorW, floorH, floorD);
    applyPlatformSlateUVs(floorGeo, floorW, floorH, floorD);
    const floorMesh = new THREE.Mesh(floorGeo, slateMat);
    floorMesh.position.set((ARENA_MIN_X + ARENA_MAX_X) * 0.5, -floorH * 0.5, 0);
    this.scene.add(floorMesh);

    // Subterranean dark ink-stone apron below main floor slab
    const underWall = new THREE.Mesh(
      new THREE.PlaneGeometry(floorW + 14, 18),
      new THREE.MeshBasicMaterial({ color: 0x090d12, fog: false })
    );
    underWall.position.set((ARENA_MIN_X + ARENA_MAX_X) * 0.5, -12.0, 1.48);
    this.scene.add(underWall);

    // Left & Right Arena Boundary Walls (textured with wall_erasure.png)
    addTexturedPlatform('wall-left', ARENA_MIN_X - 3.5, 0, ARENA_MIN_X, 16, 4.5, 'Left Wall', true);
    addTexturedPlatform('wall-right', ARENA_MAX_X, 0, ARENA_MAX_X + 3.5, 16, 4.5, 'Right Wall', true);

    // Low Platform at Y = 1.5, X = -6 (short tap-jump)
    addTexturedPlatform('low-platform', -7.6, 0, -4.4, 1.5, 1.85, 'Low Platform');

    // High Platform at Y = 3.0, X = -1 (full hold-jump apex)
    addTexturedPlatform('high-platform', -2.4, 2.55, 0.4, 3.0, 1.85, 'High Platform');

    // Chasm Launch Ledge ending at X = 3.5, Y = 2.0 (before Pogo Bells at X = 5.5 and 8.0)
    addTexturedPlatform('chasm-launch', 1.5, 0, 3.5, 2.0, 1.85, 'Chasm Launch');

    // Elevated Pogo Landing Gallery past the two Pogo Bells (clear of Dummy at X = 10, Y = 0)
    addTexturedPlatform('pogo-gallery', 10.2, 3.65, 13.6, 4.1, 1.85, 'Pogo Gallery');
  }

  private buildForegroundFraming(): void {
    const fgGroup = new THREE.Group();
    const makeStrutMat = () =>
      new THREE.ShaderMaterial({
        vertexShader: FOREGROUND_STRUT_VERTEX,
        fragmentShader: FOREGROUND_STRUT_FRAGMENT,
        uniforms: {
          uColor: { value: new THREE.Color(0x05070a) },
          uSoftness: { value: 0.36 },
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });

    const specs = [
      { x: -17.5, y: 3.5, w: 2.3, h: 24, rotZ: -0.10 },
      { x: -10.5, y: 11.2, w: 1.4, h: 9.0, rotZ: 0.48 },
      { x: 1.5, y: 11.8, w: 1.3, h: 8.5, rotZ: -0.44 },
      { x: 12.0, y: 11.8, w: 1.35, h: 8.5, rotZ: 0.42 },
      { x: 26.2, y: 3.5, w: 2.4, h: 24, rotZ: 0.11 },
    ];

    for (const s of specs) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), makeStrutMat());
      m.position.set(s.x, s.y, 4.5);
      m.rotation.z = s.rotZ;
      fgGroup.add(m);
    }

    this.scene.add(fgGroup);
  }

  private buildInkRain(): void {
    const geo = new THREE.PlaneGeometry(0.022, 0.58);
    const mat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_SILHOUETTE,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });
    this.rainMesh = new THREE.InstancedMesh(geo, mat, this.rainCount);
    this.rainMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.rainMesh.frustumCulled = false;

    for (let i = 0; i < this.rainCount; i++) {
      this.rainDrops.push({
        x: THREE.MathUtils.lerp(ARENA_MIN_X - 2, ARENA_MAX_X + 2, Math.random()),
        y: Math.random() * 14,
        z: THREE.MathUtils.lerp(-3.2, 3.2, Math.random()),
        speed: 14.0 + Math.random() * 8.0,
        len: 0.7 + Math.random() * 0.7,
      });
    }

    this.scene.add(this.rainMesh);
  }

  private buildPogoBells(): void {
    const configs = [POGO_BELL_1, POGO_BELL_2];
    const chainMat = new THREE.MeshStandardMaterial({
      color: 0x161b22,
      roughness: 0.55,
      metalness: 0.65,
    });

    for (let i = 0; i < configs.length; i++) {
      const cfg = configs[i];
      const anchorY = 14.5;
      const chainLen = anchorY - cfg.y;

      const pivot = new THREE.Group();
      pivot.position.set(cfg.x, anchorY, 0);

      const chain = new THREE.Mesh(
        new THREE.CylinderGeometry(0.036, 0.036, chainLen, 6),
        chainMat
      );
      chain.position.y = -chainLen * 0.5;
      pivot.add(chain);

      const bellBody = new THREE.Group();
      bellBody.position.y = -chainLen;

      const bellMat = new THREE.MeshStandardMaterial({
        color: 0x2a2f3a,
        roughness: 0.38,
        metalness: 0.72,
      });
      const skirt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.44, 0.58, 12, 1, false),
        bellMat
      );
      const crown = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), bellMat);
      crown.position.y = 0.28;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.055, 8, 18), bellMat);
      rim.rotation.x = Math.PI * 0.5;
      rim.position.y = -0.28;

      const coreMat = new THREE.MeshBasicMaterial({
        color: PALETTE.LANTERN_AMBER,
        fog: false,
      });
      const clapper = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), coreMat);
      clapper.position.y = -0.34;

      const glowMat = new THREE.MeshBasicMaterial({
        map: this.amberGlowTex,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        fog: false,
      });
      const glowSprite = new THREE.Mesh(new THREE.PlaneGeometry(2.3, 2.3), glowMat);
      glowSprite.position.set(0, -0.1, -0.1);

      bellBody.add(skirt, crown, rim, clapper, glowSprite);
      pivot.add(bellBody);
      this.scene.add(pivot);

      const bellState: HangingBellState = {
        id: cfg.id,
        centerX: cfg.x,
        centerY: cfg.y,
        aabb: {
          minX: cfg.x - cfg.radius,
          maxX: cfg.x + cfg.radius,
          minY: cfg.y - cfg.radius,
          maxY: cfg.y + cfg.radius,
        },
        isActive: true,
        isPogoable: true,
        pivot,
        bellMat,
        coreMat,
        glowSprite,
        angle: 0,
        angularVel: 0,
        flashTimer: 0,
        phase: i * 1.7,
        onHit: (slashDir) => {
          bellState.flashTimer = 0.16;
          if (slashDir === 'right') bellState.angularVel += 1.05;
          else if (slashDir === 'left') bellState.angularVel -= 1.05;
          else bellState.angularVel += (Math.random() - 0.5) * 0.5;
          this.spawnInkAndGoldBurst(cfg.x, cfg.y, slashDir, 8, 8);
          return { hit: true, deflected: false, pogoable: true, grantsInk: false };
        },
      };

      this.bells.push(bellState);
      this.targets.push(bellState);
    }
  }

  private buildTargetDummy(): void {
    const { id, x, y, width, height } = TARGET_DUMMY;
    const baseGroup = new THREE.Group();
    baseGroup.position.set(x, y, 0);

    const postMat = new THREE.MeshStandardMaterial({
      color: 0x101318,
      roughness: 0.75,
      metalness: 0.25,
    });
    const wrapMat = new THREE.MeshStandardMaterial({
      color: 0x1a202d,
      roughness: 0.85,
      metalness: 0.1,
    });
    const maskMat = new THREE.MeshStandardMaterial({
      color: PALETTE.PORCELAIN,
      roughness: 0.5,
      metalness: 0.05,
    });
    const sigilMat = new THREE.MeshStandardMaterial({
      color: PALETTE.GOLD_CRACK,
      emissive: 0x453208,
      roughness: 0.35,
      metalness: 0.7,
    });

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.44, 0.18, 8), postMat);
    plinth.position.y = 0.09;
    baseGroup.add(plinth);

    const pivot = new THREE.Group();
    pivot.position.y = 0.18;

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 1.56, 7), postMat);
    pole.position.y = 0.78;
    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.12, 0.14), postMat);
    crossbar.position.y = 1.12;
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.30, 0.78, 10), wrapMat);
    torso.position.y = 0.92;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), maskMat);
    head.scale.set(0.9, 1.1, 0.85);
    head.position.y = 1.48;
    const sigil = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.02, 6, 14), sigilMat);
    sigil.position.set(0, 0.94, 0.25);

    pivot.add(pole, crossbar, torso, head, sigil);
    baseGroup.add(pivot);
    this.scene.add(baseGroup);

    const materials = [postMat, wrapMat, maskMat, sigilMat];
    const baseColors = materials.map((m) => m.color.clone());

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
      isActive: true,
      isPogoable: true,
      pivot,
      materials,
      baseColors,
      angle: 0,
      angularVel: 0,
      squash: 1,
      flashTimer: 0,
      hitCount: 0,
      onHit: (slashDir, _damage) => {
        this.dummy.hitCount++;
        this.totalSuccessfulHits++;
        this.dummy.flashTimer = 0.13;
        this.dummy.squash = slashDir === 'down' ? 0.78 : 1.15;
        if (slashDir === 'right') this.dummy.angularVel = -7.5;
        else if (slashDir === 'left') this.dummy.angularVel = 7.5;
        else this.dummy.angularVel = (Math.random() > 0.5 ? 1 : -1) * 3.8;

        this.spawnInkAndGoldBurst(x, y + 1.0, slashDir, 18, 2);
        return { hit: true, deflected: false, pogoable: true, grantsInk: true };
      },
    };

    this.targets.push(this.dummy);
  }

  private buildBlotMoth(): void {
    const group = new THREE.Group();
    group.position.set(BLOT_MOTH.x, BLOT_MOTH.y, 0);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x0b0d12,
      roughness: 0.72,
      metalness: 0.15,
    });
    const wingMat = new THREE.MeshStandardMaterial({
      color: 0x182030,
      roughness: 0.65,
      metalness: 0.2,
      side: THREE.DoubleSide,
    });
    const eyeMat = new THREE.MeshBasicMaterial({ color: PALETTE.PORCELAIN, fog: false });

    const thorax = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), bodyMat);
    thorax.scale.set(1.0, 0.85, 1.15);
    const mask = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), eyeMat);
    mask.position.set(0, -0.05, 0.2);
    mask.scale.set(0.85, 0.95, 0.6);

    const wingGeo = new THREE.PlaneGeometry(0.85, 0.58);
    wingGeo.translate(0.42, 0.1, 0);
    const wingL = new THREE.Mesh(wingGeo, wingMat);
    wingL.position.set(0.14, 0.08, -0.05);
    const wingR = new THREE.Mesh(wingGeo, wingMat);
    wingR.scale.x = -1;
    wingR.position.set(-0.14, 0.08, -0.05);

    const telegraphMat = new THREE.MeshBasicMaterial({
      map: this.warnGlowTex,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    const telegraphRing = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 2.5), telegraphMat);
    telegraphRing.position.z = -0.15;

    const { hpGroup, hpFill } = this.createEnemyHpBar(1.1, 0.78);
    group.add(thorax, mask, wingL, wingR, telegraphRing, hpGroup);
    this.scene.add(group);

    this.blotMoth = {
      id: BLOT_MOTH.id,
      centerX: BLOT_MOTH.x,
      centerY: BLOT_MOTH.y,
      aabb: {
        minX: BLOT_MOTH.x - BLOT_MOTH.width * 0.5,
        maxX: BLOT_MOTH.x + BLOT_MOTH.width * 0.5,
        minY: BLOT_MOTH.y - BLOT_MOTH.height * 0.5,
        maxY: BLOT_MOTH.y + BLOT_MOTH.height * 0.5,
      },
      isActive: true,
      isPogoable: true,
      group,
      wingL,
      wingR,
      bodyMat,
      telegraphMat,
      telegraphRing,
      hpBarFill: hpFill,
      hpBarGroup: hpGroup,
      x: BLOT_MOTH.x,
      y: BLOT_MOTH.y,
      vx: 0,
      vy: 0,
      hp: BLOT_MOTH.maxHp,
      maxHp: BLOT_MOTH.maxHp,
      aiPhase: 'hover',
      phaseTimer: 0,
      cooldownTimer: 0.8,
      targetX: BLOT_MOTH.x,
      targetY: 1.0,
      flashTimer: 0,
      respawnTimer: 0,
      bobTime: 0,
      onHit: (slashDir, damage) => {
        if (!this.blotMoth.isActive) {
          return { hit: false, deflected: false, pogoable: false, grantsInk: false };
        }
        this.totalSuccessfulHits++;
        this.blotMoth.hp = Math.max(0, this.blotMoth.hp - damage);
        this.blotMoth.flashTimer = 0.14;
        this.updateEnemyHpBar(
          this.blotMoth.hpBarFill,
          this.blotMoth.hpBarGroup,
          this.blotMoth.hp / this.blotMoth.maxHp
        );

        // Knockback & interrupt dive cleanly on hit
        if (slashDir === 'right') this.blotMoth.vx = 4.5;
        else if (slashDir === 'left') this.blotMoth.vx = -4.5;
        else if (slashDir === 'up') this.blotMoth.vy = 3.8;
        else this.blotMoth.vy = -2.2;

        if (this.blotMoth.aiPhase === 'dive') {
          this.blotMoth.aiPhase = 'recover';
          this.blotMoth.phaseTimer = 0.6;
        }

        this.spawnInkAndGoldBurst(this.blotMoth.x, this.blotMoth.y, slashDir, 16, 3);

        if (this.blotMoth.hp <= 0) {
          this.blotMoth.isActive = false;
          this.blotMoth.aiPhase = 'dead';
          this.blotMoth.respawnTimer = 4.0;
          this.blotMoth.group.visible = false;
          this.spawnInkAndGoldBurst(this.blotMoth.x, this.blotMoth.y, 'up', 26, 6);
        }

        return { hit: true, deflected: false, pogoable: true, grantsInk: true };
      },
    };

    this.targets.push(this.blotMoth);
  }

  private buildShieldedWarden(): void {
    const group = new THREE.Group();
    group.position.set(SHIELD_WARDEN.x, SHIELD_WARDEN.y, 0);

    const facingPivot = new THREE.Group();
    group.add(facingPivot);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x0e1218,
      roughness: 0.72,
      metalness: 0.32,
    });
    const shieldMat = new THREE.MeshStandardMaterial({
      color: 0x262e3d,
      roughness: 0.35,
      metalness: 0.68,
    });
    const cleaverMat = new THREE.MeshStandardMaterial({
      color: 0x1d2430,
      roughness: 0.4,
      metalness: 0.65,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: PALETTE.GOLD_CRACK,
      roughness: 0.35,
      metalness: 0.8,
    });

    // Armored sentinel torso & porcelain helmet visor
    const cloak = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.46, 1.72, 10),
      bodyMat
    );
    cloak.position.y = 0.92;
    const helm = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.28, 0.48, 8),
      bodyMat
    );
    helm.position.y = 1.98;
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.08, 0.28),
      new THREE.MeshBasicMaterial({ color: PALETTE.PORCELAIN, fog: false })
    );
    visor.position.set(0.14, 1.98, 0);

    // Front iron-bound book-shield (+X in facingPivot space)
    const shieldMesh = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.48, 0.72), shieldMat);
    shieldMesh.position.set(0.50, 0.92, 0.08);
    const shieldClasp = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.14, 0.76), brassMat);
    shieldClasp.position.set(0.50, 1.32, 0.08);
    const shieldClaspLow = shieldClasp.clone();
    shieldClaspLow.position.y = 0.52;

    // Overhead cleaver arm
    const cleaverArm = new THREE.Group();
    cleaverArm.position.set(-0.08, 1.65, -0.18);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.35, 6), bodyMat);
    handle.position.y = 0.55;
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.78, 0.08), cleaverMat);
    blade.position.set(0.12, 1.05, 0);
    cleaverArm.add(handle, blade);

    const telegraphMat = new THREE.MeshBasicMaterial({
      color: 0xff8c42,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      fog: false,
    });
    const telegraphArc = new THREE.Mesh(
      new THREE.RingGeometry(1.1, 1.45, 20, 1, -Math.PI * 0.4, Math.PI * 0.85),
      telegraphMat
    );
    telegraphArc.position.set(0.6, 1.15, 0.12);

    const { hpGroup, hpFill } = this.createEnemyHpBar(1.3, 2.55);
    facingPivot.add(cloak, helm, visor, shieldMesh, shieldClasp, shieldClaspLow, cleaverArm, telegraphArc);
    group.add(hpGroup);
    this.scene.add(group);

    this.shieldWarden = {
      id: SHIELD_WARDEN.id,
      centerX: SHIELD_WARDEN.x,
      centerY: SHIELD_WARDEN.y + SHIELD_WARDEN.height * 0.5,
      aabb: {
        minX: SHIELD_WARDEN.x - SHIELD_WARDEN.width * 0.5,
        maxX: SHIELD_WARDEN.x + SHIELD_WARDEN.width * 0.5,
        minY: SHIELD_WARDEN.y,
        maxY: SHIELD_WARDEN.y + SHIELD_WARDEN.height,
      },
      isActive: true,
      isPogoable: true,
      group,
      facingPivot,
      shieldMesh,
      shieldMat,
      cleaverArm,
      cleaverMat,
      bodyMat,
      telegraphArc,
      telegraphMat,
      hpBarFill: hpFill,
      hpBarGroup: hpGroup,
      x: SHIELD_WARDEN.x,
      y: SHIELD_WARDEN.y,
      vx: 0,
      facing: -1,
      turnDelayTimer: 0,
      hp: SHIELD_WARDEN.maxHp,
      maxHp: SHIELD_WARDEN.maxHp,
      aiPhase: 'patrol',
      phaseTimer: 0,
      flashTimer: 0,
      shieldGlintTimer: 0,
      respawnTimer: 0,
      onHit: (slashDir, damage, attackerX, attackerY) => {
        if (!this.shieldWarden.isActive) {
          return { hit: false, deflected: false, pogoable: false, grantsInk: false };
        }

        const dx = attackerX - this.shieldWarden.x;
        const inFrontOfShield = dx * this.shieldWarden.facing > -0.1;
        const pogoingOverHead = slashDir === 'down' && attackerY >= this.shieldWarden.y + 1.25;

        if (inFrontOfShield && !pogoingOverHead && slashDir !== 'up') {
          // Frontal slash deflected by iron-bound book-shield!
          this.shieldWarden.shieldGlintTimer = 0.16;
          this.spawnInkAndGoldBurst(
            this.shieldWarden.x + this.shieldWarden.facing * 0.55,
            this.shieldWarden.y + 1.0,
            slashDir,
            0,
            16
          );
          return { hit: true, deflected: true, pogoable: false, grantsInk: false };
        }

        // Exposed via Pogo over head OR dashing behind its back!
        this.totalSuccessfulHits++;
        this.shieldWarden.hp = Math.max(0, this.shieldWarden.hp - damage);
        this.shieldWarden.flashTimer = 0.14;
        this.updateEnemyHpBar(
          this.shieldWarden.hpBarFill,
          this.shieldWarden.hpBarGroup,
          this.shieldWarden.hp / this.shieldWarden.maxHp
        );
        this.spawnInkAndGoldBurst(
          this.shieldWarden.x,
          this.shieldWarden.y + (pogoingOverHead ? 1.95 : 1.05),
          slashDir,
          18,
          4
        );

        if (this.shieldWarden.hp <= 0) {
          this.shieldWarden.isActive = false;
          this.shieldWarden.aiPhase = 'dead';
          this.shieldWarden.respawnTimer = 5.0;
          this.shieldWarden.group.visible = false;
          this.spawnInkAndGoldBurst(this.shieldWarden.x, 1.1, 'up', 30, 8);
        }

        return { hit: true, deflected: false, pogoable: true, grantsInk: true };
      },
    };

    this.targets.push(this.shieldWarden);
  }

  private createEnemyHpBar(width: number, yOffset: number): {
    hpGroup: THREE.Group;
    hpFill: THREE.Mesh;
  } {
    const hpGroup = new THREE.Group();
    hpGroup.position.set(0, yOffset, 0.2);

    const bg = new THREE.Mesh(
      new THREE.PlaneGeometry(width + 0.06, 0.11),
      new THREE.MeshBasicMaterial({ color: 0x080a0e, fog: false })
    );
    const fillGeo = new THREE.PlaneGeometry(width, 0.065);
    fillGeo.translate(width * 0.5, 0, 0);
    const hpFill = new THREE.Mesh(
      fillGeo,
      new THREE.MeshBasicMaterial({ color: PALETTE.GOLD_CRACK, fog: false })
    );
    hpFill.position.set(-width * 0.5, 0, 0.01);
    hpGroup.add(bg, hpFill);
    return { hpGroup, hpFill };
  }

  private updateEnemyHpBar(
    fill: THREE.Mesh,
    group: THREE.Group,
    ratio: number
  ): void {
    const clamped = THREE.MathUtils.clamp(ratio, 0, 1);
    fill.scale.x = Math.max(0.001, clamped);
    group.visible = clamped > 0 && clamped < 0.999;
  }

  private spawnInkAndGoldBurst(
    originX: number,
    originY: number,
    slashDir: SlashDirection,
    inkCount: number,
    goldCount: number
  ): void {
    let dirX = 0;
    let dirY = 0.25;
    if (slashDir === 'right') dirX = 1;
    else if (slashDir === 'left') dirX = -1;
    else if (slashDir === 'up') dirY = 1;
    else if (slashDir === 'down') dirY = -0.5;

    const emitInto = (pool: Particle[], count: number, speedMul: number) => {
      let spawned = 0;
      for (const p of pool) {
        if (p.active) continue;
        p.active = true;
        p.age = 0;
        p.maxAge = 0.30 + Math.random() * 0.32;
        p.x = originX + (Math.random() - 0.5) * 0.32;
        p.y = originY + (Math.random() - 0.5) * 0.32;
        p.z = (Math.random() - 0.5) * 0.28;
        const speed = (3.4 + Math.random() * 5.8) * speedMul;
        p.vx = dirX * speed * 0.6 + (Math.random() - 0.5) * 4.6;
        p.vy = dirY * speed * 0.5 + 1.8 + Math.random() * 3.8;
        p.vz = (Math.random() - 0.5) * 2.2;
        p.scale = 0.65 + Math.random() * 1.1;
        spawned++;
        if (spawned >= count) break;
      }
    };

    if (inkCount > 0) emitInto(this.inkSplashes, inkCount, 1.0);
    if (goldCount > 0) emitInto(this.goldSparks, goldCount, 1.25);
  }

  public update(dt: number, playerX: number, playerY: number): void {
    this.elapsed += dt;

    // 1. Update Ink Rain
    for (let i = 0; i < this.rainCount; i++) {
      const r = this.rainDrops[i];
      r.y -= r.speed * dt;
      if (r.y < 0) {
        r.y = 14.0 + Math.random() * 2.0;
        r.x = THREE.MathUtils.lerp(ARENA_MIN_X - 2, ARENA_MAX_X + 2, Math.random());
      }
      this.tempDummy.position.set(r.x, r.y, r.z);
      this.tempDummy.scale.set(1, r.len, 1);
      this.tempDummy.updateMatrix();
      this.rainMesh.setMatrixAt(i, this.tempDummy.matrix);
    }
    this.rainMesh.instanceMatrix.needsUpdate = true;

    // 2. Update Pogo Bells
    for (const b of this.bells) {
      const spring = -22.0 * b.angle - 3.4 * b.angularVel;
      b.angularVel += spring * dt;
      b.angle += b.angularVel * dt;
      b.pivot.rotation.z = b.angle + Math.sin(this.elapsed * 1.6 + b.phase) * 0.015;

      if (b.flashTimer > 0) {
        b.flashTimer = Math.max(0, b.flashTimer - dt);
        const f = b.flashTimer / 0.16;
        b.bellMat.emissive.setHex(0xffffff).multiplyScalar(f * 0.85);
        b.glowSprite.scale.setScalar(1.0 + f * 0.55);
      } else {
        b.bellMat.emissive.setHex(0x000000);
        b.glowSprite.scale.setScalar(0.96 + Math.sin(this.elapsed * 3.4 + b.phase) * 0.06);
      }
    }

    // 3. Update Target Dummy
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
      for (const m of d.materials) m.emissive.setHex(0xffffff).multiplyScalar(flash);
    } else {
      for (let i = 0; i < d.materials.length; i++) {
        d.materials[i].emissive.setHex(i === 3 ? 0x453208 : 0x000000);
      }
    }

    // 4. Update Blot-Moth AI
    this.updateBlotMoth(dt, playerX, playerY);

    // 5. Update Shielded Warden AI
    this.updateShieldWarden(dt, playerX);

    // 6. Update Particle Pools
    this.stepParticlePool(dt, this.inkSplashes, this.inkSplashMesh);
    this.stepParticlePool(dt, this.goldSparks, this.goldSparkMesh);
  }

  private updateBlotMoth(dt: number, playerX: number, playerY: number): void {
    const m = this.blotMoth;
    if (m.aiPhase === 'dead') {
      m.respawnTimer -= dt;
      if (m.respawnTimer <= 0) {
        m.hp = m.maxHp;
        m.x = BLOT_MOTH.x;
        m.y = BLOT_MOTH.y;
        m.vx = 0;
        m.vy = 0;
        m.isActive = true;
        m.aiPhase = 'hover';
        m.cooldownTimer = 1.0;
        m.group.visible = true;
        this.updateEnemyHpBar(m.hpBarFill, m.hpBarGroup, 1);
      }
      return;
    }

    m.bobTime += dt;
    m.cooldownTimer = Math.max(0, m.cooldownTimer - dt);
    const wingFlap = Math.sin(m.bobTime * (m.aiPhase === 'telegraph' ? 28 : 14)) * 0.55;
    m.wingL.rotation.y = wingFlap;
    m.wingR.rotation.y = -wingFlap;

    // Apply knockback decay
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    m.vx *= Math.exp(-8 * dt);
    m.vy *= Math.exp(-8 * dt);

    const distToPlayer = Math.hypot(playerX - m.x, playerY + 0.85 - m.y);

    if (m.aiPhase === 'hover') {
      const targetHoverX = BLOT_MOTH.x + Math.sin(m.bobTime * 1.4) * 1.4;
      const targetHoverY = BLOT_MOTH.y + Math.sin(m.bobTime * 2.6) * 0.35;
      m.x = THREE.MathUtils.lerp(m.x, targetHoverX, 1 - Math.exp(-3.5 * dt));
      m.y = THREE.MathUtils.lerp(m.y, targetHoverY, 1 - Math.exp(-3.5 * dt));
      m.telegraphMat.opacity = 0;

      if (m.cooldownTimer <= 0 && distToPlayer < 8.5) {
        m.aiPhase = 'telegraph';
        m.phaseTimer = 0.5; // 500ms telegraph
        m.targetX = playerX;
        m.targetY = Math.max(0.9, playerY + 0.85);
      }
    } else if (m.aiPhase === 'telegraph') {
      m.phaseTimer -= dt;
      // Continuously refine dive target slightly during early windup
      m.targetX = THREE.MathUtils.lerp(m.targetX, playerX, 4 * dt);
      m.targetY = THREE.MathUtils.lerp(m.targetY, Math.max(0.9, playerY + 0.85), 4 * dt);
      const pulse = 0.45 + 0.45 * Math.sin(m.bobTime * 34);
      m.telegraphMat.opacity = pulse;
      m.telegraphRing.scale.setScalar(1.0 + 0.35 * (1 - m.phaseTimer / 0.5));

      if (m.phaseTimer <= 0) {
        m.aiPhase = 'dive';
        m.phaseTimer = 0.52;
        const dx = m.targetX - m.x;
        const dy = m.targetY - m.y;
        const len = Math.hypot(dx, dy) || 1;
        m.vx = (dx / len) * 10.5;
        m.vy = (dy / len) * 10.5;
        m.telegraphMat.opacity = 0.2;
      }
    } else if (m.aiPhase === 'dive') {
      m.phaseTimer -= dt;
      if (m.y < 0.75) {
        m.y = 0.75;
        m.vy = Math.abs(m.vy) * 0.25;
      }
      if (m.phaseTimer <= 0) {
        m.aiPhase = 'recover';
        m.phaseTimer = 0.85;
        m.telegraphMat.opacity = 0;
      }
    } else if (m.aiPhase === 'recover') {
      m.phaseTimer -= dt;
      m.x = THREE.MathUtils.lerp(m.x, BLOT_MOTH.x, 1 - Math.exp(-3.2 * dt));
      m.y = THREE.MathUtils.lerp(m.y, BLOT_MOTH.y, 1 - Math.exp(-3.2 * dt));
      if (m.phaseTimer <= 0) {
        m.aiPhase = 'hover';
        m.cooldownTimer = 1.4;
      }
    }

    if (m.flashTimer > 0) {
      m.flashTimer = Math.max(0, m.flashTimer - dt);
      m.bodyMat.emissive.setHex(0xffffff).multiplyScalar(m.flashTimer / 0.14);
    } else {
      m.bodyMat.emissive.setHex(0x000000);
    }

    m.group.position.set(m.x, m.y, 0);
    m.centerX = m.x;
    m.centerY = m.y;
    m.aabb.minX = m.x - BLOT_MOTH.width * 0.5;
    m.aabb.maxX = m.x + BLOT_MOTH.width * 0.5;
    m.aabb.minY = m.y - BLOT_MOTH.height * 0.5;
    m.aabb.maxY = m.y + BLOT_MOTH.height * 0.5;
  }

  private updateShieldWarden(dt: number, playerX: number): void {
    const w = this.shieldWarden;
    if (w.aiPhase === 'dead') {
      w.respawnTimer -= dt;
      if (w.respawnTimer <= 0) {
        w.hp = w.maxHp;
        w.x = SHIELD_WARDEN.x;
        w.y = SHIELD_WARDEN.y;
        w.facing = -1;
        w.isActive = true;
        w.aiPhase = 'patrol';
        w.phaseTimer = 0;
        w.group.visible = true;
        this.updateEnemyHpBar(w.hpBarFill, w.hpBarGroup, 1);
      }
      return;
    }

    const dx = playerX - w.x;
    const absDx = Math.abs(dx);
    const desiredDir: 1 | -1 = dx >= 0 ? 1 : -1;

    if (w.aiPhase === 'patrol') {
      w.telegraphMat.opacity = 0;
      w.cleaverArm.rotation.z = THREE.MathUtils.lerp(w.cleaverArm.rotation.z, 0.25, 10 * dt);

      // Slow turn-around window so dashing behind its back opens a punish window
      if (desiredDir !== w.facing) {
        w.turnDelayTimer += dt;
        if (w.turnDelayTimer >= 0.72) {
          w.facing = desiredDir;
          w.turnDelayTimer = 0;
        }
      } else {
        w.turnDelayTimer = 0;
        if (absDx < 2.55) {
          w.aiPhase = 'telegraph';
          w.phaseTimer = 0.65;
        } else if (absDx < 7.5) {
          w.x = THREE.MathUtils.clamp(w.x + w.facing * 1.45 * dt, 16.5, 25.0);
        }
      }
    } else if (w.aiPhase === 'telegraph') {
      w.phaseTimer -= dt;
      w.cleaverArm.rotation.z = THREE.MathUtils.lerp(w.cleaverArm.rotation.z, 1.35, 9 * dt);
      w.telegraphMat.opacity = 0.35 + 0.45 * Math.sin(this.elapsed * 28);
      if (w.phaseTimer <= 0) {
        w.aiPhase = 'cleave';
        w.phaseTimer = 0.16;
        w.telegraphMat.opacity = 0.85;
      }
    } else if (w.aiPhase === 'cleave') {
      w.phaseTimer -= dt;
      w.cleaverArm.rotation.z = THREE.MathUtils.lerp(w.cleaverArm.rotation.z, -1.65, 28 * dt);
      if (w.phaseTimer <= 0) {
        w.aiPhase = 'recover';
        w.phaseTimer = 0.75;
        w.telegraphMat.opacity = 0;
      }
    } else if (w.aiPhase === 'recover') {
      w.phaseTimer -= dt;
      w.cleaverArm.rotation.z = THREE.MathUtils.lerp(w.cleaverArm.rotation.z, -0.3, 6 * dt);
      if (w.phaseTimer <= 0) {
        w.aiPhase = 'patrol';
      }
    }

    if (w.flashTimer > 0) {
      w.flashTimer = Math.max(0, w.flashTimer - dt);
      const f = w.flashTimer / 0.14;
      w.bodyMat.emissive.setHex(0xffffff).multiplyScalar(f);
      w.cleaverMat.emissive.setHex(0xffffff).multiplyScalar(f);
    } else {
      w.bodyMat.emissive.setHex(0x000000);
      w.cleaverMat.emissive.setHex(0x000000);
    }

    if (w.shieldGlintTimer > 0) {
      w.shieldGlintTimer = Math.max(0, w.shieldGlintTimer - dt);
      w.shieldMat.emissive.setHex(PALETTE.SPARK_GOLD).multiplyScalar(w.shieldGlintTimer / 0.16);
    } else {
      w.shieldMat.emissive.setHex(0x000000);
    }

    w.group.position.set(w.x, w.y, 0);
    w.facingPivot.scale.x = w.facing;
    w.centerX = w.x;
    w.centerY = w.y + SHIELD_WARDEN.height * 0.5;
    w.aabb.minX = w.x - SHIELD_WARDEN.width * 0.5;
    w.aabb.maxX = w.x + SHIELD_WARDEN.width * 0.5;
    w.aabb.minY = w.y;
    w.aabb.maxY = w.y + SHIELD_WARDEN.height;
  }

  private stepParticlePool(
    dt: number,
    pool: Particle[],
    mesh: THREE.InstancedMesh
  ): void {
    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.active) {
        this.tempDummy.position.set(0, -100, 0);
        this.tempDummy.scale.setScalar(0.0001);
        this.tempDummy.updateMatrix();
        mesh.setMatrixAt(i, this.tempDummy.matrix);
        continue;
      }

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        continue;
      }

      p.vy -= 21.0 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.02) {
        p.y = 0.02;
        p.vy = Math.abs(p.vy) * 0.25;
        p.vx *= 0.65;
      }

      const life = 1 - p.age / p.maxAge;
      this.tempDummy.position.set(p.x, p.y, p.z);
      this.tempDummy.scale.setScalar(p.scale * life);
      this.tempDummy.updateMatrix();
      mesh.setMatrixAt(i, this.tempDummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
}

export { aabbOverlaps };
