import { create } from 'zustand';

export type AnimState = 'Idle' | 'Walk' | 'Dash' | 'Slash' | 'Heavy 2H';

export type CameraPresetKey =
  | 'Knees-Head'
  | 'Full Body'
  | 'Mask'
  | 'Spear Grip'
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
    position: [0.68, 1.28, 2.68],
    target: [0.06, 1.10, 0.0],
    fov: 42,
  },
  'Full Body': {
    label: 'Full Body',
    position: [0.82, 1.08, 3.68],
    target: [0.06, 0.80, 0.0],
    fov: 42,
  },
  Mask: {
    label: 'Mask',
    position: [0.22, 1.56, 0.86],
    target: [-0.04, 1.44, 0.08],
    fov: 35,
  },
  'Spear Grip': {
    label: 'Spear Grip',
    position: [-0.66, 1.02, 0.90],
    target: [-0.14, 0.92, 0.14],
    fov: 34,
  },
  'Cloak Back': {
    label: 'Cloak Back',
    position: [0.64, 1.24, -2.42],
    target: [0.08, 1.00, -0.04],
    fov: 42,
  },
  'Side Profile': {
    label: 'Side Profile',
    position: [-2.42, 1.16, 0.18],
    target: [0.0, 0.96, 0.04],
    fov: 42,
  },
};

export interface Box3Diagnostics {
  baseSize: [number, number, number];
  spearSize: [number, number, number];
  spearScale: number;
  cloakJoints: number;
}

interface GameStoreState {
  animState: AnimState;
  cameraPreset: CameraPresetKey;
  cameraRequestVersion: number;
  windIntensity: number;
  levitationEnabled: boolean;
  slashDirection: SlashDirection;
  slashTriggerId: number;
  box3Report: Box3Diagnostics | null;
  setAnimState: (state: AnimState) => void;
  triggerSlash: (dir?: SlashDirection, heavy?: boolean) => void;
  setCameraPreset: (preset: CameraPresetKey) => void;
  resetCamera: () => void;
  setWindIntensity: (wind: number) => void;
  toggleLevitation: () => void;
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
  box3Report: null,

  setAnimState: (animState) =>
    set((s) => ({
      animState,
      slashTriggerId:
        animState === 'Slash' || animState === 'Heavy 2H'
          ? s.slashTriggerId + 1
          : s.slashTriggerId,
    })),

  triggerSlash: (dir, heavy = false) =>
    set((s) => ({
      animState: heavy ? 'Heavy 2H' : 'Slash',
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

  setBox3Report: (box3Report) => set({ box3Report }),
}));
