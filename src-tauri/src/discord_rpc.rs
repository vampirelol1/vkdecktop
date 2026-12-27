use std::sync::mpsc::{self, Sender, SyncSender};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};

use crate::types::{DiscordRpcSettings, DiscordStatus, TrackState};

enum RpcMsg {
    ApplySettings(DiscordRpcSettings),
    Reconnect,
    UpdateTrack(Option<TrackState>),
    Shutdown(Option<SyncSender<()>>),
}

fn ensure_min_two_chars(s: String) -> String {
    if s.chars().count() == 1 {
        format!("{s} ")
    } else {
        s
    }
}

pub struct DiscordRpcManager {
    tx: Sender<RpcMsg>,
    status: Arc<RwLock<DiscordStatus>>,
}

impl DiscordRpcManager {
    pub fn new<F>(initial: DiscordRpcSettings, on_status: F) -> Self
    where
        F: Fn(DiscordStatus) + Send + Sync + 'static,
    {
        let (tx, rx) = mpsc::channel::<RpcMsg>();
        let status = Arc::new(RwLock::new(DiscordStatus::default()));
        let status_bg = Arc::clone(&status);
        let on_status = Arc::new(on_status);

        std::thread::spawn(move || {
            let mut settings = initial;
            let mut current_track: Option<TrackState> = None;
            let mut client: Option<DiscordIpcClient> = None;
            let mut connected = false;
            let mut last_attempt: Option<std::time::Instant> = None;

            let set_status = |next: DiscordStatus| {
                if let Ok(mut g) = status_bg.write() {
                    *g = next.clone();
                }
                on_status(next);
            };

            let disconnect = |client: &mut Option<DiscordIpcClient>, connected: &mut bool| {
                if let Some(mut c) = client.take() {
                    let _ = c.close();
                }
                *connected = false;
            };

            let push_activity = |client: &mut Option<DiscordIpcClient>,
                                 connected: &mut bool,
                                 settings: &DiscordRpcSettings,
                                 track: &Option<TrackState>| {
                if !*connected {
                    return;
                }
                let res = {
                    let Some(c) = client.as_mut() else { return };
                    match track {
                        Some(t) if t.is_playing || settings.show_when_paused => {
                            let raw_details: String = t.title.chars().take(128).collect();
                            let details = ensure_min_two_chars(if raw_details.trim().is_empty() {
                                "VK Музыка".to_string()
                            } else {
                                raw_details
                            });
                            let base_state: String = t.artist.chars().take(118).collect();
                            let state_str = ensure_min_two_chars(if t.is_playing {
                                if base_state.trim().is_empty() {
                                    "Vexa".to_string()
                                } else {
                                    base_state
                                }
                            } else if base_state.trim().is_empty() {
                                "Vexa (пауза)".to_string()
                            } else {
                                format!("{base_state} (пауза)")
                            });
                            let mut act = activity::Activity::new()
                                .details(&details)
                                .state(&state_str);

                            if settings.show_timestamps && t.is_playing {
                                let now_s = SystemTime::now()
                                    .duration_since(UNIX_EPOCH)
                                    .map(|d| d.as_secs() as i64)
                                    .unwrap_or(0);
                                let start_s = now_s - (t.current_time.max(0.0).round() as i64);
                                let mut ts = activity::Timestamps::new().start(start_s);
                                if t.duration.is_finite() && t.duration > 0.0 {
                                    ts = ts.end(start_s + t.duration.round() as i64);
                                }
                                act = act.timestamps(ts);
                            }

                            let mut assets = activity::Assets::new().large_text("Vexa • VK Музыка");
                            if settings.show_cover_art
                                && t.cover_url.starts_with("https://")
                                && t.cover_url.len() <= 256
                            {
                                assets = assets.large_image(&t.cover_url);
                            }
                            act = act.assets(assets);

                            c.set_activity(act)
                        }
                        _ => c.clear_activity(),
                    }
                };
                if let Err(e) = res {
                    disconnect(client, connected);
                    set_status(DiscordStatus {
                        state: "error".to_string(),
                        username: None,
                        error: Some(format!("Соединение с Discord прервано: {e}")),
                    });
                }
            };

            let try_connect = |client: &mut Option<DiscordIpcClient>,
                               connected: &mut bool,
                               settings: &DiscordRpcSettings,
                               track: &Option<TrackState>| {
                disconnect(client, connected);
                if !settings.enabled {
                    set_status(DiscordStatus {
                        state: "disabled".to_string(),
                        username: None,
                        error: None,
                    });
                    return;
                }
                let cid = settings.client_id.trim();
                if cid.is_empty() {
                    set_status(DiscordStatus {
                        state: "error".to_string(),
                        username: None,
                        error: Some("Укажите Discord Application Client ID".to_string()),
                    });
                    return;
                }
                set_status(DiscordStatus {
                    state: "connecting".to_string(),
                    username: None,
                    error: None,
                });
                match DiscordIpcClient::new(cid) {
                    Ok(mut c) => match c.connect() {
                        Ok(()) => {
                            *connected = true;
                            *client = Some(c);
                            set_status(DiscordStatus {
                                state: "connected".to_string(),
                                username: Some("Discord".to_string()),
                                error: None,
                            });
                            push_activity(client, connected, settings, track);
                        }
                        Err(e) => {
                            set_status(DiscordStatus {
                                state: "error".to_string(),
                                username: None,
                                error: Some(format!("Discord недоступен: {e}")),
                            });
                        }
                    },
                    Err(e) => {
                        set_status(DiscordStatus {
                            state: "error".to_string(),
                            username: None,
                            error: Some(format!("Ошибка клиента Discord: {e}")),
                        });
                    }
                }
            };

            // Initial auto-connect if enabled
            if settings.enabled && !settings.client_id.trim().is_empty() {
                last_attempt = Some(std::time::Instant::now());
                try_connect(&mut client, &mut connected, &settings, &current_track);
            }

            loop {
                match rx.recv_timeout(Duration::from_secs(5)) {
                    Ok(RpcMsg::ApplySettings(next)) => {
                        let need_reconnect = next.enabled != settings.enabled
                            || next.client_id.trim() != settings.client_id.trim()
                            || (next.enabled && !connected);
                        settings = next;
                        if !settings.enabled {
                            disconnect(&mut client, &mut connected);
                            set_status(DiscordStatus {
                                state: "disabled".to_string(),
                                username: None,
                                error: None,
                            });
                        } else if need_reconnect {
                            last_attempt = Some(std::time::Instant::now());
                            try_connect(&mut client, &mut connected, &settings, &current_track);
                        } else {
                            push_activity(&mut client, &mut connected, &settings, &current_track);
                        }
                    }
                    Ok(RpcMsg::Reconnect) => {
                        last_attempt = Some(std::time::Instant::now());
                        try_connect(&mut client, &mut connected, &settings, &current_track);
                    }
                    Ok(RpcMsg::UpdateTrack(track)) => {
                        current_track = track;
                        push_activity(&mut client, &mut connected, &settings, &current_track);
                    }
                    Ok(RpcMsg::Shutdown(ack)) => {
                        if let Some(ref mut c) = client {
                            let _ = c.clear_activity();
                        }
                        disconnect(&mut client, &mut connected);
                        if let Some(tx) = ack {
                            let _ = tx.try_send(());
                        }
                        break;
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => {
                        disconnect(&mut client, &mut connected);
                        break;
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        let ready_to_retry = last_attempt
                            .map(|t| t.elapsed() >= Duration::from_secs(15))
                            .unwrap_or(true);
                        if settings.enabled
                            && !settings.client_id.trim().is_empty()
                            && !connected
                            && ready_to_retry
                        {
                            last_attempt = Some(std::time::Instant::now());
                            try_connect(&mut client, &mut connected, &settings, &current_track);
                        }
                    }
                }
            }
        });

        Self { tx, status }
    }

    pub fn get_status(&self) -> DiscordStatus {
        self.status.read().map(|s| s.clone()).unwrap_or_default()
    }

    pub fn apply_settings(&self, settings: DiscordRpcSettings) {
        let _ = self.tx.send(RpcMsg::ApplySettings(settings));
    }

    pub fn reconnect(&self) {
        let _ = self.tx.send(RpcMsg::Reconnect);
    }

    pub fn update_track(&self, track: Option<TrackState>) {
        let _ = self.tx.send(RpcMsg::UpdateTrack(track));
    }

    pub fn shutdown(&self) {
        let (ack_tx, ack_rx) = mpsc::sync_channel::<()>(1);
        if self.tx.send(RpcMsg::Shutdown(Some(ack_tx))).is_ok() {
            let _ = ack_rx.recv_timeout(Duration::from_millis(250));
        }
    }
}
