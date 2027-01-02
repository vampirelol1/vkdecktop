#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod discord_rpc;
mod downloader;
mod fckcensor;
mod fckcensor_matcher;
mod media_keys;
mod media_proxy;
mod settings;
mod themes;
mod thumbar;
mod tray;
mod types;
mod vk_api;
mod window_state;

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_opener::OpenerExt;

use crate::discord_rpc::DiscordRpcManager;
use crate::fckcensor::FckCensorRuntime;
use crate::fckcensor_matcher::FckCensorMatcher;
use crate::media_keys::MediaKeysManager;
use crate::media_proxy::MediaProxy;
use crate::settings::SettingsStore;
use crate::tray::TrayManager;
use crate::types::{
    AppSettings, AuthState, BackupExportResult, BackupImportResult, CreatePlaylistResult,
    DiscordStatus, DownloadResult, FckCensorSettingsPatch, FckCensorState, ImportFilesResult,
    LoginRequest, LoginResult, ManualOverride, ProxyConfig, QrPollResult, QrSession, ReportResult,
    ResolvedAudio, SettingsPatch, SimpleOpResult, ThemeInfo, TrackState, VkArtistProfile,
    VkArtistSummary, VkCatalogResult, VkLyricsResult, VkMiniAppUrlResult, VkMixSettingsResult,
    VkRecomsArtistsResult, VkSearchCollectionsResult, VkSectionResult, VkTrack, VkVideoSearchResult, WaveConfig,
};
use crate::vk_api::VkApiClient;
use crate::window_state::WindowStateManager;

struct AppState {
    settings: Arc<SettingsStore>,
    fck: Arc<FckCensorRuntime>,
    vk: Arc<VkApiClient>,
    discord: Arc<DiscordRpcManager>,
    tray: Arc<TrayManager>,
    thumbar: Arc<thumbar::ThumbarManager>,
    media_keys: Arc<MediaKeysManager>,
    window_state: Arc<WindowStateManager>,
    proxy: MediaProxy,
    user_themes_dir: PathBuf,
    bundled_themes_dir: Option<PathBuf>,
    is_quitting: Arc<AtomicBool>,
}

fn file_path_to_string(fp: FilePath) -> Option<String> {
    fp.into_path().ok().map(|p| p.to_string_lossy().to_string())
}

// --- Window controls ---
#[tauri::command]
fn window_minimize(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.minimize();
    }
}

#[tauri::command]
fn window_maximize(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        if w.is_maximized().unwrap_or(false) {
            let _ = w.unmaximize();
        } else {
            let _ = w.maximize();
        }
    }
}

#[tauri::command]
fn window_close(app: AppHandle, state: State<'_, AppState>) {
    if let Some(w) = app.get_webview_window("main") {
        if state.settings.get().minimize_to_tray && !state.is_quitting.load(Ordering::SeqCst) {
            state.window_state.save_from_window(&w);
            let _ = w.hide();
        } else {
            state.is_quitting.store(true, Ordering::SeqCst);
            state.window_state.save_from_window(&w);
            state.discord.shutdown();
            app.exit(0);
        }
    }
}

#[tauri::command]
fn window_is_maximized(app: AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.is_maximized().ok())
        .unwrap_or(false)
}

#[tauri::command]
fn window_is_always_on_top(app: AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.is_always_on_top().ok())
        .unwrap_or(false)
}

#[tauri::command]
fn window_set_always_on_top(app: AppHandle, flag: bool) -> bool {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_always_on_top(flag);
        return w.is_always_on_top().unwrap_or(false);
    }
    false
}

#[tauri::command]
fn window_set_mini_mode(app: AppHandle, state: State<'_, AppState>, enabled: bool) -> bool {
    if let Some(w) = app.get_webview_window("main") {
        return state.window_state.set_mini_mode(&w, enabled);
    }
    false
}

#[tauri::command]
fn get_proxy_config(state: State<'_, AppState>) -> ProxyConfig {
    ProxyConfig {
        base_url: state.proxy.base_url().to_string(),
    }
}

// --- Native Auth ---
#[tauri::command]
fn auth_get(state: State<'_, AppState>) -> AuthState {
    state.vk.get_auth_state()
}

#[tauri::command]
async fn auth_qr_start(state: State<'_, AppState>) -> Result<QrSession, String> {
    Ok(state.vk.qr_start().await)
}

#[tauri::command]
async fn auth_qr_poll(state: State<'_, AppState>, auth_hash: String) -> Result<QrPollResult, String> {
    Ok(state.vk.qr_poll(&auth_hash).await)
}

#[tauri::command]
async fn auth_qr_verify(
    state: State<'_, AppState>,
    auth_hash: String,
    code: String,
) -> Result<QrPollResult, String> {
    Ok(state.vk.qr_verify_code(&auth_hash, &code).await)
}

#[tauri::command]
async fn auth_login_password(
    state: State<'_, AppState>,
    req: LoginRequest,
) -> Result<LoginResult, String> {
    Ok(state.vk.login_with_password(req).await)
}

#[tauri::command]
async fn auth_login_token(
    state: State<'_, AppState>,
    token_or_url: String,
    profile: String,
) -> Result<LoginResult, String> {
    Ok(state.vk.login_with_token(&token_or_url, &profile).await)
}

#[tauri::command]
fn auth_open_oauth_browser(app: AppHandle, state: State<'_, AppState>, profile: String) {
    let url = state.vk.oauth_authorize_url(&profile);
    let _ = app.opener().open_url(url, None::<&str>);
}

#[tauri::command]
fn auth_logout(state: State<'_, AppState>) -> AuthState {
    state.vk.logout()
}

// --- VK Audio API ---
#[tauri::command]
async fn vk_my_tracks(state: State<'_, AppState>, offset: Option<i64>) -> Result<VkSectionResult, String> {
    Ok(state.vk.get_my_tracks(offset.unwrap_or(0)).await)
}

#[tauri::command]
async fn vk_playlists(state: State<'_, AppState>) -> Result<VkSectionResult, String> {
    Ok(state.vk.get_playlists().await)
}

#[tauri::command]
async fn vk_playlist_tracks(
    state: State<'_, AppState>,
    owner_id: i64,
    playlist_id: i64,
    access_hash: String,
    offset: Option<i64>,
) -> Result<VkSectionResult, String> {
    Ok(state
        .vk
        .get_playlist_tracks(owner_id, playlist_id, &access_hash, offset.unwrap_or(0))
        .await)
}

#[tauri::command]
async fn vk_search(
    state: State<'_, AppState>,
    query: String,
    offset: Option<i64>,
) -> Result<VkSectionResult, String> {
    Ok(state.vk.search(&query, offset.unwrap_or(0)).await)
}

#[tauri::command]
async fn vk_search_lyrics(
    state: State<'_, AppState>,
    query: String,
    offset: Option<i64>,
) -> Result<VkSectionResult, String> {
    Ok(state.vk.search_by_lyrics(&query, offset.unwrap_or(0)).await)
}

#[tauri::command]
async fn vk_recoms_artists(
    state: State<'_, AppState>,
) -> Result<VkRecomsArtistsResult, String> {
    Ok(state.vk.get_recommendation_artists().await)
}

#[tauri::command]
async fn vk_recoms(state: State<'_, AppState>, offset: Option<i64>) -> Result<VkSectionResult, String> {
    Ok(state.vk.get_recommendations(offset.unwrap_or(0)).await)
}

#[tauri::command]
async fn vk_popular(state: State<'_, AppState>, offset: Option<i64>) -> Result<VkSectionResult, String> {
    Ok(state.vk.get_popular(offset.unwrap_or(0)).await)
}

#[tauri::command]
async fn vk_artist_profile(
    state: State<'_, AppState>,
    name: String,
    artist_id: Option<String>,
) -> Result<VkArtistProfile, String> {
    Ok(state.vk.get_artist_profile(&name, artist_id.as_deref()).await)
}

#[tauri::command]
async fn vk_follow_artist(
    state: State<'_, AppState>,
    artist_id: String,
    follow: bool,
) -> Result<SimpleOpResult, String> {
    match state.vk.follow_artist(&artist_id, follow).await {
        Ok(()) => Ok(SimpleOpResult {
            ok: true,
            audio_id: None,
            error: None,
        }),
        Err(e) => Ok(SimpleOpResult {
            ok: false,
            audio_id: None,
            error: Some(e),
        }),
    }
}

#[tauri::command]
async fn vk_mini_app_url(
    state: State<'_, AppState>,
    app_id: i64,
    hash: Option<String>,
) -> Result<VkMiniAppUrlResult, String> {
    Ok(state.vk.get_mini_app_url(app_id, hash.as_deref()).await)
}

#[tauri::command]
async fn vk_search_collections(
    state: State<'_, AppState>,
    query: String,
    offset: Option<i64>,
) -> Result<VkSearchCollectionsResult, String> {
    Ok(state.vk.search_collections(&query, offset.unwrap_or(0)).await)
}

#[tauri::command]
fn open_external_url(app: AppHandle, url: String) {
    let trimmed = url.trim();
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        let _ = app.opener().open_url(trimmed, None::<&str>);
    }
}

#[tauri::command]
async fn vk_resolve_album_genres(
    state: State<'_, AppState>,
    albums: Vec<crate::types::VkAlbumGenreQuery>,
) -> Result<std::collections::HashMap<String, Vec<String>>, String> {
    Ok(state.vk.resolve_album_genres(&albums).await)
}

#[tauri::command]
async fn open_in_app_webview(
    app: AppHandle,
    url: String,
    title: Option<String>,
) -> Result<(), String> {
    let trimmed = url.trim();
    let parsed = tauri::Url::parse(trimmed).map_err(|e| format!("Некорректный URL: {e}"))?;
    if parsed.scheme() != "https" {
        return Err("Разрешены только HTTPS-ссылки".to_string());
    }
    let host = parsed
        .host_str()
        .unwrap_or("")
        .to_ascii_lowercase();
    let is_blocked_local = host.is_empty()
        || host == "localhost"
        || host == "127.0.0.1"
        || host == "::1"
        || host == "[::1]"
        || host == "0.0.0.0"
        || host.ends_with(".local");
    if is_blocked_local {
        return Err(format!("Недопустимый локальный адрес: {host}"));
    }

    let win_title = title
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "VK Музыка".to_string());

    let mut label = "vk-miniapp".to_string();
    if let Some(existing) = app.get_webview_window("vk-miniapp") {
        if existing.navigate(parsed.clone()).is_ok() {
            let _ = existing.set_title(&win_title);
            let _ = existing.unminimize();
            let _ = existing.show();
            let _ = existing.set_focus();
            return Ok(());
        }
        let _ = existing.close();
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        label = format!("vk-miniapp-{ts}");
    }

    tauri::WebviewWindowBuilder::new(
        &app,
        &label,
        tauri::WebviewUrl::External(parsed),
    )
    .title(&win_title)
    .inner_size(460.0, 820.0)
    .resizable(true)
    .center()
    .build()
    .map_err(|e| format!("Не удалось открыть окно: {e}"))?;
    Ok(())
}

#[tauri::command]
async fn vk_similar_tracks(
    state: State<'_, AppState>,
    target_audio_key: String,
) -> Result<VkSectionResult, String> {
    Ok(state.vk.get_similar_tracks(&target_audio_key).await)
}

#[tauri::command]
async fn vk_wave_tracks(
    state: State<'_, AppState>,
    config: WaveConfig,
    exclude_keys: Option<Vec<String>>,
) -> Result<VkSectionResult, String> {
    Ok(state
        .vk
        .get_wave_tracks(&config, exclude_keys.as_deref().unwrap_or(&[]))
        .await)
}

#[tauri::command]
async fn vk_catalog(
    state: State<'_, AppState>,
    section_id: Option<String>,
) -> Result<VkCatalogResult, String> {
    Ok(state.vk.get_catalog(section_id.as_deref()).await)
}

#[tauri::command]
async fn vk_stream_mix_settings(state: State<'_, AppState>) -> Result<VkMixSettingsResult, String> {
    Ok(state.vk.get_stream_mix_settings().await)
}

#[tauri::command]
async fn vk_stream_mix_audios(
    state: State<'_, AppState>,
    settings: Option<std::collections::HashMap<String, Vec<String>>>,
    count: Option<usize>,
    mix_id: Option<String>,
    entity_id: Option<String>,
    exclude_keys: Option<Vec<String>>,
) -> Result<VkSectionResult, String> {
    Ok(state
        .vk
        .get_stream_mix_audios(
            settings,
            count.unwrap_or(18),
            mix_id.as_deref(),
            entity_id.as_deref(),
            exclude_keys.as_deref().unwrap_or(&[]),
        )
        .await)
}

#[tauri::command]
async fn vk_resolve_audio(
    state: State<'_, AppState>,
    track: VkTrack,
    force_refresh: Option<bool>,
) -> Result<ResolvedAudio, String> {
    Ok(state.vk.resolve_audio(&track, force_refresh.unwrap_or(false)).await)
}

#[tauri::command]
async fn vk_lyrics(state: State<'_, AppState>, track: VkTrack) -> Result<VkLyricsResult, String> {
    let fck_res = state
        .fck
        .fetch_lyrics(
            &track.title,
            &track.artist,
            track.duration,
            track.lyrics_url.as_deref(),
        )
        .await;
    if fck_res
        .lines
        .as_ref()
        .map(|l| !l.is_empty())
        .unwrap_or(false)
    {
        return Ok(fck_res);
    }
    Ok(state.vk.get_vk_lyrics(track.lyrics_id).await)
}

#[tauri::command]
async fn vk_add_track(state: State<'_, AppState>, track: VkTrack) -> Result<SimpleOpResult, String> {
    match state.vk.add_track(&track).await {
        Ok(audio_id) => Ok(SimpleOpResult { ok: true, audio_id, error: None }),
        Err(e) => Ok(SimpleOpResult { ok: false, audio_id: None, error: Some(e) }),
    }
}

#[tauri::command]
async fn vk_delete_track(state: State<'_, AppState>, track: VkTrack) -> Result<SimpleOpResult, String> {
    match state.vk.delete_track(&track).await {
        Ok(()) => Ok(SimpleOpResult { ok: true, audio_id: None, error: None }),
        Err(e) => Ok(SimpleOpResult { ok: false, audio_id: None, error: Some(e) }),
    }
}

#[tauri::command]
async fn vk_add_to_playlist(
    state: State<'_, AppState>,
    playlist_id: i64,
    owner_id: i64,
    track: VkTrack,
) -> Result<SimpleOpResult, String> {
    match state.vk.add_to_playlist(playlist_id, owner_id, &track).await {
        Ok(()) => Ok(SimpleOpResult { ok: true, audio_id: None, error: None }),
        Err(e) => Ok(SimpleOpResult { ok: false, audio_id: None, error: Some(e) }),
    }
}

#[tauri::command]
async fn vk_create_playlist(
    state: State<'_, AppState>,
    title: String,
    track: Option<VkTrack>,
) -> Result<CreatePlaylistResult, String> {
    match state.vk.create_playlist(&title, track.as_ref()).await {
        Ok(playlist) => Ok(CreatePlaylistResult {
            ok: true,
            playlist: Some(playlist),
            error: None,
        }),
        Err(e) => Ok(CreatePlaylistResult {
            ok: false,
            playlist: None,
            error: Some(e),
        }),
    }
}

#[tauri::command]
async fn vk_follow_playlist(
    state: State<'_, AppState>,
    owner_id: i64,
    playlist_id: i64,
    access_key: String,
) -> Result<SimpleOpResult, String> {
    match state
        .vk
        .follow_playlist(owner_id, playlist_id, &access_key)
        .await
    {
        Ok(()) => Ok(SimpleOpResult { ok: true, audio_id: None, error: None }),
        Err(e) => Ok(SimpleOpResult { ok: false, audio_id: None, error: Some(e) }),
    }
}

#[tauri::command]
async fn vk_delete_playlist(
    state: State<'_, AppState>,
    owner_id: i64,
    playlist_id: i64,
) -> Result<SimpleOpResult, String> {
    match state.vk.delete_playlist(owner_id, playlist_id).await {
        Ok(()) => Ok(SimpleOpResult { ok: true, audio_id: None, error: None }),
        Err(e) => Ok(SimpleOpResult { ok: false, audio_id: None, error: Some(e) }),
    }
}

#[tauri::command]
async fn vk_search_artists(
    state: State<'_, AppState>,
    query: String,
    count: Option<usize>,
) -> Result<Vec<VkArtistSummary>, String> {
    Ok(state.vk.search_artists(&query, count.unwrap_or(10)).await)
}

#[tauri::command]
async fn vk_search_music_video(
    state: State<'_, AppState>,
    artist: String,
    title: String,
    duration: u64,
) -> Result<VkVideoSearchResult, String> {
    let mut res = state.vk.search_music_video(&artist, &title, duration).await;
    for clip in &mut res.clips {
        clip.video_url = state.proxy.resolve_media_url(&clip.video_url);
        if !clip.thumbnail_url.is_empty()
            && (clip.thumbnail_url.starts_with("http://") || clip.thumbnail_url.starts_with("https://"))
        {
            clip.thumbnail_url = state.proxy.proxy_url(&clip.thumbnail_url, false);
        }
    }
    Ok(res)
}

#[tauri::command]
async fn pick_local_video(app: AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    let picked = tokio::task::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("Выберите видеофайл (MP4 / WebM / MOV / MKV)")
            .add_filter("Видео", &["mp4", "webm", "mov", "mkv"])
            .blocking_pick_file()
    })
    .await
    .ok()
    .flatten();
    let Some(fp) = picked else {
        return Ok(None);
    };
    Ok(file_path_to_string(fp).map(|p| state.proxy.local_url(&p)))
}

#[tauri::command]
async fn vk_translate_lyrics(
    lines: Vec<String>,
    target_lang: Option<String>,
) -> Result<Vec<String>, String> {
    if lines.is_empty() {
        return Ok(Vec::new());
    }
    let tl = target_lang
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        .unwrap_or_else(|| "ru".to_string());

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let mut out = vec![String::new(); lines.len()];
    // Collect indices that have translatable non-Cyrillic letters
    let mut pending_indices: Vec<usize> = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let has_latin = trimmed.chars().any(|c| c.is_ascii_alphabetic());
        let has_cyrillic = trimmed.chars().any(|c| ('\u{0400}'..='\u{04FF}').contains(&c));
        // Translate foreign lines (skip lines that are already predominantly Cyrillic unless mostly English)
        let alpha_count = trimmed.chars().filter(|c| c.is_alphabetic()).count().max(1);
        let cyr_count = trimmed
            .chars()
            .filter(|c| ('\u{0400}'..='\u{04FF}').contains(c))
            .count();
        if (has_latin && cyr_count * 2 < alpha_count) || (!has_cyrillic && trimmed.chars().any(|c| c.is_alphabetic())) {
            pending_indices.push(i);
        }
    }

    // Batch into chunks <= 1200 chars separated by newlines
    let mut pos = 0;
    while pos < pending_indices.len() {
        let mut batch_idx: Vec<usize> = Vec::new();
        let mut batch_text = String::new();
        while pos < pending_indices.len() {
            let idx = pending_indices[pos];
            let l = lines[idx].trim();
            if !batch_idx.is_empty() && batch_text.len() + l.len() + 1 > 1200 {
                break;
            }
            if !batch_text.is_empty() {
                batch_text.push('\n');
            }
            batch_text.push_str(l);
            batch_idx.push(idx);
            pos += 1;
        }
        if batch_idx.is_empty() {
            break;
        }
        let url = format!(
            "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl={tl}&dt=t&q={}",
            urlencoding::encode(&batch_text)
        );
        let Ok(resp) = client.get(&url).send().await else {
            continue;
        };
        let Ok(json) = resp.json::<serde_json::Value>().await else {
            continue;
        };
        let mut joined = String::new();
        if let Some(segs) = json.get(0).and_then(|v| v.as_array()) {
            for seg in segs {
                if let Some(part) = seg.get(0).and_then(|v| v.as_str()) {
                    joined.push_str(part);
                }
            }
        }
        let parts: Vec<&str> = joined.split('\n').collect();
        if parts.len() == batch_idx.len() {
            for (k, &orig_idx) in batch_idx.iter().enumerate() {
                let tr = parts[k].trim();
                if !tr.is_empty() && tr.to_lowercase() != lines[orig_idx].trim().to_lowercase() {
                    out[orig_idx] = tr.to_string();
                }
            }
        } else {
            // Fallback per-line if server merged/split newlines
            for &orig_idx in &batch_idx {
                let l = lines[orig_idx].trim();
                let u = format!(
                    "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl={tl}&dt=t&q={}",
                    urlencoding::encode(l)
                );
                if let Ok(r) = client.get(&u).send().await {
                    if let Ok(j) = r.json::<serde_json::Value>().await {
                        let mut s = String::new();
                        if let Some(segs) = j.get(0).and_then(|v| v.as_array()) {
                            for seg in segs {
                                if let Some(part) = seg.get(0).and_then(|v| v.as_str()) {
                                    s.push_str(part);
                                }
                            }
                        }
                        let tr = s.trim();
                        if !tr.is_empty() && tr.to_lowercase() != l.to_lowercase() {
                            out[orig_idx] = tr.to_string();
                        }
                    }
                }
            }
        }
    }

    Ok(out)
}

#[tauri::command]
async fn vk_set_broadcast(
    state: State<'_, AppState>,
    audio_key: Option<String>,
) -> Result<SimpleOpResult, String> {
    match state.vk.set_broadcast(audio_key.as_deref()).await {
        Ok(()) => Ok(SimpleOpResult { ok: true, audio_id: None, error: None }),
        Err(e) => Ok(SimpleOpResult { ok: false, audio_id: None, error: Some(e) }),
    }
}

// --- Offline Downloads ---
#[tauri::command]
async fn downloads_save(state: State<'_, AppState>, track: VkTrack) -> Result<DownloadResult, String> {
    let resolved = state.vk.resolve_raw_audio(&track, false).await;
    let Some(raw_url) = resolved.url.filter(|_| resolved.ok) else {
        return Ok(DownloadResult {
            ok: false,
            file_path: None,
            error: Some(
                resolved
                    .error
                    .unwrap_or_else(|| "Не удалось получить ссылку на аудио".to_string()),
            ),
        });
    };
    let mut enriched = track;
    if let Some(t) = resolved.title {
        enriched.title = t;
    }
    if let Some(a) = resolved.artist {
        enriched.artist = a;
    }
    if let Some(c) = resolved.cover_url {
        enriched.cover_url = c;
    }
    enriched.is_replaced = resolved.is_replaced.unwrap_or(false) || enriched.is_replaced;
    let dir = state.settings.get().downloads_dir;
    Ok(downloader::download_track_to_disk(&enriched, &raw_url, &dir).await)
}

#[tauri::command]
fn downloads_list(state: State<'_, AppState>) -> Vec<VkTrack> {
    let dir = state.settings.get().downloads_dir;
    let proxy = state.proxy.clone();
    downloader::list_downloaded_tracks(|p| proxy.local_url(p), &dir)
}

#[tauri::command]
fn downloads_delete(file_path: String) -> bool {
    downloader::delete_downloaded_track(&file_path)
}

#[tauri::command]
fn downloads_open_folder(app: AppHandle, state: State<'_, AppState>) {
    let dir = downloader::get_default_downloads_dir(&state.settings.get().downloads_dir);
    let _ = app
        .opener()
        .open_path(dir.to_string_lossy().to_string(), None::<&str>);
}

#[tauri::command]
fn downloads_import_files(state: State<'_, AppState>, file_paths: Vec<String>) -> ImportFilesResult {
    let dir = state.settings.get().downloads_dir;
    downloader::import_local_audio_files(&file_paths, &dir)
}

// --- Media / Tray / Discord sync ---
#[tauri::command]
fn media_report_state(app: AppHandle, state: State<'_, AppState>, track: Option<TrackState>) {
    let is_playing = track.as_ref().map(|t| t.is_playing).unwrap_or(false);
    state.tray.update_track(track.as_ref());
    state.thumbar.update_playing(&app, is_playing);
    state.discord.update_track(track);
}

// --- FckCensor ---
#[tauri::command]
fn fck_get_state(state: State<'_, AppState>) -> FckCensorState {
    state.fck.get_sync_state()
}

#[tauri::command]
fn fck_update_settings(state: State<'_, AppState>, patch: FckCensorSettingsPatch) -> FckCensorState {
    state.fck.update_settings(patch)
}

#[tauri::command]
async fn fck_refresh_db(state: State<'_, AppState>) -> Result<SimpleOpResult, String> {
    match state.fck.refresh_database().await {
        Ok(()) => Ok(SimpleOpResult { ok: true, audio_id: None, error: None }),
        Err(e) => Ok(SimpleOpResult { ok: false, audio_id: None, error: Some(e) }),
    }
}

#[tauri::command]
async fn fck_build_report(app: AppHandle, state: State<'_, AppState>) -> Result<ReportResult, String> {
    let text = state.fck.build_report();
    let default_name = format!(
        "fckcensor-vk-report-{}.txt",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    );
    let app_clone = app.clone();
    let picked = tokio::task::spawn_blocking(move || {
        app_clone
            .dialog()
            .file()
            .set_title("Сохранить отчёт FckCensor VK")
            .set_file_name(&default_name)
            .add_filter("Text Files", &["txt"])
            .blocking_save_file()
    })
    .await
    .ok()
    .flatten();

    let mut file_path = None;
    if let Some(fp) = picked {
        if let Some(path_str) = file_path_to_string(fp) {
            if fs::write(&path_str, &text).is_ok() {
                file_path = Some(path_str);
            }
        }
    }
    Ok(ReportResult {
        ok: true,
        text: Some(text),
        file_path,
        error: None,
    })
}

#[tauri::command]
fn fck_list_overrides(state: State<'_, AppState>) -> Vec<ManualOverride> {
    state.fck.list_manual_overrides()
}

#[tauri::command]
fn fck_save_override(state: State<'_, AppState>, entry: ManualOverride) -> Vec<ManualOverride> {
    state.fck.save_manual_override(entry)
}

#[tauri::command]
fn fck_delete_override(state: State<'_, AppState>, key: String) -> Vec<ManualOverride> {
    state.fck.delete_manual_override(&key)
}

// --- Dialogs ---
#[tauri::command]
async fn dialog_pick_audio(app: AppHandle) -> Option<String> {
    let picked = tokio::task::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("Выберите аудиофайл для подмены")
            .add_filter("Аудио", &["mp3", "m4a", "flac", "ogg", "wav", "opus", "aac"])
            .blocking_pick_file()
    })
    .await
    .ok()
    .flatten()?;
    file_path_to_string(picked)
}

#[tauri::command]
async fn dialog_pick_folder(app: AppHandle) -> Option<String> {
    let picked = tokio::task::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("Выберите папку для скачанных треков")
            .blocking_pick_folder()
    })
    .await
    .ok()
    .flatten()?;
    file_path_to_string(picked)
}

// --- Settings & Themes ---
#[tauri::command]
fn settings_get(state: State<'_, AppState>) -> AppSettings {
    state.settings.get()
}

#[cfg(windows)]
fn apply_windows_autostart(enabled: bool, start_minimized: bool) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    if enabled {
        let Ok(exe) = std::env::current_exe() else {
            return;
        };
        let exe_str = exe.to_string_lossy();
        let value = if start_minimized {
            format!("\"{exe_str}\" --minimized")
        } else {
            format!("\"{exe_str}\"")
        };
        let _ = std::process::Command::new("reg")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["add", RUN_KEY, "/v", "Vexa", "/t", "REG_SZ", "/d", &value, "/f"])
            .status();
    } else {
        let _ = std::process::Command::new("reg")
            .creation_flags(CREATE_NO_WINDOW)
            .args(["delete", RUN_KEY, "/v", "Vexa", "/f"])
            .status();
    }
}

#[cfg(not(windows))]
fn apply_windows_autostart(_enabled: bool, _start_minimized: bool) {}

#[tauri::command]
fn settings_update(app: AppHandle, state: State<'_, AppState>, patch: SettingsPatch) -> AppSettings {
    let (prev, next) = state.settings.update(patch);
    let _ = app.emit("settings:changed", &next);
    if next.autostart != prev.autostart || next.start_minimized != prev.start_minimized {
        apply_windows_autostart(next.autostart, next.start_minimized);
    }
    state.media_keys.set_enabled(&app, next.global_media_keys);
    state.discord.apply_settings(next.discord_rpc.clone());
    next
}

#[tauri::command]
fn themes_list(state: State<'_, AppState>) -> Vec<ThemeInfo> {
    themes::list_themes(
        &state.user_themes_dir,
        state.bundled_themes_dir.as_deref(),
    )
}

#[tauri::command]
fn themes_open_folder(app: AppHandle, state: State<'_, AppState>) {
    let _ = fs::create_dir_all(&state.user_themes_dir);
    let _ = app.opener().open_path(
        state.user_themes_dir.to_string_lossy().to_string(),
        None::<&str>,
    );
}

// --- Discord ---
#[tauri::command]
fn discord_get_status(state: State<'_, AppState>) -> DiscordStatus {
    state.discord.get_status()
}

#[tauri::command]
fn discord_reconnect(state: State<'_, AppState>) -> DiscordStatus {
    state.discord.reconnect();
    state.discord.get_status()
}

// --- Backup ---
#[tauri::command]
async fn backup_export(app: AppHandle, json: String) -> BackupExportResult {
    let picked = tokio::task::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("Сохранить резервную копию Vexa")
            .set_file_name("vexa-backup.json")
            .add_filter("JSON Backup", &["json"])
            .blocking_save_file()
    })
    .await
    .ok()
    .flatten();

    let Some(fp) = picked else {
        return BackupExportResult {
            ok: false,
            file_path: None,
            error: None,
        };
    };
    let Some(path_str) = file_path_to_string(fp) else {
        return BackupExportResult {
            ok: false,
            file_path: None,
            error: Some("Некорректный путь файла".to_string()),
        };
    };
    match fs::write(&path_str, json) {
        Ok(()) => BackupExportResult {
            ok: true,
            file_path: Some(path_str),
            error: None,
        },
        Err(e) => BackupExportResult {
            ok: false,
            file_path: None,
            error: Some(e.to_string()),
        },
    }
}

#[tauri::command]
async fn backup_import(app: AppHandle) -> BackupImportResult {
    let picked = tokio::task::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("Выберите резервную копию Vexa (.json)")
            .add_filter("JSON Backup", &["json"])
            .blocking_pick_file()
    })
    .await
    .ok()
    .flatten();

    let Some(fp) = picked else {
        return BackupImportResult {
            ok: false,
            json: None,
            error: None,
        };
    };
    let Some(path_str) = file_path_to_string(fp) else {
        return BackupImportResult {
            ok: false,
            json: None,
            error: Some("Некорректный путь файла".to_string()),
        };
    };
    match fs::read_to_string(&path_str) {
        Ok(json) => BackupImportResult {
            ok: true,
            json: Some(json),
            error: None,
        },
        Err(e) => BackupImportResult {
            ok: false,
            json: None,
            error: Some(e.to_string()),
        },
    }
}

#[cfg(windows)]
fn attach_parent_console() {
    extern "system" {
        fn AttachConsole(dw_process_id: u32) -> i32;
    }
    const ATTACH_PARENT_PROCESS: u32 = u32::MAX;
    unsafe {
        let _ = AttachConsole(ATTACH_PARENT_PROCESS);
    }
}

fn main() {
    let is_smoke_test = std::env::args().any(|a| a == "--smoke-test");
    #[cfg(windows)]
    if is_smoke_test {
        attach_parent_console();
    }

    let mut builder = tauri::Builder::default();
    if !is_smoke_test {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }));
    }

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(move |app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let proxy = tauri::async_runtime::block_on(MediaProxy::start(Some(
                app_data_dir.join("cover_cache"),
            )))
            .expect("failed to start media proxy");
            let proxy_clone = proxy.clone();
            let handle = app.handle().clone();
            settings::migrate_from_electron_if_needed(&app_data_dir);

            let resource_dir = app.path().resource_dir().ok();
            let exe_dir = std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.to_path_buf()));

            let bundled_themes_dir = resource_dir
                .as_ref()
                .map(|r| r.join("themes"))
                .filter(|p| p.exists())
                .or_else(|| exe_dir.as_ref().map(|d| d.join("themes")).filter(|p| p.exists()));

            let effective_res_dir = resource_dir
                .clone()
                .filter(|r| r.join("extensions/fckcensor-vk/manifest.json").exists())
                .or_else(|| {
                    exe_dir
                        .clone()
                        .filter(|d| d.join("extensions/fckcensor-vk/manifest.json").exists())
                });

            let user_themes_dir = app_data_dir.join("themes");
            let _ = fs::create_dir_all(&user_themes_dir);

            let settings_store = Arc::new(SettingsStore::new(&app_data_dir));
            let initial_settings = settings_store.get();

            let matcher = Arc::new(FckCensorMatcher::new());
            let fck = Arc::new(FckCensorRuntime::new(
                &app_data_dir,
                effective_res_dir.as_deref(),
                Arc::clone(&matcher),
            ));
            let fck_handle = handle.clone();
            fck.set_state_listener(move |st| {
                let _ = fck_handle.emit("fck:state-changed", st);
            });

            let vk = Arc::new(VkApiClient::new(
                &app_data_dir,
                Arc::clone(&matcher),
                Arc::clone(&fck),
                proxy_clone.clone(),
            ));
            let auth_handle = handle.clone();
            vk.set_auth_listener(move |auth| {
                let _ = auth_handle.emit("auth:changed", auth);
            });

            let discord_handle = handle.clone();
            let discord = Arc::new(DiscordRpcManager::new(
                initial_settings.discord_rpc.clone(),
                move |st| {
                    let _ = discord_handle.emit("discord:status-changed", st);
                },
            ));

            let is_quitting = Arc::new(AtomicBool::new(false));
            let tray = Arc::new(TrayManager::new());
            let thumbar = Arc::new(thumbar::ThumbarManager::new());
            if !is_smoke_test {
                let _ = tray.init(&handle, Arc::clone(&is_quitting));
            }

            let media_keys = Arc::new(MediaKeysManager::new());
            if !is_smoke_test {
                media_keys.set_enabled(&handle, initial_settings.global_media_keys);
            }

            let window_state = Arc::new(WindowStateManager::new(&app_data_dir));

            if let Some(win) = app.get_webview_window("main") {
                if !is_smoke_test {
                    thumbar.init(&handle, &win);
                    window_state.restore_to_window(&win);
                    let launch_hidden = std::env::args().any(|a| a == "--minimized")
                        || (initial_settings.start_minimized
                            && std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_err());
                    if !launch_hidden {
                        let _ = win.show();
                    }
                }

                let ws_ev = Arc::clone(&window_state);
                let settings_ev = Arc::clone(&settings_store);
                let quitting_ev = Arc::clone(&is_quitting);
                let discord_ev = Arc::clone(&discord);
                let win_ev = win.clone();
                let handle_ev = handle.clone();

                win.on_window_event(move |event| match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        if !is_smoke_test
                            && settings_ev.get().minimize_to_tray
                            && !quitting_ev.load(Ordering::SeqCst)
                        {
                            api.prevent_close();
                            let _ = win_ev.hide();
                        } else {
                            quitting_ev.store(true, Ordering::SeqCst);
                            ws_ev.save_from_window(&win_ev);
                            discord_ev.shutdown();
                        }
                    }
                    WindowEvent::Resized(_) => {
                        ws_ev.save_from_window(&win_ev);
                        let is_max = win_ev.is_maximized().unwrap_or(false);
                        let _ = handle_ev.emit("window:maximized-changed", is_max);
                    }
                    WindowEvent::Moved(_) => {
                        ws_ev.save_from_window(&win_ev);
                    }
                    _ => {}
                });
            }

            let app_state = AppState {
                settings: settings_store,
                fck: Arc::clone(&fck),
                vk,
                discord,
                tray,
                thumbar,
                media_keys,
                window_state,
                proxy: proxy_clone.clone(),
                user_themes_dir: user_themes_dir.clone(),
                bundled_themes_dir: bundled_themes_dir.clone(),
                is_quitting,
            };
            app.manage(app_state);

            if is_smoke_test {
                let matcher_ok = fckcensor_matcher::run_self_test();
                let demux_ok = downloader::run_demux_self_test();
                let lrc_ok = fckcensor::run_lrc_self_test();
                let proxy_ok = media_proxy::run_proxy_self_test();
                let themes_list = themes::list_themes(&user_themes_dir, bundled_themes_dir.as_deref());
                let fck_state = fck.get_sync_state();
                let summary = serde_json::json!({
                    "smoke": true,
                    "engine": "tauri-v2-rust",
                    "zeroWebsiteMode": true,
                    "matcherOk": matcher_ok,
                    "demuxOk": demux_ok,
                    "lrcOk": lrc_ok,
                    "proxyOk": proxy_ok,
                    "fckInstalled": fck_state.installed,
                    "fckVersion": fck_state.version,
                    "themesCount": themes_list.len(),
                    "activeTheme": initial_settings.active_theme,
                });
                println!("{summary}");
                if matcher_ok && demux_ok && lrc_ok && proxy_ok && fck_state.installed && themes_list.len() >= 5 {
                    println!("SMOKE_TEST_OK");
                    std::process::exit(0);
                } else {
                    eprintln!("SMOKE_TEST_FAIL");
                    std::process::exit(1);
                }
            }

            if fck.needs_background_refresh() {
                let fck_bg = Arc::clone(&fck);
                tauri::async_runtime::spawn(async move {
                    let _ = fck_bg.refresh_database().await;
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            window_minimize,
            window_maximize,
            window_close,
            window_is_maximized,
            window_is_always_on_top,
            window_set_always_on_top,
            window_set_mini_mode,
            get_proxy_config,
            auth_get,
            auth_qr_start,
            auth_qr_poll,
            auth_qr_verify,
            auth_login_password,
            auth_login_token,
            auth_open_oauth_browser,
            auth_logout,
            vk_my_tracks,
            vk_playlists,
            vk_playlist_tracks,
            vk_search,
            vk_search_lyrics,
            vk_recoms_artists,
            vk_recoms,
            vk_popular,
            vk_artist_profile,
            vk_follow_artist,
            vk_mini_app_url,
            vk_search_collections,
            open_external_url,
            open_in_app_webview,
            vk_resolve_album_genres,
            vk_similar_tracks,
            vk_wave_tracks,
            vk_catalog,
            vk_stream_mix_settings,
            vk_stream_mix_audios,
            vk_resolve_audio,
            vk_lyrics,
            vk_add_track,
            vk_delete_track,
            vk_add_to_playlist,
            vk_create_playlist,
            vk_follow_playlist,
            vk_delete_playlist,
            vk_search_artists,
            vk_search_music_video,
            pick_local_video,
            vk_translate_lyrics,
            vk_set_broadcast,
            downloads_save,
            downloads_list,
            downloads_delete,
            downloads_open_folder,
            downloads_import_files,
            media_report_state,
            fck_get_state,
            fck_update_settings,
            fck_refresh_db,
            fck_build_report,
            fck_list_overrides,
            fck_save_override,
            fck_delete_override,
            dialog_pick_audio,
            dialog_pick_folder,
            settings_get,
            settings_update,
            themes_list,
            themes_open_folder,
            discord_get_status,
            discord_reconnect,
            backup_export,
            backup_import,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
