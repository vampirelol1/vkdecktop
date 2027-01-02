use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use qrcode::render::svg;
use qrcode::QrCode;
use rand::seq::SliceRandom;
use rand::RngCore;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::fckcensor::FckCensorRuntime;
use crate::fckcensor_matcher::FckCensorMatcher;
use crate::media_proxy::{is_hls_url, MediaProxy};
use crate::types::{
    AuthState, LoginRequest, LoginResult, QrPollResult, QrSession, ResolvedAudio, VkAlbumRef,
    VkArtistBanner, VkArtistOfficialLink, VkArtistProfile, VkArtistRef, VkArtistSimilar,
    VkCatalogBlock, VkCatalogRecommendedPlaylist, VkCatalogResult, VkCatalogSectionMeta,
    VkCatalogSubmix, VkLyricsResult, VkMiniAppUrlResult, VkMixCategory, VkMixOption,
    VkMixSettingsResult, VkPlaylist, VkSearchCollectionsResult, VkSectionResult, VkTrack, VkUser,
    VkVideoClip, WaveConfig,
};

const QR_USER_AGENT: &str =
    "VKAndroidApp/8.48-19344 (Android 13; SDK 33; arm64-v8a; Pixel 7; ru; 2400x1080)";
const MODERN_VK_USER_AGENT: &str =
    "VKAndroidApp/8.99-23423 (Android 13; SDK 33; arm64-v8a; Pixel 7; ru; 2400x1080)";
const API_HOST: &str = "api.vk.ru";
const OAUTH_HOST: &str = "oauth.vk.ru";
const LOGIN_HOST: &str = "login.vk.ru";
const API_VERSION: &str = "5.131";

struct ClientProfile {
    client_id: &'static str,
    client_secret: &'static str,
    user_agent: &'static str,
}

fn client_profile(key: &str) -> ClientProfile {
    if key == "vk_android" {
        ClientProfile {
            client_id: "2274003",
            client_secret: "hHbZxrka2uZ6jB1inYsH",
            user_agent: "VKAndroidApp/5.52-4543 (Android 5.1.1; SDK 22; x86; unknown Android SDK built for x86; en; 320x240)",
        }
    } else {
        ClientProfile {
            client_id: "2685278",
            client_secret: "hHbZxrka2uZ6jB1inYsH",
            user_agent: "KateMobileAndroid/56 lite-460 (Android 4.4.2; SDK 19; x86; unknown Android SDK built for x86; en)",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedAuth {
    access_token: String,
    user_id: i64,
    profile: String,
    user: VkUser,
}

#[derive(Clone)]
struct QrSessData {
    anon_token: String,
    device_id: String,
    #[allow(dead_code)]
    auth_code: String,
    #[allow(dead_code)]
    auth_id: String,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn pick_largest_photo(obj: Option<&Value>) -> String {
    let Some(map) = obj.and_then(|v| v.as_object()) else {
        return String::new();
    };
    for key in [
        "photo_1200",
        "photo_600",
        "photo_300",
        "photo_270",
        "photo_200",
        "photo_135",
        "photo_100",
        "photo_68",
    ] {
        if let Some(val) = map.get(key).and_then(|v| v.as_str()) {
            if val.starts_with("http://") || val.starts_with("https://") {
                return val.to_string();
            }
        }
    }
    String::new()
}

fn pick_thumb_photo(obj: Option<&Value>) -> Option<String> {
    let map = obj.and_then(|v| v.as_object())?;
    for key in ["photo_300", "photo_270", "photo_200", "photo_135", "photo_100", "photo_68"] {
        if let Some(val) = map.get(key).and_then(|v| v.as_str()) {
            if val.starts_with("http://") || val.starts_with("https://") {
                return Some(val.to_string());
            }
        }
    }
    None
}

fn unix_ts_to_year(ts: i64) -> Option<i64> {
    if ts <= 0 {
        return None;
    }
    let days = ts.div_euclid(86_400);
    // Civil date algorithm (Howard Hinnant)
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + i64::from(m <= 2);
    if (1950..=2100).contains(&year) {
        Some(year)
    } else {
        None
    }
}

pub fn extract_token_from_input(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Ok(re) = Regex::new(r"(?i)access_token=([^&\s#]+)") {
        if let Some(caps) = re.captures(trimmed) {
            return urlencoding::decode(&caps[1])
                .map(|s| s.into_owned())
                .unwrap_or_else(|_| caps[1].to_string());
        }
    }
    trimmed
        .trim_matches(|c: char| c == '"' || c == '\'' || c.is_whitespace())
        .to_string()
}

type AuthChangeCallback = Arc<dyn Fn(AuthState) + Send + Sync>;

pub struct VkApiClient {
    auth_path: PathBuf,
    saved: RwLock<Option<SavedAuth>>,
    qr_sessions: RwLock<HashMap<String, QrSessData>>,
    client: reqwest::Client,
    matcher: Arc<FckCensorMatcher>,
    fck_runtime: Arc<FckCensorRuntime>,
    proxy: MediaProxy,
    on_auth_change: RwLock<Option<AuthChangeCallback>>,
}

impl VkApiClient {
    pub fn new(
        app_data_dir: &Path,
        matcher: Arc<FckCensorMatcher>,
        fck_runtime: Arc<FckCensorRuntime>,
        proxy: MediaProxy,
    ) -> Self {
        let auth_path = app_data_dir.join("vk-auth.json");
        let saved = fs::read_to_string(&auth_path)
            .ok()
            .and_then(|s| serde_json::from_str::<SavedAuth>(&s).ok())
            .filter(|a| !a.access_token.is_empty() && a.user_id > 0);
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .pool_max_idle_per_host(12)
            .pool_idle_timeout(std::time::Duration::from_secs(60))
            .build()
            .unwrap_or_default();

        Self {
            auth_path,
            saved: RwLock::new(saved),
            qr_sessions: RwLock::new(HashMap::new()),
            client,
            matcher,
            fck_runtime,
            proxy,
            on_auth_change: RwLock::new(None),
        }
    }

    pub fn set_auth_listener<F>(&self, cb: F)
    where
        F: Fn(AuthState) + Send + Sync + 'static,
    {
        if let Ok(mut g) = self.on_auth_change.write() {
            *g = Some(Arc::new(cb));
        }
    }

    fn emit_auth(&self, auth: AuthState) {
        let cb = self.on_auth_change.read().ok().and_then(|g| g.clone());
        if let Some(f) = cb {
            f(auth);
        }
    }

    pub fn oauth_authorize_url(&self, profile: &str) -> String {
        let p = client_profile(profile);
        format!(
            "https://{OAUTH_HOST}/authorize?client_id={}&scope=audio,offline&redirect_uri=https://{OAUTH_HOST}/blank.html&display=page&response_type=token&revoke=1",
            p.client_id
        )
    }

    pub fn get_auth_state(&self) -> AuthState {
        match self.saved.read().ok().and_then(|g| g.clone()) {
            Some(s) => AuthState {
                authenticated: true,
                loading: false,
                user: Some(s.user),
                profile: s.profile,
            },
            None => AuthState::default(),
        }
    }

    fn save_auth(&self, auth: SavedAuth) -> AuthState {
        if let Some(parent) = self.auth_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(&auth) {
            let _ = fs::write(&self.auth_path, json);
        }
        if let Ok(mut g) = self.saved.write() {
            *g = Some(auth);
        }
        let st = self.get_auth_state();
        self.emit_auth(st.clone());
        st
    }

    pub fn logout(&self) -> AuthState {
        let prev_profile = self
            .saved
            .read()
            .ok()
            .and_then(|g| g.as_ref().map(|s| s.profile.clone()))
            .unwrap_or_else(|| "kate".to_string());
        if let Ok(mut g) = self.saved.write() {
            *g = None;
        }
        let _ = fs::remove_file(&self.auth_path);
        let st = AuthState {
            authenticated: false,
            loading: false,
            user: None,
            profile: prev_profile,
        };
        self.emit_auth(st.clone());
        st
    }

    async fn fetch_user_profile(&self, token: &str, profile: &str) -> Result<VkUser, String> {
        let p = client_profile(profile);
        let url = format!("https://{API_HOST}/method/users.get");
        let resp = self
            .client
            .post(&url)
            .header("User-Agent", p.user_agent)
            .form(&[
                ("fields", "photo_100,photo_200"),
                ("access_token", token),
                ("v", API_VERSION),
            ])
            .send()
            .await
            .map_err(|e| format!("Network error: {e}"))?;
        let data: Value = resp.json().await.map_err(|e| format!("JSON error: {e}"))?;
        if let Some(err) = data.get("error") {
            let msg = err
                .get("error_msg")
                .and_then(|v| v.as_str())
                .unwrap_or("VK API Error");
            return Err(msg.to_string());
        }
        let u = data
            .get("response")
            .and_then(|v| v.as_array())
            .and_then(|a| a.first())
            .ok_or_else(|| "Не удалось получить профиль пользователя VK".to_string())?;
        let id = u
            .get("id")
            .and_then(|v| v.as_i64())
            .ok_or_else(|| "Некорректный ID пользователя".to_string())?;
        let first = u.get("first_name").and_then(|v| v.as_str()).unwrap_or("");
        let last = u.get("last_name").and_then(|v| v.as_str()).unwrap_or("");
        let name = format!("{first} {last}").trim().to_string();
        let avatar_url = u
            .get("photo_200")
            .or_else(|| u.get("photo_100"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        Ok(VkUser {
            id,
            name: if name.is_empty() { format!("VK ID {id}") } else { name },
            avatar_url,
        })
    }

    pub async fn qr_start(&self) -> QrSession {
        let p = client_profile("vk_android");
        let oauth_host = OAUTH_HOST;
        let mut rnd = [0u8; 8];
        rand::thread_rng().fill_bytes(&mut rnd);
        let device_id = format!("vkx_{}", hex::encode(rnd));

        let anon_res = self
            .client
            .post(format!("https://{oauth_host}/get_anonym_token"))
            .header("User-Agent", QR_USER_AGENT)
            .form(&[
                ("client_id", p.client_id),
                ("client_secret", p.client_secret),
                ("device_id", &device_id),
                ("v", "5.199"),
            ])
            .send()
            .await;

        let anon_json: Value = match anon_res {
            Ok(r) => match r.json().await {
                Ok(v) => v,
                Err(e) => {
                    return QrSession {
                        ok: false,
                        error: Some(format!("Ошибка ответа get_anonym_token: {e}")),
                        ..Default::default()
                    }
                }
            },
            Err(e) => {
                return QrSession {
                    ok: false,
                    error: Some(e.to_string()),
                    ..Default::default()
                }
            }
        };

        let Some(anon_token) = anon_json.get("token").and_then(|v| v.as_str()).map(String::from) else {
            return QrSession {
                ok: false,
                error: Some(
                    anon_json
                        .get("error_description")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Не удалось получить сессию QR")
                        .to_string(),
                ),
                ..Default::default()
            };
        };

        let qr_res = self
            .client
            .post(format!("https://{API_HOST}/method/auth.getAuthCode"))
            .header("User-Agent", QR_USER_AGENT)
            .form(&[
                ("client_id", p.client_id),
                ("device_name", "Vexa"),
                ("auth_code_flow", "0"),
                ("access_token", &anon_token),
                ("v", "5.199"),
            ])
            .send()
            .await;

        let qr_json: Value = match qr_res {
            Ok(r) => match r.json().await {
                Ok(v) => v,
                Err(e) => {
                    return QrSession {
                        ok: false,
                        error: Some(format!("Ошибка auth.getAuthCode: {e}")),
                        ..Default::default()
                    }
                }
            },
            Err(e) => {
                return QrSession {
                    ok: false,
                    error: Some(e.to_string()),
                    ..Default::default()
                }
            }
        };

        let resp = qr_json.get("response");
        let auth_hash = resp
            .and_then(|r| r.get("auth_hash"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let auth_url = resp
            .and_then(|r| r.get("auth_url"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        if auth_hash.is_empty() || auth_url.is_empty() {
            return QrSession {
                ok: false,
                error: Some(
                    qr_json
                        .get("error")
                        .and_then(|e| e.get("error_msg"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("Не удалось создать QR-код")
                        .to_string(),
                ),
                ..Default::default()
            };
        }

        let auth_code = resp
            .and_then(|r| r.get("auth_code"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let auth_id = resp
            .and_then(|r| r.get("auth_id"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let expires_in = resp
            .and_then(|r| r.get("expires_in"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let expires_at = if expires_in > 1_000_000_000 {
            expires_in * 1000
        } else if expires_in > 0 {
            now_ms() + expires_in * 1000
        } else {
            now_ms() + 180_000
        };

        let qr_data_url = match QrCode::new(auth_url.as_bytes()) {
            Ok(code) => {
                let svg_xml = code
                    .render::<svg::Color>()
                    .min_dimensions(240, 240)
                    .dark_color(svg::Color("#0b0c12"))
                    .light_color(svg::Color("#ffffff"))
                    .quiet_zone(true)
                    .build();
                Some(format!("data:image/svg+xml;base64,{}", STANDARD.encode(svg_xml.as_bytes())))
            }
            Err(_) => None,
        };

        if let Ok(mut g) = self.qr_sessions.write() {
            g.insert(
                auth_hash.clone(),
                QrSessData {
                    anon_token,
                    device_id,
                    auth_code: auth_code.clone(),
                    auth_id: auth_id.clone(),
                },
            );
        }

        QrSession {
            ok: true,
            auth_hash: Some(auth_hash),
            auth_code: Some(auth_code),
            auth_id: Some(auth_id),
            auth_url: Some(auth_url),
            qr_data_url,
            expires_at: Some(expires_at),
            error: None,
        }
    }

    async fn try_save_qr_token(&self, candidate: &str) -> Option<QrPollResult> {
        if candidate.is_empty() {
            return None;
        }
        let user = self.fetch_user_profile(candidate, "vk_android").await.ok()?;
        let auth = self.save_auth(SavedAuth {
            access_token: candidate.to_string(),
            user_id: user.id,
            profile: "vk_android".to_string(),
            user,
        });
        Some(QrPollResult {
            status: "confirmed".to_string(),
            auth: Some(auth),
            code_length: None,
            detail: None,
            error: None,
        })
    }

    async fn exchange_silent_token(&self, silent_token: &str, uuid: &str, anon_token: &str) -> String {
        let Ok(resp) = self
            .client
            .post(format!(
                "https://{API_HOST}/method/auth.exchangeSilentAuthToken"
            ))
            .header("User-Agent", QR_USER_AGENT)
            .form(&[
                ("token", silent_token),
                ("uuid", uuid),
                ("access_token", anon_token),
                ("v", "5.199"),
            ])
            .send()
            .await
        else {
            return String::new();
        };
        let Ok(v) = resp.json::<Value>().await else {
            return String::new();
        };
        v.get("response")
            .and_then(|r| r.get("access_token"))
            .and_then(|t| t.as_str())
            .unwrap_or("")
            .to_string()
    }

    async fn finalize_qr_token(&self, resp: &Value, sess: &QrSessData) -> Option<QrPollResult> {
        let direct = [
            resp.get("access_token").and_then(|v| v.as_str()),
            resp.get("auth_info").and_then(|x| x.get("access_token")).and_then(|v| v.as_str()),
            resp.get("auth_data").and_then(|x| x.get("access_token")).and_then(|v| v.as_str()),
        ];
        for cand in direct.into_iter().flatten() {
            if let Some(saved) = self.try_save_qr_token(cand).await {
                return Some(saved);
            }
        }

        if let Some(super_tok) = resp.get("super_app_token").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            if let Some(saved) = self.try_save_qr_token(super_tok).await {
                return Some(saved);
            }
            let p = client_profile("vk_android");
            if let Ok(ex_res) = self
                .client
                .post(format!("https://{LOGIN_HOST}/?act=connect_code_auth"))
                .header("Origin", "https://id.vk.com")
                .header("Referer", "https://id.vk.com/")
                .header("User-Agent", QR_USER_AGENT)
                .form(&[
                    ("token", super_tok),
                    ("uuid", &sess.device_id),
                    ("app_id", p.client_id),
                    ("version", "1"),
                ])
                .send()
                .await
            {
                if let Ok(ex_json) = ex_res.json::<Value>().await {
                    for cand in [
                        ex_json.get("auth_info").and_then(|x| x.get("access_token")).and_then(|v| v.as_str()),
                        ex_json.get("access_token").and_then(|v| v.as_str()),
                    ]
                    .into_iter()
                    .flatten()
                    {
                        if let Some(saved) = self.try_save_qr_token(cand).await {
                            return Some(saved);
                        }
                    }
                    if let Some(st) = ex_json.get("silent_token").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                        let uuid = ex_json
                            .get("uuid")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .unwrap_or(&sess.device_id);
                        let exchanged = self.exchange_silent_token(st, uuid, &sess.anon_token).await;
                        if let Some(saved) = self.try_save_qr_token(&exchanged).await {
                            return Some(saved);
                        }
                    }
                }
            }
        }

        if let Some(st) = resp.get("silent_token").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            let uuid = resp
                .get("uuid")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&sess.device_id);
            let exchanged = self.exchange_silent_token(st, uuid, &sess.anon_token).await;
            if let Some(saved) = self.try_save_qr_token(&exchanged).await {
                return Some(saved);
            }
        }

        None
    }

    pub async fn qr_poll(&self, auth_hash: &str) -> QrPollResult {
        let Some(sess) = self.qr_sessions.read().ok().and_then(|g| g.get(auth_hash).cloned()) else {
            return QrPollResult {
                status: "expired".to_string(),
                auth: None,
                code_length: None,
                detail: None,
                error: Some("QR-код устарел".to_string()),
            };
        };

        let p = client_profile("vk_android");
        let res = self
            .client
            .post(format!("https://{API_HOST}/method/auth.checkAuthCode"))
            .header("User-Agent", QR_USER_AGENT)
            .form(&[
                ("auth_hash", auth_hash),
                ("client_id", p.client_id),
                ("access_token", &sess.anon_token),
                ("v", "5.199"),
            ])
            .send()
            .await;

        let json: Value = match res {
            Ok(r) => match r.json().await {
                Ok(v) => v,
                Err(e) => {
                    return QrPollResult {
                        status: "error".to_string(),
                        auth: None,
                        code_length: None,
                        detail: None,
                        error: Some(e.to_string()),
                    }
                }
            },
            Err(e) => {
                return QrPollResult {
                    status: "error".to_string(),
                    auth: None,
                    code_length: None,
                    detail: None,
                    error: Some(e.to_string()),
                }
            }
        };

        if let Some(err) = json.get("error") {
            let code = err.get("error_code").and_then(|v| v.as_i64()).unwrap_or(0);
            let msg = err.get("error_msg").and_then(|v| v.as_str()).map(String::from);
            // Keep session alive for transient rate-limit / server errors
            if matches!(code, 1 | 6 | 9 | 10 | 29) {
                return QrPollResult {
                    status: "waiting".to_string(),
                    auth: None,
                    code_length: None,
                    detail: None,
                    error: msg,
                };
            }
            if let Ok(mut g) = self.qr_sessions.write() {
                g.remove(auth_hash);
            }
            return QrPollResult {
                status: "expired".to_string(),
                auth: None,
                code_length: None,
                detail: None,
                error: msg,
            };
        }

        let resp = json.get("response").cloned().unwrap_or(Value::Null);
        if let Some(fin) = self.finalize_qr_token(&resp, &sess).await {
            if let Ok(mut g) = self.qr_sessions.write() {
                g.remove(auth_hash);
            }
            return fin;
        }

        let status = resp.get("status").and_then(|v| v.as_i64()).unwrap_or(-1);
        let need_code = resp.get("need_code").and_then(|v| v.as_bool()).unwrap_or(false)
            || resp.get("need_validation").and_then(|v| v.as_bool()).unwrap_or(false);

        if status == 0 {
            return QrPollResult {
                status: "waiting".to_string(),
                auth: None,
                code_length: None,
                detail: None,
                error: None,
            };
        }
        if status == 1 {
            return QrPollResult {
                status: "scanned".to_string(),
                auth: None,
                code_length: None,
                detail: Some("QR отсканирован — подтвердите вход на телефоне".to_string()),
                error: None,
            };
        }
        if status == 5 || need_code {
            return QrPollResult {
                status: "need_code".to_string(),
                auth: None,
                code_length: Some(6),
                detail: Some("Введите 6-значный код подтверждения с телефона".to_string()),
                error: None,
            };
        }
        if let Ok(mut g) = self.qr_sessions.write() {
            g.remove(auth_hash);
        }
        if status == 2 {
            if resp.get("need_password").and_then(|v| v.as_bool()).unwrap_or(false) {
                return QrPollResult {
                    status: "error".to_string(),
                    auth: None,
                    code_length: None,
                    detail: None,
                    error: Some("VK запросил пароль аккаунта после QR — войдите через вкладку «Пароль» или «Токен».".to_string()),
                };
            }
            let keys: Vec<String> = resp
                .as_object()
                .map(|m| m.keys().cloned().collect())
                .unwrap_or_default();
            return QrPollResult {
                status: "error".to_string(),
                auth: None,
                code_length: None,
                detail: None,
                error: Some(format!(
                    "VK подтвердил QR, но не выдал access_token (поля: {}). Попробуйте вкладку «Токен».",
                    if keys.is_empty() { "пусто".into() } else { keys.join(", ") }
                )),
            };
        }
        if status == 3 {
            return QrPollResult {
                status: "expired".to_string(),
                auth: None,
                code_length: None,
                detail: None,
                error: Some("Вход отклонён на телефоне".to_string()),
            };
        }

        QrPollResult {
            status: "expired".to_string(),
            auth: None,
            code_length: None,
            detail: None,
            error: Some("Время QR-кода истекло — обновите QR-код".to_string()),
        }
    }

    pub async fn qr_verify_code(&self, auth_hash: &str, raw_code: &str) -> QrPollResult {
        let Some(sess) = self.qr_sessions.read().ok().and_then(|g| g.get(auth_hash).cloned()) else {
            return QrPollResult {
                status: "expired".to_string(),
                auth: None,
                code_length: None,
                detail: None,
                error: Some("QR-сессия истекла — обновите QR-код".to_string()),
            };
        };

        let code: String = raw_code.chars().filter(|c| !c.is_whitespace()).collect();
        if code.is_empty() {
            return QrPollResult {
                status: "need_code".to_string(),
                auth: None,
                code_length: None,
                detail: None,
                error: Some("Введите 6-значный код с телефона".to_string()),
            };
        }

        let res = self
            .client
            .post(format!("https://{API_HOST}/method/auth.validateAuthCode"))
            .header("User-Agent", QR_USER_AGENT)
            .form(&[
                ("auth_hash", auth_hash),
                ("validation_code", &code),
                ("access_token", &sess.anon_token),
                ("v", "5.199"),
            ])
            .send()
            .await;

        let val_json: Value = match res {
            Ok(r) => match r.json().await {
                Ok(v) => v,
                Err(e) => {
                    return QrPollResult {
                        status: "need_code".to_string(),
                        auth: None,
                        code_length: None,
                        detail: None,
                        error: Some(e.to_string()),
                    }
                }
            },
            Err(e) => {
                return QrPollResult {
                    status: "need_code".to_string(),
                    auth: None,
                    code_length: None,
                    detail: None,
                    error: Some(e.to_string()),
                }
            }
        };

        if let Some(err) = val_json.get("error") {
            return QrPollResult {
                status: "need_code".to_string(),
                auth: None,
                code_length: None,
                detail: None,
                error: Some(
                    err.get("error_msg")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Ошибка проверки кода")
                        .to_string(),
                ),
            };
        }

        if let Some(resp) = val_json.get("response") {
            if let Some(fin) = self.finalize_qr_token(resp, &sess).await {
                if let Ok(mut g) = self.qr_sessions.write() {
                    g.remove(auth_hash);
                }
                return fin;
            }
            let val_status = resp.get("status").and_then(|v| v.as_i64()).unwrap_or(-1);
            if val_status == 1 {
                return QrPollResult {
                    status: "need_code".to_string(),
                    auth: None,
                    code_length: None,
                    detail: None,
                    error: Some("Неверный код с телефона — проверьте цифры и попробуйте ещё раз.".to_string()),
                };
            }
            if val_status == 2 {
                if let Ok(mut g) = self.qr_sessions.write() {
                    g.remove(auth_hash);
                }
                return QrPollResult {
                    status: "expired".to_string(),
                    auth: None,
                    code_length: None,
                    detail: None,
                    error: Some("Время QR-сессии истекло — нажмите «Обновить QR-код».".to_string()),
                };
            }
            if val_status == 0 {
                for _ in 0..6 {
                    tokio::time::sleep(std::time::Duration::from_millis(700)).await;
                    let poll = self.qr_poll(auth_hash).await;
                    if matches!(poll.status.as_str(), "confirmed" | "expired" | "error") {
                        return poll;
                    }
                }
                return QrPollResult {
                    status: "scanned".to_string(),
                    auth: None,
                    code_length: None,
                    detail: Some("Код принят! Завершаем вход...".to_string()),
                    error: None,
                };
            }
            return QrPollResult {
                status: "need_code".to_string(),
                auth: None,
                code_length: None,
                detail: None,
                error: Some(format!("Код не принят (статус VK: {val_status}). Попробуйте обновить QR-код.")),
            };
        }

        QrPollResult {
            status: "need_code".to_string(),
            auth: None,
            code_length: None,
            detail: None,
            error: Some("Пустой ответ от VK при проверке кода — попробуйте ещё раз.".to_string()),
        }
    }

    pub async fn login_with_password(&self, req: LoginRequest) -> LoginResult {
        let profile_key = if req.profile == "vk_android" { "vk_android" } else { "kate" };
        let p = client_profile(profile_key);
        let oauth_host = OAUTH_HOST;

        let mut params = vec![
            ("grant_type", "password".to_string()),
            ("client_id", p.client_id.to_string()),
            ("client_secret", p.client_secret.to_string()),
            ("username", req.username.trim().to_string()),
            ("password", req.password),
            ("2fa_supported", "1".to_string()),
            ("scope", "audio,offline".to_string()),
            ("v", API_VERSION.to_string()),
        ];
        if let Some(code) = req.code.filter(|s| !s.trim().is_empty()) {
            params.push(("code", code.trim().to_string()));
        }
        if let (Some(sid), Some(key)) = (req.captcha_sid, req.captcha_key) {
            params.push(("captcha_sid", sid));
            params.push(("captcha_key", key.trim().to_string()));
        }
        if req.force_sms.unwrap_or(false) {
            params.push(("force_sms", "1".to_string()));
        }

        let resp = match self
            .client
            .post(format!("https://{oauth_host}/token"))
            .header("User-Agent", p.user_agent)
            .form(&params)
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                return LoginResult {
                    ok: false,
                    need_token_fallback: Some(true),
                    error: Some(e.to_string()),
                    ..Default::default()
                }
            }
        };

        let data: Value = match resp.json().await {
            Ok(v) => v,
            Err(e) => {
                return LoginResult {
                    ok: false,
                    need_token_fallback: Some(true),
                    error: Some(e.to_string()),
                    ..Default::default()
                }
            }
        };

        if let Some(token) = data.get("access_token").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            match self.fetch_user_profile(token, profile_key).await {
                Ok(user) => {
                    let auth = self.save_auth(SavedAuth {
                        access_token: token.to_string(),
                        user_id: user.id,
                        profile: profile_key.to_string(),
                        user,
                    });
                    return LoginResult {
                        ok: true,
                        auth: Some(auth),
                        ..Default::default()
                    };
                }
                Err(e) => {
                    return LoginResult {
                        ok: false,
                        error: Some(e),
                        ..Default::default()
                    }
                }
            }
        }

        let err_code = data.get("error").and_then(|v| v.as_str()).unwrap_or("");
        let err_desc = data
            .get("error_description")
            .and_then(|v| v.as_str())
            .unwrap_or("");

        if err_code == "need_validation" {
            let validation_sid = data.get("validation_sid").and_then(|v| v.as_str()).map(String::from);
            let phone_mask = data.get("phone_mask").and_then(|v| v.as_str()).map(String::from);
            let validation_type = data
                .get("validation_type")
                .and_then(|v| v.as_str())
                .unwrap_or("2fa_app")
                .to_string();
            if req.force_sms.unwrap_or(false) {
                if let Some(ref sid) = validation_sid {
                    let _ = self
                        .client
                        .post(format!("https://{API_HOST}/method/auth.validatePhone"))
                        .header("User-Agent", p.user_agent)
                        .form(&[("sid", sid.as_str()), ("v", API_VERSION)])
                        .send()
                        .await;
                }
            }
            let msg = if validation_type == "2fa_sms" {
                match phone_mask {
                    Some(ref m) => format!("Введите код из SMS ({m})"),
                    None => "Введите код из SMS".to_string(),
                }
            } else {
                "Введите код подтверждения (2FA) из приложения или SMS".to_string()
            };
            return LoginResult {
                ok: false,
                need2fa: Some(true),
                validation_type: Some(validation_type),
                phone_mask,
                validation_sid,
                error: Some(msg),
                ..Default::default()
            };
        }

        if err_code == "need_captcha" {
            return LoginResult {
                ok: false,
                need_captcha: Some(true),
                captcha_sid: data.get("captcha_sid").map(|v| match v {
                    Value::String(s) => s.clone(),
                    _ => v.to_string(),
                }),
                captcha_img: data.get("captcha_img").and_then(|v| v.as_str()).map(String::from),
                error: Some("VK запросил проверку (капча). Введите символы с картинки.".to_string()),
                ..Default::default()
            };
        }

        LoginResult {
            ok: false,
            need_token_fallback: Some(true),
            error: Some(if err_desc.is_empty() {
                "Неверный логин или пароль. Если у вас вход через VK ID без пароля, используйте вкладку «По токену».".to_string()
            } else {
                err_desc.to_string()
            }),
            ..Default::default()
        }
    }

    pub async fn login_with_token(&self, token_or_url: &str, profile: &str) -> LoginResult {
        let token = extract_token_from_input(token_or_url);
        if token.len() < 20 {
            return LoginResult {
                ok: false,
                error: Some("Вставьте корректный access_token или полную ссылку после «Разрешить»".to_string()),
                ..Default::default()
            };
        }
        match self.fetch_user_profile(&token, profile).await {
            Ok(user) => {
                let auth = self.save_auth(SavedAuth {
                    access_token: token,
                    user_id: user.id,
                    profile: profile.to_string(),
                    user,
                });
                LoginResult {
                    ok: true,
                    auth: Some(auth),
                    ..Default::default()
                }
            }
            Err(e) => LoginResult {
                ok: false,
                error: Some(e),
                ..Default::default()
            },
        }
    }

    async fn call_method(&self, method: &str, params: &[(&str, String)]) -> Result<Value, String> {
        self.call_method_v(method, params, API_VERSION).await
    }

    async fn call_method_v(
        &self,
        method: &str,
        params: &[(&str, String)],
        api_version: &str,
    ) -> Result<Value, String> {
        let saved = self
            .saved
            .read()
            .ok()
            .and_then(|g| g.clone())
            .ok_or_else(|| "Требуется вход в VK".to_string())?;
        let p = client_profile(&saved.profile);
        let mut form: Vec<(String, String)> = params
            .iter()
            .map(|(k, v)| (k.to_string(), v.clone()))
            .collect();
        form.push(("access_token".to_string(), saved.access_token));
        form.push(("v".to_string(), api_version.to_string()));
        if !form.iter().any(|(k, _)| k == "lang") {
            form.push(("lang".to_string(), "ru".to_string()));
        }

        let ua = if api_version == "5.199" && saved.profile == "vk_android" {
            MODERN_VK_USER_AGENT
        } else {
            p.user_agent
        };
        let url = format!("https://{API_HOST}/method/{method}");
        let mut last_err = String::new();
        for attempt in 0..3 {
            let resp = self
                .client
                .post(&url)
                .header("User-Agent", ua)
                .form(&form)
                .send()
                .await
                .map_err(|e| format!("Network error: {e}"))?;
            let data: Value = resp.json().await.map_err(|e| format!("JSON error: {e}"))?;
            if let Some(err) = data.get("error") {
                let code = err.get("error_code").and_then(|v| v.as_i64()).unwrap_or(0);
                if code == 5 {
                    self.logout();
                    return Err("Сессия VK истекла — войдите снова".to_string());
                }
                if code == 6 && attempt < 2 {
                    tokio::time::sleep(std::time::Duration::from_millis(450)).await;
                    continue;
                }
                last_err = err
                    .get("error_msg")
                    .and_then(|v| v.as_str())
                    .unwrap_or("VK API Error")
                    .to_string();
                return Err(last_err);
            }
            return Ok(data.get("response").cloned().unwrap_or(Value::Null));
        }
        Err(if last_err.is_empty() {
            "VK API Error".to_string()
        } else {
            last_err
        })
    }

    fn map_track(&self, raw: &Value, is_in_library: bool) -> VkTrack {
        self.map_track_inner(raw, is_in_library, true)
    }

    fn map_track_inner(&self, raw: &Value, is_in_library: bool, wrap_proxy: bool) -> VkTrack {
        let owner_id = raw.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(0);
        let audio_id = raw.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
        let key = format!("{owner_id}_{audio_id}");
        let album_raw = raw.get("album");
        let cover_url = {
            let c1 = pick_largest_photo(album_raw.and_then(|a| a.get("thumb")));
            if !c1.is_empty() {
                c1
            } else {
                pick_largest_photo(raw.get("thumb"))
            }
        };
        let url = raw
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let restricted = raw
            .get("content_restricted")
            .and_then(|v| match v {
                Value::Bool(b) => Some(*b),
                Value::Number(n) => Some(n.as_i64().unwrap_or(0) != 0),
                _ => None,
            })
            .unwrap_or(false)
            || url.is_empty();

        let mut artists = Vec::new();
        let mut seen = HashSet::new();
        for field in ["main_artists", "featured_artists"] {
            if let Some(arr) = raw.get(field).and_then(|v| v.as_array()) {
                for a in arr {
                    let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if name.is_empty() || !seen.insert(name.to_lowercase()) {
                        continue;
                    }
                    artists.push(VkArtistRef {
                        id: a
                            .get("id")
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .map(String::from),
                        name: name.to_string(),
                    });
                }
            }
        }

        let album = album_raw.and_then(|ar| {
            let id = ar.get("id").and_then(|v| v.as_i64())?;
            let title = ar.get("title").and_then(|v| v.as_str())?.to_string();
            Some(VkAlbumRef {
                id,
                owner_id: ar.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(owner_id),
                access_key: ar
                    .get("access_key")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                title,
                cover_url: cover_url.clone(),
            })
        });

        let base = VkTrack {
            key,
            owner_id,
            audio_id,
            title: raw
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("Без названия")
                .to_string(),
            subtitle: raw
                .get("subtitle")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(String::from),
            artist: raw
                .get("artist")
                .and_then(|v| v.as_str())
                .unwrap_or("Неизвестный исполнитель")
                .to_string(),
            artists: if artists.is_empty() { None } else { Some(artists) },
            album,
            duration: raw.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0),
            cover_url,
            thumb_url: pick_thumb_photo(album_raw.and_then(|a| a.get("thumb")))
                .or_else(|| pick_thumb_photo(raw.get("thumb"))),
            date: raw.get("date").and_then(|v| v.as_i64()).filter(|&d| d > 0),
            year: album_raw
                .and_then(|a| a.get("year"))
                .and_then(|v| v.as_i64())
                .filter(|&y| y > 0)
                .or_else(|| raw.get("year").and_then(|v| v.as_i64()).filter(|&y| y > 0))
                .or_else(|| {
                    raw.get("date")
                        .and_then(|v| v.as_i64())
                        .and_then(unix_ts_to_year)
                }),
            genre_id: raw
                .get("genre_id")
                .and_then(|v| v.as_i64())
                .filter(|&g| g > 0),
            url,
            access_key: raw.get("access_key").and_then(|v| v.as_str()).map(String::from),
            lyrics_id: raw.get("lyrics_id").and_then(|v| v.as_i64()),
            lyrics_url: None,
            is_replaced: false,
            is_restricted: restricted,
            is_in_library: Some(is_in_library),
            local_path: None,
            file_size_bytes: None,
            is_radio: None,
            is_explicit: raw
                .get("is_explicit")
                .and_then(|v| match v {
                    Value::Bool(b) => Some(*b),
                    Value::Number(n) => Some(n.as_i64().unwrap_or(0) != 0),
                    _ => None,
                })
                .filter(|b| *b),
        };

        let fck_settings = self.fck_runtime.get_settings();
        if wrap_proxy {
            self.matcher
                .apply_to_track(base, &fck_settings, |u| self.proxy.resolve_media_url(u))
        } else {
            self.matcher
                .apply_to_track(base, &fck_settings, |u| u.to_string())
        }
    }

    fn map_playlist(&self, raw: &Value) -> VkPlaylist {
        let owner_id = raw.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(0);
        let playlist_id = raw.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
        let c1 = pick_largest_photo(raw.get("photo"));
        let cover_url = if !c1.is_empty() {
            c1
        } else {
            pick_largest_photo(raw.get("thumbs").and_then(|v| v.as_array()).and_then(|a| a.first()))
        };
        let subtitle_author = raw
            .get("subtitle")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let author_name = if !subtitle_author.is_empty() {
            subtitle_author
        } else {
            raw.get("main_artists")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|a| a.get("name").and_then(|v| v.as_str()))
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .unwrap_or_default()
        };
        let can_edit = raw
            .get("permissions")
            .and_then(|p| p.get("edit"))
            .and_then(|v| v.as_bool());
        let year = raw.get("year").and_then(|v| v.as_i64()).filter(|&y| y > 0);
        let album_type = raw
            .get("album_type")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(String::from);
        let is_explicit = raw
            .get("is_explicit")
            .and_then(|v| match v {
                Value::Bool(b) => Some(*b),
                Value::Number(n) => Some(n.as_i64().unwrap_or(0) != 0),
                _ => None,
            })
            .filter(|b| *b);
        VkPlaylist {
            key: format!("{owner_id}_{playlist_id}"),
            owner_id,
            playlist_id,
            access_hash: raw
                .get("access_key")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            title: raw
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("Плейлист")
                .to_string(),
            subtitle: raw
                .get("description")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(String::from),
            author_name,
            cover_url,
            thumb_url: pick_thumb_photo(raw.get("photo"))
                .or_else(|| pick_thumb_photo(raw.get("thumbs").and_then(|v| v.as_array()).and_then(|a| a.first()))),
            total_count: raw.get("count").and_then(|v| v.as_i64()).unwrap_or(0),
            main_color: raw
                .get("main_color")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(String::from),
            can_edit,
            year,
            album_type,
            is_explicit,
            plays: raw.get("plays").and_then(|v| v.as_i64()).filter(|&n| n > 0),
            is_following: raw.get("is_following").and_then(|v| v.as_bool()),
            genres: extract_playlist_genres(raw),
        }
    }

    pub async fn get_my_tracks(&self, offset: i64) -> VkSectionResult {
        match self
            .call_method("audio.get", &[("offset", offset.to_string()), ("count", "500".into())])
            .await
        {
            Ok(res) => {
                let items = res.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                let tracks: Vec<VkTrack> = items.iter().map(|i| self.map_track(i, true)).collect();
                let total = res.get("count").and_then(|v| v.as_i64()).unwrap_or(tracks.len() as i64);
                let next_offset = offset + tracks.len() as i64;
                VkSectionResult {
                    tracks,
                    playlists: Vec::new(),
                    next_offset,
                    has_more: next_offset < total,
                    error: None,
                }
            }
            Err(e) => VkSectionResult {
                next_offset: offset,
                error: Some(e),
                ..Default::default()
            },
        }
    }

    pub async fn get_playlists(&self) -> VkSectionResult {
        let Some(uid) = self.saved.read().ok().and_then(|g| g.as_ref().map(|s| s.user_id)) else {
            return VkSectionResult {
                error: Some("Требуется вход в VK".to_string()),
                ..Default::default()
            };
        };
        match self
            .call_method(
                "audio.getPlaylists",
                &[("owner_id", uid.to_string()), ("offset", "0".into()), ("count", "100".into())],
            )
            .await
        {
            Ok(res) => {
                let items = res.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                let playlists: Vec<VkPlaylist> = items.iter().map(|i| self.map_playlist(i)).collect();
                let total = res.get("count").and_then(|v| v.as_i64()).unwrap_or(playlists.len() as i64);
                let len = playlists.len() as i64;
                VkSectionResult {
                    tracks: Vec::new(),
                    playlists,
                    next_offset: len,
                    has_more: len < total,
                    error: None,
                }
            }
            Err(e) => VkSectionResult {
                error: Some(e),
                ..Default::default()
            },
        }
    }

    pub async fn get_playlist_tracks(
        &self,
        owner_id: i64,
        playlist_id: i64,
        access_hash: &str,
        offset: i64,
    ) -> VkSectionResult {
        let my_id = self.saved.read().ok().and_then(|g| g.as_ref().map(|s| s.user_id));
        let mut params = vec![
            ("owner_id", owner_id.to_string()),
            ("album_id", playlist_id.to_string()),
            ("offset", offset.to_string()),
            ("count", "200".into()),
        ];
        if !access_hash.is_empty() {
            params.push(("access_key", access_hash.to_string()));
        }
        match self.call_method("audio.get", &params).await {
            Ok(res) => {
                let items = res.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                let in_lib = my_id == Some(owner_id);
                let tracks: Vec<VkTrack> = items.iter().map(|i| self.map_track(i, in_lib)).collect();
                let total = res.get("count").and_then(|v| v.as_i64()).unwrap_or(tracks.len() as i64);
                let next_offset = offset + tracks.len() as i64;
                VkSectionResult {
                    tracks,
                    playlists: Vec::new(),
                    next_offset,
                    has_more: next_offset < total,
                    error: None,
                }
            }
            Err(e) => VkSectionResult {
                next_offset: offset,
                error: Some(e),
                ..Default::default()
            },
        }
    }

    pub async fn search(&self, query: &str, offset: i64) -> VkSectionResult {
        let q = query.trim();
        if q.is_empty() {
            return VkSectionResult::default();
        }
        match self
            .call_method(
                "audio.search",
                &[
                    ("q", q.to_string()),
                    ("offset", offset.to_string()),
                    ("count", "100".into()),
                    ("auto_complete", "1".into()),
                    ("search_own", "1".into()),
                ],
            )
            .await
        {
            Ok(res) => {
                let items = res.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                let tracks: Vec<VkTrack> = items.iter().map(|i| self.map_track(i, false)).collect();
                let total = res.get("count").and_then(|v| v.as_i64()).unwrap_or(tracks.len() as i64);
                let next_offset = offset + tracks.len() as i64;
                VkSectionResult {
                    tracks,
                    playlists: Vec::new(),
                    next_offset,
                    has_more: next_offset < total,
                    error: None,
                }
            }
            Err(e) => VkSectionResult {
                next_offset: offset,
                error: Some(e),
                ..Default::default()
            },
        }
    }

    pub async fn search_by_lyrics(&self, query: &str, offset: i64) -> VkSectionResult {
        let q = query.trim();
        if q.is_empty() {
            return VkSectionResult::default();
        }
        match self
            .call_method(
                "audio.search",
                &[
                    ("q", q.to_string()),
                    ("offset", offset.to_string()),
                    ("count", "60".into()),
                    ("lyrics", "1".into()),
                    ("auto_complete", "1".into()),
                    ("search_own", "1".into()),
                ],
            )
            .await
        {
            Ok(res) => {
                let items = res.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                let tracks: Vec<VkTrack> = items.iter().map(|i| self.map_track(i, false)).collect();
                let total = res.get("count").and_then(|v| v.as_i64()).unwrap_or(tracks.len() as i64);
                let next_offset = offset + tracks.len() as i64;
                VkSectionResult {
                    tracks,
                    playlists: Vec::new(),
                    next_offset,
                    has_more: next_offset < total,
                    error: None,
                }
            }
            Err(e) => VkSectionResult {
                next_offset: offset,
                error: Some(e),
                ..Default::default()
            },
        }
    }

    pub async fn get_recommendations(&self, offset: i64) -> VkSectionResult {
        let Some(uid) = self.saved.read().ok().and_then(|g| g.as_ref().map(|s| s.user_id)) else {
            return VkSectionResult {
                error: Some("Требуется вход в VK".to_string()),
                ..Default::default()
            };
        };
        match self
            .call_method(
                "audio.getRecommendations",
                &[
                    ("user_id", uid.to_string()),
                    ("offset", offset.to_string()),
                    ("count", "100".into()),
                    ("shuffle", "0".into()),
                ],
            )
            .await
        {
            Ok(res) => {
                let items = res.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                let tracks: Vec<VkTrack> = items.iter().map(|i| self.map_track(i, false)).collect();
                let total = res.get("count").and_then(|v| v.as_i64()).unwrap_or(tracks.len() as i64);
                let next_offset = offset + tracks.len() as i64;
                VkSectionResult {
                    tracks,
                    playlists: Vec::new(),
                    next_offset,
                    has_more: next_offset < total,
                    error: None,
                }
            }
            Err(e) => VkSectionResult {
                next_offset: offset,
                error: Some(e),
                ..Default::default()
            },
        }
    }

    pub async fn get_popular(&self, offset: i64) -> VkSectionResult {
        match self
            .call_method(
                "audio.getPopular",
                &[
                    ("only_eng", "0".into()),
                    ("offset", offset.to_string()),
                    ("count", "100".into()),
                ],
            )
            .await
        {
            Ok(res) => {
                let items = res.as_array().cloned().unwrap_or_default();
                let tracks: Vec<VkTrack> = items.iter().map(|i| self.map_track(i, false)).collect();
                let len = tracks.len() as i64;
                VkSectionResult {
                    tracks,
                    playlists: Vec::new(),
                    next_offset: offset + len,
                    has_more: len >= 100,
                    error: None,
                }
            }
            Err(e) => VkSectionResult {
                next_offset: offset,
                error: Some(e),
                ..Default::default()
            },
        }
    }

    pub async fn get_similar_tracks(&self, target_audio_key: &str) -> VkSectionResult {
        match self
            .call_method(
                "audio.getRecommendations",
                &[
                    ("target_audio", target_audio_key.to_string()),
                    ("count", "60".into()),
                    ("shuffle", "1".into()),
                ],
            )
            .await
        {
            Ok(res) => {
                let items = res.get("items").and_then(|v| v.as_array()).cloned().unwrap_or_default();
                let tracks: Vec<VkTrack> = items.iter().map(|i| self.map_track(i, false)).collect();
                let len = tracks.len() as i64;
                VkSectionResult {
                    tracks,
                    playlists: Vec::new(),
                    next_offset: len,
                    has_more: false,
                    error: None,
                }
            }
            Err(e) => VkSectionResult {
                error: Some(e),
                ..Default::default()
            },
        }
    }

    pub async fn get_wave_tracks(
        &self,
        config: &WaveConfig,
        exclude_keys: &[String],
    ) -> VkSectionResult {
        let excluded: HashSet<String> = exclude_keys.iter().cloned().collect();
        let mut seen: HashSet<String> = HashSet::new();
        let mut candidates: Vec<VkTrack> = Vec::new();
        let mut first_err: Option<String> = None;

        let mood = config.mood.trim().to_lowercase();
        let fam = config.familiarity.trim().to_lowercase();
        let lang = config.language.trim().to_lowercase();
        let genre = config
            .genre
            .as_deref()
            .map(|s| s.trim().to_lowercase())
            .filter(|s| !s.is_empty());
        let seed_artist = config
            .seed_artist
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let seed_track_key = config
            .seed_track_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let only_eng = if lang == "foreign" { "1" } else { "0" };

        let push_items = |items: &[Value],
                          in_lib: bool,
                          out: &mut Vec<VkTrack>,
                          seen_set: &mut HashSet<String>| {
            for raw in items {
                let mapped = self.map_track(raw, in_lib);
                if mapped.key.is_empty()
                    || excluded.contains(&mapped.key)
                    || !seen_set.insert(mapped.key.clone())
                {
                    continue;
                }
                if mapped.is_restricted && mapped.url.is_empty() {
                    continue;
                }
                out.push(mapped);
            }
        };

        let my_uid = self
            .saved
            .read()
            .ok()
            .and_then(|g| g.as_ref().map(|s| s.user_id));

        let mut handled_primary = false;

        // 1. Seed track
        if let Some(tk) = seed_track_key {
            handled_primary = true;
            match self
                .call_method(
                    "audio.getRecommendations",
                    &[
                        ("target_audio", tk.to_string()),
                        ("count", "60".into()),
                        ("shuffle", "1".into()),
                    ],
                )
                .await
            {
                Ok(res) => {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        push_items(items, false, &mut candidates, &mut seen);
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
        }
        // 2. Seed artist ("В стиле ...")
        else if let Some(artist) = seed_artist {
            handled_primary = true;
            let mut seed_keys: Vec<String> = Vec::new();
            match self
                .call_method(
                    "audio.search",
                    &[
                        ("q", artist.to_string()),
                        ("performer_only", "1".into()),
                        ("sort", "2".into()),
                        ("count", "35".into()),
                    ],
                )
                .await
            {
                Ok(res) => {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        for raw in items.iter().take(2) {
                            let oid = raw.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(0);
                            let aid = raw.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
                            if aid > 0 {
                                seed_keys.push(format!("{oid}_{aid}"));
                            }
                        }
                        push_items(items, false, &mut candidates, &mut seen);
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
            let mut similar_pool: Vec<VkTrack> = Vec::new();
            for sk in seed_keys.into_iter().take(2) {
                if let Ok(res) = self
                    .call_method(
                        "audio.getRecommendations",
                        &[
                            ("target_audio", sk),
                            ("count", "45".into()),
                            ("shuffle", "1".into()),
                        ],
                    )
                    .await
                {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        push_items(items, false, &mut similar_pool, &mut seen);
                    }
                }
            }
            if !similar_pool.is_empty() {
                let mut rng = rand::thread_rng();
                candidates.shuffle(&mut rng);
                similar_pool.shuffle(&mut rng);
                let mut mixed = Vec::with_capacity(candidates.len() + similar_pool.len());
                let max_len = candidates.len().max(similar_pool.len());
                for i in 0..max_len {
                    if let Some(a) = candidates.get(i) {
                        mixed.push(a.clone());
                    }
                    if let Some(b) = similar_pool.get(i) {
                        mixed.push(b.clone());
                    }
                }
                candidates = mixed;
            }
        }
        // 3. Genre wave
        else if let Some(ref g) = genre {
            handled_primary = true;
            let search_query = match g.as_str() {
                "phonk" => Some("phonk фонк"),
                "folk" => Some("folk фолк"),
                "funk" => Some("funk фанк"),
                "ambient" => Some("ambient эмбиент"),
                "punk" => Some("punk панк"),
                _ => None,
            };
            if let Some(q) = search_query {
                match self
                    .call_method(
                        "audio.search",
                        &[
                            ("q", q.into()),
                            ("sort", "2".into()),
                            ("count", "60".into()),
                        ],
                    )
                    .await
                {
                    Ok(res) => {
                        if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                            push_items(items, false, &mut candidates, &mut seen);
                        }
                    }
                    Err(e) => {
                        if first_err.is_none() {
                            first_err = Some(e);
                        }
                    }
                }
            } else if let Some(gid) = genre_slug_to_vk_id(g) {
                match self
                    .call_method(
                        "audio.getPopular",
                        &[
                            ("genre_id", gid.to_string()),
                            ("only_eng", only_eng.into()),
                            ("count", "80".into()),
                        ],
                    )
                    .await
                {
                    Ok(res) => {
                        if let Some(items) = res.as_array() {
                            push_items(items, false, &mut candidates, &mut seen);
                        }
                    }
                    Err(e) => {
                        if first_err.is_none() {
                            first_err = Some(e);
                        }
                    }
                }
            }
            if fam == "familiar" {
                if let Ok(res) = self.call_method("audio.get", &[("count", "60".into())]).await {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        push_items(items, true, &mut candidates, &mut seen);
                    }
                }
            } else if candidates.len() < 20 {
                if let Ok(res) = self
                    .call_method(
                        "audio.getRecommendations",
                        &[("count", "40".into()), ("shuffle", "1".into())],
                    )
                    .await
                {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        push_items(items, false, &mut candidates, &mut seen);
                    }
                }
            }
        }
        // 4. Instrumental language filter
        else if lang == "instrumental" {
            handled_primary = true;
            match self
                .call_method(
                    "audio.getPopular",
                    &[("genre_id", "6".into()), ("count", "70".into())],
                )
                .await
            {
                Ok(res) => {
                    if let Some(items) = res.as_array() {
                        push_items(items, false, &mut candidates, &mut seen);
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
            if let Ok(res) = self
                .call_method(
                    "audio.search",
                    &[
                        ("q", "instrumental soundtrack".into()),
                        ("sort", "2".into()),
                        ("count", "40".into()),
                    ],
                )
                .await
            {
                if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                    push_items(items, false, &mut candidates, &mut seen);
                }
            }
        }
        // 5. Mood wave
        else if !mood.is_empty() && mood != "any" {
            handled_primary = true;
            let (opt_gid, query) = match mood.as_str() {
                "holiday" => (None, "новогодняя музыка new year"),
                "happy" => (Some(2), "весёлая позитивная музыка"),
                "sad" => (Some(17), "грустная музыка лирика"),
                "energetic" => (Some(5), "тренировка спорт энергичная"),
                "calm" => (Some(4), "спокойная chill lofi"),
                "love" => (Some(2), "романтика любовь"),
                "party" => (Some(5), "вечеринка клубная dance"),
                _ => (None, "популярная музыка"),
            };
            if let Some(gid) = opt_gid {
                match self
                    .call_method(
                        "audio.getPopular",
                        &[
                            ("genre_id", gid.to_string()),
                            ("only_eng", only_eng.into()),
                            ("count", "40".into()),
                        ],
                    )
                    .await
                {
                    Ok(res) => {
                        if let Some(items) = res.as_array() {
                            push_items(items, false, &mut candidates, &mut seen);
                        }
                    }
                    Err(e) => {
                        if first_err.is_none() {
                            first_err = Some(e);
                        }
                    }
                }
            }
            match self
                .call_method(
                    "audio.search",
                    &[
                        ("q", query.to_string()),
                        ("sort", "2".into()),
                        ("count", "50".into()),
                    ],
                )
                .await
            {
                Ok(res) => {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        push_items(items, false, &mut candidates, &mut seen);
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
            if let Ok(res) = self
                .call_method(
                    "audio.getRecommendations",
                    &[("count", "40".into()), ("shuffle", "1".into())],
                )
                .await
            {
                if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                    push_items(items, false, &mut candidates, &mut seen);
                }
            }
        }
        // 6. Familiarity-only modes
        else if fam == "familiar" {
            handled_primary = true;
            match self.call_method("audio.get", &[("count", "120".into())]).await {
                Ok(res) => {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        push_items(items, true, &mut candidates, &mut seen);
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
            if let Ok(res) = self
                .call_method(
                    "audio.getRecommendations",
                    &[("count", "40".into()), ("shuffle", "1".into())],
                )
                .await
            {
                if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                    push_items(items, false, &mut candidates, &mut seen);
                }
            }
        } else if fam == "new" {
            handled_primary = true;
            match self
                .call_method(
                    "audio.getPopular",
                    &[("only_eng", only_eng.into()), ("count", "80".into())],
                )
                .await
            {
                Ok(res) => {
                    if let Some(items) = res.as_array() {
                        push_items(items, false, &mut candidates, &mut seen);
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
            if let Ok(res) = self
                .call_method(
                    "audio.search",
                    &[
                        ("q", "новинки 2026".into()),
                        ("sort", "2".into()),
                        ("count", "40".into()),
                    ],
                )
                .await
            {
                if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                    push_items(items, false, &mut candidates, &mut seen);
                }
            }
            if let Ok(res) = self
                .call_method(
                    "audio.getRecommendations",
                    &[("count", "40".into()), ("shuffle", "1".into())],
                )
                .await
            {
                if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                    push_items(items, false, &mut candidates, &mut seen);
                }
            }
        }

        // 7. Default personal VK Mix / Моя волна
        if !handled_primary {
            let mut params = vec![("count", "100".to_string()), ("shuffle", "1".into())];
            if let Some(uid) = my_uid {
                params.push(("user_id", uid.to_string()));
            }
            match self.call_method("audio.getRecommendations", &params).await {
                Ok(res) => {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        push_items(items, false, &mut candidates, &mut seen);
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
        }

        // Fallback if very few tracks came back
        if candidates.len() < 15 {
            if let Ok(res) = self
                .call_method(
                    "audio.getPopular",
                    &[("only_eng", only_eng.into()), ("count", "60".into())],
                )
                .await
            {
                if let Some(items) = res.as_array() {
                    push_items(items, false, &mut candidates, &mut seen);
                }
            }
        }

        // Language post-filter (non-destructive if fewer than 8 matches)
        if lang == "ru" {
            let filtered: Vec<VkTrack> = candidates
                .iter()
                .filter(|t| has_cyrillic(&t.title) || has_cyrillic(&t.artist))
                .cloned()
                .collect();
            if filtered.len() >= 8 {
                candidates = filtered;
            }
        } else if lang == "foreign" {
            let filtered: Vec<VkTrack> = candidates
                .iter()
                .filter(|t| !has_cyrillic(&t.title) && !has_cyrillic(&t.artist))
                .cloned()
                .collect();
            if filtered.len() >= 8 {
                candidates = filtered;
            }
        }

        // Preserve interleaved order for artist mixes; shuffle all other mixes
        if seed_artist.is_none() {
            let mut rng = rand::thread_rng();
            candidates.shuffle(&mut rng);
        }
        candidates.truncate(50);

        let len = candidates.len() as i64;
        let error = if candidates.is_empty() {
            first_err.or_else(|| Some("Не удалось подобрать треки для волны".to_string()))
        } else {
            None
        };
        VkSectionResult {
            tracks: candidates,
            playlists: Vec::new(),
            next_offset: len,
            has_more: true,
            error,
        }
    }

    pub async fn get_artist_profile(&self, artist_name: &str, artist_id: Option<&str>) -> VkArtistProfile {
        let clean_name = artist_name.trim().to_string();
        let norm_lower = clean_name.to_lowercase();
        let mut resolved_id = artist_id.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let mut resolved_domain: Option<String> = None;
        let mut resolved_name = clean_name.clone();
        let mut photo_url = String::new();
        let mut banner_url: Option<String> = None;
        let mut bio: Option<String> = None;
        let mut is_followed = false;
        let mut can_follow = false;
        let mut banners: Vec<VkArtistBanner> = Vec::new();
        let mut popular_section_id: Option<String> = None;
        let mut releases_section_id: Option<String> = None;
        let mut featured_releases: Vec<VkPlaylist> = Vec::new();
        let mut featured_section_id: Option<String> = None;
        let mut in_playlists: Vec<VkPlaylist> = Vec::new();
        let mut in_playlists_section_id: Option<String> = None;
        let mut official_links: Vec<VkArtistOfficialLink> = Vec::new();
        let mut videos: Vec<VkVideoClip> = Vec::new();
        let mut similar_artists: Vec<VkArtistSimilar> = Vec::new();
        let mut tracks: Vec<VkTrack> = Vec::new();
        let mut albums: Vec<VkPlaylist> = Vec::new();
        let mut albums_map: HashMap<String, VkPlaylist> = HashMap::new();
        let mut first_err: Option<String> = None;

        // 1. Resolve artist_id if missing
        if resolved_id.is_none() {
            if let Ok(sr) = self
                .call_method("audio.searchArtists", &[("q", clean_name.clone()), ("count", "8".into())])
                .await
            {
                if let Some(items) = sr.get("items").and_then(|v| v.as_array()) {
                    let hit = items
                        .iter()
                        .find(|a| a.get("name").and_then(|v| v.as_str()).map(|s| s.to_lowercase() == norm_lower).unwrap_or(false))
                        .or_else(|| items.first());
                    if let Some(h) = hit {
                        resolved_id = h.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from);
                        if let Some(n) = h.get("name").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                            resolved_name = n.trim().to_string();
                        }
                        if photo_url.is_empty() {
                            photo_url = pick_largest_image_url(h.get("photo").and_then(|v| v.as_array()));
                            if photo_url.is_empty() {
                                photo_url = pick_largest_photo(Some(h));
                            }
                        }
                    }
                }
            }
        }

        // 2. Primary source: modern VK catalog.getAudioArtist (v5.199)
        if let Some(ref rid) = resolved_id {
            match self
                .call_method_v(
                    "catalog.getAudioArtist",
                    &[("artist_id", rid.clone()), ("need_blocks", "1".into())],
                    "5.199",
                )
                .await
            {
                Ok(resp) => {
                    // Artist metadata
                    if let Some(a0) = resp
                        .get("artists")
                        .and_then(|v| v.as_array())
                        .and_then(|arr| {
                            arr.iter()
                                .find(|a| a.get("id").and_then(|v| v.as_str()) == Some(rid.as_str()))
                                .or_else(|| arr.first())
                        })
                    {
                        if let Some(aid) = a0.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                            resolved_id = Some(aid.to_string());
                        }
                        if let Some(dom) = a0.get("domain").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                            resolved_domain = Some(dom.trim().to_string());
                        }
                        if let Some(n) = a0.get("name").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                            resolved_name = n.trim().to_string();
                        }
                        if let Some(b) = a0.get("bio").and_then(|v| v.as_str()) {
                            let cleaned = b.replace('\u{00a0}', " ").trim().to_string();
                            if !cleaned.is_empty() {
                                bio = Some(cleaned);
                            }
                        }
                        is_followed = a0.get("is_followed").and_then(|v| v.as_bool()).unwrap_or(false);
                        can_follow = a0.get("can_follow").and_then(|v| v.as_bool()).unwrap_or(false);
                        let p = pick_largest_image_url(a0.get("photo").and_then(|v| v.as_array()));
                        if !p.is_empty() {
                            banner_url = Some(p.clone());
                            photo_url = p;
                        }
                    }

                    // Lookup tables
                    let mut audios_map: HashMap<String, VkTrack> = HashMap::new();
                    if let Some(arr) = resp.get("audios").and_then(|v| v.as_array()) {
                        for raw in arr {
                            let t = self.map_track(raw, false);
                            audios_map.insert(t.key.clone(), t);
                        }
                    }

                    let mut playlists_map: HashMap<String, VkPlaylist> = HashMap::new();
                    if let Some(arr) = resp.get("playlists").and_then(|v| v.as_array()) {
                        for raw in arr {
                            let pl = self.map_playlist(raw);
                            playlists_map.insert(pl.key.clone(), pl);
                        }
                    }

                    let mut banners_map: HashMap<String, VkArtistBanner> = HashMap::new();
                    let mut all_banners_order: Vec<VkArtistBanner> = Vec::new();
                    if let Some(arr) = resp.get("catalog_banners").and_then(|v| v.as_array()) {
                        for raw in arr {
                            let bid = raw.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
                            let title = raw
                                .get("title")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .replace('\u{00a0}', " ")
                                .trim()
                                .to_string();
                            let text = raw
                                .get("text")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .replace('\u{00a0}', " ")
                                .trim()
                                .to_string();
                            let image_url = pick_largest_image_url(raw.get("images").and_then(|v| v.as_array()));
                            let action_url = raw
                                .get("click_action")
                                .and_then(|ca| ca.get("action"))
                                .and_then(|a| a.get("url"))
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            let (app_id, hash) = parse_mini_app_link(&action_url);
                            if !title.is_empty() || !image_url.is_empty() {
                                let b_item = VkArtistBanner {
                                    id: bid,
                                    title,
                                    text,
                                    image_url,
                                    action_url,
                                    app_id,
                                    hash,
                                };
                                banners_map.insert(bid.to_string(), b_item.clone());
                                all_banners_order.push(b_item);
                            }
                        }
                    }

                    let mut links_map: HashMap<String, &Value> = HashMap::new();
                    if let Some(arr) = resp.get("links").and_then(|v| v.as_array()) {
                        for raw in arr {
                            if let Some(id) = raw.get("id").and_then(|v| v.as_str()) {
                                links_map.insert(id.to_string(), raw);
                            }
                        }
                    }

                    let mut videos_map: HashMap<String, VkVideoClip> = HashMap::new();
                    if let Some(arr) = resp.get("artist_videos").and_then(|v| v.as_array()) {
                        for raw in arr {
                            let oid = raw.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(0);
                            let vid = raw.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
                            let key = format!("{oid}_{vid}");
                            let Some(files) = raw.get("files") else { continue };
                            let Some((raw_vurl, is_hls, quality)) = pick_best_video_stream(files) else { continue };
                            let video_url = self.proxy.resolve_media_url(&raw_vurl);
                            let title = raw
                                .get("title")
                                .and_then(|v| v.as_str())
                                .unwrap_or("Видео")
                                .trim()
                                .to_string();
                            let duration = raw.get("duration").and_then(|v| v.as_u64()).unwrap_or(0);
                            let views = raw.get("views").and_then(|v| v.as_u64()).unwrap_or(0);
                            let thumb = pick_largest_image_url(raw.get("image").and_then(|v| v.as_array()));
                            videos_map.insert(
                                key.clone(),
                                VkVideoClip {
                                    id: key,
                                    owner_id: oid,
                                    title,
                                    duration,
                                    views,
                                    thumbnail_url: if thumb.is_empty() { pick_video_thumb(raw) } else { thumb },
                                    video_url,
                                    is_hls,
                                    quality,
                                },
                            );
                        }
                    }

                    // Walk blocks
                    if let Some(blocks) = resp
                        .get("catalog")
                        .and_then(|c| c.get("sections"))
                        .and_then(|s| s.as_array())
                        .and_then(|arr| arr.first())
                        .and_then(|s| s.get("blocks"))
                        .and_then(|b| b.as_array())
                    {
                        let mut pending_title = String::new();
                        let mut pending_section_id: Option<String> = None;

                        for blk in blocks {
                            let dtype = blk.get("data_type").and_then(|v| v.as_str()).unwrap_or("");
                            let layout = blk
                                .get("layout")
                                .and_then(|l| l.get("name"))
                                .and_then(|v| v.as_str())
                                .unwrap_or("");

                            if layout == "header" || layout == "header_extended" {
                                let t = blk
                                    .get("layout")
                                    .and_then(|l| l.get("title"))
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .replace('\u{00a0}', " ")
                                    .trim()
                                    .to_string();
                                let sec_id = blk
                                    .get("actions")
                                    .and_then(|a| a.as_array())
                                    .and_then(|arr| {
                                        arr.iter().find(|act| {
                                            act.get("action")
                                                .and_then(|x| x.get("type"))
                                                .and_then(|v| v.as_str())
                                                == Some("open_section")
                                        })
                                    })
                                    .and_then(|act| act.get("section_id"))
                                    .and_then(|v| v.as_str())
                                    .filter(|s| !s.is_empty())
                                    .map(String::from);
                                pending_title = t;
                                pending_section_id = sec_id;
                                continue;
                            }

                            if layout == "separator" || dtype == "none" {
                                continue;
                            }

                            match dtype {
                                "catalog_banners" => {
                                    if let Some(ids) = blk.get("catalog_banner_ids").and_then(|v| v.as_array()) {
                                        for id_v in ids {
                                            let sid = json_id_to_string(Some(id_v));
                                            if let Some(b) = banners_map.get(&sid) {
                                                if !banners.iter().any(|x| x.id == b.id) {
                                                    banners.push(b.clone());
                                                }
                                            }
                                        }
                                    }
                                }
                                "music_audios" => {
                                    if let Some(ids) = blk.get("audios_ids").and_then(|v| v.as_array()) {
                                        for id_v in ids {
                                            if let Some(raw_id) = id_v.as_str() {
                                                let norm = normalize_entity_id(raw_id);
                                                if let Some(t) = audios_map.get(&norm) {
                                                    tracks.push(t.clone());
                                                }
                                            }
                                        }
                                    }
                                    if popular_section_id.is_none() {
                                        popular_section_id = pending_section_id.take();
                                    }
                                }
                                "music_playlists" => {
                                    let mut items = Vec::new();
                                    if let Some(ids) = blk.get("playlists_ids").and_then(|v| v.as_array()) {
                                        for id_v in ids {
                                            if let Some(raw_id) = id_v.as_str() {
                                                let norm = normalize_entity_id(raw_id);
                                                if let Some(pl) = playlists_map.get(&norm) {
                                                    items.push(pl.clone());
                                                }
                                            }
                                        }
                                    }
                                    let tl = pending_title.to_lowercase();
                                    let sec = pending_section_id.take();
                                    if tl.contains("участие") {
                                        featured_releases.extend(items);
                                        if featured_section_id.is_none() {
                                            featured_section_id = sec;
                                        }
                                    } else if tl.contains("плейлист") {
                                        in_playlists.extend(items);
                                        if in_playlists_section_id.is_none() {
                                            in_playlists_section_id = sec;
                                        }
                                    } else {
                                        for pl in items {
                                            if albums_map.insert(pl.key.clone(), pl.clone()).is_none() {
                                                albums.push(pl);
                                            }
                                        }
                                        if releases_section_id.is_none() {
                                            releases_section_id = sec;
                                        }
                                    }
                                }
                                "artist_videos" => {
                                    if let Some(ids) = blk.get("artist_videos_ids").and_then(|v| v.as_array()) {
                                        for id_v in ids {
                                            if let Some(raw_id) = id_v.as_str() {
                                                let norm = normalize_entity_id(raw_id);
                                                if let Some(v) = videos_map.get(&norm) {
                                                    videos.push(v.clone());
                                                }
                                            }
                                        }
                                    }
                                }
                                "links" => {
                                    let tl = pending_title.to_lowercase();
                                    if let Some(ids) = blk.get("links_ids").and_then(|v| v.as_array()) {
                                        for id_v in ids {
                                            let Some(lid) = id_v.as_str() else { continue };
                                            let Some(raw_link) = links_map.get(lid) else { continue };
                                            let ctype = raw_link
                                                .get("meta")
                                                .and_then(|m| m.get("content_type"))
                                                .and_then(|v| v.as_str())
                                                .unwrap_or("");
                                            let ltitle = raw_link
                                                .get("title")
                                                .and_then(|v| v.as_str())
                                                .unwrap_or("")
                                                .trim()
                                                .to_string();
                                            let lsub = raw_link
                                                .get("subtitle")
                                                .and_then(|v| v.as_str())
                                                .unwrap_or("")
                                                .replace('\u{00a0}', " ")
                                                .trim()
                                                .to_string();
                                            let lurl = raw_link
                                                .get("url")
                                                .and_then(|v| v.as_str())
                                                .unwrap_or("")
                                                .to_string();
                                            let limg = pick_largest_image_url(
                                                raw_link.get("image").and_then(|v| v.as_array()),
                                            );
                                            if ltitle.is_empty() {
                                                continue;
                                            }
                                            if ctype == "artist" {
                                                let domain = extract_artist_domain_from_url(&lurl);
                                                similar_artists.push(VkArtistSimilar {
                                                    id: domain.clone(),
                                                    domain,
                                                    name: ltitle,
                                                    photo_url: limg,
                                                });
                                            } else if ctype == "group" || tl.contains("официальн") {
                                                official_links.push(VkArtistOfficialLink {
                                                    title: ltitle,
                                                    subtitle: lsub,
                                                    url: lurl,
                                                    photo_url: limg,
                                                });
                                            }
                                        }
                                    }
                                }
                                _ => {}
                            }
                        }
                    }

                    if banners.is_empty() && !all_banners_order.is_empty() {
                        banners = all_banners_order;
                    }
                    if videos.is_empty() && !videos_map.is_empty() {
                        videos = videos_map.into_values().collect();
                    }
                }
                Err(e) => {
                    first_err = Some(e);
                }
            }
        }

        // 3. Legacy fallback only if catalog.getAudioArtist yielded no tracks
        if tracks.is_empty() {
            if let Some(ref rid) = resolved_id {
                match self
                    .call_method(
                        "audio.getAudiosByArtist",
                        &[("artist_id", rid.clone()), ("offset", "0".into()), ("count", "100".into())],
                    )
                    .await
                {
                    Ok(res) => {
                        if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                            tracks = items.iter().map(|i| self.map_track(i, false)).collect();
                        }
                    }
                    Err(e) => {
                        if first_err.is_none() {
                            first_err = Some(e);
                        }
                    }
                }
            }
        }

        if tracks.is_empty() {
            match self
                .call_method(
                    "audio.search",
                    &[
                        ("q", resolved_name.clone()),
                        ("performer_only", "1".into()),
                        ("sort", "2".into()),
                        ("offset", "0".into()),
                        ("count", "100".into()),
                    ],
                )
                .await
            {
                Ok(res) => {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        tracks = items.iter().map(|i| self.map_track(i, false)).collect();
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
        }

        if tracks.is_empty() {
            match self
                .call_method(
                    "audio.search",
                    &[("q", resolved_name.clone()), ("offset", "0".into()), ("count", "80".into())],
                )
                .await
            {
                Ok(res) => {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        tracks = items.iter().map(|i| self.map_track(i, false)).collect();
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
        }

        if albums.is_empty() {
            if let Some(ref rid) = resolved_id {
                if let Ok(res) = self
                    .call_method(
                        "audio.getAlbumsByArtist",
                        &[("artist_id", rid.clone()), ("offset", "0".into()), ("count", "24".into())],
                    )
                    .await
                {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        for raw in items {
                            let pl = self.map_playlist(raw);
                            if albums_map.insert(pl.key.clone(), pl.clone()).is_none() {
                                albums.push(pl);
                            }
                        }
                    }
                }
            }
        }

        if albums.is_empty() {
            if let Ok(res) = self
                .call_method(
                    "audio.searchAlbums",
                    &[("q", resolved_name.clone()), ("offset", "0".into()), ("count", "16".into())],
                )
                .await
            {
                if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                    for raw in items {
                        let pl = self.map_playlist(raw);
                        if albums_map.insert(pl.key.clone(), pl.clone()).is_none() {
                            albums.push(pl);
                        }
                    }
                }
            }
        }

        if albums.is_empty() {
            for t in &tracks {
                if let Some(ref al) = t.album {
                    let k = format!("{}_{}", al.owner_id, al.id);
                    if let std::collections::hash_map::Entry::Vacant(e) = albums_map.entry(k.clone()) {
                        let pl = VkPlaylist {
                            key: k,
                            owner_id: al.owner_id,
                            playlist_id: al.id,
                            access_hash: al.access_key.clone(),
                            title: al.title.clone(),
                            subtitle: None,
                            author_name: resolved_name.clone(),
                            cover_url: if !al.cover_url.is_empty() {
                                al.cover_url.clone()
                            } else {
                                t.cover_url.clone()
                            },
                            thumb_url: t.thumb_url.clone(),
                            total_count: 0,
                            main_color: None,
                            can_edit: None,
                            year: None,
                            album_type: Some("album".to_string()),
                            is_explicit: t.is_explicit,
                            plays: None,
                            is_following: None,
                            genres: None,
                        };
                        e.insert(pl.clone());
                        albums.push(pl);
                    }
                }
            }
        }

        if photo_url.is_empty() {
            photo_url = tracks
                .iter()
                .find(|t| !t.cover_url.is_empty())
                .map(|t| t.cover_url.clone())
                .or_else(|| albums.iter().find(|a| !a.cover_url.is_empty()).map(|a| a.cover_url.clone()))
                .unwrap_or_default();
        }

        let mut related_artists = Vec::new();
        let mut seen_rel = HashSet::new();
        let self_lower = resolved_name.to_lowercase();
        let split_re = Regex::new(r"(?i)\s*(?:,|&|feat\.?|ft\.?|×)\s*").unwrap();
        'outer: for t in &tracks {
            let names: Vec<String> = match t.artists {
                Some(ref refs) => refs.iter().map(|a| a.name.clone()).collect(),
                None => split_re.split(&t.artist).map(|s| s.to_string()).collect(),
            };
            for n in names {
                let clean = n.trim();
                if clean.is_empty() {
                    continue;
                }
                let lc = clean.to_lowercase();
                if lc == self_lower || lc == norm_lower || !seen_rel.insert(lc) {
                    continue;
                }
                related_artists.push(clean.to_string());
                if related_artists.len() >= 14 {
                    break 'outer;
                }
            }
        }

        let error = if tracks.is_empty() && albums.is_empty() {
            first_err
        } else {
            None
        };
        VkArtistProfile {
            id: resolved_id,
            domain: resolved_domain,
            name: resolved_name,
            photo_url,
            banner_url,
            bio,
            is_followed,
            can_follow,
            banners,
            popular_section_id,
            releases_section_id,
            featured_releases,
            featured_section_id,
            in_playlists,
            in_playlists_section_id,
            official_links,
            videos,
            similar_artists,
            tracks,
            albums,
            related_artists,
            error,
        }
    }

    pub async fn follow_artist(&self, artist_id: &str, follow: bool) -> Result<(), String> {
        let method = if follow {
            "audio.followArtist"
        } else {
            "audio.unfollowArtist"
        };
        let aid = artist_id.trim().to_string();
        let params_primary = [("artist_id", aid.clone()), ("ref", "single_artist".to_string())];
        match self.call_method_v(method, &params_primary, "5.199").await {
            Ok(_) => Ok(()),
            Err(_) => {
                let params_fallback = [("artist_id", aid), ("ref", "artist".to_string())];
                self.call_method_v(method, &params_fallback, API_VERSION)
                    .await
                    .map(|_| ())
            }
        }
    }

    pub async fn resolve_album_genres(
        &self,
        albums: &[crate::types::VkAlbumGenreQuery],
    ) -> HashMap<String, Vec<String>> {
        let mut out: HashMap<String, Vec<String>> = HashMap::new();
        let valid: Vec<&crate::types::VkAlbumGenreQuery> = albums
            .iter()
            .filter(|a| a.owner_id != 0 && a.album_id != 0 && !a.key.trim().is_empty())
            .take(100)
            .collect();
        if valid.is_empty() {
            return out;
        }
        for chunk in valid.chunks(25) {
            let calls: Vec<String> = chunk
                .iter()
                .map(|a| {
                    let ak = a
                        .access_key
                        .as_deref()
                        .unwrap_or("")
                        .chars()
                        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
                        .collect::<String>();
                    format!(
                        "API.audio.getPlaylistById({{\"owner_id\":{},\"playlist_id\":{},\"access_key\":\"{ak}\"}})",
                        a.owner_id, a.album_id
                    )
                })
                .collect();
            let code = format!("return [{}];", calls.join(","));
            if let Ok(Value::Array(items)) = self
                .call_method_v("execute", &[("code", code)], "5.199")
                .await
            {
                for (q, item) in chunk.iter().zip(items.iter()) {
                    if let Some(genres) = extract_playlist_genres(item) {
                        out.insert(q.key.clone(), genres);
                    }
                }
            }
        }
        out
    }

    pub async fn get_mini_app_url(&self, app_id: i64, hash: Option<&str>) -> VkMiniAppUrlResult {
        match self
            .call_method_v(
                "apps.get",
                &[("app_id", app_id.to_string()), ("extended", "1".into())],
                "5.199",
            )
            .await
        {
            Ok(resp) => {
                let Some(item) = resp.get("items").and_then(|v| v.as_array()).and_then(|a| a.first()) else {
                    return VkMiniAppUrlResult {
                        ok: false,
                        error: Some("Мини-приложение не найдено".to_string()),
                        ..Default::default()
                    };
                };
                let fallback_url = item
                    .get("share_url")
                    .or_else(|| item.get("external_browser_url"))
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(String::from);
                let Some(base_url) = item
                    .get("webview_url")
                    .and_then(|v| v.as_str())
                    .filter(|s| s.starts_with("https://"))
                else {
                    return VkMiniAppUrlResult {
                        ok: false,
                        fallback_url,
                        error: Some("VK не вернул ссылку для встроенного окна".to_string()),
                        ..Default::default()
                    };
                };
                let clean_hash = hash.map(|h| h.trim().trim_start_matches('#')).filter(|h| !h.is_empty());
                let final_url = match clean_hash {
                    Some(h) => {
                        let without_frag = base_url.split('#').next().unwrap_or(base_url);
                        format!("{without_frag}#{h}")
                    }
                    None => base_url.to_string(),
                };
                VkMiniAppUrlResult {
                    ok: true,
                    url: Some(final_url),
                    fallback_url,
                    error: None,
                }
            }
            Err(e) => VkMiniAppUrlResult {
                ok: false,
                error: Some(e),
                ..Default::default()
            },
        }
    }

    pub async fn search_collections(&self, query: &str, offset: i64) -> VkSearchCollectionsResult {
        let q = query.trim();
        if q.is_empty() {
            return VkSearchCollectionsResult::default();
        }
        let params = [
            ("q", q.to_string()),
            ("offset", offset.to_string()),
            ("count", "24".into()),
        ];
        let (albums_res, playlists_res) = tokio::join!(
            self.call_method_v("audio.searchAlbums", &params, "5.199"),
            self.call_method_v("audio.searchPlaylists", &params, "5.199")
        );
        let mut first_err: Option<String> = None;
        let albums = match albums_res {
            Ok(resp) => resp
                .get("items")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().map(|i| self.map_playlist(i)).collect())
                .unwrap_or_default(),
            Err(e) => {
                first_err = Some(e);
                Vec::new()
            }
        };
        let playlists = match playlists_res {
            Ok(resp) => resp
                .get("items")
                .and_then(|v| v.as_array())
                .map(|arr| arr.iter().map(|i| self.map_playlist(i)).collect())
                .unwrap_or_default(),
            Err(e) => {
                if first_err.is_none() {
                    first_err = Some(e);
                }
                Vec::new()
            }
        };
        let error = if albums.is_empty() && playlists.is_empty() {
            first_err
        } else {
            None
        };
        VkSearchCollectionsResult {
            albums,
            playlists,
            error,
        }
    }

    pub async fn resolve_raw_audio(&self, track: &VkTrack, force_refresh: bool) -> ResolvedAudio {
        if track.is_radio.unwrap_or(false) || track.key.starts_with("radio_") {
            let raw_url = if track.url.starts_with("http://127.0.0.1:") {
                crate::media_proxy::unwrap_proxy_url(&track.url).unwrap_or_else(|| track.url.clone())
            } else {
                track.url.clone()
            };
            if raw_url.is_empty() {
                return ResolvedAudio {
                    ok: false,
                    error: Some("У радиостанции нет ссылки на поток".to_string()),
                    ..Default::default()
                };
            }
            return ResolvedAudio {
                ok: true,
                is_hls: Some(is_hls_url(&raw_url)),
                url: Some(raw_url),
                title: Some(track.title.clone()),
                artist: Some(track.artist.clone()),
                cover_url: Some(track.cover_url.clone()),
                lyrics_url: None,
                is_replaced: Some(false),
                error: None,
            };
        }

        if let Some(ref lp) = track.local_path {
            if !lp.is_empty() && Path::new(lp).exists() {
                return ResolvedAudio {
                    ok: true,
                    is_hls: Some(false),
                    url: Some(lp.clone()),
                    title: Some(track.title.clone()),
                    artist: Some(track.artist.clone()),
                    cover_url: Some(track.cover_url.clone()),
                    lyrics_url: track.lyrics_url.clone(),
                    is_replaced: Some(track.is_replaced),
                    error: None,
                };
            }
        }

        let mut track_clean = track.clone();
        if track_clean.url.starts_with("http://127.0.0.1:") {
            track_clean.url = crate::media_proxy::unwrap_proxy_url(&track_clean.url).unwrap_or_default();
        }

        let fck_settings = self.fck_runtime.get_settings();
        let matched = self
            .matcher
            .apply_to_track(track_clean.clone(), &fck_settings, |u| u.to_string());
        let audio_replaced = !matched.url.is_empty() && matched.url != track_clean.url;
        let has_valid = !matched.url.is_empty()
            && !matched.url.starts_with("http://127.0.0.1:")
            && (matched.url.starts_with("http://")
                || matched.url.starts_with("https://")
                || Path::new(&matched.url).exists());

        if has_valid && (audio_replaced || !force_refresh) {
            return ResolvedAudio {
                ok: true,
                is_hls: Some(is_hls_url(&matched.url)),
                url: Some(matched.url),
                title: Some(matched.title),
                artist: Some(matched.artist),
                cover_url: Some(matched.cover_url),
                lyrics_url: matched.lyrics_url,
                is_replaced: Some(matched.is_replaced),
                error: None,
            };
        }

        let audio_ref = match track.access_key {
            Some(ref ak) if !ak.is_empty() => format!("{}_{ak}", track.key),
            _ => track.key.clone(),
        };
        match self.call_method("audio.getById", &[("audios", audio_ref)]).await {
            Ok(res) => {
                let Some(fresh) = res.as_array().and_then(|a| a.first()) else {
                    return ResolvedAudio {
                        ok: false,
                        error: Some("Трек недоступен. Попробуйте подменить его через ⇄".to_string()),
                        ..Default::default()
                    };
                };
                let mapped = self.map_track_inner(fresh, track.is_in_library.unwrap_or(false), false);
                if mapped.url.is_empty() {
                    return ResolvedAudio {
                        ok: false,
                        error: Some("Трек изъят или заблокирован VK. Подмените его через ⇄".to_string()),
                        ..Default::default()
                    };
                }
                ResolvedAudio {
                    ok: true,
                    is_hls: Some(is_hls_url(&mapped.url)),
                    url: Some(mapped.url),
                    title: Some(mapped.title),
                    artist: Some(mapped.artist),
                    cover_url: Some(mapped.cover_url),
                    lyrics_url: mapped.lyrics_url,
                    is_replaced: Some(mapped.is_replaced),
                    error: None,
                }
            }
            Err(e) => ResolvedAudio {
                ok: false,
                error: Some(e),
                ..Default::default()
            },
        }
    }

    pub async fn resolve_audio(&self, track: &VkTrack, force_refresh: bool) -> ResolvedAudio {
        let mut res = self.resolve_raw_audio(track, force_refresh).await;
        if res.ok {
            if let Some(ref raw_url) = res.url {
                let proxied = self.proxy.resolve_media_url(raw_url);
                let hls = res.is_hls.unwrap_or(false) || is_hls_url(raw_url);
                res.is_hls = Some(hls);
                res.url = Some(proxied);
            }
        }
        res
    }

    pub async fn add_track(&self, track: &VkTrack) -> Result<Option<i64>, String> {
        let mut params = vec![
            ("audio_id", track.audio_id.to_string()),
            ("owner_id", track.owner_id.to_string()),
        ];
        if let Some(ref ak) = track.access_key {
            if !ak.is_empty() {
                params.push(("access_key", ak.clone()));
            }
        }
        self.call_method("audio.add", &params)
            .await
            .map(|v| v.as_i64())
    }

    pub async fn delete_track(&self, track: &VkTrack) -> Result<(), String> {
        self.call_method(
            "audio.delete",
            &[
                ("audio_id", track.audio_id.to_string()),
                ("owner_id", track.owner_id.to_string()),
            ],
        )
        .await
        .map(|_| ())
    }

    pub async fn add_to_playlist(
        &self,
        playlist_id: i64,
        owner_id: i64,
        track: &VkTrack,
    ) -> Result<(), String> {
        let audio_ref = match track.access_key {
            Some(ref ak) if !ak.trim().is_empty() => {
                format!("{}_{}_{}", track.owner_id, track.audio_id, ak.trim())
            }
            _ => format!("{}_{}", track.owner_id, track.audio_id),
        };
        self.call_method_v(
            "audio.addToPlaylist",
            &[
                ("owner_id", owner_id.to_string()),
                ("playlist_id", playlist_id.to_string()),
                ("audio_ids", audio_ref),
            ],
            "5.199",
        )
        .await
        .map(|_| ())
    }

    pub async fn create_playlist(
        &self,
        title: &str,
        track: Option<&VkTrack>,
    ) -> Result<VkPlaylist, String> {
        let clean_title = title.trim();
        if clean_title.is_empty() {
            return Err("Введите название плейлиста".to_string());
        }
        let uid = self
            .saved
            .read()
            .ok()
            .and_then(|g| g.as_ref().map(|s| s.user_id))
            .ok_or_else(|| "Требуется вход в VK".to_string())?;
        let resp = self
            .call_method_v(
                "audio.createPlaylist",
                &[("owner_id", uid.to_string()), ("title", clean_title.to_string())],
                "5.199",
            )
            .await?;
        let mut pl = self.map_playlist(&resp);
        if pl.playlist_id == 0 {
            return Err("VK не вернул созданный плейлист".to_string());
        }
        if pl.owner_id == 0 {
            pl.owner_id = uid;
            pl.key = format!("{}_{}", pl.owner_id, pl.playlist_id);
        }
        pl.can_edit = Some(true);
        if let Some(t) = track {
            if !t.is_radio.unwrap_or(false)
                && t.local_path.is_none()
                && self.add_to_playlist(pl.playlist_id, pl.owner_id, t).await.is_ok()
            {
                pl.total_count = pl.total_count.max(1);
            }
        }
        Ok(pl)
    }

    pub async fn follow_playlist(
        &self,
        owner_id: i64,
        playlist_id: i64,
        access_key: &str,
    ) -> Result<(), String> {
        let mut params = vec![
            ("owner_id", owner_id.to_string()),
            ("playlist_id", playlist_id.to_string()),
        ];
        if !access_key.trim().is_empty() {
            params.push(("access_key", access_key.trim().to_string()));
        }
        self.call_method_v("audio.followPlaylist", &params, "5.199")
            .await
            .map(|_| ())
    }

    pub async fn delete_playlist(&self, owner_id: i64, playlist_id: i64) -> Result<(), String> {
        self.call_method_v(
            "audio.deletePlaylist",
            &[
                ("owner_id", owner_id.to_string()),
                ("playlist_id", playlist_id.to_string()),
            ],
            "5.199",
        )
        .await
        .map(|_| ())
    }

    pub async fn set_broadcast(&self, audio_key: Option<&str>) -> Result<(), String> {
        let val = audio_key.unwrap_or("").trim().to_string();
        self.call_method_v("audio.setBroadcast", &[("audio", val)], "5.199")
            .await
            .map(|_| ())
    }

    pub async fn search_music_video(
        &self,
        artist: &str,
        title: &str,
        duration_sec: u64,
    ) -> crate::types::VkVideoSearchResult {
        let primary_artist = clean_video_primary_artist(artist);
        let clean_title = clean_video_title(title);
        if clean_title.is_empty() {
            return crate::types::VkVideoSearchResult::default();
        }
        let q1 = format!("{primary_artist} {clean_title}").trim().to_string();
        let mut collected: Vec<serde_json::Value> = Vec::new();
        let mut seen_ids: std::collections::HashSet<(i64, i64)> = std::collections::HashSet::new();
        let mut last_err: Option<String> = None;

        let push_items = |res: &serde_json::Value,
                          collected: &mut Vec<serde_json::Value>,
                          seen_ids: &mut std::collections::HashSet<(i64, i64)>| {
            if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                for item in items {
                    let oid = item.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(0);
                    let vid = item.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
                    if vid == 0 {
                        continue;
                    }
                    if seen_ids.insert((oid, vid)) {
                        collected.push(item.clone());
                    }
                }
            }
        };

        // CRITICAL: Never pass filters=mp4 — VK video.search returns 0 items with it!
        match self
            .call_method_v(
                "video.search",
                &[
                    ("q", q1.clone()),
                    ("count", "15".into()),
                    ("sort", "2".into()),
                ],
                "5.199",
            )
            .await
        {
            Ok(res) => push_items(&res, &mut collected, &mut seen_ids),
            Err(e) => last_err = Some(e),
        }

        let mut scored = filter_and_score_music_videos(&collected, artist, title, duration_sec);
        if scored.len() < 2 {
            let suffix = if has_cyrillic(&q1) {
                "клип"
            } else {
                "official video"
            };
            let q2 = format!("{q1} {suffix}");
            if let Ok(res) = self
                .call_method_v(
                    "video.search",
                    &[
                        ("q", q2),
                        ("count", "15".into()),
                        ("sort", "2".into()),
                    ],
                    "5.199",
                )
                .await
            {
                push_items(&res, &mut collected, &mut seen_ids);
                scored = filter_and_score_music_videos(&collected, artist, title, duration_sec);
            }
        }

        crate::types::VkVideoSearchResult {
            clips: scored,
            error: if last_err.is_some() && collected.is_empty() {
                last_err
            } else {
                None
            },
        }
    }

    pub async fn search_artists(&self, query: &str, count: usize) -> Vec<crate::types::VkArtistSummary> {
        let clean = query.trim();
        if clean.len() < 2 {
            return Vec::new();
        }
        let req_count = count.clamp(1, 25);
        let Ok(res) = self
            .call_method(
                "audio.searchArtists",
                &[("q", clean.to_string()), ("count", req_count.to_string())],
            )
            .await
        else {
            return Vec::new();
        };
        let Some(items) = res.get("items").and_then(|v| v.as_array()) else {
            return Vec::new();
        };
        items
            .iter()
            .take(req_count)
            .filter_map(|a| {
                let name = a
                    .get("name")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())?
                    .to_string();
                let id = a
                    .get("id")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(String::from);
                let mut photo_url = String::new();
                if let Some(arr) = a.get("photo").and_then(|v| v.as_array()) {
                    let mut best_w = -1i64;
                    for p in arr {
                        let w = p.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
                        if let Some(u) = p.get("url").and_then(|v| v.as_str()) {
                            if w >= best_w {
                                best_w = w;
                                photo_url = u.to_string();
                            }
                        }
                    }
                }
                if photo_url.is_empty() {
                    photo_url = pick_largest_photo(Some(a));
                }
                Some(crate::types::VkArtistSummary {
                    id,
                    name,
                    photo_url,
                })
            })
            .collect()
    }

    pub async fn get_recommendation_artists(&self) -> crate::types::VkRecomsArtistsResult {
        use std::collections::HashSet;
        let mut suggested: Vec<crate::types::VkArtistSummary> = Vec::new();
        let mut followed: Vec<crate::types::VkArtistSummary> = Vec::new();
        let mut seen_suggested: HashSet<String> = HashSet::new();
        let mut seen_followed: HashSet<String> = HashSet::new();

        let extract_artist_summary = |a: &Value| -> Option<(crate::types::VkArtistSummary, bool)> {
            let name = a
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())?
                .to_string();
            let id = a
                .get("id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(String::from);
            let mut photo_url = String::new();
            if let Some(arr) = a.get("photo").and_then(|v| v.as_array()) {
                let mut best_w = -1i64;
                for p in arr {
                    let w = p.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
                    if let Some(u) = p.get("url").and_then(|v| v.as_str()) {
                        if w >= best_w {
                            best_w = w;
                            photo_url = u.to_string();
                        }
                    }
                }
            }
            if photo_url.is_empty() {
                photo_url = pick_largest_photo(Some(a));
            }
            let is_followed = a.get("is_followed").and_then(|v| v.as_bool()).unwrap_or(false);
            Some((
                crate::types::VkArtistSummary {
                    id,
                    name,
                    photo_url,
                },
                is_followed,
            ))
        };

        let push_artist = |list: &mut Vec<crate::types::VkArtistSummary>,
                           seen: &mut HashSet<String>,
                           item: crate::types::VkArtistSummary| {
            let key = item
                .id
                .clone()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| item.name.to_lowercase());
            if let Some(existing) = list.iter_mut().find(|e| {
                let ek = e
                    .id
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| e.name.to_lowercase());
                ek == key || e.name.to_lowercase() == item.name.to_lowercase()
            }) {
                if existing.photo_url.is_empty() && !item.photo_url.is_empty() {
                    existing.photo_url = item.photo_url;
                }
                if existing.id.is_none() && item.id.is_some() {
                    existing.id = item.id;
                }
                return;
            }
            let name_key = format!("n:{}", item.name.to_lowercase());
            if seen.insert(key) && seen.insert(name_key) {
                list.push(item);
            }
        };

        // 1. Pull real artists from VK Audio catalog (main + explore sections)
        let cat_res = self
            .call_method_v("catalog.getAudio", &[("need_blocks", "1".into())], "5.199")
            .await;
        if let Ok(resp) = cat_res {
            let collect_from_val = |root: &Value,
                                    suggested: &mut Vec<crate::types::VkArtistSummary>,
                                    followed: &mut Vec<crate::types::VkArtistSummary>,
                                    seen_s: &mut HashSet<String>,
                                    seen_f: &mut HashSet<String>| {
                if let Some(arr) = root.get("artists").and_then(|v| v.as_array()) {
                    for a in arr {
                        if let Some((summary, is_fol)) = extract_artist_summary(a) {
                            if is_fol {
                                push_artist(followed, seen_f, summary.clone());
                            }
                            if !summary.photo_url.is_empty() {
                                push_artist(suggested, seen_s, summary);
                            }
                        }
                    }
                }
            };
            collect_from_val(
                &resp,
                &mut suggested,
                &mut followed,
                &mut seen_suggested,
                &mut seen_followed,
            );
            if let Some(catalog) = resp.get("catalog") {
                collect_from_val(
                    catalog,
                    &mut suggested,
                    &mut followed,
                    &mut seen_suggested,
                    &mut seen_followed,
                );
            }
        }

        // 2. Supplement with popular Russian & global VK artists if catalog had fewer than 25 with photos
        let with_photo_count = suggested.iter().filter(|a| !a.photo_url.is_empty()).count();
        if with_photo_count < 25 {
            let seeds: &[&str] = &[
                "ANNA ASTI",
                "MACAN",
                "Ramil'",
                "Miyagi & Эндшпиль",
                "JONY",
                "Три дня дождя",
                "Скриптонит",
                "Баста",
                "XOLIDAYBOY",
                "Zivert",
                "The Weeknd",
                "INSTASAMKA",
                "ЕГОР КРИД",
                "Markul",
                "МОТ",
                "Xcho",
                "Гио Пика",
                "10AGE",
                "Jah Khalib",
                "OG Buda",
                "MAYOT",
                "SALUKI",
                "Кишлак",
                "Платина",
                "Big Baby Tape",
            ];
            let futs = seeds.iter().map(|seed| async move {
                let found = self.search_artists(seed, 2).await;
                found
                    .into_iter()
                    .find(|a| !a.photo_url.is_empty())
            });
            let results = futures_util::future::join_all(futs).await;
            for item in results.into_iter().flatten() {
                push_artist(&mut suggested, &mut seen_suggested, item);
            }
        }

        crate::types::VkRecomsArtistsResult {
            suggested,
            followed,
            error: None,
        }
    }

    pub async fn get_vk_lyrics(&self, lyrics_id: Option<i64>) -> VkLyricsResult {
        let Some(id) = lyrics_id else {
            return VkLyricsResult::default();
        };
        if let Ok(res) = self
            .call_method("audio.getLyrics", &[("lyrics_id", id.to_string())])
            .await
        {
            if let Some(text) = res.get("text").and_then(|v| v.as_str()) {
                return VkLyricsResult {
                    lines: Some(text.lines().map(|l| l.trim().to_string()).collect()),
                    timestamps: Vec::new(),
                    source: "vk".to_string(),
                };
            }
        }
        VkLyricsResult::default()
    }

    fn parse_catalog_blocks(&self, resp: &Value, raw_blocks: &[Value]) -> Vec<VkCatalogBlock> {
        let mut audios_map: HashMap<String, VkTrack> = HashMap::new();
        if let Some(arr) = resp.get("audios").and_then(|v| v.as_array()) {
            for raw in arr {
                let t = self.map_track(raw, false);
                if !t.key.is_empty() {
                    audios_map.insert(t.key.clone(), t);
                }
            }
        }

        let mut playlists_map: HashMap<String, VkPlaylist> = HashMap::new();
        if let Some(arr) = resp.get("playlists").and_then(|v| v.as_array()) {
            for raw in arr {
                let p = self.map_playlist(raw);
                if !p.key.is_empty() {
                    playlists_map.insert(p.key.clone(), p);
                }
            }
        }

        let mut owners_map: HashMap<i64, (String, String)> = HashMap::new();
        if let Some(arr) = resp.get("profiles").and_then(|v| v.as_array()) {
            for u in arr {
                if let Some(id) = u.get("id").and_then(|v| v.as_i64()) {
                    let first = u.get("first_name").and_then(|v| v.as_str()).unwrap_or("");
                    let last = u.get("last_name").and_then(|v| v.as_str()).unwrap_or("");
                    let name = format!("{first} {last}").trim().to_string();
                    let photo = u
                        .get("photo_100")
                        .or_else(|| u.get("photo_50"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    owners_map.insert(id, (name, photo));
                }
            }
        }
        if let Some(arr) = resp.get("groups").and_then(|v| v.as_array()) {
            for g in arr {
                if let Some(id) = g.get("id").and_then(|v| v.as_i64()) {
                    let name = g
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let photo = g
                        .get("photo_100")
                        .or_else(|| g.get("photo_50"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    owners_map.insert(-id, (name, photo));
                }
            }
        }

        let mut rec_meta_map: HashMap<String, Value> = HashMap::new();
        if let Some(arr) = resp.get("recommended_playlists").and_then(|v| v.as_array()) {
            for raw in arr {
                let oid = raw.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(0);
                let id = raw.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
                rec_meta_map.insert(format!("{oid}_{id}"), raw.clone());
            }
        }

        let mut podcasts_map: HashMap<String, (String, String, String, i64, i64)> = HashMap::new();
        if let Some(arr) = resp.get("podcasts").and_then(|v| v.as_array()) {
            for raw in arr {
                let oid = raw.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(0);
                let id = raw.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
                let title = raw
                    .get("podcast_title")
                    .or_else(|| raw.get("title"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("Подкаст")
                    .replace('\u{00a0}', " ");
                let author = raw
                    .get("subtitle")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .replace('\u{00a0}', " ");
                let mut cover = String::new();
                if let Some(sizes) = raw
                    .get("thumbs")
                    .and_then(|v| v.as_array())
                    .and_then(|a| a.first())
                    .and_then(|t| t.get("sizes"))
                    .and_then(|v| v.as_array())
                {
                    let mut best_w = -1i64;
                    for s in sizes {
                        let w = s.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
                        if let Some(src) = s.get("src").and_then(|v| v.as_str()) {
                            if w >= best_w {
                                best_w = w;
                                cover = src.to_string();
                            }
                        }
                    }
                }
                podcasts_map.insert(format!("{oid}_{id}"), (title, author, cover, oid, id));
            }
        }

        let mut podcast_episodes_map: HashMap<String, VkTrack> = HashMap::new();
        if let Some(arr) = resp.get("podcast_episodes").and_then(|v| v.as_array()) {
            for raw in arr {
                let mut t = self.map_track(raw, false);
                if t.cover_url.is_empty() {
                    let mut best = String::new();
                    let mut best_w = -1i64;
                    if let Some(sizes) = raw
                        .get("podcast_info")
                        .and_then(|p| p.get("cover"))
                        .and_then(|c| c.get("sizes"))
                        .and_then(|v| v.as_array())
                    {
                        for s in sizes {
                            let w = s.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
                            if let Some(u) = s.get("url").and_then(|v| v.as_str()) {
                                if w >= best_w {
                                    best_w = w;
                                    best = u.to_string();
                                }
                            }
                        }
                    }
                    t.cover_url = best;
                }
                if !t.key.is_empty() {
                    podcast_episodes_map.insert(t.key.clone(), t);
                }
            }
        }

        let mut audiobooks_map: HashMap<String, VkPlaylist> = HashMap::new();
        if let Some(arr) = resp.get("audio_books").and_then(|v| v.as_array()) {
            for raw in arr {
                let id = raw.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
                if id == 0 {
                    continue;
                }
                let title = raw
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Аудиокнига")
                    .replace('\u{00a0}', " ");
                let author_name = raw
                    .get("authors")
                    .and_then(|v| v.as_array())
                    .map(|a| {
                        a.iter()
                            .filter_map(|x| x.get("name").and_then(|v| v.as_str()))
                            .collect::<Vec<_>>()
                            .join(", ")
                    })
                    .unwrap_or_default();
                let genre = raw
                    .get("main_genre")
                    .and_then(|g| g.get("name"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let dur_sec = raw.get("duration").and_then(|v| v.as_i64()).unwrap_or(0);
                let dur_str = if dur_sec > 0 {
                    format_duration_ru(dur_sec)
                } else {
                    String::new()
                };
                let subtitle = match (!genre.is_empty(), !dur_str.is_empty()) {
                    (true, true) => Some(format!("{genre} · {dur_str}")),
                    (true, false) => Some(genre.to_string()),
                    (false, true) => Some(dur_str),
                    (false, false) => None,
                };
                let mut cover_url = String::new();
                if let Some(covers) = raw.get("cover").and_then(|v| v.as_array()) {
                    let mut best_w = -1i64;
                    for c in covers {
                        let w = c.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
                        if let Some(u) = c.get("url").and_then(|v| v.as_str()) {
                            if w >= best_w {
                                best_w = w;
                                cover_url = u.to_string();
                            }
                        }
                    }
                }
                audiobooks_map.insert(
                    id.to_string(),
                    VkPlaylist {
                        key: format!("audiobook_{id}"),
                        owner_id: 0,
                        playlist_id: id,
                        access_hash: String::new(),
                        title,
                        subtitle,
                        author_name,
                        cover_url,
                        thumb_url: None,
                        total_count: 0,
                        main_color: None,
                        can_edit: Some(false),
                        year: None,
                        album_type: Some("audiobook".to_string()),
                        is_explicit: None,
                        plays: None,
                        is_following: None,
                        genres: None,
                    },
                );
            }
        }

        let mut radio_map: HashMap<String, VkTrack> = HashMap::new();
        let mut radio_order: Vec<VkTrack> = Vec::new();
        if let Some(arr) = resp.get("radio_stations").and_then(|v| v.as_array()) {
            for raw in arr {
                if raw.get("is_enabled").and_then(|v| v.as_bool()) == Some(false) {
                    continue;
                }
                let id = raw.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
                let stream_url = raw
                    .get("stream_url")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if id == 0 || stream_url.is_empty() {
                    continue;
                }
                let name = raw
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Радио")
                    .replace('\u{00a0}', " ");
                let cover = raw
                    .get("logo_url")
                    .or_else(|| raw.get("logo_png_url"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let bg_color = raw
                    .get("background_color")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .map(String::from);
                let track = VkTrack {
                    key: format!("radio_{id}"),
                    owner_id: -9999,
                    audio_id: id,
                    title: name,
                    subtitle: bg_color,
                    artist: "Онлайн-радио".to_string(),
                    artists: None,
                    album: None,
                    duration: 0.0,
                    cover_url: cover,
                    thumb_url: None,
                    date: None,
                    year: None,
                    genre_id: None,
                    url: self.proxy.resolve_media_url(&stream_url),
                    access_key: None,
                    lyrics_id: None,
                    lyrics_url: None,
                    is_replaced: false,
                    is_restricted: false,
                    is_in_library: Some(false),
                    local_path: None,
                    file_size_bytes: None,
                    is_radio: Some(true),
                    is_explicit: None,
                };
                radio_map.insert(id.to_string(), track.clone());
                radio_order.push(track);
            }
        }

        let mut blocks_out = Vec::new();
        let mut pending_title = String::new();
        let mut pending_subtitle: Option<String> = None;
        let mut pending_section_id: Option<String> = None;

        let extract_open_section_id = |blk_val: &Value| -> Option<String> {
            for field in ["actions", "buttons"] {
                if let Some(arr) = blk_val.get(field).and_then(|v| v.as_array()) {
                    for act in arr {
                        let is_open = act
                            .get("action")
                            .and_then(|x| x.get("type"))
                            .and_then(|v| v.as_str())
                            == Some("open_section");
                        if is_open {
                            if let Some(sid) = act
                                .get("section_id")
                                .and_then(|v| v.as_str())
                                .filter(|s| !s.is_empty())
                            {
                                return Some(sid.to_string());
                            }
                        }
                    }
                }
            }
            None
        };

        for blk in raw_blocks {
            let dtype = blk.get("data_type").and_then(|v| v.as_str()).unwrap_or("");
            let layout_obj = blk.get("layout");
            let layout = layout_obj
                .and_then(|l| l.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            if layout == "header" || layout == "header_extended" {
                let t = layout_obj
                    .and_then(|l| l.get("title"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .replace('\u{00a0}', " ")
                    .trim()
                    .to_string();
                let sub = layout_obj
                    .and_then(|l| l.get("subtitle"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.replace('\u{00a0}', " ").trim().to_string())
                    .filter(|s| !s.is_empty());
                let sec_id = extract_open_section_id(blk);
                if !t.is_empty() {
                    pending_title = t;
                    pending_subtitle = sub;
                    pending_section_id = sec_id;
                } else if sec_id.is_some() {
                    pending_section_id = sec_id;
                }
                continue;
            }

            if dtype == "catalog_banners" || layout == "separator" || dtype == "action" {
                continue;
            }

            let blk_id = blk
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            if dtype == "music_audios" {
                let mut tracks = Vec::new();
                if let Some(ids) = blk.get("audios_ids").and_then(|v| v.as_array()) {
                    for id_v in ids {
                        if let Some(raw_id) = id_v.as_str() {
                            let norm = normalize_entity_id(raw_id);
                            if let Some(t) = audios_map.get(&norm) {
                                tracks.push(t.clone());
                            }
                        }
                    }
                }
                if !tracks.is_empty() {
                    let sec_id = pending_section_id
                        .take()
                        .or_else(|| extract_open_section_id(blk));
                    blocks_out.push(VkCatalogBlock {
                        id: blk_id,
                        title: std::mem::take(&mut pending_title),
                        subtitle: pending_subtitle.take(),
                        section_id: sec_id,
                        data_type: "audios".to_string(),
                        layout,
                        tracks,
                        playlists: Vec::new(),
                        recommended_playlists: Vec::new(),
                    });
                }
            } else if dtype == "music_playlists" {
                let mut playlists = Vec::new();
                if let Some(ids) = blk.get("playlists_ids").and_then(|v| v.as_array()) {
                    for id_v in ids {
                        if let Some(raw_id) = id_v.as_str() {
                            let norm = normalize_entity_id(raw_id);
                            if let Some(p) = playlists_map.get(&norm) {
                                playlists.push(p.clone());
                            }
                        }
                    }
                }
                if !playlists.is_empty() {
                    blocks_out.push(VkCatalogBlock {
                        id: blk_id,
                        title: std::mem::take(&mut pending_title),
                        subtitle: pending_subtitle.take(),
                        section_id: pending_section_id.take(),
                        data_type: "playlists".to_string(),
                        layout,
                        tracks: Vec::new(),
                        playlists,
                        recommended_playlists: Vec::new(),
                    });
                }
            } else if dtype == "music_recommended_playlists" {
                let mut rec_list = Vec::new();
                if let Some(ids) = blk.get("playlists_ids").and_then(|v| v.as_array()) {
                    for id_v in ids {
                        let Some(raw_id) = id_v.as_str() else { continue };
                        let norm = normalize_entity_id(raw_id);
                        let Some(pl) = playlists_map.get(&norm) else { continue };
                        let meta = rec_meta_map.get(&norm);
                        let percentage = meta
                            .and_then(|m| m.get("percentage"))
                            .and_then(|v| v.as_f64())
                            .unwrap_or(0.0);
                        let percentage_title = meta
                            .and_then(|m| m.get("percentage_title"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("совпадение с вашим вкусом")
                            .replace('\u{00a0}', " ");
                        let color = meta
                            .and_then(|m| m.get("color"))
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .or(pl.main_color.as_deref())
                            .unwrap_or("#2b6cb0")
                            .to_string();
                        let cover_url = meta
                            .and_then(|m| m.get("cover"))
                            .and_then(|v| v.as_str())
                            .filter(|s| !s.is_empty())
                            .unwrap_or(&pl.cover_url)
                            .to_string();
                        let (owner_name, owner_photo) = owners_map
                            .get(&pl.owner_id)
                            .cloned()
                            .unwrap_or_else(|| (pl.author_name.clone(), String::new()));
                        let mut preview_tracks = Vec::new();
                        if let Some(aud_ids) = meta
                            .and_then(|m| m.get("audios"))
                            .and_then(|v| v.as_array())
                        {
                            for aid_v in aud_ids.iter().take(3) {
                                if let Some(aid_s) = aid_v.as_str() {
                                    let anorm = normalize_entity_id(aid_s);
                                    if let Some(t) = audios_map.get(&anorm) {
                                        preview_tracks.push(t.clone());
                                    }
                                }
                            }
                        }
                        rec_list.push(VkCatalogRecommendedPlaylist {
                            playlist: pl.clone(),
                            percentage,
                            percentage_title,
                            color,
                            cover_url,
                            owner_name,
                            owner_photo,
                            tracks: preview_tracks,
                        });
                    }
                }
                if !rec_list.is_empty() {
                    blocks_out.push(VkCatalogBlock {
                        id: blk_id,
                        title: std::mem::take(&mut pending_title),
                        subtitle: pending_subtitle.take(),
                        section_id: pending_section_id.take(),
                        data_type: "recommended_playlists".to_string(),
                        layout,
                        tracks: Vec::new(),
                        playlists: Vec::new(),
                        recommended_playlists: rec_list,
                    });
                }
            } else if dtype == "audio_content_cards" {
                let mut podcast_pls = Vec::new();
                if let Some(cards) = resp.get("audio_content_cards").and_then(|v| v.as_array()) {
                    for card in cards {
                        let etype = card.get("entity_type").and_then(|v| v.as_str()).unwrap_or("");
                        if etype != "podcasts" {
                            continue;
                        }
                        let eid = json_id_to_string(card.get("entity_id"));
                        let eoid = json_id_to_string(card.get("entity_owner_id"));
                        let key = format!("{eoid}_{eid}");
                        let note = card
                            .get("editor_annotation")
                            .and_then(|v| v.as_str())
                            .map(|s| s.replace('\u{00a0}', " ").trim().to_string())
                            .filter(|s| !s.is_empty());
                        if let Some((title, author, cover, oid, id)) = podcasts_map.get(&key) {
                            podcast_pls.push(VkPlaylist {
                                key: key.clone(),
                                owner_id: *oid,
                                playlist_id: *id,
                                access_hash: String::new(),
                                title: title.clone(),
                                subtitle: note,
                                author_name: author.clone(),
                                cover_url: cover.clone(),
                                thumb_url: None,
                                total_count: 0,
                                main_color: None,
                                can_edit: Some(false),
                                year: None,
                                album_type: Some("podcast".to_string()),
                                is_explicit: None,
                                plays: None,
                                is_following: None,
                                genres: None,
                            });
                        }
                    }
                }
                if !podcast_pls.is_empty() {
                    blocks_out.push(VkCatalogBlock {
                        id: blk_id,
                        title: std::mem::take(&mut pending_title),
                        subtitle: pending_subtitle.take(),
                        section_id: pending_section_id.take(),
                        data_type: "playlists".to_string(),
                        layout: "podcast_cards".to_string(),
                        tracks: Vec::new(),
                        playlists: podcast_pls,
                        recommended_playlists: Vec::new(),
                    });
                }
            } else if dtype == "podcasts" {
                let mut podcast_pls = Vec::new();
                if let Some(ids) = blk.get("podcast_items_ids").and_then(|v| v.as_array()) {
                    for id_v in ids {
                        if let Some(raw_id) = id_v.as_str() {
                            if let Some((title, author, cover, oid, id)) = podcasts_map.get(raw_id) {
                                podcast_pls.push(VkPlaylist {
                                    key: raw_id.to_string(),
                                    owner_id: *oid,
                                    playlist_id: *id,
                                    access_hash: String::new(),
                                    title: title.clone(),
                                    subtitle: if author.is_empty() { None } else { Some(author.clone()) },
                                    author_name: author.clone(),
                                    cover_url: cover.clone(),
                                    thumb_url: None,
                                    total_count: 0,
                                    main_color: None,
                                    can_edit: Some(false),
                                    year: None,
                                    album_type: Some("podcast".to_string()),
                                    is_explicit: None,
                                    plays: None,
                                    is_following: None,
                                    genres: None,
                                });
                            }
                        }
                    }
                }
                if !podcast_pls.is_empty() {
                    blocks_out.push(VkCatalogBlock {
                        id: blk_id,
                        title: if pending_title.is_empty() {
                            "Подкасты".to_string()
                        } else {
                            std::mem::take(&mut pending_title)
                        },
                        subtitle: pending_subtitle.take(),
                        section_id: pending_section_id.take(),
                        data_type: "playlists".to_string(),
                        layout: "podcast_cards".to_string(),
                        tracks: Vec::new(),
                        playlists: podcast_pls,
                        recommended_playlists: Vec::new(),
                    });
                }
            } else if dtype == "podcast_episodes" {
                let mut eps = Vec::new();
                if let Some(ids) = blk.get("podcast_episodes_ids").and_then(|v| v.as_array()) {
                    for id_v in ids {
                        if let Some(raw_id) = id_v.as_str() {
                            let norm = normalize_entity_id(raw_id);
                            if let Some(t) = podcast_episodes_map.get(&norm) {
                                eps.push(t.clone());
                            }
                        }
                    }
                }
                if !eps.is_empty() {
                    blocks_out.push(VkCatalogBlock {
                        id: blk_id,
                        title: if pending_title.is_empty() {
                            "Выпуски подкастов".to_string()
                        } else {
                            std::mem::take(&mut pending_title)
                        },
                        subtitle: pending_subtitle.take(),
                        section_id: pending_section_id.take(),
                        data_type: "audios".to_string(),
                        layout: "podcast_episodes".to_string(),
                        tracks: eps,
                        playlists: Vec::new(),
                        recommended_playlists: Vec::new(),
                    });
                }
            } else if dtype == "audio_books" {
                let mut books = Vec::new();
                if let Some(ids) = blk.get("audio_book_ids").and_then(|v| v.as_array()) {
                    for id_v in ids {
                        let sid = json_id_to_string(Some(id_v));
                        if let Some(b) = audiobooks_map.get(&sid) {
                            books.push(b.clone());
                        }
                    }
                }
                if !books.is_empty() {
                    blocks_out.push(VkCatalogBlock {
                        id: blk_id,
                        title: if pending_title.is_empty() {
                            "Аудиокниги".to_string()
                        } else {
                            std::mem::take(&mut pending_title)
                        },
                        subtitle: pending_subtitle.take(),
                        section_id: pending_section_id.take(),
                        data_type: "playlists".to_string(),
                        layout: "audiobooks".to_string(),
                        tracks: Vec::new(),
                        playlists: books,
                        recommended_playlists: Vec::new(),
                    });
                }
            } else if dtype == "radiostations" {
                let mut stations = Vec::new();
                if let Some(ids) = blk.get("radio_stations_ids").and_then(|v| v.as_array()) {
                    for id_v in ids {
                        let sid = json_id_to_string(Some(id_v));
                        if let Some(st) = radio_map.get(&sid) {
                            stations.push(st.clone());
                        }
                    }
                }
                if stations.is_empty() && !radio_order.is_empty() {
                    stations = radio_order.clone();
                }
                if !stations.is_empty() {
                    blocks_out.push(VkCatalogBlock {
                        id: blk_id,
                        title: if pending_title.is_empty() {
                            "Радиостанции".to_string()
                        } else {
                            std::mem::take(&mut pending_title)
                        },
                        subtitle: pending_subtitle.take(),
                        section_id: pending_section_id.take(),
                        data_type: "audios".to_string(),
                        layout: "radio_stations".to_string(),
                        tracks: stations,
                        playlists: Vec::new(),
                        recommended_playlists: Vec::new(),
                    });
                }
            }
        }

        blocks_out
    }

    pub async fn get_catalog(&self, section_id: Option<&str>) -> VkCatalogResult {
        if let Some(sid) = section_id.map(str::trim).filter(|s| !s.is_empty()) {
            match self
                .call_method_v(
                    "catalog.getSection",
                    &[("section_id", sid.to_string()), ("need_blocks", "1".into())],
                    "5.199",
                )
                .await
            {
                Ok(resp) => {
                    let raw_blocks = resp
                        .get("section")
                        .and_then(|s| s.get("blocks"))
                        .and_then(|v| v.as_array())
                        .cloned()
                        .unwrap_or_default();
                    let blocks = self.parse_catalog_blocks(&resp, &raw_blocks);
                    return VkCatalogResult {
                        sections: Vec::new(),
                        active_section_id: sid.to_string(),
                        submixes: Vec::new(),
                        blocks,
                        error: None,
                    };
                }
                Err(e) => {
                    return VkCatalogResult {
                        error: Some(e),
                        ..Default::default()
                    };
                }
            }
        }

        let Some(uid) = self.saved.read().ok().and_then(|g| g.as_ref().map(|s| s.user_id)) else {
            return VkCatalogResult {
                error: Some("Требуется вход в VK".to_string()),
                ..Default::default()
            };
        };
        match self
            .call_method_v(
                "catalog.getAudio",
                &[("need_blocks", "1".into()), ("owner_id", uid.to_string())],
                "5.199",
            )
            .await
        {
            Ok(resp) => {
                let raw_sections = resp
                    .get("catalog")
                    .and_then(|c| c.get("sections"))
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let sections: Vec<VkCatalogSectionMeta> = raw_sections
                    .iter()
                    .filter_map(|s| {
                        let id = s.get("id").and_then(|v| v.as_str())?;
                        let title = s
                            .get("title")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .replace('\u{00a0}', " ");
                        Some(VkCatalogSectionMeta {
                            id: id.to_string(),
                            title,
                        })
                    })
                    .collect();
                let first_sec = raw_sections
                    .iter()
                    .find(|s| {
                        s.get("title")
                            .and_then(|v| v.as_str())
                            .map(|t| t.trim().eq_ignore_ascii_case("главная") || t.to_lowercase().contains("главная"))
                            .unwrap_or(false)
                    })
                    .or_else(|| raw_sections.first());
                let active_section_id = first_sec
                    .and_then(|s| s.get("id").and_then(|v| v.as_str()))
                    .unwrap_or("")
                    .to_string();
                let raw_blocks = first_sec
                    .and_then(|s| s.get("blocks"))
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                let submixes = parse_submixes(&raw_blocks);
                let mut blocks = self.parse_catalog_blocks(&resp, &raw_blocks);
                // Ensure VK's personal "Для вас" playlist (-21) appears first in "Собрано алгоритмами"
                if let Some(algo_blk) = blocks
                    .iter_mut()
                    .find(|b| b.data_type == "playlists" && b.layout == "recomms_slider")
                {
                    if !algo_blk.playlists.iter().any(|p| p.playlist_id == -21) {
                        if let Ok(for_you_raw) = self
                            .call_method_v(
                                "audio.getPlaylistById",
                                &[("owner_id", uid.to_string()), ("playlist_id", "-21".into())],
                                "5.199",
                            )
                            .await
                        {
                            let mut pl = self.map_playlist(&for_you_raw);
                            if pl.playlist_id != 0 {
                                if pl.main_color.is_none() {
                                    pl.main_color = Some("#0077FF".to_string());
                                }
                                if pl.author_name.is_empty() && pl.subtitle.is_none() {
                                    pl.subtitle = Some("Персональная подборка VK".to_string());
                                }
                                algo_blk.playlists.insert(0, pl);
                            }
                        }
                    }
                }
                VkCatalogResult {
                    sections,
                    active_section_id,
                    submixes,
                    blocks,
                    error: None,
                }
            }
            Err(e) => VkCatalogResult {
                error: Some(e),
                ..Default::default()
            },
        }
    }

    pub async fn get_stream_mix_settings(&self) -> VkMixSettingsResult {
        match self
            .call_method_v("audio.getStreamMixSettings", &[("mix_id", "common".into())], "5.199")
            .await
        {
            Ok(resp) => {
                let st = resp.get("settings").unwrap_or(&resp);
                let title = st
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Настроить VK Микс")
                    .replace('\u{00a0}', " ");
                let categories = st
                    .get("mix_categories")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|c| {
                                let id = c.get("id").and_then(|v| v.as_str())?.to_string();
                                let ctitle = c
                                    .get("title")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .replace('\u{00a0}', " ");
                                let ctype = c
                                    .get("type")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("")
                                    .to_string();
                                let options = c
                                    .get("options")
                                    .and_then(|v| v.as_array())
                                    .map(|oarr| {
                                        oarr.iter()
                                            .filter_map(|o| {
                                                let oid = o.get("id").and_then(|v| v.as_str())?.to_string();
                                                let otitle = o
                                                    .get("title")
                                                    .and_then(|v| v.as_str())
                                                    .unwrap_or("")
                                                    .replace('\u{00a0}', " ");
                                                let selected = o
                                                    .get("selected")
                                                    .and_then(|v| v.as_bool())
                                                    .unwrap_or(false);
                                                Some(VkMixOption {
                                                    id: oid,
                                                    title: otitle,
                                                    selected,
                                                })
                                            })
                                            .collect()
                                    })
                                    .unwrap_or_default();
                                Some(VkMixCategory {
                                    id,
                                    title: ctitle,
                                    cat_type: ctype,
                                    options,
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                VkMixSettingsResult {
                    title,
                    categories,
                    error: None,
                }
            }
            Err(e) => VkMixSettingsResult {
                error: Some(e),
                ..Default::default()
            },
        }
    }

    pub async fn get_stream_mix_audios(
        &self,
        settings: Option<HashMap<String, Vec<String>>>,
        count: usize,
        mix_id: Option<&str>,
        entity_id: Option<&str>,
        exclude_keys: &[String],
    ) -> VkSectionResult {
        let active_mix_id = mix_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("common");
        let active_entity_id = entity_id.map(str::trim).filter(|s| !s.is_empty());
        let target = count.clamp(5, 30);
        let settings_json = if active_mix_id == "common" {
            settings
                .as_ref()
                .map(|m| {
                    let mut clean = serde_json::Map::new();
                    for (k, v) in m {
                        let vals: Vec<Value> = v
                            .iter()
                            .filter(|s| !s.trim().is_empty())
                            .map(|s| Value::String(s.trim().to_string()))
                            .collect();
                        if !vals.is_empty() {
                            clean.insert(k.clone(), Value::Array(vals));
                        }
                    }
                    if clean.is_empty() {
                        String::new()
                    } else {
                        Value::Object(clean).to_string()
                    }
                })
                .unwrap_or_default()
        } else {
            String::new()
        };

        let mut seen: HashSet<String> = exclude_keys.iter().cloned().collect();
        let mut seen_meta: HashSet<(String, String)> = HashSet::new();
        let mut tracks: Vec<VkTrack> = Vec::new();
        let mut failed_first = false;
        let mut empty_streak = 0usize;

        for attempt in 0..4 {
            if attempt >= 1 {
                tokio::time::sleep(std::time::Duration::from_millis(120)).await;
            }
            let req_count = target.min(15).to_string();
            let mut params = vec![("mix_id", active_mix_id.to_string()), ("count", req_count)];
            if let Some(eid) = active_entity_id {
                params.push(("entity_id", eid.to_string()));
            }
            if !settings_json.is_empty() {
                params.push(("settings", settings_json.clone()));
            }
            match self
                .call_method_v("audio.getStreamMixAudios", &params, "5.199")
                .await
            {
                Ok(resp) => {
                    let items = resp.as_array().cloned().unwrap_or_default();
                    if items.is_empty() {
                        break;
                    }
                    let mut added_this_round = 0usize;
                    for raw in items {
                        let t = self.map_track(&raw, false);
                        if t.key.is_empty() || !seen.insert(t.key.clone()) {
                            continue;
                        }
                        if t.is_restricted && t.url.is_empty() {
                            continue;
                        }
                        let meta_key = (
                            t.artist.trim().to_lowercase(),
                            t.title.trim().to_lowercase(),
                        );
                        if !meta_key.0.is_empty() && !meta_key.1.is_empty() && !seen_meta.insert(meta_key) {
                            continue;
                        }
                        tracks.push(t);
                        added_this_round += 1;
                    }
                    if added_this_round == 0 {
                        empty_streak += 1;
                    } else {
                        empty_streak = 0;
                    }
                    if (attempt == 0 && tracks.len() >= 5 && target <= 10)
                        || tracks.len() >= target
                        || empty_streak >= 2
                    {
                        break;
                    }
                }
                Err(_) => {
                    if attempt == 0 {
                        failed_first = true;
                    }
                    break;
                }
            }
        }

        // If StreamMix returned too few unique tracks after dedup/exclude, supplement from VK recommendations
        if !failed_first && tracks.len() < target / 2 {
            let rec_offset = ((exclude_keys.len() * 7) % 120) as i64;
            if let Ok(rec_res) = self
                .call_method(
                    "audio.getRecommendations",
                    &[
                        ("offset", rec_offset.to_string()),
                        ("count", (target * 2).min(40).to_string()),
                        ("shuffle", "1".to_string()),
                    ],
                )
                .await
            {
                if let Some(items) = rec_res.get("items").and_then(|v| v.as_array()) {
                    let mut extras: Vec<VkTrack> = Vec::new();
                    for raw in items {
                        let t = self.map_track(raw, false);
                        if t.key.is_empty() || !seen.insert(t.key.clone()) {
                            continue;
                        }
                        if t.is_restricted && t.url.is_empty() {
                            continue;
                        }
                        let meta_key = (
                            t.artist.trim().to_lowercase(),
                            t.title.trim().to_lowercase(),
                        );
                        if !meta_key.0.is_empty() && !meta_key.1.is_empty() && !seen_meta.insert(meta_key) {
                            continue;
                        }
                        extras.push(t);
                    }
                    // Lightweight pseudo-rotation so fresh recommendations aren't identical order
                    if !extras.is_empty() {
                        let seed = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.subsec_nanos() as usize)
                            .unwrap_or(0);
                        let elen = extras.len();
                        for i in (1..elen).rev() {
                            let j = (seed.wrapping_mul(1103515245).wrapping_add(i * 12345)) % (i + 1);
                            extras.swap(i, j);
                        }
                        let need = target.saturating_sub(tracks.len());
                        tracks.extend(extras.into_iter().take(need));
                    }
                }
            }
        }

        if failed_first || (tracks.is_empty() && exclude_keys.is_empty()) {
            // Automatic fallback (e.g., Kate Mobile tokens that lack StreamMix access)
            let mut fallback_cfg = WaveConfig::default();
            if let Some(ref m) = settings {
                if let Some(v) = m.get("vibes").and_then(|a| a.first()) {
                    fallback_cfg.mood = match v.as_str() {
                        "active" => "energetic".to_string(),
                        other => other.to_string(),
                    };
                }
                if let Some(r) = m.get("recognitions").and_then(|a| a.first()) {
                    fallback_cfg.familiarity = match r.as_str() {
                        "known" => "familiar".to_string(),
                        "unknown" => "unfamiliar".to_string(),
                        "fresh" => "new".to_string(),
                        _ => "any".to_string(),
                    };
                }
                if let Some(l) = m.get("langs").and_then(|a| a.first()) {
                    fallback_cfg.language = match l.as_str() {
                        "international" => "foreign".to_string(),
                        other => other.to_string(),
                    };
                }
            }
            return self.get_wave_tracks(&fallback_cfg, exclude_keys).await;
        }

        let len = tracks.len() as i64;
        VkSectionResult {
            tracks,
            playlists: Vec::new(),
            next_offset: len,
            has_more: true,
            error: None,
        }
    }
}

fn format_duration_ru(sec: i64) -> String {
    if sec <= 0 {
        return String::new();
    }
    let hours = sec / 3600;
    let mins = (sec % 3600) / 60;
    if hours > 0 && mins > 0 {
        format!("{hours} ч {mins} мин")
    } else if hours > 0 {
        format!("{hours} ч")
    } else {
        format!("{} мин", mins.max(1))
    }
}

fn json_id_to_string(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn parse_submixes(raw_blocks: &[Value]) -> Vec<VkCatalogSubmix> {
    let mut out = Vec::new();
    for blk in raw_blocks {
        let dtype = blk.get("data_type").and_then(|v| v.as_str()).unwrap_or("");
        if dtype != "audio_stream_mixes" {
            continue;
        }
        let Some(actions) = blk.get("actions").and_then(|v| v.as_array()) else {
            continue;
        };
        for act in actions {
            let title = act
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .replace('\u{00a0}', " ")
                .trim()
                .to_string();
            let mix_id = act
                .get("mix_id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let entity_id = json_id_to_string(act.get("entity_id"));
            if title.is_empty() || mix_id.is_empty() {
                continue;
            }
            let style = act
                .get("action")
                .and_then(|a| a.get("style"))
                .and_then(|v| v.as_str())
                .unwrap_or("default")
                .to_string();
            let mut image_url = String::new();
            if let Some(imgs) = act.get("images").and_then(|v| v.as_array()) {
                let mut best_url = String::new();
                let mut best_score = i64::MAX;
                for img in imgs {
                    let Some(u) = img.get("url").and_then(|v| v.as_str()) else {
                        continue;
                    };
                    if u.is_empty() {
                        continue;
                    }
                    let w = img.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
                    let score = if (100..=300).contains(&w) {
                        (160 - w).abs()
                    } else if w > 0 && w < 100 {
                        200 + (100 - w)
                    } else {
                        400 + (w - 300).abs()
                    };
                    if score < best_score {
                        best_score = score;
                        best_url = u.to_string();
                    }
                }
                image_url = best_url;
            }
            out.push(VkCatalogSubmix {
                title,
                mix_id,
                entity_id,
                image_url,
                style,
            });
        }
    }
    out
}

fn normalize_entity_id(raw: &str) -> String {
    let mut parts = raw.split('_');
    match (parts.next(), parts.next()) {
        (Some(a), Some(b)) => format!("{a}_{b}"),
        _ => raw.to_string(),
    }
}

fn has_cyrillic(s: &str) -> bool {
    s.chars().any(|c| ('\u{0400}'..='\u{04FF}').contains(&c))
}

fn genre_slug_to_vk_id(slug: &str) -> Option<i64> {
    match slug {
        "rock" => Some(1),
        "pop" => Some(2),
        "hiphop" | "rap" => Some(3),
        "calm" | "easy" => Some(4),
        "dance" | "party" => Some(5),
        "instrumental" => Some(6),
        "metal" => Some(7),
        "jazz" => Some(9),
        "classical" => Some(16),
        "indie" => Some(17),
        "electronic" => Some(22),
        _ => None,
    }
}

fn norm_video_text(s: &str) -> String {
    let lower = s.to_lowercase().replace('ё', "е");
    let mut out = String::with_capacity(lower.len());
    for ch in lower.chars() {
        if ch.is_alphanumeric() {
            out.push(ch);
        } else {
            out.push(' ');
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn strip_brackets_and_feat(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut depth_p = 0i32;
    let mut depth_b = 0i32;
    for ch in s.chars() {
        match ch {
            '(' => depth_p += 1,
            ')' => depth_p = (depth_p - 1).max(0),
            '[' => depth_b += 1,
            ']' => depth_b = (depth_b - 1).max(0),
            _ if depth_p == 0 && depth_b == 0 => out.push(ch),
            _ => {}
        }
    }
    let cleaned = out.trim();
    let lower = cleaned.to_lowercase();
    for marker in [" feat.", " feat ", " ft.", " ft ", " featuring "] {
        if let Some(idx) = lower.find(marker) {
            return cleaned[..idx].trim().to_string();
        }
    }
    cleaned.to_string()
}

fn clean_video_primary_artist(artist: &str) -> String {
    let parts = [",", "&", " feat.", " feat ", " ft.", " ft ", "×", " x "];
    let mut best = artist.trim();
    for sep in parts {
        if let Some(idx) = best.to_lowercase().find(sep) {
            best = best[..idx].trim();
        }
    }
    best.to_string()
}

fn clean_video_title(title: &str) -> String {
    let stripped = strip_brackets_and_feat(title);
    if stripped.is_empty() {
        title.trim().to_string()
    } else {
        stripped
    }
}

fn significant_tokens(s: &str) -> Vec<String> {
    const STOP: &[&str] = &["feat", "ft", "featuring", "and", "the", "a", "an", "x", "и", "в", "на", "с"];
    let norm = norm_video_text(s);
    let all: Vec<String> = norm.split_whitespace().map(String::from).collect();
    let filtered: Vec<String> = all
        .iter()
        .filter(|t| t.len() >= 2 && !STOP.contains(&t.as_str()))
        .cloned()
        .collect();
    if filtered.is_empty() {
        all
    } else {
        filtered
    }
}

fn pick_best_video_stream(files: &serde_json::Value) -> Option<(String, bool, String)> {
    let candidates = [
        ("mp4_720", false, "720p"),
        ("mp4_480", false, "480p"),
        ("mp4_1080", false, "1080p"),
        ("mp4_360", false, "360p"),
        ("hls", true, "HLS"),
        ("hls_ondemand", true, "HLS"),
    ];
    for (key, is_hls, label) in candidates {
        if let Some(url) = files.get(key).and_then(|v| v.as_str()) {
            let trimmed = url.trim();
            if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
                return Some((trimmed.to_string(), is_hls, label.to_string()));
            }
        }
    }
    None
}

fn pick_video_thumb(item: &serde_json::Value) -> String {
    if let Some(arr) = item.get("image").and_then(|v| v.as_array()) {
        let mut best_url = String::new();
        let mut best_score = i64::MAX;
        for im in arr {
            let Some(u) = im.get("url").and_then(|v| v.as_str()) else {
                continue;
            };
            let w = im.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
            let score = (w - 480).abs();
            if score < best_score {
                best_score = score;
                best_url = u.to_string();
            }
        }
        if !best_url.is_empty() {
            return best_url;
        }
    }
    item.get("photo_320")
        .or_else(|| item.get("photo_130"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

fn score_music_video_item(
    video_title: &str,
    video_dur: u64,
    views: u64,
    is_hls: bool,
    artist: &str,
    title: &str,
    duration_sec: u64,
) -> Option<f64> {
    let norm_vid = norm_video_text(video_title);
    if norm_vid.is_empty() {
        return None;
    }

    const REJECT: &[&str] = &[
        "slowed", "reverb", "speed up", "sped up", "nightcore", "минус", "караоке",
        "karaoke", "сведение", "fl studio", "разбор", "на гитаре", "аккорды", "урок",
        "реакция", "reaction", "обзор", "кавер", "cover", "мэшап", "mashup", "подборка",
        "топ 10", "топ 15", "топ 20", "snippet", "сниппет", "пародия", "parody",
        "1 hour", "10 hours", "edit", "эдит", "amv", "тизер", "teaser", "трейлер",
        "trailer", "fan", "фан", "tiktok", "тикток", "type beat", "интервью", "interview",
        "стрим", "stream", "подкаст", "podcast", "концерт", "выступление", "lyric",
        "lyrics", "текст", "аудио", "audio", "visualizer", "визуализатор", "remix",
        "ремикс", "8d", "live",
    ];
    let padded_vid = format!(" {norm_vid} ");
    for bad in REJECT {
        if padded_vid.contains(&format!(" {bad} ")) || (bad.contains(' ') && norm_vid.contains(bad)) {
            return None;
        }
    }

    let max_dur = duration_sec.max(180).saturating_mul(2).saturating_add(120).min(720);
    if video_dur < 45 || video_dur > max_dur {
        return None;
    }

    let vid_tokens: std::collections::HashSet<&str> = norm_vid.split_whitespace().collect();
    let title_tokens = significant_tokens(&clean_video_title(title));
    if title_tokens.is_empty() {
        return None;
    }

    let title_hits = title_tokens
        .iter()
        .filter(|t| vid_tokens.contains(t.as_str()))
        .count();
    let title_ok = if title_tokens.len() <= 2 {
        title_hits == title_tokens.len()
    } else {
        (title_hits as f64) / (title_tokens.len() as f64) >= 0.85
    };
    if !title_ok {
        return None;
    }

    let artist_tokens = significant_tokens(artist);
    let artist_hit = artist_tokens
        .iter()
        .any(|t| vid_tokens.contains(t.as_str()));
    if !artist_hit {
        return None;
    }

    let mut has_official_kw = false;
    let mut score = 10.0;
    for good in ["official video", "official music video", "music video", "клип", "премьера", "mv"] {
        if padded_vid.contains(&format!(" {good} ")) || (good.contains(' ') && norm_vid.contains(good)) {
            score += 40.0;
            has_official_kw = true;
            break;
        }
    }
    let close_dur = duration_sec > 0 && (video_dur as i64 - duration_sec as i64).abs() <= 45;
    if close_dur {
        score += 25.0;
    }
    if !has_official_kw && !(views >= 15_000 && close_dur) {
        return None;
    }
    if !is_hls {
        score += 15.0;
    }
    score += ((views.max(1) as f64).log10()) * 4.0;
    if score < 55.0 {
        return None;
    }
    Some(score)
}

fn filter_and_score_music_videos(
    items: &[serde_json::Value],
    artist: &str,
    title: &str,
    duration_sec: u64,
) -> Vec<crate::types::VkVideoClip> {
    let mut ranked: Vec<(f64, crate::types::VkVideoClip)> = Vec::new();
    let mut seen_urls: std::collections::HashSet<String> = std::collections::HashSet::new();

    for item in items {
        let Some(files) = item.get("files") else {
            continue;
        };
        let Some((video_url, is_hls, quality)) = pick_best_video_stream(files) else {
            continue;
        };
        let vtitle = item
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let vdur = item.get("duration").and_then(|v| v.as_u64()).unwrap_or(0);
        let views = item.get("views").and_then(|v| v.as_u64()).unwrap_or(0);

        let Some(score) = score_music_video_item(&vtitle, vdur, views, is_hls, artist, title, duration_sec) else {
            continue;
        };
        let url_key = video_url.split('?').next().unwrap_or(&video_url).to_string();
        if !seen_urls.insert(url_key) {
            continue;
        }
        let oid = item.get("owner_id").and_then(|v| v.as_i64()).unwrap_or(0);
        let vid = item.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
        ranked.push((
            score,
            crate::types::VkVideoClip {
                id: format!("{oid}_{vid}"),
                owner_id: oid,
                title: vtitle,
                duration: vdur,
                views,
                thumbnail_url: pick_video_thumb(item),
                video_url,
                is_hls,
                quality,
            },
        ));
    }

    ranked.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    ranked.into_iter().take(8).map(|(_, c)| c).collect()
}

fn pick_largest_image_url(arr: Option<&Vec<Value>>) -> String {
    let Some(items) = arr else {
        return String::new();
    };
    let mut best = String::new();
    let mut best_w = -1i64;
    for item in items {
        let w = item.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
        if let Some(u) = item.get("url").and_then(|v| v.as_str()) {
            if !u.is_empty() && w >= best_w {
                best_w = w;
                best = u.to_string();
            }
        }
    }
    best
}

fn extract_playlist_genres(raw: &Value) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    let mut push_name = |name: &str| {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return;
        }
        if !out.iter().any(|x| x.eq_ignore_ascii_case(trimmed)) {
            out.push(trimmed.to_string());
        }
    };
    if let Some(arr) = raw.get("genres").and_then(|v| v.as_array()) {
        for g in arr {
            if let Some(name) = g.get("name").and_then(|v| v.as_str()) {
                push_name(name);
            }
        }
    }
    if let Some(name) = raw
        .get("main_genre")
        .and_then(|v| v.get("name"))
        .and_then(|v| v.as_str())
    {
        push_name(name);
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

fn parse_mini_app_link(action_url: &str) -> (Option<i64>, Option<String>) {
    let trimmed = action_url.trim();
    if trimmed.is_empty() {
        return (None, None);
    }
    let app_re = Regex::new(r"vk\.(?:com|ru)/app(\d+)").unwrap();
    let app_id = app_re
        .captures(trimmed)
        .and_then(|c| c.get(1))
        .and_then(|m| m.as_str().parse::<i64>().ok());
    let hash = trimmed
        .split_once('#')
        .map(|(_, h)| h.trim())
        .filter(|h| !h.is_empty())
        .map(String::from);
    (app_id, hash)
}

fn extract_artist_domain_from_url(url: &str) -> Option<String> {
    let re = Regex::new(r"/artist/([^/?#]+)").unwrap();
    re.captures(url)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .filter(|s| !s.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn artist_link_helpers_work() {
        let (app_id, hash) = parse_mini_app_link(
            "https://vk.com/app54108054#artist_id=8005914649089254481&sourse=musician_card",
        );
        assert_eq!(app_id, Some(54108054));
        assert_eq!(
            hash.as_deref(),
            Some("artist_id=8005914649089254481&sourse=musician_card")
        );
        assert_eq!(parse_mini_app_link("https://vk.com/kishlak_official"), (None, None));
        assert_eq!(
            extract_artist_domain_from_url("https://vk.com/artist/semsotsem?foo=1"),
            Some("semsotsem".to_string())
        );
        assert_eq!(
            extract_artist_domain_from_url("https://vk.com/kishlak_official"),
            None
        );
    }

    #[test]
    fn wave_helpers_work() {
        assert!(has_cyrillic("Привет мир"));
        assert!(!has_cyrillic("Hello World"));
        assert_eq!(genre_slug_to_vk_id("rock"), Some(1));
        assert_eq!(genre_slug_to_vk_id("pop"), Some(2));
        assert_eq!(genre_slug_to_vk_id("hiphop"), Some(3));
        assert_eq!(genre_slug_to_vk_id("electronic"), Some(22));
        assert_eq!(genre_slug_to_vk_id("phonk"), None);
    }

    #[test]
    fn music_video_strict_matcher_works() {
        // Exact official clip match with co-artists
        let ok = score_music_video_item(
            "Платина & OG Buda - Это не любовь (Official Video)",
            223,
            1200,
            false,
            "Платина feat. OG Buda",
            "Это не любовь",
            220,
        );
        assert!(ok.is_some());

        // Popular clip without explicit "official video" keyword still accepted if artist matches & views >= 15k
        let popular_ok = score_music_video_item(
            "Платина & OG Buda - Это не любовь",
            223,
            25000,
            false,
            "Платина feat. OG Buda",
            "Это не любовь",
            220,
        );
        assert!(popular_ok.is_some());

        // Different song by the same artist must be rejected
        let wrong_song = score_music_video_item(
            "FEDUK — Останься (клип)",
            264,
            7531,
            false,
            "FEDUK",
            "Напомни",
            157,
        );
        assert!(wrong_song.is_none());

        // Slowed/reverb/minus must be rejected
        let junk = score_music_video_item(
            "платина & og buda - это не любовь (slowed + reverb) минус",
            287,
            86,
            false,
            "Платина & OG Buda",
            "Это не любовь",
            220,
        );
        assert!(junk.is_none());

        // Random aesthetic/smoke video without artist match must be rejected
        let no_artist = score_music_video_item(
            "порезы на руках клип 8-1-2 aesthetic",
            142,
            50000,
            false,
            "FORTUNA 812, elox1m",
            "порезы на руках",
            142,
        );
        assert!(no_artist.is_none());

        // Live/lyric/edit videos must be rejected so living cover is used instead
        let live_reject = score_music_video_item(
            "FEDUK - Напомни (LIVE @ Авторадио)",
            174,
            50000,
            false,
            "FEDUK",
            "Напомни",
            157,
        );
        assert!(live_reject.is_none());
    }
}
