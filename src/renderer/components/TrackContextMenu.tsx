import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { CustomPlaylist, VkPlaylist, VkTrack } from '../../shared/types';
import {
  IconChevronDown,
  IconDisc,
  IconDownload,
  IconLink,
  IconMinus,
  IconPlaylistAdd,
  IconPlus,
  IconQueue,
  IconQueueNext,
  IconRadio,
  IconShare,
  IconSnippet,
  IconSwap,
  IconThumbDown,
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
  vkPlaylists: VkPlaylist[];
  customPlaylists: CustomPlaylist[];
  onClose: () => void;
  onShare: (track: VkTrack) => void;
  onOpenSnippet?: (track: VkTrack) => void;
  onDislike: (track: VkTrack) => void;
  onStartRadio: (track: VkTrack) => void;
  onOpenAlbum: (track: VkTrack) => void;
  onCopyLink: (track: VkTrack) => void;
  onAddToVkPlaylist: (playlist: VkPlaylist, track: VkTrack) => void;
  onAddToCustomPlaylist: (playlistId: string, track: VkTrack) => void;
  onCreatePlaylistWithTrack: (name: string, track: VkTrack) => void;
  onPlayNext: (track: VkTrack) => void;
  onAddToQueue: (track: VkTrack) => void;
  onOpenArtist: (name: string, id?: string) => void;
  onOverride: (track: VkTrack) => void;
  onDownload: (track: VkTrack) => void;
  onAddOrDelete: (track: VkTrack, mode: 'library' | 'external' | 'offline') => void;
}

export function TrackContextMenu({
  menu,
  vkPlaylists,
  customPlaylists,
  onClose,
  onShare,
  onOpenSnippet,
  onDislike,
  onStartRadio,
  onOpenAlbum,
  onCopyLink,
  onAddToVkPlaylist,
  onAddToCustomPlaylist,
  onCreatePlaylistWithTrack,
  onPlayNext,
  onAddToQueue,
  onOpenArtist,
  onOverride,
  onDownload,
  onAddOrDelete,
}: Props) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [playlistsOpen, setPlaylistsOpen] = useState(true);
  const [showAllPl, setShowAllPl] = useState(false);
  const [creatingPl, setCreatingPl] = useState(false);
  const [newPlName, setNewPlName] = useState('');
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => {
    if (!menu) return;
    setPlaylistsOpen(true);
    setShowAllPl(false);
    setCreatingPl(false);
    setNewPlName('');
  }, [menu?.track.key, menu?.x, menu?.y]);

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

  useLayoutEffect(() => {
    if (!menu || !ref.current) {
      setPos(null);
      return;
    }
    const rect = ref.current.getBoundingClientRect();
    const w = rect.width || 268;
    const maxH = Math.max(220, window.innerHeight - 136);
    const h = Math.min(rect.height || 420, maxH);
    let left = menu.x - w;
    if (left < 8) left = menu.x;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    let top = menu.y;
    if (top + h > window.innerHeight - 86) {
      top = Math.max(46, window.innerHeight - h - 86);
    }
    setPos({ left, top });
  }, [menu, vkPlaylists.length, customPlaylists.length, playlistsOpen, showAllPl, creatingPl]);

  if (!menu) return null;

  const isRadio = Boolean(menu.track.isRadio);
  const fallbackLeft = Math.max(8, Math.min(menu.x - 268, window.innerWidth - 276));
  const fallbackTop = Math.max(8, Math.min(menu.y, window.innerHeight - 440));
  const left = pos ? pos.left : fallbackLeft;
  const top = pos ? pos.top : fallbackTop;
  const primaryArtist = menu.track.artists?.[0] ?? {
    name: menu.track.artist.split(',')[0].trim(),
  };
  const mergedPlaylists: Array<
    | { kind: 'vk'; key: string; title: string; pl: VkPlaylist }
    | { kind: 'local'; key: string; title: string; pl: CustomPlaylist }
  > = [
    ...(menu.mode !== 'offline'
      ? vkPlaylists.map((pl) => ({ kind: 'vk' as const, key: `vk_${pl.key}`, title: pl.title, pl }))
      : []),
    ...customPlaylists.map((pl) => ({ kind: 'local' as const, key: `loc_${pl.id}`, title: pl.title, pl })),
  ];
  const visiblePlaylists = showAllPl ? mergedPlaylists : mergedPlaylists.slice(0, 4);

  const act = (fn: () => void) => {
    fn();
    onClose();
  };

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    const clean = newPlName.trim();
    if (!clean) return;
    onCreatePlaylistWithTrack(clean, menu.track);
    onClose();
  };

  return (
    <div
      ref={ref}
      className="ctx-menu vk-ctx-menu"
      style={{ left, top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <button className="vk-ctx-item" onClick={() => act(() => onShare(menu.track))}>
        <span className="vk-ctx-icon"><IconShare size={17} /></span>
        <span>Поделиться</span>
      </button>

      {!isRadio && onOpenSnippet && (
        <button className="vk-ctx-item" onClick={() => act(() => onOpenSnippet(menu.track))}>
          <span className="vk-ctx-icon"><IconSnippet size={17} /></span>
          <span>Открыть сниппет</span>
        </button>
      )}

      {!isRadio && menu.mode !== 'offline' && (
        <button className="vk-ctx-item" onClick={() => act(() => onDislike(menu.track))}>
          <span className="vk-ctx-icon"><IconThumbDown size={17} /></span>
          <span>Не нравится</span>
        </button>
      )}

      {!isRadio && menu.mode !== 'offline' && (
        <button className="vk-ctx-item" onClick={() => act(() => onStartRadio(menu.track))}>
          <span className="vk-ctx-icon"><IconRadio size={17} /></span>
          <span>Микс по треку</span>
        </button>
      )}

      {menu.track.album && (
        <button className="vk-ctx-item" onClick={() => act(() => onOpenAlbum(menu.track))}>
          <span className="vk-ctx-icon"><IconDisc size={17} /></span>
          <span>Открыть альбом</span>
        </button>
      )}

      <button className="vk-ctx-item" onClick={() => act(() => onCopyLink(menu.track))}>
        <span className="vk-ctx-icon"><IconLink size={17} /></span>
        <span>Скопировать ссылку</span>
      </button>

      {!isRadio && (
        <>
          <div className="vk-ctx-sep" />

          <button
            className="vk-ctx-item"
            onClick={() => setPlaylistsOpen((v) => !v)}
          >
            <span className="vk-ctx-icon"><IconPlaylistAdd size={17} /></span>
            <span className="vk-ctx-grow">Добавить в плейлист</span>
            <span className={`vk-ctx-chevron ${playlistsOpen ? 'open' : ''}`}>
              <IconChevronDown size={15} />
            </span>
          </button>

          {playlistsOpen && (
            <div className="vk-ctx-sublist">
              {creatingPl ? (
                <form className="vk-ctx-new-form" onSubmit={handleCreateSubmit}>
                  <input
                    className="vk-ctx-new-input"
                    placeholder="Название плейлиста..."
                    value={newPlName}
                    onChange={(e) => setNewPlName(e.target.value)}
                    autoFocus
                  />
                  <button className="vk-ctx-new-ok" type="submit">OK</button>
                </form>
              ) : (
                <button
                  className="vk-ctx-item"
                  onClick={() => setCreatingPl(true)}
                >
                  <span className="vk-ctx-icon"><IconPlus size={17} /></span>
                  <span>Новый плейлист</span>
                </button>
              )}

              {visiblePlaylists.map((item) => (
                <button
                  key={item.key}
                  className="vk-ctx-item vk-ctx-pl-item"
                  onClick={() =>
                    act(() =>
                      item.kind === 'vk'
                        ? onAddToVkPlaylist(item.pl, menu.track)
                        : onAddToCustomPlaylist(item.pl.id, menu.track)
                    )
                  }
                >
                  <span className="vk-ctx-ellipsis vk-ctx-grow">{item.title}</span>
                  {item.kind === 'vk' && <span className="vk-ctx-badge">VK</span>}
                </button>
              ))}

              {mergedPlaylists.length > 4 && (
                <button
                  className="vk-ctx-item vk-ctx-pl-item muted"
                  onClick={() => setShowAllPl((v) => !v)}
                >
                  <span>{showAllPl ? 'Свернуть' : `Показать все (${mergedPlaylists.length})...`}</span>
                </button>
              )}
            </div>
          )}
        </>
      )}

      <div className="vk-ctx-sep" />

      <div className="vk-ctx-secondary">
        <button className="vk-ctx-item compact" onClick={() => act(() => onPlayNext(menu.track))}>
          <span className="vk-ctx-icon subtle"><IconQueueNext size={15} /></span>
          <span>Включить следующим</span>
        </button>
        <button className="vk-ctx-item compact" onClick={() => act(() => onAddToQueue(menu.track))}>
          <span className="vk-ctx-icon subtle"><IconQueue size={15} /></span>
          <span>В очередь</span>
        </button>
        {!isRadio && (
          <button
            className="vk-ctx-item compact"
            onClick={() => act(() => onOpenArtist(primaryArtist.name, primaryArtist.id))}
          >
            <span className="vk-ctx-icon subtle"><IconUser size={15} /></span>
            <span>Карточка артиста</span>
          </button>
        )}
        {!isRadio && menu.mode !== 'offline' && (
          <button className="vk-ctx-item compact" onClick={() => act(() => onDownload(menu.track))}>
            <span className="vk-ctx-icon subtle"><IconDownload size={15} /></span>
            <span>Скачать на ПК</span>
          </button>
        )}
        {!isRadio && menu.mode !== 'offline' && (
          <button className="vk-ctx-item compact" onClick={() => act(() => onOverride(menu.track))}>
            <span className="vk-ctx-icon subtle"><IconSwap size={15} /></span>
            <span>Подменить (FckCensor)</span>
          </button>
        )}
        {!isRadio && (
          <button
            className={`vk-ctx-item compact ${menu.mode === 'offline' || menu.mode === 'library' || menu.inLibrary ? 'danger' : ''}`}
            onClick={() => act(() => onAddOrDelete(menu.track, menu.mode))}
          >
            <span className="vk-ctx-icon subtle">
              {menu.mode === 'offline' ? (
                <IconTrash size={15} />
              ) : menu.mode === 'library' || menu.inLibrary ? (
                <IconMinus size={15} />
              ) : (
                <IconPlus size={15} />
              )}
            </span>
            <span>
              {menu.mode === 'offline'
                ? 'Удалить файл с ПК'
                : menu.mode === 'library' || menu.inLibrary
                ? 'Удалить из «Моей музыки»'
                : 'Добавить в «Мою музыку»'}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
