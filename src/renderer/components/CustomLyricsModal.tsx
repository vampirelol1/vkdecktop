import { useEffect, useState } from 'react';
import type { VkTrack } from '../../shared/types';
import { IconClose } from './Icons';

interface Props {
  open: boolean;
  track: VkTrack | null;
  initialText: string;
  hasCustom: boolean;
  onSave: (text: string) => void;
  onReset: () => void;
  onClose: () => void;
}

export function CustomLyricsModal({ open, track, initialText, hasCustom, onSave, onReset, onClose }: Props) {
  const [text, setText] = useState('');

  useEffect(() => {
    if (open) setText(initialText);
  }, [open, initialText]);

  if (!open || !track) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card lrc-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <div className="modal-title">Свой текст / LRC-синхронизация</div>
            <div className="row-sub">{track.artist} — {track.title}</div>
          </div>
          <button className="icon-btn" onClick={onClose}><IconClose size={15} /></button>
        </div>

        <div className="row-sub">
          Поддерживается обычный текст и синхронный формат <span className="code-inline">[00:12.50] Строка текста</span>. Сохраняется локально для этого трека.
        </div>

        <textarea
          className="textarea lrc-textarea"
          placeholder={'[00:05.20] Первая строка\n[00:09.80] Вторая строка\n...'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoFocus
        />

        <div className="modal-actions">
          {hasCustom && (
            <button className="btn btn-danger" onClick={() => { onReset(); onClose(); }}>
              Вернуть исходный
            </button>
          )}
          <div style={{ flex: 1 }} />
          <button className="btn" onClick={onClose}>Отмена</button>
          <button
            className="btn btn-primary"
            disabled={!text.trim()}
            onClick={() => {
              onSave(text);
              onClose();
            }}
          >
            Сохранить
          </button>
        </div>
      </div>
    </div>
  );
}
