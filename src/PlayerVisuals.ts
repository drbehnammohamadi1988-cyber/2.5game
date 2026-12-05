import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  MAX_RUN_SPEED,
  PALETTE,
  PLAYER_HEIGHT,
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
  isInvulnerable: boolean;
  isTranscribing: boolean;
}

const TRACKED_BONE_NAMES = [
  'pelvis',
  'spine_01',
  'spine_02',
  'spine_03',
  'neck_01',
  'head',
  'clavicle_l',
  'upperarm_l',
  'lowerarm_l',
  'hand_l',
  'clavicle_r',
  'upperarm_r',
  'lowerarm_r',
  'hand_r',
  'thigh_l',
  'calf_l',
  'foot_l',
  'thigh_r',
  'calf_r',
  'foot_r',
] as const;

type BoneName = (typeof TRACKED_BONE_NAMES)[number];

interface BoundBone {
  bone: THREE.Bone;
  restPos: THREE.Vector3;
  restQuat: THREE.Quaternion;
  bindWorldQuat: THREE.Quaternion;
  invBindWorldQuat: THREE.Quaternion;
  currentQuat: THREE.Quaternion;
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
  mesh: THREE.Group;
  bodyMat: THREE.MeshBasicMaterial;
  maskMat: THREE.MeshBasicMaterial;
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

    float jaggedOuter = fbm(vec2(vUv.x * 16.0 + uSeed, 2.3 + uSeed));
    float jaggedInner = fbm(vec2(vUv.x * 12.0 + uSeed * 1.7, 7.1));
    float radialCenter = vRadial + (jaggedOuter - 0.5) * 0.22;

    float tipTaper = pow(sin(vUv.x * 3.14159265), 0.72);
    float radialMask =
      smoothstep(0.02 + jaggedInner * 0.14, 0.24, radialCenter) *
      (1.0 - smoothstep(0.68 - jaggedOuter * 0.15, 0.98, radialCenter));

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

    float bleedBand = smoothstep(0.45, 0.85, 1.0 - bristleFine) * 0.42;
    float outerRim = smoothstep(0.66, 0.94, vRadial) * (1.0 - uProgress * 0.65);
    float headGlint = smoothstep(head - 0.16, head - 0.01, vUv.x) * leadMask;

    vec3 color = mix(uInkColor, uTrimColor, bleedBand * (1.0 - tipTaper * 0.4));
    color = mix(color, uHighlightColor, clamp(outerRim * 0.75 + headGlint * 0.9, 0.0, 1.0));
    color = mix(color, uGoldColor, clamp(headGlint * outerRim * 0.72, 0.0, 1.0));

    gl_FragColor = vec4(color, clamp(alpha * 1.32, 0.0, 0.97));
  }
`;

const RUN_LEAN_RAD = (12 * Math.PI) / 180;

/**
 * Rigged 3D Character Visuals for "The Remnant":
 * - Loads ./models/remnant.glb, normalizes to exact 1.72 height at Y = 0, Z = 0
 * - Preserves embedded baseColorTexture & injects custom Silver Fresnel Rim Light (onBeforeCompile)
 * - Drives all 20 named bones in the 66-bone armature for idle, run, jump/fall, dash & 4-dir slash
 * - Emits upward idle ink drips (0.45–1.15 units/s), ink aura, footstep ripples, dash ghosts & 3D slash arcs
 */
export class PlayerVisuals {
  public readonly root = new THREE.Group();
  private readonly turnPivot = new THREE.Group();
  private readonly scalePivot = new THREE.Group();
  private readonly modelHolder = new THREE.Group();
  private readonly placeholderGroup = new THREE.Group();

  private readonly bones = new Map<BoneName, BoundBone>();
  private modelReady = false;
  private modelUnitScale = 1;

  private readonly fresnelUniforms = {
    uFresnelColor: { value: new THREE.Color(PALETTE.SILVER_RIM) },
    uFresnelPower: { value: 2.5 },
    uFresnelStrength: { value: 0.95 },
    uHitFlash: { value: 0 },
  };

  // Particle & VFX pools
  private readonly dripPool: InkParticle[] = [];
  private readonly dripMesh: THREE.InstancedMesh;
  private dripSpawnAccum = 0;

  private readonly auraPool: InkParticle[] = [];
  private readonly auraMesh: THREE.InstancedMesh;
  private auraSpawnAccum = 0;

  private readonly splashPool: InkParticle[] = [];
  private readonly splashMesh: THREE.InstancedMesh;

  private readonly goldPool: InkParticle[] = [];
  private readonly goldMesh: THREE.InstancedMesh;
  private goldSpawnAccum = 0;

  private readonly ripples: GroundRipple[] = [];
  private rippleCursor = 0;

  private readonly afterimages: AfterimageGhost[] = [];
  private afterimageCursor = 0;

  private readonly slashArcPool: ActiveSlashArc[] = [];
  private slashPoolCursor = 0;

  private readonly tempDummy = new THREE.Object3D();
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempLocalDelta = new THREE.Quaternion();
  private readonly tempEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  // Procedural animation state
  private elapsed = 0;
  private currentYaw = Math.PI * 0.5;
  private squashX = 1;
  private squashY = 1;
  private squashVelX = 0;
  private squashVelY = 0;
  private gaitPhase = 0;
  private prevLeftSin = 0;
  private prevRightSin = 0;
  private slashAnimTimer = 0;
  private activeSlashDir: SlashDirection = 'right';
  private hitFlashTimer = 0;

  constructor(private readonly scene: THREE.Scene) {
    this.root.add(this.turnPivot);
    this.turnPivot.add(this.scalePivot);
    this.scalePivot.add(this.modelHolder);

    this.buildLoadingPlaceholder();
    this.loadCharacterGlb('./models/remnant.glb');

    // Upward Idle Drips Pool (36)
    const dripGeo = new THREE.SphereGeometry(0.038, 7, 6);
    const dripMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_SILHOUETTE,
      fog: false,
    });
    this.dripMesh = new THREE.InstancedMesh(dripGeo, dripMat, 36);
    this.dripMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dripMesh.frustumCulled = false;
    this.initParticlePool(this.dripPool, 36, this.dripMesh);

    // Continuous Ink Aura Pool (44)
    const auraGeo = new THREE.SphereGeometry(0.042, 6, 5);
    const auraMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_SILHOUETTE,
      transparent: true,
      opacity: 0.72,
      fog: false,
    });
    this.auraMesh = new THREE.InstancedMesh(auraGeo, auraMat, 44);
    this.auraMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.auraMesh.frustumCulled = false;
    this.initParticlePool(this.auraPool, 44, this.auraMesh);

    // Ink Splatter Pool (64)
    const splashGeo = new THREE.SphereGeometry(0.04, 6, 5);
    const splashMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_SILHOUETTE,
      fog: false,
    });
    this.splashMesh = new THREE.InstancedMesh(splashGeo, splashMat, 64);
    this.splashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.splashMesh.frustumCulled = false;
    this.initParticlePool(this.splashPool, 64, this.splashMesh);

    // Golden Transcription Spark Pool (28)
    const goldGeo = new THREE.OctahedronGeometry(0.042, 0);
    const goldMat = new THREE.MeshBasicMaterial({
      color: PALETTE.GOLD_CRACK,
      fog: false,
    });
    this.goldMesh = new THREE.InstancedMesh(goldGeo, goldMat, 28);
    this.goldMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.goldMesh.frustumCulled = false;
    this.initParticlePool(this.goldPool, 28, this.goldMesh);

    // Ground ink ripples (12)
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
        maxAge: 0.32,
        maxScale: 2.0,
      });
    }

    // Ink Dash Afterimage Ghosts (8)
    for (let i = 0; i < 8; i++) {
      this.afterimages.push(this.createAfterimageGhost());
    }

    // 3D Calligraphic Slash Crescent Arcs (4)
    for (let i = 0; i < 4; i++) {
      this.slashArcPool.push(this.createSlashArcInstance());
    }

    scene.add(this.root);
    scene.add(this.dripMesh);
    scene.add(this.auraMesh);
    scene.add(this.splashMesh);
    scene.add(this.goldMesh);
  }

  private buildLoadingPlaceholder(): void {
    const inkMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_SILHOUETTE,
      fog: false,
    });
    const maskMat = new THREE.MeshBasicMaterial({
      color: PALETTE.PORCELAIN,
      fog: false,
    });
    const cloak = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.24, 1.18, 10),
      inkMat
    );
    cloak.position.y = 0.72;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), maskMat);
    head.position.set(0, 1.44, 0.04);
    this.placeholderGroup.add(cloak, head);
    this.modelHolder.add(this.placeholderGroup);
  }

  private loadCharacterGlb(url: string): void {
    const loader = new GLTFLoader();
    loader.load(
      url,
      (gltf) => {
        const model = gltf.scene;
        model.updateMatrixWorld(true);

        // Compute normalized bounding box -> scale uniformly to exact 1.72 height, feet at Y = 0, centered at Z = 0
        const rawBox = new THREE.Box3().setFromObject(model);
        const rawSize = new THREE.Vector3();
        rawBox.getSize(rawSize);

        const targetScale = rawSize.y > 0.001 ? PLAYER_HEIGHT / rawSize.y : 1;
        this.modelUnitScale = targetScale;
        model.scale.setScalar(targetScale);
        model.updateMatrixWorld(true);

        const scaledBox = new THREE.Box3().setFromObject(model);
        const scaledCenter = new THREE.Vector3();
        scaledBox.getCenter(scaledCenter);

        model.position.set(-scaledCenter.x, -scaledBox.min.y, -scaledCenter.z);
        model.updateMatrixWorld(true);

        // Enhance materials with Silver Fresnel Rim Light while keeping embedded baseColorTexture
        model.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh) {
            mesh.frustumCulled = false;
            mesh.castShadow = false;
            mesh.receiveShadow = false;

            const mats = Array.isArray(mesh.material)
              ? mesh.material
              : [mesh.material];
            const enhanced = mats.map((m) => this.enhanceInkWashMaterial(m));
            mesh.material = Array.isArray(mesh.material) ? enhanced : enhanced[0];
          }
        });

        // Index embedded 20 named bones from the 66-bone armature
        const modelWorldQuatInv = new THREE.Quaternion();
        model.getWorldQuaternion(modelWorldQuatInv).invert();

        const trackedSet = new Set<string>(TRACKED_BONE_NAMES);
        model.traverse((obj) => {
          if ((obj as THREE.Bone).isBone && trackedSet.has(obj.name)) {
            const bone = obj as THREE.Bone;
            const worldQuat = new THREE.Quaternion();
            bone.getWorldQuaternion(worldQuat);
            const relBindWorldQuat = modelWorldQuatInv.clone().multiply(worldQuat);
            this.bones.set(bone.name as BoneName, {
              bone,
              restPos: bone.position.clone(),
              restQuat: bone.quaternion.clone(),
              bindWorldQuat: relBindWorldQuat,
              invBindWorldQuat: relBindWorldQuat.clone().invert(),
              currentQuat: bone.quaternion.clone(),
            });
          }
        });

        this.modelHolder.remove(this.placeholderGroup);
        this.modelHolder.add(model);
        this.modelReady = true;
      },
      undefined,
      (err) => {
        console.warn('Failed to load remnant.glb:', err);
      }
    );
  }

  private enhanceInkWashMaterial(source: THREE.Material): THREE.Material {
    const std = (source as THREE.MeshStandardMaterial).isMeshStandardMaterial
      ? (source.clone() as THREE.MeshStandardMaterial)
      : new THREE.MeshStandardMaterial({ color: PALETTE.INK_SILHOUETTE });

    if (std.map) {
      std.map.colorSpace = THREE.SRGBColorSpace;
      std.map.needsUpdate = true;
    }
    std.roughness = Math.min(std.roughness ?? 0.72, 0.72);
    std.metalness = std.metalness ?? 0.1;
    std.fog = true;

    std.customProgramCacheKey = () => 'lacuna-remnant-silver-fresnel-v1';
    std.onBeforeCompile = (shader) => {
      shader.uniforms.uFresnelColor = this.fresnelUniforms.uFresnelColor;
      shader.uniforms.uFresnelPower = this.fresnelUniforms.uFresnelPower;
      shader.uniforms.uFresnelStrength = this.fresnelUniforms.uFresnelStrength;
      shader.uniforms.uHitFlash = this.fresnelUniforms.uHitFlash;

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform vec3 uFresnelColor;
          uniform float uFresnelPower;
          uniform float uFresnelStrength;
          uniform float uHitFlash;
          `
        )
        .replace(
          '#include <dithering_fragment>',
          /* glsl */ `
          vec3 fresnelViewDir = normalize(vViewPosition);
          float fresnelRim = pow(1.0 - clamp(abs(dot(normalize(normal), fresnelViewDir)), 0.0, 1.0), uFresnelPower);
          gl_FragColor.rgb += uFresnelColor * (fresnelRim * uFresnelStrength);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0, 0.96, 0.88), uHitFlash);
          #include <dithering_fragment>
          `
        );
    };
    return std;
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

  private createAfterimageGhost(): AfterimageGhost {
    const mesh = new THREE.Group();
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

    const torso = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.25, 1.24, 8),
      bodyMat
    );
    torso.position.y = 0.72;

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 7), maskMat);
    head.scale.set(0.9, 1.12, 0.88);
    head.position.set(0.03, 1.46, 0.04);

    mesh.add(torso, head);
    mesh.visible = false;
    this.scene.add(mesh);

    return {
      mesh,
      bodyMat,
      maskMat,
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
    const outerR = SLASH_RANGE * 1.12;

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
    this.squashY = 1.16;
    this.squashVelX = 0;
    this.squashVelY = 0;
    this.spawnGroundRipple(x, y, 1.8);
    this.spawnSplashBurst(x, y + 0.04, 7, 2.4, 2.2, 0.28);
  }

  public onTurnSkid(x: number, y: number, prevMoveDir: 1 | -1): void {
    this.spawnGroundRipple(x, y, 1.5);
    for (let i = 0; i < 8; i++) {
      this.spawnInkSplash(
        x + (Math.random() - 0.5) * 0.24,
        y + 0.05 + Math.random() * 0.1,
        prevMoveDir * (2.0 + Math.random() * 2.8),
        0.9 + Math.random() * 1.9,
        0.48 + Math.random() * 0.55
      );
    }
  }

  public onPlayerDamaged(x: number, y: number): void {
    this.hitFlashTimer = 0.24;
    this.spawnSplashBurst(x, y + 0.9, 18, 5.2, 4.5, 0.45);
  }

  public onTranscribeSuccess(x: number, y: number): void {
    this.hitFlashTimer = 0.18;
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2;
      const spd = 2.0 + Math.random() * 3.0;
      this.spawnGoldParticle(
        x,
        y + 0.95,
        Math.cos(ang) * spd,
        Math.sin(ang) * spd + 1.2,
        0.55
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

    arc.mesh.position.set(x, y + 0.86, 0.16);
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
    this.emitSlashTipSplatters(arc, 0.25, 6);
  }

  public spawnDashAfterimage(x: number, y: number, facing: 1 | -1): void {
    const ghost = this.afterimages[this.afterimageCursor];
    this.afterimageCursor = (this.afterimageCursor + 1) % this.afterimages.length;

    ghost.active = true;
    ghost.age = 0;
    ghost.mesh.visible = true;
    ghost.mesh.position.set(x, y, -0.06);
    ghost.mesh.rotation.set(0, facing * Math.PI * 0.5, 0);
    ghost.mesh.scale.set(1.04, 0.94, 1);
    ghost.bodyMat.opacity = 0.55;
    ghost.maskMat.opacity = 0.34;
  }

  public snapCapeTo(_x: number, _y: number, facing: 1 | -1): void {
    this.currentYaw = facing * Math.PI * 0.5;
    this.turnPivot.rotation.y = this.currentYaw;
  }

  public update(dt: number, state: PlayerVisualState): void {
    this.elapsed += dt;

    // Damage flash & invulnerability shimmer on Remnant Fresnel shader
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
      this.fresnelUniforms.uHitFlash.value = this.hitFlashTimer / 0.24;
    } else if (state.isInvulnerable) {
      this.fresnelUniforms.uHitFlash.value =
        0.22 + 0.22 * Math.sin(this.elapsed * 28.0);
    } else {
      this.fresnelUniforms.uHitFlash.value = 0;
    }

    if (state.isTranscribing) {
      this.fresnelUniforms.uFresnelColor.value.setHex(PALETTE.GOLD_CRACK);
      this.fresnelUniforms.uFresnelStrength.value = 1.45;
      this.goldSpawnAccum += dt * 24.0;
      while (this.goldSpawnAccum >= 1) {
        this.goldSpawnAccum -= 1;
        this.spawnGoldParticle(
          state.x + (Math.random() - 0.5) * 0.7,
          state.y + 0.2 + Math.random() * 1.2,
          (Math.random() - 0.5) * 0.6,
          0.9 + Math.random() * 1.1,
          0.45
        );
      }
    } else {
      this.fresnelUniforms.uFresnelColor.value.setHex(PALETTE.SILVER_RIM);
      this.fresnelUniforms.uFresnelStrength.value = 0.95;
    }

    // Landing squash proportional to fall speed
    if (state.landingImpactSpeed > 1.0) {
      const impactNorm = THREE.MathUtils.clamp((state.landingImpactSpeed - 4) / 18, 0, 1);
      this.squashY = THREE.MathUtils.lerp(0.88, 0.78, impactNorm);
      this.squashX = THREE.MathUtils.lerp(1.12, 1.20, impactNorm);
      this.squashVelX = 0;
      this.squashVelY = 0;

      const splashCount = Math.round(8 + impactNorm * 10);
      this.spawnGroundRipple(state.x, state.y, 2.2 + impactNorm * 1.4);
      this.spawnSplashBurst(state.x, state.y + 0.04, splashCount, 3.6 + impactNorm * 2.5, 2.6, 0.36);
    }

    // Spring-damped squash & stretch recovery
    const springK = 520.0;
    const springDamp = 32.0;
    const ax = (1 - this.squashX) * springK - this.squashVelX * springDamp;
    const ay = (1 - this.squashY) * springK - this.squashVelY * springDamp;
    this.squashVelX += ax * dt;
    this.squashVelY += ay * dt;
    this.squashX = THREE.MathUtils.clamp(this.squashX + this.squashVelX * dt, 0.74, 1.32);
    this.squashY = THREE.MathUtils.clamp(this.squashY + this.squashVelY * dt, 0.74, 1.32);

    // Fast 0.075s damped Y-rotation between +PI/2 (right) and -PI/2 (left)
    const targetYaw = state.facing * (Math.PI * 0.5);
    this.currentYaw = THREE.MathUtils.lerp(
      this.currentYaw,
      targetYaw,
      1 - Math.exp(-48.0 * dt)
    );

    this.root.position.set(state.x, state.y, 0);
    this.turnPivot.rotation.y = this.currentYaw;
    this.scalePivot.scale.set(this.squashX, this.squashY, this.squashX);

    if (this.slashAnimTimer > 0) {
      this.slashAnimTimer = Math.max(0, this.slashAnimTimer - dt);
    }

    // Drive the embedded 66-bone armature
    if (this.modelReady) {
      this.updateSkeletalAnimation(dt, state);
    }

    // Particle systems & VFX
    this.updateUpwardDrips(dt, state);
    this.updateAuraParticles(dt, state);
    this.updateSplashes(dt);
    this.updateGoldParticles(dt);
    this.updateRipples(dt);
    this.updateAfterimages(dt);
    this.updateSlashArcs(dt);
  }

  private setBoneTarget(
    name: BoneName,
    rx: number,
    ry: number,
    rz: number,
    blendRate: number
  ): void {
    const entry = this.bones.get(name);
    if (!entry) return;

    this.tempEuler.set(rx, ry, rz, 'YXZ');
    this.tempQuat.setFromEuler(this.tempEuler);
    this.tempLocalDelta
      .copy(entry.invBindWorldQuat)
      .multiply(this.tempQuat)
      .multiply(entry.bindWorldQuat);

    this.tempQuat.copy(entry.restQuat).multiply(this.tempLocalDelta);
    entry.currentQuat.slerp(this.tempQuat, blendRate);
    entry.bone.quaternion.copy(entry.currentQuat);
  }

  private updateSkeletalAnimation(dt: number, state: PlayerVisualState): void {
    const speedNorm = Math.min(Math.abs(state.vx) / MAX_RUN_SPEED, 1);
    const blendFast = 1 - Math.exp(-26 * dt);
    const blendSnap = 1 - Math.exp(-42 * dt);

    // 1. Base locomotion pose (Idle, Run, Jump, Fall, Dash)
    let pelvisBob = 0;
    let spine1Rx = 0;
    let spine2Rx = 0;
    let spine3Rx = 0;
    let neckRx = 0;
    let headRx = 0;

    let thighLRx = 0;
    let calfLRx = 0.08;
    let footLRx = 0;
    let thighRRx = 0;
    let calfRRx = 0.08;
    let footRRx = 0;

    let clavLRz = 0;
    let armLRx = 0.08;
    let armLRz = 0.14;
    let forearmLRx = -0.35;

    let clavRRz = 0;
    let armRRx = -0.18;
    let armRRz = -0.18;
    let forearmRRx = -0.58;

    let pelvisPitch = 0;

    if (state.isDashing) {
      pelvisPitch = 0.22;
      spine1Rx = 0.14;
      spine2Rx = 0.14;
      spine3Rx = 0.12;
      headRx = -0.34;
      thighLRx = 0.55;
      calfLRx = 0.35;
      thighRRx = 0.32;
      calfRRx = 0.52;
      armLRx = 0.85;
      armRRx = 0.85;
      forearmLRx = -0.25;
      forearmRRx = -0.25;
    } else if (!state.isGrounded) {
      if (state.vy > 0) {
        // Jump rise: knee tuck on lead leg, staggered trail
        pelvisPitch = -0.06;
        spine1Rx = -0.04;
        spine2Rx = -0.03;
        headRx = 0.08;
        thighLRx = -0.96;
        calfLRx = 1.38;
        footLRx = 0.35;
        thighRRx = -0.36;
        calfRRx = 0.78;
        footRRx = 0.25;
        armLRx = -0.42;
        armLRz = 0.28;
        forearmLRx = -0.65;
        armRRx = -0.32;
        armRRz = -0.25;
        forearmRRx = -0.72;
      } else {
        // Fall: extended trailing legs & raised arms
        pelvisPitch = 0.06;
        spine1Rx = 0.06;
        spine2Rx = 0.05;
        headRx = -0.08;
        thighLRx = 0.22;
        calfLRx = 0.28;
        footLRx = 0.42;
        thighRRx = -0.18;
        calfRRx = 0.36;
        footRRx = 0.35;
        armLRx = -0.65;
        armLRz = 0.72;
        forearmLRx = -0.45;
        armRRx = -0.55;
        armRRz = -0.65;
        forearmRRx = -0.55;
      }
    } else if (state.isSkidding) {
      pelvisPitch = -0.08;
      spine1Rx = -0.05;
      spine2Rx = -0.05;
      thighLRx = -0.58;
      calfLRx = 0.62;
      thighRRx = 0.44;
      calfRRx = 0.45;
      armLRx = -0.45;
      armLRz = 0.35;
      armRRx = 0.38;
    } else if (speedNorm > 0.05) {
      // Run cycle locked directly to |vx| (zero foot sliding)
      this.gaitPhase += (Math.abs(state.vx) / 0.40) * dt * Math.PI;
      const sL = Math.sin(this.gaitPhase);
      const cL = Math.cos(this.gaitPhase);
      const sR = -sL;
      const cR = -cL;

      pelvisBob = Math.abs(cL) * 0.048 * speedNorm;
      // 12° forward torso lean split across spine segments
      const leanPerBone = (RUN_LEAN_RAD / 3) * speedNorm;
      spine1Rx = leanPerBone;
      spine2Rx = leanPerBone;
      spine3Rx = leanPerBone;
      neckRx = -RUN_LEAN_RAD * 0.42 * speedNorm;
      headRx = -RUN_LEAN_RAD * 0.48 * speedNorm;

      // Thigh forward/backward swing & natural knee bend during lift
      thighLRx = -sL * 0.74 * speedNorm;
      thighRRx = -sR * 0.74 * speedNorm;

      calfLRx = (0.14 + Math.max(0, cL) * 0.96) * speedNorm + 0.06;
      calfRRx = (0.14 + Math.max(0, cR) * 0.96) * speedNorm + 0.06;

      footLRx = -sL * 0.25 * speedNorm;
      footRRx = -sR * 0.25 * speedNorm;

      // Counter-swinging arms
      armLRx = sL * 0.68 * speedNorm;
      forearmLRx = -0.52 - Math.max(0, -sL) * 0.42 * speedNorm;
      armRRx = sR * 0.45 * speedNorm - 0.15;
      forearmRRx = -0.62 - Math.max(0, -sR) * 0.32 * speedNorm;

      // Trigger footstep ink splashes & floor ripples on plant transitions
      if (this.prevLeftSin > 0 && sL <= 0) {
        this.spawnGroundRipple(state.x, state.y, 1.35);
        this.spawnSplashBurst(state.x, state.y + 0.03, 4, 1.5, 1.4, 0.24);
      }
      if (this.prevRightSin > 0 && sR <= 0) {
        this.spawnGroundRipple(state.x, state.y, 1.35);
        this.spawnSplashBurst(state.x, state.y + 0.03, 4, 1.5, 1.4, 0.24);
      }
      this.prevLeftSin = sL;
      this.prevRightSin = sR;
    } else {
      // Idle breathing poise
      const breath = Math.sin(this.elapsed * 2.2);
      const breath2 = Math.sin(this.elapsed * 2.2 - 0.45);
      pelvisBob = breath * 0.012;
      spine1Rx = 0.035 * breath;
      spine2Rx = 0.045 * breath2;
      headRx = -0.03 * breath2;
      calfLRx = 0.09;
      calfRRx = 0.09;
      armLRx = 0.06 + 0.03 * breath;
      armLRz = 0.14;
      forearmLRx = -0.32;
      armRRx = -0.18 + 0.03 * breath2;
      armRRz = -0.18;
      forearmRRx = -0.62;
      this.prevLeftSin = 0;
      this.prevRightSin = 0;
    }

    // 2. Sharp Stylus Slash Pose Override (spine twist + right-arm sweep)
    let spine2Ry = 0;
    let spine3Ry = 0;
    let handRRx = 0;
    let handRRz = 0;
    let poseBlend = blendFast;

    if (this.slashAnimTimer > 0) {
      poseBlend = blendSnap;
      const t = 1 - this.slashAnimTimer / SLASH_ARC_DURATION;
      const swing = Math.sin(Math.min(1, t * 1.35) * Math.PI * 0.5);

      if (this.activeSlashDir === 'up') {
        spine2Rx -= 0.28 * swing;
        spine3Rx -= 0.26 * swing;
        spine2Ry = -0.35 * swing;
        spine3Ry = -0.35 * swing;
        clavRRz = -0.45 * swing;
        armRRx = -2.45 * swing;
        armRRz = -0.25 * swing;
        forearmRRx = -0.22;
        handRRx = -0.35;
      } else if (this.activeSlashDir === 'down') {
        spine2Rx += 0.38 * swing;
        spine3Rx += 0.34 * swing;
        spine2Ry = 0.42 * swing;
        spine3Ry = 0.38 * swing;
        clavRRz = -0.28 * swing;
        armRRx = THREE.MathUtils.lerp(-1.4, 0.72, t);
        armRRz = -0.28;
        forearmRRx = -0.25;
        handRRx = 0.35;
      } else {
        // Horizontal forward slash sweep across torso
        spine2Ry = THREE.MathUtils.lerp(-0.55, 0.72, t);
        spine3Ry = THREE.MathUtils.lerp(-0.48, 0.65, t);
        clavRRz = -0.35 * swing;
        armRRx = -1.25;
        armRRz = THREE.MathUtils.lerp(-1.25, 0.55, t);
        forearmRRx = THREE.MathUtils.lerp(-0.75, -0.15, t);
        handRRz = 0.32;
      }
    }

    // Apply vertical pelvis bob safely in model units
    const pelvisEntry = this.bones.get('pelvis');
    if (pelvisEntry) {
      const scaledBob = pelvisBob / Math.max(this.modelUnitScale, 0.1);
      pelvisEntry.bone.position.set(
        pelvisEntry.restPos.x,
        pelvisEntry.restPos.y + scaledBob,
        pelvisEntry.restPos.z
      );
    }

    this.setBoneTarget('pelvis', pelvisPitch, 0, 0, poseBlend);
    this.setBoneTarget('spine_01', spine1Rx, 0, 0, poseBlend);
    this.setBoneTarget('spine_02', spine2Rx, spine2Ry, 0, poseBlend);
    this.setBoneTarget('spine_03', spine3Rx, spine3Ry, 0, poseBlend);
    this.setBoneTarget('neck_01', neckRx, -spine2Ry * 0.3, 0, poseBlend);
    this.setBoneTarget('head', headRx, -spine3Ry * 0.45, 0, poseBlend);

    this.setBoneTarget('clavicle_l', 0, 0, clavLRz, poseBlend);
    this.setBoneTarget('upperarm_l', armLRx, 0, armLRz, poseBlend);
    this.setBoneTarget('lowerarm_l', forearmLRx, 0, 0, poseBlend);
    this.setBoneTarget('hand_l', 0, 0, 0, poseBlend);

    this.setBoneTarget('clavicle_r', 0, 0, clavRRz, poseBlend);
    this.setBoneTarget('upperarm_r', armRRx, 0, armRRz, poseBlend);
    this.setBoneTarget('lowerarm_r', forearmRRx, 0, 0, poseBlend);
    this.setBoneTarget('hand_r', handRRx, 0, handRRz, poseBlend);

    this.setBoneTarget('thigh_l', thighLRx, 0, 0, poseBlend);
    this.setBoneTarget('calf_l', calfLRx, 0, 0, poseBlend);
    this.setBoneTarget('foot_l', footLRx, 0, 0, poseBlend);

    this.setBoneTarget('thigh_r', thighRRx, 0, 0, poseBlend);
    this.setBoneTarget('calf_r', calfRRx, 0, 0, poseBlend);
    this.setBoneTarget('foot_r', footRRx, 0, 0, poseBlend);
  }

  private updateUpwardDrips(dt: number, state: PlayerVisualState): void {
    // Law 2: Upward ink droplets (+0.45 to +1.15 units/s) when idle or slow-moving
    if (Math.abs(state.vx) < 1.0 && !state.isDashing) {
      this.dripSpawnAccum += dt * 18.0;
      while (this.dripSpawnAccum >= 1) {
        this.dripSpawnAccum -= 1;
        const slot = this.dripPool.find((d) => !d.active);
        if (!slot) break;

        slot.active = true;
        slot.age = 0;
        slot.maxAge = 0.72 + Math.random() * 0.65;
        slot.x = state.x + (Math.random() - 0.5) * 0.44;
        slot.y = state.y + 0.65 + Math.random() * 0.72;
        slot.z = (Math.random() - 0.5) * 0.24;
        slot.vx = (Math.random() - 0.5) * 0.16;
        slot.vy = 0.45 + Math.random() * 0.7;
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

  private updateAuraParticles(dt: number, state: PlayerVisualState): void {
    const rate = state.isDashing ? 65.0 : 18.0 + Math.abs(state.vx) * 3.0;
    this.auraSpawnAccum += dt * rate;
    while (this.auraSpawnAccum >= 1) {
      this.auraSpawnAccum -= 1;
      const slot = this.auraPool.find((p) => !p.active);
      if (!slot) break;

      slot.active = true;
      slot.age = 0;
      slot.maxAge = 0.34 + Math.random() * 0.36;
      slot.x = state.x + (Math.random() - 0.5) * 0.36;
      slot.y = state.y + 0.38 + Math.random() * 0.95;
      slot.z = (Math.random() - 0.5) * 0.24;
      slot.vx = -state.vx * 0.16 + (Math.random() - 0.5) * 0.4;
      slot.vy = 0.25 + Math.random() * 0.5;
      slot.vz = (Math.random() - 0.5) * 0.2;
      slot.gravity = 0;
      slot.drag = 1.6;
      slot.scaleX = 0.42 + Math.random() * 0.65;
      slot.scaleY = slot.scaleX * (1.2 + Math.random() * 0.65);
      slot.phase = Math.random() * Math.PI * 2;
    }

    this.stepInstancedPool(dt, this.auraPool, this.auraMesh, true);
  }

  private updateSplashes(dt: number): void {
    this.stepInstancedPool(dt, this.splashPool, this.splashMesh, false);
  }

  private updateGoldParticles(dt: number): void {
    this.stepInstancedPool(dt, this.goldPool, this.goldMesh, true);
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

      const swirl = swirlDrift ? Math.sin(this.elapsed * 5.4 + p.phase) * 0.15 : 0;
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

  private spawnGoldParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    maxAge: number
  ): void {
    const slot = this.goldPool.find((p) => !p.active);
    if (!slot) return;

    slot.active = true;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.x = x;
    slot.y = y;
    slot.z = (Math.random() - 0.5) * 0.2;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = 0;
    slot.gravity = 0;
    slot.drag = 1.5;
    slot.scaleX = 0.65 + Math.random() * 0.6;
    slot.scaleY = slot.scaleX;
    slot.phase = Math.random() * Math.PI * 2;
  }

  private spawnGroundRipple(x: number, y: number, maxScale: number): void {
    const r = this.ripples[this.rippleCursor];
    this.rippleCursor = (this.rippleCursor + 1) % this.ripples.length;

    r.active = true;
    r.age = 0;
    r.maxAge = 0.32;
    r.maxScale = maxScale;
    r.mesh.visible = true;
    r.mesh.position.set(x, y + 0.015, 0.04);
    r.mesh.scale.setScalar(0.5);
    r.material.opacity = 0.62;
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
    const localAngle =
      THREE.MathUtils.lerp(-Math.PI * 0.45, Math.PI * 0.45, progress) * sweepSign;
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
        ghost.mesh.visible = false;
        continue;
      }
      const fade = 1 - ghost.age / ghost.maxAge;
      ghost.mesh.position.y += 0.20 * dt;
      ghost.bodyMat.opacity = 0.54 * fade * fade;
      ghost.maskMat.opacity = 0.34 * fade * fade;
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
