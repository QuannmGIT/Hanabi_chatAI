use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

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
            voice_engine: "vieneu_maianh_rvc".to_string(),
            vieneu_voice: "Mai Anh".to_string(),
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

    // Migrate every old installation to the single SparkleHSRJP voice pack and remove
    // references to retired Sparkle timbre presets (e.g. persisted "Sparkle (Gốc JP)").
    if cfg.vieneu_voice.trim().is_empty() || cfg.vieneu_voice.trim().starts_with("Sparkle") {
        cfg.vieneu_voice = "Mai Anh".to_string();
    }
    cfg.apply_rvc_voice_preset(app_root, "sparkle_hsr_jp");

    let _ = save_config(&cfg);
    cfg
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
}
