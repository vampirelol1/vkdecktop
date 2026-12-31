import { memo, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { usePlaybackTime, type TimeSubscribeFn } from '../player/useAudioEngine';

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

interface Props {
  isRadio: boolean;
  duration: number;
  isCrossfading: boolean;
  subscribeTime: TimeSubscribeFn;
  getPlaybackTime: () => { currentTime: number; duration: number };
  onSeek: (ratio: number) => void;
}

export const PlayerSeekRow = memo(function PlayerSeekRow({
  isRadio,
  duration,
  isCrossfading,
  subscribeTime,
  getPlaybackTime,
  onSeek,
}: Props) {
  const currentTime = usePlaybackTime(subscribeTime, getPlaybackTime, !isRadio, 250);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const [seekHover, setSeekHover] = useState<{ ratio: number; x: number } | null>(null);
  const seekBarRef = useRef<HTMLDivElement | null>(null);
  const seekDragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      seekDragCleanupRef.current?.();
    };
  }, []);

  const ratioFromSeekClientX = (clientX: number): number => {
    const el = seekBarRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handleSeekPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (isRadio || duration <= 0) return;
    e.preventDefault();
    seekDragCleanupRef.current?.();
    const initialRatio = ratioFromSeekClientX(e.clientX);
    setScrubRatio(initialRatio);

    const onMove = (ev: globalThis.PointerEvent) => {
      setScrubRatio(ratioFromSeekClientX(ev.clientX));
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      seekDragCleanupRef.current = null;
    };
    const onUp = (ev: globalThis.PointerEvent) => {
      const finalRatio = ratioFromSeekClientX(ev.clientX);
      const rect = seekBarRef.current?.getBoundingClientRect();
      const inside =
        Boolean(rect) &&
        ev.clientX >= rect!.left &&
        ev.clientX <= rect!.right &&
        ev.clientY >= rect!.top &&
        ev.clientY <= rect!.bottom;
      if (inside && rect) {
        setSeekHover({ ratio: finalRatio, x: finalRatio * rect.width });
      } else {
        setSeekHover(null);
      }
      setScrubRatio(null);
      onSeek(finalRatio);
      cleanup();
    };
    const onCancel = () => {
      setScrubRatio(null);
      setSeekHover(null);
      cleanup();
    };
    seekDragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const handleSeekMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (isRadio || duration <= 0 || !seekBarRef.current) return;
    const rect = seekBarRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setSeekHover({ ratio, x: e.clientX - rect.left });
  };

  const progress =
    scrubRatio !== null
      ? scrubRatio
      : duration > 0
      ? Math.max(0, Math.min(1, currentTime / duration))
      : 0;

  return (
    <div className="pb-seek-row">
      <span className="pb-time">
        {isRadio ? 'LIVE' : formatTime(scrubRatio !== null ? scrubRatio * duration : currentTime)}
      </span>
      <div
        ref={seekBarRef}
        className="pb-seek"
        onPointerDown={handleSeekPointerDown}
        onMouseMove={handleSeekMouseMove}
        onMouseLeave={() => setSeekHover(null)}
      >
        <div
          className={`pb-seek-fill ${isCrossfading ? 'crossfading' : ''}`}
          style={{ transform: `scaleX(${isRadio ? 1 : progress})` }}
        />
        {!isRadio && (scrubRatio !== null || seekHover !== null) && (
          <span className="pb-seek-thumb" style={{ left: `${progress * 100}%` }} />
        )}
        {(scrubRatio !== null || seekHover) && !isRadio && (() => {
          const tipRatio = scrubRatio !== null ? scrubRatio : seekHover!.ratio;
          return (
            <span className="seek-tooltip" style={{ left: `${tipRatio * 100}%` }}>
              {formatTime(tipRatio * duration)}
            </span>
          );
        })()}
      </div>
      <span className="pb-time">{isRadio ? 'ЭФИР' : formatTime(duration)}</span>
    </div>
  );
});
