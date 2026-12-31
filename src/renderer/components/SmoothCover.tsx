import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { isCoverDecoded, preloadCover, toCachedCoverUrl } from '../utils/coverCache';

interface Props {
  src?: string | null;
  placeholderSrc?: string | null;
  className?: string;
  alt?: string;
  fallback: ReactNode;
  keepPrevious?: boolean;
}

export const SmoothCover = memo(function SmoothCover({
  src,
  placeholderSrc,
  className,
  alt = '',
  fallback,
  keepPrevious = true,
}: Props) {
  const targetUrl = toCachedCoverUrl(src);
  const thumbUrl = toCachedCoverUrl(placeholderSrc);
  const reqIdRef = useRef(0);

  const [displayedSrc, setDisplayedSrc] = useState<string>(() => {
    if (targetUrl && isCoverDecoded(targetUrl)) return targetUrl;
    if (thumbUrl && isCoverDecoded(thumbUrl)) return thumbUrl;
    return '';
  });

  useEffect(() => {
    const reqId = ++reqIdRef.current;
    if (!targetUrl) {
      setDisplayedSrc('');
      return;
    }
    if (isCoverDecoded(targetUrl)) {
      setDisplayedSrc(targetUrl);
      return;
    }
    if (thumbUrl && thumbUrl !== targetUrl && isCoverDecoded(thumbUrl)) {
      setDisplayedSrc(thumbUrl);
    } else if (!keepPrevious) {
      setDisplayedSrc('');
    }

    void preloadCover(targetUrl).then((ok) => {
      if (reqIdRef.current !== reqId) return;
      if (ok) {
        setDisplayedSrc(ok);
      } else if (thumbUrl && thumbUrl !== targetUrl) {
        void preloadCover(thumbUrl).then((fb) => {
          if (reqIdRef.current === reqId) setDisplayedSrc(fb ?? '');
        });
      } else {
        setDisplayedSrc('');
      }
    });
  }, [targetUrl, thumbUrl, keepPrevious]);

  if (!displayedSrc) return <>{fallback}</>;
  return <img className={className} src={displayedSrc} alt={alt} decoding="async" />;
});
