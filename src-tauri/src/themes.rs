use std::collections::HashSet;
use std::fs;
use std::path::Path;

use crate::types::ThemeInfo;

pub fn built_in_themes() -> Vec<ThemeInfo> {
    vec![
        ThemeInfo {
            id: "vkx-dark".to_string(),
            name: "Vexa Dark".to_string(),
            description: "Фирменная тёмная тема Vexa".to_string(),
            built_in: true,
            preview_colors: ["#0c0c10".into(), "#16161f".into(), "#3f8ae0".into()],
            css: None,
        },
        ThemeInfo {
            id: "vkx-graphite".to_string(),
            name: "Графит".to_string(),
            description: "Спокойный матовый тёмно-серый без лишнего контраста".to_string(),
            built_in: true,
            preview_colors: ["#17191d".into(), "#232730".into(), "#5e9cf5".into()],
            css: None,
        },
        ThemeInfo {
            id: "vkx-midnight".to_string(),
            name: "Vexa Midnight".to_string(),
            description: "Глубокий тёмно-синий стиль ночного плеера".to_string(),
            built_in: true,
            preview_colors: ["#080f1c".into(), "#122038".into(), "#4f9cff".into()],
            css: None,
        },
        ThemeInfo {
            id: "vkx-aurora".to_string(),
            name: "Vexa Aurora".to_string(),
            description: "Глубокий фиолетово-тёмный градиент".to_string(),
            built_in: true,
            preview_colors: ["#090814".into(), "#181430".into(), "#9f6bff".into()],
            css: None,
        },
        ThemeInfo {
            id: "vkx-light".to_string(),
            name: "Vexa Light".to_string(),
            description: "Минималистичная светлая тема".to_string(),
            built_in: true,
            preview_colors: ["#f3f5f8".into(), "#ffffff".into(), "#3f8ae0".into()],
            css: None,
        },
        ThemeInfo {
            id: "vkx-paper".to_string(),
            name: "Тёплая бумага".to_string(),
            description: "Мягкая кремовая светлая тема для комфорта глаз".to_string(),
            built_in: true,
            preview_colors: ["#f4efe6".into(), "#fcfaf5".into(), "#c96a38".into()],
            css: None,
        },
    ]
}

fn load_themes_from_dir(dir: &Path, seen: &mut HashSet<String>, out: &mut Vec<ThemeInfo>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<_> = entries.flatten().collect();
    files.sort_by_key(|e| e.file_name());
    for entry in files {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !name.to_lowercase().ends_with(".css") || name.eq_ignore_ascii_case("midnight-purple.css")
        {
            continue;
        }
        let id = format!("file:{name}");
        if !seen.insert(id.clone()) {
            continue;
        }
        let Ok(css) = fs::read_to_string(&path) else {
            continue;
        };
        let stem = name
            .trim_end_matches(".css")
            .trim_end_matches(".CSS")
            .replace(['-', '_'], " ");
        let mut chars = stem.chars();
        let label = match chars.next() {
            Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
            None => name.to_string(),
        };
        out.push(ThemeInfo {
            id,
            name: label,
            description: format!("Пользовательская тема: {name}"),
            built_in: false,
            preview_colors: ["#1b1826".into(), "#282338".into(), "#9b6bff".into()],
            css: Some(css),
        });
    }
}

pub fn list_themes(user_themes_dir: &Path, bundled_themes_dir: Option<&Path>) -> Vec<ThemeInfo> {
    let _ = fs::create_dir_all(user_themes_dir);
    let mut out = built_in_themes();
    let mut seen = HashSet::new();
    load_themes_from_dir(user_themes_dir, &mut seen, &mut out);
    if let Some(bundled) = bundled_themes_dir {
        if bundled != user_themes_dir {
            load_themes_from_dir(bundled, &mut seen, &mut out);
        }
    }
    out
}
