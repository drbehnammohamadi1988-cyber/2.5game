import { create } from 'zustand';

export type LocomotionAnim = 'Idle' | 'Walk' | 'Run' | 'Jump' | 'Dash' | 'Slash';
export type LocomotionMode = 'Auto' | LocomotionAnim;
export type GaitMode = 'Walk' | 'Run';
export type SlashDirection = 'Right' | 'Left' | 'Up' | 'Down';

export const MIN_ZOOM_DIST = 2.6;
export const MAX_ZOOM_DIST = 15.0;
export const DEFAULT_ZOOM_DIST = 7.4;

export interface ModelDiagnostics {
  baseSize: [number, number, number];
  jointsCount: number;
  hasStylus: boolean;
}

interface GameStoreState {
  locomotionMode: LocomotionMode;
  activeAnim: LocomotionAnim;
  gaitMode: GaitMode;
  slashDirection: SlashDirection;
  slashTriggerId: number;
  cameraZoom: number;
  cameraYawPeek: number;
  cameraPitchPeek: number;
  windIntensity: number;
  diagnostics: ModelDiagnostics | null;
  playerPos: [number, number];

  setLocomotionMode: (mode: LocomotionMode) => void;
  setActiveAnim: (anim: LocomotionAnim) => void;
  setGaitMode: (gait: GaitMode) => void;
  toggleGaitMode: () => void;
  setSlashDirection: (dir: SlashDirection) => void;
  triggerPreviewSlash: (dir?: SlashDirection) => void;
  setCameraZoom: (zoom: number) => void;
  adjustCameraZoom: (delta: number) => void;
  setCameraPeek: (yaw: number, pitch: number) => void;
  resetCameraView: () => void;
  setWindIntensity: (wind: number) => void;
  setDiagnostics: (diag: ModelDiagnostics) => void;
  setPlayerPos: (x: number, y: number) => void;
}

export const useGameStore = create<GameStoreState>((set) => ({
  locomotionMode: 'Auto',
  activeAnim: 'Idle',
  gaitMode: 'Run',
  slashDirection: 'Right',
  slashTriggerId: 0,
  cameraZoom: DEFAULT_ZOOM_DIST,
  cameraYawPeek: 0.0,
  cameraPitchPeek: 0.0,
  windIntensity: 1.0,
  diagnostics: null,
  playerPos: [-2.0, 0.0],

  setLocomotionMode: (locomotionMode) =>
    set((s) => ({
      locomotionMode,
      slashTriggerId:
        locomotionMode === 'Slash' ? s.slashTriggerId + 1 : s.slashTriggerId,
    })),
  setActiveAnim: (activeAnim) => set({ activeAnim }),
  setGaitMode: (gaitMode) => set({ gaitMode }),
  toggleGaitMode: () =>
    set((s) => ({ gaitMode: s.gaitMode === 'Run' ? 'Walk' : 'Run' })),

  setSlashDirection: (slashDirection) => set({ slashDirection }),
  triggerPreviewSlash: (dir) =>
    set((s) => ({
      locomotionMode: 'Slash',
      slashDirection: dir ?? s.slashDirection,
      slashTriggerId: s.slashTriggerId + 1,
    })),

  setCameraZoom: (zoom) =>
    set({
      cameraZoom: Math.max(MIN_ZOOM_DIST, Math.min(MAX_ZOOM_DIST, zoom)),
    }),

  adjustCameraZoom: (delta) =>
    set((s) => ({
      cameraZoom: Math.max(MIN_ZOOM_DIST, Math.min(MAX_ZOOM_DIST, s.cameraZoom + delta)),
    })),

  setCameraPeek: (yaw, pitch) =>
    set({
      cameraYawPeek: Math.max(-0.75, Math.min(0.75, yaw)),
      cameraPitchPeek: Math.max(-0.32, Math.min(0.45, pitch)),
    }),

  resetCameraView: () =>
    set({
      cameraZoom: DEFAULT_ZOOM_DIST,
      cameraYawPeek: 0.0,
      cameraPitchPeek: 0.0,
    }),

  setWindIntensity: (windIntensity) =>
    set({ windIntensity: Math.max(0, Math.min(2.5, windIntensity)) }),

  setDiagnostics: (diagnostics) => set({ diagnostics }),
  setPlayerPos: (x, y) => set({ playerPos: [x, y] }),
}));
