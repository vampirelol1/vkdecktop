use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};

use aes::Aes128;
use cbc::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
use rand::RngCore;
use regex::Regex;
use serde_json::{json, Value};
use url::Url;

use crate::types::{DownloadResult, ImportFilesResult, VkTrack};

type Aes128CbcDec = cbc::Decryptor<Aes128>;

static SANITIZE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"[<>:"/\\|?*\x00-\x1f]"#).unwrap());
static MULTI_SPACE_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
static BW_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"BANDWIDTH=(\d+)").unwrap());
static METHOD_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"METHOD=([^,\s]+)").unwrap());
static URI_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"URI="([^"]+)""#).unwrap());
static IV_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"IV=(0x[0-9a-fA-F]+)").unwrap());
static EXT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\.(mp3|m4a|ogg|opus|aac|flac|wav)$").unwrap());

const AUDIO_EXTS: &[&str] = &["mp3", "m4a", "aac", "ts", "ogg", "opus", "flac", "wav"];

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn sanitize_filename(name: &str) -> String {
    let cleaned = SANITIZE_RE.replace_all(name, "_");
    let collapsed = MULTI_SPACE_RE.replace_all(&cleaned, " ");
    let limited: String = collapsed.trim().chars().take(120).collect();
    let trimmed = limited.trim().trim_end_matches([' ', '.']);
    if trimmed.is_empty() {
        return "track".to_string();
    }
    let upper = trimmed.to_uppercase();
    let base_check = upper.split('.').next().unwrap_or(&upper);
    let is_reserved = matches!(
        base_check,
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    if is_reserved {
        format!("_{trimmed}")
    } else {
        trimmed.to_string()
    }
}

pub fn get_default_downloads_dir(custom_dir: &str) -> PathBuf {
    let dir = if !custom_dir.trim().is_empty() {
        PathBuf::from(custom_dir.trim())
    } else {
        let base = dirs::audio_dir()
            .or_else(dirs::home_dir)
            .unwrap_or_else(|| PathBuf::from("."));
        let vexa_dir = base.join("Vexa");
        let legacy_dir = base.join("VK X Desktop");
        if !vexa_dir.exists() && legacy_dir.exists() {
            legacy_dir
        } else {
            vexa_dir
        }
    };
    let _ = fs::create_dir_all(&dir);
    dir
}

fn resolve_relative_url(base_url: &str, reference: &str) -> String {
    Url::parse(base_url)
        .ok()
        .and_then(|b| b.join(reference).ok())
        .map(|u| u.to_string())
        .unwrap_or_else(|| reference.to_string())
}

fn parse_hex_iv(raw: &str) -> [u8; 16] {
    let clean = raw.trim_start_matches("0x").trim_start_matches("0X");
    let padded = format!("{clean:0>32}");
    let tail = &padded[padded.len().saturating_sub(32)..];
    let bytes = hex::decode(tail).unwrap_or_else(|_| vec![0u8; 16]);
    let mut iv = [0u8; 16];
    for (i, b) in bytes.into_iter().take(16).enumerate() {
        iv[i] = b;
    }
    iv
}

fn sequence_to_iv(seq: u64) -> [u8; 16] {
    let mut iv = [0u8; 16];
    iv[8..16].copy_from_slice(&seq.to_be_bytes());
    iv
}

fn detect_elementary_ext(buf: &[u8]) -> &'static str {
    if buf.len() < 4 {
        return "ts";
    }
    if buf[0] == 0x49 && buf[1] == 0x44 && buf[2] == 0x33 {
        return "mp3";
    }
    let b0 = buf[0];
    let b1 = buf[1];
    if b0 == 0xff && matches!(b1, 0xf1 | 0xf9 | 0xf0 | 0xf8) {
        return "aac";
    }
    if b0 == 0xff && (b1 & 0xe0) == 0xe0 && (b1 & 0x06) != 0x00 {
        return "mp3";
    }
    let limit = buf.len().saturating_sub(2).min(512);
    for i in 0..limit {
        if buf[i] == 0xff {
            let n = buf[i + 1];
            if matches!(n, 0xf1 | 0xf9) {
                return "aac";
            }
            if matches!(n, 0xfb | 0xf3 | 0xf2) {
                return "mp3";
            }
        }
    }
    "ts"
}

pub fn demux_mpeg_ts_to_elementary_audio(ts_buf: &[u8]) -> (Vec<u8>, &'static str) {
    let mut sync_offset: Option<usize> = None;
    let search_limit = ts_buf.len().min(376);
    for i in 0..search_limit {
        if ts_buf[i] == 0x47
            && (i + 188 >= ts_buf.len() || ts_buf[i + 188] == 0x47)
            && (i + 376 >= ts_buf.len() || ts_buf[i + 376] == 0x47)
        {
            sync_offset = Some(i);
            break;
        }
    }
    let Some(start_pos) = sync_offset else {
        return (ts_buf.to_vec(), detect_elementary_ext(ts_buf));
    };

    let mut audio_out: Vec<u8> = Vec::new();
    let mut active_audio_pid: Option<u16> = None;
    let mut pes_pending = false;
    let mut pes_header_buf: Vec<u8> = Vec::new();
    let mut pos = start_pos;

    while pos + 188 <= ts_buf.len() {
        if ts_buf[pos] != 0x47 {
            let mut next_sync = None;
            let mut j = pos;
            while j + 188 < ts_buf.len() && j < pos + 376 {
                if ts_buf[j] == 0x47 && ts_buf[j + 188] == 0x47 {
                    next_sync = Some(j);
                    break;
                }
                j += 1;
            }
            match next_sync {
                Some(ns) => pos = ns,
                None => break,
            }
            if pos + 188 > ts_buf.len() {
                break;
            }
        }

        let pusi = (ts_buf[pos + 1] & 0x40) != 0;
        let pid = (((ts_buf[pos + 1] & 0x1f) as u16) << 8) | (ts_buf[pos + 2] as u16);
        let afc = (ts_buf[pos + 3] >> 4) & 0x03;

        if matches!(pid, 0x1fff | 0x0000 | 0x0001 | 0x0002) {
            pos += 188;
            continue;
        }
        let mut payload_offset = pos + 4;
        if afc == 0 || afc == 2 {
            pos += 188;
            continue;
        }
        if afc == 3 {
            let adapt_len = ts_buf[payload_offset] as usize;
            payload_offset += 1 + adapt_len;
        }
        if payload_offset >= pos + 188 {
            pos += 188;
            continue;
        }
        let payload = &ts_buf[payload_offset..pos + 188];

        if pusi {
            if payload.len() >= 9 {
                if payload[0] == 0x00 && payload[1] == 0x00 && payload[2] == 0x01 {
                    let stream_id = payload[3];
                    if (0xc0..=0xdf).contains(&stream_id) {
                        if active_audio_pid.is_none() {
                            active_audio_pid = Some(pid);
                        }
                        if active_audio_pid == Some(pid) {
                            let pes_hdr_len = payload[8] as usize;
                            let data_start = 9 + pes_hdr_len;
                            if data_start <= payload.len() {
                                pes_pending = false;
                                pes_header_buf.clear();
                                audio_out.extend_from_slice(&payload[data_start..]);
                            } else {
                                pes_pending = true;
                                pes_header_buf.clear();
                                pes_header_buf.extend_from_slice(payload);
                            }
                            pos += 188;
                            continue;
                        }
                    } else if active_audio_pid == Some(pid) {
                        pos += 188;
                        continue;
                    }
                }
            } else if active_audio_pid.is_none() || active_audio_pid == Some(pid) {
                pes_pending = true;
                pes_header_buf.clear();
                pes_header_buf.extend_from_slice(payload);
                pos += 188;
                continue;
            }
        }

        if active_audio_pid.is_some() && active_audio_pid != Some(pid) {
            pos += 188;
            continue;
        }

        if pes_pending {
            pes_header_buf.extend_from_slice(payload);
            if pes_header_buf.len() >= 9 {
                if pes_header_buf[0] == 0x00
                    && pes_header_buf[1] == 0x00
                    && pes_header_buf[2] == 0x01
                    && (0xc0..=0xdf).contains(&pes_header_buf[3])
                {
                    if active_audio_pid.is_none() {
                        active_audio_pid = Some(pid);
                    }
                    let data_start = 9 + (pes_header_buf[8] as usize);
                    if data_start <= pes_header_buf.len() {
                        pes_pending = false;
                        audio_out.extend_from_slice(&pes_header_buf[data_start..]);
                        pes_header_buf.clear();
                    }
                } else {
                    pes_pending = false;
                    pes_header_buf.clear();
                }
            }
            pos += 188;
            continue;
        }

        if active_audio_pid != Some(pid) {
            pos += 188;
            continue;
        }

        audio_out.extend_from_slice(payload);
        pos += 188;
    }

    if audio_out.is_empty() {
        return (ts_buf.to_vec(), "ts");
    }
    let ext = detect_elementary_ext(&audio_out);
    (audio_out, ext)
}

async fn fetch_bytes(client: &reqwest::Client, url: &str) -> Result<Vec<u8>, String> {
    let resp = client
        .get(url)
        .header("Referer", "https://vk.com/")
        .header("Origin", "https://vk.com")
        .send()
        .await
        .map_err(|e| format!("Network error: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {} downloading {url}", resp.status()));
    }
    resp.bytes()
        .await
        .map(|b| b.to_vec())
        .map_err(|e| format!("Read error: {e}"))
}

async fn download_hls_stream(
    client: &reqwest::Client,
    m3u8_url: &str,
    out_base: &Path,
) -> Result<PathBuf, String> {
    let mut playlist_url = m3u8_url.to_string();
    let mut text = String::from_utf8_lossy(&fetch_bytes(client, &playlist_url).await?).to_string();

    if text.contains("#EXT-X-STREAM-INF") {
        let lines: Vec<&str> = text.lines().collect();
        let mut best_url = String::new();
        let mut best_bw = 0u64;
        for i in 0..lines.len() {
            if !lines[i].starts_with("#EXT-X-STREAM-INF") {
                continue;
            }
            let bw = BW_RE
                .captures(lines[i])
                .and_then(|c| c[1].parse::<u64>().ok())
                .unwrap_or(0);
            if let Some(next) = lines.get(i + 1).map(|s| s.trim()) {
                if !next.is_empty() && !next.starts_with('#') && bw >= best_bw {
                    best_bw = bw;
                    best_url = resolve_relative_url(&playlist_url, next);
                }
            }
        }
        if !best_url.is_empty() {
            playlist_url = best_url;
            text = String::from_utf8_lossy(&fetch_bytes(client, &playlist_url).await?).to_string();
        }
    }

    let mut merged: Vec<u8> = Vec::new();
    let mut key_cache: HashMap<String, [u8; 16]> = HashMap::new();
    let mut current_method = "NONE".to_string();
    let mut current_key_uri = String::new();
    let mut current_iv: Option<[u8; 16]> = None;
    let mut media_seq = 0u64;
    let mut seg_idx = 0u64;

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(rest) = line.strip_prefix("#EXT-X-MEDIA-SEQUENCE:") {
            media_seq = rest.trim().parse::<u64>().unwrap_or(0);
            continue;
        }
        if line.starts_with("#EXT-X-KEY:") {
            current_method = METHOD_RE
                .captures(line)
                .map(|c| c[1].to_uppercase())
                .unwrap_or_else(|| "NONE".to_string());
            current_key_uri = URI_RE
                .captures(line)
                .map(|c| resolve_relative_url(&playlist_url, &c[1]))
                .unwrap_or_default();
            current_iv = IV_RE.captures(line).map(|c| parse_hex_iv(&c[1]));
            continue;
        }
        if line.starts_with('#') {
            continue;
        }

        let seg_url = resolve_relative_url(&playlist_url, line);
        let mut data = fetch_bytes(client, &seg_url).await?;

        if current_method == "AES-128" && !current_key_uri.is_empty() {
            let key = if let Some(k) = key_cache.get(&current_key_uri) {
                *k
            } else {
                let kb = fetch_bytes(client, &current_key_uri).await?;
                if kb.len() < 16 {
                    return Err("Invalid AES-128 key length".to_string());
                }
                let mut k = [0u8; 16];
                k.copy_from_slice(&kb[..16]);
                key_cache.insert(current_key_uri.clone(), k);
                k
            };
            let iv = current_iv.unwrap_or_else(|| sequence_to_iv(media_seq + seg_idx));
            let dec = Aes128CbcDec::new(&key.into(), &iv.into());
            let decrypted = dec
                .decrypt_padded_mut::<Pkcs7>(&mut data)
                .map_err(|_| "AES-128 HLS decryption failed".to_string())?
                .to_vec();
            data = decrypted;
        }

        merged.extend_from_slice(&data);
        seg_idx += 1;
    }

    if merged.is_empty() {
        return Err("HLS плейлист не содержит аудиосегментов".to_string());
    }

    let (audio_data, ext) = demux_mpeg_ts_to_elementary_audio(&merged);
    let out_path = PathBuf::from(format!("{}.{ext}", out_base.to_string_lossy()));
    fs::write(&out_path, audio_data).map_err(|e| format!("Write error: {e}"))?;
    Ok(out_path)
}

fn resolve_collision_safe_base(dir: &Path, safe_name: &str, track: &VkTrack) -> PathBuf {
    let base = dir.join(safe_name);
    for ext in AUDIO_EXTS {
        let candidate = PathBuf::from(format!("{}.{ext}", base.to_string_lossy()));
        if !candidate.exists() {
            continue;
        }
        let meta_path = PathBuf::from(format!("{}.json", candidate.to_string_lossy()));
        let differs = if meta_path.exists() {
            fs::read_to_string(&meta_path)
                .ok()
                .and_then(|s| serde_json::from_str::<Value>(&s).ok())
                .and_then(|v| v.get("key").and_then(|k| k.as_str()).map(|s| s != track.key))
                .unwrap_or(true)
        } else {
            true
        };
        if differs {
            let suffix = if track.audio_id != 0 {
                track.audio_id.to_string()
            } else {
                now_ms().to_string()
            };
            return dir.join(format!("{safe_name}_{suffix}"));
        }
    }
    base
}

fn cleanup_other_ext_for_same_key(base_path: &Path, keep_path: &Path, track_key: &str) {
    for ext in AUDIO_EXTS {
        let candidate = PathBuf::from(format!("{}.{ext}", base_path.to_string_lossy()));
        if candidate == keep_path || !candidate.exists() {
            continue;
        }
        let meta_path = PathBuf::from(format!("{}.json", candidate.to_string_lossy()));
        let is_same_key = fs::read_to_string(&meta_path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|v| v.get("key").and_then(|k| k.as_str()).map(|s| s == track_key))
            .unwrap_or(false);
        if is_same_key {
            let _ = fs::remove_file(&candidate);
            let _ = fs::remove_file(&meta_path);
        }
    }
}

pub async fn download_track_to_disk(
    track: &VkTrack,
    resolved_url: &str,
    custom_dir: &str,
) -> DownloadResult {
    if resolved_url.starts_with("http://127.0.0.1:")
        || (!resolved_url.starts_with("http://") && !resolved_url.starts_with("https://"))
    {
        return DownloadResult {
            ok: false,
            file_path: None,
            error: Some("Трек уже находится на компьютере".to_string()),
        };
    }

    let dir = get_default_downloads_dir(custom_dir);
    let safe_name = sanitize_filename(&format!("{} - {}", track.artist, track.title));
    let base_path = resolve_collision_safe_base(&dir, &safe_name, track);
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .unwrap_or_default();

    let saved_res = if resolved_url
        .split('?')
        .next()
        .unwrap_or(resolved_url)
        .to_lowercase()
        .ends_with(".m3u8")
    {
        download_hls_stream(&client, resolved_url, &base_path).await
    } else {
        let ext = EXT_RE
            .captures(resolved_url.split('?').next().unwrap_or(resolved_url))
            .map(|c| c[1].to_lowercase())
            .unwrap_or_else(|| "mp3".to_string());
        let out_path = PathBuf::from(format!("{}.{ext}", base_path.to_string_lossy()));
        match fetch_bytes(&client, resolved_url).await {
            Ok(bytes) => fs::write(&out_path, bytes)
                .map(|_| out_path)
                .map_err(|e| format!("Write error: {e}")),
            Err(e) => Err(e),
        }
    };

    let saved_path = match saved_res {
        Ok(p) => p,
        Err(e) => {
            return DownloadResult {
                ok: false,
                file_path: None,
                error: Some(e),
            }
        }
    };

    cleanup_other_ext_for_same_key(&base_path, &saved_path, &track.key);

    let meta_path = format!("{}.json", saved_path.to_string_lossy());
    let meta = json!({
        "key": track.key,
        "ownerId": track.owner_id,
        "audioId": track.audio_id,
        "title": track.title,
        "artist": track.artist,
        "duration": track.duration,
        "coverUrl": track.cover_url,
        "isReplaced": track.is_replaced,
        "downloadedAt": now_ms(),
    });
    let _ = fs::write(&meta_path, serde_json::to_string_pretty(&meta).unwrap_or_default());

    DownloadResult {
        ok: true,
        file_path: Some(saved_path.to_string_lossy().to_string()),
        error: None,
    }
}

pub fn list_downloaded_tracks<F>(resolve_media_url: F, custom_dir: &str) -> Vec<VkTrack>
where
    F: Fn(&str) -> String,
{
    let dir = get_default_downloads_dir(custom_dir);
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let exts: HashSet<&str> = AUDIO_EXTS.iter().copied().collect();
    let mut rows: Vec<(u64, VkTrack)> = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_lowercase())
            .unwrap_or_default();
        if !exts.contains(ext.as_str()) {
            continue;
        }
        let Ok(file_meta) = fs::metadata(&path) else {
            continue;
        };
        let full_path = path.to_string_lossy().to_string();
        let meta_path = format!("{full_path}.json");
        let meta: Value = fs::read_to_string(&meta_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or(Value::Null);

        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("track")
            .to_string();
        let parts: Vec<&str> = stem.split(" - ").collect();
        let default_artist = if parts.len() > 1 { parts[0] } else { "Локальный файл" };
        let default_title = if parts.len() > 1 {
            parts[1..].join(" - ")
        } else {
            stem.clone()
        };

        let sort_time = meta
            .get("downloadedAt")
            .and_then(|v| v.as_u64())
            .unwrap_or_else(|| {
                file_meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0)
            });

        rows.push((
            sort_time,
            VkTrack {
                key: meta
                    .get("key")
                    .and_then(|v| v.as_str())
                    .map(String::from)
                    .unwrap_or_else(|| format!("local_{stem}")),
                owner_id: meta.get("ownerId").and_then(|v| v.as_i64()).unwrap_or(0),
                audio_id: meta.get("audioId").and_then(|v| v.as_i64()).unwrap_or(0),
                title: meta
                    .get("title")
                    .and_then(|v| v.as_str())
                    .map(String::from)
                    .unwrap_or(default_title),
                subtitle: None,
                artist: meta
                    .get("artist")
                    .and_then(|v| v.as_str())
                    .map(String::from)
                    .unwrap_or_else(|| default_artist.to_string()),
                artists: None,
                album: None,
                duration: meta.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0),
                cover_url: meta
                    .get("coverUrl")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                thumb_url: None,
                date: None,
                year: None,
                genre_id: None,
                url: resolve_media_url(&full_path),
                access_key: None,
                lyrics_id: None,
                lyrics_url: None,
                is_replaced: meta.get("isReplaced").and_then(|v| v.as_bool()).unwrap_or(false),
                is_restricted: false,
                is_in_library: None,
                local_path: Some(full_path),
                file_size_bytes: Some(file_meta.len()),
                is_radio: None,
                is_explicit: None,
            },
        ));
    }

    rows.sort_by_key(|a| std::cmp::Reverse(a.0));
    rows.into_iter().map(|(_, t)| t).collect()
}

pub fn delete_downloaded_track(file_path: &str) -> bool {
    let p = Path::new(file_path);
    let mut ok = true;
    if p.exists() {
        ok = fs::remove_file(p).is_ok();
    }
    let meta = format!("{file_path}.json");
    if Path::new(&meta).exists() {
        let _ = fs::remove_file(&meta);
    }
    ok
}

pub fn import_local_audio_files(file_paths: &[String], custom_dir: &str) -> ImportFilesResult {
    let dir = get_default_downloads_dir(custom_dir);
    let exts: HashSet<&str> = AUDIO_EXTS.iter().copied().filter(|e| *e != "ts").collect();
    let mut imported = 0usize;

    for src_s in file_paths {
        let src = Path::new(src_s);
        if !src.exists() || !src.is_file() {
            continue;
        }
        let ext = src
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_lowercase())
            .unwrap_or_default();
        if !exts.contains(ext.as_str()) {
            continue;
        }
        let raw_stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("track");
        let stem = sanitize_filename(raw_stem);
        let mut dest = dir.join(format!("{stem}.{ext}"));
        if fs::canonicalize(&dest).ok() == fs::canonicalize(src).ok() && dest.exists() {
            imported += 1;
            continue;
        }
        if dest.exists() {
            let mut idx = 1u32;
            loop {
                let candidate = dir.join(format!("{stem}_{idx}.{ext}"));
                if !candidate.exists() {
                    dest = candidate;
                    break;
                }
                idx += 1;
            }
        }
        if fs::copy(src, &dest).is_err() {
            continue;
        }
        let parts: Vec<&str> = stem.split(" - ").collect();
        let artist = if parts.len() > 1 {
            parts[0].trim().to_string()
        } else {
            "Локальный файл".to_string()
        };
        let title = if parts.len() > 1 {
            parts[1..].join(" - ").trim().to_string()
        } else {
            stem.clone()
        };
        let mut rnd = [0u8; 6];
        rand::thread_rng().fill_bytes(&mut rnd);
        let meta = json!({
            "key": format!("local_{}", hex::encode(rnd)),
            "ownerId": 0,
            "audioId": 0,
            "title": title,
            "artist": artist,
            "duration": 0,
            "coverUrl": "",
            "isReplaced": false,
            "downloadedAt": now_ms(),
        });
        let _ = fs::write(
            format!("{}.json", dest.to_string_lossy()),
            serde_json::to_string_pretty(&meta).unwrap_or_default(),
        );
        imported += 1;
    }

    ImportFilesResult {
        ok: imported > 0,
        imported,
        error: if imported == 0 {
            Some("Поддерживаемые аудиофайлы не найдены".to_string())
        } else {
            None
        },
    }
}

pub fn run_demux_self_test() -> bool {
    let make_ts_packet = |pid: u16, pusi: bool, payload: &[u8]| -> [u8; 188] {
        let mut pkt = [0xffu8; 188];
        pkt[0] = 0x47;
        pkt[1] = (if pusi { 0x40 } else { 0x00 }) | (((pid >> 8) as u8) & 0x1f);
        pkt[2] = (pid & 0xff) as u8;
        pkt[3] = 0x10; // payload only
        let copy_len = payload.len().min(184);
        pkt[4..4 + copy_len].copy_from_slice(&payload[..copy_len]);
        pkt
    };

    // Synthetic AAC ADTS frame inside PES packet on PID 0x0101
    let mut aac_pes = vec![0x00, 0x00, 0x01, 0xc0, 0x00, 0x00, 0x80, 0x00, 0x00];
    let aac_frame = [0xffu8, 0xf1, 0x50, 0x80, 0x02, 0x1f, 0xfc];
    aac_pes.extend_from_slice(&aac_frame);
    let ts_aac = make_ts_packet(0x0101, true, &aac_pes);
    let (out_aac, ext_aac) = demux_mpeg_ts_to_elementary_audio(&ts_aac);
    if ext_aac != "aac" || !out_aac.starts_with(&aac_frame) {
        return false;
    }

    // Synthetic MP3 frame inside PES packet on PID 0x0102
    let mut mp3_pes = vec![0x00, 0x00, 0x01, 0xc0, 0x00, 0x00, 0x80, 0x00, 0x00];
    let mp3_frame = [0xffu8, 0xfb, 0x90, 0x64, 0x00, 0x00];
    mp3_pes.extend_from_slice(&mp3_frame);
    let ts_mp3 = make_ts_packet(0x0102, true, &mp3_pes);
    let (out_mp3, ext_mp3) = demux_mpeg_ts_to_elementary_audio(&ts_mp3);
    ext_mp3 == "mp3" && out_mp3.starts_with(&mp3_frame)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn demux_self_test_passes() {
        assert!(run_demux_self_test());
    }

    #[test]
    fn sanitize_and_iv_work() {
        assert_eq!(sanitize_filename("CON"), "_CON");
        assert_eq!(sanitize_filename("nul.mp3"), "_nul.mp3");
        assert_eq!(sanitize_filename("Track Name...  "), "Track Name");
        let iv = sequence_to_iv(0x0102_0304_0506_0708);
        assert_eq!(
            iv,
            [0, 0, 0, 0, 0, 0, 0, 0, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]
        );
    }
}
