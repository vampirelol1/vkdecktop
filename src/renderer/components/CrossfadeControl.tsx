import { useEffect, useState } from 'react';
import { M3SwitchBanner } from './M3Controls';

const LAST_CROSSFADE_KEY = 'vexa_last_crossfade_sec';
const MIN_SEC = 1;
const MAX_SEC = 12;

function readLastSec(): number {
  try {
    const raw = Number(localStorage.getItem(LAST_CROSSFADE_KEY));
    if (Number.isFinite(raw) && raw >= MIN_SEC && raw <= MAX_SEC) {
      return Math.round(raw);
    }
  } catch {
    // Ignore storage errors
  }
  return 6;
}

interface Props {
  value: number;
  onChange: (nextSec: number) => void;
  embedded?: boolean;
}

export function CrossfadeControl({ value, onChange, embedded = false }: Props) {
  const [lastSec, setLastSec] = useState<number>(() => readLastSec());
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);

  const enabled = value > 0;
  const clampedActive = Math.max(MIN_SEC, Math.min(MAX_SEC, Math.round(value || lastSec)));
  const displaySec = enabled ? clampedActive : lastSec;
  const pct = ((displaySec - MIN_SEC) / (MAX_SEC - MIN_SEC)) * 100;

  useEffect(() => {
    if (value >= MIN_SEC) {
      const next = Math.max(MIN_SEC, Math.min(MAX_SEC, Math.round(value)));
      setLastSec(next);
      try {
        localStorage.setItem(LAST_CROSSFADE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
    }
  }, [value]);

  const handleToggle = () => {
    if (enabled) {
      onChange(0);
    } else {
      onChange(Math.max(MIN_SEC, Math.min(MAX_SEC, lastSec || 6)));
    }
  };

  const handleSlide = (raw: string) => {
    const next = Math.max(MIN_SEC, Math.min(MAX_SEC, Math.round(Number(raw) || MIN_SEC)));
    setLastSec(next);
    try {
      localStorage.setItem(LAST_CROSSFADE_KEY, String(next));
    } catch {
      // Ignore storage errors
    }
    if (enabled) {
      onChange(next);
    }
  };

  return (
    <div className={`m3-cf-block ${embedded ? 'embedded' : ''}`}>
      <div className="m3-cf-heading">Кроссфейд (плавный переход)</div>

      <M3SwitchBanner
        label={enabled ? 'Включено' : 'Выключено'}
        checked={enabled}
        onToggle={handleToggle}
      />

      <div className={`m3-cf-body ${enabled ? '' : 'disabled'}`}>
        <div className="m3-cf-meta">
          <span className="m3-cf-title">Длительность</span>
          <span className="m3-cf-value">{displaySec} с</span>
        </div>

        <div className="m3-slider-row">
          <span className="m3-slider-bound">{MIN_SEC} с</span>

          <div className={`m3-slider-wrap ${dragging || focused ? 'interacting' : ''}`}>
            <div className="m3-slider-track-layer" aria-hidden="true">
              <div
                className="m3-slider-active"
                style={{ width: `max(0px, calc(${pct}% - 7px))` }}
              />
              <div
                className="m3-slider-inactive"
                style={{ width: `max(0px, calc(${100 - pct}% - 7px))` }}
              >
                {displaySec < MAX_SEC && <span className="m3-slider-stop-dot" />}
              </div>
              <div className="m3-slider-handle" style={{ left: `${pct}%` }}>
                {(dragging || focused) && (
                  <span className="m3-slider-bubble">{displaySec} с</span>
                )}
              </div>
            </div>

            <input
              type="range"
              className="m3-slider-input"
              min={MIN_SEC}
              max={MAX_SEC}
              step={1}
              value={displaySec}
              disabled={!enabled}
              aria-label="Длительность кроссфейда в секундах"
              onChange={(e) => handleSlide(e.target.value)}
              onPointerDown={() => setDragging(true)}
              onPointerUp={() => setDragging(false)}
              onPointerCancel={() => setDragging(false)}
              onBlur={() => {
                setDragging(false);
                setFocused(false);
              }}
              onFocus={() => setFocused(true)}
            />
          </div>

          <span className="m3-slider-bound">{MAX_SEC} с</span>
        </div>
      </div>
    </div>
  );
}
