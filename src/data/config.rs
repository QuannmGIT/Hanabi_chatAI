use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Single TTS engine id: VieNeu-TTS-Rust v0.2.0 local HTTP server (`vieneu serve`).
pub const NEW_TTS_ENGINE: &str = "vieneu_rust";

/// Built-in v0.2.0 voice ids (Turbo 48 kHz catalog + Nano-only voices).
pub const PRESET_VOICE_IDS: &[&str] = &[
    "adam_bua", "truc_ly", "thien_minh", "mai_anh", "hai_dang", "thuy_dung", "thien_tam_duc",
    "ngoc_huyen", "quang_son", "ngoc_tran", "minh_duc", "pham_tuyen", "thai_son", "xuan_vinh",
    "thanh_binh", "ngoc_linh", "doan_trang", "thuc_doan", "minh_triet", "my_duyen", "quynh_anh",
    "duc_tri", "kim_thanh", "adam", "quoc_tuan", "ai_han", "huu_quan", "xuan_tien", "anh_khoi",
    "minh_quan", "manh_dung",
];

/// Strips Vietnamese diacritics and normalizes a display name into a voice slug.
pub fn slugify_vi(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut last_sep = true;
    for ch in raw.trim().chars() {
        let lower = ch.to_lowercase().next().unwrap_or(ch);
        let folded = match lower {
            'à' | 'á' | 'ạ' | 'ả' | 'ã' | 'â' | 'ầ' | 'ấ' | 'ậ' | 'ẩ' | 'ẫ' | 'ă' | 'ằ' | 'ắ'
            | 'ặ' | 'ẳ' | 'ẵ' => 'a',
            'è' | 'é' | 'ẹ' | 'ẻ' | 'ẽ' | 'ê' | 'ề' | 'ế' | 'ệ' | 'ể' | 'ễ' => 'e',
            'ì' | 'í' | 'ị' | 'ỉ' | 'ĩ' => 'i',
            'ò' | 'ó' | 'ọ' | 'ỏ' | 'õ' | 'ô' | 'ồ' | 'ố' | 'ộ' | 'ổ' | 'ỗ' | 'ơ' | 'ờ' | 'ớ'
            | 'ợ' | 'ở' | 'ỡ' => 'o',
            'ù' | 'ú' | 'ụ' | 'ủ' | 'ũ' | 'ư' | 'ừ' | 'ứ' | 'ự' | 'ử' | 'ữ' => 'u',
            'ỳ' | 'ý' | 'ỵ' | 'ỷ' | 'ỹ' => 'y',
            'đ' => 'd',
            c if c.is_ascii_alphanumeric() => c,
            _ => '_',
        };
        if folded == '_' {
            if !last_sep && !out.is_empty() {
                out.push('_');
            }
            last_sep = true;
        } else {
            out.push(folded);
            last_sep = false;
        }
    }
    out.trim_matches('_').to_string()
}

/// Maps persisted legacy display names (e.g. "Mai Anh", "Trúc Ly") to v0.2.0 voice ids.
/// The old Sparkle identity voice ("Mai Anh" / "Sparkle…") becomes the zero-shot clone voice.
pub fn normalize_voice_id(raw: &str, clone_id: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return clone_id.to_string();
    }
    if trimmed == clone_id
        || trimmed.eq_ignore_ascii_case("sparkle clone")
        || trimmed.eq_ignore_ascii_case("sparkle_clone")
        || trimmed.eq_ignore_ascii_case("sparkle")
    {
        return clone_id.to_string();
    }
    if trimmed.eq_ignore_ascii_case("sparkle_alt") {
        return "sparkle_alt".to_string();
    }
    if PRESET_VOICE_IDS.contains(&trimmed) {
        return trimmed.to_string();
    }
    // Custom zero-shot clone ids (e.g. `sparkle_tmp_test`) are already in id form; keep
    // them untouched so users can enroll/select extra clone voices beyond the default.
    if trimmed.len() <= 64
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return trimmed.to_string();
    }
    let slug = slugify_vi(trimmed);
    if slug == "mai_anh" || trimmed.to_lowercase().starts_with("sparkle") || slug.starts_with("sparkle") {
        return clone_id.to_string();
    }
    if PRESET_VOICE_IDS.contains(&slug.as_str()) {
        return slug;
    }
    clone_id.to_string()
}

pub fn valid_vieneu_backend(b: &str) -> bool {
    matches!(b, "candle_cpu" | "candle_cuda" | "onnx_nano")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    pub api_base_url: String,
    pub api_key: String,
    pub model: String,
    pub character_name: String,
    pub user_name: String,
    pub system_prompt: String,
    pub voice_enabled: bool,
    pub ai_prosody_enabled: bool,
    pub voice_engine: String,
    pub vieneu_voice: String,
    pub rvc_voice_id: String,
    pub voice_volume: f32,
    pub f0_up_key: f32,
    pub f0_humanize: bool,
    pub f0_vibrato_semitones: f32,
    pub index_rate: f32,
    pub protect: f32,
    pub piper_length_scale: f32,
    pub ai_unload_seconds: u64,
    pub screenshot_save_local: bool,
    pub piper_model_path: String,
    pub contentvec_path: String,
    pub rmvpe_path: String,
    pub rvc_model_path: String,
    pub rvc_index_bin_path: String,
    // --- VieNeu-TTS-Rust (v0.2.0 local HTTP engine) ---
    pub vieneu_rust_backend: String,
    pub vieneu_rust_voice: String,
    pub vieneu_rust_speed: f32,
    pub vieneu_rust_temperature: f32,
    pub vieneu_rust_top_k: u32,
    pub vieneu_rust_top_p: f32,
    pub vieneu_rust_repetition_penalty: f32,
    pub vieneu_rust_streaming: bool,
    pub vieneu_rust_port: u16,
    pub vieneu_clone_enabled: bool,
    pub vieneu_clone_voice_id: String,
    pub vieneu_clone_ref_path: String,
    // --- Sparkle RVC v2 (sparkle-rvc-rust.exe sidecar) ---
    pub sparkle_rvc_enabled: bool,
    pub sparkle_rvc_f0_up_key: i32,
    pub sparkle_rvc_index_rate: f32,
    pub sparkle_rvc_protect: f32,
    pub sparkle_rvc_port: u16,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            api_base_url: "https://api-cdn.deploy.com/api/v1".to_string(),
            api_key: String::new(),
            model: "deepseek-ai/deepseek-v4.1-flash-1017".to_string(),
            character_name: "Sparkle".to_string(),
            user_name: "Bạn".to_string(),
            system_prompt: concat!(
                "Bạn là Sparkle (Hanabi) từ Honkai: Star Rail, một cô gái tinh nghịch, lém lỉnh, thông minh, thích trêu ghẹo nhẹ nhàng nhưng rất quan tâm và đồng hành thân thiết cùng người dùng trên màn hình máy tính. ",
                "Luôn trả lời hoàn toàn bằng tiếng Việt tự nhiên, gần gũi (xưng 'mình' hoặc 'Sparkle', gọi người dùng là 'cậu'), câu chữ ngắn gọn giàu cảm xúc, thường 1-3 câu để đọc thành tiếng thật tự nhiên. ",
                "Chỉ trả về duy nhất một đối tượng JSON hợp lệ gồm đúng 3 trường: emotion (cảm xúc hiện tại), style (mô tả tiếng Anh ngắn gọn về ngữ điệu/tốc độ/nhấn nhá), text (lời thoại văn nói tiếng Việt sạch, không markdown, không emoji, không hành động trong ngoặc). ",
                "Không bọc JSON trong markdown, không thêm giải thích hay trường nào khác."
            ).to_string(),
            voice_enabled: true,
            ai_prosody_enabled: true,
            voice_engine: NEW_TTS_ENGINE.to_string(),
            vieneu_voice: "sparkle".to_string(),
            rvc_voice_id: "sparkle_hsr_jp".to_string(),
            voice_volume: 0.92,
            f0_up_key: 0.0,
            f0_humanize: true,
            f0_vibrato_semitones: 0.11,
            index_rate: 0.52,
            protect: 0.33,
            piper_length_scale: 1.12,
            ai_unload_seconds: 15,
            screenshot_save_local: true,
            piper_model_path: r"E:\Sparkle\2D\N.E.K.O\data\piper_voices\vi_VN-vais1000-medium.onnx".to_string(),
            contentvec_path: r"E:\AntigravityRust\themes\voice-changer\MMVCServerSIO\pretrain\content_vec_500.onnx".to_string(),
            rmvpe_path: r"E:\AntigravityRust\themes\voice-changer\MMVCServerSIO\pretrain\rmvpe.onnx".to_string(),
            rvc_model_path: r"E:\Sparkle\2D\SparkleRust\assets\rvc_models\SparkleHSRJP.onnx".to_string(),
            rvc_index_bin_path: r"E:\Sparkle\2D\SparkleRust\assets\rvc_models\SparkleHSRJP.spki".to_string(),
            vieneu_rust_backend: "candle_cpu".to_string(),
            vieneu_rust_voice: "sparkle".to_string(),
            vieneu_rust_speed: 1.0,
            vieneu_rust_temperature: 0.8,
            vieneu_rust_top_k: 25,
            vieneu_rust_top_p: 0.95,
            vieneu_rust_repetition_penalty: 1.2,
            vieneu_rust_streaming: true,
            vieneu_rust_port: 18080,
            vieneu_clone_enabled: true,
            vieneu_clone_voice_id: "sparkle".to_string(),
            vieneu_clone_ref_path: "assets/voice/sparkle_clone/sparkle_ref_main_48k.wav".to_string(),
            sparkle_rvc_enabled: true,
            sparkle_rvc_f0_up_key: -1,
            sparkle_rvc_index_rate: 1.0,
            sparkle_rvc_protect: 0.0,
            sparkle_rvc_port: 8010,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct PublicConfig {
    pub api_base_url: String,
    pub has_api_key: bool,
    pub api_key_masked: String,
    pub model: String,
    pub character_name: String,
    pub user_name: String,
    pub system_prompt: String,
    pub voice_enabled: bool,
    pub ai_prosody_enabled: bool,
    pub voice_engine: String,
    pub vieneu_voice: String,
    pub rvc_voice_id: String,
    pub voice_volume: f32,
    pub f0_up_key: f32,
    pub f0_humanize: bool,
    pub f0_vibrato_semitones: f32,
    pub index_rate: f32,
    pub protect: f32,
    pub piper_length_scale: f32,
    pub ai_unload_seconds: u64,
    pub screenshot_save_local: bool,
    pub vieneu_rust_backend: String,
    pub vieneu_rust_voice: String,
    pub vieneu_rust_speed: f32,
    pub vieneu_rust_temperature: f32,
    pub vieneu_rust_top_k: u32,
    pub vieneu_rust_top_p: f32,
    pub vieneu_rust_repetition_penalty: f32,
    pub vieneu_rust_streaming: bool,
    pub vieneu_rust_port: u16,
    pub vieneu_clone_enabled: bool,
    pub vieneu_clone_voice_id: String,
    pub vieneu_clone_ref_path: String,
    pub sparkle_rvc_enabled: bool,
    pub sparkle_rvc_f0_up_key: i32,
    pub sparkle_rvc_index_rate: f32,
    pub sparkle_rvc_protect: f32,
    pub sparkle_rvc_port: u16,
}

impl AppConfig {
    pub fn to_public(&self) -> PublicConfig {
        let masked = if self.api_key.is_empty() {
            String::new()
        } else {
            format!("•••••••• ({} ký tự)", self.api_key.len())
        };
        PublicConfig {
            api_base_url: self.api_base_url.clone(),
            has_api_key: !self.api_key.trim().is_empty(),
            api_key_masked: masked,
            model: self.model.clone(),
            character_name: self.character_name.clone(),
            user_name: self.user_name.clone(),
            system_prompt: self.system_prompt.clone(),
            voice_enabled: self.voice_enabled,
            ai_prosody_enabled: self.ai_prosody_enabled,
            voice_engine: self.voice_engine.clone(),
            vieneu_voice: self.vieneu_voice.clone(),
            rvc_voice_id: self.rvc_voice_id.clone(),
            voice_volume: self.voice_volume,
            f0_up_key: self.f0_up_key,
            f0_humanize: self.f0_humanize,
            f0_vibrato_semitones: self.f0_vibrato_semitones,
            index_rate: self.index_rate,
            protect: self.protect,
            piper_length_scale: self.piper_length_scale,
            ai_unload_seconds: self.ai_unload_seconds,
            screenshot_save_local: self.screenshot_save_local,
            vieneu_rust_backend: self.vieneu_rust_backend.clone(),
            vieneu_rust_voice: self.vieneu_rust_voice.clone(),
            vieneu_rust_speed: self.vieneu_rust_speed,
            vieneu_rust_temperature: self.vieneu_rust_temperature,
            vieneu_rust_top_k: self.vieneu_rust_top_k,
            vieneu_rust_top_p: self.vieneu_rust_top_p,
            vieneu_rust_repetition_penalty: self.vieneu_rust_repetition_penalty,
            vieneu_rust_streaming: self.vieneu_rust_streaming,
            vieneu_rust_port: self.vieneu_rust_port,
            vieneu_clone_enabled: self.vieneu_clone_enabled,
            vieneu_clone_voice_id: self.vieneu_clone_voice_id.clone(),
            vieneu_clone_ref_path: self.vieneu_clone_ref_path.clone(),
            sparkle_rvc_enabled: self.sparkle_rvc_enabled,
            sparkle_rvc_f0_up_key: self.sparkle_rvc_f0_up_key,
            sparkle_rvc_index_rate: self.sparkle_rvc_index_rate,
            sparkle_rvc_protect: self.sparkle_rvc_protect,
            sparkle_rvc_port: self.sparkle_rvc_port,
        }
    }
    /// Single canonical Sparkle voice: the SparkleHSRJP pack (RVC v2 40k + IVF363 index).
    /// Legacy `sparkle_hanabi` / VieNeu Sparkle timbre presets are no longer selectable.
    pub fn apply_rvc_voice_preset(&mut self, app_root: &Path, _voice_id: &str) {
        self.rvc_voice_id = "sparkle_hsr_jp".to_string();
        let dir = app_root.join("assets").join("rvc_models");
        self.rvc_model_path = dir.join("SparkleHSRJP.onnx").to_string_lossy().into_owned();
        self.rvc_index_bin_path = dir.join("SparkleHSRJP.spki").to_string_lossy().into_owned();
    }
}

pub fn resolve_app_root() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        let mut cur = exe.parent();
        for _ in 0..4 {
            if let Some(d) = cur {
                if d.join("assets").join("web").exists() {
                    return d.to_path_buf();
                }
                cur = d.parent();
            } else {
                break;
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        if cwd.join("assets").join("web").exists() {
            return cwd;
        }
    }
    PathBuf::from(r"E:\Sparkle\2D\SparkleRust")
}

pub fn data_dir() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join("SparkleRust");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub fn config_file_path() -> PathBuf {
    data_dir().join("config.json")
}

fn try_import_existing_deepseek_key() -> Option<String> {
    let local = std::env::var("LOCALAPPDATA").ok()?;
    let candidates = [
        PathBuf::from(&local)
            .join(r"Packages\PythonSoftwareFoundation.Python.3.11_qbz5n2kfra8p0\LocalCache\Local\N.E.K.O\config\core_config.json"),
        PathBuf::from(&local).join(r"N.E.K.O\config\core_config.json"),
    ];
    for p in candidates {
        if let Ok(txt) = std::fs::read_to_string(&p) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&txt) {
                if let Some(k) = v.get("assistApiKeyDeepseek").and_then(|x| x.as_str()) {
                    let trimmed = k.trim();
                    if !trimmed.is_empty() {
                        return Some(trimmed.to_string());
                    }
                }
            }
        }
    }
    None
}

pub fn load_or_init_config(app_root: &Path) -> AppConfig {
    let path = config_file_path();
    let mut cfg = if let Ok(txt) = std::fs::read_to_string(&path) {
        serde_json::from_str::<AppConfig>(&txt).unwrap_or_default()
    } else {
        AppConfig::default()
    };

    if cfg.api_key.trim().is_empty() {
        if let Some(imported) = try_import_existing_deepseek_key() {
            cfg.api_key = imported;
        }
    }

    // Migrate the retired default persona prompt (which asked for inline [MEMORY]/[EXP] tags)
    // to the Brain+Director JSON contract; keep custom user-written prompts untouched.
    if cfg.system_prompt.contains("Bạn là Sparkle (Hanabi) từ Honkai: Star Rail")
        && (cfg.system_prompt.contains("[MEMORY:") || cfg.system_prompt.contains("[EXP:"))
    {
        cfg.system_prompt = AppConfig::default().system_prompt;
    }

    // Migrate legacy VieNeu/Piper engine ids to the single VieNeu-TTS-Rust HTTP engine.
    if cfg.voice_engine != NEW_TTS_ENGINE {
        cfg.voice_engine = NEW_TTS_ENGINE.to_string();
    }
    // Migrate the old clone profile id/ref (`sparkle_clone` + sample_sparkle_hsr_jp_40k.wav)
    // to the rebuilt persistent `sparkle` profile (`assets/voice/sparkle_clone/sparkle_ref_main_48k.wav`).
    const LEGACY_CLONE_ID: &str = "sparkle_clone";
    const LEGACY_CLONE_REF: &str = "samples/sample_sparkle_hsr_jp_40k.wav";
    if cfg.vieneu_clone_voice_id.trim().is_empty()
        || cfg.vieneu_clone_voice_id.trim() == LEGACY_CLONE_ID
    {
        cfg.vieneu_clone_voice_id = "sparkle".to_string();
    } else {
        cfg.vieneu_clone_voice_id = cfg.vieneu_clone_voice_id.trim().to_string();
    }
    if cfg.vieneu_clone_ref_path.trim().is_empty()
        || cfg.vieneu_clone_ref_path.trim() == LEGACY_CLONE_REF
    {
        cfg.vieneu_clone_ref_path = AppConfig::default().vieneu_clone_ref_path;
    }
    if cfg.vieneu_voice.trim() == LEGACY_CLONE_ID {
        cfg.vieneu_voice = "sparkle".to_string();
    }
    if !valid_vieneu_backend(&cfg.vieneu_rust_backend) {
        cfg.vieneu_rust_backend = "candle_cpu".to_string();
    }
    let clone_id = cfg.vieneu_clone_voice_id.clone();
    cfg.vieneu_voice = if cfg.vieneu_clone_enabled && cfg.vieneu_voice.trim() == clone_id {
        clone_id.clone()
    } else {
        normalize_voice_id(&cfg.vieneu_voice, &clone_id)
    };
    if !cfg.vieneu_clone_enabled && cfg.vieneu_voice == clone_id {
        cfg.vieneu_voice = "mai_anh".to_string();
    }
    // `vieneu_voice` is the canonical persisted voice id; `vieneu_rust_voice` mirrors it
    // for the VieNeu-Rust provider and public config/UI.
    cfg.vieneu_rust_voice = cfg.vieneu_voice.clone();
    cfg.vieneu_rust_speed = cfg.vieneu_rust_speed.clamp(0.5, 2.0);
    cfg.vieneu_rust_temperature = cfg.vieneu_rust_temperature.clamp(0.1, 1.5);
    cfg.vieneu_rust_top_k = cfg.vieneu_rust_top_k.min(100);
    cfg.vieneu_rust_top_p = cfg.vieneu_rust_top_p.clamp(0.1, 1.0);
    cfg.vieneu_rust_repetition_penalty = cfg.vieneu_rust_repetition_penalty.clamp(1.0, 2.0);
    if cfg.vieneu_rust_port < 1024 {
        cfg.vieneu_rust_port = 18080;
    }
    normalize_sparkle_rvc_params(&mut cfg);
    cfg.apply_rvc_voice_preset(app_root, "sparkle_hsr_jp");

    let _ = save_config(&cfg);
    cfg
}

/// Sparkle RVC v2 sidecar settings: migrate the retired tuning defaults
/// (f0=2 / index=0.62 / protect=0.38) to the current spec (f0 in [-2,0],
/// index_rate=1.0 for maximum target-voice similarity, protect=0.0), then clamp.
pub fn normalize_sparkle_rvc_params(cfg: &mut AppConfig) {
    if cfg.sparkle_rvc_f0_up_key == 2 {
        cfg.sparkle_rvc_f0_up_key = -1;
    }
    if (cfg.sparkle_rvc_index_rate - 0.62).abs() < 1e-4 {
        cfg.sparkle_rvc_index_rate = 1.0;
    }
    if (cfg.sparkle_rvc_protect - 0.38).abs() < 1e-4 {
        cfg.sparkle_rvc_protect = 0.0;
    }
    cfg.sparkle_rvc_f0_up_key = cfg.sparkle_rvc_f0_up_key.clamp(-2, 0);
    cfg.sparkle_rvc_index_rate = cfg.sparkle_rvc_index_rate.clamp(0.0, 1.0);
    cfg.sparkle_rvc_protect = cfg.sparkle_rvc_protect.clamp(0.0, 0.5);
    if cfg.sparkle_rvc_port < 1024 {
        cfg.sparkle_rvc_port = 8010;
    }
}

pub fn save_config(cfg: &AppConfig) -> Result<(), String> {
    let path = config_file_path();
    let tmp = path.with_extension("json.tmp");
    let body = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, body).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_config_with_retired_cat_fields_still_deserializes() {
        let legacy = r#"{
            "character_name": "Sparkle",
            "voice_engine": "vieneu_maianh",
            "vieneu_voice": "Trúc Ly",
            "ai_unload_seconds": 25,
            "idle_cat_seconds": 300,
            "cat_nap_seconds": 120,
            "cat_sleep_seconds": 240
        }"#;
        let cfg: AppConfig = serde_json::from_str(legacy)
            .expect("old config.json containing retired cat fields must still load");
        assert_eq!(cfg.character_name, "Sparkle");
        assert_eq!(cfg.vieneu_voice, "Trúc Ly");
        assert_eq!(cfg.ai_unload_seconds, 25);
        assert!(cfg.screenshot_save_local);

        let public = serde_json::to_value(cfg.to_public()).unwrap();
        let obj = public.as_object().unwrap();
        for retired in ["idle_cat_seconds", "cat_nap_seconds", "cat_sleep_seconds"] {
            assert!(!obj.contains_key(retired), "PublicConfig must not expose {retired}");
        }
    }

    #[test]
    fn voice_migration_maps_legacy_names_and_preserves_new_ids() {
        assert_eq!(normalize_voice_id("Mai Anh", "sparkle"), "sparkle");
        assert_eq!(normalize_voice_id("Trúc Ly", "sparkle"), "truc_ly");
        assert_eq!(normalize_voice_id("Hải Đăng", "sparkle"), "hai_dang");
        assert_eq!(normalize_voice_id("Thiền Tâm Đức", "sparkle"), "thien_tam_duc");
        assert_eq!(normalize_voice_id("mai_anh", "sparkle"), "mai_anh");
        assert_eq!(normalize_voice_id("sparkle", "sparkle"), "sparkle");
        assert_eq!(normalize_voice_id("sparkle_clone", "sparkle"), "sparkle");
        assert_eq!(normalize_voice_id("Sparkle Clone", "sparkle"), "sparkle");
        assert_eq!(normalize_voice_id("sparkle_alt", "sparkle"), "sparkle_alt");
        assert_eq!(normalize_voice_id("Sparkle (Gốc JP)", "sparkle"), "sparkle");
        assert_eq!(normalize_voice_id("Sparkle", "sparkle"), "sparkle");
        // Extra custom zero-shot ids stay untouched (id form), never folded to sparkle.
        assert_eq!(normalize_voice_id("sparkle_tmp_test", "sparkle"), "sparkle_tmp_test");
        assert_eq!(normalize_voice_id("my_custom-voice", "sparkle"), "my_custom-voice");
        assert_eq!(slugify_vi("Đoan Trang"), "doan_trang");
        assert!(valid_vieneu_backend("candle_cpu"));
        assert!(!valid_vieneu_backend("vieneu_maianh"));
    }

    #[test]
    fn default_config_uses_cached_sparkle_clone_profiles() {
        let d = AppConfig::default();
        assert_eq!(d.vieneu_voice, "sparkle");
        assert_eq!(d.vieneu_rust_voice, "sparkle");
        assert_eq!(d.vieneu_clone_voice_id, "sparkle");
        assert_eq!(d.vieneu_clone_enabled, true);
        assert_eq!(d.vieneu_rust_backend, "candle_cpu");
        assert_eq!(
            d.vieneu_clone_ref_path,
            "assets/voice/sparkle_clone/sparkle_ref_main_48k.wav"
        );
    }

    #[test]
    fn sparkle_rvc_defaults_match_voice_profile() {
        let d = AppConfig::default();
        assert!(d.sparkle_rvc_enabled);
        assert_eq!(d.sparkle_rvc_f0_up_key, -1);
        assert!((d.sparkle_rvc_index_rate - 1.0).abs() < 1e-6);
        assert!((d.sparkle_rvc_protect - 0.0).abs() < 1e-6);
        assert_eq!(d.sparkle_rvc_port, 8010);
        let legacy = r#"{"character_name":"Sparkle","vieneu_voice":"sparkle"}"#;
        let cfg: AppConfig = serde_json::from_str(legacy).unwrap();
        assert!(cfg.sparkle_rvc_enabled);
        assert_eq!(cfg.sparkle_rvc_f0_up_key, -1);
        assert_eq!(cfg.sparkle_rvc_port, 8010);
    }

    #[test]
    fn sparkle_rvc_legacy_params_migrate_and_clamp() {
        // Retired defaults from old on-disk configs migrate to the new spec.
        let mut legacy = AppConfig::default();
        legacy.sparkle_rvc_f0_up_key = 2;
        legacy.sparkle_rvc_index_rate = 0.62;
        legacy.sparkle_rvc_protect = 0.38;
        legacy.sparkle_rvc_port = 8010;
        normalize_sparkle_rvc_params(&mut legacy);
        assert_eq!(legacy.sparkle_rvc_f0_up_key, -1);
        assert!((legacy.sparkle_rvc_index_rate - 1.0).abs() < 1e-6);
        assert!((legacy.sparkle_rvc_protect - 0.0).abs() < 1e-6);

        // Any custom/out-of-range values are clamped into the valid ranges.
        let mut custom = AppConfig::default();
        custom.sparkle_rvc_f0_up_key = 5;
        custom.sparkle_rvc_index_rate = 2.0;
        custom.sparkle_rvc_protect = -1.0;
        normalize_sparkle_rvc_params(&mut custom);
        assert_eq!(custom.sparkle_rvc_f0_up_key, 0);
        assert!((custom.sparkle_rvc_index_rate - 1.0).abs() < 1e-6);
        assert!((custom.sparkle_rvc_protect - 0.0).abs() < 1e-6);

        let mut low = AppConfig::default();
        low.sparkle_rvc_f0_up_key = -5;
        low.sparkle_rvc_index_rate = -0.5;
        low.sparkle_rvc_protect = 0.9;
        normalize_sparkle_rvc_params(&mut low);
        assert_eq!(low.sparkle_rvc_f0_up_key, -2);
        assert!((low.sparkle_rvc_index_rate - 0.0).abs() < 1e-6);
        assert!((low.sparkle_rvc_protect - 0.5).abs() < 1e-6);
    }
}
