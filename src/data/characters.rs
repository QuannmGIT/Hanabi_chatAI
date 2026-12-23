use crate::data::config::{data_dir, normalize_voice_id, AppConfig, NEW_TTS_ENGINE};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub const DEFAULT_MODEL_URL: &str = "/assets/live2d/sparkle_v2_vts/sparkle_v2.model3.json";
pub const CARD_FORMAT: &str = "sparkle-character-card";
pub const CARD_VERSION: u32 = 1;
pub const DEFAULT_ACCENT: &str = "#fb7185";

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Character {
    pub id: String,
    pub name: String,
    pub title: String,
    pub description: String,
    pub personality: String,
    pub greeting: String,
    pub reaction_lines: Vec<String>,
    pub tags: Vec<String>,
    pub model_url: String,
    pub voice_engine: String,
    pub vieneu_voice: String,
    pub accent: String,
    pub cover: String,
    pub created_at: u64,
    pub updated_at: u64,
}

impl Default for Character {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: "Nhân vật mới".to_string(),
            title: "Nhân vật đồng hành".to_string(),
            description: String::new(),
            personality: String::new(),
            greeting: String::new(),
            reaction_lines: Vec::new(),
            tags: Vec::new(),
            model_url: DEFAULT_MODEL_URL.to_string(),
            voice_engine: NEW_TTS_ENGINE.to_string(),
            vieneu_voice: "sparkle".to_string(),
            accent: DEFAULT_ACCENT.to_string(),
            cover: String::new(),
            created_at: 0,
            updated_at: 0,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(default)]
pub struct CharacterInput {
    pub name: String,
    pub title: String,
    pub description: String,
    pub personality: String,
    pub greeting: String,
    pub reaction_lines: Vec<String>,
    pub tags: Vec<String>,
    pub model_url: String,
    pub voice_engine: String,
    pub vieneu_voice: String,
    pub accent: String,
    pub cover: String,
}

impl Default for CharacterInput {
    fn default() -> Self {
        Self {
            name: String::new(),
            title: "Nhân vật đồng hành".to_string(),
            description: String::new(),
            personality: String::new(),
            greeting: String::new(),
            reaction_lines: Vec::new(),
            tags: Vec::new(),
            model_url: DEFAULT_MODEL_URL.to_string(),
            voice_engine: NEW_TTS_ENGINE.to_string(),
            vieneu_voice: "sparkle".to_string(),
            accent: DEFAULT_ACCENT.to_string(),
            cover: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ModelInfo {
    pub name: String,
    pub url: String,
    pub folder: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
struct StoreFile {
    active_id: String,
    characters: Vec<Character>,
}

#[derive(Debug, Clone)]
pub struct CharacterStore {
    pub active_id: String,
    pub characters: Vec<Character>,
}

fn store_path() -> std::path::PathBuf {
    data_dir().join("characters.json")
}

fn is_valid_voice_engine(v: &str) -> bool {
    v == NEW_TTS_ENGINE
}

fn is_valid_model_url(url: &str) -> bool {
    let u = url.trim();
    u.starts_with("/assets/live2d/") && u.ends_with(".model3.json") && !u.contains("..") && !u.contains('\\')
}

fn sanitize_accent(raw: &str) -> String {
    let s = raw.trim();
    if s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit()) {
        s.to_ascii_lowercase()
    } else {
        DEFAULT_ACCENT.to_string()
    }
}

fn sanitize_cover(raw: &str) -> String {
    let s = raw.trim();
    if s.is_empty() {
        return String::new();
    }
    if s.starts_with("data:image/") && s.contains(";base64,") {
        if s.len() <= 2_000_000 {
            return s.to_string();
        }
        return String::new();
    }
    if s.starts_with("/assets/") && !s.contains("..") && s.len() <= 300 {
        return s.to_string();
    }
    String::new()
}

fn one_line(raw: &str, max_chars: usize) -> String {
    let collapsed = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(max_chars).collect::<String>().trim().to_string()
}

fn clean_lines(lines: &[String], max_items: usize, max_chars: usize) -> Vec<String> {
    let mut out = Vec::new();
    for line in lines {
        let clean = one_line(line, max_chars);
        if !clean.is_empty() && !out.iter().any(|x| x == &clean) {
            out.push(clean);
            if out.len() >= max_items {
                break;
            }
        }
    }
    out
}

fn clean_tags(tags: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for t in tags {
        let clean = one_line(t.trim_start_matches('#'), 24);
        if !clean.is_empty() && !out.iter().any(|x: &String| x.eq_ignore_ascii_case(&clean)) {
            out.push(clean);
            if out.len() >= 8 {
                break;
            }
        }
    }
    out
}

fn build_character(input: &CharacterInput, existing: Option<&Character>) -> Result<Character, String> {
    let name = one_line(&input.name, 60);
    if name.is_empty() {
        return Err("Tên nhân vật không được để trống.".to_string());
    }
    let title = one_line(&input.title, 80);
    let description: String = input
        .description
        .trim()
        .chars()
        .take(1000)
        .collect::<String>();
    let mut personality: String = input
        .personality
        .trim()
        .chars()
        .take(8000)
        .collect::<String>();
    if personality.is_empty() {
        personality = format!(
            "Bạn là {name}, một nhân vật đồng hành dễ thương trên màn hình máy tính. \
             Luôn trả lời tự nhiên bằng tiếng Việt gần gũi, câu ngắn gọn giàu cảm xúc (thường 1-3 câu) \
             và giữ đúng tính cách được mô tả: {}",
            if description.is_empty() { "thân thiện, tinh nghịch và quan tâm người dùng" } else { description.as_str() }
        );
    }
    let mut greeting: String = input.greeting.trim().chars().take(400).collect::<String>();
    if greeting.is_empty() {
        greeting = format!("Xin chào! Mình là {name}, rất vui được trò chuyện cùng cậu~");
    }
    let model_url = if is_valid_model_url(&input.model_url) {
        input.model_url.trim().to_string()
    } else {
        existing
            .map(|c| c.model_url.clone())
            .filter(|u| is_valid_model_url(u))
            .unwrap_or_else(|| DEFAULT_MODEL_URL.to_string())
    };
    let voice_engine = if is_valid_voice_engine(input.voice_engine.trim()) {
        input.voice_engine.trim().to_string()
    } else {
        existing
            .map(|c| c.voice_engine.clone())
            .filter(|v| is_valid_voice_engine(v))
            .unwrap_or_else(|| NEW_TTS_ENGINE.to_string())
    };
    let vieneu_voice = {
        let v = input.vieneu_voice.trim();
        if !v.is_empty() && !v.starts_with("Sparkle") && v.chars().count() <= 40 {
            normalize_voice_id(v, "sparkle")
        } else {
            existing
                .map(|c| c.vieneu_voice.clone())
                .map(|v| normalize_voice_id(&v, "sparkle"))
                .unwrap_or_else(|| "sparkle".to_string())
        }
    };
    let now = now_secs();
    let cover = if input.cover.trim().is_empty() && existing.is_some() {
        // An explicitly empty cover means "remove cover" when editing, so only retain when
        // the field was omitted entirely (serde default gives empty as well) -> caller sends
        // the existing cover when it wants to keep it, so empty simply clears it.
        String::new()
    } else {
        sanitize_cover(&input.cover)
    };

    Ok(Character {
        id: existing.map(|c| c.id.clone()).unwrap_or_default(),
        name,
        title,
        description,
        personality,
        greeting,
        reaction_lines: clean_lines(&input.reaction_lines, 12, 180),
        tags: clean_tags(&input.tags),
        model_url,
        voice_engine,
        vieneu_voice,
        accent: sanitize_accent(&input.accent),
        cover,
        created_at: existing.map(|c| c.created_at).unwrap_or(now),
        updated_at: now,
    })
}

fn seeded_sparkle(cfg: &AppConfig) -> Character {
    let now = now_secs();
    let name = {
        let n = cfg.character_name.trim();
        if n.is_empty() { "Sparkle".to_string() } else { n.to_string() }
    };
    let personality = if cfg.system_prompt.trim().is_empty() {
        AppConfig::default().system_prompt
    } else {
        cfg.system_prompt.clone()
    };
    let voice_engine = if is_valid_voice_engine(cfg.voice_engine.trim()) {
        cfg.voice_engine.clone()
    } else {
        NEW_TTS_ENGINE.to_string()
    };
    let vieneu_voice = normalize_voice_id(&cfg.vieneu_voice, "sparkle");
    Character {
        id: "sparkle".to_string(),
        name,
        title: "Masked Fools • Đồng hành tinh nghịch".to_string(),
        description: "Cô gái tinh nghịch, lém lỉnh đến từ Honkai: Star Rail. Thích trêu ghẹo nhẹ nhàng nhưng luôn quan tâm và đồng hành cùng cậu trên màn hình máy tính.".to_string(),
        personality,
        greeting: "Hì hì~ Sparkle đây! Cậu muốn trò chuyện hay chơi cùng mình không?".to_string(),
        reaction_lines: vec![
            "Hì hì, nhột quá đi~".to_string(),
            "Ơ kìa, cậu chạm vào mình à?".to_string(),
            "Cẩn thận không, mình trêu lại đấy nhé~".to_string(),
            "Đang buồn ngủ mà bị cậu gọi dậy rồi!".to_string(),
        ],
        tags: vec![
            "Honkai: Star Rail".to_string(),
            "Tinh nghịch".to_string(),
            "Live2D".to_string(),
        ],
        model_url: DEFAULT_MODEL_URL.to_string(),
        voice_engine,
        vieneu_voice,
        accent: DEFAULT_ACCENT.to_string(),
        cover: String::new(),
        created_at: now,
        updated_at: now,
    }
}

impl CharacterStore {
    pub fn load_or_init(app_root: &Path, cfg: &AppConfig) -> Self {
        let path = store_path();
        let mut dirty = false;
        let mut file: StoreFile = std::fs::read_to_string(&path)
            .ok()
            .and_then(|txt| serde_json::from_str::<StoreFile>(&txt).ok())
            .unwrap_or_else(|| {
                dirty = true;
                StoreFile::default()
            });

        if file.characters.is_empty() {
            let sparkle = seeded_sparkle(cfg);
            file.active_id = sparkle.id.clone();
            file.characters.push(sparkle);
            dirty = true;
        }

        // Repair loaded records and make sure every character has a stable id.
        let mut seen_ids = std::collections::HashSet::new();
        let base_ts = now_secs();
        for (idx, ch) in file.characters.iter_mut().enumerate() {
            if ch.id.trim().is_empty() || !seen_ids.insert(ch.id.clone()) {
                ch.id = format!("char-{base_ts}-{idx}");
                seen_ids.insert(ch.id.clone());
                dirty = true;
            }
            if !is_valid_model_url(&ch.model_url) {
                ch.model_url = DEFAULT_MODEL_URL.to_string();
                dirty = true;
            }
            if !is_valid_voice_engine(&ch.voice_engine) {
                ch.voice_engine = NEW_TTS_ENGINE.to_string();
                dirty = true;
            }
            let normalized_voice = normalize_voice_id(&ch.vieneu_voice, "sparkle");
            if normalized_voice != ch.vieneu_voice {
                ch.vieneu_voice = normalized_voice;
                dirty = true;
            }
            if ch.accent.len() != 7 || !ch.accent.starts_with('#') {
                ch.accent = DEFAULT_ACCENT.to_string();
                dirty = true;
            }
            if ch.created_at == 0 {
                ch.created_at = base_ts;
                dirty = true;
            }
        }

        if !file.characters.iter().any(|c| c.id == file.active_id) {
            file.active_id = file.characters[0].id.clone();
            dirty = true;
        }

        let store = Self {
            active_id: file.active_id,
            characters: file.characters,
        };
        if dirty {
            let _ = store.save();
        }
        let _ = app_root;
        store
    }

    pub fn save(&self) -> Result<(), String> {
        let path = store_path();
        let file = StoreFile {
            active_id: self.active_id.clone(),
            characters: self.characters.clone(),
        };
        let body = serde_json::to_string_pretty(&file).map_err(|e| e.to_string())?;
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, body).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn active(&self) -> Option<&Character> {
        self.characters
            .iter()
            .find(|c| c.id == self.active_id)
            .or_else(|| self.characters.first())
    }

    pub fn active_id_or_first(&self) -> String {
        self.active()
            .map(|c| c.id.clone())
            .unwrap_or_else(|| "sparkle".to_string())
    }

    pub fn find(&self, id: &str) -> Option<&Character> {
        self.characters.iter().find(|c| c.id == id)
    }

    pub fn create(&mut self, input: &CharacterInput) -> Result<Character, String> {
        let mut ch = build_character(input, None)?;
        let mut id = format!("char-{}-{}", now_millis(), self.characters.len() + 1);
        let mut bump = 0u32;
        while self.characters.iter().any(|c| c.id == id) {
            bump += 1;
            id = format!("char-{}-{}-{}", now_millis(), self.characters.len() + 1, bump);
        }
        ch.id = id;
        self.characters.push(ch.clone());
        self.save()?;
        Ok(ch)
    }

    pub fn update(&mut self, id: &str, input: &CharacterInput) -> Result<Character, String> {
        let idx = self
            .characters
            .iter()
            .position(|c| c.id == id)
            .ok_or_else(|| "Không tìm thấy thẻ nhân vật.".to_string())?;
        let updated = build_character(input, Some(&self.characters[idx]))?;
        self.characters[idx] = updated.clone();
        self.save()?;
        Ok(updated)
    }

    pub fn delete(&mut self, id: &str) -> Result<(), String> {
        if self.characters.len() <= 1 {
            return Err("Không thể xóa nhân vật cuối cùng.".to_string());
        }
        if self.active_id == id {
            return Err("Không thể xóa nhân vật đang hoạt động. Hãy chuyển sang nhân vật khác trước.".to_string());
        }
        let before = self.characters.len();
        self.characters.retain(|c| c.id != id);
        if self.characters.len() == before {
            return Err("Không tìm thấy thẻ nhân vật.".to_string());
        }
        self.save()?;
        Ok(())
    }

    pub fn activate(&mut self, id: &str) -> Result<Character, String> {
        let ch = self
            .find(id)
            .cloned()
            .ok_or_else(|| "Không tìm thấy thẻ nhân vật.".to_string())?;
        self.active_id = ch.id.clone();
        self.save()?;
        Ok(ch)
    }

    pub fn export_card(&self, id: &str) -> Result<Value, String> {
        let ch = self
            .find(id)
            .ok_or_else(|| "Không tìm thấy thẻ nhân vật.".to_string())?;
        Ok(serde_json::json!({
            "format": CARD_FORMAT,
            "version": CARD_VERSION,
            "exported_at": now_secs(),
            "character": {
                "name": ch.name,
                "title": ch.title,
                "description": ch.description,
                "personality": ch.personality,
                "greeting": ch.greeting,
                "reaction_lines": ch.reaction_lines,
                "tags": ch.tags,
                "model_url": ch.model_url,
                "voice_engine": ch.voice_engine,
                "vieneu_voice": ch.vieneu_voice,
                "accent": ch.accent,
                "cover": ch.cover,
            }
        }))
    }
}

/// Parses either a wrapped card (`{ "character": {...} }`) or a raw character object.
pub fn parse_card_input(value: &Value) -> Result<CharacterInput, String> {
    if !value.is_object() {
        return Err("Tệp thẻ nhân vật không hợp lệ.".to_string());
    }
    let inner = value.get("character").cloned().unwrap_or_else(|| value.clone());
    serde_json::from_value::<CharacterInput>(inner)
        .map_err(|e| format!("Không đọc được thẻ nhân vật: {e}"))
}

pub fn apply_character_to_config(cfg: &mut AppConfig, ch: &Character) {
    if !ch.name.trim().is_empty() {
        cfg.character_name = ch.name.clone();
    }
    if !ch.personality.trim().is_empty() {
        cfg.system_prompt = ch.personality.clone();
    }
    if is_valid_voice_engine(&ch.voice_engine) {
        cfg.voice_engine = ch.voice_engine.clone();
    }
    if !ch.vieneu_voice.trim().is_empty() && !ch.vieneu_voice.starts_with("Sparkle") {
        cfg.vieneu_voice = normalize_voice_id(&ch.vieneu_voice, "sparkle");
        cfg.vieneu_rust_voice = cfg.vieneu_voice.clone();
    }
}

fn pretty_model_name(folder: &str) -> String {
    match folder {
        "sparkle_v2_vts" => "Sparkle v2 (mặc định)".to_string(),
        "mao_pro" => "Mao Pro".to_string(),
        "yui-origin" => "Yui Origin".to_string(),
        "yui-lolita" => "Yui Lolita".to_string(),
        "yui-sister" => "Yui Sister".to_string(),
        other => other.replace(['_', '-'], " "),
    }
}

fn walk_models(root: &Path, dir: &Path, depth: usize, out: &mut Vec<ModelInfo>) {
    if depth > 4 || out.len() >= 80 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            walk_models(root, &path, depth + 1, out);
            continue;
        }
        let Some(fname) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !fname.ends_with(".model3.json") {
            continue;
        }
        let Ok(rel) = path.strip_prefix(root) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        let folder = rel
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_string();
        out.push(ModelInfo {
            name: pretty_model_name(&folder),
            url: format!("/assets/live2d/{rel_str}"),
            folder,
        });
    }
}

pub fn scan_models(app_root: &Path) -> Vec<ModelInfo> {
    let root = app_root.join("assets").join("live2d");
    let mut out = Vec::new();
    walk_models(&root, &root, 0, &mut out);
    out.sort_by(|a, b| {
        let a_default = a.url.ends_with("sparkle_v2.model3.json");
        let b_default = b.url.ends_with("sparkle_v2.model3.json");
        b_default
            .cmp(&a_default)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    out.dedup_by(|a, b| a.url == b.url);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_empty_name_and_sanitizes_fields() {
        let mut store = CharacterStore {
            active_id: "a".into(),
            characters: vec![],
        };
        let bad = CharacterInput::default();
        assert!(store.create(&bad).is_err());
        let input = CharacterInput {
            name: "  Yui  ".into(),
            accent: "not-a-color".into(),
            model_url: "/evil/../x.model3.json".into(),
            tags: vec![" Vui ".into(), "vui".into(), "".into()],
            reaction_lines: vec![" Hì hì ".into(), "".into()],
            ..Default::default()
        };
        let ch = build_character(&input, None).unwrap();
        assert_eq!(ch.name, "Yui");
        assert_eq!(ch.accent, DEFAULT_ACCENT);
        assert_eq!(ch.model_url, DEFAULT_MODEL_URL);
        assert_eq!(ch.tags, vec!["Vui"]);
        assert_eq!(ch.reaction_lines, vec!["Hì hì"]);
    }
}
