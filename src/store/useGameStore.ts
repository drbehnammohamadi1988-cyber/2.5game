import { create } from 'zustand';

export type AnimState = 'Idle' | 'Walk' | 'Dash' | 'Slash';

export type CameraPresetKey =
  | 'Knees-Head'
  | 'Full Body'
  | 'Mask'
  | 'Stylus Grip'
  | 'Cloak Back'
  | 'Side Profile';

export type SlashDirection = 'Right' | 'Left' | 'Up' | 'Down';

export interface CameraPresetConfig {
  label: CameraPresetKey;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export const CAMERA_PRESETS: Record<CameraPresetKey, CameraPresetConfig> = {
  'Knees-Head': {
    label: 'Knees-Head',
    position: [0.62, 1.28, 2.52],
    target: [0.0, 1.08, 0.0],
    fov: 42,
  },
  'Full Body': {
    label: 'Full Body',
    position: [0.78, 1.06, 3.62],
    target: [0.0, 0.76, 0.0],
    fov: 42,
  },
  Mask: {
    label: 'Mask',
    position: [0.24, 1.58, 0.80],
    target: [0.0, 1.46, 0.02],
    fov: 35,
  },
  'Stylus Grip': {
    label: 'Stylus Grip',
    position: [-0.90, 1.06, 0.56],
    target: [-0.38, 0.95, 0.04],
    fov: 32,
  },
  'Cloak Back': {
    label: 'Cloak Back',
    position: [0.58, 1.24, -2.28],
    target: [0.0, 0.98, -0.04],
    fov: 42,
  },
  'Side Profile': {
    label: 'Side Profile',
    position: [-2.35, 1.18, 0.14],
    target: [0.0, 0.96, 0.02],
    fov: 42,
  },
};

export interface Box3Diagnostics {
  baseSize: [number, number, number];
  cloakSize: [number, number, number];
  stylusSize: [number, number, number];
  cloakScale: number;
  stylusScale: number;
}

interface GameStoreState {
  animState: AnimState;
  cameraPreset: CameraPresetKey;
  cameraRequestVersion: number;
  windIntensity: number;
  levitationEnabled: boolean;
  slashDirection: SlashDirection;
  slashTriggerId: number;
  facing: 1 | -1;
  box3Report: Box3Diagnostics | null;
  setAnimState: (state: AnimState) => void;
  triggerSlash: (dir?: SlashDirection) => void;
  setCameraPreset: (preset: CameraPresetKey) => void;
  resetCamera: () => void;
  setWindIntensity: (wind: number) => void;
  toggleLevitation: () => void;
  setFacing: (facing: 1 | -1) => void;
  setBox3Report: (report: Box3Diagnostics) => void;
}

export const useGameStore = create<GameStoreState>((set) => ({
  animState: 'Idle',
  cameraPreset: 'Knees-Head',
  cameraRequestVersion: 1,
  windIntensity: 1.0,
  levitationEnabled: true,
  slashDirection: 'Right',
  slashTriggerId: 0,
  facing: 1,
  box3Report: null,

  setAnimState: (animState) =>
    set((s) => ({
      animState,
      slashTriggerId: animState === 'Slash' ? s.slashTriggerId + 1 : s.slashTriggerId,
    })),

  triggerSlash: (dir) =>
    set((s) => ({
      animState: 'Slash',
      slashDirection: dir ?? s.slashDirection,
      slashTriggerId: s.slashTriggerId + 1,
    })),

  setCameraPreset: (cameraPreset) =>
    set((s) => ({
      cameraPreset,
      cameraRequestVersion: s.cameraRequestVersion + 1,
    })),

  resetCamera: () =>
    set((s) => ({
      cameraPreset: 'Knees-Head',
      cameraRequestVersion: s.cameraRequestVersion + 1,
    })),

  setWindIntensity: (windIntensity) =>
    set({ windIntensity: Math.max(0, Math.min(3, windIntensity)) }),

  toggleLevitation: () =>
    set((s) => ({ levitationEnabled: !s.levitationEnabled })),

  setFacing: (facing) => set({ facing }),

  setBox3Report: (box3Report) => set({ box3Report }),
}));
