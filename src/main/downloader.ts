import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import type { DownloadResult, VkTrack } from '../shared/types';

function sanitizeFilename(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'track';
}

export function getDefaultDownloadsDir(customDir?: string): string {
  const dir = customDir && customDir.trim()
    ? customDir.trim()
    : path.join(app.getPath('music'), 'VK X Desktop');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveRelativeUrl(baseUrl: string, ref: string): string {
  try {
    return new URL(ref, baseUrl).toString();
  } catch {
    return ref;
  }
}

function parseHexIv(raw: string): Buffer {
  const clean = raw.replace(/^0x/i, '').padStart(32, '0').slice(-32);
  return Buffer.from(clean, 'hex');
}

function sequenceToIv(seq: number): Buffer {
  const buf = Buffer.alloc(16);
  buf.writeUInt32BE(seq >>> 0, 12);
  return buf;
}

async function fetchBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url, {
    headers: { Referer: 'https://vk.com/', Origin: 'https://vk.com' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

export function demuxMpegTsToElementaryAudio(tsBuffer: Buffer): { data: Buffer; ext: 'aac' | 'mp3' | 'ts' } {
  // Check for MPEG-TS 188-byte sync bytes
  let syncOffset = -1;
  for (let i = 0; i < Math.min(tsBuffer.length, 376); i++) {
    if (
      tsBuffer[i] === 0x47 &&
      (i + 188 >= tsBuffer.length || tsBuffer[i + 188] === 0x47) &&
      (i + 376 >= tsBuffer.length || tsBuffer[i + 376] === 0x47)
    ) {
      syncOffset = i;
      break;
    }
  }
  if (syncOffset < 0) {
    return { data: tsBuffer, ext: detectElementaryExt(tsBuffer) };
  }

  const audioChunks: Buffer[] = [];
  let activeAudioPid = -1;
  let pesPending = false;
  let pesHeaderBuf = Buffer.alloc(0);

  for (let pos = syncOffset; pos + 188 <= tsBuffer.length; pos += 188) {
    if (tsBuffer[pos] !== 0x47) {
      // Re-sync
      let nextSync = -1;
      for (let j = pos; j + 188 < tsBuffer.length && j < pos + 376; j++) {
        if (tsBuffer[j] === 0x47 && tsBuffer[j + 188] === 0x47) {
          nextSync = j;
          break;
        }
      }
      if (nextSync < 0) break;
      pos = nextSync;
      if (pos + 188 > tsBuffer.length) break;
    }

    const pusi = (tsBuffer[pos + 1] & 0x40) !== 0;
    const pid = ((tsBuffer[pos + 1] & 0x1f) << 8) | tsBuffer[pos + 2];
    const afc = (tsBuffer[pos + 3] >> 4) & 0x03;

    // Skip null packets and PAT/CAT/TSDT
    if (pid === 0x1fff || pid === 0x0000 || pid === 0x0001 || pid === 0x0002) continue;

    let payloadOffset = pos + 4;
    if (afc === 0 || afc === 2) continue; // no payload
    if (afc === 3) {
      const adaptationLen = tsBuffer[payloadOffset];
      payloadOffset += 1 + adaptationLen;
    }
    if (payloadOffset >= pos + 188) continue;

    let payload = tsBuffer.subarray(payloadOffset, pos + 188);

    if (pusi && payload.length >= 9 && payload[0] === 0x00 && payload[1] === 0x00 && payload[2] === 0x01) {
      const streamId = payload[3];
      // Audio PES stream IDs: 0xC0..0xDF
      if (streamId >= 0xc0 && streamId <= 0xdf) {
        if (activeAudioPid === -1) activeAudioPid = pid;
        if (pid === activeAudioPid) {
          const pesHeaderDataLen = payload[8];
          const dataStart = 9 + pesHeaderDataLen;
          if (dataStart <= payload.length) {
            pesPending = false;
            pesHeaderBuf = Buffer.alloc(0);
            audioChunks.push(Buffer.from(payload.subarray(dataStart)));
          } else {
            pesPending = true;
            pesHeaderBuf = Buffer.from(payload);
          }
          continue;
        }
      } else if (pid === activeAudioPid) {
        continue;
      }
    }

    if (pid !== activeAudioPid) continue;

    if (pesPending) {
      pesHeaderBuf = Buffer.concat([pesHeaderBuf, payload]);
      if (pesHeaderBuf.length >= 9) {
        const dataStart = 9 + pesHeaderBuf[8];
        if (dataStart <= pesHeaderBuf.length) {
          pesPending = false;
          audioChunks.push(pesHeaderBuf.subarray(dataStart));
          pesHeaderBuf = Buffer.alloc(0);
        }
      }
      continue;
    }

    audioChunks.push(Buffer.from(payload));
  }

  if (audioChunks.length === 0) {
    return { data: tsBuffer, ext: 'ts' };
  }

  const elementary = Buffer.concat(audioChunks);
  return { data: elementary, ext: detectElementaryExt(elementary) };
}

function detectElementaryExt(buf: Buffer): 'aac' | 'mp3' | 'ts' {
  if (buf.length < 4) return 'ts';
  // ID3v2 header -> MP3
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return 'mp3';
  const b0 = buf[0];
  const b1 = buf[1];
  // ADTS AAC syncword: 0xFFF with layer == 00 (0xF0..0xF1 or 0xF8..0xF9)
  if (b0 === 0xff && (b1 === 0xf1 || b1 === 0xf9 || b1 === 0xf0 || b1 === 0xf8)) return 'aac';
  // MPEG Audio (MP3) frame sync: 0xFF 0xFB / 0xFA / 0xF3 / 0xF2 / 0xE3 / 0xE2
  if (b0 === 0xff && (b1 & 0xe0) === 0xe0 && (b1 & 0x06) !== 0x00) return 'mp3';
  // Scan first 512 bytes for sync
  for (let i = 0; i < Math.min(buf.length - 2, 512); i++) {
    if (buf[i] === 0xff) {
      const n = buf[i + 1];
      if (n === 0xf1 || n === 0xf9) return 'aac';
      if (n === 0xfb || n === 0xf3 || n === 0xf2) return 'mp3';
    }
  }
  return 'ts';
}

async function downloadHlsStream(m3u8Url: string, outBasePath: string): Promise<string> {
  let playlistUrl = m3u8Url;
  let text = (await fetchBuffer(playlistUrl)).toString('utf-8');

  // If master playlist, pick highest bandwidth variant
  if (text.includes('#EXT-X-STREAM-INF')) {
    const lines = text.split(/\r?\n/);
    let bestUrl = '';
    let bestBw = -1;
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      const bwMatch = lines[i].match(/BANDWIDTH=(\d+)/);
      const bw = bwMatch ? parseInt(bwMatch[1], 10) : 0;
      const next = lines[i + 1]?.trim();
      if (next && !next.startsWith('#') && bw >= bestBw) {
        bestBw = bw;
        bestUrl = resolveRelativeUrl(playlistUrl, next);
      }
    }
    if (bestUrl) {
      playlistUrl = bestUrl;
      text = (await fetchBuffer(playlistUrl)).toString('utf-8');
    }
  }

  const lines = text.split(/\r?\n/);
  const chunks: Buffer[] = [];
  const keyCache = new Map<string, Buffer>();
  let currentMethod = 'NONE';
  let currentKeyUri = '';
  let currentIv: Buffer | null = null;
  let mediaSeq = 0;
  let segIndex = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      mediaSeq = parseInt(line.split(':')[1] || '0', 10) || 0;
      continue;
    }

    if (line.startsWith('#EXT-X-KEY:')) {
      const methodMatch = line.match(/METHOD=([^,\s]+)/);
      currentMethod = methodMatch ? methodMatch[1].toUpperCase() : 'NONE';
      const uriMatch = line.match(/URI="([^"]+)"/);
      currentKeyUri = uriMatch ? resolveRelativeUrl(playlistUrl, uriMatch[1]) : '';
      const ivMatch = line.match(/IV=(0x[0-9a-fA-F]+)/);
      currentIv = ivMatch ? parseHexIv(ivMatch[1]) : null;
      continue;
    }

    if (line.startsWith('#')) continue;

    const segUrl = resolveRelativeUrl(playlistUrl, line);
    let data = await fetchBuffer(segUrl);

    if (currentMethod === 'AES-128' && currentKeyUri) {
      let key = keyCache.get(currentKeyUri);
      if (!key) {
        key = await fetchBuffer(currentKeyUri);
        keyCache.set(currentKeyUri, key);
      }
      const iv = currentIv ?? sequenceToIv(mediaSeq + segIndex);
      const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
      data = Buffer.concat([decipher.update(data), decipher.final()]);
    }

    chunks.push(data);
    segIndex++;
  }

  if (chunks.length === 0) {
    throw new Error('HLS плейлист не содержит аудиосегментов');
  }

  const merged = Buffer.concat(chunks);
  const { data: audioData, ext } = demuxMpegTsToElementaryAudio(merged);
  const outPath = `${outBasePath}.${ext}`;
  fs.writeFileSync(outPath, audioData);
  return outPath;
}

function resolveCollisionSafeBase(dir: string, safeName: string, track: VkTrack): string {
  const basePath = path.join(dir, safeName);
  for (const ext of AUDIO_EXTS) {
    const candidate = `${basePath}${ext}`;
    if (!fs.existsSync(candidate)) continue;
    const metaPath = `${candidate}.json`;
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as Partial<VkTrack>;
        if (meta.key && meta.key !== track.key) {
          return `${basePath}_${track.audioId || Date.now()}`;
        }
      } catch {
        return `${basePath}_${track.audioId || Date.now()}`;
      }
    }
  }
  return basePath;
}

export async function downloadTrackToDisk(
  track: VkTrack,
  resolvedUrl: string,
  customDir?: string
): Promise<DownloadResult> {
  try {
    const dir = getDefaultDownloadsDir(customDir);
    const safeName = sanitizeFilename(`${track.artist} - ${track.title}`);
    const basePath = resolveCollisionSafeBase(dir, safeName, track);

    let savedPath: string;
    if (/\.m3u8(\?|$)/i.test(resolvedUrl)) {
      savedPath = await downloadHlsStream(resolvedUrl, basePath);
    } else if (resolvedUrl.startsWith('vkd-media://')) {
      return { ok: false, error: 'Трек уже находится на компьютере' };
    } else {
      const extMatch = resolvedUrl.split('?')[0].match(/\.(mp3|m4a|ogg|opus|aac|flac|wav)$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'mp3';
      savedPath = `${basePath}.${ext}`;
      const buf = await fetchBuffer(resolvedUrl);
      fs.writeFileSync(savedPath, buf);
    }

    const metaPath = `${savedPath}.json`;
    fs.writeFileSync(
      metaPath,
      JSON.stringify(
        {
          key: track.key,
          ownerId: track.ownerId,
          audioId: track.audioId,
          title: track.title,
          artist: track.artist,
          duration: track.duration,
          coverUrl: track.coverUrl,
          isReplaced: track.isReplaced,
          downloadedAt: Date.now(),
        },
        null,
        2
      ),
      'utf-8'
    );

    return { ok: true, filePath: savedPath };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Ошибка скачивания трека',
    };
  }
}

const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.aac', '.ts', '.ogg', '.opus', '.flac', '.wav']);

export function listDownloadedTracks(
  resolveMediaUrl: (p: string) => string,
  customDir?: string
): VkTrack[] {
  const dir = getDefaultDownloadsDir(customDir);
  if (!fs.existsSync(dir)) return [];

  const rows: Array<{ track: VkTrack; sortTime: number }> = [];
  for (const file of fs.readdirSync(dir)) {
    const ext = path.extname(file).toLowerCase();
    if (!AUDIO_EXTS.has(ext)) continue;

    const fullPath = path.join(dir, file);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      continue;
    }

    const metaPath = `${fullPath}.json`;
    let meta: Partial<VkTrack> & { downloadedAt?: number } = {};
    if (fs.existsSync(metaPath)) {
      try {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as Partial<VkTrack> & { downloadedAt?: number };
      } catch {
        // Ignore broken sidecar
      }
    }

    const stem = path.basename(file, ext);
    const parts = stem.split(' - ');
    const artist = meta.artist || (parts.length > 1 ? parts[0] : 'Локальный файл');
    const title = meta.title || (parts.length > 1 ? parts.slice(1).join(' - ') : stem);

    rows.push({
      sortTime: Number(meta.downloadedAt ?? stat.mtimeMs) || 0,
      track: {
        key: meta.key || `local_${stem}`,
        ownerId: meta.ownerId ?? 0,
        audioId: meta.audioId ?? 0,
        title,
        artist,
        duration: Number(meta.duration ?? 0),
        coverUrl: meta.coverUrl || '',
        url: resolveMediaUrl(fullPath),
        isReplaced: Boolean(meta.isReplaced),
        isRestricted: false,
        localPath: fullPath,
        fileSizeBytes: stat.size,
      },
    });
  }

  rows.sort((a, b) => b.sortTime - a.sortTime);
  return rows.map((r) => r.track);
}

export function deleteDownloadedTrack(filePath: string): boolean {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    const metaPath = `${filePath}.json`;
    if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
    return true;
  } catch {
    return false;
  }
}

export function importLocalAudioFiles(
  filePaths: string[],
  customDir?: string
): { ok: boolean; imported: number; error?: string } {
  try {
    const dir = getDefaultDownloadsDir(customDir);
    let imported = 0;
    for (const srcPath of filePaths) {
      if (!srcPath || !fs.existsSync(srcPath)) continue;
      const ext = path.extname(srcPath).toLowerCase();
      if (!AUDIO_EXTS.has(ext) || ext === '.ts') continue;
      const stem = sanitizeFilename(path.basename(srcPath, ext));
      let destPath = path.join(dir, `${stem}${ext}`);
      if (path.resolve(destPath) === path.resolve(srcPath)) {
        imported += 1;
        continue;
      }
      if (fs.existsSync(destPath)) {
        destPath = path.join(dir, `${stem}_${Date.now()}${ext}`);
      }
      fs.copyFileSync(srcPath, destPath);
      const parts = stem.split(' - ');
      const artist = parts.length > 1 ? parts[0].trim() : 'Локальный файл';
      const title = parts.length > 1 ? parts.slice(1).join(' - ').trim() : stem;
      fs.writeFileSync(
        `${destPath}.json`,
        JSON.stringify(
          {
            key: `local_${crypto.randomBytes(6).toString('hex')}`,
            ownerId: 0,
            audioId: 0,
            title,
            artist,
            duration: 0,
            coverUrl: '',
            isReplaced: false,
            downloadedAt: Date.now(),
          },
          null,
          2
        ),
        'utf-8'
      );
      imported += 1;
    }
    return { ok: imported > 0, imported, error: imported === 0 ? 'Поддерживаемые аудиофайлы не найдены' : undefined };
  } catch (err) {
    return { ok: false, imported: 0, error: err instanceof Error ? err.message : 'Ошибка импорта файлов' };
  }
}
