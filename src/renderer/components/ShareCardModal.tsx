import { useEffect, useMemo, useRef, useState } from 'react';
import type { VkLyricsResult, VkTrack } from '../../shared/types';
import { IconCheck, IconClose, IconCopy, IconDownload } from './Icons';

interface Props {
  open: boolean;
  track: VkTrack | null;
  lyrics: VkLyricsResult | null;
  palette: [string, string, string, string] | null;
  onClose: () => void;
  onNotify: (text: string, kind?: 'info' | 'ok' | 'err') => void;
}

type CardStyle = 'gradient' | 'dark' | 'light';

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const out: string[] = [];
  let cur = words[0];
  for (let i = 1; i < words.length; i++) {
    const next = `${cur} ${words[i]}`;
    if (ctx.measureText(next).width <= maxWidth) {
      cur = next;
    } else {
      out.push(cur);
      cur = words[i];
    }
  }
  out.push(cur);
  return out;
}

export function ShareCardModal({ open, track, lyrics, palette, onClose, onNotify }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [style, setStyle] = useState<CardStyle>('gradient');
  const [selectedIdx, setSelectedIdx] = useState<number[]>([]);
  const [coverImg, setCoverImg] = useState<HTMLImageElement | null>(null);
  const [copying, setCopying] = useState(false);

  const allLines = useMemo(() => {
    if (!lyrics) return [];
    if (lyrics.timestamps.length >= 2) {
      return lyrics.timestamps.map((t) => t.line).filter((s) => s.trim().length > 0);
    }
    return (lyrics.lines ?? []).filter((s) => s.trim().length > 0);
  }, [lyrics]);

  useEffect(() => {
    if (!open || !track) return;
    setSelectedIdx(allLines.length > 0 ? allLines.slice(0, 2).map((_, i) => i) : []);
    if (!track.coverUrl) {
      setCoverImg(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      if (!cancelled) setCoverImg(img);
    };
    img.onerror = () => {
      if (!cancelled) setCoverImg(null);
    };
    img.src = window.vkDesktop?.proxyImageUrl
      ? window.vkDesktop.proxyImageUrl(track.coverUrl)
      : track.coverUrl;
    return () => {
      cancelled = true;
    };
  }, [open, track?.key, track?.coverUrl, allLines.length]);

  useEffect(() => {
    if (!open || !track || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const chosen = selectedIdx
      .slice()
      .sort((a, b) => a - b)
      .map((i) => allLines[i])
      .filter(Boolean);

    ctx.clearRect(0, 0, W, H);

    // 1. Background
    if (style === 'gradient') {
      const c1 = palette?.[0] || '#4f46e5';
      const c2 = palette?.[1] || '#2563eb';
      const c3 = palette?.[2] || '#0f172a';
      const c4 = palette?.[3] || '#7c3aed';
      const base = ctx.createLinearGradient(0, 0, W, H);
      base.addColorStop(0, c1);
      base.addColorStop(0.55, c2);
      base.addColorStop(1, c3);
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, W, H);

      const glow = ctx.createRadialGradient(W * 0.82, H * 0.16, 40, W * 0.82, H * 0.16, 520);
      glow.addColorStop(0, `${c4}cc`);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);

      const shade = ctx.createLinearGradient(0, 0, 0, H);
      shade.addColorStop(0, 'rgba(0,0,0,0.08)');
      shade.addColorStop(1, 'rgba(0,0,0,0.52)');
      ctx.fillStyle = shade;
      ctx.fillRect(0, 0, W, H);
    } else if (style === 'dark') {
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, '#12131a');
      g.addColorStop(1, '#09090d');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    } else {
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, '#f8fafc');
      g.addColorStop(1, '#e8eef7');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    const isLight = style === 'light';
    const textMain = isLight ? '#111827' : '#ffffff';
    const textSub = isLight ? 'rgba(17,24,39,0.68)' : 'rgba(255,255,255,0.78)';
    const pad = 74;

    // 2. Top Cover + Track Meta
    const coverSize = chosen.length > 0 ? 188 : 460;
    const coverX = chosen.length > 0 ? pad : (W - coverSize) / 2;
    const coverY = chosen.length > 0 ? 78 : 132;

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.34)';
    ctx.shadowBlur = 42;
    ctx.shadowOffsetY = 18;
    roundRectPath(ctx, coverX, coverY, coverSize, coverSize, 28);
    ctx.fillStyle = isLight ? '#cbd5e1' : '#1e293b';
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundRectPath(ctx, coverX, coverY, coverSize, coverSize, 28);
    ctx.clip();
    if (coverImg) {
      ctx.drawImage(coverImg, coverX, coverY, coverSize, coverSize);
    } else {
      ctx.fillStyle = palette?.[0] || '#3f8ae0';
      ctx.fillRect(coverX, coverY, coverSize, coverSize);
    }
    ctx.restore();

    if (chosen.length > 0) {
      const metaX = coverX + coverSize + 36;
      const metaW = W - metaX - pad;
      ctx.fillStyle = textMain;
      ctx.font = '800 42px "Segoe UI", system-ui, sans-serif';
      const titleLines = wrapLines(ctx, track.title, metaW).slice(0, 2);
      let ty = coverY + (titleLines.length === 1 ? 82 : 62);
      for (const tl of titleLines) {
        ctx.fillText(tl, metaX, ty);
        ty += 48;
      }
      ctx.fillStyle = textSub;
      ctx.font = '600 28px "Segoe UI", system-ui, sans-serif';
      const artistLine = wrapLines(ctx, track.artist, metaW)[0] || track.artist;
      ctx.fillText(artistLine, metaX, ty + 8);

      // 3. Lyric Quote Block
      ctx.fillStyle = isLight ? 'rgba(17,24,39,0.22)' : 'rgba(255,255,255,0.42)';
      roundRectPath(ctx, pad, 340, 6, 560, 3);
      ctx.fill();

      ctx.fillStyle = textMain;
      ctx.font = '800 48px "Segoe UI", system-ui, sans-serif';
      let ly = 408;
      for (const rawLine of chosen) {
        const wrapped = wrapLines(ctx, rawLine, W - pad * 2 - 44);
        for (const wl of wrapped) {
          if (ly > 900) break;
          ctx.fillText(wl, pad + 34, ly);
          ly += 62;
        }
        ly += 18;
      }
    } else {
      ctx.textAlign = 'center';
      ctx.fillStyle = textMain;
      ctx.font = '800 54px "Segoe UI", system-ui, sans-serif';
      const titleLines = wrapLines(ctx, track.title, W - pad * 2).slice(0, 2);
      let ty = 700;
      for (const tl of titleLines) {
        ctx.fillText(tl, W / 2, ty);
        ty += 62;
      }
      ctx.fillStyle = textSub;
      ctx.font = '600 34px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(track.artist, W / 2, ty + 18);
      ctx.textAlign = 'left';
    }

    // 4. Bottom Vexa Pill Badge
    const badgeY = H - 118;
    ctx.fillStyle = isLight ? 'rgba(17,24,39,0.08)' : 'rgba(255,255,255,0.16)';
    roundRectPath(ctx, pad, badgeY, 178, 52, 26);
    ctx.fill();
    ctx.fillStyle = isLight ? '#14171f' : '#ffffff';
    roundRectPath(ctx, pad + 14, badgeY + 11, 30, 30, 9);
    ctx.fill();
    ctx.fillStyle = isLight ? '#ffffff' : '#111827';
    ctx.font = '900 18px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('V', pad + 23, badgeY + 32);
    ctx.fillStyle = textMain;
    ctx.font = '800 22px "Segoe UI", system-ui, sans-serif';
    ctx.fillText('Vexa', pad + 56, badgeY + 34);

    if (track.isReplaced) {
      ctx.textAlign = 'right';
      ctx.fillStyle = textSub;
      ctx.font = '600 20px "Segoe UI", system-ui, sans-serif';
      ctx.fillText('⇄ FckCensor', W - pad, badgeY + 34);
      ctx.textAlign = 'left';
    }
  }, [open, track, style, selectedIdx, allLines, coverImg, palette]);

  if (!open || !track) return null;

  const toggleLine = (idx: number) => {
    setSelectedIdx((prev) => {
      if (prev.includes(idx)) return prev.filter((x) => x !== idx);
      if (prev.length >= 4) {
        onNotify('Можно выбрать до 4 строк', 'info');
        return prev;
      }
      return [...prev, idx];
    });
  };

  const handleCopyPng = async () => {
    const canvas = canvasRef.current;
    if (!canvas || copying) return;
    setCopying(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png')
      );
      if (!blob) throw new Error('Не удалось сформировать PNG');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      onNotify('Карточка скопирована в буфер обмена!', 'ok');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Буфер обмена недоступен — используйте «Скачать PNG»',
        'err'
      );
    } finally {
      setCopying(false);
    }
  };

  const handleDownloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    const safeName = `${track.artist} - ${track.title}`.replace(/[\\/:*?"<>|]/g, '_');
    a.download = `${safeName} (Vexa).png`;
    a.click();
    onNotify('PNG-карточка сохранена', 'ok');
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card share-card-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Поделиться карточкой трека</h2>
          <button className="icon-btn" onClick={onClose}>
            <IconClose size={15} />
          </button>
        </div>

        <div className="share-card-grid">
          <div className="share-canvas-wrap">
            <canvas
              ref={canvasRef}
              width={900}
              height={1125}
              className="share-canvas-preview"
            />
          </div>

          <div className="share-controls">
            <div className="share-label">Стиль карточки</div>
            <div className="share-style-row">
              {(
                [
                  { id: 'gradient', label: 'Градиент' },
                  { id: 'dark', label: 'Тёмная' },
                  { id: 'light', label: 'Светлая' },
                ] as const
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`share-style-btn ${style === s.id ? 'active' : ''}`}
                  onClick={() => setStyle(s.id)}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="share-label">
              Строчки текста ({selectedIdx.length}/4)
            </div>
            {allLines.length === 0 ? (
              <div className="share-empty-lyrics">
                Для этого трека нет текста — будет создана карточка с обложкой.
              </div>
            ) : (
              <div className="share-lines-list">
                {allLines.map((line, idx) => {
                  const active = selectedIdx.includes(idx);
                  return (
                    <button
                      key={`${idx}-${line.slice(0, 12)}`}
                      type="button"
                      className={`share-line-chip ${active ? 'active' : ''}`}
                      onClick={() => toggleLine(idx)}
                    >
                      <span className="share-line-check">
                        {active ? <IconCheck size={12} /> : null}
                      </span>
                      <span className="share-line-text">{line}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="share-actions-row">
              <button className="btn btn-primary" disabled={copying} onClick={() => void handleCopyPng()}>
                <IconCopy size={14} /> {copying ? 'Копирую...' : 'Скопировать PNG'}
              </button>
              <button className="btn" onClick={handleDownloadPng}>
                <IconDownload size={14} /> Скачать PNG
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
