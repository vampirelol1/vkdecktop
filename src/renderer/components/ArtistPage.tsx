import { useMemo, useState } from 'react';
import type { VkArtistProfile, VkPlaylist, VkTrack } from '../../shared/types';
import { splitTrackArtists } from './ArtistLinks';
import {
  IconChevronLeft,
  IconDownload,
  IconPlay,
  IconPlaylists,
  IconRadio,
  IconShuffle,
  IconUser,
} from './Icons';
import { TrackList } from './TrackList';

interface Props {
  artistName: string;
  profile: VkArtistProfile | null;
  loading: boolean;
  canGoBack: boolean;
  libraryTracks: VkTrack[];
  libraryKeys: Set<string>;
  isTrackInLibrary?: (track: VkTrack) => boolean;
  currentKey: string | null;
  isPlaying: boolean;
  markReplaced: boolean;
  onBack: () => void;
  onPlay: (tracks: VkTrack[], idx: number) => void;
  onShuffle: (tracks: VkTrack[]) => void;
  onStartRadio: (track: VkTrack) => void;
  onDownloadTop: (tracks: VkTrack[]) => void;
  onOpenAlbum: (album: VkPlaylist) => void;
  onOpenArtist: (name: string, id?: string) => void;
  onOverride: (track: VkTrack) => void;
  onDownload: (track: VkTrack) => void;
  onAddOrDelete: (track: VkTrack) => void;
  onContextMenu: (track: VkTrack, x: number, y: number) => void;
}

export function ArtistPage({
  artistName,
  profile,
  loading,
  canGoBack,
  libraryTracks,
  libraryKeys,
  isTrackInLibrary,
  currentKey,
  isPlaying,
  markReplaced,
  onBack,
  onPlay,
  onShuffle,
  onStartRadio,
  onDownloadTop,
  onOpenAlbum,
  onOpenArtist,
  onOverride,
  onDownload,
  onAddOrDelete,
  onContextMenu,
}: Props) {
  const [tab, setTab] = useState<'popular' | 'albums' | 'library' | 'related'>('popular');

  const displayName = profile?.name || artistName;
  const photoUrl = profile?.photoUrl || '';
  const tracks = profile?.tracks ?? [];
  const albums = profile?.albums ?? [];
  const related = profile?.relatedArtists ?? [];

  const inLibraryTracks = useMemo(() => {
    const target = displayName.toLowerCase().replace(/ё/g, 'е').trim();
    return libraryTracks.filter((t) =>
      splitTrackArtists(t).some(
        (a) => a.name.toLowerCase().replace(/ё/g, 'е').trim() === target
      )
    );
  }, [libraryTracks, displayName]);

  const replacedCount = useMemo(
    () => tracks.filter((t) => t.isReplaced).length,
    [tracks]
  );

  return (
    <div className="page artist-page">
      {/* Cinematic Hero Header */}
      <div className="artist-hero">
        {photoUrl && (
          <div className="artist-hero-bg" style={{ backgroundImage: `url("${photoUrl}")` }} />
        )}
        <div className="artist-hero-shade" />

        <div className="artist-hero-inner">
          <div className="artist-top-bar">
            <button className="artist-back-btn" onClick={onBack}>
              <IconChevronLeft size={15} /> {canGoBack ? 'Назад' : 'К музыке'}
            </button>
            <span className="artist-kind-pill">ИСПОЛНИТЕЛЬ</span>
          </div>

          <div className="artist-hero-main">
            <div className="artist-portrait-wrap">
              {photoUrl ? (
                <img className="artist-portrait" src={photoUrl} alt={displayName} />
              ) : (
                <div className="artist-portrait artist-portrait-empty">
                  <IconUser size={56} />
                </div>
              )}
              <div className="artist-portrait-ring" />
            </div>

            <div className="artist-hero-info">
              <h1 className="artist-name">{displayName}</h1>

              <div className="artist-pills">
                <span className="artist-stat-pill">{tracks.length} треков</span>
                <span className="artist-stat-pill">{albums.length} релизов</span>
                {inLibraryTracks.length > 0 && (
                  <span className="artist-stat-pill accent">{inLibraryTracks.length} у вас</span>
                )}
                {replacedCount > 0 && (
                  <span className="artist-stat-pill ok">⇄ {replacedCount} FckCensor</span>
                )}
              </div>

              <div className="artist-actions">
                <button
                  className="btn btn-primary artist-play-btn"
                  disabled={tracks.length === 0}
                  onClick={() => tracks.length > 0 && onPlay(tracks, 0)}
                >
                  <IconPlay size={15} /> Слушать
                </button>
                <button
                  className="btn artist-glass-btn"
                  disabled={tracks.length === 0}
                  onClick={() => tracks.length > 0 && onShuffle(tracks)}
                >
                  <IconShuffle size={14} /> Перемешать
                </button>
                {tracks[0] && (
                  <button
                    className="btn artist-glass-btn"
                    onClick={() => onStartRadio(tracks[0])}
                  >
                    <IconRadio size={14} /> Радио артиста
                  </button>
                )}
                {tracks.length > 0 && (
                  <button
                    className="btn artist-glass-btn"
                    title="Скачать топ-10 треков артиста"
                    onClick={() => onDownloadTop(tracks.slice(0, 10))}
                  >
                    <IconDownload size={14} /> Топ-10
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="artist-tabs">
        <button className={`artist-tab ${tab === 'popular' ? 'active' : ''}`} onClick={() => setTab('popular')}>
          Популярные ({tracks.length})
        </button>
        <button className={`artist-tab ${tab === 'albums' ? 'active' : ''}`} onClick={() => setTab('albums')}>
          Альбомы и синглы ({albums.length})
        </button>
        <button className={`artist-tab ${tab === 'library' ? 'active' : ''}`} onClick={() => setTab('library')}>
          В вашей музыке ({inLibraryTracks.length})
        </button>
        <button className={`artist-tab ${tab === 'related' ? 'active' : ''}`} onClick={() => setTab('related')}>
          Фиты и похожие ({related.length})
        </button>
      </div>

      {profile?.error && <div className="alert-err">{profile.error}</div>}

      {loading ? (
        <div className="artist-skeleton">
          {Array.from({ length: 6 }).map((_, i) => (
            <div className="skeleton-row" key={i} />
          ))}
        </div>
      ) : tab === 'popular' ? (
        <TrackList
          tracks={tracks}
          currentKey={currentKey}
          isPlaying={isPlaying}
          markReplaced={markReplaced}
          libraryKeys={libraryKeys}
          isTrackInLibrary={isTrackInLibrary}
          onPlay={onPlay}
          onOverride={onOverride}
          onDownload={onDownload}
          onAddOrDelete={onAddOrDelete}
          onArtistClick={onOpenArtist}
          onContextMenu={onContextMenu}
          mode="external"
        />
      ) : tab === 'albums' ? (
        albums.length === 0 ? (
          <div className="empty-state">Релизы артиста не найдены</div>
        ) : (
          <div className="pl-grid">
            {albums.map((album) => (
              <button key={album.key} className="pl-card shine-card" onClick={() => onOpenAlbum(album)}>
                {album.coverUrl ? (
                  <img className="pl-cover" src={album.coverUrl} alt="" loading="lazy" />
                ) : (
                  <div className="pl-cover tr-cover-empty"><IconPlaylists size={28} /></div>
                )}
                <div className="pl-title">{album.title}</div>
                <div className="pl-sub">
                  {album.totalCount > 0 ? `${album.totalCount} треков` : album.authorName || displayName}
                </div>
              </button>
            ))}
          </div>
        )
      ) : tab === 'library' ? (
        inLibraryTracks.length === 0 ? (
          <div className="empty-state">У вас пока нет треков {displayName} в «Моей музыке»</div>
        ) : (
          <TrackList
            tracks={inLibraryTracks}
            currentKey={currentKey}
            isPlaying={isPlaying}
            markReplaced={markReplaced}
            libraryKeys={libraryKeys}
            onPlay={onPlay}
            onOverride={onOverride}
            onDownload={onDownload}
            onAddOrDelete={onAddOrDelete}
            onArtistClick={onOpenArtist}
            onContextMenu={onContextMenu}
            mode="library"
          />
        )
      ) : related.length === 0 ? (
        <div className="empty-state">Совместные треки и похожие артисты не найдены</div>
      ) : (
        <div className="related-grid">
          {related.map((name) => (
            <button key={name} className="related-chip" onClick={() => onOpenArtist(name)}>
              <span className="related-avatar">{name.slice(0, 1).toUpperCase()}</span>
              <span className="related-name">{name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
