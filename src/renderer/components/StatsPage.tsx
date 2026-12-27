import type { VkTrack } from '../../shared/types';
import { IconMusic, IconPlay, IconTrash } from './Icons';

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

interface Props {
  stats: ListeningStats;
  onPlayTrack: (track: VkTrack) => void;
  onSearchArtist: (artist: string) => void;
  onReset: () => void;
}

function fmtTotalTime(sec: number): string {
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins} мин`;
  const h = Math.floor(mins / 60);
  const remM = mins % 60;
  return `${h} ч ${remM} м`;
}

export function StatsPage({ stats, onPlayTrack, onSearchArtist, onReset }: Props) {
  const topTracks = Object.values(stats.tracks)
    .sort((a, b) => b.count - a.count || b.seconds - a.seconds)
    .slice(0, 5);
  const topArtists = Object.values(stats.artists)
    .sort((a, b) => b.count - a.count || b.seconds - a.seconds)
    .slice(0, 5);
  const maxArtistCount = Math.max(1, topArtists[0]?.count ?? 1);
  const maxHourVal = Math.max(1, ...stats.hours);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Статистика</h1>
          <p className="page-sub">Ваши личные итоги прослушивания в Vexa</p>
        </div>
        {stats.totalPlays > 0 && (
          <button className="btn btn-danger" onClick={onReset}>
            <IconTrash size={14} /> Сбросить
          </button>
        )}
      </div>

      <div className="stats-kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Время прослушивания</div>
          <div className="kpi-value">{fmtTotalTime(stats.totalSeconds)}</div>
          <div className="kpi-sub">Локально на этом ПК</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Всего запусков</div>
          <div className="kpi-value">{stats.totalPlays}</div>
          <div className="kpi-sub">{Object.keys(stats.tracks).length} уникальных треков</div>
        </div>
        <div className="kpi-card accent">
          <div className="kpi-label">Спасено FckCensor</div>
          <div className="kpi-value">{stats.replacedPlays}</div>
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
                    <div className="stats-cover tr-cover-empty"><IconMusic size={14} /></div>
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
              {topArtists.map((a) => (
                <button
                  key={a.name}
                  className="stats-artist-row"
                  onClick={() => onSearchArtist(a.name)}
                >
                  <div className="stats-artist-head">
                    <span>{a.name}</span>
                    <span className="row-sub">{a.count} раз</span>
                  </div>
                  <div className="stats-bar-bg">
                    <div
                      className="stats-bar-fill"
                      style={{ width: `${Math.max(8, (a.count / maxArtistCount) * 100)}%` }}
                    />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="card" style={{ gridColumn: '1 / -1' }}>
          <div className="card-title">Активность по часам</div>
          <div className="hour-chart">
            {stats.hours.map((val, hour) => (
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
    </div>
  );
}
