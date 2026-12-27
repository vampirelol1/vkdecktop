use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use qrcode::render::svg;
use qrcode::QrCode;
use rand::RngCore;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::fckcensor::FckCensorRuntime;
use crate::fckcensor_matcher::FckCensorMatcher;
use crate::media_proxy::{is_hls_url, MediaProxy};
use crate::types::{
    AuthState, LoginRequest, LoginResult, QrPollResult, QrSession, ResolvedAudio, VkAlbumRef,
    VkArtistProfile, VkArtistRef, VkLyricsResult, VkPlaylist, VkSectionResult, VkTrack, VkUser,
};

const QR_USER_AGENT: &str =
    "VKAndroidApp/8.48-19344 (Android 13; SDK 33; arm64-v8a; Pixel 7; ru; 2400x1080)";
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
    api_domain: RwLock<String>,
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
        api_domain: String,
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
            .build()
            .unwrap_or_default();

        Self {
            auth_path,
            api_domain: RwLock::new(api_domain),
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

    pub fn set_api_domain(&self, domain: String) {
        if let Ok(mut g) = self.api_domain.write() {
            *g = domain;
        }
    }

    fn api_domain(&self) -> String {
        self.api_domain
            .read()
            .map(|s| s.clone())
            .unwrap_or_else(|_| "api.vk.com".to_string())
    }

    fn oauth_host(&self) -> &'static str {
        if self.api_domain() == "api.vk.ru" {
            "oauth.vk.ru"
        } else {
            "oauth.vk.com"
        }
    }

    pub fn oauth_authorize_url(&self, profile: &str) -> String {
        let p = client_profile(profile);
        let host = self.oauth_host();
        format!(
            "https://{host}/authorize?client_id={}&scope=audio,offline&redirect_uri=https://{host}/blank.html&display=page&response_type=token&revoke=1",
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
        let url = format!("https://{}/method/users.get", self.api_domain());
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
        let oauth_host = self.oauth_host();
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
            .post(format!("https://{}/method/auth.getAuthCode", self.api_domain()))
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
                "https://{}/method/auth.exchangeSilentAuthToken",
                self.api_domain()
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
            let login_host = if self.api_domain() == "api.vk.ru" {
                "login.vk.ru"
            } else {
                "login.vk.com"
            };
            let p = client_profile("vk_android");
            if let Ok(ex_res) = self
                .client
                .post(format!("https://{login_host}/?act=connect_code_auth"))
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
            .post(format!("https://{}/method/auth.checkAuthCode", self.api_domain()))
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
            .post(format!("https://{}/method/auth.validateAuthCode", self.api_domain()))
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
        let oauth_host = self.oauth_host();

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
                        .post(format!("https://{}/method/auth.validatePhone", self.api_domain()))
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
        form.push(("v".to_string(), API_VERSION.to_string()));

        let resp = self
            .client
            .post(format!("https://{}/method/{method}", self.api_domain()))
            .header("User-Agent", p.user_agent)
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
            let msg = err
                .get("error_msg")
                .and_then(|v| v.as_str())
                .unwrap_or("VK API Error");
            return Err(msg.to_string());
        }
        Ok(data.get("response").cloned().unwrap_or(Value::Null))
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
            url,
            access_key: raw.get("access_key").and_then(|v| v.as_str()).map(String::from),
            lyrics_id: raw.get("lyrics_id").and_then(|v| v.as_i64()),
            lyrics_url: None,
            is_replaced: false,
            is_restricted: restricted,
            is_in_library: Some(is_in_library),
            local_path: None,
            file_size_bytes: None,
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
            author_name: raw
                .get("subtitle")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            cover_url,
            total_count: raw.get("count").and_then(|v| v.as_i64()).unwrap_or(0),
        }
    }

    pub async fn get_my_tracks(&self, offset: i64) -> VkSectionResult {
        match self
            .call_method("audio.get", &[("offset", offset.to_string()), ("count", "200".into())])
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

    pub async fn get_artist_profile(&self, artist_name: &str, artist_id: Option<&str>) -> VkArtistProfile {
        let clean_name = artist_name.trim().to_string();
        let norm_lower = clean_name.to_lowercase();
        let mut resolved_id = artist_id.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        let mut resolved_name = clean_name.clone();
        let mut photo_url = String::new();
        let mut tracks: Vec<VkTrack> = Vec::new();
        let mut albums_map: HashMap<String, VkPlaylist> = HashMap::new();
        let mut first_err: Option<String> = None;

        let pick_artist_photo = |obj: &Value| -> String {
            if let Some(arr) = obj.get("photo").and_then(|v| v.as_array()) {
                let mut best = String::new();
                let mut best_w = -1i64;
                for p in arr {
                    let w = p.get("width").and_then(|v| v.as_i64()).unwrap_or(0);
                    if let Some(u) = p.get("url").and_then(|v| v.as_str()) {
                        if w >= best_w {
                            best_w = w;
                            best = u.to_string();
                        }
                    }
                }
                if !best.is_empty() {
                    return best;
                }
            }
            pick_largest_photo(Some(obj))
        };

        if let Some(ref rid) = resolved_id {
            if let Ok(info) = self.call_method("audio.getArtistById", &[("artist_id", rid.clone())]).await {
                if let Some(n) = info.get("name").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                    resolved_name = n.trim().to_string();
                }
                let p = pick_artist_photo(&info);
                if !p.is_empty() {
                    photo_url = p;
                }
            }
        }

        if resolved_id.is_none() || photo_url.is_empty() {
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
                        if resolved_id.is_none() {
                            resolved_id = h.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from);
                        }
                        if let Some(n) = h.get("name").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
                            resolved_name = n.trim().to_string();
                        }
                        if photo_url.is_empty() {
                            photo_url = pick_artist_photo(h);
                        }
                    }
                }
            }
        }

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

        if let Some(ref rid) = resolved_id {
            match self
                .call_method(
                    "audio.getAlbumsByArtist",
                    &[("artist_id", rid.clone()), ("offset", "0".into()), ("count", "24".into())],
                )
                .await
            {
                Ok(res) => {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        for raw in items {
                            let pl = self.map_playlist(raw);
                            albums_map.insert(pl.key.clone(), pl);
                        }
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
        }

        if albums_map.is_empty() {
            match self
                .call_method(
                    "audio.searchAlbums",
                    &[("q", resolved_name.clone()), ("offset", "0".into()), ("count", "16".into())],
                )
                .await
            {
                Ok(res) => {
                    if let Some(items) = res.get("items").and_then(|v| v.as_array()) {
                        for raw in items {
                            let pl = self.map_playlist(raw);
                            albums_map.insert(pl.key.clone(), pl);
                        }
                    }
                }
                Err(e) => {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
        }

        for t in &tracks {
            if let Some(ref al) = t.album {
                let k = format!("{}_{}", al.owner_id, al.id);
                albums_map.entry(k.clone()).or_insert_with(|| VkPlaylist {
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
                    total_count: 0,
                });
            }
        }

        let albums: Vec<VkPlaylist> = albums_map.into_values().collect();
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
            name: resolved_name,
            photo_url,
            tracks,
            albums,
            related_artists,
            error,
        }
    }

    pub async fn resolve_raw_audio(&self, track: &VkTrack, force_refresh: bool) -> ResolvedAudio {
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

    pub async fn add_track(&self, track: &VkTrack) -> Result<(), String> {
        let mut params = vec![
            ("audio_id", track.audio_id.to_string()),
            ("owner_id", track.owner_id.to_string()),
        ];
        if let Some(ref ak) = track.access_key {
            if !ak.is_empty() {
                params.push(("access_key", ak.clone()));
            }
        }
        self.call_method("audio.add", &params).await.map(|_| ())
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
}
