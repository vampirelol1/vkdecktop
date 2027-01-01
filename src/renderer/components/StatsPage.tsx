import { useEffect, useMemo, useRef, useState } from 'react';
import type { VkTrack } from '../../shared/types';
import { IconClose, IconCopy, IconDownload, IconPlay, IconShare, IconTrackNote, IconTrash } from './Icons';

export interface PlayLogEntry {
  ts: number;
  track: VkTrack;
  seconds: number;
}

export interface ListeningStats {
  totalSeconds: number;
  totalPlays: number;
  replacedPlays: number;
  hours: number[]; // length 24
  tracks: Record<string, { track: VkTrack; count: number; seconds: number }>;
  artists: Record<string, { name: string; count: number; seconds: number }>;
}

export const EMPTY_STATS: ListeningStats = {
  totalSeconds: 0,
  totalPlays: 0,
  replacedPlays: 0,
  hours: new Array(24).fill(0),
  tracks: {},
  artists: {},
};

type Period = 'week' | 'month' | 'all';

interface Props {
  stats: ListeningStats;
  playLog?: PlayLogEntry[];
  onPlayTrack: (track: VkTrack) => void;
  onSearchArtist: (artist: string) => void;
  onReset: () => void;
  onNotify?: (msg: string, kind: 'ok' | 'info' | 'err') => void;
}

function fmtTotalTime(sec: number): string {
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins} мин`;
  const h = Math.floor(mins / 60);
  const remM = mins % 60;
  return `${h} ч ${remM} м`;
}

function aggregateFromLog(entries: PlayLogEntry[]): ListeningStats {
  const out: ListeningStats = {
    totalSeconds: 0,
    totalPlays: 0,
    replacedPlays: 0,
    hours: new Array(24).fill(0),
    tracks: {},
    artists: {},
  };
  for (const e of entries) {
    const sec = Math.max(0, Number(e.seconds) || 0);
    out.totalPlays += 1;
    out.totalSeconds += sec;
    if (e.track.isReplaced) out.replacedPlays += 1;
    const hr = new Date(e.ts).getHours();
    if (hr >= 0 && hr < 24) out.hours[hr] += sec || 30;
    const tKey = e.track.key;
    if (!out.tracks[tKey]) {
      out.tracks[tKey] = { track: e.track, count: 0, seconds: 0 };
    }
    out.tracks[tKey].count += 1;
    out.tracks[tKey].seconds += sec;
    const aName = (e.track.artist.split(',')[0] || e.track.artist).trim();
    if (aName) {
      const aKey = aName.toLowerCase();
      if (!out.artists[aKey]) out.artists[aKey] = { name: aName, count: 0, seconds: 0 };
      out.artists[aKey].count += 1;
      out.artists[aKey].seconds += sec;
    }
  }
  return out;
}

function loadImg(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!url) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const proxied = window.vkDesktop.proxyImageUrl ? window.vkDesktop.proxyImageUrl(url) : url;
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = proxied;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function StatsPage({ stats, playLog = [], onPlayTrack, onSearchArtist, onReset, onNotify }: Props) {
  const [period, setPeriod] = useState<Period>('all');
  const [replayOpen, setReplayOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const activeStats = useMemo(() => {
    if (period === 'all') return stats;
    const now = Date.now();
    const cutoff = period === 'week' ? now - 7 * 86_400_000 : now - 30 * 86_400_000;
    const filtered = playLog.filter((e) => e.ts >= cutoff);
    return aggregateFromLog(filtered);
  }, [period, stats, playLog]);

  const periodLabel = period === 'week' ? 'За неделю' : period === 'month' ? 'За месяц' : 'За всё время';

  const topTracks = useMemo(
    () =>
      Object.values(activeStats.tracks)
        .sort((a, b) => b.count - a.count || b.seconds - a.seconds)
        .slice(0, 5),
    [activeStats.tracks]
  );

  const artistCoverMap = useMemo(() => {
    const map = new Map<string, string>();
    const allTracks = Object.values(activeStats.tracks).sort((a, b) => b.count - a.count);
    for (const entry of allTracks) {
      if (!entry.track.coverUrl) continue;
      const first = (entry.track.artist.split(',')[0] || entry.track.artist).trim().toLowerCase();
      if (first && !map.has(first)) map.set(first, entry.track.coverUrl);
    }
    return map;
  }, [activeStats.tracks]);

  const topArtists = useMemo(
    () =>
      Object.values(activeStats.artists)
        .sort((a, b) => b.count - a.count || b.seconds - a.seconds)
        .slice(0, 5),
    [activeStats.artists]
  );

  const maxArtistCount = Math.max(1, topArtists[0]?.count ?? 1);
  const maxHourVal = Math.max(1, ...activeStats.hours);

  // Render Replay PNG card when modal opens
  useEffect(() => {
    if (!replayOpen || !canvasRef.current) return;
    let cancelled = false;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 900;
    const H = 1125;
    canvas.width = W;
    canvas.height = H;

    void (async () => {
      const covers = await Promise.all(topTracks.slice(0, 5).map((t) => loadImg(t.track.coverUrl)));
      if (cancelled) return;

      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#0f172a');
      bg.addColorStop(0.5, '#1e1b4b');
      bg.addColorStop(1, '#3b0764');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Soft ambient glows
      const g1 = ctx.createRadialGradient(180, 220, 40, 180, 220, 380);
      g1.addColorStop(0, 'rgba(56, 189, 248, 0.35)');
      g1.addColorStop(1, 'transparent');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, W, H);

      const g2 = ctx.createRadialGradient(740, 820, 40, 740, 820, 420);
      g2.addColorStop(0, 'rgba(232, 121, 249, 0.32)');
      g2.addColorStop(1, 'transparent');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, W, H);

      // Header
      ctx.fillStyle = 'rgba(255,255,255,0.68)';
      ctx.font = '700 22px system-ui, -apple-system, Segoe UI, sans-serif';
      ctx.fillText(`ИТОГИ VEXA · ${periodLabel.toUpperCase()}`, 64, 96);

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 72px system-ui, -apple-system, Segoe UI, sans-serif';
      ctx.fillText(fmtTotalTime(activeStats.totalSeconds), 64, 182);

      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = '600 24px system-ui, -apple-system, Segoe UI, sans-serif';
      ctx.fillText(
        `${activeStats.totalPlays} прослушиваний · ${activeStats.replacedPlays} спасено FckCensor`,
        64,
        228
      );

      // Top Tracks card
      drawRoundedRect(ctx, 56, 276, W - 112, 430, 28);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = 'rgba(255,255,255,0.62)';
      ctx.font = '800 18px system-ui, -apple-system, Segoe UI, sans-serif';
      ctx.fillText('ТОП-5 ТРЕКОВ', 88, 324);

      topTracks.slice(0, 5).forEach((entry, i) => {
        const y = 354 + i * 68;
        ctx.fillStyle = 'rgba(255,255,255,0.48)';
        ctx.font = '800 24px system-ui, -apple-system, Segoe UI, sans-serif';
        ctx.fillText(String(i + 1), 88, y + 36);

        const img = covers[i];
        ctx.save();
        drawRoundedRect(ctx, 128, y + 4, 48, 48, 10);
        ctx.clip();
        if (img) ctx.drawImage(img, 128, y + 4, 48, 48);
        else {
          ctx.fillStyle = 'rgba(255,255,255,0.12)';
          ctx.fillRect(128, y + 4, 48, 48);
        }
        ctx.restore();

        ctx.fillStyle = '#fff';
        ctx.font = '700 23px system-ui, -apple-system, Segoe UI, sans-serif';
        const title = entry.track.title.length > 32 ? `${entry.track.title.slice(0, 31)}…` : entry.track.title;
        ctx.fillText(title, 194, y + 26);

        ctx.fillStyle = 'rgba(255,255,255,0.64)';
        ctx.font = '500 17px system-ui, -apple-system, Segoe UI, sans-serif';
        const artist = entry.track.artist.length > 38 ? `${entry.track.artist.slice(0, 37)}…` : entry.track.artist;
        ctx.fillText(artist, 194, y + 48);

        ctx.fillStyle = 'rgba(255,255,255,0.72)';
        ctx.font = '700 19px system-ui, -apple-system, Segoe UI, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(`${entry.count}×`, W - 90, y + 35);
        ctx.textAlign = 'left';
      });

      // Top Artists card
      drawRoundedRect(ctx, 56, 734, W - 112, 265, 28);
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.stroke();

      ctx.fillStyle = 'rgba(255,255,255,0.62)';
      ctx.font = '800 18px system-ui, -apple-system, Segoe UI, sans-serif';
      ctx.fillText('ТОП-5 ИСПОЛНИТЕЛЕЙ', 88, 780);

      topArtists.slice(0, 5).forEach((a, i) => {
        const y = 824 + i * 36;
        ctx.fillStyle = '#fff';
        ctx.font = '700 22px system-ui, -apple-system, Segoe UI, sans-serif';
        ctx.fillText(`${i + 1}.  ${a.name}`, 88, y);
        ctx.fillStyle = 'rgba(255,255,255,0.66)';
        ctx.font = '600 19px system-ui, -apple-system, Segoe UI, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(`${a.count} раз`, W - 90, y);
        ctx.textAlign = 'left';
      });

      // Watermark
      drawRoundedRect(ctx, W / 2 - 80, H - 88, 160, 44, 22);
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = '800 20px system-ui, -apple-system, Segoe UI, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Vexa Music', W / 2, H - 59);
      ctx.textAlign = 'left';
    })();

    return () => {
      cancelled = true;
    };
  }, [replayOpen, activeStats, topTracks, topArtists, periodLabel]);

  const copyReplayPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        onNotify?.('Карточка итогов скопирована!', 'ok');
      } catch {
        onNotify?.('Не удалось скопировать PNG', 'err');
      }
    }, 'image/png');
  };

  const downloadReplayPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `vexa-replay-${period}.png`;
    a.click();
    onNotify?.('Карточка итогов сохранена', 'ok');
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Статистика</h1>
          <p className="page-sub">Ваши личные итоги прослушивания в Vexa</p>
        </div>
        <div className="btn-row">
          <div className="m3-seg" role="tablist" aria-label="Период статистики">
            {(
              [
                { value: 'week', label: 'Неделя' },
                { value: 'month', label: 'Месяц' },
                { value: 'all', label: 'Всё время' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={period === opt.value}
                className={`m3-seg-btn ${period === opt.value ? 'active' : ''}`}
                onClick={() => setPeriod(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {activeStats.totalPlays > 0 && (
            <button className="btn btn-primary" onClick={() => setReplayOpen(true)}>
              <IconShare size={14} /> Карточка итогов
            </button>
          )}
          {stats.totalPlays > 0 && (
            <button className="btn btn-danger" onClick={onReset}>
              <IconTrash size={14} /> Сбросить
            </button>
          )}
        </div>
      </div>

      {period !== 'all' && activeStats.totalPlays === 0 && stats.totalPlays > 0 && (
        <div className="card" style={{ padding: '14px 18px' }}>
          <div className="row-sub">
            Журнал по датам начал собираться в этом обновлении — слушайте музыку, и разбивка «{periodLabel}» заполнится автоматически.
          </div>
        </div>
      )}

      <div className="stats-kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Время прослушивания</div>
          <div className="kpi-value">{fmtTotalTime(activeStats.totalSeconds)}</div>
          <div className="kpi-sub">{periodLabel} · локально на ПК</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Всего запусков</div>
          <div className="kpi-value">{activeStats.totalPlays}</div>
          <div className="kpi-sub">{Object.keys(activeStats.tracks).length} уникальных треков</div>
        </div>
        <div className="kpi-card accent">
          <div className="kpi-label">Спасено FckCensor</div>
          <div className="kpi-value">{activeStats.replacedPlays}</div>
          <div className="kpi-sub">Подменённых треков прослушано</div>
        </div>
      </div>

      <div className="settings-grid">
        <div className="card">
          <div className="card-title">Топ-5 треков</div>
          {topTracks.length === 0 ? (
            <div className="row-sub">Послушайте пару треков — здесь появится ваш топ.</div>
          ) : (
            <div className="stats-list">
              {topTracks.map((entry, idx) => (
                <button
                  key={entry.track.key}
                  className="stats-track-row"
                  onClick={() => onPlayTrack(entry.track)}
                >
                  <span className="stats-rank">{idx + 1}</span>
                  {entry.track.coverUrl ? (
                    <img className="stats-cover" src={entry.track.coverUrl} alt="" />
                  ) : (
                    <div className="stats-cover tr-cover-empty"><IconTrackNote size={18} /></div>
                  )}
                  <div className="tr-meta">
                    <div className="tr-title">{entry.track.title}</div>
                    <div className="tr-artist">{entry.track.artist}</div>
                  </div>
                  <span className="stats-badge">
                    <IconPlay size={10} /> {entry.count}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-title">Топ-5 исполнителей</div>
          {topArtists.length === 0 ? (
            <div className="row-sub">Пока нет данных по артистам.</div>
          ) : (
            <div className="stats-bars">
              {topArtists.map((a) => {
                const avatar = artistCoverMap.get(a.name.toLowerCase());
                return (
                  <button
                    key={a.name}
                    className="stats-artist-row"
                    onClick={() => onSearchArtist(a.name)}
                  >
                    <div className="stats-artist-head with-avatar">
                      <span className="stats-artist-id">
                        {avatar ? (
                          <img className="stats-artist-avatar" src={avatar} alt="" />
                        ) : (
                          <span className="stats-artist-avatar fallback">{a.name.slice(0, 1)}</span>
                        )}
                        <span>{a.name}</span>
                      </span>
                      <span className="row-sub">{a.count} раз</span>
                    </div>
                    <div className="stats-bar-bg">
                      <div
                        className="stats-bar-fill"
                        style={{ width: `${Math.max(8, (a.count / maxArtistCount) * 100)}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="card" style={{ gridColumn: '1 / -1' }}>
          <div className="card-title">Активность по часам</div>
          <div className="hour-chart">
            {activeStats.hours.map((val, hour) => (
              <div className="hour-col" key={hour} title={`${hour}:00 — ${Math.round(val / 60)} мин`}>
                <div className="hour-bar-wrap">
                  <div
                    className="hour-bar"
                    style={{ height: `${val > 0 ? Math.max(8, (val / maxHourVal) * 100) : 3}%`, opacity: val > 0 ? 1 : 0.25 }}
                  />
                </div>
                <span className="hour-label">{hour % 3 === 0 ? hour : ''}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {replayOpen && (
        <div className="modal-backdrop" onClick={() => setReplayOpen(false)}>
          <div className="modal-card replay-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="modal-title">Карточка итогов ({periodLabel})</div>
              <button className="icon-btn" onClick={() => setReplayOpen(false)}>
                <IconClose size={16} />
              </button>
            </div>
            <div className="replay-canvas-wrap">
              <canvas ref={canvasRef} className="replay-canvas" />
            </div>
            <div className="share-actions-row">
              <button type="button" className="btn btn-primary" onClick={copyReplayPng}>
                <IconCopy size={14} /> Скопировать PNG
              </button>
              <button type="button" className="btn" onClick={downloadReplayPng}>
                <IconDownload size={14} /> Скачать PNG
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
