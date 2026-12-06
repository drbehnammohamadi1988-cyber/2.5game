import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type InspectorAnimState = 'idle' | 'walk' | 'dash' | 'slash';
export type CameraPresetName = 'closeup' | 'full' | 'mask' | 'stylus' | 'cloak';

const CHAR_BONE_NAMES = [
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
  'index_01_r',
  'index_02_r',
  'index_03_r',
  'middle_01_r',
  'middle_02_r',
  'middle_03_r',
  'ring_01_r',
  'ring_02_r',
  'ring_03_r',
  'pinky_01_r',
  'pinky_02_r',
  'pinky_03_r',
  'thumb_01_r',
  'thumb_02_r',
  'thumb_03_r',
  'thigh_l',
  'calf_l',
  'foot_l',
  'thigh_r',
  'calf_r',
  'foot_r',
] as const;

type CharBoneName = (typeof CHAR_BONE_NAMES)[number];

interface BoundBone {
  bone: THREE.Bone;
  restPos: THREE.Vector3;
  restQuat: THREE.Quaternion;
  bindWorldQuat: THREE.Quaternion;
  invBindWorldQuat: THREE.Quaternion;
  currentQuat: THREE.Quaternion;
}

interface CloakBoneRef {
  bone: THREE.Bone;
  name: string;
  row: number; // 1 = hem, 2 = mid, 3 = upper, 0 = spine/top
  col: number; // 1..5 across width
  restQuat: THREE.Quaternion;
  bindWorldQuat: THREE.Quaternion;
  invBindWorldQuat: THREE.Quaternion;
  currentQuat: THREE.Quaternion;
}

interface UpwardInkParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
  scale: number;
  phase: number;
}

const CAMERA_PRESETS: Record<
  CameraPresetName,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  // Close-up framing focusing on upper body and full height from knees up to head
  closeup: { pos: [0.58, 1.08, 2.42], target: [0.16, 0.98, 0.02] },
  full: { pos: [0.78, 1.02, 3.25], target: [0.16, 0.90, 0.0] },
  mask: { pos: [0.24, 1.48, 1.02], target: [0.06, 1.44, 0.04] },
  stylus: { pos: [-0.72, 0.94, 1.08], target: [-0.34, 0.86, 0.04] },
  cloak: { pos: [-0.46, 1.18, -2.10], target: [0.08, 1.06, -0.04] },
};

/**
 * Close-up 3D Asset Assembly & Physics Inspection Scene for "LACUNA: The Living Erratum":
 * - Background #1c2733 + dark gothic FogExp2
 * - Assembles Base Character GLB + Dagger-Grip Stylus GLB (hand_r) + Standalone Cloak GLB (spine_03)
 * - Drives skeletal idle/walk/dash/slash loops + dynamic wind/spring/sine-wave cloak physics
 * - Subtle Law-2 upward levitation + upward-drifting ink droplets + OrbitControls
 */
export class CharacterInspector {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;

  private readonly characterGroup = new THREE.Group();
  private readonly characterPivot = new THREE.Group();
  private readonly charBones = new Map<CharBoneName, BoundBone>();
  private readonly cloakBones: CloakBoneRef[] = [];

  private cloakPivot: THREE.Group | null = null;
  private cloakRestPos = new THREE.Vector3();
  private cloakSpringPitch = 0;
  private cloakSpringVel = 0;
  private cloakSpringRoll = 0;

  private readonly cloakWaveUniforms = {
    uWaveTime: { value: 0 },
    uWindAmp: { value: 0.35 },
  };

  private readonly inkFresnelUniforms = {
    uRimColor: { value: new THREE.Color(0xc8dcf0) },
    uRimPower: { value: 2.8 },
    uRimStrength: { value: 0.72 },
  };

  // Upward-drifting ink droplets (Law 2 of Lacuna)
  private readonly inkPool: UpwardInkParticle[] = [];
  private readonly inkMesh: THREE.InstancedMesh;
  private readonly tempDummy = new THREE.Object3D();
  private inkSpawnAccum = 0;

  // Scratch math
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempDelta = new THREE.Quaternion();
  private readonly tempEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  // Interactive state
  private animState: InspectorAnimState = 'idle';
  private windMultiplier = 1.0;
  private levitationEnabled = true;
  private elapsed = 0;
  private walkPhase = 0;
  private slashTimer = 0;
  private loadedCount = 0;
  private disposed = false;
  private rafId = 0;

  private readonly onStatusChange?: (text: string) => void;

  constructor(
    container: HTMLElement,
    onStatusChange?: (text: string) => void
  ) {
    this.onStatusChange = onStatusChange;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1c2733);
    this.scene.fog = new THREE.FogExp2(0x1c2733, 0.085);

    this.camera = new THREE.PerspectiveCamera(
      36,
      window.innerWidth / Math.max(window.innerHeight, 1),
      0.05,
      60
    );
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.minDistance = 0.65;
    this.controls.maxDistance = 6.5;
    this.controls.maxPolarAngle = Math.PI * 0.62;
    this.setCameraPreset('closeup');

    this.setupLighting();
    this.buildGothicPedestal();

    this.characterGroup.add(this.characterPivot);
    this.scene.add(this.characterGroup);

    // Upward Ink Drips Instanced Pool (Law 2)
    const dripGeo = new THREE.SphereGeometry(0.018, 7, 6);
    const dripMat = new THREE.MeshBasicMaterial({
      color: 0x06070a,
      fog: false,
    });
    this.inkMesh = new THREE.InstancedMesh(dripGeo, dripMat, 48);
    this.inkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.inkMesh.frustumCulled = false;
    for (let i = 0; i < 48; i++) {
      this.inkPool.push({
        active: false,
        x: 0,
        y: -10,
        z: 0,
        vx: 0,
        vy: 0,
        age: 0,
        maxAge: 1,
        scale: 1,
        phase: 0,
      });
      this.tempDummy.position.set(0, -10, 0);
      this.tempDummy.scale.setScalar(0.0001);
      this.tempDummy.updateMatrix();
      this.inkMesh.setMatrixAt(i, this.tempDummy.matrix);
    }
    this.scene.add(this.inkMesh);

    this.loadAndAssembleAssets();

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);

    let prev = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min((now - prev) * 0.001, 0.05);
      prev = now;
      this.update(dt);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private setupLighting(): void {
    // Soft ambient atmosphere
    const ambient = new THREE.AmbientLight(0x5b7085, 0.65);
    const hemi = new THREE.HemisphereLight(0xb2cce3, 0x151e28, 1.35);
    this.scene.add(ambient, hemi);

    // Warm key directional light illuminating ivory porcelain mask, golden kintsugi cracks & bronze star brooch
    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.25);
    keyLight.position.set(2.2, 3.6, 3.4);
    this.scene.add(keyLight);

    // Soft cool front-left fill so right-hand dagger grip & inner cloak texture read clearly
    const fillLight = new THREE.DirectionalLight(0x9ec0de, 1.05);
    fillLight.position.set(-2.6, 1.8, 2.5);
    this.scene.add(fillLight);

    // Dramatic silver-blue rim light from behind to carve dark ink silhouette & tattered cloak edges
    const rimLight = new THREE.DirectionalLight(0xd4e8ff, 2.6);
    rimLight.position.set(-1.6, 2.8, -3.2);
    this.scene.add(rimLight);

    // Subtle warm amber point highlight near brooch & mask level
    const warmPoint = new THREE.PointLight(0xffb45c, 2.8, 6.0, 1.5);
    warmPoint.position.set(0.65, 1.45, 1.25);
    this.scene.add(warmPoint);
  }

  private buildGothicPedestal(): void {
    const discMat = new THREE.MeshStandardMaterial({
      color: 0x111720,
      roughness: 0.25,
      metalness: 0.35,
    });
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.28, 0.12, 40),
      discMat
    );
    disc.position.y = -0.06;
    this.scene.add(disc);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xe5b84b,
      transparent: true,
      opacity: 0.32,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.92, 0.945, 48), ringMat);
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.y = 0.002;
    this.scene.add(ring);

    const floorPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 36),
      new THREE.MeshStandardMaterial({
        color: 0x131b24,
        roughness: 0.55,
        metalness: 0.15,
      })
    );
    floorPlane.rotation.x = -Math.PI * 0.5;
    floorPlane.position.y = -0.12;
    this.scene.add(floorPlane);
  }

  private async loadAndAssembleAssets(): Promise<void> {
    const loader = new GLTFLoader();
    this.onStatusChange?.('Loading character, cloak & stylus GLBs...');

    try {
      const [charGltf, cloakGltf, stylusGltf] = await Promise.all([
        loader.loadAsync('./models/modular/character.glb'),
        loader.loadAsync('./models/modular/cloak.glb'),
        loader.loadAsync('./models/modular/stylus.glb'),
      ]);

      const charModel = charGltf.scene;
      charModel.updateMatrixWorld(true);

      // Normalize Base Character to 1.72 height with feet at Y = 0, centered X/Z
      const rawBox = new THREE.Box3().setFromObject(charModel);
      const rawSize = new THREE.Vector3();
      rawBox.getSize(rawSize);
      const charScale = rawSize.y > 0.001 ? 1.72 / rawSize.y : 1;
      charModel.scale.setScalar(charScale);
      charModel.updateMatrixWorld(true);

      const scaledBox = new THREE.Box3().setFromObject(charModel);
      const scaledCenter = new THREE.Vector3();
      scaledBox.getCenter(scaledCenter);
      charModel.position.set(-scaledCenter.x, -scaledBox.min.y, -scaledCenter.z);
      charModel.updateMatrixWorld(true);

      charModel.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.frustumCulled = false;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          const updated = mats.map((m) => this.enhanceBaseMaterial(m));
          mesh.material = Array.isArray(mesh.material) ? updated : updated[0];
        }
      });

      // Index character bones relative to charModel space
      const modelWorldQuatInv = new THREE.Quaternion();
      charModel.getWorldQuaternion(modelWorldQuatInv).invert();
      const tracked = new Set<string>(CHAR_BONE_NAMES);

      charModel.traverse((obj) => {
        if ((obj as THREE.Bone).isBone && tracked.has(obj.name)) {
          const bone = obj as THREE.Bone;
          const worldQ = new THREE.Quaternion();
          bone.getWorldQuaternion(worldQ);
          const relBind = modelWorldQuatInv.clone().multiply(worldQ);
          this.charBones.set(bone.name as CharBoneName, {
            bone,
            restPos: bone.position.clone(),
            restQuat: bone.quaternion.clone(),
            bindWorldQuat: relBind,
            invBindWorldQuat: relBind.clone().invert(),
            currentQuat: bone.quaternion.clone(),
          });
        }
      });

      this.characterPivot.add(charModel);

      // Attach Stylus Weapon to right-hand bone (hand_r) in reverse dagger grip
      this.attachStylusToRightHand(stylusGltf.scene);

      // Attach Standalone Cloak over spine_03 / shoulders as an autonomous floating garment
      this.attachStandaloneCloak(cloakGltf.scene);

      this.loadedCount = 3;
      this.onStatusChange?.('3/3 Modular GLBs Assembled · Orbit / Zoom / Animate');
    } catch (err) {
      console.error('Failed loading modular GLBs:', err);
      this.onStatusChange?.('Error loading GLB assets — check console');
    }
  }

  private enhanceBaseMaterial(source: THREE.Material): THREE.Material {
    const std = (source as THREE.MeshStandardMaterial).isMeshStandardMaterial
      ? (source.clone() as THREE.MeshStandardMaterial)
      : new THREE.MeshStandardMaterial({ color: 0x0b0d12 });

    if (std.map) {
      std.map.colorSpace = THREE.SRGBColorSpace;
      std.map.needsUpdate = true;
    }
    std.side = THREE.DoubleSide;
    std.roughness = Math.min(std.roughness ?? 0.65, 0.72);

    std.customProgramCacheKey = () => 'lacuna-inspector-fresnel-v1';
    std.onBeforeCompile = (shader) => {
      shader.uniforms.uRimColor = this.inkFresnelUniforms.uRimColor;
      shader.uniforms.uRimPower = this.inkFresnelUniforms.uRimPower;
      shader.uniforms.uRimStrength = this.inkFresnelUniforms.uRimStrength;

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform vec3 uRimColor;
          uniform float uRimPower;
          uniform float uRimStrength;
          `
        )
        .replace(
          '#include <dithering_fragment>',
          /* glsl */ `
          vec3 rimV = normalize(vViewPosition);
          float rimF = pow(1.0 - clamp(abs(dot(normalize(normal), rimV)), 0.0, 1.0), uRimPower);
          gl_FragColor.rgb += uRimColor * (rimF * uRimStrength);
          #include <dithering_fragment>
          `
        );
    };
    return std;
  }

  private attachStylusToRightHand(stylusScene: THREE.Group): void {
    const handR = this.charBones.get('hand_r');
    if (!handR) return;

    stylusScene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.frustumCulled = false;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const updated = mats.map((m) => this.enhanceBaseMaterial(m));
        mesh.material = Array.isArray(mesh.material) ? updated : updated[0];
      }
    });

    // Align stylus in world-calibrated palm container attached to hand_r:
    // stylus.glb has handle at +Y (0..+0.5) and sharp flat nib blade pointing down at -Y (-0.5..0).
    const gripMount = new THREE.Group();
    gripMount.position.set(0.022, 0.068, 0.008);

    const stylusWorldOffset = new THREE.Group();
    gripMount.quaternion.copy(handR.invBindWorldQuat);

    // Reverse dagger grip: handle centered inside curled fingers/palm, blade pointing downward (-Y)
    stylusWorldOffset.rotation.set(0.22, 0.12, 0.06);
    stylusScene.position.set(0, -0.12, 0);
    stylusScene.scale.setScalar(0.62);

    stylusWorldOffset.add(stylusScene);
    gripMount.add(stylusWorldOffset);
    handR.bone.add(gripMount);
  }

  private attachStandaloneCloak(cloakScene: THREE.Group): void {
    const spine3 = this.charBones.get('spine_03');
    if (!spine3) return;

    // Force THREE.DoubleSide + trigonometric vertex flutter shader on all cloak materials
    cloakScene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.frustumCulled = false;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const updated = mats.map((m) => this.enhanceCloakMaterial(m));
        mesh.material = Array.isArray(mesh.material) ? updated : updated[0];
      }
    });

    // Index all 22 cloth skeleton bones inside cloak.glb
    cloakScene.updateMatrixWorld(true);
    const cloakRootWorldInv = new THREE.Quaternion();
    cloakScene.getWorldQuaternion(cloakRootWorldInv).invert();

    cloakScene.traverse((obj) => {
      if ((obj as THREE.Bone).isBone) {
        const bone = obj as THREE.Bone;
        const name = bone.name;
        let row = 0;
        let col = 3;
        const match = /^row_(\d)_(\d|tip)$/.exec(name);
        if (match) {
          row = parseInt(match[1], 10);
          col = match[2] === 'tip' ? 5 : parseInt(match[2], 10);
        }

        const wq = new THREE.Quaternion();
        bone.getWorldQuaternion(wq);
        const rel = cloakRootWorldInv.clone().multiply(wq);
        this.cloakBones.push({
          bone,
          name,
          row,
          col,
          restQuat: bone.quaternion.clone(),
          bindWorldQuat: rel,
          invBindWorldQuat: rel.clone().invert(),
          currentQuat: bone.quaternion.clone(),
        });
      }
    });

    // Anchor cloak cleanly over shoulders/neck (spine_03) as an autonomous floating garment separated from legs
    const cloakAnchor = new THREE.Group();
    cloakAnchor.quaternion.copy(spine3.invBindWorldQuat);

    this.cloakPivot = new THREE.Group();
    // Collar & bronze star brooch hug neck/upper sternum while hem floats cleanly clear of thighs/legs
    this.cloakRestPos.set(0.0, 0.06, -0.02);
    this.cloakPivot.position.copy(this.cloakRestPos);

    cloakScene.position.set(0.0, -0.14, -0.03);
    cloakScene.scale.set(1.12, 1.02, 1.12);

    this.cloakPivot.add(cloakScene);
    cloakAnchor.add(this.cloakPivot);
    spine3.bone.add(cloakAnchor);
  }

  private enhanceCloakMaterial(source: THREE.Material): THREE.Material {
    const std = (source as THREE.MeshStandardMaterial).isMeshStandardMaterial
      ? (source.clone() as THREE.MeshStandardMaterial)
      : new THREE.MeshStandardMaterial({ color: 0x161c2c });

    if (std.map) {
      std.map.colorSpace = THREE.SRGBColorSpace;
      std.map.needsUpdate = true;
    }
    // Critical requirement: DoubleSide so interior of cloak never disappears
    std.side = THREE.DoubleSide;
    std.roughness = 0.82;
    std.metalness = 0.08;

    std.customProgramCacheKey = () => 'lacuna-cloak-wind-wave-v1';
    std.onBeforeCompile = (shader) => {
      shader.uniforms.uWaveTime = this.cloakWaveUniforms.uWaveTime;
      shader.uniforms.uWindAmp = this.cloakWaveUniforms.uWindAmp;
      shader.uniforms.uRimColor = this.inkFresnelUniforms.uRimColor;
      shader.uniforms.uRimPower = this.inkFresnelUniforms.uRimPower;
      shader.uniforms.uRimStrength = this.inkFresnelUniforms.uRimStrength;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uWaveTime;
          uniform float uWindAmp;
          `
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          // Pin top collar (y ~ +0.5), wave grows smoothly toward tattered lower hem (y ~ -0.5)
          float hemFactor = clamp((0.42 - transformed.y) / 0.92, 0.0, 1.0);
          float hemWeight = hemFactor * hemFactor;
          float waveA = sin(uWaveTime * 4.2 + transformed.x * 7.5 - transformed.y * 5.0);
          float waveB = cos(uWaveTime * 6.8 - transformed.x * 11.0 + transformed.z * 8.0);
          transformed.z -= hemWeight * (0.045 * uWindAmp + (waveA * 0.032 + waveB * 0.018) * uWindAmp);
          transformed.x += hemWeight * waveB * 0.016 * uWindAmp;
          transformed.y += hemWeight * waveA * 0.012 * uWindAmp;
          `
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform vec3 uRimColor;
          uniform float uRimPower;
          uniform float uRimStrength;
          `
        )
        .replace(
          '#include <dithering_fragment>',
          /* glsl */ `
          vec3 cRimV = normalize(vViewPosition);
          float cRimF = pow(1.0 - clamp(abs(dot(normalize(normal), cRimV)), 0.0, 1.0), uRimPower);
          gl_FragColor.rgb += uRimColor * (cRimF * uRimStrength * 0.72);
          #include <dithering_fragment>
          `
        );
    };
    return std;
  }

  public setAnimationState(state: InspectorAnimState): void {
    this.animState = state;
    if (state === 'slash') {
      this.slashTimer = 0;
    }
  }

  public getAnimationState(): InspectorAnimState {
    return this.animState;
  }

  public setWindMultiplier(mult: number): void {
    this.windMultiplier = THREE.MathUtils.clamp(mult, 0, 2.5);
  }

  public setLevitationEnabled(enabled: boolean): void {
    this.levitationEnabled = enabled;
  }

  public setCameraPreset(preset: CameraPresetName): void {
    const cfg = CAMERA_PRESETS[preset];
    const aspect = window.innerWidth / Math.max(window.innerHeight, 1);
    if (aspect < 1.0 && (preset === 'closeup' || preset === 'full')) {
      const zScale = Math.min(1.45, 0.92 / Math.max(aspect, 0.45));
      this.camera.position.set(cfg.pos[0] * 0.4, cfg.pos[1] - 0.08, cfg.pos[2] * zScale);
      this.controls.target.set(0, cfg.target[1] - 0.06, cfg.target[2]);
    } else {
      this.camera.position.set(...cfg.pos);
      this.controls.target.set(...cfg.target);
    }
    this.controls.update();
  }

  private setCharBone(
    name: CharBoneName,
    rx: number,
    ry: number,
    rz: number,
    blendRate: number
  ): void {
    const entry = this.charBones.get(name);
    if (!entry) return;

    this.tempEuler.set(rx, ry, rz, 'YXZ');
    this.tempQuat.setFromEuler(this.tempEuler);
    this.tempDelta
      .copy(entry.invBindWorldQuat)
      .multiply(this.tempQuat)
      .multiply(entry.bindWorldQuat);

    this.tempQuat.copy(entry.restQuat).multiply(this.tempDelta);
    entry.currentQuat.slerp(this.tempQuat, blendRate);
    entry.bone.quaternion.copy(entry.currentQuat);
  }

  private update(dt: number): void {
    this.elapsed += dt;

    // Law 2: Subtle weightless floating/levitating motion on the entire character group
    const baseLevitation = this.levitationEnabled
      ? 0.055 + Math.sin(this.elapsed * 1.75) * 0.028
      : 0;
    this.characterGroup.position.y = baseLevitation;

    if (this.loadedCount < 3) return;

    this.updateCharacterSkeleton(dt);
    this.updateCloakPhysics(dt);
    this.updateUpwardInkDrips(dt);
  }

  private updateCharacterSkeleton(dt: number): void {
    const blend = 1 - Math.exp(-16 * dt);
    const snapBlend = 1 - Math.exp(-32 * dt);

    let pelvisPitch = 0;
    let pelvisBob = 0;
    let spine1Rx = 0;
    let spine2Rx = 0;
    let spine3Rx = 0;
    let spine2Ry = 0;
    let spine3Ry = 0;
    let neckRx = 0;
    let headRx = 0;

    let thighLRx = 0;
    let calfLRx = 0.08;
    let footLRx = 0;
    let thighRRx = 0;
    let calfRRx = 0.08;
    let footRRx = 0;

    let armLRx = 0.08;
    let armLRz = 0.16;
    let forearmLRx = -0.34;

    // Right arm holds the Stylus cleanly outside torso/thighs in reverse dagger grip
    let clavRRz = -0.08;
    let armRRx = 0.16;
    let armRRz = -0.24;
    let forearmRRx = -0.78;
    let handRRx = 0.12;
    let handRRz = 0.0;

    let poseBlend = blend;

    if (this.animState === 'idle') {
      const b1 = Math.sin(this.elapsed * 2.1);
      const b2 = Math.sin(this.elapsed * 2.1 - 0.5);
      pelvisBob = b1 * 0.010;
      spine1Rx = 0.032 * b1;
      spine2Rx = 0.042 * b2;
      spine3Rx = 0.025 * b2;
      headRx = -0.045 * b2;
      armLRx = 0.08 + 0.03 * b1;
      forearmLRx = -0.35 + 0.03 * b2;
      armRRx = 0.14 + 0.03 * b2;
      armRRz = -0.26;
      forearmRRx = -0.82 - 0.04 * b1;
    } else if (this.animState === 'walk') {
      this.walkPhase += dt * 5.8;
      const sL = Math.sin(this.walkPhase);
      const cL = Math.cos(this.walkPhase);
      const sR = -sL;
      const cR = -cL;

      pelvisBob = Math.abs(cL) * 0.034;
      spine1Rx = 0.06;
      spine2Rx = 0.07;
      spine3Rx = 0.05;
      spine2Ry = sL * 0.08;
      neckRx = -0.06;
      headRx = -0.10;

      thighLRx = -sL * 0.56;
      thighRRx = -sR * 0.56;
      calfLRx = 0.12 + Math.max(0, cL) * 0.82;
      calfRRx = 0.12 + Math.max(0, cR) * 0.82;
      footLRx = -sL * 0.22;
      footRRx = -sR * 0.22;

      armLRx = sL * 0.52;
      forearmLRx = -0.45 - Math.max(0, -sL) * 0.3;
      armRRx = sR * 0.32 + 0.12;
      armRRz = -0.28;
      forearmRRx = -0.78 - Math.max(0, -sR) * 0.22;
    } else if (this.animState === 'dash') {
      this.walkPhase += dt * 9.5;
      const s = Math.sin(this.walkPhase);
      pelvisPitch = 0.24;
      pelvisBob = s * 0.018;
      spine1Rx = 0.12;
      spine2Rx = 0.12;
      spine3Rx = 0.10;
      headRx = -0.30;
      thighLRx = 0.45 + s * 0.15;
      calfLRx = 0.42;
      thighRRx = 0.22 - s * 0.15;
      calfRRx = 0.58;
      armLRx = 0.85;
      armLRz = 0.24;
      forearmLRx = -0.28;
      armRRx = 0.88;
      armRRz = -0.32;
      forearmRRx = -0.42;
    } else if (this.animState === 'slash') {
      poseBlend = snapBlend;
      this.slashTimer = (this.slashTimer + dt) % 1.1;
      const t = Math.min(1, this.slashTimer / 0.36);
      const swing = Math.sin(t * Math.PI);

      spine2Rx = 0.12 * swing;
      spine3Rx = 0.10 * swing;
      spine2Ry = THREE.MathUtils.lerp(-0.45, 0.58, t);
      spine3Ry = THREE.MathUtils.lerp(-0.42, 0.52, t);
      clavRRz = -0.35 * swing;
      armRRx = THREE.MathUtils.lerp(-1.25, 0.55, t);
      armRRz = THREE.MathUtils.lerp(-0.95, 0.22, t);
      forearmRRx = THREE.MathUtils.lerp(-0.95, -0.22, t);
      handRRx = 0.28;
      thighLRx = -0.25;
      calfLRx = 0.45;
      thighRRx = 0.28;
      calfRRx = 0.35;
    }

    const pelvis = this.charBones.get('pelvis');
    if (pelvis) {
      pelvis.bone.position.set(
        pelvis.restPos.x,
        pelvis.restPos.y + pelvisBob,
        pelvis.restPos.z
      );
    }

    this.setCharBone('pelvis', pelvisPitch, 0, 0, poseBlend);
    this.setCharBone('spine_01', spine1Rx, 0, 0, poseBlend);
    this.setCharBone('spine_02', spine2Rx, spine2Ry, 0, poseBlend);
    this.setCharBone('spine_03', spine3Rx, spine3Ry, 0, poseBlend);
    this.setCharBone('neck_01', neckRx, -spine2Ry * 0.3, 0, poseBlend);
    this.setCharBone('head', headRx, -spine3Ry * 0.45, 0, poseBlend);

    this.setCharBone('upperarm_l', armLRx, 0, armLRz, poseBlend);
    this.setCharBone('lowerarm_l', forearmLRx, 0, 0, poseBlend);

    this.setCharBone('clavicle_r', 0, 0, clavRRz, poseBlend);
    this.setCharBone('upperarm_r', armRRx, 0, armRRz, poseBlend);
    this.setCharBone('lowerarm_r', forearmRRx, 0, 0, poseBlend);
    this.setCharBone('hand_r', handRRx, 0, handRRz, poseBlend);

    // Curl right-hand fingers cleanly around the stylus handle (zero handle clipping)
    const fingerCurl = 0.85;
    for (const prefix of ['index', 'middle', 'ring', 'pinky'] as const) {
      this.setCharBone(`${prefix}_01_r`, fingerCurl * 0.85, 0, 0, poseBlend);
      this.setCharBone(`${prefix}_02_r`, fingerCurl * 1.05, 0, 0, poseBlend);
      this.setCharBone(`${prefix}_03_r`, fingerCurl * 0.75, 0, 0, poseBlend);
    }
    this.setCharBone('thumb_01_r', 0.35, 0.25, -0.32, poseBlend);
    this.setCharBone('thumb_02_r', 0.55, 0, 0, poseBlend);
    this.setCharBone('thumb_03_r', 0.45, 0, 0, poseBlend);

    this.setCharBone('thigh_l', thighLRx, 0, 0, poseBlend);
    this.setCharBone('calf_l', calfLRx, 0, 0, poseBlend);
    this.setCharBone('foot_l', footLRx, 0, 0, poseBlend);

    this.setCharBone('thigh_r', thighRRx, 0, 0, poseBlend);
    this.setCharBone('calf_r', calfRRx, 0, 0, poseBlend);
    this.setCharBone('foot_r', footRRx, 0, 0, poseBlend);
  }

  private updateCloakPhysics(dt: number): void {
    if (!this.cloakPivot) return;

    // Determine wind strength from animation mode + user slider
    let modeWind = 0.32;
    let waveFreq = 2.6;
    let waveAmp = 0.14;
    if (this.animState === 'walk') {
      modeWind = 0.95;
      waveFreq = 5.4;
      waveAmp = 0.34;
    } else if (this.animState === 'dash') {
      modeWind = 1.95;
      waveFreq = 8.8;
      waveAmp = 0.56;
    } else if (this.animState === 'slash') {
      modeWind = 1.35;
      waveFreq = 6.8;
      waveAmp = 0.44;
    }

    const effectiveWind = modeWind * this.windMultiplier;
    this.cloakWaveUniforms.uWaveTime.value += dt * (0.7 + effectiveWind * 0.9);
    this.cloakWaveUniforms.uWindAmp.value = THREE.MathUtils.lerp(
      this.cloakWaveUniforms.uWindAmp.value,
      0.28 + effectiveWind * 0.95,
      1 - Math.exp(-8 * dt)
    );

    // Spring-damper backward billow on cloak root pivot (keeps garment separated from legs)
    const targetPitch =
      0.04 + effectiveWind * 0.28 + Math.sin(this.elapsed * waveFreq) * 0.035 * effectiveWind;
    const springF = (targetPitch - this.cloakSpringPitch) * 65.0 - this.cloakSpringVel * 9.5;
    this.cloakSpringVel += springF * dt;
    this.cloakSpringPitch += this.cloakSpringVel * dt;
    this.cloakSpringRoll = Math.sin(this.elapsed * (waveFreq * 0.6)) * 0.03 * effectiveWind;

    // Subtle vertical breathing float relative to shoulders
    const floatOffset = Math.sin(this.elapsed * 2.1 - 0.6) * 0.012;
    this.cloakPivot.position.set(
      this.cloakRestPos.x,
      this.cloakRestPos.y + floatOffset,
      this.cloakRestPos.z - effectiveWind * 0.035
    );
    this.cloakPivot.rotation.set(this.cloakSpringPitch, 0, this.cloakSpringRoll);

    // Gentle zero-cumulative-twist cloth wave across cloak skeletal bones:
    // Note: row_k_1 -> row_k_2 -> row_k_3 -> row_k_4 -> row_k_tip are chained horizontally (-X to +X),
    // so keep per-bone horizontal deltas small and symmetric so the back never twists or tears.
    const blend = 1 - Math.exp(-18 * dt);
    for (const cb of this.cloakBones) {
      let rx = 0;
      let ry = 0;
      let rz = 0;

      if (cb.name === 'spine_1') {
        rx = effectiveWind * 0.14 + Math.sin(this.elapsed * waveFreq - 1.1) * waveAmp * 0.18;
      } else if (cb.name === 'spine_2') {
        rx = effectiveWind * 0.08 + Math.sin(this.elapsed * waveFreq - 0.5) * waveAmp * 0.10;
      } else if (cb.name === 'spine_3') {
        rx = effectiveWind * 0.03;
      } else if (cb.row > 0) {
        const hemWeight = (4 - cb.row) / 3;
        const phase = this.elapsed * waveFreq - cb.row * 0.9 + cb.col * 1.15;
        const ripple = Math.sin(phase) * 0.045 * waveAmp * hemWeight;
        const flutter = Math.cos(phase * 1.4) * 0.03 * waveAmp * hemWeight;
        rx = ripple;
        ry = flutter;
        rz = (cb.col === 1 ? -1 : cb.col === 5 ? 1 : 0) * 0.04 * effectiveWind * hemWeight;
      }

      this.tempEuler.set(rx, ry, rz, 'YXZ');
      this.tempQuat.setFromEuler(this.tempEuler);
      this.tempDelta
        .copy(cb.invBindWorldQuat)
        .multiply(this.tempQuat)
        .multiply(cb.bindWorldQuat);

      this.tempQuat.copy(cb.restQuat).multiply(this.tempDelta);
      cb.currentQuat.slerp(this.tempQuat, blend);
      cb.bone.quaternion.copy(cb.currentQuat);
    }
  }

  private updateUpwardInkDrips(dt: number): void {
    const rate = this.animState === 'idle' ? 16.0 : 24.0;
    this.inkSpawnAccum += dt * rate;
    while (this.inkSpawnAccum >= 1) {
      this.inkSpawnAccum -= 1;
      const slot = this.inkPool.find((p) => !p.active);
      if (!slot) break;

      slot.active = true;
      slot.age = 0;
      slot.maxAge = 0.85 + Math.random() * 0.75;
      slot.x = (Math.random() - 0.5) * 0.56;
      slot.y = 0.55 + Math.random() * 0.85;
      slot.z = -0.08 + (Math.random() - 0.5) * 0.28;
      slot.vx = (Math.random() - 0.5) * 0.12;
      // Law 2 of Lacuna: ink drips upward
      slot.vy = 0.38 + Math.random() * 0.62;
      slot.scale = 0.55 + Math.random() * 0.75;
      slot.phase = Math.random() * Math.PI * 2;
    }

    for (let i = 0; i < this.inkPool.length; i++) {
      const p = this.inkPool[i];
      if (!p.active) {
        this.tempDummy.position.set(0, -10, 0);
        this.tempDummy.scale.setScalar(0.0001);
        this.tempDummy.updateMatrix();
        this.inkMesh.setMatrixAt(i, this.tempDummy.matrix);
        continue;
      }

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        continue;
      }

      const life = 1 - p.age / p.maxAge;
      const driftZ =
        this.animState === 'dash' ? -0.95 * this.windMultiplier * dt : 0;
      p.x += (p.vx + Math.sin(this.elapsed * 4.8 + p.phase) * 0.08) * dt;
      p.y += p.vy * dt;
      p.z += driftZ;

      const s = p.scale * Math.sin(life * Math.PI * 0.72 + 0.14);
      this.tempDummy.position.set(p.x, p.y, p.z);
      this.tempDummy.scale.set(s * 0.85, s * 1.45, s * 0.85);
      this.tempDummy.updateMatrix();
      this.inkMesh.setMatrixAt(i, this.tempDummy.matrix);
    }
    this.inkMesh.instanceMatrix.needsUpdate = true;
  }

  private readonly handleResize = (): void => {
    const w = window.innerWidth;
    const h = Math.max(window.innerHeight, 1);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Digit1') this.setAnimationState('idle');
    else if (e.code === 'Digit2') this.setAnimationState('walk');
    else if (e.code === 'Digit3') this.setAnimationState('dash');
    else if (e.code === 'Digit4') this.setAnimationState('slash');
    else if (e.code === 'KeyR') this.setCameraPreset('closeup');
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
