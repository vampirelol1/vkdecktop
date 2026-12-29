import { Fragment } from 'react';
import type { VkArtistRef, VkTrack } from '../../shared/types';

const ARTIST_SPLIT_RE = /\s*(?:,|&|feat\.?|ft\.?|featuring|×|\sx\s)\s*/i;

export function splitTrackArtists(
  track: Pick<VkTrack, 'artist' | 'artists'>
): VkArtistRef[] {
  if (track.artists && track.artists.length > 0) {
    return track.artists
      .map((a) => ({ id: a.id, name: a.name.trim() }))
      .filter((a) => Boolean(a.name));
  }
  return (track.artist || '')
    .split(ARTIST_SPLIT_RE)
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => ({ name }));
}

interface Props {
  track: Pick<VkTrack, 'artist' | 'artists'>;
  onArtistClick: (name: string, id?: string) => void;
  className?: string;
  linkClassName?: string;
  sepClassName?: string;
  stopPropagation?: boolean;
  beforeClick?: () => void;
}

export function ArtistLinks({
  track,
  onArtistClick,
  className,
  linkClassName = 'tr-artist-link',
  sepClassName = 'tr-artist-sep',
  stopPropagation = false,
  beforeClick,
}: Props) {
  const refs = splitTrackArtists(track);
  if (refs.length === 0) return null;

  return (
    <span className={className ? `artist-links-inline ${className}` : 'artist-links-inline'}>
      {refs.map((a, idx) => (
        <Fragment key={`${a.id ?? a.name}-${idx}`}>
          {idx > 0 && <span className={sepClassName}>, </span>}
          <button
            type="button"
            className={linkClassName}
            onClick={(e) => {
              if (stopPropagation) e.stopPropagation();
              beforeClick?.();
              onArtistClick(a.name, a.id);
            }}
          >
            {a.name}
          </button>
        </Fragment>
      ))}
    </span>
  );
}
