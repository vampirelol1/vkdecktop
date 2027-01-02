use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordRpcSettings {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub client_id: String,
    #[serde(default = "default_true")]
    pub show_timestamps: bool,
    #[serde(default = "default_true")]
    pub show_cover_art: bool,
    #[serde(default)]
    pub show_when_paused: bool,
}

impl Default for DiscordRpcSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            client_id: String::new(),
            show_timestamps: true,
            show_cover_art: true,
            show_when_paused: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DiscordRpcSettingsPatch {
    pub enabled: Option<bool>,
    pub client_id: Option<String>,
    pub show_timestamps: Option<bool>,
    pub show_cover_art: Option<bool>,
    pub show_when_paused: Option<bool>,
}

fn default_zero_opt() -> Option<f64> {
    Some(0.0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EqSettings {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_eq_preset")]
    pub preset: String,
    #[serde(default = "default_eq_gains")]
    pub gains: Vec<f64>,
    #[serde(default = "default_zero_opt", skip_serializing_if = "Option::is_none")]
    pub preamp: Option<f64>,
    #[serde(default = "default_zero_opt", skip_serializing_if = "Option::is_none")]
    pub bass_boost: Option<f64>,
    #[serde(default = "default_surround", skip_serializing_if = "Option::is_none")]
    pub surround: Option<String>,
}

impl Default for EqSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            preset: default_eq_preset(),
            gains: default_eq_gains(),
            preamp: Some(0.0),
            bass_boost: Some(0.0),
            surround: default_surround(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EqSettingsPatch {
    pub enabled: Option<bool>,
    pub preset: Option<String>,
    pub gains: Option<Vec<f64>>,
    pub preamp: Option<f64>,
    pub bass_boost: Option<f64>,
    pub surround: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_theme")]
    pub active_theme: String,
    #[serde(default = "default_accent")]
    pub accent_color: String,
    #[serde(default)]
    pub custom_css: String,
    #[serde(default)]
    pub sidebar_collapsed: bool,
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
    #[serde(default)]
    pub global_media_keys: bool,
    #[serde(default = "default_volume")]
    pub volume: f64,
    #[serde(default)]
    pub downloads_dir: String,
    #[serde(default = "default_true")]
    pub visualizer: bool,
    #[serde(default = "default_visualizer_mode")]
    pub visualizer_mode: String,
    #[serde(default = "default_true")]
    pub auto_wave: bool,
    #[serde(default = "default_true")]
    pub dynamic_accent: bool,
    #[serde(default)]
    pub crossfade_sec: f64,
    #[serde(default)]
    pub compact_mode: bool,
    #[serde(default)]
    pub reduced_effects: bool,
    #[serde(default)]
    pub normalize_volume: bool,
    #[serde(default)]
    pub autostart: bool,
    #[serde(default)]
    pub start_minimized: bool,
    #[serde(default)]
    pub broadcast_status: bool,
    #[serde(default = "default_lyrics_size")]
    pub lyrics_size: String,
    #[serde(default = "default_lyrics_align")]
    pub lyrics_align: String,
    #[serde(default = "default_focus_layout")]
    pub focus_layout: String,
    #[serde(default = "default_true")]
    pub cinema_beat_glow: bool,
    #[serde(default = "default_true")]
    pub autoplay_similar: bool,
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
    #[serde(default = "default_player_bar_style")]
    pub player_bar_style: String,
    #[serde(default)]
    pub capsule_dark: bool,
    #[serde(default = "default_true")]
    pub garland: bool,
    #[serde(default = "default_auto_theme_mode")]
    pub auto_theme_mode: String,
    #[serde(default = "default_auto_theme_light")]
    pub auto_theme_light: String,
    #[serde(default = "default_auto_theme_dark")]
    pub auto_theme_dark: String,
    #[serde(default = "default_auto_theme_day_hour")]
    pub auto_theme_day_hour: u8,
    #[serde(default = "default_auto_theme_night_hour")]
    pub auto_theme_night_hour: u8,
    #[serde(default)]
    pub equalizer: EqSettings,
    #[serde(default)]
    pub discord_rpc: DiscordRpcSettings,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            active_theme: default_theme(),
            accent_color: default_accent(),
            custom_css: String::new(),
            sidebar_collapsed: false,
            minimize_to_tray: true,
            global_media_keys: false,
            volume: default_volume(),
            downloads_dir: String::new(),
            visualizer: true,
            visualizer_mode: default_visualizer_mode(),
            auto_wave: true,
            dynamic_accent: true,
            crossfade_sec: 0.0,
            compact_mode: false,
            reduced_effects: false,
            normalize_volume: false,
            autostart: false,
            start_minimized: false,
            broadcast_status: false,
            lyrics_size: default_lyrics_size(),
            lyrics_align: default_lyrics_align(),
            focus_layout: default_focus_layout(),
            cinema_beat_glow: true,
            autoplay_similar: true,
            auto_check_updates: true,
            player_bar_style: default_player_bar_style(),
            capsule_dark: false,
            garland: true,
            auto_theme_mode: default_auto_theme_mode(),
            auto_theme_light: default_auto_theme_light(),
            auto_theme_dark: default_auto_theme_dark(),
            auto_theme_day_hour: default_auto_theme_day_hour(),
            auto_theme_night_hour: default_auto_theme_night_hour(),
            equalizer: EqSettings::default(),
            discord_rpc: DiscordRpcSettings::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    pub active_theme: Option<String>,
    pub accent_color: Option<String>,
    pub custom_css: Option<String>,
    pub sidebar_collapsed: Option<bool>,
    pub minimize_to_tray: Option<bool>,
    pub global_media_keys: Option<bool>,
    pub volume: Option<f64>,
    pub downloads_dir: Option<String>,
    pub visualizer: Option<bool>,
    pub visualizer_mode: Option<String>,
    pub auto_wave: Option<bool>,
    pub dynamic_accent: Option<bool>,
    pub crossfade_sec: Option<f64>,
    pub compact_mode: Option<bool>,
    pub reduced_effects: Option<bool>,
    pub normalize_volume: Option<bool>,
    pub autostart: Option<bool>,
    pub start_minimized: Option<bool>,
    pub broadcast_status: Option<bool>,
    pub lyrics_size: Option<String>,
    pub lyrics_align: Option<String>,
    pub focus_layout: Option<String>,
    pub cinema_beat_glow: Option<bool>,
    pub autoplay_similar: Option<bool>,
    pub auto_check_updates: Option<bool>,
    pub player_bar_style: Option<String>,
    pub capsule_dark: Option<bool>,
    pub garland: Option<bool>,
    pub auto_theme_mode: Option<String>,
    pub auto_theme_light: Option<String>,
    pub auto_theme_dark: Option<String>,
    pub auto_theme_day_hour: Option<u8>,
    pub auto_theme_night_hour: Option<u8>,
    pub equalizer: Option<EqSettingsPatch>,
    pub discord_rpc: Option<DiscordRpcSettingsPatch>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VkUser {
    pub id: i64,
    pub name: String,
    pub avatar_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthState {
    pub authenticated: bool,
    pub loading: bool,
    pub user: Option<VkUser>,
    pub profile: String,
}

impl Default for AuthState {
    fn default() -> Self {
        Self {
            authenticated: false,
            loading: false,
            user: None,
            profile: "kate".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct QrSession {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_hash: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub qr_data_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrPollResult {
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth: Option<AuthState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code_length: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
    pub profile: String,
    pub code: Option<String>,
    pub captcha_sid: Option<String>,
    pub captcha_key: Option<String>,
    pub force_sms: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LoginResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth: Option<AuthState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub need2fa: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub validation_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub phone_mask: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub validation_sid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub need_captcha: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub captcha_sid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub captcha_img: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub need_token_fallback: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VkArtistRef {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VkArtistSummary {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub name: String,
    pub photo_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkRecomsArtistsResult {
    pub suggested: Vec<VkArtistSummary>,
    pub followed: Vec<VkArtistSummary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VkAlbumRef {
    pub id: i64,
    pub owner_id: i64,
    pub access_key: String,
    pub title: String,
    pub cover_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VkTrack {
    pub key: String,
    pub owner_id: i64,
    pub audio_id: i64,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    pub artist: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artists: Option<Vec<VkArtistRef>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album: Option<VkAlbumRef>,
    pub duration: f64,
    pub cover_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumb_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub date: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub year: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub genre_id: Option<i64>,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub access_key: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lyrics_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lyrics_url: Option<String>,
    pub is_replaced: bool,
    pub is_restricted: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_in_library: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_size_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_radio: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_explicit: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VkPlaylist {
    pub key: String,
    pub owner_id: i64,
    pub playlist_id: i64,
    pub access_hash: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    pub author_name: String,
    pub cover_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumb_url: Option<String>,
    pub total_count: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub main_color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub can_edit: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub year: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub album_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_explicit: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plays: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_following: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub genres: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VkAlbumGenreQuery {
    pub key: String,
    pub owner_id: i64,
    pub album_id: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CreatePlaylistResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub playlist: Option<VkPlaylist>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkArtistBanner {
    pub id: i64,
    pub title: String,
    pub text: String,
    pub image_url: String,
    pub action_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkArtistOfficialLink {
    pub title: String,
    pub subtitle: String,
    pub url: String,
    pub photo_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkArtistSimilar {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
    pub name: String,
    pub photo_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkMiniAppUrlResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fallback_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkSearchCollectionsResult {
    pub albums: Vec<VkPlaylist>,
    pub playlists: Vec<VkPlaylist>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VkArtistProfile {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub domain: Option<String>,
    pub name: String,
    pub photo_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub banner_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bio: Option<String>,
    #[serde(default)]
    pub is_followed: bool,
    #[serde(default)]
    pub can_follow: bool,
    #[serde(default)]
    pub banners: Vec<VkArtistBanner>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub popular_section_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub releases_section_id: Option<String>,
    #[serde(default)]
    pub featured_releases: Vec<VkPlaylist>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub featured_section_id: Option<String>,
    #[serde(default)]
    pub in_playlists: Vec<VkPlaylist>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub in_playlists_section_id: Option<String>,
    #[serde(default)]
    pub official_links: Vec<VkArtistOfficialLink>,
    #[serde(default)]
    pub videos: Vec<VkVideoClip>,
    #[serde(default)]
    pub similar_artists: Vec<VkArtistSimilar>,
    pub tracks: Vec<VkTrack>,
    pub albums: Vec<VkPlaylist>,
    pub related_artists: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkSectionResult {
    pub tracks: Vec<VkTrack>,
    pub playlists: Vec<VkPlaylist>,
    pub next_offset: i64,
    pub has_more: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedAudio {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_hls: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cover_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lyrics_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_replaced: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DownloadResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SimpleOpResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportFilesResult {
    pub ok: bool,
    pub imported: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReportResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BackupExportResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BackupImportResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub json: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncedLyricWord {
    pub begin: u64,
    pub end: u64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncedLyricLine {
    pub begin: u64,
    pub end: u64,
    pub line: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub words: Vec<SyncedLyricWord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VkVideoClip {
    pub id: String,
    pub owner_id: i64,
    pub title: String,
    pub duration: u64,
    pub views: u64,
    pub thumbnail_url: String,
    pub video_url: String,
    pub is_hls: bool,
    pub quality: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VkVideoSearchResult {
    pub clips: Vec<VkVideoClip>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkLyricsResult {
    pub lines: Option<Vec<String>>,
    pub timestamps: Vec<SyncedLyricLine>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualOverride {
    pub key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artist: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cover_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackState {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub cover_url: String,
    pub duration: f64,
    pub current_time: f64,
    pub is_playing: bool,
    pub is_replaced: Option<bool>,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeInfo {
    pub id: String,
    pub name: String,
    pub description: String,
    pub built_in: bool,
    pub preview_colors: [String; 3],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub css: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordStatus {
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

impl Default for DiscordStatus {
    fn default() -> Self {
        Self {
            state: "disabled".to_string(),
            username: None,
            error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FckCensorSettings {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub mark_replaced: bool,
    #[serde(default = "default_true")]
    pub name_match: bool,
    #[serde(default = "default_true")]
    pub insert_tracks: bool,
    #[serde(default)]
    pub lite: bool,
    #[serde(default)]
    pub yandex_token: String,
    #[serde(default = "default_fck_list_url")]
    pub list_url: String,
    #[serde(default = "default_refresh_hours")]
    pub refresh_hours: u32,
}

impl Default for FckCensorSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            mark_replaced: true,
            name_match: true,
            insert_tracks: true,
            lite: false,
            yandex_token: String::new(),
            list_url: default_fck_list_url(),
            refresh_hours: default_refresh_hours(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FckCensorSettingsPatch {
    pub enabled: Option<bool>,
    pub mark_replaced: Option<bool>,
    pub name_match: Option<bool>,
    pub insert_tracks: Option<bool>,
    pub lite: Option<bool>,
    pub yandex_token: Option<String>,
    pub list_url: Option<String>,
    pub refresh_hours: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FckCensorState {
    pub installed: bool,
    pub version: String,
    pub ready: bool,
    pub settings: FckCensorSettings,
    pub remote_meta: Option<Value>,
    pub yandex_meta: Option<Value>,
    pub overrides_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkCatalogSectionMeta {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VkCatalogRecommendedPlaylist {
    pub playlist: VkPlaylist,
    pub percentage: f64,
    pub percentage_title: String,
    pub color: String,
    pub cover_url: String,
    pub owner_name: String,
    pub owner_photo: String,
    pub tracks: Vec<VkTrack>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkCatalogBlock {
    pub id: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub section_id: Option<String>,
    pub data_type: String,
    pub layout: String,
    pub tracks: Vec<VkTrack>,
    pub playlists: Vec<VkPlaylist>,
    pub recommended_playlists: Vec<VkCatalogRecommendedPlaylist>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkCatalogSubmix {
    pub title: String,
    pub mix_id: String,
    pub entity_id: String,
    pub image_url: String,
    pub style: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkCatalogResult {
    pub sections: Vec<VkCatalogSectionMeta>,
    pub active_section_id: String,
    #[serde(default)]
    pub submixes: Vec<VkCatalogSubmix>,
    pub blocks: Vec<VkCatalogBlock>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkMixOption {
    pub id: String,
    pub title: String,
    pub selected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkMixCategory {
    pub id: String,
    pub title: String,
    #[serde(rename = "type")]
    pub cat_type: String,
    pub options: Vec<VkMixOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VkMixSettingsResult {
    pub title: String,
    pub categories: Vec<VkMixCategory>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WaveConfig {
    #[serde(default)]
    pub mood: String,
    #[serde(default)]
    pub familiarity: String,
    #[serde(default)]
    pub language: String,
    pub genre: Option<String>,
    pub seed_artist: Option<String>,
    pub seed_track_key: Option<String>,
    pub label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyConfig {
    pub base_url: String,
}

fn default_true() -> bool {
    true
}
fn default_player_bar_style() -> String {
    "classic".to_string()
}
fn default_auto_theme_mode() -> String {
    "off".to_string()
}
fn default_auto_theme_light() -> String {
    "vkx-light".to_string()
}
fn default_auto_theme_dark() -> String {
    "vkx-dark".to_string()
}
fn default_auto_theme_day_hour() -> u8 {
    7
}
fn default_auto_theme_night_hour() -> u8 {
    21
}
fn default_theme() -> String {
    "vkx-dark".to_string()
}
fn default_accent() -> String {
    "#3f8ae0".to_string()
}
fn default_volume() -> f64 {
    0.85
}
fn default_visualizer_mode() -> String {
    "bars".to_string()
}
fn default_lyrics_size() -> String {
    "normal".to_string()
}
fn default_lyrics_align() -> String {
    "left".to_string()
}
fn default_focus_layout() -> String {
    "classic".to_string()
}
fn default_eq_preset() -> String {
    "flat".to_string()
}
fn default_eq_gains() -> Vec<f64> {
    vec![0.0; 10]
}
fn default_surround() -> Option<String> {
    Some("off".to_string())
}
fn default_fck_list_url() -> String {
    "https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json"
        .to_string()
}
fn default_refresh_hours() -> u32 {
    6
}
