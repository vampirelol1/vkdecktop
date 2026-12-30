import { useEffect, useLayoutEffect, useRef, useState } from 'react';

interface TipState {
  text: string;
  anchorRect: DOMRect;
  placement: 'top' | 'bottom';
  darkSurface: boolean;
}

const SHOW_DELAY_MS = 140;
const WARM_WINDOW_MS = 280;

export function TooltipLayer() {
  const [tip, setTip] = useState<TipState | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);
  const showTimerRef = useRef<number | null>(null);
  const lastHideAtRef = useRef(0);
  const [pos, setPos] = useState<{ left: number; top: number; arrowX: number }>({
    left: -9999,
    top: -9999,
    arrowX: 0,
  });

  useEffect(() => {
    const clearTimer = () => {
      if (showTimerRef.current !== null) {
        window.clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
    };

    const hideNow = () => {
      clearTimer();
      if (activeElRef.current) {
        lastHideAtRef.current = performance.now();
        activeElRef.current = null;
      }
      setTip(null);
    };

    const getTipText = (el: HTMLElement): string => {
      if (el.hasAttribute('title')) {
        const fresh = (el.getAttribute('title') || '').trim();
        if (fresh) el.setAttribute('data-vexa-tip', fresh);
        else el.removeAttribute('data-vexa-tip');
        el.removeAttribute('title');
        return fresh;
      }
      return (el.getAttribute('data-vexa-tip') || '').trim();
    };

    const onPointerOver = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;
      const el = target.closest('[title], [data-vexa-tip]') as HTMLElement | null;
      if (!el) {
        hideNow();
        return;
      }
      const text = getTipText(el);
      if (!text) {
        hideNow();
        return;
      }
      if (activeElRef.current === el) return;

      clearTimer();
      activeElRef.current = el;
      const delay = performance.now() - lastHideAtRef.current < WARM_WINDOW_MS ? 0 : SHOW_DELAY_MS;
      const open = () => {
        if (activeElRef.current !== el || !el.isConnected) return;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        const placement: 'top' | 'bottom' = rect.top > 56 ? 'top' : 'bottom';
        const darkSurface = Boolean(el.closest('.capsule-dark, .cinema-overlay, .focus-overlay'));
        setTip({ text, anchorRect: rect, placement, darkSurface });
      };
      if (delay === 0) open();
      else showTimerRef.current = window.setTimeout(open, delay);
    };

    const onPointerOut = (e: PointerEvent) => {
      const active = activeElRef.current;
      if (!active) return;
      const related = e.relatedTarget as Node | null;
      if (related && active.contains(related)) return;
      const target = e.target as Node | null;
      if (target && (target === active || active.contains(target))) {
        hideNow();
      }
    };

    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointerout', onPointerOut, true);
    document.addEventListener('pointerdown', hideNow, true);
    document.addEventListener('scroll', hideNow, true);
    window.addEventListener('blur', hideNow);
    window.addEventListener('resize', hideNow);

    return () => {
      clearTimer();
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      document.removeEventListener('pointerdown', hideNow, true);
      document.removeEventListener('scroll', hideNow, true);
      window.removeEventListener('blur', hideNow);
      window.removeEventListener('resize', hideNow);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tip || !tipRef.current) return;
    const tipRect = tipRef.current.getBoundingClientRect();
    const { anchorRect, placement } = tip;
    const anchorCenterX = anchorRect.left + anchorRect.width / 2;
    const vw = window.innerWidth;
    const pad = 10;
    const rawLeft = anchorCenterX - tipRect.width / 2;
    const left = Math.max(pad, Math.min(vw - tipRect.width - pad, rawLeft));
    const arrowX = Math.max(12, Math.min(tipRect.width - 12, anchorCenterX - left));
    const gap = 10;
    const top =
      placement === 'top'
        ? Math.max(8, anchorRect.top - tipRect.height - gap)
        : Math.min(window.innerHeight - tipRect.height - 8, anchorRect.bottom + gap);
    setPos({ left, top, arrowX });
  }, [tip]);

  if (!tip) return null;

  return (
    <div
      ref={tipRef}
      role="tooltip"
      className={`vexa-tooltip place-${tip.placement}${tip.darkSurface ? ' dark-surface' : ''}`}
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        ['--tip-arrow-x' as string]: `${pos.arrowX}px`,
      }}
    >
      {tip.text}
    </div>
  );
}
