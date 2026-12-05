import * as THREE from 'three';
import {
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
  isSlashing: boolean;
  slashDirection: SlashDirection;
  slashTimer: number;
}

interface InkDrip {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  age: number;
  maxAge: number;
  baseScale: number;
  phase: number;
}

interface AfterimageGhost {
  mesh: THREE.Group;
  materials: THREE.MeshBasicMaterial[];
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
  uniform vec3 uHighlightColor;
  uniform vec3 uGoldColor;

  varying vec2 vUv;
  varying float vRadial;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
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
    for (int i = 0; i < 3; i++) {
      v += amp * noise(p);
      p *= 2.07;
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    // u goes 0 -> 1 along the sweep direction; v goes 0 (inner) -> 1 (outer edge)
    float head = clamp(uProgress * 1.35, 0.0, 1.25);
    float tail = clamp((uProgress - 0.18) * 1.45, 0.0, 1.15);

    // Taper thickness at both ends of crescent
    float tipTaper = sin(vUv.x * 3.14159265);
    float radialMask = smoothstep(0.02, 0.22, vRadial) * (1.0 - smoothstep(0.75, 1.0, vRadial));

    // Bristle streaks stretched along the stroke arc
    float bristle = fbm(vec2(vUv.x * 5.0 + uSeed, vRadial * 18.0 + uSeed * 3.1));
    float dryBrush = smoothstep(0.24 + uProgress * 0.42, 0.72, bristle + tipTaper * 0.48);

    // Leading edge sweep & trailing dissolve
    float leadMask = 1.0 - smoothstep(head - 0.14, head + 0.03, vUv.x);
    float tailDissolve = smoothstep(tail - 0.28 + bristle * 0.22, tail + 0.08, vUv.x);

    float alpha = tipTaper * radialMask * dryBrush * leadMask * tailDissolve;
    if (alpha < 0.04) discard;

    // Bright porcelain & gold leading glint on outer rim during early sweep
    float outerRim = smoothstep(0.66, 0.92, vRadial) * (1.0 - uProgress * 0.7);
    float headGlint = smoothstep(head - 0.16, head - 0.01, vUv.x) * leadMask;
    vec3 color = mix(uInkColor, uHighlightColor, clamp(outerRim * 0.72 + headGlint * 0.85, 0.0, 1.0));
    color = mix(color, uGoldColor, clamp(headGlint * outerRim * 0.65, 0.0, 1.0));

    gl_FragColor = vec4(color, clamp(alpha * 1.25, 0.0, 0.96));
  }
`;

/**
 * Stylized 2.5D visual rig for "The Remnant":
 * - Living ink body with stepped 10Hz line-boil vertex shader
 * - Unlit/emissive asymmetric porcelain mask with golden crack & single slit eye
 * - Multi-segment paper-edged navy cape reacting dynamically to vx/vy
 * - Upward-drifting ink droplets when idle or slow-moving
 * - 3D GLSL ink-brush slash arcs & ink dash afterimages
 */
export class PlayerVisuals {
  public readonly root = new THREE.Group();
  private readonly bodyPivot = new THREE.Group();
  private readonly torsoGroup = new THREE.Group();
  private readonly maskGroup = new THREE.Group();
  private readonly leftLeg = new THREE.Mesh();
  private readonly rightLeg = new THREE.Mesh();
  private readonly armGroup = new THREE.Group();
  private readonly stylusGroup = new THREE.Group();

  private readonly inkMaterial: THREE.MeshBasicMaterial;
  private readonly boilUniforms = {
    uBoilTime: { value: 0 },
    uBoilAmplitude: { value: 0.016 },
  };

  // Dynamic multi-segment navy cape
  private readonly capeSegments = 9;
  private readonly capeNodes: THREE.Vector3[] = [];
  private readonly capeGeometry: THREE.BufferGeometry;
  private readonly capeMesh: THREE.Mesh;
  private readonly capeEdgeMesh: THREE.Line;
  private readonly capeEdgeGeometry: THREE.BufferGeometry;

  // Upward ink drip particle pool
  private readonly dripCount = 36;
  private readonly drips: InkDrip[] = [];
  private readonly dripMesh: THREE.InstancedMesh;
  private readonly dripDummy = new THREE.Object3D();
  private dripSpawnAccumulator = 0;

  // Afterimage pool for Ink Dash
  private readonly afterimages: AfterimageGhost[] = [];
  private afterimageCursor = 0;

  // 3D Ink-Brush slash arc pool
  private readonly slashArcPool: ActiveSlashArc[] = [];
  private slashPoolCursor = 0;

  // Procedural animation state
  private elapsed = 0;
  private currentYaw = 0.34;
  private currentTiltZ = 0;
  private currentSquashX = 1;
  private currentSquashY = 1;
  private wasGrounded = true;
  private slashAnimTimer = 0;
  private activeSlashDir: SlashDirection = 'right';

  constructor(private readonly scene: THREE.Scene) {
    this.inkMaterial = this.createLivingInkMaterial();

    this.root.add(this.bodyPivot);
    this.buildBodyAndMask();

    // Cape is simulated in world space and added directly to scene
    const { mesh, geometry, edgeMesh, edgeGeometry } = this.createCapeMeshes();
    this.capeMesh = mesh;
    this.capeGeometry = geometry;
    this.capeEdgeMesh = edgeMesh;
    this.capeEdgeGeometry = edgeGeometry;
    for (let i = 0; i < this.capeSegments; i++) {
      this.capeNodes.push(new THREE.Vector3(0, 1.12 - i * 0.11, -0.05));
    }

    // Upward ink drips instanced pool
    const dripGeo = new THREE.SphereGeometry(0.042, 7, 6);
    const dripMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_BLACK,
      fog: false,
    });
    this.dripMesh = new THREE.InstancedMesh(dripGeo, dripMat, this.dripCount);
    this.dripMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dripMesh.frustumCulled = false;
    for (let i = 0; i < this.dripCount; i++) {
      this.drips.push({
        active: false,
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        age: 0,
        maxAge: 1,
        baseScale: 1,
        phase: 0,
      });
      this.dripDummy.position.set(0, -100, 0);
      this.dripDummy.scale.setScalar(0.0001);
      this.dripDummy.updateMatrix();
      this.dripMesh.setMatrixAt(i, this.dripDummy.matrix);
    }

    // Dash afterimage pool
    for (let i = 0; i < 8; i++) {
      this.afterimages.push(this.createAfterimageGhost());
    }

    // 3D slash crescent pool
    for (let i = 0; i < 4; i++) {
      this.slashArcPool.push(this.createSlashArcInstance());
    }

    scene.add(this.root);
    scene.add(this.capeMesh);
    scene.add(this.capeEdgeMesh);
    scene.add(this.dripMesh);
  }

  private createLivingInkMaterial(): THREE.MeshBasicMaterial {
    const mat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_BLACK,
      fog: false,
    });
    mat.customProgramCacheKey = () => 'lacuna-living-ink-boil';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uBoilTime = this.boilUniforms.uBoilTime;
      shader.uniforms.uBoilAmplitude = this.boilUniforms.uBoilAmplitude;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          /* glsl */ `
          #include <common>
          uniform float uBoilTime;
          uniform float uBoilAmplitude;
          `
        )
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          vec3 boilSample = transformed * 5.8 + vec3(uBoilTime * 3.9, uBoilTime * 5.1, uBoilTime * 2.4);
          float bx = sin(boilSample.x * 2.1 + boilSample.y * 3.3) * cos(boilSample.z * 2.6 - boilSample.x * 1.8);
          float by = cos(boilSample.y * 2.4 - boilSample.z * 3.1) * sin(boilSample.x * 2.2 + boilSample.y * 1.9);
          float bz = sin(boilSample.z * 2.8 + boilSample.x * 2.0) * cos(boilSample.y * 2.1);
          transformed += normal * ((bx + by) * 0.5 * uBoilAmplitude) + vec3(bx, by, bz) * (uBoilAmplitude * 0.35);
          `
        );
    };
    return mat;
  }

  private buildBodyAndMask(): void {
    // Slender tapered ink torso cloak
    const torsoGeo = new THREE.CylinderGeometry(0.145, 0.245, 0.72, 12, 4);
    torsoGeo.translate(0, 0.88, 0);
    const torsoMesh = new THREE.Mesh(torsoGeo, this.inkMaterial);
    this.torsoGroup.add(torsoMesh);

    // Subtle collar shoulders
    const shoulderGeo = new THREE.SphereGeometry(0.185, 10, 8);
    shoulderGeo.scale(1.15, 0.55, 0.88);
    shoulderGeo.translate(0, 1.18, 0);
    const shoulderMesh = new THREE.Mesh(shoulderGeo, this.inkMaterial);
    this.torsoGroup.add(shoulderMesh);

    // Ink head silhouette behind mask
    const headGeo = new THREE.SphereGeometry(0.20, 12, 10);
    headGeo.scale(0.95, 1.12, 0.9);
    headGeo.translate(0, 1.42, -0.02);
    const headMesh = new THREE.Mesh(headGeo, this.inkMaterial);
    this.torsoGroup.add(headMesh);

    // Twin ink-wisp crown tips framing the mask silhouette
    const hornGeo = new THREE.ConeGeometry(0.06, 0.28, 7);
    const leftHorn = new THREE.Mesh(hornGeo, this.inkMaterial);
    leftHorn.position.set(-0.11, 1.63, -0.02);
    leftHorn.rotation.z = 0.24;
    const rightHorn = new THREE.Mesh(hornGeo, this.inkMaterial);
    rightHorn.position.set(0.11, 1.66, -0.02);
    rightHorn.rotation.z = -0.18;
    this.torsoGroup.add(leftHorn, rightHorn);

    // Slender ink legs (pivoted at hip y = 0.58)
    const legGeo = new THREE.CylinderGeometry(0.062, 0.026, 0.58, 8, 2);
    legGeo.translate(0, -0.29, 0);
    this.leftLeg.geometry = legGeo;
    this.leftLeg.material = this.inkMaterial;
    this.leftLeg.position.set(-0.085, 0.58, 0.02);

    this.rightLeg.geometry = legGeo;
    this.rightLeg.material = this.inkMaterial;
    this.rightLeg.position.set(0.085, 0.58, -0.02);

    this.torsoGroup.add(this.leftLeg, this.rightLeg);

    // Arm & Ink Stylus Needle
    this.armGroup.position.set(0.06, 1.11, 0.08);
    const armGeo = new THREE.CylinderGeometry(0.045, 0.024, 0.42, 7);
    armGeo.translate(0, -0.21, 0);
    const armMesh = new THREE.Mesh(armGeo, this.inkMaterial);
    this.armGroup.add(armMesh);

    this.stylusGroup.position.set(0, -0.39, 0.02);
    const bladeGeo = new THREE.ConeGeometry(0.036, 0.86, 6);
    bladeGeo.rotateZ(-Math.PI * 0.5);
    bladeGeo.translate(0.36, 0, 0);
    const bladeMesh = new THREE.Mesh(bladeGeo, this.inkMaterial);

    const nibGeo = new THREE.ConeGeometry(0.022, 0.14, 6);
    nibGeo.rotateZ(-Math.PI * 0.5);
    nibGeo.translate(0.76, 0, 0);
    const nibMat = new THREE.MeshBasicMaterial({
      color: PALETTE.GOLD_CRACK,
      fog: false,
    });
    const nibMesh = new THREE.Mesh(nibGeo, nibMat);
    this.stylusGroup.add(bladeMesh, nibMesh);
    this.armGroup.add(this.stylusGroup);
    this.torsoGroup.add(this.armGroup);

    // Asymmetric Porcelain Mask (unlit/emissive look so it stands out sharply)
    this.buildPorcelainMask();
    this.torsoGroup.add(this.maskGroup);

    this.bodyPivot.add(this.torsoGroup);
  }

  private buildPorcelainMask(): void {
    this.maskGroup.position.set(0.03, 1.43, 0.14);
    this.maskGroup.rotation.z = -0.10; // Subtle enigmatic tilt

    const porcelainMat = new THREE.MeshBasicMaterial({
      color: PALETTE.PORCELAIN,
      fog: false,
    });
    const goldMat = new THREE.MeshBasicMaterial({
      color: PALETTE.GOLD_CRACK,
      fog: false,
    });
    const slitEyeMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_BLACK,
      fog: false,
    });

    // Sculpted asymmetric oval face shell
    const maskShape = new THREE.Shape();
    maskShape.moveTo(0, -0.22);
    maskShape.bezierCurveTo(0.16, -0.20, 0.21, -0.02, 0.18, 0.15);
    maskShape.bezierCurveTo(0.16, 0.24, 0.09, 0.27, 0.04, 0.21);
    maskShape.bezierCurveTo(0.0, 0.17, -0.04, 0.19, -0.09, 0.25);
    maskShape.bezierCurveTo(-0.17, 0.23, -0.20, 0.04, -0.17, -0.11);
    maskShape.bezierCurveTo(-0.14, -0.19, -0.06, -0.22, 0, -0.22);

    const extrudeGeo = new THREE.ExtrudeGeometry(maskShape, {
      depth: 0.07,
      bevelEnabled: true,
      bevelThickness: 0.028,
      bevelSize: 0.022,
      bevelSegments: 2,
      curveSegments: 14,
    });
    extrudeGeo.center();
    const maskPlate = new THREE.Mesh(extrudeGeo, porcelainMat);
    maskPlate.scale.set(0.95, 1.0, 0.9);
    this.maskGroup.add(maskPlate);

    // Single dark ink slit eye (on intact side)
    const eyeShape = new THREE.Shape();
    eyeShape.moveTo(0, -0.068);
    eyeShape.quadraticCurveTo(0.032, 0, 0, 0.072);
    eyeShape.quadraticCurveTo(-0.028, 0, 0, -0.068);
    const eyeGeo = new THREE.ShapeGeometry(eyeShape);
    const eyeMesh = new THREE.Mesh(eyeGeo, slitEyeMat);
    eyeMesh.position.set(0.062, 0.015, 0.066);
    eyeMesh.rotation.z = -0.14;
    this.maskGroup.add(eyeMesh);

    // Glowing golden kintsugi crack across opposite brow/cheek
    const crackPts = [
      new THREE.Vector3(-0.09, 0.20, 0.068),
      new THREE.Vector3(-0.055, 0.11, 0.072),
      new THREE.Vector3(-0.088, 0.04, 0.072),
      new THREE.Vector3(-0.032, -0.05, 0.072),
      new THREE.Vector3(-0.058, -0.145, 0.067),
    ];
    const crackCurve = new THREE.CatmullRomCurve3(crackPts, false, 'centripetal', 0.1);
    const crackGeo = new THREE.TubeGeometry(crackCurve, 18, 0.013, 5, false);
    const crackMesh = new THREE.Mesh(crackGeo, goldMat);
    this.maskGroup.add(crackMesh);

    // Secondary micro-branch off the golden crack
    const branchPts = [
      new THREE.Vector3(-0.068, 0.06, 0.072),
      new THREE.Vector3(-0.132, 0.02, 0.065),
    ];
    const branchGeo = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(branchPts),
      6,
      0.009,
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
    const rows = this.capeSegments;
    const cols = 3;
    const positions = new Float32Array(rows * cols * 3);
    const colors = new Float32Array(rows * cols * 3);
    const indices: number[] = [];

    const innerColor = new THREE.Color(PALETTE.NAVY_CAPE);
    const edgeColor = new THREE.Color(PALETTE.NAVY_CAPE_EDGE);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = (r * cols + c) * 3;
        const col = c === 1 ? innerColor : edgeColor;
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

    // Paper-edged crisp hem line tracing the outer cape contour
    const edgePositions = new Float32Array((rows * 2 + 1) * 3);
    const edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute('position', new THREE.BufferAttribute(edgePositions, 3));
    const edgeMat = new THREE.LineBasicMaterial({
      color: PALETTE.PORCELAIN,
      transparent: true,
      opacity: 0.34,
      fog: false,
    });
    const edgeMesh = new THREE.Line(edgeGeometry, edgeMat);
    edgeMesh.frustumCulled = false;

    return { mesh, geometry, edgeMesh, edgeGeometry };
  }

  private createAfterimageGhost(): AfterimageGhost {
    const group = new THREE.Group();
    const bodyMat = new THREE.MeshBasicMaterial({
      color: PALETTE.INK_BLACK,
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

    const cloakGeo = new THREE.CylinderGeometry(0.16, 0.28, 1.15, 8);
    cloakGeo.translate(0, 0.72, 0);
    const cloak = new THREE.Mesh(cloakGeo, bodyMat);

    const headGeo = new THREE.SphereGeometry(0.19, 8, 7);
    headGeo.translate(0.03, 1.42, 0.08);
    const head = new THREE.Mesh(headGeo, maskMat);

    group.add(cloak, head);
    group.visible = false;
    this.scene.add(group);

    return {
      mesh: group,
      materials: [bodyMat, maskMat],
      age: 0,
      maxAge: 0.22,
      active: false,
    };
  }

  private createSlashArcInstance(): ActiveSlashArc {
    const segsU = 26;
    const segsV = 5;
    const positions = new Float32Array((segsU + 1) * (segsV + 1) * 3);
    const uvs = new Float32Array((segsU + 1) * (segsV + 1) * 2);
    const indices: number[] = [];

    const startAngle = -Math.PI * 0.48;
    const endAngle = Math.PI * 0.48;
    const innerR = SLASH_RANGE * 0.44;
    const outerR = SLASH_RANGE * 1.06;

    let ptr = 0;
    let uvPtr = 0;
    for (let iu = 0; iu <= segsU; iu++) {
      const u = iu / segsU;
      const theta = THREE.MathUtils.lerp(startAngle, endAngle, u);
      const widthScale = Math.sin(u * Math.PI);
      const localInner = THREE.MathUtils.lerp(outerR * 0.84, innerR, widthScale);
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
        uInkColor: { value: new THREE.Color(PALETTE.INK_BLACK) },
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
    };
  }

  public spawnSlashArc(x: number, y: number, direction: SlashDirection): void {
    const arc = this.slashArcPool[this.slashPoolCursor];
    this.slashPoolCursor = (this.slashPoolCursor + 1) % this.slashArcPool.length;

    arc.active = true;
    arc.age = 0;
    arc.duration = SLASH_ARC_DURATION;
    arc.material.uniforms.uProgress.value = 0;
    arc.material.uniforms.uSeed.value = Math.random() * 50.0;

    // Center slash near Remnant chest center (y + 0.86)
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
  }

  public spawnDashAfterimage(x: number, y: number, facing: 1 | -1): void {
    const ghost = this.afterimages[this.afterimageCursor];
    this.afterimageCursor = (this.afterimageCursor + 1) % this.afterimages.length;

    ghost.active = true;
    ghost.age = 0;
    ghost.mesh.visible = true;
    ghost.mesh.position.set(x, y, -0.06);
    ghost.mesh.rotation.set(0, facing * 0.34, -facing * 0.18);
    ghost.mesh.scale.set(1.02, 0.94, 1);
    ghost.materials[0].opacity = 0.55;
    ghost.materials[1].opacity = 0.32;
  }

  public snapCapeTo(x: number, y: number, facing: 1 | -1): void {
    for (let i = 0; i < this.capeSegments; i++) {
      this.capeNodes[i].set(
        x - facing * (0.08 + i * 0.05),
        y + 1.15 - i * 0.11,
        -0.06
      );
    }
    this.updateCapeGeometry(facing, 0, 0);
  }

  public update(dt: number, state: PlayerVisualState): void {
    this.elapsed += dt;

    // Stepped 10Hz (~every 6 frames at 60fps) line boil uniform
    this.boilUniforms.uBoilTime.value = Math.floor(this.elapsed * 10.0) / 10.0;

    // Landing squash & jump stretch juice
    if (!this.wasGrounded && state.isGrounded) {
      this.currentSquashX = 1.20;
      this.currentSquashY = 0.82;
    } else if (this.wasGrounded && !state.isGrounded && state.vy > 4.0) {
      this.currentSquashX = 0.86;
      this.currentSquashY = 1.16;
    }
    this.wasGrounded = state.isGrounded;

    const springRate = 1 - Math.exp(-16 * dt);
    this.currentSquashX = THREE.MathUtils.lerp(this.currentSquashX, 1, springRate);
    this.currentSquashY = THREE.MathUtils.lerp(this.currentSquashY, 1, springRate);

    // Smooth 2.5D turnaround angled slightly toward camera so mask never turns away
    const targetYaw = state.facing * 0.36;
    this.currentYaw = THREE.MathUtils.lerp(
      this.currentYaw,
      targetYaw,
      1 - Math.exp(-18 * dt)
    );

    // Forward lean when running or dashing
    let targetTiltZ = -state.vx * 0.032;
    if (state.isDashing) {
      targetTiltZ = -state.facing * 0.28;
    }
    this.currentTiltZ = THREE.MathUtils.lerp(
      this.currentTiltZ,
      targetTiltZ,
      1 - Math.exp(-20 * dt)
    );

    this.root.position.set(state.x, state.y, 0);
    this.bodyPivot.rotation.y = this.currentYaw;
    this.bodyPivot.rotation.z = this.currentTiltZ;
    this.bodyPivot.scale.set(this.currentSquashX, this.currentSquashY, 1);

    // Subtle idle breath & run stride animation
    const speedNorm = Math.min(Math.abs(state.vx) / 5.31, 1);
    const runCycle = this.elapsed * 15.0;

    if (state.isDashing) {
      this.leftLeg.rotation.z = -state.facing * 0.52;
      this.rightLeg.rotation.z = -state.facing * 0.25;
      this.torsoGroup.position.y = 0;
    } else if (!state.isGrounded) {
      const airPitch = THREE.MathUtils.clamp(state.vy * 0.035, -0.45, 0.45);
      this.leftLeg.rotation.z = airPitch * state.facing - 0.16;
      this.rightLeg.rotation.z = -airPitch * state.facing + 0.18;
      this.torsoGroup.position.y = 0;
    } else if (speedNorm > 0.06) {
      const swing = Math.sin(runCycle) * 0.56 * speedNorm;
      this.leftLeg.rotation.z = swing;
      this.rightLeg.rotation.z = -swing;
      this.torsoGroup.position.y = Math.abs(Math.cos(runCycle)) * 0.045 * speedNorm;
    } else {
      this.leftLeg.rotation.z = THREE.MathUtils.lerp(this.leftLeg.rotation.z, 0.06, springRate);
      this.rightLeg.rotation.z = THREE.MathUtils.lerp(this.rightLeg.rotation.z, -0.06, springRate);
      this.torsoGroup.position.y = Math.sin(this.elapsed * 2.6) * 0.018;
    }

    // Stylus arm pose
    if (this.slashAnimTimer > 0) {
      this.slashAnimTimer = Math.max(0, this.slashAnimTimer - dt);
      const t = 1 - this.slashAnimTimer / SLASH_ARC_DURATION;
      if (this.activeSlashDir === 'up') {
        this.armGroup.rotation.z = THREE.MathUtils.lerp(0.6, 2.3, t);
      } else if (this.activeSlashDir === 'down') {
        this.armGroup.rotation.z = THREE.MathUtils.lerp(-0.2, -1.9, t);
      } else {
        this.armGroup.rotation.z = state.facing * THREE.MathUtils.lerp(1.4, -0.9, t);
      }
      this.stylusGroup.rotation.z = 0;
    } else {
      const targetArmZ = state.facing * (-0.35 - speedNorm * 0.35);
      this.armGroup.rotation.z = THREE.MathUtils.lerp(this.armGroup.rotation.z, targetArmZ, springRate);
      this.stylusGroup.rotation.z = state.facing > 0 ? -0.4 : Math.PI + 0.4;
    }

    // Update dynamic navy cape, upward ink drips, afterimages, and slash arcs
    this.updateCapeSimulation(dt, state);
    this.updateInkDrips(dt, state);
    this.updateAfterimages(dt);
    this.updateSlashArcs(dt);
  }

  private updateCapeSimulation(dt: number, state: PlayerVisualState): void {
    const anchorX = state.x - state.facing * 0.09;
    const anchorY = state.y + 1.16 + this.torsoGroup.position.y;
    const anchorZ = -0.05;

    this.capeNodes[0].set(anchorX, anchorY, anchorZ);

    const segLen = 0.125;
    const windX = -state.vx * 0.85 - state.facing * 0.9;
    const windY = -state.vy * 0.25 - 3.6;

    for (let i = 1; i < this.capeSegments; i++) {
      const prev = this.capeNodes[i - 1];
      const curr = this.capeNodes[i];

      const flutter = Math.sin(this.elapsed * 9.5 - i * 0.85) * (0.28 + Math.abs(state.vx) * 0.12);
      const targetX = curr.x + (windX + flutter) * dt * 1.65;
      const targetY = curr.y + windY * dt * 0.65;
      const targetZ = anchorZ - i * 0.022 + Math.cos(this.elapsed * 6.5 - i * 0.6) * 0.015;

      curr.set(targetX, targetY, targetZ);

      // Distance constraint back to previous node
      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      const dz = curr.z - prev.z;
      const dist = Math.hypot(dx, dy, dz) || 0.0001;
      curr.x = prev.x + (dx / dist) * segLen;
      curr.y = prev.y + (dy / dist) * segLen;
      curr.z = prev.z + (dz / dist) * segLen;

      // Clamp cape above floor at Y = 0.03
      if (curr.y < 0.03) {
        curr.y = 0.03;
      }
    }

    this.updateCapeGeometry(state.facing, state.vx, state.vy);
  }

  private updateCapeGeometry(facing: 1 | -1, vx: number, vy: number): void {
    const posAttr = this.capeGeometry.getAttribute('position') as THREE.BufferAttribute;
    const edgeAttr = this.capeEdgeGeometry.getAttribute('position') as THREE.BufferAttribute;
    const speedFlare = Math.min(Math.hypot(vx, vy) * 0.025, 0.18);

    const cols = 3;
    for (let r = 0; r < this.capeSegments; r++) {
      const node = this.capeNodes[r];
      const t = r / (this.capeSegments - 1);
      const halfSpan = 0.13 + t * (0.22 + speedFlare);

      // Left flare, center spine, right flare
      const spreadX = -facing * halfSpan * 0.55;
      const spreadZ = halfSpan * 0.82;

      const idxL = (r * cols + 0) * 3;
      posAttr.array[idxL] = node.x + spreadX;
      posAttr.array[idxL + 1] = node.y;
      posAttr.array[idxL + 2] = node.z - spreadZ;

      const idxC = (r * cols + 1) * 3;
      posAttr.array[idxC] = node.x;
      posAttr.array[idxC + 1] = node.y;
      posAttr.array[idxC + 2] = node.z;

      const idxR = (r * cols + 2) * 3;
      posAttr.array[idxR] = node.x - spreadX * 0.35;
      posAttr.array[idxR + 1] = node.y;
      posAttr.array[idxR + 2] = node.z + spreadZ;

      // Update paper hem contour line (outer side + bottom edge)
      const eLeft = r * 3;
      edgeAttr.array[eLeft] = node.x + spreadX;
      edgeAttr.array[eLeft + 1] = node.y;
      edgeAttr.array[eLeft + 2] = node.z - spreadZ;

      const rev = (this.capeSegments * 2 - 1 - r) * 3;
      edgeAttr.array[rev] = node.x - spreadX * 0.35;
      edgeAttr.array[rev + 1] = node.y;
      edgeAttr.array[rev + 2] = node.z + spreadZ;
    }

    // Close bottom hem center
    const bottom = this.capeNodes[this.capeSegments - 1];
    const lastIdx = this.capeSegments * 2 * 3;
    edgeAttr.array[lastIdx] = bottom.x;
    edgeAttr.array[lastIdx + 1] = bottom.y;
    edgeAttr.array[lastIdx + 2] = bottom.z;

    posAttr.needsUpdate = true;
    edgeAttr.needsUpdate = true;
  }

  private updateInkDrips(dt: number, state: PlayerVisualState): void {
    const isSlowOrIdle = Math.abs(state.vx) < 1.35 && !state.isDashing;
    if (isSlowOrIdle) {
      this.dripSpawnAccumulator += dt * 16.0;
      while (this.dripSpawnAccumulator >= 1) {
        this.dripSpawnAccumulator -= 1;
        this.spawnInkDrip(state.x, state.y);
      }
    }

    for (let i = 0; i < this.dripCount; i++) {
      const d = this.drips[i];
      if (!d.active) {
        this.dripDummy.position.set(0, -100, 0);
        this.dripDummy.scale.setScalar(0.0001);
        this.dripDummy.updateMatrix();
        this.dripMesh.setMatrixAt(i, this.dripDummy.matrix);
        continue;
      }

      d.age += dt;
      if (d.age >= d.maxAge) {
        d.active = false;
        continue;
      }

      const life = 1 - d.age / d.maxAge;
      d.x += (d.vx + Math.sin(this.elapsed * 5.0 + d.phase) * 0.14) * dt;
      d.y += d.vy * dt;

      const s = d.baseScale * Math.sin(life * Math.PI * 0.7 + 0.15);
      this.dripDummy.position.set(d.x, d.y, d.z);
      this.dripDummy.scale.set(s * 0.85, s * 1.35, s * 0.85);
      this.dripDummy.updateMatrix();
      this.dripMesh.setMatrixAt(i, this.dripDummy.matrix);
    }
    this.dripMesh.instanceMatrix.needsUpdate = true;
  }

  private spawnInkDrip(playerX: number, playerY: number): void {
    const slot = this.drips.find((d) => !d.active);
    if (!slot) return;

    slot.active = true;
    slot.age = 0;
    slot.maxAge = 0.75 + Math.random() * 0.7;
    slot.x = playerX + (Math.random() - 0.5) * 0.44;
    slot.y = playerY + 0.35 + Math.random() * 0.95;
    slot.z = (Math.random() - 0.5) * 0.22;
    slot.vx = (Math.random() - 0.5) * 0.18;
    // Required upward drift: +0.4 to +1.1 units/s
    slot.vy = 0.4 + Math.random() * 0.7;
    slot.baseScale = 0.55 + Math.random() * 0.75;
    slot.phase = Math.random() * Math.PI * 2;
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
      ghost.mesh.position.y += 0.25 * dt;
      ghost.mesh.scale.setScalar(0.88 + fade * 0.14);
      ghost.materials[0].opacity = 0.52 * fade * fade;
      ghost.materials[1].opacity = 0.28 * fade * fade;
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
      arc.material.uniforms.uProgress.value = arc.age / arc.duration;
    }
  }
}
