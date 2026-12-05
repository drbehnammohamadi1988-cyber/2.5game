import * as THREE from 'three';
import {
  MAX_RUN_SPEED,
  PALETTE,
  SLASH_ARC_DURATION,
  SLASH_RANGE,
} from './constants';

export type SlashDirection = 'right' | 'left' | 'up' | 'down';

export interface PlayerVisualState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  isGrounded: boolean;
  isDashing: boolean;
  isSkidding: boolean;
  isSlashing: boolean;
  slashDirection: SlashDirection;
  slashTimer: number;
  landingImpactSpeed: number;
}

interface LegRig {
  hipPivot: THREE.Group;
  kneePivot: THREE.Group;
}

interface CapeVerletNode {
  pos: THREE.Vector3;
  prev: THREE.Vector3;
}

interface InkParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  drag: number;
  age: number;
  maxAge: number;
  scaleX: number;
  scaleY: number;
  phase: number;
}

interface GroundRipple {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  maxAge: number;
  maxScale: number;
}

interface AfterimageGhost {
  group: THREE.Group;
  bodyMat: THREE.MeshBasicMaterial;
  maskMat: THREE.MeshBasicMaterial;
  capeMat: THREE.MeshBasicMaterial;
  capeGeo: THREE.BufferGeometry;
  age: number;
  maxAge: number;
  active: boolean;
}

interface ActiveSlashArc {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  age: number;
  duration: number;
  active: boolean;
  originX: number;
  originY: number;
  direction: SlashDirection;
  splatterTimer: number;
}

const SLASH_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying float vRadial;

  void main() {
    vUv = uv;
    vRadial = uv.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SLASH_FRAGMENT_SHADER = /* glsl */ `
  uniform float uProgress;
  uniform float uSeed;
  uniform vec3 uInkColor;
  uniform vec3 uTrimColor;
  uniform vec3 uHighlightColor;
  uniform vec3 uGoldColor;

  varying vec2 vUv;
  varying float vRadial;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      v += amp * noise(p);
      p *= 2.09;
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    float head = clamp(uProgress * 1.42, 0.0, 1.32);
    float tail = clamp((uProgress - 0.16) * 1.48, 0.0, 1.18);

    // Jagged edge perturbation along the calligraphy stroke arc
    float jaggedOuter = fbm(vec2(vUv.x * 16.0 + uSeed, 2.3 + uSeed));
    float jaggedInner = fbm(vec2(vUv.x * 12.0 + uSeed * 1.7, 7.1));
    float radialCenter = vRadial + (jaggedOuter - 0.5) * 0.22;

    float tipTaper = pow(sin(vUv.x * 3.14159265), 0.72);
    float radialMask =
      smoothstep(0.02 + jaggedInner * 0.14, 0.24, radialCenter) *
      (1.0 - smoothstep(0.68 - jaggedOuter * 0.15, 0.98, radialCenter));

    // Layered calligraphy bristle streaks & dry-brush gaps
    float bristleFine = fbm(vec2(vUv.x * 6.5 + uSeed, vRadial * 26.0 + uSeed * 2.9));
    float bristleCoarse = fbm(vec2(vUv.x * 3.2 - uSeed, vRadial * 10.0));
    float dryBrush = smoothstep(
      0.20 + uProgress * 0.44,
      0.70,
      bristleFine * 0.68 + bristleCoarse * 0.32 + tipTaper * 0.46
    );

    float leadMask = 1.0 - smoothstep(head - 0.14, head + 0.02, vUv.x);
    float tailDissolve = smoothstep(tail - 0.30 + bristleFine * 0.26, tail + 0.07, vUv.x);

    float alpha = tipTaper * radialMask * dryBrush * leadMask * tailDissolve;
    if (alpha < 0.035) discard;

    // Multi-tone ink layer: deep black core, frayed gray bleed, porcelain & gold leading edge
    float bleedBand = smoothstep(0.45, 0.85, 1.0 - bristleFine) * 0.42;
    float outerRim = smoothstep(0.66, 0.94, vRadial) * (1.0 - uProgress * 0.65);
    float headGlint = smoothstep(head - 0.16, head - 0.01, vUv.x) * leadMask;

    vec3 color = mix(uInkColor, uTrimColor, bleedBand * (1.0 - tipTaper * 0.4));
    color = mix(color, uHighlightColor, clamp(outerRim * 0.75 + headGlint * 0.9, 0.0, 1.0));
    color = mix(color, uGoldColor, clamp(headGlint * outerRim * 0.72, 0.0, 1.0));

    gl_FragColor = vec4(color, clamp(alpha * 1.32, 0.0, 0.97));
  }
`;

const SIMPLEX_NOISE_GLSL = /* glsl */ `
  vec4 permute(vec4 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

    vec3 i  = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);

    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);

    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;

    i = mod(i, 289.0);
    vec4 p = permute(permute(permute(
              i.z + vec4(0.0, i1.z, i2.z, 1.0))
            + i.y + vec4(0.0, i1.y, i2.y, 1.0))
            + i.x + vec4(0.0, i1.x, i2.x, 1.0));

    float n_ = 1.0 / 7.0;
    vec3 ns = n_ * D.wyz - D.xzx;

    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);

    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);

    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);

    vec4 s0 = floor(b0) * 2.0 + 1.0;
    vec4 s1 = floor(b1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));

    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);

    vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
    p0 *= norm.x;
    p1 *= norm.y;
    p2 *= norm.z;
    p3 *= norm.w;

    vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }

  float inkFbm(vec3 p) {
    float val = 0.0;
    float amp = 0.55;
    for (int i = 0; i < 3; i++) {
      val += amp * snoise(p);
      p *= 2.05;
      amp *= 0.48;
    }
    return val;
  }
`;

const THIGH_LEN = 0.29;
const SHIN_LEN = 0.30;
const HIP_Y = 0.56;
const MAX_LEAN_RAD = (14 * Math.PI) / 180;

/**
 * Stylized 2.5D articulated rig for "The Remnant":
 * - Multi-octave Simplex noise liquid-ink silhouette (#060608)
 * - Porcelain Torn-Page Mask (strictly no horns, no mouth; slit eye + gold fracture)
 * - 2-Bone Analytical IK legs & gait cycle synced to vx with ground ripples
 * - 6-segment Verlet tattered navy cape (#111524 + frayed #8c929d trim)
 * - Engraver's broken stylus held by articulated ink-tendril arm
 * - Continuous ink aura, upward idle drips, footstep/landing/skid/slash-tip splatters
 */
export class PlayerVisuals {
  public readonly root = new THREE.Group();
  private readonly bodyPivot = new THREE.Group();
  private readonly torsoPivot = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly maskGroup = new THREE.Group();
  private readonly armGroup = new THREE.Group();
  private readonly forearmGroup = new THREE.Group();
  private readonly stylusGroup = new THREE.Group();

  private readonly leftLeg: LegRig;
  private readonly rightLeg: LegRig;
  private readonly tatteredHemTendrils: THREE.Mesh[] = [];

  private readonly inkMaterial: THREE.MeshBasicMaterial;
  private readonly inkUniforms = {
    uInkTime: { value: 0 },
    uInkAmp: { value: 0.022 },
  };

  // Tattered 6-segment Verlet cape (6 nodes = 5 articulated spans)
  private readonly capeSegments = 6;
  private readonly capeCols = 5;
  private readonly capeNodes: CapeVerletNode[] = [];
  private readonly capeGeometry: THREE.BufferGeometry;
  private readonly capeMesh: THREE.Mesh;
  private readonly capeEdgeGeometry: THREE.BufferGeometry;
  private readonly capeEdgeMesh: THREE.Line;

  // Living ink particle pools
  private readonly auraPool: InkParticle[] = [];
  private readonly auraMesh: THREE.InstancedMesh;
  private auraSpawnAccum = 0;

  private readonly dripPool: InkParticle[] = [];
  private readonly dripMesh: THREE.InstancedMesh;
  private dripSpawnAccum = 0;

  private readonly splashPool: InkParticle[] = [];
  private readonly splashMesh: THREE.InstancedMesh;

  private readonly ripples: GroundRipple[] = [];
  private rippleCursor = 0;

  private readonly afterimages: AfterimageGhost[] = [];
  private afterimageCursor = 0;

  private readonly slashArcPool: ActiveSlashArc[] = [];
  private slashPoolCursor = 0;

  private readonly tempDummy = new THREE.Object3D();

  // Procedural animation state
  private elapsed = 0;
  private currentYaw = 0.36;
  private currentTorsoLean = 0;
  private squashX = 1;
  private squashY = 1;
  private squashVelX = 0;
  private squashVelY = 0;
  private gaitPhase = 0;
  private prevLeftPhaseSin = 0;
  private prevRightPhaseSin = 0;
  private slashAnimTimer = 0;
  private activeSlashDir: SlashDirection = 'right';

  constructor(private readonly scene: THREE.Scene) {
    this.inkMaterial = this.createLivingInkMaterial();

    this.root.add(this.bodyPivot);

    // Legs attach to bodyPivot at HIP_Y so torso leans independently from grounded footwork
    this.leftLeg = this.createArticulatedLeg(-0.085, 0.025);
    this.rightLeg = this.createArticulatedLeg(0.085, -0.025);
    this.bodyPivot.add(this.leftLeg.hipPivot, this.rightLeg.hipPivot);

    // Upper body pivots at waist/hips so forward 14° lean feels natural
    this.torsoPivot.position.set(0, HIP_Y, 0);
    this.bodyPivot.add(this.torsoPivot);
    this.buildSlenderTorsoAndArms();

    // 6-segment Verlet tattered cape simulated in world space
    const { mesh, geometry, edgeMesh, edgeGeometry } = this.createCapeMeshes();
    this.capeMesh = mesh;
    this.capeGeometry = geometry;
    this.capeEdgeMesh = edgeMesh;
    this.capeEdgeGeometry = edgeGeometry;
    for (let i = 0; i < this.capeSegments; i++) {
      const p = new THREE.Vector3(0, 1.15 - i * 0.18, -0.06);
      this.capeNodes.push({ pos: p.clone(), prev: p.clone() });
    }

    // Continuous Ink-Wisp Aura Pool (48)
    const auraGeo = new THREE.SphereGeometry(0.044, 6, 5);
    const auraMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_SILHOUETTE,
      transparent: true,
      opacity: 0.72,
      fog: false,
    });
    this.auraMesh = new THREE.InstancedMesh(auraGeo, auraMat, 48);
    this.auraMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.auraMesh.frustumCulled = false;
    this.initParticlePool(this.auraPool, 48, this.auraMesh);

    // Upward Idle Drips Pool (32)
    const dripGeo = new THREE.SphereGeometry(0.038, 7, 6);
    const dripMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_SILHOUETTE,
      fog: false,
    });
    this.dripMesh = new THREE.InstancedMesh(dripGeo, dripMat, 32);
    this.dripMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dripMesh.frustumCulled = false;
    this.initParticlePool(this.dripPool, 32, this.dripMesh);

    // Footstep / Landing / Skid / Slash-Tip Splatter Pool (64)
    const splashGeo = new THREE.SphereGeometry(0.04, 6, 5);
    const splashMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_SILHOUETTE,
      fog: false,
    });
    this.splashMesh = new THREE.InstancedMesh(splashGeo, splashMat, 64);
    this.splashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.splashMesh.frustumCulled = false;
    this.initParticlePool(this.splashPool, 64, this.splashMesh);

    // Ground ink-step ripple rings (12)
    const rippleGeo = new THREE.RingGeometry(0.06, 0.11, 20);
    rippleGeo.rotateX(-Math.PI * 0.5);
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: PALETTE.INK_SILHOUETTE,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: false,
      });
      const mesh = new THREE.Mesh(rippleGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.ripples.push({
        mesh,
        material: mat,
        active: false,
        age: 0,
        maxAge: 0.34,
        maxScale: 2.2,
      });
    }

    // Ink Dash Afterimage Ghosts (8 slots -> 5-6 overlapping trails across dash)
    for (let i = 0; i < 8; i++) {
      this.afterimages.push(this.createAfterimageGhost());
    }

    // 3D Calligraphy Brush Slash Arcs
    for (let i = 0; i < 4; i++) {
      this.slashArcPool.push(this.createSlashArcInstance());
    }

    scene.add(this.root);
    scene.add(this.capeMesh);
    scene.add(this.capeEdgeMesh);
    scene.add(this.auraMesh);
    scene.add(this.dripMesh);
    scene.add(this.splashMesh);
  }

  private initParticlePool(
    pool: InkParticle[],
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
        gravity: 0,
        drag: 0,
        age: 0,
        maxAge: 1,
        scaleX: 1,
        scaleY: 1,
        phase: 0,
      });
      this.tempDummy.position.set(0, -100, 0);
      this.tempDummy.scale.setScalar(0.0001);
      this.tempDummy.updateMatrix();
      mesh.setMatrixAt(i, this.tempDummy.matrix);
    }
  }

  private createLivingInkMaterial(): THREE.MeshBasicMaterial {
    const mat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_SILHOUETTE,
      fog: false,
    });
    mat.customProgramCacheKey = () => 'lacuna-simplex-ink-distortion-v2';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uInkTime = this.inkUniforms.uInkTime;
      shader.uniforms.uInkAmp = this.inkUniforms.uInkAmp;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uInkTime;
          uniform float uInkAmp;
          ${SIMPLEX_NOISE_GLSL}
          `
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          vec3 samplePos = transformed * 4.4 + vec3(0.0, -uInkTime * 1.45, uInkTime * 0.65);
          float n1 = inkFbm(samplePos);
          float n2 = inkFbm(samplePos.yzx + vec3(13.7, uInkTime * 0.9, -4.2));
          float n3 = snoise(transformed * 7.5 + vec3(uInkTime * 2.1));
          vec3 inkOffset = normal * (n1 * uInkAmp) + vec3(n2, n1 * 0.6, n3) * (uInkAmp * 0.55);
          transformed += inkOffset;
          `
        );
    };
    return mat;
  }

  private createArticulatedLeg(hipX: number, hipZ: number): LegRig {
    const hipPivot = new THREE.Group();
    hipPivot.position.set(hipX, HIP_Y, hipZ);

    // Tapered slender ink thigh
    const thighGeo = new THREE.CylinderGeometry(0.056, 0.038, THIGH_LEN, 10, 4);
    thighGeo.translate(0, -THIGH_LEN * 0.5, 0);
    const thighMesh = new THREE.Mesh(thighGeo, this.inkMaterial);
    hipPivot.add(thighMesh);

    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -THIGH_LEN, 0);

    // Tapered slender ink shin down to pointed foot tip
    const shinGeo = new THREE.CylinderGeometry(0.036, 0.014, SHIN_LEN, 10, 4);
    shinGeo.translate(0, -SHIN_LEN * 0.5, 0);
    const shinMesh = new THREE.Mesh(shinGeo, this.inkMaterial);
    kneePivot.add(shinMesh);

    hipPivot.add(kneePivot);
    return { hipPivot, kneePivot };
  }

  private buildSlenderTorsoAndArms(): void {
    // Slender tapered ink-wisp torso (origin at HIP_Y = 0.56)
    const torsoGeo = new THREE.CylinderGeometry(0.115, 0.195, 0.68, 16, 8);
    torsoGeo.translate(0, 0.34, 0);
    const torsoMesh = new THREE.Mesh(torsoGeo, this.inkMaterial);
    this.torsoPivot.add(torsoMesh);

    // Narrow hunched cloak mantle around shoulders
    const mantleGeo = new THREE.CylinderGeometry(0.135, 0.215, 0.26, 16, 4);
    mantleGeo.translate(0, 0.57, -0.01);
    const mantleMesh = new THREE.Mesh(mantleGeo, this.inkMaterial);
    this.torsoPivot.add(mantleMesh);

    // Tattered lower ink-wisp coattail tendrils hanging around waist
    const tendrilGeo = new THREE.ConeGeometry(0.058, 0.34, 8, 4);
    tendrilGeo.translate(0, -0.17, 0);
    const tendrilAngles = [-0.9, -0.35, 0.35, 0.9];
    tendrilAngles.forEach((ang, idx) => {
      const mesh = new THREE.Mesh(tendrilGeo, this.inkMaterial);
      mesh.position.set(
        Math.sin(ang) * 0.145,
        0.06,
        -Math.cos(ang) * 0.095
      );
      mesh.rotation.z = Math.sin(ang) * 0.16;
      mesh.scale.set(0.85 + (idx % 2) * 0.25, 0.85 + (idx % 2) * 0.3, 0.75);
      this.torsoPivot.add(mesh);
      this.tatteredHemTendrils.push(mesh);
    });

    // Smooth slender ink head core (strictly NO horns)
    this.headGroup.position.set(0, 0.84, 0);
    const headCoreGeo = new THREE.SphereGeometry(0.165, 16, 12);
    headCoreGeo.scale(0.88, 1.15, 0.88);
    const headCoreMesh = new THREE.Mesh(headCoreGeo, this.inkMaterial);
    headCoreMesh.position.set(0, 0.02, -0.02);
    this.headGroup.add(headCoreMesh);

    // Trailing ink-smoke wisp curling subtly off the back of the head
    const napeWispGeo = new THREE.ConeGeometry(0.065, 0.28, 8, 4);
    napeWispGeo.rotateZ(Math.PI * 0.36);
    napeWispGeo.translate(-0.14, 0.06, -0.08);
    const napeWisp = new THREE.Mesh(napeWispGeo, this.inkMaterial);
    this.headGroup.add(napeWisp);

    // Porcelain Torn-Page Mask (strictly NO horns, NO mouth)
    this.buildPorcelainMask();
    this.headGroup.add(this.maskGroup);
    this.torsoPivot.add(this.headGroup);

    // Articulated ink-tendril arm & Engraver's Broken Stylus
    this.armGroup.position.set(0.05, 0.56, 0.075);
    const upperArmGeo = new THREE.CylinderGeometry(0.036, 0.024, 0.25, 8, 3);
    upperArmGeo.translate(0, -0.125, 0);
    this.armGroup.add(new THREE.Mesh(upperArmGeo, this.inkMaterial));

    this.forearmGroup.position.set(0, -0.24, 0);
    const forearmGeo = new THREE.CylinderGeometry(0.024, 0.015, 0.23, 8, 3);
    forearmGeo.translate(0, -0.115, 0);
    this.forearmGroup.add(new THREE.Mesh(forearmGeo, this.inkMaterial));

    // Engraver's Broken Stylus (dark metallic shaft, ivory parchment grip, snapped pommel, gold nib)
    this.stylusGroup.position.set(0, -0.22, 0.02);

    const metalMat = new THREE.MeshBasicMaterial({ color: 0x1d2330, fog: false });
    const ivoryMat = new THREE.MeshBasicMaterial({ color: PALETTE.PORCELAIN, fog: false });
    const goldMat = new THREE.MeshBasicMaterial({ color: PALETTE.GOLD_CRACK, fog: false });

    // Snapped pommel stub extending slightly behind hand
    const brokenPommelGeo = new THREE.CylinderGeometry(0.022, 0.014, 0.14, 6);
    brokenPommelGeo.rotateZ(-Math.PI * 0.5);
    brokenPommelGeo.translate(-0.07, 0, 0);
    const brokenPommel = new THREE.Mesh(brokenPommelGeo, metalMat);

    // Ivory wrapped grip
    const gripGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.16, 7);
    gripGeo.rotateZ(-Math.PI * 0.5);
    gripGeo.translate(0.08, 0, 0);
    const gripMesh = new THREE.Mesh(gripGeo, ivoryMat);

    // Dark metallic tapered engraving blade
    const shaftGeo = new THREE.CylinderGeometry(0.008, 0.024, 0.62, 6);
    shaftGeo.rotateZ(-Math.PI * 0.5);
    shaftGeo.translate(0.47, 0, 0);
    const shaftMesh = new THREE.Mesh(shaftGeo, metalMat);

    // Sharp gold-inlaid nib tip
    const nibGeo = new THREE.ConeGeometry(0.015, 0.15, 6);
    nibGeo.rotateZ(-Math.PI * 0.5);
    nibGeo.translate(0.84, 0, 0);
    const nibMesh = new THREE.Mesh(nibGeo, goldMat);

    this.stylusGroup.add(brokenPommel, gripMesh, shaftMesh, nibMesh);
    this.forearmGroup.add(this.stylusGroup);
    this.armGroup.add(this.forearmGroup);
    this.torsoPivot.add(this.armGroup);
  }

  private buildPorcelainMask(): void {
    this.maskGroup.position.set(0.02, 0.01, 0.125);
    this.maskGroup.rotation.z = -0.11; // Subtle tilted torn page angle

    const porcelainMat = new THREE.MeshBasicMaterial({
      color: PALETTE.PORCELAIN,
      fog: false,
    });
    const goldMat = new THREE.MeshBasicMaterial({
      color: PALETTE.GOLD_CRACK,
      fog: false,
    });
    const slitEyeMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_SILHOUETTE,
      fog: false,
    });

    // Asymmetric torn-page corner mask (strictly NO horns and NO mouth)
    const maskShape = new THREE.Shape();
    // Top-left intact corner -> curved left cheek -> pointed lower chin corner
    maskShape.moveTo(-0.135, 0.215);
    maskShape.bezierCurveTo(-0.175, 0.07, -0.155, -0.09, -0.02, -0.235);
    // Lower-right curve ascending to jagged diagonal torn-paper edge
    maskShape.bezierCurveTo(0.095, -0.16, 0.155, -0.04, 0.165, 0.02);
    // Jagged torn-page notches across top-right corner
    maskShape.lineTo(0.115, 0.075);
    maskShape.lineTo(0.145, 0.115);
    maskShape.lineTo(0.072, 0.152);
    maskShape.lineTo(0.095, 0.195);
    maskShape.lineTo(0.018, 0.205);
    maskShape.lineTo(-0.022, 0.228);
    maskShape.lineTo(-0.135, 0.215);

    const extrudeGeo = new THREE.ExtrudeGeometry(maskShape, {
      depth: 0.052,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.014,
      bevelSegments: 2,
      curveSegments: 14,
    });
    extrudeGeo.center();
    const maskPlate = new THREE.Mesh(extrudeGeo, porcelainMat);
    maskPlate.scale.set(0.92, 1.0, 0.9);
    this.maskGroup.add(maskPlate);

    // One sharp dark slit eye on the intact left/front half (no mouth!)
    const eyeShape = new THREE.Shape();
    eyeShape.moveTo(0, -0.062);
    eyeShape.quadraticCurveTo(0.026, 0.0, 0.004, 0.068);
    eyeShape.quadraticCurveTo(-0.024, 0.0, 0, -0.062);
    const eyeGeo = new THREE.ShapeGeometry(eyeShape);
    const eyeMesh = new THREE.Mesh(eyeGeo, slitEyeMat);
    eyeMesh.position.set(-0.048, 0.025, 0.046);
    eyeMesh.rotation.z = 0.12;
    this.maskGroup.add(eyeMesh);

    // Glowing golden fracture running down the torn right side
    const crackPts = [
      new THREE.Vector3(0.072, 0.152, 0.046),
      new THREE.Vector3(0.045, 0.088, 0.050),
      new THREE.Vector3(0.082, 0.025, 0.050),
      new THREE.Vector3(0.036, -0.055, 0.050),
      new THREE.Vector3(0.062, -0.135, 0.045),
    ];
    const crackCurve = new THREE.CatmullRomCurve3(crackPts, false, 'centripetal', 0.1);
    const crackGeo = new THREE.TubeGeometry(crackCurve, 18, 0.012, 5, false);
    this.maskGroup.add(new THREE.Mesh(crackGeo, goldMat));

    // Fine gold fracture hairline branch
    const branchPts = [
      new THREE.Vector3(0.062, 0.04, 0.050),
      new THREE.Vector3(0.125, -0.01, 0.044),
    ];
    const branchGeo = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(branchPts),
      6,
      0.0075,
      4,
      false
    );
    this.maskGroup.add(new THREE.Mesh(branchGeo, goldMat));
  }

  private createCapeMeshes(): {
    mesh: THREE.Mesh;
    geometry: THREE.BufferGeometry;
    edgeMesh: THREE.Line;
    edgeGeometry: THREE.BufferGeometry;
  } {
    const rows = this.capeSegments; // 6 segments
    const cols = this.capeCols; // 5 columns for tattered multi-notch silhouette
    const positions = new Float32Array(rows * cols * 3);
    const colors = new Float32Array(rows * cols * 3);
    const indices: number[] = [];

    const innerColor = new THREE.Color(PALETTE.NAVY_CAPE);
    const edgeColor = new THREE.Color(PALETTE.NAVY_CAPE_EDGE);

    for (let r = 0; r < rows; r++) {
      const t = r / (rows - 1);
      for (let c = 0; c < cols; c++) {
        const idx = (r * cols + c) * 3;
        const isEdge = c === 0 || c === cols - 1;
        const blend = isEdge ? 0.18 + t * 0.18 : t * 0.05;
        const col = innerColor.clone().lerp(edgeColor, blend);
        colors[idx] = col.r;
        colors[idx + 1] = col.g;
        colors[idx + 2] = col.b;
      }
    }

    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        const b = r * cols + c + 1;
        const d = (r + 1) * cols + c;
        const e = (r + 1) * cols + c + 1;
        indices.push(a, d, b);
        indices.push(b, d, e);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(indices);

    const material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      fog: false,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;

    // Frayed pale-gray paper trim tracing left edge -> tattered bottom hem -> right edge
    const outlineVertexCount = rows * 2 + (cols - 2);
    const edgePositions = new Float32Array(outlineVertexCount * 3);
    const edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute('position', new THREE.BufferAttribute(edgePositions, 3));
    const edgeMat = new THREE.LineBasicMaterial({
      color: PALETTE.NAVY_CAPE_EDGE,
      transparent: true,
      opacity: 0.72,
      fog: false,
    });
    const edgeMesh = new THREE.Line(edgeGeometry, edgeMat);
    edgeMesh.frustumCulled = false;

    return { mesh, geometry, edgeMesh, edgeGeometry };
  }

  private createAfterimageGhost(): AfterimageGhost {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_SILHOUETTE,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    const maskMat = new THREE.MeshBasicMaterial({
      color: PALETTE.PORCELAIN,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    const capeMat = new THREE.MeshBasicMaterial({
      color: PALETTE.NAVY_CAPE,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });

    const torsoGeo = new THREE.CylinderGeometry(0.115, 0.21, 1.05, 8);
    torsoGeo.translate(0, 0.78, 0);
    const torso = new THREE.Mesh(torsoGeo, bodyMat);

    const headGeo = new THREE.SphereGeometry(0.16, 8, 7);
    headGeo.scale(0.9, 1.15, 0.88);
    headGeo.translate(0.02, 1.40, 0.08);
    const head = new THREE.Mesh(headGeo, maskMat);

    // Clone topology of the 6-segment cape so ghost captures live cape silhouette
    const capePos = new Float32Array(this.capeSegments * this.capeCols * 3);
    const capeGeo = new THREE.BufferGeometry();
    capeGeo.setAttribute('position', new THREE.BufferAttribute(capePos, 3));
    capeGeo.setIndex(this.capeGeometry.getIndex()!);
    const capeGhostMesh = new THREE.Mesh(capeGeo, capeMat);
    capeGhostMesh.frustumCulled = false;

    const charWrapper = new THREE.Group();
    charWrapper.add(torso, head);
    group.add(charWrapper, capeGhostMesh);
    group.visible = false;
    this.scene.add(group);

    return {
      group,
      bodyMat,
      maskMat,
      capeMat,
      capeGeo,
      age: 0,
      maxAge: 0.22,
      active: false,
    };
  }

  private createSlashArcInstance(): ActiveSlashArc {
    const segsU = 30;
    const segsV = 6;
    const positions = new Float32Array((segsU + 1) * (segsV + 1) * 3);
    const uvs = new Float32Array((segsU + 1) * (segsV + 1) * 2);
    const indices: number[] = [];

    const startAngle = -Math.PI * 0.50;
    const endAngle = Math.PI * 0.50;
    const innerR = SLASH_RANGE * 0.42;
    const outerR = SLASH_RANGE * 1.10;

    let ptr = 0;
    let uvPtr = 0;
    for (let iu = 0; iu <= segsU; iu++) {
      const u = iu / segsU;
      const theta = THREE.MathUtils.lerp(startAngle, endAngle, u);
      const widthScale = Math.sin(u * Math.PI);
      const localInner = THREE.MathUtils.lerp(outerR * 0.85, innerR, widthScale);
      const zCurve = Math.sin(u * Math.PI) * 0.24 - 0.06;

      for (let iv = 0; iv <= segsV; iv++) {
        const v = iv / segsV;
        const r = THREE.MathUtils.lerp(localInner, outerR, v);
        positions[ptr++] = Math.cos(theta) * r;
        positions[ptr++] = Math.sin(theta) * r;
        positions[ptr++] = zCurve * (0.4 + 0.6 * v);

        uvs[uvPtr++] = u;
        uvs[uvPtr++] = v;
      }
    }

    for (let iu = 0; iu < segsU; iu++) {
      for (let iv = 0; iv < segsV; iv++) {
        const a = iu * (segsV + 1) + iv;
        const b = (iu + 1) * (segsV + 1) + iv;
        const c = iu * (segsV + 1) + iv + 1;
        const d = (iu + 1) * (segsV + 1) + iv + 1;
        indices.push(a, b, c);
        indices.push(b, d, c);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(indices);

    const material = new THREE.ShaderMaterial({
      vertexShader: SLASH_VERTEX_SHADER,
      fragmentShader: SLASH_FRAGMENT_SHADER,
      uniforms: {
        uProgress: { value: 0 },
        uSeed: { value: 1 },
        uInkColor: { value: new THREE.Color(PALETTE.INK_SILHOUETTE) },
        uTrimColor: { value: new THREE.Color(PALETTE.NAVY_CAPE_EDGE) },
        uHighlightColor: { value: new THREE.Color(PALETTE.PORCELAIN) },
        uGoldColor: { value: new THREE.Color(PALETTE.GOLD_CRACK) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.visible = false;
    mesh.frustumCulled = false;
    this.scene.add(mesh);

    return {
      mesh,
      material,
      age: 0,
      duration: SLASH_ARC_DURATION,
      active: false,
      originX: 0,
      originY: 0,
      direction: 'right',
      splatterTimer: 0,
    };
  }

  public onJumpLaunch(x: number, y: number): void {
    this.squashX = 0.86;
    this.squashY = 1.18;
    this.squashVelX = 0;
    this.squashVelY = 0;
    this.spawnGroundRipple(x, y, 1.8);
    this.spawnSplashBurst(x, y + 0.04, 7, 2.4, 2.2, 0.28);
  }

  public onTurnSkid(x: number, y: number, prevMoveDir: 1 | -1): void {
    this.spawnGroundRipple(x, y, 1.5);
    for (let i = 0; i < 9; i++) {
      this.spawnInkSplash(
        x + (Math.random() - 0.5) * 0.24,
        y + 0.05 + Math.random() * 0.1,
        prevMoveDir * (2.0 + Math.random() * 2.8),
        0.9 + Math.random() * 1.9,
        0.5 + Math.random() * 0.65
      );
    }
  }

  public spawnSlashArc(x: number, y: number, direction: SlashDirection): void {
    const arc = this.slashArcPool[this.slashPoolCursor];
    this.slashPoolCursor = (this.slashPoolCursor + 1) % this.slashArcPool.length;

    arc.active = true;
    arc.age = 0;
    arc.duration = SLASH_ARC_DURATION;
    arc.originX = x;
    arc.originY = y + 0.86;
    arc.direction = direction;
    arc.splatterTimer = 0;
    arc.material.uniforms.uProgress.value = 0;
    arc.material.uniforms.uSeed.value = Math.random() * 50.0;

    arc.mesh.position.set(x, y + 0.86, 0.14);
    arc.mesh.rotation.set(0, 0, 0);
    arc.mesh.scale.set(1, 1, 1);

    switch (direction) {
      case 'right':
        arc.mesh.rotation.z = 0;
        break;
      case 'left':
        arc.mesh.rotation.z = Math.PI;
        arc.mesh.scale.y = -1;
        break;
      case 'up':
        arc.mesh.rotation.z = Math.PI * 0.5;
        break;
      case 'down':
        arc.mesh.rotation.z = -Math.PI * 0.5;
        break;
    }

    arc.mesh.visible = true;
    this.slashAnimTimer = SLASH_ARC_DURATION;
    this.activeSlashDir = direction;

    // Initial burst of ink splatters flying off the stylus swing
    this.emitSlashTipSplatters(arc, 0.25, 6);
  }

  public spawnDashAfterimage(x: number, y: number, facing: 1 | -1): void {
    const ghost = this.afterimages[this.afterimageCursor];
    this.afterimageCursor = (this.afterimageCursor + 1) % this.afterimages.length;

    ghost.active = true;
    ghost.age = 0;
    ghost.group.visible = true;

    const charWrapper = ghost.group.children[0];
    charWrapper.position.set(x, y, -0.06);
    charWrapper.rotation.set(0, facing * 0.36, -facing * 0.26);
    charWrapper.scale.set(1.04, 0.94, 1);

    // Copy live world-space 6-segment cape vertices into ghost cape snapshot
    const liveAttr = this.capeGeometry.getAttribute('position') as THREE.BufferAttribute;
    const ghostAttr = ghost.capeGeo.getAttribute('position') as THREE.BufferAttribute;
    (ghostAttr.array as Float32Array).set(liveAttr.array as Float32Array);
    ghostAttr.needsUpdate = true;

    ghost.bodyMat.opacity = 0.58;
    ghost.maskMat.opacity = 0.36;
    ghost.capeMat.opacity = 0.52;
  }

  public snapCapeTo(x: number, y: number, facing: 1 | -1): void {
    for (let i = 0; i < this.capeSegments; i++) {
      const px = x - facing * (0.08 + i * 0.08);
      const py = y + 1.15 - i * 0.17;
      const pz = -0.07 - i * 0.015;
      this.capeNodes[i].pos.set(px, py, pz);
      this.capeNodes[i].prev.set(px, py, pz);
    }
    this.updateCapeGeometry(facing, 0, 0);
  }

  public update(dt: number, state: PlayerVisualState): void {
    this.elapsed += dt;
    this.inkUniforms.uInkTime.value = this.elapsed;

    // Landing squash proportional to fall speed, recovering smoothly over ~0.14s
    if (state.landingImpactSpeed > 1.0) {
      const impactNorm = THREE.MathUtils.clamp((state.landingImpactSpeed - 4) / 18, 0, 1);
      this.squashY = THREE.MathUtils.lerp(0.88, 0.74, impactNorm);
      this.squashX = THREE.MathUtils.lerp(1.12, 1.24, impactNorm);
      this.squashVelX = 0;
      this.squashVelY = 0;

      const splashCount = Math.round(8 + impactNorm * 10);
      this.spawnGroundRipple(state.x, state.y, 2.2 + impactNorm * 1.4);
      this.spawnSplashBurst(state.x, state.y + 0.04, splashCount, 3.6 + impactNorm * 2.5, 2.6, 0.36);
    }

    // Spring-damped squash/stretch recovery (~0.14s settle)
    const springK = 520.0;
    const springDamp = 32.0;
    const ax = (1 - this.squashX) * springK - this.squashVelX * springDamp;
    const ay = (1 - this.squashY) * springK - this.squashVelY * springDamp;
    this.squashVelX += ax * dt;
    this.squashVelY += ay * dt;
    this.squashX = THREE.MathUtils.clamp(this.squashX + this.squashVelX * dt, 0.7, 1.35);
    this.squashY = THREE.MathUtils.clamp(this.squashY + this.squashVelY * dt, 0.7, 1.35);

    // Smooth 2.5D turnaround toward camera
    const targetYaw = state.facing * 0.36;
    this.currentYaw = THREE.MathUtils.lerp(
      this.currentYaw,
      targetYaw,
      1 - Math.exp(-18 * dt)
    );

    // Forward torso lean up to 14° proportional to vx (or steeper during Dash)
    const speedRatio = THREE.MathUtils.clamp(state.vx / MAX_RUN_SPEED, -1, 1);
    let targetLean = -speedRatio * MAX_LEAN_RAD;
    if (state.isDashing) {
      targetLean = -state.facing * (MAX_LEAN_RAD * 1.65);
    } else if (state.isSkidding) {
      targetLean = state.facing * 0.14;
    }
    this.currentTorsoLean = THREE.MathUtils.lerp(
      this.currentTorsoLean,
      targetLean,
      1 - Math.exp(-20 * dt)
    );

    this.root.position.set(state.x, state.y, 0);
    this.bodyPivot.rotation.y = this.currentYaw;
    this.bodyPivot.scale.set(this.squashX, this.squashY, 1);
    this.torsoPivot.rotation.z = this.currentTorsoLean;

    // Subtle idle breath & vertical stride bob
    const speedNorm = Math.min(Math.abs(state.vx) / MAX_RUN_SPEED, 1);
    if (state.isGrounded && speedNorm > 0.05 && !state.isDashing && !state.isSkidding) {
      // Sync gait phase directly to horizontal velocity so feet never slide
      this.gaitPhase += (Math.abs(state.vx) / 0.42) * dt * Math.PI;
      this.torsoPivot.position.y = HIP_Y + Math.abs(Math.cos(this.gaitPhase)) * 0.042 * speedNorm;
    } else if (state.isGrounded && !state.isDashing) {
      this.torsoPivot.position.y = HIP_Y + Math.sin(this.elapsed * 2.4) * 0.022;
    } else {
      this.torsoPivot.position.y = HIP_Y;
    }

    // Gentle sway on tattered cloak hem tendrils
    for (let i = 0; i < this.tatteredHemTendrils.length; i++) {
      const tendril = this.tatteredHemTendrils[i];
      tendril.rotation.z =
        -state.vx * 0.04 + Math.sin(this.elapsed * 5.2 + i * 1.4) * (0.08 + speedNorm * 0.12);
    }

    // Articulated 2-Bone Leg IK + Footstep Ink Splashes
    this.updateArticulatedLegs(dt, state, speedNorm);

    // Articulated Arm & Engraver's Broken Stylus
    this.updateArmAndStylus(dt, state, speedNorm);

    // 6-Segment Verlet Cape
    this.updateCapeVerlet(dt, state);

    // Living Ink Particles, Ripples, Ghosts, and Brush Slash Arcs
    this.updateAuraParticles(dt, state);
    this.updateUpwardDrips(dt, state);
    this.updateSplashes(dt);
    this.updateRipples(dt);
    this.updateAfterimages(dt);
    this.updateSlashArcs(dt);
  }

  private updateArticulatedLegs(
    dt: number,
    state: PlayerVisualState,
    speedNorm: number
  ): void {
    const f = state.facing;
    let leftFootX = -0.07;
    let leftFootY = 0;
    let rightFootX = 0.07;
    let rightFootY = 0;

    if (state.isDashing) {
      // Streamlined horizontal trail during dash
      leftFootX = -f * 0.34;
      leftFootY = 0.24;
      rightFootX = -f * 0.22;
      rightFootY = 0.16;
    } else if (!state.isGrounded) {
      // Airborne: tuck knees upward on jump rise, extend downward on fall
      const riseFactor = THREE.MathUtils.clamp(state.vy / 16.0, -1, 1);
      if (riseFactor > 0) {
        leftFootX = f * 0.12;
        leftFootY = 0.18 + riseFactor * 0.12;
        rightFootX = -f * 0.10;
        rightFootY = 0.08 + riseFactor * 0.09;
      } else {
        const fallFactor = -riseFactor;
        leftFootX = f * 0.04 - state.vx * 0.02;
        leftFootY = 0.02 - fallFactor * 0.04;
        rightFootX = -f * 0.08 - state.vx * 0.02;
        rightFootY = 0.06 - fallFactor * 0.03;
      }
    } else if (state.isSkidding) {
      // Turn-around heel brace pose
      leftFootX = f * 0.19;
      leftFootY = 0.01;
      rightFootX = -f * 0.17;
      rightFootY = 0.03;
    } else if (speedNorm > 0.06) {
      // Smooth alternating stride cycle driven directly by vx
      const strideLen = 0.24 * speedNorm;
      const liftH = 0.21 * speedNorm;

      const sL = Math.sin(this.gaitPhase);
      const cL = Math.cos(this.gaitPhase);
      const sR = Math.sin(this.gaitPhase + Math.PI);
      const cR = Math.cos(this.gaitPhase + Math.PI);

      leftFootX = f * cL * strideLen;
      leftFootY = Math.max(0, sL) * liftH;

      rightFootX = f * cR * strideLen;
      rightFootY = Math.max(0, sR) * liftH;

      // Detect exact foot plant transitions to trigger ink step ripples & splashes
      if (this.prevLeftPhaseSin > 0 && sL <= 0) {
        this.spawnGroundRipple(state.x + leftFootX * 0.5, state.y, 1.35);
        this.spawnSplashBurst(state.x + leftFootX * 0.4, state.y + 0.02, 4, 1.6, 1.5, 0.22);
      }
      if (this.prevRightPhaseSin > 0 && sR <= 0) {
        this.spawnGroundRipple(state.x + rightFootX * 0.5, state.y, 1.35);
        this.spawnSplashBurst(state.x + rightFootX * 0.4, state.y + 0.02, 4, 1.6, 1.5, 0.22);
      }

      this.prevLeftPhaseSin = sL;
      this.prevRightPhaseSin = sR;
    } else {
      // Idle stance with subtle weight shift
      const shift = Math.sin(this.elapsed * 1.8) * 0.018;
      leftFootX = -0.08 + shift;
      leftFootY = 0;
      rightFootX = 0.08 + shift;
      rightFootY = 0;
      this.prevLeftPhaseSin = 0;
      this.prevRightPhaseSin = 0;
    }

    const hipPosY = this.torsoPivot.position.y;
    this.solveLegIK(this.leftLeg, -0.075, hipPosY, leftFootX, leftFootY, f, dt);
    this.solveLegIK(this.rightLeg, 0.075, hipPosY, rightFootX, rightFootY, f, dt);
  }

  private solveLegIK(
    leg: LegRig,
    hipX: number,
    hipY: number,
    targetX: number,
    targetY: number,
    facing: 1 | -1,
    dt: number
  ): void {
    leg.hipPivot.position.y = hipY;
    const dx = targetX - hipX;
    const dy = targetY - hipY;

    const maxReach = THIGH_LEN + SHIN_LEN - 0.015;
    const dist = THREE.MathUtils.clamp(Math.hypot(dx, dy), 0.1, maxReach);

    // Angle measured from downward -Y toward +X
    const phi = Math.atan2(dx, -dy);

    const cosAlpha = THREE.MathUtils.clamp(
      (THIGH_LEN * THIGH_LEN + dist * dist - SHIN_LEN * SHIN_LEN) / (2 * THIGH_LEN * dist),
      -1,
      1
    );
    const alpha = Math.acos(cosAlpha);

    const cosKnee = THREE.MathUtils.clamp(
      (THIGH_LEN * THIGH_LEN + SHIN_LEN * SHIN_LEN - dist * dist) / (2 * THIGH_LEN * SHIN_LEN),
      -1,
      1
    );
    const kneeInterior = Math.acos(cosKnee);

    const targetHipAngle = phi + alpha * facing;
    const targetKneeAngle = -(Math.PI - kneeInterior) * facing;

    const rate = 1 - Math.exp(-32 * dt);
    leg.hipPivot.rotation.z = THREE.MathUtils.lerp(
      leg.hipPivot.rotation.z,
      targetHipAngle,
      rate
    );
    leg.kneePivot.rotation.z = THREE.MathUtils.lerp(
      leg.kneePivot.rotation.z,
      targetKneeAngle,
      rate
    );
  }

  private updateArmAndStylus(
    dt: number,
    state: PlayerVisualState,
    speedNorm: number
  ): void {
    const rate = 1 - Math.exp(-26 * dt);
    const f = state.facing;

    if (this.slashAnimTimer > 0) {
      this.slashAnimTimer = Math.max(0, this.slashAnimTimer - dt);
      const t = 1 - this.slashAnimTimer / SLASH_ARC_DURATION;
      if (this.activeSlashDir === 'up') {
        this.armGroup.rotation.z = THREE.MathUtils.lerp(0.5, 2.45, t);
        this.forearmGroup.rotation.z = 0.25;
      } else if (this.activeSlashDir === 'down') {
        this.armGroup.rotation.z = THREE.MathUtils.lerp(-0.15, -2.05, t);
        this.forearmGroup.rotation.z = -0.2;
      } else {
        this.armGroup.rotation.z = f * THREE.MathUtils.lerp(1.55, -0.95, t);
        this.forearmGroup.rotation.z = f * 0.25;
      }
      this.stylusGroup.rotation.z = f > 0 ? -0.1 : Math.PI + 0.1;
    } else if (state.isDashing) {
      this.armGroup.rotation.z = THREE.MathUtils.lerp(this.armGroup.rotation.z, -f * 0.9, rate);
      this.forearmGroup.rotation.z = THREE.MathUtils.lerp(this.forearmGroup.rotation.z, -f * 0.2, rate);
      this.stylusGroup.rotation.z = f > 0 ? -0.55 : Math.PI + 0.55;
    } else {
      const idleBreath = Math.sin(this.elapsed * 2.4) * 0.05;
      const runPump = Math.sin(this.gaitPhase) * 0.26 * speedNorm;
      const targetShoulder = f * (-0.36 - speedNorm * 0.34) + runPump + idleBreath;
      const targetElbow = f * (0.28 + speedNorm * 0.18);

      this.armGroup.rotation.z = THREE.MathUtils.lerp(
        this.armGroup.rotation.z,
        targetShoulder,
        rate
      );
      this.forearmGroup.rotation.z = THREE.MathUtils.lerp(
        this.forearmGroup.rotation.z,
        targetElbow,
        rate
      );
      this.stylusGroup.rotation.z = f > 0 ? -0.35 : Math.PI + 0.35;
    }
  }

  private updateCapeVerlet(dt: number, state: PlayerVisualState): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.033);
    const anchorX = state.x - state.facing * 0.09;
    const anchorY = state.y + this.torsoPivot.position.y + 0.59;
    const anchorZ = -0.055;

    this.capeNodes[0].pos.set(anchorX, anchorY, anchorZ);
    this.capeNodes[0].prev.set(anchorX, anchorY, anchorZ);

    const damping = 0.86;
    const segLen = 0.205;
    const windX = -state.vx * 3.8 - state.facing * (2.6 + (state.isDashing ? 8.0 : 0));
    const windY = -state.vy * 1.4 - 14.5;

    // Verlet integration step
    for (let i = 1; i < this.capeSegments; i++) {
      const node = this.capeNodes[i];
      const velX = (node.pos.x - node.prev.x) * damping;
      const velY = (node.pos.y - node.prev.y) * damping;
      const velZ = (node.pos.z - node.prev.z) * damping;

      node.prev.copy(node.pos);

      const turb =
        Math.sin(this.elapsed * 8.2 - i * 1.15) * (1.8 + Math.abs(state.vx) * 0.7) +
        Math.cos(this.elapsed * 14.3 + i * 1.7) * 0.85;
      const turbZ = Math.cos(this.elapsed * 6.4 - i * 0.9) * 0.55;

      node.pos.x += velX + (windX + turb) * safeDt * safeDt * 18.0;
      node.pos.y += velY + windY * safeDt * safeDt * 18.0;
      node.pos.z += velZ + turbZ * safeDt * safeDt * 12.0 - 0.002 * i;
    }

    // 4 constraint relaxation passes for fluid non-stretching cloth
    for (let iter = 0; iter < 4; iter++) {
      this.capeNodes[0].pos.set(anchorX, anchorY, anchorZ);
      for (let i = 1; i < this.capeSegments; i++) {
        const prev = this.capeNodes[i - 1].pos;
        const curr = this.capeNodes[i].pos;
        const dx = curr.x - prev.x;
        const dy = curr.y - prev.y;
        const dz = curr.z - prev.z;
        const dist = Math.hypot(dx, dy, dz) || 0.0001;
        const diff = (dist - segLen) / dist;

        if (i === 1) {
          curr.x -= dx * diff;
          curr.y -= dy * diff;
          curr.z -= dz * diff;
        } else {
          prev.x += dx * diff * 0.25;
          prev.y += dy * diff * 0.25;
          prev.z += dz * diff * 0.25;
          curr.x -= dx * diff * 0.75;
          curr.y -= dy * diff * 0.75;
          curr.z -= dz * diff * 0.75;
        }

        if (curr.y < state.y + 0.04) {
          curr.y = state.y + 0.04;
        }
      }
    }

    this.updateCapeGeometry(state.facing, state.vx, state.vy);
  }

  private updateCapeGeometry(facing: 1 | -1, vx: number, vy: number): void {
    const posAttr = this.capeGeometry.getAttribute('position') as THREE.BufferAttribute;
    const edgeAttr = this.capeEdgeGeometry.getAttribute('position') as THREE.BufferAttribute;
    const speedFlare = Math.min(Math.hypot(vx, vy) * 0.026, 0.20);
    const cols = this.capeCols; // 5 columns

    // Tattered serrated lengths at bottom hem for columns 0..4
    const hemTatterOffsets = [-0.08, 0.05, -0.03, 0.07, -0.06];

    for (let r = 0; r < this.capeSegments; r++) {
      const node = this.capeNodes[r].pos;
      const t = r / (this.capeSegments - 1);
      const halfSpan = 0.125 + t * (0.24 + speedFlare);

      for (let c = 0; c < cols; c++) {
        const uCol = (c / (cols - 1)) * 2 - 1; // -1 .. +1
        const spreadX = -facing * Math.abs(uCol) * halfSpan * 0.45;
        const spreadZ = uCol * halfSpan * 0.85;
        const tatterDrop = r === this.capeSegments - 1 ? hemTatterOffsets[c] : 0;

        const idx = (r * cols + c) * 3;
        posAttr.array[idx] = node.x + spreadX - facing * tatterDrop * 0.4;
        posAttr.array[idx + 1] = Math.max(0.03, node.y - tatterDrop);
        posAttr.array[idx + 2] = node.z + spreadZ;
      }
    }

    // Build continuous frayed border trace: left edge (0..rows-1) -> bottom hem (1..cols-2) -> right edge (rows-1..0)
    let ePtr = 0;
    for (let r = 0; r < this.capeSegments; r++) {
      const idx = (r * cols + 0) * 3;
      edgeAttr.array[ePtr++] = posAttr.array[idx];
      edgeAttr.array[ePtr++] = posAttr.array[idx + 1];
      edgeAttr.array[ePtr++] = posAttr.array[idx + 2];
    }
    for (let c = 1; c < cols - 1; c++) {
      const idx = ((this.capeSegments - 1) * cols + c) * 3;
      edgeAttr.array[ePtr++] = posAttr.array[idx];
      edgeAttr.array[ePtr++] = posAttr.array[idx + 1];
      edgeAttr.array[ePtr++] = posAttr.array[idx + 2];
    }
    for (let r = this.capeSegments - 1; r >= 0; r--) {
      const idx = (r * cols + (cols - 1)) * 3;
      edgeAttr.array[ePtr++] = posAttr.array[idx];
      edgeAttr.array[ePtr++] = posAttr.array[idx + 1];
      edgeAttr.array[ePtr++] = posAttr.array[idx + 2];
    }

    posAttr.needsUpdate = true;
    edgeAttr.needsUpdate = true;
  }

  private updateAuraParticles(dt: number, state: PlayerVisualState): void {
    const rate = state.isDashing ? 70.0 : 22.0 + Math.abs(state.vx) * 3.5;
    this.auraSpawnAccum += dt * rate;
    while (this.auraSpawnAccum >= 1) {
      this.auraSpawnAccum -= 1;
      const slot = this.auraPool.find((p) => !p.active);
      if (!slot) break;

      // Alternate emission between body cloak and tattered cape edges
      const fromCape = Math.random() > 0.45;
      const capeNode = this.capeNodes[2 + Math.floor(Math.random() * (this.capeSegments - 2))].pos;
      slot.active = true;
      slot.age = 0;
      slot.maxAge = 0.35 + Math.random() * 0.38;
      slot.x = fromCape
        ? capeNode.x + (Math.random() - 0.5) * 0.24
        : state.x + (Math.random() - 0.5) * 0.32;
      slot.y = fromCape
        ? capeNode.y + (Math.random() - 0.5) * 0.14
        : state.y + 0.42 + Math.random() * 0.85;
      slot.z = fromCape ? capeNode.z + (Math.random() - 0.5) * 0.2 : (Math.random() - 0.5) * 0.2;
      slot.vx = -state.vx * 0.18 + (Math.random() - 0.5) * 0.45;
      slot.vy = 0.28 + Math.random() * 0.55;
      slot.vz = (Math.random() - 0.5) * 0.2;
      slot.gravity = 0;
      slot.drag = 1.6;
      slot.scaleX = 0.45 + Math.random() * 0.7;
      slot.scaleY = slot.scaleX * (1.2 + Math.random() * 0.7);
      slot.phase = Math.random() * Math.PI * 2;
    }

    this.stepInstancedPool(dt, this.auraPool, this.auraMesh, true);
  }

  private updateUpwardDrips(dt: number, state: PlayerVisualState): void {
    // Emit upward ink droplets when idle or moving slowly (|vx| < 1.0)
    if (Math.abs(state.vx) < 1.0 && !state.isDashing) {
      this.dripSpawnAccum += dt * 18.0;
      while (this.dripSpawnAccum >= 1) {
        this.dripSpawnAccum -= 1;
        const slot = this.dripPool.find((d) => !d.active);
        if (!slot) break;

        slot.active = true;
        slot.age = 0;
        slot.maxAge = 0.72 + Math.random() * 0.65;
        slot.x = state.x + (Math.random() - 0.5) * 0.42;
        slot.y = state.y + 0.55 + Math.random() * 0.75;
        slot.z = (Math.random() - 0.5) * 0.22;
        slot.vx = (Math.random() - 0.5) * 0.16;
        // Required upward drift: +0.5 to +1.3 units/s
        slot.vy = 0.5 + Math.random() * 0.8;
        slot.vz = 0;
        slot.gravity = 0;
        slot.drag = 0.2;
        slot.scaleX = 0.55 + Math.random() * 0.65;
        slot.scaleY = slot.scaleX * 1.45;
        slot.phase = Math.random() * Math.PI * 2;
      }
    }

    this.stepInstancedPool(dt, this.dripPool, this.dripMesh, true);
  }

  private updateSplashes(dt: number): void {
    this.stepInstancedPool(dt, this.splashPool, this.splashMesh, false);
  }

  private stepInstancedPool(
    dt: number,
    pool: InkParticle[],
    mesh: THREE.InstancedMesh,
    swirlDrift: boolean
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

      const life = 1 - p.age / p.maxAge;
      if (p.gravity !== 0) {
        p.vy -= p.gravity * dt;
      }
      if (p.drag > 0) {
        const d = Math.exp(-p.drag * dt);
        p.vx *= d;
        p.vz *= d;
      }

      const swirl = swirlDrift ? Math.sin(this.elapsed * 5.4 + p.phase) * 0.16 : 0;
      p.x += (p.vx + swirl) * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      if (!swirlDrift && p.y < 0.015) {
        p.y = 0.015;
        p.vy = Math.abs(p.vy) * 0.2;
        p.vx *= 0.6;
      }

      const envelope = swirlDrift
        ? Math.sin(life * Math.PI * 0.72 + 0.14)
        : life;
      this.tempDummy.position.set(p.x, p.y, p.z);
      this.tempDummy.scale.set(
        p.scaleX * envelope,
        p.scaleY * envelope,
        p.scaleX * envelope
      );
      this.tempDummy.updateMatrix();
      mesh.setMatrixAt(i, this.tempDummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  private spawnSplashBurst(
    x: number,
    y: number,
    count: number,
    spreadVx: number,
    spreadVy: number,
    maxAgeBase: number
  ): void {
    for (let i = 0; i < count; i++) {
      this.spawnInkSplash(
        x + (Math.random() - 0.5) * 0.28,
        y,
        (Math.random() - 0.5) * spreadVx * 2,
        0.5 + Math.random() * spreadVy,
        maxAgeBase + Math.random() * 0.2
      );
    }
  }

  private spawnInkSplash(
    x: number,
    y: number,
    vx: number,
    vy: number,
    maxAge: number
  ): void {
    const slot = this.splashPool.find((p) => !p.active);
    if (!slot) return;

    slot.active = true;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.x = x;
    slot.y = y;
    slot.z = (Math.random() - 0.5) * 0.18;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = (Math.random() - 0.5) * 1.4;
    slot.gravity = 16.0;
    slot.drag = 1.2;
    slot.scaleX = 0.55 + Math.random() * 0.75;
    slot.scaleY = slot.scaleX;
    slot.phase = 0;
  }

  private spawnGroundRipple(x: number, y: number, maxScale: number): void {
    const r = this.ripples[this.rippleCursor];
    this.rippleCursor = (this.rippleCursor + 1) % this.ripples.length;

    r.active = true;
    r.age = 0;
    r.maxAge = 0.32;
    r.maxScale = maxScale;
    r.mesh.visible = true;
    r.mesh.position.set(x, y + 0.012, 0.04);
    r.mesh.scale.setScalar(0.5);
    r.material.opacity = 0.65;
  }

  private updateRipples(dt: number): void {
    for (const r of this.ripples) {
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.maxAge) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const t = r.age / r.maxAge;
      const ease = 1 - (1 - t) * (1 - t);
      r.mesh.scale.setScalar(THREE.MathUtils.lerp(0.5, r.maxScale, ease));
      r.material.opacity = 0.62 * (1 - t);
    }
  }

  private emitSlashTipSplatters(
    arc: ActiveSlashArc,
    progress: number,
    count: number
  ): void {
    const baseTheta =
      arc.direction === 'right'
        ? 0
        : arc.direction === 'left'
          ? Math.PI
          : arc.direction === 'up'
            ? Math.PI * 0.5
            : -Math.PI * 0.5;

    const sweepSign = arc.direction === 'left' ? -1 : 1;
    const localAngle = THREE.MathUtils.lerp(-Math.PI * 0.45, Math.PI * 0.45, progress) * sweepSign;
    const theta = baseTheta + localAngle;
    const radius = SLASH_RANGE * 0.96;

    const tipX = arc.originX + Math.cos(theta) * radius;
    const tipY = arc.originY + Math.sin(theta) * radius;
    const tanX = -Math.sin(theta) * sweepSign;
    const tanY = Math.cos(theta) * sweepSign;

    for (let i = 0; i < count; i++) {
      const spd = 2.8 + Math.random() * 4.8;
      this.spawnInkSplash(
        tipX + (Math.random() - 0.5) * 0.14,
        tipY + (Math.random() - 0.5) * 0.14,
        (Math.cos(theta) * 0.45 + tanX * 0.75) * spd + (Math.random() - 0.5) * 1.4,
        (Math.sin(theta) * 0.45 + tanY * 0.75) * spd + (Math.random() - 0.5) * 1.4,
        0.22 + Math.random() * 0.18
      );
    }
  }

  private updateAfterimages(dt: number): void {
    for (const ghost of this.afterimages) {
      if (!ghost.active) continue;
      ghost.age += dt;
      if (ghost.age >= ghost.maxAge) {
        ghost.active = false;
        ghost.group.visible = false;
        continue;
      }
      const fade = 1 - ghost.age / ghost.maxAge;
      const charWrapper = ghost.group.children[0];
      charWrapper.position.y += 0.18 * dt;
      ghost.bodyMat.opacity = 0.55 * fade * fade;
      ghost.maskMat.opacity = 0.34 * fade * fade;
      ghost.capeMat.opacity = 0.48 * fade * fade;
    }
  }

  private updateSlashArcs(dt: number): void {
    for (const arc of this.slashArcPool) {
      if (!arc.active) continue;
      arc.age += dt;
      if (arc.age >= arc.duration) {
        arc.active = false;
        arc.mesh.visible = false;
        continue;
      }
      const progress = arc.age / arc.duration;
      arc.material.uniforms.uProgress.value = progress;

      arc.splatterTimer += dt;
      if (arc.splatterTimer >= 0.028) {
        arc.splatterTimer = 0;
        this.emitSlashTipSplatters(arc, progress, 3);
      }
    }
  }
}
