import Hls from 'hls.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CustomPlaylist,
  VkArtistBanner,
  VkArtistProfile,
  VkCatalogBlock,
  VkPlaylist,
  VkTrack,
  VkVideoClip,
} from '../../shared/types';
import { ArtistLinks, splitTrackArtists } from './ArtistLinks';
import {
  IconChevronLeft,
  IconChevronRight,
  IconClose,
  IconDownload,
  IconExternalLink,
  IconHeart,
  IconHeartFilled,
  IconMore,
  IconMusic,
  IconPause,
  IconPlay,
  IconPlaylists,
  IconRadio,
  IconShare,
  IconShuffle,
  IconStar,
  IconStarFilled,
  IconUser,
} from './Icons';
import { TrackList } from './TrackList';

type ArtistSubview =
  | 'main'
  | 'popular_all'
  | 'releases_all'
  | 'featured_all'
  | 'in_playlists_all'
  | 'library';

interface Props {
  artistName: string;
  returnLabel?: string;
  profile: VkArtistProfile | null;
  loading: boolean;
  canGoBack: boolean;
  libraryTracks: VkTrack[];
  libraryKeys: Set<string>;
  isTrackInLibrary?: (track: VkTrack) => boolean;
  downloadingKeys?: Set<string>;
  currentKey: string | null;
  isPlaying: boolean;
  markReplaced: boolean;
  customPlaylists?: CustomPlaylist[];
  editableVkPlaylists?: VkPlaylist[];
  onBack: () => void;
  onPlay: (tracks: VkTrack[], idx: number) => void;
  onShuffle: (tracks: VkTrack[]) => void;
  onStartArtistMix: (artistName: string, artistId?: string) => void;
  onStartRadio: (track: VkTrack) => void;
  onDownloadTop: (tracks: VkTrack[]) => void;
  onOpenAlbum: (album: VkPlaylist) => void;
  onPlayAlbumNow?: (album: VkPlaylist) => void;
  onOpenArtist: (name: string, id?: string) => void;
  onOverride: (track: VkTrack) => void;
  onDownload: (track: VkTrack) => void;
  onAddOrDelete: (track: VkTrack) => void;
  onContextMenu: (track: VkTrack, x: number, y: number) => void;
  onPauseAudioForVideo?: () => void;
  onNotify?: (msg: string, kind: 'ok' | 'info' | 'err') => void;
  onBulkAddToQueue?: (tracks: VkTrack[]) => void;
  onBulkDownload?: (tracks: VkTrack[]) => void;
  onBulkAddOrDelete?: (tracks: VkTrack[], mode: 'library' | 'external' | 'offline') => void;
  onBulkAddToCustomPlaylist?: (plId: string, tracks: VkTrack[]) => void;
  onBulkAddToVkPlaylist?: (pl: VkPlaylist, tracks: VkTrack[]) => void;
}

function fmtDur(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function fmtViews(v: number): string {
  if (!v || v <= 0) return '';
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace('.0', '')}M просм.`;
  if (v >= 1_000) return `${Math.round(v / 1_000)}K просм.`;
  return `${v} просм.`;
}

function ShelfRow({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      setCanLeft(el.scrollLeft > 2);
      setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    const t = window.setTimeout(update, 180);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
      window.clearTimeout(t);
    };
  }, [children]);

  const scrollBy = (dir: -1 | 1) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(320, el.clientWidth * 0.78), behavior: 'smooth' });
  };
  return (
    <div className={`artist-shelf-wrap ${className}`}>
      {canLeft && (
        <button
          type="button"
          className="artist-shelf-arrow left"
          aria-label="Назад"
          onClick={() => scrollBy(-1)}
        >
          <IconChevronLeft size={16} />
        </button>
      )}
      <div className="artist-shelf-scroll" ref={ref}>
        {children}
      </div>
      {canRight && (
        <button
          type="button"
          className="artist-shelf-arrow right"
          aria-label="Вперёд"
          onClick={() => scrollBy(1)}
        >
          <IconChevronRight size={16} />
        </button>
      )}
    </div>
  );
}

function ReleaseCard({
  album,
  fallbackAuthor,
  onOpen,
  onPlayNow,
}: {
  album: VkPlaylist;
  fallbackAuthor: string;
  onOpen: (album: VkPlaylist) => void;
  onPlayNow?: (album: VkPlaylist) => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      className="artist-release-card shine-card"
      onClick={() => onOpen(album)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(album);
        }
      }}
    >
      <div className="artist-release-cover-wrap">
        {album.coverUrl ? (
          <img className="artist-release-cover" src={album.thumbUrl || album.coverUrl} alt="" loading="lazy" decoding="async" />
        ) : (
          <div className="artist-release-cover fallback">
            <IconPlaylists size={30} />
          </div>
        )}
        {onPlayNow && (
          <button
            type="button"
            className="quick-play-fab"
            title={`Слушать «${album.title}»`}
            onClick={(e) => {
              e.stopPropagation();
              onPlayNow(album);
            }}
          >
            <IconPlay size={16} />
          </button>
        )}
      </div>
      <div className="artist-release-title-row">
        <span className="artist-release-title">{album.title}</span>
        {album.isExplicit && (
          <span className="explicit-badge sm" title="Ненормативная лексика">
            E
          </span>
        )}
      </div>
      <div className="artist-release-sub">{album.authorName || fallbackAuthor}</div>
      {album.year ? <div className="artist-release-year">{album.year}</div> : null}
    </div>
  );
}

export function ArtistPage({
  artistName,
  returnLabel = 'Главная',
  profile,
  loading,
  canGoBack,
  libraryTracks,
  libraryKeys,
  isTrackInLibrary,
  downloadingKeys,
  currentKey,
  isPlaying,
  markReplaced,
  customPlaylists = [],
  editableVkPlaylists = [],
  onBack,
  onPlay,
  onShuffle,
  onStartArtistMix,
  onStartRadio,
  onDownloadTop,
  onOpenAlbum,
  onPlayAlbumNow,
  onOpenArtist,
  onOverride,
  onDownload,
  onAddOrDelete,
  onContextMenu,
  onPauseAudioForVideo,
  onNotify,
  onBulkAddToQueue,
  onBulkDownload,
  onBulkAddOrDelete,
  onBulkAddToCustomPlaylist,
  onBulkAddToVkPlaylist,
}: Props) {
  const [subview, setSubview] = useState<ArtistSubview>('main');
  const [sectionLoading, setSectionLoading] = useState(false);
  const [expandedBlocks, setExpandedBlocks] = useState<VkCatalogBlock[] | null>(null);
  const [bioExpanded, setBioExpanded] = useState(false);
  const [followed, setFollowed] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);

  // In-app modals
  const [videoModal, setVideoModal] = useState<VkVideoClip | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const videoHlsRef = useRef<Hls | null>(null);

  // Bug 2 fix: Reset internal subview & expanded state whenever switching to another artist
  useEffect(() => {
    setSubview('main');
    setExpandedBlocks(null);
    setBioExpanded(false);
    setVideoModal(null);
  }, [artistName, profile?.id]);

  useEffect(() => {
    setFollowed(Boolean(profile?.isFollowed));
  }, [profile?.id, profile?.isFollowed]);

  // Close video modal on Escape
  useEffect(() => {
    if (!videoModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setVideoModal(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [videoModal]);

  // Bind video player modal stream (MP4 / HLS)
  useEffect(() => {
    const el = videoElRef.current;
    if (videoHlsRef.current) {
      videoHlsRef.current.destroy();
      videoHlsRef.current = null;
    }
    if (!videoModal || !el) return;
    onPauseAudioForVideo?.();

    if (videoModal.isHls && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true });
      videoHlsRef.current = hls;
      hls.loadSource(videoModal.videoUrl);
      hls.attachMedia(el);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        void el.play().catch(() => {});
      });
    } else {
      el.src = videoModal.videoUrl;
      void el.play().catch(() => {});
    }
    return () => {
      if (videoHlsRef.current) {
        videoHlsRef.current.destroy();
        videoHlsRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoModal?.id, videoModal?.videoUrl, videoModal?.isHls]);

  const displayName = profile?.name || artistName;
  const heroUrl = profile?.bannerUrl || profile?.photoUrl || '';
  const tracks = profile?.tracks ?? [];
  const albums = profile?.albums ?? [];
  const featuredReleases = profile?.featuredReleases ?? [];
  const inPlaylists = profile?.inPlaylists ?? [];
  const officialLinks = profile?.officialLinks ?? [];
  const videos = profile?.videos ?? [];
  const similarArtists = profile?.similarArtists ?? [];
  const relatedFallback = profile?.relatedArtists ?? [];
  const banners = profile?.banners ?? [];

  const inLibraryTracks = useMemo(() => {
    const target = displayName.toLowerCase().replace(/ё/g, 'е').trim();
    return libraryTracks.filter((t) =>
      splitTrackArtists(t).some(
        (a) => a.name.toLowerCase().replace(/ё/g, 'е').trim() === target
      )
    );
  }, [libraryTracks, displayName]);

  const replacedCount = useMemo(() => tracks.filter((t) => t.isReplaced).length, [tracks]);

  const popularPreview = useMemo(() => tracks.slice(0, 15), [tracks]);

  const openSectionDrilldown = async (target: ArtistSubview, sectionId?: string) => {
    setSubview(target);
    setExpandedBlocks(null);
    if (!sectionId) return;
    setSectionLoading(true);
    try {
      const res = await window.vkDesktop.getCatalog(sectionId);
      if (res?.blocks?.length) {
        setExpandedBlocks(res.blocks);
      }
    } catch {
      // Fallback to local profile arrays
    } finally {
      setSectionLoading(false);
    }
  };

  const handleToggleFollow = async () => {
    if (!profile?.id || followBusy) return;
    const next = !followed;
    setFollowed(next);
    setFollowBusy(true);
    try {
      const res = await window.vkDesktop.followArtist(profile.id, next);
      if (!res.ok) {
        setFollowed(!next);
        onNotify?.(res.error || 'Не удалось обновить подписку', 'err');
      } else {
        onNotify?.(
          next ? `Вы подписались на ${displayName}` : `Вы отписались от ${displayName}`,
          'ok'
        );
      }
    } catch {
      setFollowed(!next);
      onNotify?.('Ошибка при обновлении подписки', 'err');
    } finally {
      setFollowBusy(false);
    }
  };

  const handleShare = async () => {
    const slug = profile?.domain || profile?.id;
    const url = slug
      ? `https://vk.com/artist/${slug}`
      : `https://vk.com/audio?q=${encodeURIComponent(displayName)}`;
    try {
      await navigator.clipboard.writeText(url);
      onNotify?.('Ссылка на артиста скопирована', 'ok');
    } catch {
      onNotify?.(url, 'info');
    }
  };

  const handleOpenBanner = async (banner: VkArtistBanner) => {
    const targetUrl =
      banner.actionUrl ||
      (banner.appId
        ? `https://vk.com/app${banner.appId}${banner.hash ? `#${banner.hash}` : ''}`
        : '');
    if (!targetUrl) {
      onNotify?.('Ссылка на мини-приложение не найдена', 'err');
      return;
    }
    await window.vkDesktop.openExternalUrl(targetUrl);
    onNotify?.(`Открываем «${banner.title || 'Итоги года артиста'}» в браузере`, 'info');
  };

  const checkInLib = (t: VkTrack) =>
    Boolean(isTrackInLibrary ? isTrackInLibrary(t) : libraryKeys.has(t.key));

  // Derive Albums vs Singles & EP split for 'releases_all'
  const releaseSections = useMemo(() => {
    if (expandedBlocks && expandedBlocks.some((b) => b.dataType === 'playlists' && b.playlists.length > 0)) {
      return expandedBlocks
        .filter((b) => b.dataType === 'playlists' && b.playlists.length > 0)
        .map((b, i) => ({
          title: b.title || (i === 0 ? 'Альбомы' : 'Синглы и EP'),
          items: b.playlists,
        }));
    }
    const fullAlbums = albums.filter(
      (a) => a.albumType === 'album' || (!a.albumType && a.totalCount >= 6)
    );
    const singles = albums.filter((a) => !fullAlbums.includes(a));
    const out: Array<{ title: string; items: VkPlaylist[] }> = [];
    if (fullAlbums.length > 0) out.push({ title: 'Альбомы', items: fullAlbums });
    if (singles.length > 0) out.push({ title: 'Синглы и EP', items: singles });
    return out;
  }, [expandedBlocks, albums]);

  const expandedTracks = useMemo(() => {
    if (expandedBlocks) {
      const fromBlocks = expandedBlocks.flatMap((b) => (b.dataType === 'audios' ? b.tracks : []));
      if (fromBlocks.length > 0) return fromBlocks;
    }
    return tracks;
  }, [expandedBlocks, tracks]);

  const expandedPlaylists = useMemo(() => {
    if (expandedBlocks) {
      const fromBlocks = expandedBlocks.flatMap((b) => (b.dataType === 'playlists' ? b.playlists : []));
      if (fromBlocks.length > 0) return fromBlocks;
    }
    return subview === 'featured_all' ? featuredReleases : inPlaylists;
  }, [expandedBlocks, subview, featuredReleases, inPlaylists]);

  const subviewTitleMap: Record<Exclude<ArtistSubview, 'main'>, string> = {
    popular_all: 'Популярное',
    releases_all: 'Релизы',
    featured_all: 'Участие в релизах',
    in_playlists_all: 'Встречается в плейлистах',
    library: 'В вашей музыке',
  };

  return (
    <div className="page artist-page vk-artist-page">
      {/* Breadcrumb Bar */}
      <div className="artist-breadcrumb-bar">
        {subview === 'main' ? (
          <>
            <button type="button" className="artist-crumb-back" onClick={onBack}>
              <IconChevronLeft size={16} /> {canGoBack ? 'Назад' : returnLabel}
            </button>
            <span className="artist-crumb-sep">›</span>
            <span className="artist-crumb-current">{displayName}</span>
          </>
        ) : (
          <>
            <button
              type="button"
              className="artist-crumb-back"
              onClick={() => {
                setSubview('main');
                setExpandedBlocks(null);
              }}
            >
              <IconChevronLeft size={16} /> {displayName}
            </button>
            <span className="artist-crumb-sep">›</span>
            <span className="artist-crumb-current">{subviewTitleMap[subview]}</span>
          </>
        )}
      </div>

      {/* Subview pages (drill-down) */}
      {subview !== 'main' ? (
        <div className="artist-subview">
          <div className="artist-subview-head">
            <h1>{subviewTitleMap[subview]}</h1>
            <span className="artist-subview-sub">{displayName}</span>
          </div>

          {sectionLoading ? (
            <div className="artist-skeleton">
              {Array.from({ length: 6 }).map((_, i) => (
                <div className="skeleton-row" key={i} />
              ))}
            </div>
          ) : subview === 'popular_all' ? (
            <TrackList
              tracks={expandedTracks}
              currentKey={currentKey}
              isPlaying={isPlaying}
              markReplaced={markReplaced}
              libraryKeys={libraryKeys}
              isTrackInLibrary={isTrackInLibrary}
              downloadingKeys={downloadingKeys}
              onPlay={onPlay}
              onOverride={onOverride}
              onDownload={onDownload}
              onAddOrDelete={onAddOrDelete}
              onArtistClick={onOpenArtist}
              onContextMenu={onContextMenu}
              customPlaylists={customPlaylists}
              editableVkPlaylists={editableVkPlaylists}
              onBulkAddToQueue={onBulkAddToQueue}
              onBulkDownload={onBulkDownload}
              onBulkAddOrDelete={onBulkAddOrDelete}
              onBulkAddToCustomPlaylist={onBulkAddToCustomPlaylist}
              onBulkAddToVkPlaylist={onBulkAddToVkPlaylist}
              mode="external"
            />
          ) : subview === 'library' ? (
            inLibraryTracks.length === 0 ? (
              <div className="empty-state">У вас пока нет треков {displayName}</div>
            ) : (
              <TrackList
                tracks={inLibraryTracks}
                currentKey={currentKey}
                isPlaying={isPlaying}
                markReplaced={markReplaced}
                libraryKeys={libraryKeys}
                isTrackInLibrary={isTrackInLibrary}
                downloadingKeys={downloadingKeys}
                onPlay={onPlay}
                onOverride={onOverride}
                onDownload={onDownload}
                onAddOrDelete={onAddOrDelete}
                onArtistClick={onOpenArtist}
                onContextMenu={onContextMenu}
                customPlaylists={customPlaylists}
                editableVkPlaylists={editableVkPlaylists}
                onBulkAddToQueue={onBulkAddToQueue}
                onBulkDownload={onBulkDownload}
                onBulkAddOrDelete={onBulkAddOrDelete}
                onBulkAddToCustomPlaylist={onBulkAddToCustomPlaylist}
                onBulkAddToVkPlaylist={onBulkAddToVkPlaylist}
                mode="library"
              />
            )
          ) : subview === 'releases_all' ? (
            releaseSections.length === 0 ? (
              <div className="empty-state">Релизы не найдены</div>
            ) : (
              <div className="artist-release-groups">
                {releaseSections.map((sec) => (
                  <section key={sec.title} className="artist-section">
                    <div className="artist-sec-head">
                      <h2>{sec.title}</h2>
                    </div>
                    <div className="artist-release-grid">
                      {sec.items.map((album) => (
                        <ReleaseCard
                          key={album.key}
                          album={album}
                          fallbackAuthor={displayName}
                          onOpen={onOpenAlbum}
                          onPlayNow={onPlayAlbumNow}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )
          ) : (
            <div className="artist-release-grid">
              {expandedPlaylists.map((pl) => (
                <ReleaseCard
                  key={pl.key}
                  album={pl}
                  fallbackAuthor={pl.authorName || displayName}
                  onOpen={onOpenAlbum}
                  onPlayNow={onPlayAlbumNow}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Full-Bleed Hero Banner (like VK Music desktop screenshot) */}
          <div className="vk-artist-hero">
            {heroUrl ? (
              <img className="vk-artist-hero-img" src={heroUrl} alt={displayName} decoding="async" />
            ) : (
              <div className="vk-artist-hero-empty">
                <IconUser size={72} />
              </div>
            )}
            <div className="vk-artist-hero-scrim" />

            <div className="vk-artist-hero-footer">
              <div className="vk-artist-hero-left">
                <h1 className="vk-artist-hero-name">{displayName}</h1>
                <div className="vk-artist-hero-meta">
                  {tracks.length > 0 && <span>{tracks.length} треков</span>}
                  {albums.length > 0 && <span>· {albums.length} релизов</span>}
                  {inLibraryTracks.length > 0 && (
                    <span className="meta-accent">· {inLibraryTracks.length} у вас</span>
                  )}
                  {replacedCount > 0 && <span className="meta-ok">· ⇄ {replacedCount} FckCensor</span>}
                </div>
              </div>

              <div className="vk-artist-hero-actions">
                {profile?.id && (
                  <button
                    type="button"
                    className={`vk-artist-pill-btn secondary ${followed ? 'followed' : ''}`}
                    disabled={followBusy}
                    onClick={() => void handleToggleFollow()}
                  >
                    {followed ? <IconStarFilled size={15} /> : <IconStar size={15} />}
                    {followed ? 'Вы подписаны' : 'Подписаться'}
                  </button>
                )}
                <button
                  type="button"
                  className="vk-artist-pill-btn primary"
                  disabled={tracks.length === 0}
                  onClick={() => tracks.length > 0 && onPlay(tracks, 0)}
                >
                  <IconPlay size={16} /> Слушать
                </button>
              </div>
            </div>
          </div>

          {/* Action Strip (Микс по артисту, Поделиться, Перемешать, Топ-10, В вашей музыке) */}
          <div className="vk-artist-action-strip">
            <button
              type="button"
              className="vk-artist-chip-btn"
              onClick={() => onStartArtistMix(displayName, profile?.id)}
            >
              <IconRadio size={15} /> Микс по артисту
            </button>
            <button
              type="button"
              className="vk-artist-chip-btn"
              onClick={() => void handleShare()}
            >
              <IconShare size={15} /> Поделиться
            </button>
            <button
              type="button"
              className="vk-artist-chip-btn"
              disabled={tracks.length === 0}
              onClick={() => tracks.length > 0 && onShuffle(tracks)}
            >
              <IconShuffle size={15} /> Перемешать
            </button>
            {tracks.length > 0 && (
              <button
                type="button"
                className="vk-artist-chip-btn"
                title="Скачать топ-10 треков артиста"
                onClick={() => onDownloadTop(tracks.slice(0, 10))}
              >
                <IconDownload size={15} /> Топ-10
              </button>
            )}
            {inLibraryTracks.length > 0 && (
              <button
                type="button"
                className="vk-artist-chip-btn accent"
                onClick={() => setSubview('library')}
              >
                <IconHeartFilled size={14} /> В вашей музыке ({inLibraryTracks.length})
              </button>
            )}
          </div>

          {profile?.error && <div className="alert-err">{profile.error}</div>}

          {loading ? (
            <div className="artist-skeleton" aria-hidden="true">
              <div className="skel-box artist-skel-heading" />
              <div className="artist-skel-pop-grid">
                {Array.from({ length: 9 }).map((_, i) => (
                  <div className="artist-skel-pop-item" key={i}>
                    <div className="skel-box artist-skel-thumb" />
                    <div className="artist-skel-lines">
                      <div className="skel-box artist-skel-line lg" />
                      <div className="skel-box artist-skel-line sm" />
                    </div>
                  </div>
                ))}
              </div>
              <div className="skel-box artist-skel-heading" />
              <div className="artist-skel-rel-row">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div className="artist-skel-rel-card" key={i}>
                    <div className="skel-box artist-skel-cover" />
                    <div className="skel-box artist-skel-line lg" />
                    <div className="skel-box artist-skel-line sm" />
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="vk-artist-sections">
              {/* Real VK Banner(s) e.g. «Итоги года артиста» */}
              {banners.map((banner) => (
                <button
                  key={banner.id}
                  type="button"
                  className="vk-artist-banner"
                  onClick={() => void handleOpenBanner(banner)}
                >
                  {banner.imageUrl && (
                    <img className="vk-artist-banner-bg" src={banner.imageUrl} alt="" />
                  )}
                  <div className="vk-artist-banner-shade" />
                  <div className="vk-artist-banner-copy">
                    <div className="vk-artist-banner-title">{banner.title}</div>
                    {banner.text && <div className="vk-artist-banner-text">{banner.text}</div>}
                  </div>
                  <span className="vk-artist-banner-cta">
                    <IconExternalLink size={13} /> Открыть
                  </span>
                </button>
              ))}

              {/* «Популярное» — 3-row multi-column horizontal grid */}
              {popularPreview.length > 0 && (
                <section className="artist-section">
                  <div className="artist-sec-head">
                    <h2>Популярное</h2>
                    <button
                      type="button"
                      className="artist-sec-more"
                      onClick={() => void openSectionDrilldown('popular_all', profile?.popularSectionId)}
                    >
                      Показать все <IconChevronRight size={15} />
                    </button>
                  </div>
                  <ShelfRow className="popular-3row">
                    <div className="artist-pop-grid">
                      {popularPreview.map((t, idx) => {
                        const isCur = t.key === currentKey;
                        const inLib = checkInLib(t);
                        const isDl = Boolean(downloadingKeys?.has(t.key));
                        return (
                          <div
                            key={`${t.key}-pop-${idx}`}
                            className={`artist-pop-row ${isCur ? 'active' : ''}`}
                            onClick={() => onPlay(tracks, idx)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              onContextMenu(t, e.clientX, e.clientY);
                            }}
                          >
                            <div className="artist-pop-cover-wrap">
                              {t.coverUrl ? (
                                <img className="artist-pop-cover" src={t.thumbUrl || t.coverUrl} alt="" loading="lazy" decoding="async" />
                              ) : (
                                <div className="artist-pop-cover fallback">
                                  <IconMusic size={16} />
                                </div>
                              )}
                              <div className="artist-pop-overlay">
                                {isCur && isPlaying ? <IconPause size={15} /> : <IconPlay size={15} />}
                              </div>
                            </div>
                            <div className="artist-pop-meta">
                              <div className="artist-pop-title-line">
                                <span className="artist-pop-title">{t.title}</span>
                                {t.isExplicit && (
                                  <span className="explicit-badge sm" title="Ненормативная лексика">
                                    E
                                  </span>
                                )}
                                {markReplaced && t.isReplaced && (
                                  <span className="replaced-pill sm" title="FckCensor">
                                    ⇄
                                  </span>
                                )}
                              </div>
                              <div className="artist-pop-artist">
                                <ArtistLinks
                                  track={t}
                                  linkClassName="tr-artist-link"
                                  sepClassName="tr-artist-sep"
                                  onArtistClick={onOpenArtist}
                                />
                              </div>
                            </div>
                            <div className="artist-pop-right" onClick={(e) => e.stopPropagation()}>
                              <div className="artist-pop-hover-acts">
                                <button
                                  type="button"
                                  className={`artist-mini-btn ${inLib ? 'liked' : ''}`}
                                  title={inLib ? 'В вашей музыке' : 'Добавить в мою музыку'}
                                  onClick={() => onAddOrDelete(t)}
                                >
                                  {inLib ? <IconHeartFilled size={13} /> : <IconHeart size={13} />}
                                </button>
                                <button
                                  type="button"
                                  className="artist-mini-btn"
                                  disabled={isDl}
                                  title="Скачать"
                                  onClick={() => onDownload(t)}
                                >
                                  <IconDownload size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="artist-mini-btn"
                                  title="Ещё"
                                  onClick={(e) => {
                                    const r = e.currentTarget.getBoundingClientRect();
                                    onContextMenu(t, r.left, r.bottom + 4);
                                  }}
                                >
                                  <IconMore size={14} />
                                </button>
                              </div>
                              <span className="artist-pop-dur">{fmtDur(t.duration)}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </ShelfRow>
                </section>
              )}

              {/* «Релизы» */}
              {albums.length > 0 && (
                <section className="artist-section">
                  <div className="artist-sec-head">
                    <h2>Релизы</h2>
                    <button
                      type="button"
                      className="artist-sec-more"
                      onClick={() =>
                        void openSectionDrilldown('releases_all', profile?.releasesSectionId)
                      }
                    >
                      Показать все <IconChevronRight size={15} />
                    </button>
                  </div>
                  <ShelfRow>
                    <div className="artist-cards-row">
                      {albums.map((album) => (
                        <ReleaseCard
                          key={album.key}
                          album={album}
                          fallbackAuthor={displayName}
                          onOpen={onOpenAlbum}
                          onPlayNow={onPlayAlbumNow}
                        />
                      ))}
                    </div>
                  </ShelfRow>
                </section>
              )}

              {/* «Участие в релизах» */}
              {featuredReleases.length > 0 && (
                <section className="artist-section">
                  <div className="artist-sec-head">
                    <h2>Участие в релизах</h2>
                    <button
                      type="button"
                      className="artist-sec-more"
                      onClick={() =>
                        void openSectionDrilldown('featured_all', profile?.featuredSectionId)
                      }
                    >
                      Показать все <IconChevronRight size={15} />
                    </button>
                  </div>
                  <ShelfRow>
                    <div className="artist-cards-row">
                      {featuredReleases.map((album) => (
                        <ReleaseCard
                          key={album.key}
                          album={album}
                          fallbackAuthor={album.authorName || displayName}
                          onOpen={onOpenAlbum}
                          onPlayNow={onPlayAlbumNow}
                        />
                      ))}
                    </div>
                  </ShelfRow>
                </section>
              )}

              {/* «Об артисте» */}
              {profile?.bio && (
                <section className="artist-section">
                  <div className="artist-sec-head">
                    <h2>Об артисте: {displayName}</h2>
                  </div>
                  <div className="artist-bio-card">
                    <p className={`artist-bio-text ${bioExpanded ? 'expanded' : ''}`}>
                      {profile.bio}
                    </p>
                    {profile.bio.length > 260 && (
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => setBioExpanded((v) => !v)}
                      >
                        {bioExpanded ? 'Свернуть' : 'Читать полностью'}
                      </button>
                    )}
                  </div>
                </section>
              )}

              {/* «Встречается в плейлистах» */}
              {inPlaylists.length > 0 && (
                <section className="artist-section">
                  <div className="artist-sec-head">
                    <h2>Встречается в плейлистах</h2>
                    {inPlaylists.length > 4 && (
                      <button
                        type="button"
                        className="artist-sec-more"
                        onClick={() =>
                          void openSectionDrilldown(
                            'in_playlists_all',
                            profile?.inPlaylistsSectionId
                          )
                        }
                      >
                        Показать все <IconChevronRight size={15} />
                      </button>
                    )}
                  </div>
                  <ShelfRow>
                    <div className="artist-cards-row">
                      {inPlaylists.map((pl) => (
                        <ReleaseCard
                          key={pl.key}
                          album={pl}
                          fallbackAuthor={pl.authorName || 'VK Музыка'}
                          onOpen={onOpenAlbum}
                          onPlayNow={onPlayAlbumNow}
                        />
                      ))}
                    </div>
                  </ShelfRow>
                </section>
              )}

              {/* «Официальные страницы» */}
              {officialLinks.length > 0 && (
                <section className="artist-section">
                  <div className="artist-sec-head">
                    <h2>Официальные страницы</h2>
                  </div>
                  <div className="artist-official-list">
                    {officialLinks.map((link, i) => (
                      <button
                        key={`${link.url}-${i}`}
                        type="button"
                        className="artist-official-card"
                        onClick={() => void window.vkDesktop.openExternalUrl(link.url)}
                      >
                        {link.photoUrl ? (
                          <img className="artist-official-avatar" src={link.photoUrl} alt="" />
                        ) : (
                          <div className="artist-official-avatar fallback">
                            <IconUser size={22} />
                          </div>
                        )}
                        <div className="artist-official-meta">
                          <div className="artist-official-title">{link.title}</div>
                          {link.subtitle && (
                            <div className="artist-official-sub">{link.subtitle}</div>
                          )}
                        </div>
                        <IconExternalLink size={16} />
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* «Музыкальные видео» */}
              {videos.length > 0 && (
                <section className="artist-section">
                  <div className="artist-sec-head">
                    <h2>Музыкальные видео</h2>
                  </div>
                  <ShelfRow>
                    <div className="artist-videos-row">
                      {videos.map((clip) => (
                        <button
                          key={clip.id}
                          type="button"
                          className="artist-video-card"
                          onClick={() => setVideoModal(clip)}
                        >
                          <div className="artist-video-thumb-wrap">
                            {clip.thumbnailUrl ? (
                              <img
                                className="artist-video-thumb"
                                src={clip.thumbnailUrl}
                                alt={clip.title}
                                loading="lazy"
                              />
                            ) : (
                              <div className="artist-video-thumb fallback" />
                            )}
                            <span className="artist-video-play">
                              <IconPlay size={22} />
                            </span>
                            {clip.duration > 0 && (
                              <span className="artist-video-dur">{fmtDur(clip.duration)}</span>
                            )}
                          </div>
                          <div className="artist-video-title">{clip.title}</div>
                          <div className="artist-video-sub">
                            {displayName}
                            {clip.views > 0 ? ` · ${fmtViews(clip.views)}` : ''}
                          </div>
                        </button>
                      ))}
                    </div>
                  </ShelfRow>
                </section>
              )}

              {/* «Вам могут понравиться» */}
              {similarArtists.length > 0 ? (
                <section className="artist-section">
                  <div className="artist-sec-head">
                    <h2>Вам могут понравиться</h2>
                  </div>
                  <ShelfRow>
                    <div className="artist-similar-row">
                      {similarArtists.map((sim, idx) => (
                        <button
                          key={`${sim.domain || sim.name}-${idx}`}
                          type="button"
                          className="artist-similar-card"
                          onClick={() => onOpenArtist(sim.name, sim.domain || sim.id)}
                        >
                          {sim.photoUrl ? (
                            <img
                              className="artist-similar-avatar"
                              src={sim.photoUrl}
                              alt={sim.name}
                              loading="lazy"
                            />
                          ) : (
                            <div className="artist-similar-avatar fallback">
                              {sim.name.slice(0, 1).toUpperCase()}
                            </div>
                          )}
                          <span className="artist-similar-name">{sim.name}</span>
                        </button>
                      ))}
                    </div>
                  </ShelfRow>
                </section>
              ) : relatedFallback.length > 0 ? (
                <section className="artist-section">
                  <div className="artist-sec-head">
                    <h2>Фиты и похожие</h2>
                  </div>
                  <div className="related-grid">
                    {relatedFallback.map((name) => (
                      <button
                        key={name}
                        className="related-chip"
                        onClick={() => onOpenArtist(name)}
                      >
                        <span className="related-avatar">{name.slice(0, 1).toUpperCase()}</span>
                        <span className="related-name">{name}</span>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </>
      )}

      {/* In-app Music Video Player Modal */}
      {videoModal && (
        <div className="modal-backdrop" onClick={() => setVideoModal(null)}>
          <div className="vk-video-modal" onClick={(e) => e.stopPropagation()}>
            <div className="vk-miniapp-head">
              <div className="vk-miniapp-title">
                {videoModal.title} · <span className="muted">{displayName}</span>
              </div>
              <button
                type="button"
                className="icon-btn"
                title="Закрыть (Esc)"
                onClick={() => setVideoModal(null)}
              >
                <IconClose size={16} />
              </button>
            </div>
            <video
              ref={videoElRef}
              className="vk-video-player"
              controls
              autoPlay
              playsInline
              poster={videoModal.thumbnailUrl || undefined}
            />
          </div>
        </div>
      )}
    </div>
  );
}
