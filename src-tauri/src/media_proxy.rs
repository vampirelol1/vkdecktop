use std::collections::HashMap;
use std::io::SeekFrom;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock};

use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, options};
use axum::Router;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use futures_util::StreamExt;
use rand::RngCore;
use regex::Regex;
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::net::TcpListener;
use tokio_util::io::ReaderStream;
use url::Url;

static HLS_URI_ATTR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"URI="([^"]+)""#).unwrap());

const PROXY_USER_AGENT: &str =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const VK_ANDROID_VIDEO_USER_AGENT: &str =
    "VKAndroidApp/8.99-23423 (Android 14; SDK 34; arm64-v8a; Pixel 8; ru; 2400x1080)";

#[derive(Clone)]
struct ProxyState {
    token: String,
    base_url: String,
    client: reqwest::Client,
    cover_cache_dir: Option<PathBuf>,
}

#[derive(Clone)]
pub struct MediaProxy {
    base_url: String,
}

fn cover_cache_key(url: &str) -> String {
    let mut h1: u64 = 0xcbf29ce484222325;
    let mut h2: u64 = 0x84222325cbf29ce4;
    for &b in url.as_bytes() {
        h1 ^= u64::from(b);
        h1 = h1.wrapping_mul(0x100000001b3);
        h2 ^= u64::from(b).wrapping_add(0x9e);
        h2 = h2.wrapping_mul(0x100000001b3).rotate_left(7);
    }
    format!("{h1:016x}{h2:016x}")
}

fn detect_image_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "image/jpeg"
    } else if bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
        "image/png"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else if bytes.len() >= 12 && &bytes[4..12] == b"ftypavif" {
        "image/avif"
    } else {
        "image/jpeg"
    }
}

async fn prune_cover_cache(dir: PathBuf, max_bytes: u64, target_bytes: u64) {
    let Ok(mut rd) = tokio::fs::read_dir(&dir).await else {
        return;
    };
    let mut entries: Vec<(PathBuf, u64, std::time::SystemTime)> = Vec::new();
    let mut total: u64 = 0;
    while let Ok(Some(entry)) = rd.next_entry().await {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) == Some("tmp") {
            let _ = tokio::fs::remove_file(&path).await;
            continue;
        }
        let Ok(meta) = entry.metadata().await else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let len = meta.len();
        let mtime = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);
        total = total.saturating_add(len);
        entries.push((path, len, mtime));
    }
    if total <= max_bytes && entries.len() <= 3000 {
        return;
    }
    entries.sort_by_key(|(_, _, mtime)| *mtime);
    for (path, len, _) in entries {
        if total <= target_bytes {
            break;
        }
        if tokio::fs::remove_file(&path).await.is_ok() {
            total = total.saturating_sub(len);
        }
    }
}

impl MediaProxy {
    pub async fn start(cover_cache_dir: Option<PathBuf>) -> Result<Self, String> {
        let mut token_bytes = [0u8; 16];
        rand::thread_rng().fill_bytes(&mut token_bytes);
        let token = hex::encode(token_bytes);

        if let Some(ref dir) = cover_cache_dir {
            let _ = std::fs::create_dir_all(dir);
            let dir_clone = dir.clone();
            tokio::spawn(async move {
                prune_cover_cache(dir_clone, 80 * 1024 * 1024, 60 * 1024 * 1024).await;
            });
        }

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("Failed to bind media proxy: {e}"))?;
        let addr = listener
            .local_addr()
            .map_err(|e| format!("Failed to get proxy local_addr: {e}"))?;
        let base_url = format!("http://127.0.0.1:{}/{token}", addr.port());

        let client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(15))
            .read_timeout(std::time::Duration::from_secs(30))
            .build()
            .map_err(|e| format!("Failed to build proxy HTTP client: {e}"))?;

        let state = Arc::new(ProxyState {
            token: token.clone(),
            base_url: base_url.clone(),
            client,
            cover_cache_dir,
        });

        let app = Router::new()
            .route("/{tok}/health", get(handle_health))
            .route("/{tok}/local/{b64}/{name}", get(handle_local).options(handle_options))
            .route("/{tok}/proxy/{name}", get(handle_proxy).options(handle_options))
            .route("/{tok}/options", options(handle_options))
            .with_state(state);

        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });

        Ok(Self { base_url })
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub fn local_url(&self, file_path: &str) -> String {
        let b64 = URL_SAFE_NO_PAD.encode(file_path.as_bytes());
        let name = PathBuf::from(file_path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("audio.mp3")
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect::<String>();
        let safe_name = if name.is_empty() {
            "audio.mp3".to_string()
        } else {
            name
        };
        format!("{}/local/{}/{}", self.base_url, b64, safe_name)
    }

    pub fn proxy_url(&self, remote_url: &str, is_hls: bool) -> String {
        let name = if is_hls { "stream.m3u8" } else { "stream.bin" };
        format!(
            "{}/proxy/{}?url={}",
            self.base_url,
            name,
            urlencoding::encode(remote_url)
        )
    }

    pub fn resolve_media_url(&self, local_or_remote: &str) -> String {
        if local_or_remote.starts_with(&self.base_url) {
            return local_or_remote.to_string();
        }
        if local_or_remote.starts_with("http://") || local_or_remote.starts_with("https://") {
            let is_hls = is_hls_url(local_or_remote);
            return self.proxy_url(local_or_remote, is_hls);
        }
        self.local_url(local_or_remote)
    }
}

pub fn is_hls_url(url: &str) -> bool {
    let without_q = url.split('?').next().unwrap_or(url).to_lowercase();
    without_q.ends_with(".m3u8")
}

pub fn unwrap_proxy_url(url: &str) -> Option<String> {
    if !url.starts_with("http://127.0.0.1:") {
        return None;
    }
    let parsed = Url::parse(url).ok()?;
    if !parsed.path().contains("/proxy/") {
        return None;
    }
    parsed
        .query_pairs()
        .find(|(k, _)| k == "url")
        .map(|(_, v)| v.into_owned())
}

fn is_disallowed_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || (v4.octets()[0] == 100 && (64..=127).contains(&v4.octets()[1]))
        }
        IpAddr::V6(v6) => {
            let seg0 = v6.segments()[0];
            let is_ula = (seg0 & 0xfe00) == 0xfc00;
            let is_link_local = (seg0 & 0xffc0) == 0xfe80;
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || is_ula
                || is_link_local
                || v6.to_ipv4_mapped().map(|v4| is_disallowed_ip(IpAddr::V4(v4))).unwrap_or(false)
        }
    }
}

pub fn is_public_upstream_host(url: &Url) -> bool {
    if !matches!(url.scheme(), "https" | "http") {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let h = host.trim().trim_end_matches('.').to_lowercase();
    if h.is_empty()
        || h == "localhost"
        || h.ends_with(".localhost")
        || h.ends_with(".local")
        || h.ends_with(".internal")
    {
        return false;
    }
    let bare = h.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = bare.parse::<IpAddr>() {
        return !is_disallowed_ip(ip);
    }
    true
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .as_deref()
    {
        Some("mp3") => "audio/mpeg",
        Some("m4a") => "audio/mp4",
        Some("aac") => "audio/aac",
        Some("ogg") => "audio/ogg",
        Some("opus") => "audio/opus",
        Some("wav") => "audio/wav",
        Some("flac") => "audio/flac",
        Some("webm") => "audio/webm",
        Some("mp4") | Some("m4v") => "video/mp4",
        Some("mkv") => "video/x-matroska",
        Some("mov") => "video/quicktime",
        Some("ts") => "video/mp2t",
        Some("m3u8") => "application/vnd.apple.mpegurl",
        _ => "application/octet-stream",
    }
}

fn add_cors_headers(headers: &mut HeaderMap) {
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, HEAD, OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        HeaderValue::from_static("Content-Length, Content-Range, Accept-Ranges, Content-Type"),
    );
}

fn cors_error(status: StatusCode, msg: &str) -> Response {
    let mut resp = (status, msg.to_string()).into_response();
    add_cors_headers(resp.headers_mut());
    resp
}

async fn handle_options() -> Response {
    let mut resp = StatusCode::NO_CONTENT.into_response();
    add_cors_headers(resp.headers_mut());
    resp
}

async fn handle_health(
    State(state): State<Arc<ProxyState>>,
    AxumPath(tok): AxumPath<String>,
) -> Response {
    if tok != state.token {
        return cors_error(StatusCode::FORBIDDEN, "Forbidden");
    }
    let mut resp = (StatusCode::OK, "ok").into_response();
    add_cors_headers(resp.headers_mut());
    resp
}

fn parse_range_header(range_val: &str, total: u64) -> Option<(u64, u64)> {
    let raw = range_val.strip_prefix("bytes=")?;
    let (start_s, end_s) = raw.split_once('-')?;
    if start_s.is_empty() && end_s.is_empty() {
        return None;
    }
    if start_s.is_empty() {
        let suffix = end_s.trim().parse::<u64>().ok()?;
        if suffix == 0 || total == 0 {
            return None;
        }
        let start = total.saturating_sub(suffix);
        return Some((start, total - 1));
    }
    let start = start_s.trim().parse::<u64>().ok()?;
    let end = if end_s.trim().is_empty() {
        total.saturating_sub(1)
    } else {
        end_s.trim().parse::<u64>().ok()?.min(total.saturating_sub(1))
    };
    if start >= total || start > end {
        return None;
    }
    Some((start, end))
}

async fn handle_local(
    State(state): State<Arc<ProxyState>>,
    AxumPath((tok, b64, _name)): AxumPath<(String, String, String)>,
    req_headers: HeaderMap,
) -> Response {
    if tok != state.token {
        return cors_error(StatusCode::FORBIDDEN, "Forbidden");
    }
    let Ok(bytes) = URL_SAFE_NO_PAD.decode(b64.as_bytes()) else {
        return cors_error(StatusCode::BAD_REQUEST, "Invalid path token");
    };
    let Ok(path_str) = String::from_utf8(bytes) else {
        return cors_error(StatusCode::BAD_REQUEST, "Invalid utf-8 path");
    };
    let path = PathBuf::from(&path_str);
    let Ok(meta) = tokio::fs::metadata(&path).await else {
        return cors_error(StatusCode::NOT_FOUND, "Audio file not found");
    };
    if !meta.is_file() {
        return cors_error(StatusCode::NOT_FOUND, "Not a file");
    }
    let total = meta.len();
    let content_type = mime_for_path(&path);

    let Ok(mut file) = File::open(&path).await else {
        return cors_error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to open file");
    };

    if let Some(range_str) = req_headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        if let Some((start, end)) = parse_range_header(range_str, total) {
            let len = end - start + 1;
            if file.seek(SeekFrom::Start(start)).await.is_err() {
                return cors_error(StatusCode::INTERNAL_SERVER_ERROR, "Seek failed");
            }
            let stream = ReaderStream::new(file.take(len));
            let mut resp = Response::new(Body::from_stream(stream));
            *resp.status_mut() = StatusCode::PARTIAL_CONTENT;
            let h = resp.headers_mut();
            h.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
            h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
            if let Ok(v) = HeaderValue::from_str(&format!("bytes {start}-{end}/{total}")) {
                h.insert(header::CONTENT_RANGE, v);
            }
            if let Ok(v) = HeaderValue::from_str(&len.to_string()) {
                h.insert(header::CONTENT_LENGTH, v);
            }
            add_cors_headers(h);
            return resp;
        } else {
            let mut resp = StatusCode::RANGE_NOT_SATISFIABLE.into_response();
            if let Ok(v) = HeaderValue::from_str(&format!("bytes */{total}")) {
                resp.headers_mut().insert(header::CONTENT_RANGE, v);
            }
            add_cors_headers(resp.headers_mut());
            return resp;
        }
    }

    let stream = ReaderStream::new(file);
    let mut resp = Response::new(Body::from_stream(stream));
    *resp.status_mut() = StatusCode::OK;
    let h = resp.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type));
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if let Ok(v) = HeaderValue::from_str(&total.to_string()) {
        h.insert(header::CONTENT_LENGTH, v);
    }
    add_cors_headers(h);
    resp
}

pub fn rewrite_m3u8_manifest(manifest: &str, upstream_url: &str, proxy_base: &str) -> String {
    let Ok(base) = Url::parse(upstream_url) else {
        return manifest.to_string();
    };
    let wrap_url = |raw_ref: &str| -> String {
        let resolved = base
            .join(raw_ref)
            .map(|u| u.to_string())
            .unwrap_or_else(|_| raw_ref.to_string());
        let name = if is_hls_url(&resolved) {
            "sub.m3u8"
        } else {
            "seg"
        };
        format!(
            "{proxy_base}/proxy/{name}?url={}",
            urlencoding::encode(&resolved)
        )
    };

    let mut out = Vec::new();
    for raw_line in manifest.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            out.push(String::new());
            continue;
        }
        if trimmed.starts_with('#') {
            if trimmed.contains("URI=\"") {
                let rewritten = HLS_URI_ATTR.replace_all(trimmed, |caps: &regex::Captures| {
                    let uri = &caps[1];
                    format!("URI=\"{}\"", wrap_url(uri))
                });
                out.push(rewritten.into_owned());
            } else {
                out.push(trimmed.to_string());
            }
        } else {
            out.push(wrap_url(trimmed));
        }
    }
    out.join("\n")
}

async fn handle_proxy(
    State(state): State<Arc<ProxyState>>,
    AxumPath((tok, name)): AxumPath<(String, String)>,
    Query(query): Query<HashMap<String, String>>,
    req_headers: HeaderMap,
) -> Response {
    if tok != state.token {
        return cors_error(StatusCode::FORBIDDEN, "Forbidden");
    }
    let Some(target) = query.get("url") else {
        return cors_error(StatusCode::BAD_REQUEST, "Missing url parameter");
    };
    let Ok(parsed) = Url::parse(target) else {
        return cors_error(StatusCode::BAD_REQUEST, "Invalid target url");
    };
    if !matches!(parsed.scheme(), "https" | "http") {
        return cors_error(StatusCode::FORBIDDEN, "Only http/https upstream allowed");
    }
    let Some(host) = parsed.host_str() else {
        return cors_error(StatusCode::BAD_REQUEST, "Missing host");
    };
    if !is_public_upstream_host(&parsed) {
        return cors_error(StatusCode::FORBIDDEN, "Host not allowed");
    }

    let is_cover_req = name == "cover.bin" && req_headers.get(header::RANGE).is_none();
    let cover_cache_path = if is_cover_req {
        state
            .cover_cache_dir
            .as_ref()
            .map(|dir| dir.join(format!("{}.img", cover_cache_key(target))))
    } else {
        None
    };

    if let Some(ref cache_path) = cover_cache_path {
        if let Ok(bytes) = tokio::fs::read(cache_path).await {
            if !bytes.is_empty() {
                let mut resp_headers = HeaderMap::new();
                resp_headers.insert(
                    header::CONTENT_TYPE,
                    HeaderValue::from_static(detect_image_mime(&bytes)),
                );
                if let Ok(len_val) = HeaderValue::from_str(&bytes.len().to_string()) {
                    resp_headers.insert(header::CONTENT_LENGTH, len_val);
                }
                resp_headers.insert(
                    header::CACHE_CONTROL,
                    HeaderValue::from_static("public, max-age=31536000, immutable"),
                );
                resp_headers.insert(
                    header::HeaderName::from_static("x-vexa-cache"),
                    HeaderValue::from_static("HIT"),
                );
                add_cors_headers(&mut resp_headers);
                let mut resp = Response::new(Body::from(bytes));
                *resp.status_mut() = StatusCode::OK;
                *resp.headers_mut() = resp_headers;
                return resp;
            }
        }
    }

    let host_lc = host.to_lowercase();
    let is_vk_android_video = host_lc.contains("okcdn.ru")
        || host_lc.contains("vkuservideo")
        || host_lc.contains("vkvideo")
        || target.contains("srcAg=VK_ANDROID")
        || target.contains("srcAg=GECKO");
    let ua = if is_vk_android_video {
        VK_ANDROID_VIDEO_USER_AGENT
    } else {
        PROXY_USER_AGENT
    };
    let mut req = state.client.get(parsed.clone()).header(header::USER_AGENT, ua);
    if !is_vk_android_video
        && (host_lc.contains("vkuseraudio")
            || host_lc.contains("userapi.com")
            || host_lc.contains("vk-cdn.net")
            || host_lc.contains("vkuser.net")
            || host_lc.contains("mycdn.me"))
    {
        req = req
            .header("Referer", "https://vk.com/")
            .header("Origin", "https://vk.com");
    }
    if let Some(range) = req_headers.get(header::RANGE) {
        if let Ok(r) = range.to_str() {
            req = req.header("Range", r);
        }
    }

    let upstream = match req.send().await {
        Ok(r) => r,
        Err(e) => return cors_error(StatusCode::BAD_GATEWAY, &format!("Upstream error: {e}")),
    };

    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type_str = upstream
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();

    let final_url_str = upstream.url().as_str();
    let is_manifest = is_hls_url(target)
        || is_hls_url(final_url_str)
        || content_type_str.contains("mpegurl")
        || content_type_str.contains("m3u8");

    if is_manifest && status.is_success() {
        let final_url = upstream.url().to_string();
        let Ok(text) = upstream.text().await else {
            return cors_error(StatusCode::BAD_GATEWAY, "Failed reading manifest");
        };
        let rewritten = rewrite_m3u8_manifest(&text, &final_url, &state.base_url);
        let mut resp = Response::new(Body::from(rewritten));
        *resp.status_mut() = StatusCode::OK;
        resp.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/vnd.apple.mpegurl"),
        );
        add_cors_headers(resp.headers_mut());
        return resp;
    }

    if is_cover_req && status.is_success() {
        let upstream_ct = upstream.headers().get(header::CONTENT_TYPE).cloned();
        let bytes = match upstream.bytes().await {
            Ok(b) => b,
            Err(e) => return cors_error(StatusCode::BAD_GATEWAY, &format!("Image read error: {e}")),
        };
        if let Some(cache_path) = cover_cache_path {
            if !bytes.is_empty() && bytes.len() <= 5 * 1024 * 1024 {
                let to_write = bytes.clone();
                tokio::spawn(async move {
                    let mut nonce = [0u8; 6];
                    rand::thread_rng().fill_bytes(&mut nonce);
                    let tmp_path = cache_path
                        .with_file_name(format!(
                            "{}.{}.tmp",
                            cache_path
                                .file_stem()
                                .and_then(|s| s.to_str())
                                .unwrap_or("cover"),
                            hex::encode(nonce)
                        ));
                    if tokio::fs::write(&tmp_path, &to_write).await.is_ok()
                        && tokio::fs::rename(&tmp_path, &cache_path).await.is_err()
                    {
                        let _ = tokio::fs::remove_file(&tmp_path).await;
                    }
                });
            }
        }
        let mut resp_headers = HeaderMap::new();
        let ct = upstream_ct
            .filter(|v| v.to_str().map(|s| s.starts_with("image/")).unwrap_or(false))
            .unwrap_or_else(|| HeaderValue::from_static(detect_image_mime(&bytes)));
        resp_headers.insert(header::CONTENT_TYPE, ct);
        if let Ok(len_val) = HeaderValue::from_str(&bytes.len().to_string()) {
            resp_headers.insert(header::CONTENT_LENGTH, len_val);
        }
        resp_headers.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
        resp_headers.insert(
            header::HeaderName::from_static("x-vexa-cache"),
            HeaderValue::from_static("MISS"),
        );
        add_cors_headers(&mut resp_headers);
        let mut resp = Response::new(Body::from(bytes));
        *resp.status_mut() = StatusCode::OK;
        *resp.headers_mut() = resp_headers;
        return resp;
    }

    let mut resp_headers = HeaderMap::new();
    for key in [
        header::CONTENT_TYPE,
        header::CONTENT_LENGTH,
        header::CONTENT_RANGE,
        header::ACCEPT_RANGES,
        header::CACHE_CONTROL,
    ] {
        if let Some(v) = upstream.headers().get(&key) {
            resp_headers.insert(key, v.clone());
        }
    }
    add_cors_headers(&mut resp_headers);

    let stream = upstream
        .bytes_stream()
        .map(|res| res.map_err(std::io::Error::other));
    let mut resp = Response::new(Body::from_stream(stream));
    *resp.status_mut() = status;
    *resp.headers_mut() = resp_headers;
    resp
}

pub fn run_proxy_self_test() -> bool {
    let manifest = "#EXTM3U\n\
#EXT-X-VERSION:3\n\
#EXT-X-KEY:METHOD=AES-128,URI=\"key.pub?id=1\"\n\
#EXTINF:6.0,\n\
seg-001.ts\n\
#EXTINF:4.0,\n\
sub/list.m3u8\n";
    let rewritten = rewrite_m3u8_manifest(
        manifest,
        "https://cdn.vkuseraudio.net/audio/index.m3u8?s=1",
        "http://127.0.0.1:45555/abc",
    );
    rewritten.contains("http://127.0.0.1:45555/abc/proxy/seg?url=https%3A%2F%2Fcdn.vkuseraudio.net%2Faudio%2Fkey.pub%3Fid%3D1")
        && rewritten.contains("http://127.0.0.1:45555/abc/proxy/seg?url=https%3A%2F%2Fcdn.vkuseraudio.net%2Faudio%2Fseg-001.ts")
        && rewritten.contains("http://127.0.0.1:45555/abc/proxy/sub.m3u8?url=https%3A%2F%2Fcdn.vkuseraudio.net%2Faudio%2Fsub%2Flist.m3u8")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cover_cache_helpers_work() {
        let k1 = cover_cache_key("https://example.com/a.jpg");
        let k2 = cover_cache_key("https://example.com/a.jpg");
        let k3 = cover_cache_key("https://example.com/b.jpg");
        assert_eq!(k1, k2);
        assert_ne!(k1, k3);
        assert_eq!(k1.len(), 32);
        assert_eq!(detect_image_mime(&[0xFF, 0xD8, 0xFF, 0xE0]), "image/jpeg");
        assert_eq!(
            detect_image_mime(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
            "image/png"
        );
        assert_eq!(detect_image_mime(b"RIFF\x00\x00\x00\x00WEBP"), "image/webp");
    }

    #[test]
    fn proxy_manifest_rewriter_works() {
        assert!(run_proxy_self_test());
    }

    #[test]
    fn range_parser_works() {
        assert_eq!(parse_range_header("bytes=0-99", 1000), Some((0, 99)));
        assert_eq!(parse_range_header("bytes=500-", 1000), Some((500, 999)));
        assert_eq!(parse_range_header("bytes=-100", 1000), Some((900, 999)));
        assert_eq!(parse_range_header("bytes=1000-1005", 1000), None);
    }

    #[test]
    fn public_upstream_host_and_unwrap_work() {
        assert!(!is_public_upstream_host(&Url::parse("http://127.0.0.1:8080/x").unwrap()));
        assert!(!is_public_upstream_host(&Url::parse("https://192.168.1.10/x").unwrap()));
        assert!(!is_public_upstream_host(&Url::parse("https://10.0.0.1/x").unwrap()));
        assert!(!is_public_upstream_host(&Url::parse("https://localhost/x").unwrap()));
        assert!(!is_public_upstream_host(&Url::parse("https://[::1]/x").unwrap()));
        assert!(!is_public_upstream_host(&Url::parse("file:///etc/passwd").unwrap()));
        assert!(is_public_upstream_host(&Url::parse("https://avatars.mds.yandex.net/get-music-content/1/2/m200x200").unwrap()));
        assert!(is_public_upstream_host(&Url::parse("https://cdn.vkuseraudio.net/audio/index.m3u8").unwrap()));
        let wrapped = "http://127.0.0.1:45555/tok/proxy/stream.m3u8?url=https%3A%2F%2Fcdn.vkuseraudio.net%2Fa.m3u8%3Fx%3D1";
        assert_eq!(
            unwrap_proxy_url(wrapped),
            Some("https://cdn.vkuseraudio.net/a.m3u8?x=1".to_string())
        );
        assert_eq!(unwrap_proxy_url("https://cdn.vkuseraudio.net/a.m3u8"), None);
    }
}
