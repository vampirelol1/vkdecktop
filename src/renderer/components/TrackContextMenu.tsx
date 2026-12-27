import { useEffect, useRef } from 'react';
import type { CustomPlaylist, VkTrack } from '../../shared/types';
import {
  IconCopy,
  IconDownload,
  IconFolderPlus,
  IconMinus,
  IconPlay,
  IconPlus,
  IconQueue,
  IconQueueNext,
  IconRadio,
  IconSwap,
  IconTrash,
  IconUser,
} from './Icons';

export interface ContextMenuState {
  track: VkTrack;
  x: number;
  y: number;
  mode: 'library' | 'external' | 'offline';
  inLibrary: boolean;
}

interface Props {
  menu: ContextMenuState | null;
  customPlaylists: CustomPlaylist[];
  onClose: () => void;
  onPlayNow: (track: VkTrack) => void;
  onPlayNext: (track: VkTrack) => void;
  onAddToQueue: (track: VkTrack) => void;
  onOpenArtist: (name: string, id?: string) => void;
  onStartRadio: (track: VkTrack) => void;
  onAddToCustomPlaylist: (playlistId: string, track: VkTrack) => void;
  onOverride: (track: VkTrack) => void;
  onDownload: (track: VkTrack) => void;
  onShowInfo: (track: VkTrack) => void;
  onCopy: (track: VkTrack) => void;
  onAddOrDelete: (track: VkTrack, mode: 'library' | 'external' | 'offline') => void;
}

export function TrackContextMenu({
  menu,
  customPlaylists,
  onClose,
  onPlayNow,
  onPlayNext,
  onAddToQueue,
  onOpenArtist,
  onStartRadio,
  onAddToCustomPlaylist,
  onOverride,
  onDownload,
  onShowInfo,
  onCopy,
  onAddOrDelete,
}: Props) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const menuW = 248;
  const menuH = 380 + Math.min(3, customPlaylists.length) * 30;
  const left = Math.min(window.innerWidth - menuW - 10, Math.max(8, menu.x));
  const top = Math.min(window.innerHeight - menuH - 10, Math.max(8, menu.y));
  const primaryArtist = menu.track.artists?.[0] ?? { name: menu.track.artist.split(',')[0].trim() };

  const act = (fn: () => void) => {
    fn();
    onClose();
  };

  return (
    <div
      ref={ref}
      className="ctx-menu"
      style={{ left, top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="ctx-head">
        <div className="ctx-title">{menu.track.title}</div>
        <div className="ctx-sub">{menu.track.artist}</div>
      </div>

      <button className="ctx-item" onClick={() => act(() => onPlayNow(menu.track))}>
        <IconPlay size={14} /> Воспроизвести сейчас
      </button>
      <button className="ctx-item" onClick={() => act(() => onPlayNext(menu.track))}>
        <IconQueueNext size={14} /> Включить следующим
      </button>
      <button className="ctx-item" onClick={() => act(() => onAddToQueue(menu.track))}>
        <IconQueue size={14} /> Добавить в очередь
      </button>

      <div className="ctx-sep" />

      <button className="ctx-item" onClick={() => act(() => onOpenArtist(primaryArtist.name, primaryArtist.id))}>
        <IconUser size={14} /> Карточка артиста
      </button>
      {menu.mode !== 'offline' && (
        <button className="ctx-item" onClick={() => act(() => onStartRadio(menu.track))}>
          <IconRadio size={14} /> Волна по треку
        </button>
      )}

      {customPlaylists.length > 0 && (
        <>
          <div className="ctx-sep" />
          <div className="ctx-section">В подборку</div>
          {customPlaylists.slice(0, 4).map((pl) => (
            <button
              key={pl.id}
              className="ctx-item"
              onClick={() => act(() => onAddToCustomPlaylist(pl.id, menu.track))}
            >
              <IconFolderPlus size={14} /> {pl.title}
            </button>
          ))}
        </>
      )}

      <div className="ctx-sep" />

      {menu.mode !== 'offline' && (
        <button className="ctx-item" onClick={() => act(() => onOverride(menu.track))}>
          <IconSwap size={14} /> Подменить (FckCensor)
        </button>
      )}
      {menu.mode !== 'offline' && (
        <button className="ctx-item" onClick={() => act(() => onDownload(menu.track))}>
          <IconDownload size={14} /> Скачать на ПК (офлайн)
        </button>
      )}
      <button className="ctx-item" onClick={() => act(() => onShowInfo(menu.track))}>
        <IconUser size={14} /> Свойства трека
      </button>
      <button className="ctx-item" onClick={() => act(() => onCopy(menu.track))}>
        <IconCopy size={14} /> Копировать название
      </button>

      <div className="ctx-sep" />

      <button
        className={`ctx-item ${menu.mode === 'offline' || menu.mode === 'library' || menu.inLibrary ? 'danger' : ''}`}
        onClick={() => act(() => onAddOrDelete(menu.track, menu.mode))}
      >
        {menu.mode === 'offline' ? (
          <>
            <IconTrash size={14} /> Удалить файл с ПК
          </>
        ) : menu.mode === 'library' || menu.inLibrary ? (
          <>
            <IconMinus size={14} /> Удалить из «Моей музыки»
          </>
        ) : (
          <>
            <IconPlus size={14} /> Добавить в «Мою музыку»
          </>
        )}
      </button>
    </div>
  );
}
