import type { VkTrack } from '../../shared/types';
import { IconClose, IconCopy, IconDownload, IconMusic, IconSwap } from './Icons';

interface Props {
  track: VkTrack | null;
  onClose: () => void;
  onArtistClick: (name: string, id?: string) => void;
  onOverride: (track: VkTrack) => void;
  onDownload: (track: VkTrack) => void;
  onCopy: (text: string) => void;
}

function fmtDur(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '—';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function fmtSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return 'Потоковое аудио';
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

export function TrackInfoModal({ track, onClose, onArtistClick, onOverride, onDownload, onCopy }: Props) {
  if (!track) return null;

  const formatLabel = track.localPath
    ? `Локальный файл (${track.localPath.split('.').pop()?.toUpperCase() || 'AUDIO'})`
    : /\.m3u8(\?|$)/i.test(track.url || '')
    ? 'HLS-поток (m3u8)'
    : track.url
    ? 'HTTP-аудиопоток (MP3/AAC)'
    : 'Требуется подмена / запрос ссылки';

  const summary = `${track.artist} — ${track.title} (ID: ${track.key})`;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card info-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title">Свойства трека</div>
          <button className="icon-btn" onClick={onClose}><IconClose size={15} /></button>
        </div>

        <div className="info-hero">
          {track.coverUrl ? (
            <img className="info-cover" src={track.coverUrl} alt="" />
          ) : (
            <div className="info-cover tr-cover-empty"><IconMusic size={34} /></div>
          )}
          <div className="info-meta">
            <h3>{track.title}</h3>
            {track.subtitle && <div className="row-sub">{track.subtitle}</div>}
            <div className="info-artists">
              {track.artists && track.artists.length > 0 ? (
                track.artists.map((a, i) => (
                  <button
                    key={`${a.name}-${i}`}
                    className="info-artist-chip"
                    onClick={() => {
                      onClose();
                      onArtistClick(a.name, a.id);
                    }}
                  >
                    {a.name}
                  </button>
                ))
              ) : (
                <button
                  className="info-artist-chip"
                  onClick={() => {
                    onClose();
                    onArtistClick(track.artist.split(',')[0].trim());
                  }}
                >
                  {track.artist}
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="info-grid">
          <div className="info-cell">
            <span>ID трека</span>
            <code>{track.key}</code>
          </div>
          <div className="info-cell">
            <span>Длительность</span>
            <b>{fmtDur(track.duration)}</b>
          </div>
          <div className="info-cell">
            <span>Альбом</span>
            <b>{track.album?.title || '—'}</b>
          </div>
          <div className="info-cell">
            <span>Размер</span>
            <b>{fmtSize(track.fileSizeBytes)}</b>
          </div>
          <div className="info-cell full">
            <span>Формат / источник</span>
            <b>{formatLabel}</b>
          </div>
          <div className="info-cell full">
            <span>FckCensor VK</span>
            <b style={{ color: track.isReplaced ? 'var(--success-text)' : undefined }}>
              {track.isReplaced ? '⇄ Подменён (чистая/расширенная версия)' : track.isRestricted ? '! Ограничен VK' : 'Оригинал VK'}
            </b>
          </div>
        </div>

        <div className="modal-actions">
          <button className="btn" onClick={() => onCopy(summary)}>
            <IconCopy size={14} /> Копировать
          </button>
          {!track.localPath && (
            <>
              <button className="btn" onClick={() => { onClose(); onOverride(track); }}>
                <IconSwap size={14} /> Подменить
              </button>
              <button className="btn btn-primary" onClick={() => { onDownload(track); onClose(); }}>
                <IconDownload size={14} /> Скачать
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
