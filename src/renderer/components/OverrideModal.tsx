import { useEffect, useState } from 'react';
import type { ManualOverride, VkTrack } from '../../shared/types';

interface Props {
  track: VkTrack | null;
  onClose: () => void;
  onSaved: () => void;
}

export function OverrideModal({ track, onClose, onSaved }: Props) {
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [coverUrl, setCoverUrl] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [hasExisting, setHasExisting] = useState(false);

  useEffect(() => {
    if (!track) return;
    let cancelled = false;
    setTitle(track.title);
    setArtist(track.artist);
    setCoverUrl(track.coverUrl);
    setAudioUrl('');
    setHasExisting(false);

    void window.vkDesktop.fckListOverrides().then((list) => {
      if (cancelled) return;
      const existing = list.find((o) => o.key === track.key);
      if (existing) {
        setHasExisting(true);
        if (existing.title) setTitle(existing.title);
        if (existing.artist) setArtist(existing.artist);
        if (existing.coverUrl) setCoverUrl(existing.coverUrl);
        if (existing.audioUrl) setAudioUrl(existing.audioUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [track]);

  if (!track) return null;

  const handleSave = async () => {
    const entry: ManualOverride = {
      key: track.key,
      title: title.trim() || undefined,
      artist: artist.trim() || undefined,
      coverUrl: coverUrl.trim() || undefined,
      audioUrl: audioUrl.trim() || undefined,
    };
    await window.vkDesktop.fckSaveOverride(entry);
    onSaved();
    onClose();
  };

  const handleDelete = async () => {
    await window.vkDesktop.fckDeleteOverride(track.key);
    onSaved();
    onClose();
  };

  const handlePickFile = async () => {
    const picked = await window.vkDesktop.pickAudioFile();
    if (picked) setAudioUrl(picked);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="modal-title">⇄ Подмена трека (FckCensor)</div>
            <div className="row-sub">ID: {track.key}</div>
          </div>
          <button className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="field">
          <label>Название</label>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>

        <div className="field">
          <label>Исполнитель</label>
          <input className="input" value={artist} onChange={(e) => setArtist(e.target.value)} />
        </div>

        <div className="field">
          <label>Ссылка на обложку (https://...)</label>
          <input
            className="input"
            placeholder="https://..."
            value={coverUrl}
            onChange={(e) => setCoverUrl(e.target.value)}
          />
        </div>

        <div className="field">
          <label>Аудиофайл (локальный путь или https://... .mp3/.m3u8)</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="input"
              placeholder="Оставьте пустым для оригинального звука"
              value={audioUrl}
              onChange={(e) => setAudioUrl(e.target.value)}
            />
            <button className="btn" onClick={() => void handlePickFile()}>
              Файл...
            </button>
          </div>
        </div>

        <div className="modal-actions">
          {hasExisting && (
            <button className="btn btn-danger" onClick={() => void handleDelete()}>
              Удалить подмену
            </button>
          )}
          <div style={{ flex: 1 }} />
          <button className="btn" onClick={onClose}>
            Отмена
          </button>
          <button className="btn btn-primary" onClick={() => void handleSave()}>
            Сохранить
          </button>
        </div>
      </div>
    </div>
  );
}
