import { useEffect } from 'react';
import {
  locomotionInput,
  releaseJumpInput,
  triggerAttackInput,
  triggerDashInput,
  triggerJumpInput,
} from '../input/locomotionInput';
import {
  MAX_ZOOM_DIST,
  MIN_ZOOM_DIST,
  useGameStore,
  type LocomotionMode,
  type SlashDirection,
} from '../store/useGameStore';

const MODE_BUTTONS: { key: LocomotionMode; label: string }[] = [
  { key: 'Auto', label: 'Live' },
  { key: 'Idle', label: 'Idle' },
  { key: 'Walk', label: 'Walk' },
  { key: 'Run', label: 'Run' },
  { key: 'Jump', label: 'Jump' },
  { key: 'Dash', label: 'Dash' },
  { key: 'Slash', label: 'Slash' },
];

const SLASH_DIRS: { key: SlashDirection; label: string }[] = [
  { key: 'Right', label: 'R' },
  { key: 'Left', label: 'L' },
  { key: 'Up', label: 'Up' },
  { key: 'Down', label: 'Dn' },
];

export function LocomotionHUD() {
  const locomotionMode = useGameStore((s) => s.locomotionMode);
  const activeAnim = useGameStore((s) => s.activeAnim);
  const gaitMode = useGameStore((s) => s.gaitMode);
  const slashDirection = useGameStore((s) => s.slashDirection);
  const cameraZoom = useGameStore((s) => s.cameraZoom);
  const windIntensity = useGameStore((s) => s.windIntensity);
  const diagnostics = useGameStore((s) => s.diagnostics);

  const setLocomotionMode = useGameStore((s) => s.setLocomotionMode);
  const toggleGaitMode = useGameStore((s) => s.toggleGaitMode);
  const triggerPreviewSlash = useGameStore((s) => s.triggerPreviewSlash);
  const setCameraZoom = useGameStore((s) => s.setCameraZoom);
  const adjustCameraZoom = useGameStore((s) => s.adjustCameraZoom);
  const resetCameraView = useGameStore((s) => s.resetCameraView);
  const setWindIntensity = useGameStore((s) => s.setWindIntensity);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const k = e.key.toLowerCase();

      if (k === 'a' || k === 'arrowleft') locomotionInput.left = true;
      else if (k === 'd' || k === 'arrowright') locomotionInput.right = true;
      else if (k === 's' || k === 'arrowdown') locomotionInput.down = true;
      else if (k === 'alt') locomotionInput.walkHold = true;
      else if (k === ' ' || k === 'w' || k === 'arrowup') {
        if (k === 'w' || k === 'arrowup') locomotionInput.up = true;
        if (!e.repeat) triggerJumpInput();
        e.preventDefault();
      } else if (k === 'shift' || k === 'c') {
        if (!e.repeat) triggerDashInput();
      } else if (k === 'j' || k === 'z' || k === 'enter') {
        if (!e.repeat) triggerAttackInput();
      } else if (k === 'g') {
        toggleGaitMode();
      } else if (k === 'r') {
        resetCameraView();
      } else if (k === '=' || k === '+') {
        adjustCameraZoom(-0.7);
      } else if (k === '-' || k === '_') {
        adjustCameraZoom(0.7);
      } else if (k === '0') setLocomotionMode('Auto');
      else if (k === '1') setLocomotionMode('Idle');
      else if (k === '2') setLocomotionMode('Walk');
      else if (k === '3') setLocomotionMode('Run');
      else if (k === '4') setLocomotionMode('Jump');
      else if (k === '5') setLocomotionMode('Dash');
      else if (k === '6') setLocomotionMode('Slash');
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === 'a' || k === 'arrowleft') locomotionInput.left = false;
      else if (k === 'd' || k === 'arrowright') locomotionInput.right = false;
      else if (k === 's' || k === 'arrowdown') locomotionInput.down = false;
      else if (k === ' ' || k === 'w' || k === 'arrowup') {
        if (k === 'w' || k === 'arrowup') locomotionInput.up = false;
        releaseJumpInput();
      } else if (k === 'alt') locomotionInput.walkHold = false;
    };

    const onBlur = () => {
      locomotionInput.left = false;
      locomotionInput.right = false;
      locomotionInput.up = false;
      locomotionInput.down = false;
      locomotionInput.walkHold = false;
      locomotionInput.jumpHeld = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [setLocomotionMode, toggleGaitMode, resetCameraView, adjustCameraZoom]);

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-2.5 sm:p-4 font-mono">
      {/* Top Minimal Overlay Row */}
      <header className="flex flex-wrap items-start justify-between gap-2">
        {/* Left: Status Badge + Gait Toggle */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <div className="rounded-lg border border-[#e5b84b]/60 bg-[#0d1219]/80 px-2.5 py-1 backdrop-blur-md">
            <span className="font-serif text-xs sm:text-sm tracking-[0.18em] font-semibold text-[#f3ece0]">
              LACUNA
            </span>
          </div>

          <div className="rounded-lg border border-white/15 bg-[#0d1219]/75 px-2.5 py-1 text-[11px] text-[#cfd7e3] backdrop-blur-md">
            {diagnostics
              ? `${activeAnim} · ${diagnostics.jointsCount} Joints`
              : 'Loading Character...'}
          </div>

          <button
            type="button"
            onClick={toggleGaitMode}
            data-gait-toggle
            className="rounded-lg border border-white/15 bg-[#0d1219]/80 px-2.5 py-1 text-[11px] text-[#e5b84b] hover:border-[#e5b84b]/70 transition-colors backdrop-blur-md cursor-pointer"
            title="Switch A/D default movement between Walk and Run (Key: G)"
          >
            Gait: {gaitMode}
          </button>
        </div>

        {/* Right: 2.5D Zoom Back & Forth Control + Locomotion/Combat Mode Strip */}
        <div className="pointer-events-auto flex flex-col items-end gap-1.5">
          <div className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0d1219]/82 px-2.5 py-1.5 backdrop-blur-md shadow-lg">
            <span className="text-[10px] tracking-[0.12em] text-[#9aa5b5]">2.5D ZOOM</span>
            <button
              type="button"
              data-zoom="out"
              onClick={() => adjustCameraZoom(1.0)}
              className="rounded border border-white/15 px-1.5 py-0.5 text-xs text-[#e5e9f0] hover:border-[#e5b84b] hover:text-[#e5b84b] cursor-pointer"
              title="Zoom Out (Back)"
            >
              −
            </button>
            <input
              type="range"
              aria-label="2.5D Camera Zoom"
              min={MIN_ZOOM_DIST}
              max={MAX_ZOOM_DIST}
              step={0.1}
              value={MAX_ZOOM_DIST + MIN_ZOOM_DIST - cameraZoom}
              onChange={(e) =>
                setCameraZoom(MAX_ZOOM_DIST + MIN_ZOOM_DIST - parseFloat(e.target.value))
              }
              className="lacuna-slider w-24 sm:w-28"
            />
            <button
              type="button"
              data-zoom="in"
              onClick={() => adjustCameraZoom(-1.0)}
              className="rounded border border-white/15 px-1.5 py-0.5 text-xs text-[#e5e9f0] hover:border-[#e5b84b] hover:text-[#e5b84b] cursor-pointer"
              title="Zoom In (Closer)"
            >
              +
            </button>
            <span className="w-9 text-right text-[11px] text-[#e5e9f0] tabular-nums">
              {cameraZoom.toFixed(1)}m
            </span>
            <button
              type="button"
              data-zoom-reset
              onClick={resetCameraView}
              className="ml-1 rounded border border-white/15 px-1.5 py-0.5 text-[10px] text-[#b4bcc8] hover:border-[#e5b84b] hover:text-[#e5b84b] cursor-pointer"
              title="Reset 2.5D Camera (Key: R)"
            >
              Reset
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1 rounded-lg border border-white/15 bg-[#0d1219]/82 px-2 py-1 backdrop-blur-md">
            {MODE_BUTTONS.map((m) => {
              const active = locomotionMode === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  data-mode={m.key}
                  onClick={() => setLocomotionMode(m.key)}
                  className={`rounded px-2 py-0.5 text-[11px] border transition-colors cursor-pointer ${
                    active
                      ? 'border-[#e5b84b] bg-[#e5b84b]/16 text-[#f7dca0]'
                      : 'border-white/10 text-[#cbd3df] hover:border-white/30'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
            <div className="ml-1 flex items-center gap-1 border-l border-white/12 pl-2">
              <span className="text-[10px] text-[#8f99a8]">WIND</span>
              <input
                type="range"
                aria-label="Cloth & Scarf Wind"
                min={0}
                max={2.5}
                step={0.1}
                value={windIntensity}
                onChange={(e) => setWindIntensity(parseFloat(e.target.value))}
                className="lacuna-slider w-14"
              />
            </div>
          </div>

          {locomotionMode === 'Slash' && (
            <div className="flex items-center gap-1 rounded-lg border border-[#e5b84b]/35 bg-[#0d1219]/85 px-2 py-1 backdrop-blur-md">
              <span className="text-[10px] text-[#e5b84b]/85 mr-1">ARC</span>
              {SLASH_DIRS.map((d) => (
                <button
                  key={d.key}
                  type="button"
                  data-slash-dir={d.key}
                  onClick={() => triggerPreviewSlash(d.key)}
                  className={`rounded px-1.5 py-0.5 text-[10px] border cursor-pointer ${
                    slashDirection === d.key
                      ? 'border-[#e5b84b] bg-[#e5b84b]/20 text-[#f7dca0]'
                      : 'border-white/12 text-[#b9c2cf] hover:border-white/35'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {/* Bottom Minimal Controls (Touch buttons on mobile + ultra-slim hint on desktop) */}
      <footer className="flex items-end justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-2 sm:hidden">
          <button
            type="button"
            onPointerDown={() => {
              locomotionInput.left = true;
            }}
            onPointerUp={() => {
              locomotionInput.left = false;
            }}
            onPointerLeave={() => {
              locomotionInput.left = false;
            }}
            className="h-12 w-12 rounded-full border border-white/25 bg-[#0d1219]/75 text-base text-[#f3ece0] active:border-[#e5b84b] backdrop-blur-md"
          >
            ◀
          </button>
          <button
            type="button"
            onPointerDown={() => {
              locomotionInput.right = true;
            }}
            onPointerUp={() => {
              locomotionInput.right = false;
            }}
            onPointerLeave={() => {
              locomotionInput.right = false;
            }}
            className="h-12 w-12 rounded-full border border-white/25 bg-[#0d1219]/75 text-base text-[#f3ece0] active:border-[#e5b84b] backdrop-blur-md"
          >
            ▶
          </button>
        </div>

        <div className="hidden sm:flex mx-auto rounded-lg border border-white/12 bg-[#0d1219]/72 px-3 py-1 text-[10px] text-[#8f99a8] backdrop-blur-md">
          A / D: Move · G: Walk / Run · Space / W: Jump · Shift / C: Dash · J / Z: Slash (↑/↓ Aim) · Wheel / Drag: 2.5D Zoom &amp; Angle
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5 sm:hidden">
          <button
            type="button"
            onPointerDown={triggerAttackInput}
            className="h-12 px-3 rounded-full border border-[#e5b84b]/65 bg-[#0d1219]/80 text-xs text-[#f7dca0] active:bg-[#e5b84b]/25 backdrop-blur-md"
          >
            SLASH
          </button>
          <button
            type="button"
            onPointerDown={triggerDashInput}
            className="h-12 px-3 rounded-full border border-white/25 bg-[#0d1219]/75 text-xs text-[#dfd7c7] active:border-[#e5b84b] backdrop-blur-md"
          >
            DASH
          </button>
          <button
            type="button"
            onPointerDown={triggerJumpInput}
            onPointerUp={releaseJumpInput}
            onPointerCancel={releaseJumpInput}
            className="h-12 px-3.5 rounded-full border border-[#e5b84b]/60 bg-[#0d1219]/80 text-xs text-[#f7dca0] active:bg-[#e5b84b]/20 backdrop-blur-md"
          >
            JUMP
          </button>
        </div>
      </footer>
    </div>
  );
}
