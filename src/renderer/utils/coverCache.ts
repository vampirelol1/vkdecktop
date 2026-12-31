import type { VkTrack } from '../../shared/types';

const MAX_DECODED_URLS = 200;
const decodedUrls = new Set<string>();
const inFlight = new Map<string, Promise<string | null>>();

export function toCachedCoverUrl(url?: string | null): string {
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) return url;
  return window.vkDesktop?.proxyImageUrl ? window.vkDesktop.proxyImageUrl(url) : url;
}

export function isCoverDecoded(url?: string | null): boolean {
  const cached = toCachedCoverUrl(url);
  return Boolean(cached && decodedUrls.has(cached));
}

function markDecoded(cachedUrl: string): void {
  if (decodedUrls.has(cachedUrl)) {
    decodedUrls.delete(cachedUrl);
  } else if (decodedUrls.size >= MAX_DECODED_URLS) {
    const oldest = decodedUrls.values().next().value;
    if (oldest !== undefined) decodedUrls.delete(oldest);
  }
  decodedUrls.add(cachedUrl);
}

export function preloadCover(url?: string | null): Promise<string | null> {
  const cached = toCachedCoverUrl(url);
  if (!cached) return Promise.resolve(null);
  if (decodedUrls.has(cached)) return Promise.resolve(cached);

  const existing = inFlight.get(cached);
  if (existing) return existing;

  const promise = new Promise<string | null>((resolve) => {
    let settled = false;
    const img = new Image();
    img.decoding = 'async';

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      inFlight.delete(cached);
      if (ok) {
        markDecoded(cached);
        resolve(cached);
      } else {
        resolve(null);
      }
    };

    const timer = window.setTimeout(() => finish(false), 8000);
    img.onerror = () => finish(false);
    img.src = cached;

    if (typeof img.decode === 'function') {
      img.decode().then(
        () => finish(true),
        () => {
          if (img.complete && img.naturalWidth > 0) finish(true);
          else finish(false);
        }
      );
    } else {
      img.onload = () => finish(true);
    }
  });

  inFlight.set(cached, promise);
  return promise;
}

export function prefetchQueueCovers(
  queue: VkTrack[],
  currentIndex: number,
  includeFull = false
): void {
  if (queue.length === 0 || currentIndex < 0) return;
  const offsets = [1, 2, -1];
  for (const off of offsets) {
    const idx = currentIndex + off;
    if (idx < 0 || idx >= queue.length) continue;
    const t = queue[idx];
    if (!t) continue;
    const thumb = t.thumbUrl || t.coverUrl;
    if (thumb) void preloadCover(thumb);
    if (includeFull && (off === 1 || off === -1) && t.coverUrl && t.coverUrl !== t.thumbUrl) {
      void preloadCover(t.coverUrl);
    }
  }
}
