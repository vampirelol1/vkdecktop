use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, RwLock};

use regex::Regex;
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;

use crate::types::{FckCensorSettings, ManualOverride, VkTrack};

static BRACKET_CREDIT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\((?:feat|ft|featuring|prod|with)\b[^)]*\)|\[(?:feat|ft|featuring|prod|with)\b[^\]]*\]")
        .unwrap()
});
static TAIL_CREDIT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\s+(?:feat|ft|featuring)\.?\s+.+$").unwrap());
static NON_WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[^\p{L}\p{N}]+").unwrap());
static ARTIST_SPLIT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\s*(?:,|&|feat\.?|ft\.?|featuring|×|\sx\s)\s*").unwrap());
static STARS_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\*+").unwrap());
static MULTI_SPACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r" +").unwrap());

#[derive(Debug, Clone, Default)]
struct RemoteEntryPatch {
    title: Option<String>,
    artist: Option<String>,
    url: Option<String>,
    cover: Option<String>,
    covers: Option<Vec<String>>,
    ly: Option<String>,
}

#[derive(Debug, Clone)]
struct NameEntry {
    t: String,
    a: Vec<String>,
    d: f64,
    ds: Vec<f64>,
    u: String,
    display_title: Option<String>,
    cv: Option<String>,
    ly: Option<String>,
}

#[derive(Default)]
struct MatcherIndex {
    by_key: HashMap<String, RemoteEntryPatch>,
    by_title: HashMap<String, Vec<usize>>,
    by_artist: HashMap<String, Vec<usize>>,
    entries: Vec<NameEntry>,
    by_manual: HashMap<String, ManualOverride>,
}

pub fn norm_title(value: &str) -> String {
    let nfkc: String = value.nfkc().collect();
    let lower = nfkc.to_lowercase().replace('ё', "е");
    let no_bracket = BRACKET_CREDIT.replace_all(&lower, " ");
    let no_tail = TAIL_CREDIT.replace_all(&no_bracket, "");
    let words = NON_WORD.replace_all(&no_tail, " ");
    words.trim().to_string()
}

pub fn norm_artist(value: &str) -> String {
    let nfkc: String = value.nfkc().collect();
    let lower = nfkc.to_lowercase().replace('ё', "е");
    let words = NON_WORD.replace_all(&lower, " ");
    words.trim().to_string()
}

pub fn split_artists(value: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let whole = norm_artist(value);
    if !whole.is_empty() && seen.insert(whole.clone()) {
        out.push(whole);
    }
    for part in ARTIST_SPLIT.split(value) {
        let n = norm_artist(part);
        if !n.is_empty() && seen.insert(n.clone()) {
            out.push(n);
        }
    }
    out
}

pub fn build_mask_regex(title: &str) -> Option<Regex> {
    if !title.contains('*') {
        return None;
    }
    let nfkc: String = title.nfkc().collect();
    let lower = nfkc.to_lowercase().replace('ё', "е");
    let no_bracket = BRACKET_CREDIT.replace_all(&lower, " ");
    let clean = TAIL_CREDIT.replace_all(&no_bracket, "");
    let parts: Vec<&str> = STARS_RE.split(&clean).collect();
    let joined_len = NON_WORD
        .replace_all(&parts.join(""), "")
        .chars()
        .count();
    if joined_len < 2 {
        return None;
    }
    let escaped: Vec<String> = parts
        .into_iter()
        .map(|p| regex::escape(&NON_WORD.replace_all(p, " ")))
        .collect();
    let source = MULTI_SPACE
        .replace_all(&escaped.join(r"[\p{L}\p{N}]+"), " ")
        .trim()
        .to_string();
    Regex::new(&format!("^{source}$")).ok()
}

pub struct FckCensorMatcher {
    index: RwLock<MatcherIndex>,
}

impl Default for FckCensorMatcher {
    fn default() -> Self {
        Self::new()
    }
}

impl FckCensorMatcher {
    pub fn new() -> Self {
        Self {
            index: RwLock::new(MatcherIndex::default()),
        }
    }

    pub fn rebuild_index(&self, storage: &Value) {
        let mut idx = MatcherIndex::default();

        // 1. Manual overrides
        if let Some(arr) = storage.get("vkx_manual_overrides").and_then(|v| v.as_array()) {
            for item in arr {
                if let Ok(ov) = serde_json::from_value::<ManualOverride>(item.clone()) {
                    if !ov.key.is_empty() {
                        idx.by_manual.insert(ov.key.clone(), ov);
                    }
                }
            }
        }

        // 2. Direct key-based entries
        if let Some(arr) = storage.get("remote_entries").and_then(|v| v.as_array()) {
            for entry in arr {
                if let Some(pair) = entry.as_array() {
                    if pair.len() >= 2 {
                        if let (Some(key), Some(patch)) = (pair[0].as_str(), pair[1].as_object()) {
                            idx.by_key.insert(
                                key.to_string(),
                                RemoteEntryPatch {
                                    title: patch.get("title").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                                    artist: patch.get("artist").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                                    url: patch.get("url").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                                    cover: patch.get("cover").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                                    covers: patch.get("covers").and_then(|v| v.as_array()).map(|a| {
                                        a.iter()
                                            .filter_map(|x| x.as_str().filter(|s| !s.is_empty()).map(String::from))
                                            .collect()
                                    }),
                                    ly: patch.get("ly").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                                },
                            );
                        }
                    }
                } else if let Some(obj) = entry.as_object() {
                    if let Some(key) = obj.get("key").and_then(|v| v.as_str()) {
                        idx.by_key.insert(
                            key.to_string(),
                            RemoteEntryPatch {
                                title: obj.get("title").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                                artist: obj.get("artist").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                                url: obj.get("url").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                                cover: obj.get("cover").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                                covers: obj.get("covers").and_then(|v| v.as_array()).map(|a| {
                                    a.iter()
                                        .filter_map(|x| x.as_str().filter(|s| !s.is_empty()).map(String::from))
                                        .collect()
                                }),
                                ly: obj.get("ly").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                            },
                        );
                    }
                }
            }
        }

        // 3. Name-based entries
        if let Some(arr) = storage.get("remote_names").and_then(|v| v.as_array()) {
            for raw in arr {
                let Some(obj) = raw.as_object() else { continue };
                let Some(t) = obj.get("t").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
                    continue;
                };
                let Some(a_arr) = obj.get("a").and_then(|v| v.as_array()) else {
                    continue;
                };
                let a: Vec<String> = a_arr
                    .iter()
                    .filter_map(|v| v.as_str())
                    .map(norm_artist)
                    .filter(|s| !s.is_empty())
                    .collect();
                if a.is_empty() {
                    continue;
                }
                let entry_idx = idx.entries.len();
                let entry = NameEntry {
                    t: t.to_string(),
                    a: a.clone(),
                    d: obj.get("d").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    ds: obj
                        .get("ds")
                        .and_then(|v| v.as_array())
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|x| x.as_f64())
                                .filter(|&x| x > 0.0)
                                .collect()
                        })
                        .unwrap_or_default(),
                    u: obj
                        .get("u")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                    display_title: obj.get("T").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                    cv: obj.get("cv").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                    ly: obj.get("ly").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(String::from),
                };
                idx.by_title.entry(entry.t.clone()).or_default().push(entry_idx);
                for artist in a {
                    idx.by_artist.entry(artist).or_default().push(entry_idx);
                }
                idx.entries.push(entry);
            }
        }

        if let Ok(mut guard) = self.index.write() {
            *guard = idx;
        }
    }

    fn min_duration_diff(entry: &NameEntry, duration: f64) -> Option<f64> {
        if entry.d <= 0.0 {
            return None;
        }
        let mut best = (entry.d - duration).abs();
        for &alt in &entry.ds {
            if alt > 0.0 {
                let d = (alt - duration).abs();
                if d < best {
                    best = d;
                }
            }
        }
        Some(best)
    }

    fn pick_by_duration<'a>(candidates: &[&'a NameEntry], duration: f64) -> Option<&'a NameEntry> {
        if candidates.is_empty() {
            return None;
        }
        if duration <= 0.0 {
            return candidates
                .iter()
                .copied()
                .find(|c| !c.u.is_empty())
                .or(Some(candidates[0]));
        }
        let mut best: Option<&NameEntry> = None;
        let mut best_diff = f64::INFINITY;
        let mut best_playable = false;
        for &c in candidates {
            let playable = !c.u.is_empty();
            let Some(diff) = Self::min_duration_diff(c, duration) else {
                if best.is_none() || (playable && !best_playable && best_diff == f64::INFINITY) {
                    best = Some(c);
                    best_playable = playable;
                }
                continue;
            };
            if diff <= 15.0 {
                let is_better = match (playable, best_playable) {
                    (true, false) => true,
                    (false, true) => false,
                    _ => diff < best_diff,
                };
                if is_better {
                    best_diff = diff;
                    best = Some(c);
                    best_playable = playable;
                }
            }
        }
        best.or_else(|| {
            if candidates[0].d <= 0.0 {
                candidates
                    .iter()
                    .copied()
                    .find(|c| !c.u.is_empty() && c.d <= 0.0)
                    .or(Some(candidates[0]))
            } else {
                None
            }
        })
    }

    fn find_best_name_match<'a>(idx: &'a MatcherIndex, track: &VkTrack) -> Option<&'a NameEntry> {
        let track_artists = split_artists(&track.artist);
        if track_artists.is_empty() {
            return None;
        }
        let artist_set: HashSet<&str> = track_artists.iter().map(|s| s.as_str()).collect();
        let has_overlap = |entry: &NameEntry| entry.a.iter().any(|ea| artist_set.contains(ea.as_str()));

        // Exact normalized title match
        let t_norm = norm_title(&track.title);
        if !t_norm.is_empty() {
            if let Some(bucket) = idx.by_title.get(&t_norm) {
                let filtered: Vec<&NameEntry> = bucket
                    .iter()
                    .filter_map(|&i| idx.entries.get(i))
                    .filter(|e| has_overlap(e))
                    .collect();
                if let Some(hit) = Self::pick_by_duration(&filtered, track.duration) {
                    return Some(hit);
                }
            }
        }

        // Masked title restoration (e.g. "П****е слово")
        if track.title.contains('*') {
            if let Some(rx) = build_mask_regex(&track.title) {
                let mut seen = HashSet::new();
                let mut matches = Vec::new();
                for a in &track_artists {
                    if let Some(bucket) = idx.by_artist.get(a) {
                        for &i in bucket {
                            if !seen.insert(i) {
                                continue;
                            }
                            if let Some(entry) = idx.entries.get(i) {
                                if rx.is_match(&entry.t) {
                                    matches.push(entry);
                                }
                            }
                        }
                    }
                }
                if let Some(hit) = Self::pick_by_duration(&matches, track.duration) {
                    return Some(hit);
                }
            }
        }

        None
    }

    pub fn apply_to_track<F>(
        &self,
        mut track: VkTrack,
        settings: &FckCensorSettings,
        resolve_media_url: F,
    ) -> VkTrack
    where
        F: Fn(&str) -> String,
    {
        let Ok(idx) = self.index.read() else {
            return track;
        };

        // 1. Manual user overrides always take highest priority
        let manual_opt = idx.by_manual.get(&track.key);
        if let Some(manual) = manual_opt {
            if let Some(ref u) = manual.audio_url {
                if !u.is_empty() {
                    if let Some(ref t) = manual.title {
                        if !t.is_empty() {
                            track.title = t.clone();
                        }
                    }
                    if let Some(ref a) = manual.artist {
                        if !a.is_empty() {
                            track.artist = a.clone();
                        }
                    }
                    if let Some(ref c) = manual.cover_url {
                        if !c.is_empty() {
                            track.cover_url = c.clone();
                        }
                    }
                    track.url = resolve_media_url(u);
                    track.is_replaced = true;
                    track.is_restricted = false;
                    return track;
                }
            }
        }

        if settings.enabled {
            // 2. Exact VK key replacement
            if let Some(exact) = idx.by_key.get(&track.key) {
                let cover = exact
                    .cover
                    .clone()
                    .or_else(|| exact.covers.as_ref().and_then(|c| c.first().cloned()));
                if !settings.lite {
                    if let Some(ref t) = exact.title {
                        if !t.is_empty() {
                            track.title = t.clone();
                        }
                    }
                    if let Some(ref a) = exact.artist {
                        if !a.is_empty() {
                            track.artist = a.clone();
                        }
                    }
                    if let Some(ref c) = cover {
                        if !c.is_empty() {
                            track.cover_url = c.clone();
                        }
                    }
                }
                if let Some(ref u) = exact.url {
                    if !u.is_empty() {
                        track.url = u.clone();
                        track.is_restricted = false;
                    }
                }
                if let Some(ref ly) = exact.ly {
                    if !ly.is_empty() {
                        track.lyrics_url = Some(ly.clone());
                    }
                }
                track.is_replaced = exact.url.as_ref().map(|s| !s.is_empty()).unwrap_or(false)
                    || (!settings.lite
                        && (exact.title.as_ref().map(|s| !s.is_empty()).unwrap_or(false)
                            || exact.artist.as_ref().map(|s| !s.is_empty()).unwrap_or(false)
                            || cover.as_ref().map(|s| !s.is_empty()).unwrap_or(false)));
            } else if settings.name_match {
                // 3. Name + artist (+ masked ***) match from FckCensor database
                if let Some(hit) = Self::find_best_name_match(&idx, &track) {
                    let has_audio = !hit.u.is_empty();
                    let mut title_changed = false;
                    if !settings.lite {
                        if let Some(ref dt) = hit.display_title {
                            if !dt.is_empty() {
                                if dt != &track.title {
                                    title_changed = true;
                                }
                                track.title = dt.clone();
                            }
                        }
                        if let Some(ref cv) = hit.cv {
                            if !cv.is_empty() {
                                track.cover_url = cv.clone();
                            }
                        }
                    }
                    if has_audio {
                        track.url = hit.u.clone();
                        track.is_restricted = false;
                    }
                    if let Some(ref ly) = hit.ly {
                        if !ly.is_empty() {
                            track.lyrics_url = Some(ly.clone());
                        }
                    }
                    track.is_replaced = has_audio || (!settings.lite && title_changed);
                }
            }
        }

        // Apply metadata-only manual override fields on top of DB audio match
        if let Some(manual) = manual_opt {
            let mut touched = false;
            if let Some(ref t) = manual.title {
                if !t.is_empty() {
                    track.title = t.clone();
                    touched = true;
                }
            }
            if let Some(ref a) = manual.artist {
                if !a.is_empty() {
                    track.artist = a.clone();
                    touched = true;
                }
            }
            if let Some(ref c) = manual.cover_url {
                if !c.is_empty() {
                    track.cover_url = c.clone();
                    touched = true;
                }
            }
            if touched {
                track.is_replaced = true;
            }
        }

        track
    }
}

pub fn run_self_test() -> bool {
    let matcher = FckCensorMatcher::new();
    let sample = serde_json::json!({
        "remote_names": [
            {
                "t": "привет мир",
                "a": ["тест артист"],
                "d": 180,
                "u": "https://example.com/uncensored.mp3",
                "T": "Привет мир",
                "cv": "https://example.com/cover.jpg",
                "ly": "https://example.com/lyrics.lrc"
            },
            {
                "t": "плохое слово",
                "a": ["артист два"],
                "d": 200,
                "u": "https://example.com/restored.mp3",
                "T": "Плохое слово"
            }
        ],
        "vkx_manual_overrides": [
            {
                "key": "10_20",
                "title": "Ручная замена",
                "audioUrl": "C:\\music\\local.mp3"
            }
        ]
    });
    matcher.rebuild_index(&sample);

    let cfg = FckCensorSettings::default();

    // Test 1: Normal title+artist uncensoring
    let r1 = matcher.apply_to_track(
        VkTrack {
            key: "1_2".into(),
            owner_id: 1,
            audio_id: 2,
            title: "Привет мир (feat. Someone)".into(),
            subtitle: None,
            artist: "Тест Артист".into(),
            artists: None,
            album: None,
            duration: 181.0,
            cover_url: String::new(),
            thumb_url: None,
            date: None,
            year: None,
            genre_id: None,
            url: String::new(),
            access_key: None,
            lyrics_id: None,
            lyrics_url: None,
            is_replaced: false,
            is_restricted: true,
            is_in_library: None,
            local_path: None,
            file_size_bytes: None,
            is_radio: None,
            is_explicit: None,
        },
        &cfg,
        |u| u.to_string(),
    );
    if !r1.is_replaced || r1.url != "https://example.com/uncensored.mp3" || r1.is_restricted {
        return false;
    }

    // Test 2: Masked title restoration
    let r2 = matcher.apply_to_track(
        VkTrack {
            key: "3_4".into(),
            owner_id: 3,
            audio_id: 4,
            title: "П****е слово".into(),
            subtitle: None,
            artist: "Артист Два".into(),
            artists: None,
            album: None,
            duration: 199.0,
            cover_url: String::new(),
            thumb_url: None,
            date: None,
            year: None,
            genre_id: None,
            url: String::new(),
            access_key: None,
            lyrics_id: None,
            lyrics_url: None,
            is_replaced: false,
            is_restricted: true,
            is_in_library: None,
            local_path: None,
            file_size_bytes: None,
            is_radio: None,
            is_explicit: None,
        },
        &cfg,
        |u| u.to_string(),
    );
    if !r2.is_replaced || r2.title != "Плохое слово" || r2.url != "https://example.com/restored.mp3" {
        return false;
    }

    // Test 3: Manual override priority
    let r3 = matcher.apply_to_track(
        VkTrack {
            key: "10_20".into(),
            owner_id: 10,
            audio_id: 20,
            title: "Старое".into(),
            subtitle: None,
            artist: "Исполнитель".into(),
            artists: None,
            album: None,
            duration: 120.0,
            cover_url: String::new(),
            thumb_url: None,
            date: None,
            year: None,
            genre_id: None,
            url: String::new(),
            access_key: None,
            lyrics_id: None,
            lyrics_url: None,
            is_replaced: false,
            is_restricted: true,
            is_in_library: None,
            local_path: None,
            file_size_bytes: None,
            is_radio: None,
            is_explicit: None,
        },
        &cfg,
        |u| format!("http://127.0.0.1/local/{}", u.len()),
    );
    r3.is_replaced && r3.title == "Ручная замена" && r3.url.starts_with("http://127.0.0.1/local/")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matcher_self_test_passes() {
        assert!(run_self_test());
    }

    #[test]
    fn pick_by_duration_prefers_playable_over_title_only() {
        let title_only = NameEntry {
            t: "song".into(),
            a: vec!["artist".into()],
            d: 180.0,
            ds: Vec::new(),
            u: String::new(),
            display_title: Some("Song".into()),
            cv: None,
            ly: None,
        };
        let playable = NameEntry {
            t: "song".into(),
            a: vec!["artist".into()],
            d: 180.0,
            ds: Vec::new(),
            u: "https://cdn.example.com/song.mp3".into(),
            display_title: Some("Song".into()),
            cv: None,
            ly: None,
        };
        let cands = vec![&title_only, &playable];
        let picked_tie = FckCensorMatcher::pick_by_duration(&cands, 180.0).unwrap();
        assert_eq!(picked_tie.u, "https://cdn.example.com/song.mp3");
        let picked_zero = FckCensorMatcher::pick_by_duration(&cands, 0.0).unwrap();
        assert_eq!(picked_zero.u, "https://cdn.example.com/song.mp3");
    }

    #[test]
    fn pick_by_duration_matches_alternate_duration() {
        let without_alt = NameEntry {
            t: "song".into(),
            a: vec!["artist".into()],
            d: 180.0,
            ds: Vec::new(),
            u: "https://cdn.example.com/song.mp3".into(),
            display_title: Some("Song".into()),
            cv: None,
            ly: None,
        };
        let with_alt = NameEntry {
            t: "song".into(),
            a: vec!["artist".into()],
            d: 180.0,
            ds: vec![210.0],
            u: "https://cdn.example.com/song-alt.mp3".into(),
            display_title: Some("Song".into()),
            cv: None,
            ly: None,
        };
        assert!(FckCensorMatcher::pick_by_duration(&[&without_alt], 211.0).is_none());
        let hit = FckCensorMatcher::pick_by_duration(&[&with_alt], 211.0).unwrap();
        assert_eq!(hit.u, "https://cdn.example.com/song-alt.mp3");
    }
}
