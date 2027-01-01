import { useMemo, type MouseEvent, type WheelEvent } from 'react';
import type { VisualizerMode, VkLyricsResult, VkTrack } from '../../shared/types';
import { usePlaybackTime, type TimeSubscribeFn } from '../player/useAudioEngine';
import { findActiveLyricIndex } from '../utils/lyricsHelper';
import { toCachedCoverUrl } from '../utils/coverCache';
import { AudioVisualizer } from './AudioVisualizer';
import { SmoothCover } from './SmoothCover';
import {
  IconHeart,
  IconHeartFilled,
  IconMaximize,
  IconNext,
  IconPause,
  IconPlay,
  IconPrev,
  IconTrackNote,
} from './Icons';

interface Props {
  track: VkTrack | null;
  isPlaying: boolean;
  isLoading: boolean;
  subscribeTime: TimeSubscribeFn;
  getPlaybackTime: () => { currentTime: number; duration: number };
  duration: number;
  lyrics: VkLyricsResult | null;
  lyricOffsetMs?: number;
  visualizerEnabled: boolean;
  visualizerMode: VisualizerMode;
  isInLibrary: boolean;
  onToggleLike: () => void;
  getAnalyser: () => AnalyserNode | null;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  volume: number;
  onVolumeChange: (vol: number) => void;
  onSeek: (ratio: number) => void;
  onExpand: () => void;
}

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export function MiniPlayer({
  track,
  isPlaying,
  isLoading,
  subscribeTime,
  getPlaybackTime,
  duration,
  lyrics,
  lyricOffsetMs = 0,
  visualizerEnabled,
  visualizerMode,
  isInLibrary,
  onToggleLike,
  getAnalyser,
  onTogglePlay,
  onNext,
  onPrev,
  volume,
  onVolumeChange,
  onSeek,
  onExpand,
}: Props) {
  const currentTime = usePlaybackTime(subscribeTime, getPlaybackTime, true, 250);
  const activeLyric = useMemo(() => {
    if (!lyrics || lyrics.timestamps.length < 2) return '';
    const idx = findActiveLyricIndex(lyrics.timestamps, currentTime * 1000, lyricOffsetMs);
    return idx >= 0 ? lyrics.timestamps[idx].line : '';
  }, [lyrics, currentTime, lyricOffsetMs]);

  const handleWheel = (e: WheelEvent<HTMLDivElement>) => {
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    onVolumeChange(Math.max(0, Math.min(1, volume + delta)));
  };

  const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

  const handleSeek = (e: MouseEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width > 0) onSeek((e.clientX - rect.left) / rect.width);
  };

  return (
    <div
      className="mini-player"
      onWheel={handleWheel}
      onMouseDown={(e) => {
        if (e.button !== 0 || !window.vkDesktop.startDragging) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, input, .mini-seek')) return;
        window.vkDesktop.startDragging();
      }}
    >
      {track?.coverUrl && (
        <div className="mini-bg" style={{ backgroundImage: `url("${toCachedCoverUrl(track.thumbUrl || track.coverUrl)}")` }} />
      )}
      <div className="mini-shade" />

      <div className="mini-content">
        <div className="mini-top">
          <div className="mini-cover-wrap">
            <SmoothCover
              src={track?.thumbUrl || track?.coverUrl}
              className="mini-cover"
              keepPrevious
              fallback={<div className="mini-cover tr-cover-empty"><IconTrackNote size={24} /></div>}
            />
          </div>

          <div className="mini-meta">
            <div className="mini-title">{track?.title || 'Ничего не играет'}</div>
            <div className="mini-artist">{track?.artist || 'Vexa'}</div>
            {activeLyric && (
              <div className="mini-lyric" key={activeLyric}>
                {activeLyric}
              </div>
            )}
          </div>

          <div className="mini-right-top">
            {track && !track.isRadio && !track.localPath && (
              <button
                className={`mini-icon-btn mini-heart-btn ${isInLibrary ? 'liked' : ''}`}
                title={isInLibrary ? 'Удалить из «Моей музыки»' : 'Добавить в «Мою музыку»'}
                onClick={onToggleLike}
              >
                {isInLibrary ? <IconHeartFilled size={14} /> : <IconHeart size={14} />}
              </button>
            )}
            <button className="mini-icon-btn" title="Развернуть (Ctrl+M)" onClick={onExpand}>
              <IconMaximize size={15} />
            </button>
          </div>
        </div>

        <div className="mini-seek-row">
          <span className="mini-time">{track?.isRadio ? 'LIVE' : fmt(currentTime)}</span>
          <div className="mini-seek" onClick={handleSeek}>
            <div className="mini-seek-fill" style={{ width: `${track?.isRadio ? 100 : progress * 100}%` }} />
          </div>
          <span className="mini-time">{track?.isRadio ? 'ЭФИР' : fmt(duration)}</span>
        </div>

        <div className="mini-bottom">
          <AudioVisualizer
            getAnalyser={getAnalyser}
            isPlaying={isPlaying}
            enabled={visualizerEnabled}
            variant="mini"
            mode={visualizerMode}
          />
          <div className="mini-controls">
            <button className="mini-ctrl-btn" onClick={onPrev}><IconPrev size={17} /></button>
            <button className="mini-play-btn" onClick={onTogglePlay}>
              {isLoading ? <div className="spinner spinner-sm" /> : isPlaying ? <IconPause size={17} /> : <IconPlay size={17} />}
            </button>
            <button className="mini-ctrl-btn" onClick={onNext}><IconNext size={17} /></button>
          </div>
          <span className="mini-brand">Vexa</span>
        </div>
      </div>
    </div>
  );
}
