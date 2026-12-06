import { useEffect } from 'react';
import {
  useGameStore,
  type AnimState,
  type CameraPresetKey,
  type SlashDirection,
} from '../store/useGameStore';

const ANIM_OPTIONS: { key: AnimState; label: string }[] = [
  { key: 'Idle', label: 'Idle (1)' },
  { key: 'Walk', label: 'Walk (2)' },
  { key: 'Dash', label: 'Dash (3)' },
  { key: 'Slash', label: 'Slash (4)' },
  { key: 'Heavy 2H', label: 'Heavy 2H (5)' },
];

const CAMERA_OPTIONS: CameraPresetKey[] = [
  'Knees-Head',
  'Full Body',
  'Mask',
  'Spear Grip',
  'Cloak Back',
  'Side Profile',
];

const SLASH_DIRS: { key: SlashDirection; symbol: string }[] = [
  { key: 'Right', symbol: '→' },
  { key: 'Left', symbol: '←' },
  { key: 'Up', symbol: '↑' },
  { key: 'Down', symbol: '↓' },
];

export function InspectorHUD() {
  const animState = useGameStore((s) => s.animState);
  const cameraPreset = useGameStore((s) => s.cameraPreset);
  const windIntensity = useGameStore((s) => s.windIntensity);
  const levitationEnabled = useGameStore((s) => s.levitationEnabled);
  const slashDirection = useGameStore((s) => s.slashDirection);
  const box3Report = useGameStore((s) => s.box3Report);

  const setAnimState = useGameStore((s) => s.setAnimState);
  const triggerSlash = useGameStore((s) => s.triggerSlash);
  const setCameraPreset = useGameStore((s) => s.setCameraPreset);
  const resetCamera = useGameStore((s) => s.resetCamera);
  const setWindIntensity = useGameStore((s) => s.setWindIntensity);
  const toggleLevitation = useGameStore((s) => s.toggleLevitation);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const k = e.key.toLowerCase();
      if (k === '1') setAnimState('Idle');
      else if (k === '2') setAnimState('Walk');
      else if (k === '3') setAnimState('Dash');
      else if (k === '4' || k === 'j') triggerSlash(undefined, false);
      else if (k === '5' || k === 'x' || k === 'k') triggerSlash(undefined, true);
      else if (k === 'r') resetCamera();
      else if (k === 'arrowup' || k === 'w') triggerSlash('Up', false);
      else if (k === 'arrowdown' || k === 's') triggerSlash('Down', false);
      else if (k === 'arrowleft' || k === 'a') triggerSlash('Left', false);
      else if (k === 'arrowright' || k === 'd') triggerSlash('Right', false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setAnimState, triggerSlash, resetCamera]);

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-3 sm:p-4 font-mono">
      {/* Top Status Strip */}
      <header className="flex flex-col gap-2 max-w-lg mx-auto w-full">
        <div className="flex items-center justify-between gap-2">
          <div className="pointer-events-auto rounded-lg border border-[#e5b84b]/60 bg-[#0d1219]/85 px-3 py-1.5 backdrop-blur-md shadow-lg">
            <span className="font-serif text-sm tracking-[0.2em] font-semibold text-[#f3ece0]">
              LACUNA
            </span>
          </div>

          <button
            type="button"
            onClick={resetCamera}
            className="pointer-events-auto rounded-lg border border-white/15 bg-[#0d1219]/85 px-3 py-1.5 text-xs text-[#dfd7c7] hover:border-[#e5b84b]/60 hover:text-[#e5b84b] transition-colors backdrop-blur-md shadow-lg cursor-pointer"
          >
            2.5D Rapier · Z-Locked
          </button>
        </div>

        <div className="pointer-events-auto rounded-lg border border-white/12 bg-[#0d1219]/80 px-3 py-1.5 text-[11px] text-[#b4bcc8] text-center backdrop-blur-md">
          {box3Report
            ? `2/2 GLBs Rigged (${box3Report.cloakJoints} Joints) · Separated Cloth Cloak · Orbit / Animate`
            : 'Loading Re-Rigged Character & Calligraphy Spear...'}
        </div>
      </header>

      {/* Bottom Compact Control Dock */}
      <footer className="pointer-events-auto max-w-lg mx-auto w-full rounded-xl border border-white/15 bg-[#0d1219]/84 px-2.5 py-2 backdrop-blur-md shadow-2xl space-y-1.5">
        {/* Animation Row */}
        <div>
          <div className="mb-1 flex items-center justify-between text-[10px] tracking-[0.16em] text-[#8f99a8]">
            <span>ANIMATION &amp; COMBAT</span>
            {animState === 'Slash' && (
              <div className="flex items-center gap-1">
                {SLASH_DIRS.map((d) => (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => triggerSlash(d.key, false)}
                    className={`rounded px-1.5 py-0.5 text-[10px] border transition-colors cursor-pointer ${
                      slashDirection === d.key
                        ? 'border-[#e5b84b] text-[#e5b84b] bg-[#e5b84b]/10'
                        : 'border-white/15 text-[#b4bcc8] hover:border-white/35'
                    }`}
                  >
                    {d.symbol}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="grid grid-cols-5 gap-1">
            {ANIM_OPTIONS.map((opt) => {
              const active = animState === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  data-anim={opt.key}
                  onClick={() =>
                    opt.key === 'Slash'
                      ? triggerSlash(undefined, false)
                      : opt.key === 'Heavy 2H'
                        ? triggerSlash(undefined, true)
                        : setAnimState(opt.key)
                  }
                  className={`rounded-md border px-1.5 py-1.5 text-[11px] transition-all cursor-pointer truncate ${
                    active
                      ? 'border-[#e5b84b] bg-[#e5b84b]/15 text-[#f7dca0] shadow-[0_0_10px_rgba(229,184,75,0.22)]'
                      : 'border-white/15 bg-white/[0.03] text-[#d5dce6] hover:border-white/35'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Camera Presets Row */}
        <div>
          <div className="mb-1 text-[10px] tracking-[0.16em] text-[#8f99a8]">CAMERA</div>
          <div className="flex flex-wrap gap-1.5">
            {CAMERA_OPTIONS.map((preset) => {
              const active = cameraPreset === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  data-cam={preset}
                  onClick={() => setCameraPreset(preset)}
                  className={`rounded-md border px-2.5 py-1 text-xs transition-all cursor-pointer ${
                    active
                      ? 'border-[#e5b84b] bg-[#e5b84b]/12 text-[#f7dca0]'
                      : 'border-white/15 bg-white/[0.03] text-[#d5dce6] hover:border-white/35'
                  }`}
                >
                  {preset}
                </button>
              );
            })}
          </div>
        </div>

        {/* Wind & Law 2 Levitation Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <label className="flex items-center gap-2 text-[11px] text-[#9aa5b5] flex-1 min-w-[180px]">
            <span className="shrink-0 tracking-[0.12em]">WIND</span>
            <input
              type="range"
              min={0}
              max={3}
              step={0.1}
              value={windIntensity}
              onChange={(e) => setWindIntensity(parseFloat(e.target.value))}
              className="lacuna-slider flex-1"
            />
            <span className="w-8 text-right text-[#e5e9f0] tabular-nums">
              {windIntensity.toFixed(1)}x
            </span>
          </label>

          <label className="flex items-center gap-1.5 text-[11px] text-[#d5dce6] cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={levitationEnabled}
              onChange={toggleLevitation}
              className="h-3.5 w-3.5 accent-[#e5b84b] rounded cursor-pointer"
            />
            <span>Law 2 Levitation</span>
          </label>
        </div>

        <p className="text-[10px] text-[#7c8797] text-center">
          Drag: Orbit 360° · Scroll/Pinch: Zoom · Keys 1–5 / J / K · R: Reset
        </p>
      </footer>
    </div>
  );
}
