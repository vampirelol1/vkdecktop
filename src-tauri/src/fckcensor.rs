use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use regex::Regex;
use serde_json::{json, Map, Value};
use tokio::sync::Mutex;
use url::Url;

use crate::fckcensor_matcher::{build_mask_regex, norm_artist, norm_title, FckCensorMatcher};
use crate::types::{
    FckCensorSettings, FckCensorSettingsPatch, FckCensorState, ManualOverride, SyncedLyricLine,
    SyncedLyricWord, VkLyricsResult,
};

const MANUAL_OVERRIDES_KEY: &str = "vkx_manual_overrides";
const EXTRA_URL: &str =
    "https://raw.githubusercontent.com/vampirelol1/F_ckCencorVK/main/list/extra.json";
const SECONDARY_LIST_URL: &str =
    "https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/list_v2.json";
const YANDEX_API: &str = "https://api.music.yandex.net/tracks";
const LRC_RED_CLIENT: &str = "FckCensorVK/0.6.0 (https://github.com/fcensor-data/FkCensorData)";
const DURATION_TOLERANCE: f64 = 6.0;
const MERGE_SCHEMA_VERSION: u64 = 2;
const MAX_LINES: usize = 600;
const DEFAULT_LINE_MS: u64 = 4000;
const MAX_ENTRIES: usize = 200_000;
const MAX_BYTES: usize = 32 * 1024 * 1024;
const LYRICS_MAX_BYTES: usize = 300 * 1024;

static TAG_LINE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^\[[a-z]{2,10}:[^\]]*\]$").unwrap());
static OFFSET_TAG: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)^\[offset:\s*([+-]?[0-9]+)\s*\]$").unwrap());
static LINE_TIME_CAP: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[([0-9]{1,3}):([0-9]{2})(?:[.:]([0-9]{1,3}))?\]").unwrap());
static WORD_TIME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<[0-9]{1,3}:[0-9]{2}(?:[.:][0-9]{1,3})?>").unwrap());
static WORD_TIME_CAP: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"<([0-9]{1,3}):([0-9]{2})(?:[.:]([0-9]{1,3}))?>").unwrap());
static TTML_SPAN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?is)<span\b([^>]*)>(.*?)</span>").unwrap());
static CLEAN_TITLE_PAREN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\([^)]*(?:feat|ft|prod|remix|edit|explicit|clean|bonus|version|remaster)[^)]*\)")
        .unwrap()
});
static CLEAN_TITLE_BRACKET: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\[[^\]]*(?:feat|ft|prod|remix|edit|explicit|clean|bonus|version|remaster)[^\]]*\]")
        .unwrap()
});
static CLEAN_TITLE_TAIL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\s+(?:feat|ft|featuring)\.?\s+.+$").unwrap());
static ARTIST_SPLIT_LYR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\s*(?:,|&|feat\.?|ft\.?|×|\sx\s)\s*").unwrap());
static KEY_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^-?[0-9]{1,20}_[0-9]{1,20}$").unwrap());
static YANDEX_ID_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[0-9]{1,18}$").unwrap());
static TTML_BODY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?is)<body\b[^>]*>(.*?)</body>").unwrap());
static TTML_DIV: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?is)<div\b[^>]*>(.*?)</div>").unwrap());
static TTML_P: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?is)<p\b([^>]*)>(.*?)</p>").unwrap());
static TTML_BEGIN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\bbegin\s*=\s*["']([^"']+)["']"#).unwrap());
static TTML_END: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\bend\s*=\s*["']([^"']+)["']"#).unwrap());
static XML_BR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)<br\s*/?>").unwrap());
static XML_TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").unwrap());
static NUM_ENTITY_DEC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"&#([0-9]+);").unwrap());
static NUM_ENTITY_HEX: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)&#x([0-9a-f]+);").unwrap());
static MULTI_WS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s+").unwrap());
static ISRC_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^[A-Z0-9]{12}$").unwrap());

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn with_scheme(raw: &str) -> String {
    if raw.starts_with("https://") || raw.starts_with("http://") {
        raw.to_string()
    } else {
        format!("https://{raw}")
    }
}

fn safe_https_url(value: &str) -> Option<String> {
    if value.is_empty() || value.len() > 2048 {
        return None;
    }
    let u = Url::parse(value).ok()?;
    if u.scheme() != "https" || !u.username().is_empty() || u.password().is_some() {
        return None;
    }
    Some(u.to_string())
}

fn lyrics_address(meta: &Value) -> Option<String> {
    let raw = meta
        .get("__fckCensor")
        .and_then(|v| v.get("lyrics"))
        .and_then(|v| v.as_str())?;
    if raw.is_empty() || raw.len() > 300 {
        return None;
    }
    let url = safe_https_url(&with_scheme(raw))?;
    let parsed = Url::parse(&url).ok()?;
    if parsed.host_str() == Some("raw.githubusercontent.com") {
        Some(url)
    } else {
        None
    }
}

fn cover_address(uri: &str) -> Option<String> {
    if uri.is_empty() || uri.len() > 400 {
        return None;
    }
    let full = with_scheme(uri).replace("%%", "400x400");
    safe_https_url(&full)
}

fn pick_cover(list_cover: Option<&str>, yandex_cover: Option<&str>) -> Option<String> {
    let a = list_cover.and_then(cover_address);
    let b = yandex_cover.and_then(cover_address);
    match (a, b) {
        (Some(av), Some(bv)) => {
            if Url::parse(&av)
                .ok()
                .and_then(|u| u.host_str().map(|h| h.ends_with("genius.com")))
                .unwrap_or(false)
            {
                Some(bv)
            } else {
                Some(av)
            }
        }
        (Some(av), None) => Some(av),
        (None, Some(bv)) => Some(bv),
        (None, None) => None,
    }
}

fn clean_text(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_control() && *c != '\u{2028}' && *c != '\u{2029}')
        .collect::<String>()
        .trim()
        .to_string()
}

fn clean_lyric_line(raw: &str) -> String {
    let no_ctrl: String = raw
        .chars()
        .map(|c| {
            if c.is_control() {
                ' '
            } else if c == '<' {
                '＜'
            } else if c == '>' {
                '＞'
            } else {
                c
            }
        })
        .collect();
    let collapsed = MULTI_WS.replace_all(&no_ctrl, " ").trim().to_string();
    collapsed.chars().take(400).collect()
}

fn frac_to_ms(frac: &str) -> u64 {
    let digits: String = frac.chars().filter(|c| c.is_ascii_digit()).take(3).collect();
    match digits.len() {
        0 => 0,
        1 => digits.parse::<u64>().unwrap_or(0) * 100,
        2 => digits.parse::<u64>().unwrap_or(0) * 10,
        _ => digits.parse::<u64>().unwrap_or(0),
    }
}

pub fn parse_lrc_to_lines(text: &str) -> Vec<String> {
    let mut lines = Vec::new();
    for raw in text.trim_start_matches('\u{feff}').lines() {
        let trimmed = raw.trim();
        if TAG_LINE.is_match(trimmed) {
            continue;
        }
        let no_time = LINE_TIME_CAP.replace_all(trimmed, "");
        let no_word = WORD_TIME.replace_all(&no_time, "");
        let s = clean_lyric_line(&no_word);
        if s.is_empty() && (lines.is_empty() || lines.last().map(|l: &String| l.is_empty()).unwrap_or(false)) {
            continue;
        }
        lines.push(s);
        if lines.len() >= MAX_LINES {
            break;
        }
    }
    while lines.last().map(|l| l.is_empty()).unwrap_or(false) {
        lines.pop();
    }
    lines
}

fn parse_enhanced_lrc_words(raw_no_line_time: &str, offset_ms: i64, line_end: u64) -> Vec<SyncedLyricWord> {
    let matches: Vec<_> = WORD_TIME_CAP.find_iter(raw_no_line_time).collect();
    if matches.len() < 2 {
        return Vec::new();
    }
    let mut words: Vec<SyncedLyricWord> = Vec::new();
    for (idx, m) in matches.iter().enumerate() {
        let Some(caps) = WORD_TIME_CAP.captures(m.as_str()) else {
            continue;
        };
        let min = caps[1].parse::<i64>().unwrap_or(0);
        let sec = caps[2].parse::<i64>().unwrap_or(0);
        let ms = caps.get(3).map(|x| frac_to_ms(x.as_str())).unwrap_or(0) as i64;
        let begin = (min * 60_000 + sec * 1000 + ms + offset_ms).max(0) as u64;
        let next_start = matches.get(idx + 1).map(|nm| nm.start()).unwrap_or(raw_no_line_time.len());
        let chunk = clean_lyric_line(&raw_no_line_time[m.end()..next_start]);
        if chunk.is_empty() {
            continue;
        }
        words.push(SyncedLyricWord {
            begin,
            end: line_end,
            text: chunk,
        });
    }
    for i in 0..words.len().saturating_sub(1) {
        let nb = words[i + 1].begin;
        if nb > words[i].begin {
            words[i].end = nb;
        } else {
            words[i].end = words[i].begin + 200;
        }
    }
    if words.len() >= 2 { words } else { Vec::new() }
}

fn parse_ttml_words(inner_xml: &str, line_end: u64) -> Vec<SyncedLyricWord> {
    let mut words: Vec<SyncedLyricWord> = Vec::new();
    for sp in TTML_SPAN.captures_iter(inner_xml) {
        let attrs = &sp[1];
        let Some(b) = TTML_BEGIN.captures(attrs).and_then(|c| parse_ttml_time(&c[1])) else {
            continue;
        };
        let e = TTML_END
            .captures(attrs)
            .and_then(|c| parse_ttml_time(&c[1]))
            .unwrap_or(line_end);
        let txt = clean_lyric_line(&decode_xml_entities(&XML_TAG.replace_all(&sp[2], "")));
        if txt.is_empty() {
            continue;
        }
        words.push(SyncedLyricWord {
            begin: b,
            end: e.max(b + 80),
            text: txt,
        });
    }
    if words.len() >= 2 { words } else { Vec::new() }
}

pub fn parse_lrc_to_synced(text: &str) -> (Vec<String>, Vec<SyncedLyricLine>) {
    let lines = parse_lrc_to_lines(text);
    let cleaned = text.trim_start_matches('\u{feff}');
    let mut offset_ms: i64 = 0;
    for raw in cleaned.lines() {
        if let Some(caps) = OFFSET_TAG.captures(raw.trim()) {
            offset_ms = caps[1].parse::<i64>().unwrap_or(0);
            break;
        }
    }

    let mut timed: Vec<(u64, String, String)> = Vec::new();
    for raw in cleaned.lines() {
        let trimmed = raw.trim();
        if TAG_LINE.is_match(trimmed) {
            continue;
        }
        let marks: Vec<_> = LINE_TIME_CAP.captures_iter(trimmed).collect();
        if marks.is_empty() {
            continue;
        }
        let no_time = LINE_TIME_CAP.replace_all(trimmed, "");
        let no_word = WORD_TIME.replace_all(&no_time, "");
        let line = clean_lyric_line(&no_word);
        let raw_no_time = no_time.into_owned();
        for caps in marks {
            let min = caps[1].parse::<i64>().unwrap_or(0);
            let sec = caps[2].parse::<i64>().unwrap_or(0);
            let ms = caps.get(3).map(|m| frac_to_ms(m.as_str())).unwrap_or(0) as i64;
            let total = (min * 60_000 + sec * 1000 + ms + offset_ms).max(0) as u64;
            timed.push((total, line.clone(), raw_no_time.clone()));
        }
    }

    timed.sort_by_key(|(b, _, _)| *b);
    let mut timestamps = Vec::new();
    for i in 0..timed.len() {
        if timestamps.len() >= MAX_LINES {
            break;
        }
        if timed[i].1.is_empty() {
            continue;
        }
        let begin = timed[i].0;
        let end = timed
            .get(i + 1)
            .filter(|(nb, _, _)| *nb > begin)
            .map(|(nb, _, _)| *nb)
            .unwrap_or(begin + DEFAULT_LINE_MS);
        let words = parse_enhanced_lrc_words(&timed[i].2, offset_ms, end);
        timestamps.push(SyncedLyricLine {
            begin,
            end,
            line: timed[i].1.clone(),
            words,
        });
    }

    normalize_synced(&mut timestamps);
    if timestamps.len() < 2 {
        (lines, Vec::new())
    } else {
        (lines, timestamps)
    }
}

fn normalize_synced(list: &mut [SyncedLyricLine]) {
    list.sort_by_key(|x| x.begin);
    for i in 0..list.len().saturating_sub(1) {
        let next_begin = list[i + 1].begin;
        if next_begin > list[i].begin && list[i].end > next_begin {
            list[i].end = next_begin;
        }
    }
}

fn decode_xml_entities(s: &str) -> String {
    let dec = NUM_ENTITY_DEC.replace_all(s, |caps: &regex::Captures| {
        caps[1]
            .parse::<u32>()
            .ok()
            .and_then(char::from_u32)
            .map(|c| c.to_string())
            .unwrap_or_else(|| caps[0].to_string())
    });
    let hex = NUM_ENTITY_HEX.replace_all(&dec, |caps: &regex::Captures| {
        u32::from_str_radix(&caps[1], 16)
            .ok()
            .and_then(char::from_u32)
            .map(|c| c.to_string())
            .unwrap_or_else(|| caps[0].to_string())
    });
    hex.replace("&apos;", "'")
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn parse_ttml_time(raw: &str) -> Option<u64> {
    let s = raw.trim();
    if let Some(ms_s) = s.strip_suffix("ms") {
        return ms_s.parse::<f64>().ok().map(|v| v.max(0.0).round() as u64);
    }
    if let Some(sec_s) = s.strip_suffix('s') {
        return sec_s.parse::<f64>().ok().map(|v| (v.max(0.0) * 1000.0).round() as u64);
    }
    if s.contains(':') {
        let parts: Vec<&str> = s.split(':').collect();
        match parts.as_slice() {
            [m, sec] => {
                let mv = m.parse::<f64>().ok()?;
                let sv = sec.parse::<f64>().ok()?;
                return Some(((mv * 60.0 + sv).max(0.0) * 1000.0).round() as u64);
            }
            [h, m, sec] => {
                let hv = h.parse::<f64>().ok()?;
                let mv = m.parse::<f64>().ok()?;
                let sv = sec.parse::<f64>().ok()?;
                return Some(((hv * 3600.0 + mv * 60.0 + sv).max(0.0) * 1000.0).round() as u64);
            }
            _ => return None,
        }
    }
    s.parse::<f64>().ok().map(|v| (v.max(0.0) * 1000.0).round() as u64)
}

pub fn parse_ttml_to_synced(xml: &str) -> (Vec<String>, Vec<SyncedLyricLine>) {
    let content = TTML_BODY
        .captures(xml)
        .map(|c| c[1].to_string())
        .unwrap_or_else(|| xml.to_string());

    let mut lines = Vec::new();
    let div_blocks: Vec<String> = TTML_DIV
        .captures_iter(&content)
        .map(|c| c[1].to_string())
        .collect();
    let blocks = if div_blocks.is_empty() {
        vec![content.clone()]
    } else {
        div_blocks
    };
    for block in blocks {
        let paras: Vec<_> = TTML_P.captures_iter(&block).collect();
        if paras.is_empty() {
            continue;
        }
        if !lines.is_empty() && !lines.last().map(|l: &String| l.is_empty()).unwrap_or(false) {
            lines.push(String::new());
            if lines.len() >= MAX_LINES {
                break;
            }
        }
        for p in paras {
            let with_spaces = XML_BR.replace_all(&p[2], " ");
            let text = clean_lyric_line(&decode_xml_entities(&XML_TAG.replace_all(&with_spaces, "")));
            if !text.is_empty() {
                lines.push(text);
                if lines.len() >= MAX_LINES {
                    break;
                }
            }
        }
    }
    while lines.last().map(|l| l.is_empty()).unwrap_or(false) {
        lines.pop();
    }

    let mut raw_ts = Vec::new();
    for p in TTML_P.captures_iter(&content) {
        let attrs = &p[1];
        let begin = TTML_BEGIN.captures(attrs).and_then(|c| parse_ttml_time(&c[1]));
        let end = TTML_END.captures(attrs).and_then(|c| parse_ttml_time(&c[1]));
        let inner = &p[2];
        let with_spaces = XML_BR.replace_all(inner, " ");
        let line = clean_lyric_line(&decode_xml_entities(&XML_TAG.replace_all(&with_spaces, "")));
        if let Some(b) = begin {
            if !line.is_empty() {
                raw_ts.push((b, end, line, inner.to_string()));
                if raw_ts.len() >= MAX_LINES {
                    break;
                }
            }
        }
    }

    let mut timestamps = Vec::new();
    for i in 0..raw_ts.len() {
        let (b, opt_e, ref line, ref inner) = raw_ts[i];
        let e = opt_e
            .filter(|ev| *ev > b)
            .or_else(|| raw_ts.get(i + 1).filter(|(nb, _, _, _)| *nb > b).map(|(nb, _, _, _)| *nb))
            .unwrap_or(b + DEFAULT_LINE_MS);
        let words = parse_ttml_words(inner, e);
        timestamps.push(SyncedLyricLine {
            begin: b,
            end: e,
            line: line.clone(),
            words,
        });
    }
    normalize_synced(&mut timestamps);
    if timestamps.len() < 2 {
        (lines, Vec::new())
    } else {
        (lines, timestamps)
    }
}

#[allow(clippy::too_many_arguments)]
fn match_track_meta(
    item_title: &str,
    item_artist: &str,
    item_dur: f64,
    want_title: &str,
    pattern: Option<&Regex>,
    want_artist_full: &str,
    want_artists: &[String],
    duration_sec: f64,
) -> Option<f64> {
    let r_title = norm_title(item_title);
    if r_title.is_empty() {
        return None;
    }
    if pattern.is_none() && want_title.is_empty() {
        return None;
    }
    let title_ok = match pattern {
        Some(rx) => rx.is_match(&r_title),
        None => r_title == want_title || r_title.contains(want_title) || want_title.contains(&r_title),
    };
    if !title_ok {
        return None;
    }
    let r_artist = norm_artist(item_artist);
    if r_artist.is_empty() {
        return None;
    }
    let r_hay = format!(" {r_artist} ");
    let w_hay = format!(" {want_artist_full} ");
    let artist_ok = w_hay.contains(&r_hay)
        || r_hay.contains(&w_hay)
        || want_artists.iter().any(|a| r_hay.contains(&format!(" {a} ")));
    if !artist_ok {
        return None;
    }
    let diff = if duration_sec > 0.0 && item_dur > 0.0 {
        (item_dur - duration_sec).abs()
    } else {
        0.0
    };
    if duration_sec > 0.0 && item_dur > 0.0 && diff > 25.0 {
        return None;
    }
    let penalty = if r_title == want_title { 0.0 } else { 10.0 };
    Some(diff + penalty)
}

fn clean_title_for_search(title: &str) -> String {
    let s1 = CLEAN_TITLE_PAREN.replace_all(title, "");
    let s2 = CLEAN_TITLE_BRACKET.replace_all(&s1, "");
    let s3 = CLEAN_TITLE_TAIL.replace_all(&s2, "");
    let s4 = MULTI_WS.replace_all(&s3, " ").trim().to_string();
    if s4.is_empty() {
        title.trim().to_string()
    } else {
        s4
    }
}

fn compile_yandex_candidates(json: &Value) -> Vec<Value> {
    let Some(sources) = json.get("sources").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    let mut meta: HashMap<String, &Value> = HashMap::new();
    for source in sources {
        if let Some(tracks) = source.get("tracks").and_then(|v| v.as_object()) {
            for (id, m) in tracks {
                meta.entry(id.clone()).or_insert(m);
            }
        }
    }

    let mut album_of: HashMap<String, (String, String)> = HashMap::new();
    for source in sources {
        if let Some(albums) = source.get("albums").and_then(|v| v.as_object()) {
            for album in albums.values() {
                let title = album
                    .get("title")
                    .and_then(|v| v.as_str())
                    .map(clean_text)
                    .unwrap_or_default();
                let cover = album
                    .get("coverUri")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                if let Some(vols) = album.get("volumes").and_then(|v| v.as_array()) {
                    for vol in vols {
                        if let Some(items) = vol.as_array() {
                            for t in items {
                                if let Some(tid) = t.get("id") {
                                    let id_s = match tid {
                                        Value::String(s) => s.clone(),
                                        Value::Number(n) => n.to_string(),
                                        _ => continue,
                                    };
                                    let entry = album_of.entry(id_s).or_insert_with(|| (String::new(), String::new()));
                                    if entry.0.is_empty() && !title.is_empty() {
                                        entry.0 = title.clone();
                                    }
                                    if entry.1.is_empty() && !cover.is_empty() {
                                        entry.1 = cover.clone();
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let mut seen = HashSet::new();
    let mut candidates = Vec::new();
    for source in sources {
        if let Some(storages) = source.get("tracksStorages").and_then(|v| v.as_array()) {
            for st in storages {
                let Some(template) = st.get("urlTemplate").and_then(|v| v.as_str()) else {
                    continue;
                };
                if !template.contains("%%") {
                    continue;
                }
                let Some(track_ids) = st.get("trackIds").and_then(|v| v.as_array()) else {
                    continue;
                };
                for raw in track_ids {
                    if candidates.len() >= MAX_ENTRIES {
                        break;
                    }
                    let (id, dur_ms) = if let Some(obj) = raw.as_object() {
                        let id = obj
                            .get("id")
                            .map(|v| match v {
                                Value::String(s) => s.clone(),
                                Value::Number(n) => n.to_string(),
                                _ => String::new(),
                            })
                            .unwrap_or_default();
                        let d = obj.get("durationMs").and_then(|v| v.as_f64());
                        (id, d)
                    } else {
                        let id = match raw {
                            Value::String(s) => s.clone(),
                            Value::Number(n) => n.to_string(),
                            _ => String::new(),
                        };
                        (id, None)
                    };
                    if !YANDEX_ID_RE.is_match(&id) || !seen.insert(id.clone()) {
                        continue;
                    }
                    let raw_url = with_scheme(template).replace("%%", &urlencoding::encode(&id));
                    let Some(url) = safe_https_url(&raw_url) else {
                        continue;
                    };
                    let mut c = Map::new();
                    c.insert("id".into(), Value::String(id.clone()));
                    c.insert("url".into(), Value::String(url));
                    let m = meta.get(&id).copied();
                    let ms = dur_ms.or_else(|| m.and_then(|mv| mv.get("durationMs").and_then(|v| v.as_f64())));
                    if let Some(ms_v) = ms {
                        if ms_v > 0.0 && ms_v <= 86_400_000.0 {
                            c.insert("durationSec".into(), json!((ms_v / 1000.0).round() as u64));
                        }
                    }
                    if let Some(mv) = m {
                        if let Some(t) = mv.get("title").and_then(|v| v.as_str()).map(clean_text).filter(|s| !s.is_empty()) {
                            c.insert("title".into(), Value::String(t));
                        }
                        if let Some(cv) = mv.get("coverUri").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                            c.insert("cover".into(), Value::String(cv.to_string()));
                        }
                        if let Some(arr) = mv.get("artists").and_then(|v| v.as_array()) {
                            let artists: Vec<String> = arr
                                .iter()
                                .filter_map(|a| a.get("name").and_then(|v| v.as_str()).map(clean_text))
                                .filter(|s| !s.is_empty())
                                .take(16)
                                .collect();
                            if !artists.is_empty() {
                                c.insert("artists".into(), json!(artists));
                            }
                        }
                        if let Some(ly) = lyrics_address(mv) {
                            c.insert("ly".into(), Value::String(ly));
                        }
                    }
                    if let Some((al_title, al_cover)) = album_of.get(&id) {
                        if !al_title.is_empty() {
                            c.insert("album".into(), Value::String(al_title.clone()));
                        }
                        if !c.contains_key("cover") && !al_cover.is_empty() {
                            c.insert("cover".into(), Value::String(al_cover.clone()));
                        }
                    }
                    candidates.push(Value::Object(c));
                }
            }
        }
    }

    for (id, mv) in meta {
        if candidates.len() >= MAX_ENTRIES {
            break;
        }
        if seen.contains(&id) || !YANDEX_ID_RE.is_match(&id) {
            continue;
        }
        let title = mv.get("title").and_then(|v| v.as_str()).map(clean_text).unwrap_or_default();
        let ly = lyrics_address(mv);
        if title.is_empty() && ly.is_none() {
            continue;
        }
        let mut c = Map::new();
        c.insert("id".into(), Value::String(id.clone()));
        c.insert("url".into(), Value::String(String::new()));
        c.insert("titleOnly".into(), Value::Bool(true));
        if !title.is_empty() {
            c.insert("title".into(), Value::String(title));
        }
        if let Some(l) = ly {
            c.insert("ly".into(), Value::String(l));
        }
        if let Some(arr) = mv.get("artists").and_then(|v| v.as_array()) {
            let artists: Vec<String> = arr
                .iter()
                .filter_map(|a| a.get("name").and_then(|v| v.as_str()).map(clean_text))
                .filter(|s| !s.is_empty())
                .take(16)
                .collect();
            if !artists.is_empty() {
                c.insert("artists".into(), json!(artists));
            }
        }
        candidates.push(Value::Object(c));
    }
    candidates
}

fn is_yandex_list(json: &Value) -> bool {
    json.get("sources")
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().any(|s| s.get("tracksStorages").is_some()))
        .unwrap_or(false)
}

fn merge_yandex_candidates(primary: &[Value], secondary: &[Value]) -> (Vec<Value>, usize, usize) {
    let mut out: Vec<Map<String, Value>> = Vec::new();
    let mut by_id: HashMap<String, usize> = HashMap::new();
    for c in primary {
        let Some(obj) = c.as_object() else { continue };
        let Some(id) = obj.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
            continue;
        };
        if let Some(&idx) = by_id.get(id) {
            out[idx] = obj.clone();
        } else {
            by_id.insert(id.to_string(), out.len());
            out.push(obj.clone());
        }
    }

    let mut added = 0usize;
    let mut enriched = 0usize;
    const STR_FIELDS: [&str; 6] = ["title", "cover", "album", "albumType", "date", "ly"];
    const NUM_FIELDS: [&str; 3] = ["year", "trackCount", "durationSec"];
    const ARR_FIELDS: [&str; 2] = ["artists", "albumArtists"];

    for s_val in secondary {
        let Some(s) = s_val.as_object() else { continue };
        let Some(id) = s.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
            continue;
        };
        let Some(&idx) = by_id.get(id) else {
            by_id.insert(id.to_string(), out.len());
            out.push(s.clone());
            added += 1;
            continue;
        };

        let cur = &mut out[idx];
        let mut changed = false;

        let sec_has_url = !s.get("titleOnly").and_then(|v| v.as_bool()).unwrap_or(false)
            && s.get("url")
                .and_then(|v| v.as_str())
                .map(|x| !x.is_empty())
                .unwrap_or(false);
        if sec_has_url {
            let prev_dur_val = cur.get("durationSec").cloned();
            let prev_dur = prev_dur_val.as_ref().and_then(|v| v.as_f64()).unwrap_or(0.0);
            let cur_url = cur.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let sec_url = s.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let cur_title_only = cur.get("titleOnly").and_then(|v| v.as_bool()).unwrap_or(false);
            if cur_url != sec_url || cur_title_only {
                if let Some(url_val) = s.get("url") {
                    cur.insert("url".into(), url_val.clone());
                }
                cur.remove("titleOnly");
                changed = true;
            }
            let sec_d = s.get("durationSec").and_then(|v| v.as_f64()).unwrap_or(0.0);
            if sec_d > 0.0 {
                let has_alt = cur
                    .get("altDurationSec")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(0.0)
                    > 0.0;
                if prev_dur > 0.0 && (prev_dur - sec_d).abs() > DURATION_TOLERANCE && !has_alt {
                    if let Some(pv) = prev_dur_val {
                        cur.insert("altDurationSec".into(), pv);
                    }
                }
                let cur_d_now = cur.get("durationSec").and_then(|v| v.as_f64()).unwrap_or(0.0);
                if (cur_d_now - sec_d).abs() > f64::EPSILON {
                    if let Some(d_val) = s.get("durationSec") {
                        cur.insert("durationSec".into(), d_val.clone());
                    }
                    changed = true;
                }
            }
        }

        for k in STR_FIELDS {
            let cur_empty = cur
                .get(k)
                .and_then(|v| v.as_str())
                .map(|x| x.is_empty())
                .unwrap_or(true);
            if cur_empty {
                if let Some(sv) = s.get(k).and_then(|v| v.as_str()).filter(|x| !x.is_empty()) {
                    cur.insert(k.into(), Value::String(sv.to_string()));
                    changed = true;
                }
            }
        }

        for k in NUM_FIELDS {
            let cur_val = cur.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
            let sec_val = s.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
            if cur_val <= 0.0 && sec_val > 0.0 {
                if let Some(sv) = s.get(k) {
                    cur.insert(k.into(), sv.clone());
                    changed = true;
                }
            }
        }

        for k in ARR_FIELDS {
            let cur_empty = cur
                .get(k)
                .and_then(|v| v.as_array())
                .map(|a| a.is_empty())
                .unwrap_or(true);
            if cur_empty {
                if let Some(arr) = s.get(k).and_then(|v| v.as_array()).filter(|a| !a.is_empty()) {
                    cur.insert(k.into(), Value::Array(arr.clone()));
                    changed = true;
                }
            }
        }

        let cur_d = cur.get("durationSec").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let sec_d = s.get("durationSec").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let has_alt = cur
            .get("altDurationSec")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0)
            > 0.0;
        if cur_d > 0.0 && sec_d > 0.0 && (cur_d - sec_d).abs() > DURATION_TOLERANCE && !has_alt {
            if let Some(d_val) = s.get("durationSec") {
                cur.insert("altDurationSec".into(), d_val.clone());
                changed = true;
            }
        }

        if changed {
            enriched += 1;
        }
    }

    (out.into_iter().map(Value::Object).collect(), added, enriched)
}

fn compile_native_entries(json: &Value) -> Vec<Value> {
    let sources: Vec<&Value> = if let Some(arr) = json.get("sources").and_then(|v| v.as_array()) {
        arr.iter().collect()
    } else {
        vec![json]
    };
    let mut map: HashMap<String, Value> = HashMap::new();
    for source in sources {
        if let Some(tracks) = source.get("tracks").and_then(|v| v.as_object()) {
            for (k, raw) in tracks {
                if KEY_RE.is_match(k) && raw.is_object() {
                    map.entry(k.clone()).or_insert_with(|| raw.clone());
                }
            }
        }
        if let Some(storages) = source.get("audioStorages").and_then(|v| v.as_array()) {
            for st in storages {
                let Some(template) = st.get("urlTemplate").and_then(|v| v.as_str()) else {
                    continue;
                };
                if !template.contains("%%") {
                    continue;
                }
                if let Some(items) = st.get("tracks").and_then(|v| v.as_array()) {
                    for item in items {
                        let (key, file) = if let Some(s) = item.as_str() {
                            (s.to_string(), s.to_string())
                        } else if let Some(obj) = item.as_object() {
                            let k = obj.get("key").and_then(|v| v.as_str()).unwrap_or("").to_string();
                            let f = obj
                                .get("file")
                                .and_then(|v| v.as_str())
                                .filter(|s| !s.is_empty())
                                .unwrap_or(&k)
                                .to_string();
                            (k, f)
                        } else {
                            continue;
                        };
                        if !KEY_RE.is_match(&key) {
                            continue;
                        }
                        if let Some(url) =
                            safe_https_url(&with_scheme(template).replace("%%", &urlencoding::encode(&file)))
                        {
                            map.entry(key).or_insert_with(|| json!({ "url": url }));
                        }
                    }
                }
            }
        }
    }
    map.into_iter().map(|(k, v)| json!([k, v])).collect()
}

fn compile_extra_names(json: &Value) -> Vec<Value> {
    let sources: Vec<&Value> = if let Some(arr) = json.get("sources").and_then(|v| v.as_array()) {
        arr.iter().collect()
    } else {
        vec![json]
    };
    let mut out = Vec::new();
    for source in sources {
        if let Some(by_name) = source.get("byName").and_then(|v| v.as_array()) {
            for raw in by_name {
                let Some(title) = raw.get("title").and_then(|v| v.as_str()).map(clean_text).filter(|s| !s.is_empty()) else {
                    continue;
                };
                let artists: Vec<String> = if let Some(arr) = raw.get("artists").and_then(|v| v.as_array()) {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(clean_text))
                        .filter(|s| !s.is_empty())
                        .collect()
                } else if let Some(s) = raw.get("artist").and_then(|v| v.as_str()) {
                    s.split([',', ';']).map(clean_text).filter(|x| !x.is_empty()).collect()
                } else {
                    Vec::new()
                };
                if artists.is_empty() {
                    continue;
                }
                let url = raw.get("url").and_then(|v| v.as_str()).and_then(safe_https_url).unwrap_or_default();
                let title_only = raw.get("titleOnly").and_then(|v| v.as_bool()).unwrap_or(false);
                if !title_only && url.is_empty() {
                    continue;
                }
                let norm_t = norm_title(&title);
                if norm_t.is_empty() {
                    continue;
                }
                let norm_a: Vec<String> = artists.iter().map(|a| norm_artist(a)).filter(|s| !s.is_empty()).collect();
                if norm_a.is_empty() {
                    continue;
                }
                let mut e = Map::new();
                e.insert("t".into(), Value::String(norm_t));
                e.insert("a".into(), json!(norm_a));
                e.insert("d".into(), json!(raw.get("durationSec").and_then(|v| v.as_f64()).unwrap_or(0.0)));
                e.insert("u".into(), Value::String(if title_only { String::new() } else { url }));
                e.insert("T".into(), Value::String(title));
                e.insert("A".into(), json!(artists));
                if let Some(cv) = raw.get("cover").and_then(|v| v.as_str()).and_then(cover_address) {
                    e.insert("cv".into(), Value::String(cv));
                }
                if let Some(ly) = raw.get("lyrics").and_then(|v| v.as_str()).and_then(safe_https_url) {
                    e.insert("ly".into(), Value::String(ly));
                }
                out.push(Value::Object(e));
            }
        }
    }
    out
}

fn build_name_entries(candidates: &[Value], names: &Map<String, Value>) -> (Vec<Value>, usize) {
    let mut entries = Vec::new();
    let mut unresolved = 0usize;
    for c in candidates {
        let id = c.get("id").and_then(|v| v.as_str()).unwrap_or("");
        let n = names.get(id);
        let mut titles = Vec::new();
        for s in [
            c.get("title").and_then(|v| v.as_str()),
            n.and_then(|nv| nv.get("t").and_then(|v| v.as_str())),
        ]
        .into_iter()
        .flatten()
        {
            let nt = norm_title(s);
            if !nt.is_empty() && !titles.contains(&nt) {
                titles.push(nt);
            }
        }
        let mut artists = Vec::new();
        let mut seen_a = HashSet::new();
        if let Some(arr) = c.get("artists").and_then(|v| v.as_array()) {
            for a in arr {
                if let Some(s) = a.as_str() {
                    let na = norm_artist(s);
                    if !na.is_empty() && seen_a.insert(na.clone()) {
                        artists.push(na);
                    }
                }
            }
        }
        if let Some(arr) = n.and_then(|nv| nv.get("a").and_then(|v| v.as_array())) {
            for a in arr {
                if let Some(s) = a.as_str() {
                    let na = norm_artist(s);
                    if !na.is_empty() && seen_a.insert(na.clone()) {
                        artists.push(na);
                    }
                }
            }
        }
        if titles.is_empty() || artists.is_empty() {
            unresolved += 1;
            continue;
        }
        let d = c
            .get("durationSec")
            .and_then(|v| v.as_f64())
            .or_else(|| n.and_then(|nv| nv.get("d").and_then(|v| v.as_f64())))
            .unwrap_or(0.0);
        let display_title = c
            .get("title")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                n.and_then(|nv| nv.get("t").and_then(|v| v.as_str()))
                    .filter(|s| !s.is_empty())
            })
            .unwrap_or("");
        let title_only = c.get("titleOnly").and_then(|v| v.as_bool()).unwrap_or(false);
        let u = if title_only {
            ""
        } else {
            c.get("url").and_then(|v| v.as_str()).unwrap_or("")
        };
        let cv = pick_cover(
            c.get("cover").and_then(|v| v.as_str()),
            n.and_then(|nv| nv.get("c").and_then(|v| v.as_str())),
        );
        let ly = c.get("ly").and_then(|v| v.as_str()).filter(|s| !s.is_empty());

        let mut ds: Vec<f64> = Vec::new();
        let mut add_alt_dur = |sec: f64| {
            if sec > 0.0
                && d > 0.0
                && (sec - d).abs() > DURATION_TOLERANCE
                && !ds.iter().any(|x| (*x - sec).abs() <= DURATION_TOLERANCE)
            {
                ds.push(sec);
            }
        };
        if let Some(nd) = n.and_then(|nv| nv.get("d").and_then(|v| v.as_f64())) {
            add_alt_dur(nd);
        }
        if let Some(alt) = c.get("altDurationSec").and_then(|v| v.as_f64()) {
            add_alt_dur(alt);
        }

        for t in titles {
            let mut e = Map::new();
            e.insert("t".into(), Value::String(t));
            e.insert("a".into(), json!(artists));
            e.insert("d".into(), json!(d));
            if !ds.is_empty() {
                e.insert("ds".into(), json!(ds));
            }
            e.insert("u".into(), Value::String(u.to_string()));
            if !display_title.is_empty() {
                e.insert("T".into(), Value::String(display_title.to_string()));
            }
            if let Some(ref c_url) = cv {
                if !c_url.is_empty() {
                    e.insert("cv".into(), Value::String(c_url.clone()));
                }
            }
            if let Some(l) = ly {
                e.insert("ly".into(), Value::String(l.to_string()));
            }
            entries.push(Value::Object(e));
        }
    }
    (entries, unresolved)
}

type StateChangeCallback = Arc<dyn Fn(FckCensorState) + Send + Sync>;

pub struct FckCensorRuntime {
    storage_path: PathBuf,
    storage: RwLock<Value>,
    matcher: Arc<FckCensorMatcher>,
    client: reqwest::Client,
    version: String,
    refresh_lock: Mutex<()>,
    save_lock: std::sync::Mutex<()>,
    on_state_change: RwLock<Option<StateChangeCallback>>,
}

impl FckCensorRuntime {
    pub fn new(
        app_data_dir: &Path,
        resource_dir: Option<&Path>,
        matcher: Arc<FckCensorMatcher>,
    ) -> Self {
        let storage_path = app_data_dir.join("fckcensor-storage.json");
        let version = resource_dir
            .map(|r| r.join("extensions/fckcensor-vk/manifest.json"))
            .and_then(|p| fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|v| v.get("version").and_then(|x| x.as_str()).map(String::from))
            .unwrap_or_else(|| "0.6.0".to_string());

        let loaded = fs::read_to_string(&storage_path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .filter(|v| v.is_object())
            .unwrap_or_else(|| json!({}));

        matcher.rebuild_index(&loaded);

        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .unwrap_or_default();

        Self {
            storage_path,
            storage: RwLock::new(loaded),
            matcher,
            client,
            version,
            refresh_lock: Mutex::new(()),
            save_lock: std::sync::Mutex::new(()),
            on_state_change: RwLock::new(None),
        }
    }

    pub fn set_state_listener<F>(&self, cb: F)
    where
        F: Fn(FckCensorState) + Send + Sync + 'static,
    {
        if let Ok(mut guard) = self.on_state_change.write() {
            *guard = Some(Arc::new(cb));
        }
    }

    fn emit_state(&self) {
        let cb = self.on_state_change.read().ok().and_then(|g| g.clone());
        if let Some(f) = cb {
            f(self.get_sync_state());
        }
    }

    fn save_storage(&self, _hint: &Value) {
        let _guard = self.save_lock.lock().unwrap_or_else(|e| e.into_inner());
        let latest = match self.storage.read() {
            Ok(g) => g.clone(),
            Err(_) => return,
        };
        if let Some(parent) = self.storage_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let Ok(s) = serde_json::to_string(&latest) else {
            return;
        };
        let tmp_path = self.storage_path.with_extension("json.tmp");
        if fs::write(&tmp_path, s).is_err() {
            return;
        }
        if fs::rename(&tmp_path, &self.storage_path).is_err() {
            // Fallback for Windows when target exists and rename fails
            let _ = fs::remove_file(&self.storage_path);
            let _ = fs::rename(&tmp_path, &self.storage_path);
        }
    }

    fn normalize_settings(val: &Value) -> FckCensorSettings {
        val.get("settings")
            .and_then(|v| serde_json::from_value::<FckCensorSettings>(v.clone()).ok())
            .unwrap_or_default()
    }

    pub fn get_settings(&self) -> FckCensorSettings {
        self.storage
            .read()
            .map(|s| Self::normalize_settings(&s))
            .unwrap_or_default()
    }

    pub fn list_manual_overrides(&self) -> Vec<ManualOverride> {
        let Ok(guard) = self.storage.read() else {
            return Vec::new();
        };
        guard
            .get(MANUAL_OVERRIDES_KEY)
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| serde_json::from_value::<ManualOverride>(x.clone()).ok())
                    .filter(|o| !o.key.is_empty())
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn save_manual_override(&self, entry: ManualOverride) -> Vec<ManualOverride> {
        let (list, next_snap) = {
            let mut guard = self.storage.write().unwrap_or_else(|e| e.into_inner());
            let mut list: Vec<ManualOverride> = guard
                .get(MANUAL_OVERRIDES_KEY)
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| serde_json::from_value::<ManualOverride>(x.clone()).ok())
                        .filter(|o| !o.key.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            list.retain(|o| o.key != entry.key);
            list.insert(0, entry);
            if let Some(obj) = guard.as_object_mut() {
                obj.insert(MANUAL_OVERRIDES_KEY.into(), json!(list));
            }
            (list, guard.clone())
        };
        self.save_storage(&next_snap);
        self.matcher.rebuild_index(&next_snap);
        self.emit_state();
        list
    }

    pub fn delete_manual_override(&self, key: &str) -> Vec<ManualOverride> {
        let (list, next_snap) = {
            let mut guard = self.storage.write().unwrap_or_else(|e| e.into_inner());
            let mut list: Vec<ManualOverride> = guard
                .get(MANUAL_OVERRIDES_KEY)
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| serde_json::from_value::<ManualOverride>(x.clone()).ok())
                        .filter(|o| !o.key.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            list.retain(|o| o.key != key);
            if let Some(obj) = guard.as_object_mut() {
                obj.insert(MANUAL_OVERRIDES_KEY.into(), json!(list));
            }
            (list, guard.clone())
        };
        self.save_storage(&next_snap);
        self.matcher.rebuild_index(&next_snap);
        self.emit_state();
        list
    }

    pub fn update_settings(&self, patch: FckCensorSettingsPatch) -> FckCensorState {
        let next_snap = {
            let mut guard = self.storage.write().unwrap_or_else(|e| e.into_inner());
            let mut cur = Self::normalize_settings(&guard);
            if let Some(v) = patch.enabled {
                cur.enabled = v;
            }
            if let Some(v) = patch.mark_replaced {
                cur.mark_replaced = v;
            }
            if let Some(v) = patch.name_match {
                cur.name_match = v;
            }
            if let Some(v) = patch.insert_tracks {
                cur.insert_tracks = v;
            }
            if let Some(v) = patch.lite {
                cur.lite = v;
            }
            let yandex_token_updated = patch.yandex_token.is_some();
            if let Some(v) = patch.yandex_token {
                cur.yandex_token = v;
            }
            if let Some(v) = patch.list_url {
                cur.list_url = v;
            }
            if let Some(v) = patch.refresh_hours {
                cur.refresh_hours = v.clamp(1, 168);
            }
            if let Some(obj) = guard.as_object_mut() {
                obj.insert("settings".into(), json!(cur));
                if yandex_token_updated {
                    if let Some(ym) = obj.get_mut("yandex_meta").and_then(|v| v.as_object_mut()) {
                        ym.insert("error".into(), json!(""));
                        ym.insert("authError".into(), json!(false));
                    }
                }
            }
            guard.clone()
        };
        self.save_storage(&next_snap);
        let st = self.get_sync_state();
        self.emit_state();
        st
    }

    pub fn get_sync_state(&self) -> FckCensorState {
        let Ok(guard) = self.storage.read() else {
            return FckCensorState {
                installed: true,
                version: self.version.clone(),
                ready: false,
                settings: FckCensorSettings::default(),
                remote_meta: None,
                yandex_meta: None,
                overrides_count: 0,
            };
        };
        let settings = Self::normalize_settings(&guard);
        let remote_meta = guard.get("remote_meta").cloned().filter(|v| v.is_object());
        let yandex_meta = guard.get("yandex_meta").cloned().filter(|v| v.is_object());
        let overrides_count = guard
            .get(MANUAL_OVERRIDES_KEY)
            .and_then(|v| v.as_array())
            .map(|a| a.len())
            .unwrap_or(0);
        let ready = remote_meta
            .as_ref()
            .and_then(|m| m.get("count"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0)
            > 0
            || guard
                .get("remote_names")
                .and_then(|v| v.as_array())
                .map(|a| !a.is_empty())
                .unwrap_or(false);
        FckCensorState {
            installed: true,
            version: self.version.clone(),
            ready,
            settings,
            remote_meta,
            yandex_meta,
            overrides_count,
        }
    }

    pub fn needs_background_refresh(&self) -> bool {
        let Ok(guard) = self.storage.read() else {
            return true;
        };
        let settings = Self::normalize_settings(&guard);
        if !settings.enabled || settings.list_url.trim().is_empty() {
            return false;
        }
        let checked_at = guard
            .get("remote_meta")
            .and_then(|m| m.get("checkedAt"))
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        let has_data = guard
            .get("remote_names")
            .and_then(|v| v.as_array())
            .map(|a| !a.is_empty())
            .unwrap_or(false)
            || guard
                .get("remote_entries")
                .and_then(|v| v.as_array())
                .map(|a| !a.is_empty())
                .unwrap_or(false);
        if !has_data {
            return true;
        }
        let default_list_url = FckCensorSettings::default().list_url;
        if settings.list_url.trim() == default_list_url.trim() {
            let remote_meta = guard.get("remote_meta");
            let kind = remote_meta
                .and_then(|m| m.get("kind"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let secondary_merged = remote_meta
                .and_then(|m| m.get("secondaryMerged"))
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let merge_version = remote_meta
                .and_then(|m| m.get("mergeVersion"))
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            if kind == "yandex" && (!secondary_merged || merge_version < MERGE_SCHEMA_VERSION) {
                return true;
            }
        }
        let max_age_ms = (settings.refresh_hours.max(1) as u64) * 3_600_000;
        now_ms().saturating_sub(checked_at) > max_age_ms
    }

    async fn fetch_secondary_yandex_list(&self, force: bool) -> (Vec<Value>, bool) {
        let (old_meta, old_candidates) = {
            let Ok(st) = self.storage.read() else {
                return (Vec::new(), false);
            };
            let meta = st
                .get("secondary_meta")
                .cloned()
                .filter(|v| v.is_object())
                .unwrap_or_else(|| json!({}));
            let cands = st
                .get("secondary_candidates")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            (meta, cands)
        };

        let mut req = self.client.get(SECONDARY_LIST_URL);
        if !force
            && old_meta.get("url").and_then(|v| v.as_str()) == Some(SECONDARY_LIST_URL)
        {
            if let Some(etag) = old_meta.get("etag").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                req = req.header("If-None-Match", etag);
            }
        }

        let res = match req.send().await {
            Ok(r) => r,
            Err(e) => {
                self.patch_obj_field(
                    "secondary_meta",
                    json!({
                        "url": SECONDARY_LIST_URL,
                        "checkedAt": now_ms(),
                        "error": e.to_string(),
                    }),
                );
                return (old_candidates, false);
            }
        };

        let status = res.status().as_u16();
        if status == 304 {
            self.patch_obj_field(
                "secondary_meta",
                json!({
                    "url": SECONDARY_LIST_URL,
                    "checkedAt": now_ms(),
                    "error": "",
                }),
            );
            return (old_candidates, false);
        }

        if !res.status().is_success() {
            let msg = format!("HTTP {status}");
            self.patch_obj_field(
                "secondary_meta",
                json!({
                    "url": SECONDARY_LIST_URL,
                    "checkedAt": now_ms(),
                    "error": msg,
                }),
            );
            return (old_candidates, false);
        }

        let etag = res
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();

        if res.content_length().unwrap_or(0) > MAX_BYTES as u64 {
            self.patch_obj_field(
                "secondary_meta",
                json!({
                    "url": SECONDARY_LIST_URL,
                    "checkedAt": now_ms(),
                    "error": "Второй список слишком большой",
                }),
            );
            return (old_candidates, false);
        }

        let bytes = match res.bytes().await {
            Ok(b) => b,
            Err(e) => {
                self.patch_obj_field(
                    "secondary_meta",
                    json!({
                        "url": SECONDARY_LIST_URL,
                        "checkedAt": now_ms(),
                        "error": e.to_string(),
                    }),
                );
                return (old_candidates, false);
            }
        };

        if bytes.len() > MAX_BYTES {
            self.patch_obj_field(
                "secondary_meta",
                json!({
                    "url": SECONDARY_LIST_URL,
                    "checkedAt": now_ms(),
                    "error": "Второй список слишком большой",
                }),
            );
            return (old_candidates, false);
        }

        let parsed: Value = match serde_json::from_slice(&bytes) {
            Ok(v) => v,
            Err(_) => {
                self.patch_obj_field(
                    "secondary_meta",
                    json!({
                        "url": SECONDARY_LIST_URL,
                        "checkedAt": now_ms(),
                        "error": "Ответ второго списка не является JSON",
                    }),
                );
                return (old_candidates, false);
            }
        };

        if !is_yandex_list(&parsed) {
            self.patch_obj_field(
                "secondary_meta",
                json!({
                    "url": SECONDARY_LIST_URL,
                    "checkedAt": now_ms(),
                    "error": "Второй список не в формате FckCensor",
                }),
            );
            return (old_candidates, false);
        }

        let candidates = compile_yandex_candidates(&parsed);
        let now = now_ms();
        let snap = {
            let mut st = self.storage.write().unwrap_or_else(|e| e.into_inner());
            let obj = st.as_object_mut().unwrap();
            obj.insert("secondary_candidates".into(), json!(candidates));
            obj.insert(
                "secondary_meta".into(),
                json!({
                    "url": SECONDARY_LIST_URL,
                    "etag": etag,
                    "fetchedAt": now,
                    "checkedAt": now,
                    "count": candidates.len(),
                    "error": "",
                }),
            );
            st.clone()
        };
        self.save_storage(&snap);
        (candidates, true)
    }

    pub async fn refresh_database(&self) -> Result<(), String> {
        let _guard = self.refresh_lock.lock().await;
        let settings = self.get_settings();
        let default_list_url = FckCensorSettings::default().list_url;
        let use_secondary = settings.list_url.trim() == default_list_url.trim();

        // 1. Fetch main list
        if settings.list_url.trim().is_empty() {
            let had_url = self
                .storage
                .read()
                .ok()
                .and_then(|s| {
                    s.get("remote_meta")
                        .and_then(|m| m.get("url"))
                        .and_then(|u| u.as_str())
                        .map(|u| !u.is_empty())
                })
                .unwrap_or(false);
            if had_url {
                let snap = {
                    let mut st = self.storage.write().unwrap_or_else(|e| e.into_inner());
                    let obj = st.as_object_mut().unwrap();
                    obj.insert("native_entries".into(), json!([]));
                    obj.insert("remote_meta".into(), json!({}));
                    obj.insert("yandex_candidates".into(), json!([]));
                    obj.insert("primary_candidates".into(), json!([]));
                    obj.insert("secondary_candidates".into(), json!([]));
                    obj.insert("secondary_meta".into(), json!({}));
                    obj.insert("yandex_meta".into(), json!({}));
                    st.clone()
                };
                self.save_storage(&snap);
            }
        } else {
            let (prev_etag, prev_kind, prev_secondary_merged, prev_merge_version) = self
                .storage
                .read()
                .ok()
                .and_then(|s| s.get("remote_meta").cloned())
                .map(|m| {
                    let etag = if m.get("url").and_then(|u| u.as_str()) == Some(settings.list_url.as_str()) {
                        m.get("etag").and_then(|e| e.as_str()).unwrap_or("").to_string()
                    } else {
                        String::new()
                    };
                    let kind = m.get("kind").and_then(|k| k.as_str()).unwrap_or("").to_string();
                    let merged = m.get("secondaryMerged").and_then(|v| v.as_bool()).unwrap_or(false);
                    let merge_ver = m.get("mergeVersion").and_then(|v| v.as_u64()).unwrap_or(0);
                    (etag, kind, merged, merge_ver)
                })
                .unwrap_or_default();

            let mut req = self.client.get(settings.list_url.trim());
            if !prev_etag.is_empty() {
                req = req.header("If-None-Match", &prev_etag);
            }
            let res = req.send().await.map_err(|e| format!("Ошибка загрузки списка: {e}"))?;
            let status = res.status().as_u16();
            if status == 304 {
                if use_secondary && prev_kind == "yandex" {
                    let (sec_candidates, sec_changed) = self.fetch_secondary_yandex_list(false).await;
                    if sec_changed
                        || ((!prev_secondary_merged || prev_merge_version < MERGE_SCHEMA_VERSION)
                            && !sec_candidates.is_empty())
                    {
                        let primary = {
                            let st = self.storage.read().unwrap_or_else(|e| e.into_inner());
                            let stored_primary = st
                                .get("primary_candidates")
                                .and_then(|v| v.as_array())
                                .cloned()
                                .unwrap_or_default();
                            if !stored_primary.is_empty() {
                                stored_primary
                            } else {
                                st.get("yandex_candidates")
                                    .and_then(|v| v.as_array())
                                    .cloned()
                                    .unwrap_or_default()
                            }
                        };
                        let (merged_candidates, added, _) =
                            merge_yandex_candidates(&primary, &sec_candidates);
                        let merged_len = merged_candidates.len();
                        let snap = {
                            let mut st = self.storage.write().unwrap_or_else(|e| e.into_inner());
                            let obj = st.as_object_mut().unwrap();
                            obj.insert("primary_candidates".into(), json!(primary));
                            obj.insert("yandex_candidates".into(), json!(merged_candidates));
                            let target = obj.entry("remote_meta").or_insert_with(|| json!({}));
                            if let Some(t_obj) = target.as_object_mut() {
                                t_obj.insert("checkedAt".into(), json!(now_ms()));
                                t_obj.insert("error".into(), json!(""));
                                t_obj.insert("count".into(), json!(merged_len));
                                t_obj.insert("secondaryCount".into(), json!(added));
                                t_obj.insert("secondaryMerged".into(), json!(true));
                                t_obj.insert("mergeVersion".into(), json!(MERGE_SCHEMA_VERSION));
                            }
                            st.clone()
                        };
                        self.save_storage(&snap);
                    } else {
                        self.patch_obj_field("remote_meta", json!({ "checkedAt": now_ms(), "error": "" }));
                    }
                } else {
                    self.patch_obj_field("remote_meta", json!({ "checkedAt": now_ms(), "error": "" }));
                }
            } else if res.status().is_success() {
                let etag = res
                    .headers()
                    .get("etag")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("")
                    .to_string();
                let bytes = res.bytes().await.map_err(|e| format!("Ошибка чтения списка: {e}"))?;
                if bytes.len() > MAX_BYTES {
                    return Err("Список слишком большой".to_string());
                }
                let parsed: Value =
                    serde_json::from_slice(&bytes).map_err(|_| "Ответ не является JSON".to_string())?;
                let is_yandex = is_yandex_list(&parsed);

                if is_yandex {
                    let primary = compile_yandex_candidates(&parsed);
                    let (final_candidates, added, secondary_merged) = if use_secondary {
                        let (sec_candidates, _) = self.fetch_secondary_yandex_list(false).await;
                        let (merged, added, _) = merge_yandex_candidates(&primary, &sec_candidates);
                        (merged, added, !sec_candidates.is_empty())
                    } else {
                        (primary.clone(), 0, false)
                    };
                    let count = final_candidates.len();
                    let now = now_ms();
                    let snap = {
                        let mut st = self.storage.write().unwrap_or_else(|e| e.into_inner());
                        let obj = st.as_object_mut().unwrap();
                        obj.insert("primary_candidates".into(), json!(primary));
                        obj.insert("yandex_candidates".into(), json!(final_candidates));
                        obj.insert("native_entries".into(), json!([]));
                        if !use_secondary {
                            obj.insert("secondary_candidates".into(), json!([]));
                        }
                        obj.insert(
                            "remote_meta".into(),
                            json!({
                                "url": settings.list_url,
                                "etag": etag,
                                "fetchedAt": now,
                                "checkedAt": now,
                                "error": "",
                                "kind": "yandex",
                                "count": count,
                                "secondaryCount": added,
                                "secondaryMerged": secondary_merged,
                                "mergeVersion": if secondary_merged { MERGE_SCHEMA_VERSION } else { 0 }
                            }),
                        );
                        st.clone()
                    };
                    self.save_storage(&snap);
                } else {
                    let entries = compile_native_entries(&parsed);
                    let count = entries.len();
                    let now = now_ms();
                    let snap = {
                        let mut st = self.storage.write().unwrap_or_else(|e| e.into_inner());
                        let obj = st.as_object_mut().unwrap();
                        obj.insert("native_entries".into(), json!(entries));
                        obj.insert("remote_entries".into(), json!(entries));
                        obj.insert("primary_candidates".into(), json!([]));
                        obj.insert("secondary_candidates".into(), json!([]));
                        obj.insert("yandex_candidates".into(), json!([]));
                        obj.insert(
                            "remote_meta".into(),
                            json!({
                                "url": settings.list_url,
                                "etag": etag,
                                "fetchedAt": now,
                                "checkedAt": now,
                                "error": "",
                                "kind": "native",
                                "count": count
                            }),
                        );
                        st.clone()
                    };
                    self.save_storage(&snap);
                }
            } else {
                let msg = format!("HTTP {status}");
                self.patch_obj_field("remote_meta", json!({ "url": settings.list_url, "checkedAt": now_ms(), "error": msg }));
                return Err(msg);
            }
        }

        // 2. Fetch extra.json (best effort)
        if let Ok(res) = self.client.get(EXTRA_URL).send().await {
            if res.status().is_success() {
                if let Ok(bytes) = res.bytes().await {
                    if bytes.len() <= MAX_BYTES {
                        if let Ok(parsed) = serde_json::from_slice::<Value>(&bytes) {
                            let extra_names = compile_extra_names(&parsed);
                            let extra_entries = compile_native_entries(&parsed);
                            let snap = {
                                let mut st = self.storage.write().unwrap_or_else(|e| e.into_inner());
                                let obj = st.as_object_mut().unwrap();
                                obj.insert("extra_names".into(), json!(extra_names));
                                obj.insert("extra_entries".into(), json!(extra_entries));
                                // Publish combined remote_entries
                                let mut merged = Vec::new();
                                let kind = obj
                                    .get("remote_meta")
                                    .and_then(|m| m.get("kind"))
                                    .and_then(|k| k.as_str())
                                    .unwrap_or("");
                                if kind == "native" {
                                    if let Some(own) = obj.get("native_entries").and_then(|v| v.as_array()) {
                                        merged.extend(own.iter().cloned());
                                    }
                                }
                                merged.extend(extra_entries);
                                obj.insert("remote_entries".into(), json!(merged));
                                st.clone()
                            };
                            self.save_storage(&snap);
                        }
                    }
                }
            }
        }

        // 3. Rebuild names from already cached metadata
        self.rebuild_names_and_index();
        self.emit_state();

        // 4. Resolve missing Yandex track names in batches of 100
        let _ = self.resolve_yandex_names(&settings.yandex_token).await;
        self.rebuild_names_and_index();
        self.emit_state();
        Ok(())
    }

    fn patch_obj_field(&self, key: &str, patch: Value) {
        let snap = {
            let mut st = self.storage.write().unwrap_or_else(|e| e.into_inner());
            let obj = st.as_object_mut().unwrap();
            let target = obj.entry(key).or_insert_with(|| json!({}));
            if let (Some(t_obj), Some(p_obj)) = (target.as_object_mut(), patch.as_object()) {
                for (k, v) in p_obj {
                    t_obj.insert(k.clone(), v.clone());
                }
            }
            st.clone()
        };
        self.save_storage(&snap);
    }

    fn rebuild_names_and_index(&self) {
        let snap = {
            let mut st = self.storage.write().unwrap_or_else(|e| e.into_inner());
            let obj = st.as_object_mut().unwrap();
            let candidates = obj
                .get("yandex_candidates")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let names = obj
                .get("yandex_names")
                .and_then(|v| v.as_object())
                .cloned()
                .unwrap_or_default();
            let extras = obj
                .get("extra_names")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let (mut built, unresolved) = build_name_entries(&candidates, &names);
            let mut combined = extras;
            combined.append(&mut built);
            obj.insert("remote_names".into(), json!(combined));

            // Keep remote_entries consistent across kind switches and extra.json failures
            let mut merged_entries = Vec::new();
            let kind = obj
                .get("remote_meta")
                .and_then(|m| m.get("kind"))
                .and_then(|k| k.as_str())
                .unwrap_or("");
            if kind == "native" {
                if let Some(own) = obj.get("native_entries").and_then(|v| v.as_array()) {
                    merged_entries.extend(own.iter().cloned());
                }
            }
            if let Some(ext_e) = obj.get("extra_entries").and_then(|v| v.as_array()) {
                merged_entries.extend(ext_e.iter().cloned());
            }
            obj.insert("remote_entries".into(), json!(merged_entries));

            let ym = obj.entry("yandex_meta").or_insert_with(|| json!({}));
            if let Some(ymo) = ym.as_object_mut() {
                ymo.insert("total".into(), json!(candidates.len()));
                ymo.insert("matchable".into(), json!(candidates.len().saturating_sub(unresolved)));
                ymo.insert("at".into(), json!(now_ms()));
            }
            st.clone()
        };
        self.save_storage(&snap);
        self.matcher.rebuild_index(&snap);
    }

    async fn resolve_yandex_names(&self, yandex_token: &str) -> Result<(), String> {
        let (todo, mut names): (Vec<String>, Map<String, Value>) = {
            let st = self.storage.read().unwrap_or_else(|e| e.into_inner());
            let candidates = st
                .get("yandex_candidates")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            let names = st
                .get("yandex_names")
                .and_then(|v| v.as_object())
                .cloned()
                .unwrap_or_default();
            let now = now_ms();
            let todo: Vec<String> = candidates
                .iter()
                .filter_map(|c| c.get("id").and_then(|v| v.as_str()).map(String::from))
                .filter(|id| {
                    id.len() <= 12
                        && match names.get(id) {
                            None => true,
                            Some(n) => match n.get("m").and_then(|v| v.as_u64()) {
                                Some(ts) => now.saturating_sub(ts) > 24 * 3_600_000,
                                None => n.get("c").is_none() || n.get("t").is_none(),
                            },
                        }
                })
                .collect();
            (todo, names)
        };

        if todo.is_empty() {
            return Ok(());
        }

        self.patch_obj_field("yandex_meta", json!({ "running": true, "error": "", "authError": false, "done": 0, "todo": todo.len() }));

        let profiles = [
            ("web", "YandexMusicWebNext/1.0.0", "web"),
            ("android", "YandexMusicAndroid/24023231", "plain"),
        ];

        for (batch_idx, chunk) in todo.chunks(100).enumerate() {
            let body = format!("track-ids={}", chunk.join(","));
            let mut ok_json: Option<Value> = None;
            let mut last_err = String::new();
            let mut last_status: Option<u16> = None;

            for (_name, client_hdr, tag) in profiles {
                let url = format!("{YANDEX_API}?fck={tag}");
                let mut req = self
                    .client
                    .post(&url)
                    .header("content-type", "application/x-www-form-urlencoded")
                    .header("accept", "application/json")
                    .header("x-yandex-music-client", client_hdr)
                    .body(body.clone());
                if tag == "web" {
                    req = req
                        .header("origin", "https://music.yandex.ru")
                        .header("referer", "https://music.yandex.ru/");
                }
                if !yandex_token.trim().is_empty() {
                    req = req.header("authorization", format!("OAuth {}", yandex_token.trim()));
                }
                match req.send().await {
                    Ok(resp) if resp.status().is_success() => {
                        if let Ok(parsed) = resp.json::<Value>().await {
                            ok_json = Some(parsed);
                            break;
                        }
                    }
                    Ok(resp) => {
                        let code = resp.status().as_u16();
                        last_status = Some(code);
                        last_err = format!("HTTP {code}");
                        if code != 401 && code != 403 {
                            break;
                        }
                    }
                    Err(e) => {
                        last_status = None;
                        last_err = e.to_string();
                        break;
                    }
                }
            }

            let Some(json_val) = ok_json else {
                let auth_err = matches!(last_status, Some(401 | 403));
                self.patch_obj_field("yandex_meta", json!({ "running": false, "error": last_err, "authError": auth_err }));
                return Err(last_err);
            };

            let mut answered = HashSet::new();
            if let Some(list) = json_val.get("result").and_then(|v| v.as_array()) {
                for t in list {
                    let raw_id = t
                        .get("id")
                        .map(|v| match v {
                            Value::String(s) => s.clone(),
                            Value::Number(n) => n.to_string(),
                            _ => String::new(),
                        })
                        .unwrap_or_default();
                    let id = raw_id.split(':').next().unwrap_or("").to_string();
                    if id.is_empty() || id.len() > 12 {
                        continue;
                    }
                    let Some(base_title) = t.get("title").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
                        continue;
                    };
                    let title = match t.get("version").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                        Some(ver) => format!("{base_title} ({ver})"),
                        None => base_title.to_string(),
                    };
                    let artists: Vec<String> = t
                        .get("artists")
                        .and_then(|v| v.as_array())
                        .map(|arr| {
                            arr.iter()
                                .filter_map(|a| a.get("name").and_then(|v| v.as_str()).map(|s| s.chars().take(200).collect()))
                                .take(16)
                                .collect()
                        })
                        .unwrap_or_default();
                    let cover = t
                        .get("coverUri")
                        .and_then(|v| v.as_str())
                        .or_else(|| {
                            t.get("albums")
                                .and_then(|v| v.as_array())
                                .and_then(|a| a.first())
                                .and_then(|al| al.get("coverUri"))
                                .and_then(|v| v.as_str())
                        })
                        .unwrap_or("");
                    let mut entry = Map::new();
                    entry.insert("t".into(), json!(title.chars().take(300).collect::<String>()));
                    entry.insert("a".into(), json!(artists));
                    if let Some(ms) = t.get("durationMs").and_then(|v| v.as_f64()) {
                        if ms > 0.0 {
                            entry.insert("d".into(), json!((ms / 1000.0).round() as u64));
                        }
                    }
                    entry.insert("c".into(), json!(cover.chars().take(400).collect::<String>()));
                    answered.insert(id.clone());
                    names.insert(id, Value::Object(entry));
                }
            }

            let miss_ts = now_ms();
            for id in chunk {
                if !answered.contains(id) {
                    names.insert(id.clone(), json!({ "m": miss_ts }));
                }
            }

            {
                let mut st = self.storage.write().unwrap_or_else(|e| e.into_inner());
                if let Some(obj) = st.as_object_mut() {
                    obj.insert("yandex_names".into(), Value::Object(names.clone()));
                }
            }
            let done = ((batch_idx + 1) * 100).min(todo.len());
            self.patch_obj_field("yandex_meta", json!({ "done": done }));
            self.rebuild_names_and_index();
            self.emit_state();
            if done < todo.len() {
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            }
        }

        self.patch_obj_field("yandex_meta", json!({ "running": false, "error": "", "authError": false }));
        Ok(())
    }

    async fn fetch_text_limited(&self, url: &str, extra_headers: &[(&str, &str)]) -> Option<String> {
        let mut req = self
            .client
            .get(url)
            .timeout(std::time::Duration::from_millis(4500));
        for (k, v) in extra_headers {
            req = req.header(*k, *v);
        }
        let resp = req.send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let bytes = resp.bytes().await.ok()?;
        if bytes.len() > LYRICS_MAX_BYTES {
            return None;
        }
        String::from_utf8(bytes.to_vec()).ok()
    }

    async fn search_lrclib(&self, title: &str, artist: &str, primary_artist: &str, duration: f64) -> Option<VkLyricsResult> {
        let clean_title = clean_title_for_search(title);
        let want_t = norm_title(&clean_title);
        let pattern = build_mask_regex(&clean_title);
        let want_a_full = norm_artist(artist);
        let want_a_parts: Vec<String> = ARTIST_SPLIT_LYR
            .split(artist)
            .map(norm_artist)
            .filter(|s| !s.is_empty())
            .collect();

        let urls = [
            format!(
                "https://lrclib.net/api/search?track_name={}&artist_name={}",
                urlencoding::encode(&clean_title),
                urlencoding::encode(primary_artist)
            ),
            format!(
                "https://lrclib.net/api/search?q={}",
                urlencoding::encode(&format!("{primary_artist} {clean_title}"))
            ),
        ];

        for u in urls {
            let Some(text) = self.fetch_text_limited(&u, &[("accept", "application/json")]).await else {
                continue;
            };
            let Ok(list) = serde_json::from_str::<Vec<Value>>(text.trim_start_matches('\u{feff}')) else {
                continue;
            };
            let mut best_synced: Option<(f64, Vec<String>, Vec<SyncedLyricLine>)> = None;
            let mut best_plain: Option<(f64, Vec<String>)> = None;

            for item in list {
                if item.get("instrumental").and_then(|v| v.as_bool()).unwrap_or(false) {
                    continue;
                }
                let it_title = item
                    .get("trackName")
                    .or_else(|| item.get("name"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let it_artist = item.get("artistName").and_then(|v| v.as_str()).unwrap_or("");
                let it_dur = item.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
                let Some(score) = match_track_meta(
                    it_title,
                    it_artist,
                    it_dur,
                    &want_t,
                    pattern.as_ref(),
                    &want_a_full,
                    &want_a_parts,
                    duration,
                ) else {
                    continue;
                };
                if let Some(sync_txt) = item
                    .get("syncedLyrics")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                {
                    let (lines, ts) = parse_lrc_to_synced(sync_txt);
                    if ts.len() >= 2 && best_synced.as_ref().map(|(bs, _, _)| score < *bs).unwrap_or(true) {
                        best_synced = Some((score, lines, ts));
                    }
                } else if let Some(plain_txt) = item
                    .get("plainLyrics")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.trim().is_empty())
                {
                    let lines = parse_lrc_to_lines(plain_txt);
                    if !lines.is_empty() && best_plain.as_ref().map(|(bs, _)| score < *bs).unwrap_or(true) {
                        best_plain = Some((score, lines));
                    }
                }
            }

            if let Some((_, lines, timestamps)) = best_synced {
                return Some(VkLyricsResult {
                    lines: Some(lines),
                    timestamps,
                    source: "lrclib".to_string(),
                });
            }
            if let Some((_, lines)) = best_plain {
                return Some(VkLyricsResult {
                    lines: Some(lines),
                    timestamps: Vec::new(),
                    source: "lrclib".to_string(),
                });
            }
        }
        None
    }

    async fn search_lrc_red(&self, title: &str, artist: &str, primary_artist: &str, duration: f64) -> Option<VkLyricsResult> {
        let clean_title = clean_title_for_search(title);
        let want_t = norm_title(&clean_title);
        let pattern = build_mask_regex(&clean_title);
        let want_a_full = norm_artist(artist);
        let want_a_parts: Vec<String> = ARTIST_SPLIT_LYR
            .split(artist)
            .map(norm_artist)
            .filter(|s| !s.is_empty())
            .collect();

        let headers = [("X-Client-ID", LRC_RED_CLIENT), ("accept", "application/json")];
        let mut best_isrc: Option<(f64, String)> = None;

        for q in [format!("{primary_artist} {clean_title}"), clean_title.clone()] {
            let url = format!("https://lrc.red/search.json?q={}", urlencoding::encode(&q));
            let Some(text) = self.fetch_text_limited(&url, &headers).await else {
                continue;
            };
            let Ok(val) = serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}')) else {
                continue;
            };
            if let Some(hits) = val.get("hits").and_then(|v| v.as_array()) {
                for h in hits {
                    let Some(isrc) = h.get("isrc").and_then(|v| v.as_str()).filter(|s| ISRC_RE.is_match(s)) else {
                        continue;
                    };
                    let it_title = h.get("title").and_then(|v| v.as_str()).unwrap_or("");
                    let it_artist = h.get("artist").and_then(|v| v.as_str()).unwrap_or("");
                    let it_dur = h.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0);
                    if let Some(score) = match_track_meta(
                        it_title,
                        it_artist,
                        it_dur,
                        &want_t,
                        pattern.as_ref(),
                        &want_a_full,
                        &want_a_parts,
                        duration,
                    ) {
                        if best_isrc.as_ref().map(|(bs, _)| score < *bs).unwrap_or(true) {
                            best_isrc = Some((score, isrc.to_uppercase()));
                        }
                    }
                }
            }
            if best_isrc.is_some() {
                break;
            }
        }

        let (_, isrc) = best_isrc?;
        let hdr_client = [("X-Client-ID", LRC_RED_CLIENT)];
        let ttml_url = format!("https://lrc.red/s/{isrc}.ttml");
        let lrc_url = format!("https://lrc.red/s/{isrc}.lrc");
        let (ttml_opt, lrc_opt) = tokio::join!(
            self.fetch_text_limited(&ttml_url, &hdr_client),
            self.fetch_text_limited(&lrc_url, &hdr_client),
        );
        if let Some(ttml_txt) = ttml_opt {
            let (lines, timestamps) = parse_ttml_to_synced(&ttml_txt);
            if !lines.is_empty() && timestamps.iter().any(|t| !t.words.is_empty()) {
                return Some(VkLyricsResult {
                    lines: Some(lines),
                    timestamps,
                    source: "lrc.red".to_string(),
                });
            }
            if let Some(lrc_txt) = lrc_opt {
                let (l_lines, l_ts) = parse_lrc_to_synced(&lrc_txt);
                if !l_lines.is_empty() && l_ts.len() >= timestamps.len() {
                    return Some(VkLyricsResult {
                        lines: Some(l_lines),
                        timestamps: l_ts,
                        source: "lrc.red".to_string(),
                    });
                }
            }
            if !lines.is_empty() {
                return Some(VkLyricsResult {
                    lines: Some(lines),
                    timestamps,
                    source: "lrc.red".to_string(),
                });
            }
        } else if let Some(lrc_txt) = lrc_opt {
            let (lines, timestamps) = parse_lrc_to_synced(&lrc_txt);
            if !lines.is_empty() {
                return Some(VkLyricsResult {
                    lines: Some(lines),
                    timestamps,
                    source: "lrc.red".to_string(),
                });
            }
        }
        None
    }

    pub async fn fetch_lyrics(
        &self,
        title: &str,
        artist: &str,
        duration: f64,
        lyrics_url: Option<&str>,
    ) -> VkLyricsResult {
        let mut unsynced_fallback: Option<VkLyricsResult> = None;

        // 1. Direct FckCensor raw.githubusercontent.com LRC URL
        if let Some(url) = lyrics_url.filter(|s| !s.is_empty()) {
            if let Ok(parsed) = Url::parse(url) {
                if parsed.scheme() == "https" && parsed.host_str() == Some("raw.githubusercontent.com") {
                    if let Some(text) = self.fetch_text_limited(url, &[]).await {
                        let (lines, timestamps) = parse_lrc_to_synced(&text);
                        if timestamps.len() >= 2 {
                            return VkLyricsResult {
                                lines: Some(lines),
                                timestamps,
                                source: "list".to_string(),
                            };
                        }
                        if !lines.is_empty() {
                            unsynced_fallback = Some(VkLyricsResult {
                                lines: Some(lines),
                                timestamps: Vec::new(),
                                source: "list".to_string(),
                            });
                        }
                    }
                }
            }
        }

        // 2. Concurrent search on lrclib.net & lrc.red
        let primary_artist = ARTIST_SPLIT_LYR
            .split(artist)
            .next()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(artist.trim());

        let (r_lrclib, r_lrc_red) = tokio::join!(
            self.search_lrclib(title, artist, primary_artist, duration),
            self.search_lrc_red(title, artist, primary_artist, duration)
        );

        // Prefer synced results
        for res in [&r_lrclib, &r_lrc_red].into_iter().flatten() {
            if res.timestamps.len() >= 2 {
                return res.clone();
            }
        }
        if let Some(res) = r_lrclib.or(r_lrc_red) {
            return res;
        }
        unsynced_fallback.unwrap_or_default()
    }

    pub fn build_report(&self) -> String {
        let state = self.get_sync_state();
        [
            format!("FckCensor VK {} (Vexa · Tauri v2 / Rust)", state.version),
            format!("enabled: {}", state.settings.enabled),
            format!("markReplaced: {}", state.settings.mark_replaced),
            format!("nameMatch: {}", state.settings.name_match),
            format!("insertTracks: {}", state.settings.insert_tracks),
            format!("lite: {}", state.settings.lite),
            format!("ready: {}", state.ready),
            format!("overrides: {}", state.overrides_count),
            format!("remoteMeta: {}", serde_json::to_string(&state.remote_meta).unwrap_or_default()),
            format!("yandexMeta: {}", serde_json::to_string(&state.yandex_meta).unwrap_or_default()),
        ]
        .join("\n")
    }
}

pub fn run_lrc_self_test() -> bool {
    let sample = "[offset:+100]\n[00:01.00]Первая строка\n[00:04.50]Вторая строка\n[00:09.00]Третья строка\n";
    let (lines, ts) = parse_lrc_to_synced(sample);
    lines.len() == 3
        && ts.len() == 3
        && ts[0].begin == 1100
        && ts[0].end == 4600
        && ts[1].begin == 4600
        && ts[1].end == 9100
        && ts[2].begin == 9100
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lrc_parser_self_test_passes() {
        assert!(run_lrc_self_test());
    }

    #[test]
    fn ttml_parser_works() {
        let xml = r#"<tt><body><div><p begin="00:00:02.000" end="00:00:05.000">Hello<br/>World</p><p begin="00:00:05.000">It&#39;s &amp;lt;ok&amp;gt; &#x27;fine&#x27;</p></div></body></tt>"#;
        let (lines, ts) = parse_ttml_to_synced(xml);
        assert_eq!(lines, vec!["Hello World", "It's &lt;ok&gt; 'fine'"]);
        assert_eq!(ts.len(), 2);
        assert_eq!(ts[0].begin, 2000);
        assert_eq!(ts[0].end, 5000);
    }

    #[test]
    fn frac_to_ms_unicode_safe() {
        assert_eq!(frac_to_ms("١٢"), 0);
        assert_eq!(frac_to_ms("5"), 500);
        assert_eq!(frac_to_ms("25"), 250);
        assert_eq!(frac_to_ms("1234"), 123);
        let (_, ts) = parse_lrc_to_synced("[00:01.١٢]Line A\n[00:03.50]Line B");
        assert_eq!(ts.len(), 0);
    }

    #[test]
    fn enhanced_lrc_preserves_word_timings() {
        let sample = "[00:01.00]<00:01.00>Hello <00:01.50>world\n[00:03.00]<00:03.00>Next <00:03.40>line";
        let (lines, ts) = parse_lrc_to_synced(sample);
        assert_eq!(lines.len(), 2);
        assert_eq!(ts.len(), 2);
        assert_eq!(ts[0].words.len(), 2);
        assert_eq!(ts[0].words[0].text, "Hello");
        assert_eq!(ts[0].words[0].begin, 1000);
        assert_eq!(ts[0].words[0].end, 1500);
        assert_eq!(ts[0].words[1].text, "world");
    }

    #[test]
    fn ttml_preserves_word_spans() {
        let xml = r#"<tt><body><div><p begin="00:00:01.000" end="00:00:03.000"><span begin="00:00:01.000" end="00:00:01.600">Hello</span> <span begin="00:00:01.600" end="00:00:02.400">world</span></p><p begin="00:00:03.000" end="00:00:05.000">Done</p></div></body></tt>"#;
        let (_, ts) = parse_ttml_to_synced(xml);
        assert_eq!(ts.len(), 2);
        assert_eq!(ts[0].words.len(), 2);
        assert_eq!(ts[0].words[1].text, "world");
        assert_eq!(ts[0].words[1].begin, 1600);
    }

    #[test]
    fn merge_yandex_candidates_adds_enriches_and_tracks_alt_duration() {
        let primary = vec![
            json!({
                "id": "100",
                "url": "",
                "titleOnly": true,
                "title": "",
                "durationSec": 180
            }),
            json!({
                "id": "200",
                "url": "https://cdn.example.com/200.mp3",
                "title": "Primary Track",
                "durationSec": 180
            }),
        ];
        let secondary = vec![
            json!({
                "id": "100",
                "url": "https://cdn.example.com/100.mp3",
                "title": "Upgraded Title",
                "cover": "cover.jpg",
                "artists": ["Artist One"],
                "durationSec": 195
            }),
            json!({
                "id": "200",
                "url": "https://cdn.example.com/200-alt.mp3",
                "durationSec": 210
            }),
            json!({
                "id": "300",
                "url": "https://cdn.example.com/300.mp3",
                "title": "Brand New",
                "artists": ["Artist Two"],
                "durationSec": 150
            }),
        ];

        let (merged, added, enriched) = merge_yandex_candidates(&primary, &secondary);
        assert_eq!(merged.len(), 3);
        assert_eq!(added, 1);
        assert_eq!(enriched, 2);

        let m0 = &merged[0];
        assert_eq!(m0["url"], "https://cdn.example.com/100.mp3");
        assert!(m0.get("titleOnly").is_none());
        assert_eq!(m0["title"], "Upgraded Title");
        assert_eq!(m0["cover"], "cover.jpg");
        assert_eq!(m0["artists"], json!(["Artist One"]));
        assert_eq!(m0["durationSec"], 195);
        assert_eq!(m0["altDurationSec"], 180);

        let m1 = &merged[1];
        assert_eq!(m1["url"], "https://cdn.example.com/200-alt.mp3");
        assert_eq!(m1["title"], "Primary Track");
        assert_eq!(m1["durationSec"], 210);
        assert_eq!(m1["altDurationSec"], 180);

        let m2 = &merged[2];
        assert_eq!(m2["id"], "300");
        assert_eq!(m2["title"], "Brand New");
    }

    #[test]
    fn build_name_entries_emits_alternate_durations() {
        let candidates = vec![json!({
            "id": "555",
            "title": "Dual Duration",
            "artists": ["Test Artist"],
            "durationSec": 180,
            "altDurationSec": 210,
            "url": "https://cdn.example.com/555.mp3"
        })];
        let mut names = Map::new();
        names.insert(
            "555".into(),
            json!({
                "t": "Dual Duration",
                "a": ["Test Artist"],
                "d": 212
            }),
        );

        let (entries, unresolved) = build_name_entries(&candidates, &names);
        assert_eq!(unresolved, 0);
        assert_eq!(entries.len(), 1);
        let ds = entries[0]["ds"].as_array().expect("ds should be emitted");
        assert_eq!(ds.len(), 1);
        assert_eq!(ds[0].as_f64().unwrap(), 212.0);
    }
}
