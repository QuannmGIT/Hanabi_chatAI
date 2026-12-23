use anyhow::{Context, Result};
use serde::Deserialize;
use std::collections::HashMap;
use std::path::Path;

#[derive(Debug, Clone, Deserialize)]
pub struct VoiceProfile {
    pub character: String,
    pub rvc_model: RvcModelConfig,
    pub rvc_inference_defaults: RvcInferenceDefaults,
    pub emotion_presets: HashMap<String, EmotionPreset>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RvcModelConfig {
    pub safetensors_file: String,
    pub index_safetensors_file: String,
    pub contentvec_onnx_file: String,
    pub rmvpe_onnx_file: String,
    pub sample_rate: u32,
    pub f0_enabled: bool,
    pub speaker_id: u32,
}

fn default_register_comp() -> f32 {
    7.2
}
fn default_true() -> bool {
    true
}
fn default_bounce_ratio() -> f32 {
    1.24
}
fn default_vibrato() -> f32 {
    0.11
}
fn default_f0_min() -> f32 {
    155.0
}
fn default_f0_max() -> f32 {
    820.0
}

#[derive(Debug, Clone, Deserialize)]
pub struct RvcInferenceDefaults {
    pub f0_up_key: i32,
    pub index_rate: f32,
    pub nprobe: usize,
    pub resample_sr: u32,
    pub protect: f32,
    pub noise_scale: f32,
    pub idle_unload_seconds: u64,
    /// Bù cao độ để giọng nền VieNeu trung tính (~281 Hz) vào đúng quãng giọng
    /// Sparkle JP (~420–520 Hz). Cộng thêm `f0_up_key` từ request/preset.
    #[serde(default = "default_register_comp")]
    pub register_comp_semitones: f32,
    /// Bật xử lý F0: lọc outlier, làm mượt log2, vibrato nhẹ, mở rộng biên độ cao độ.
    #[serde(default = "default_true")]
    pub f0_humanize: bool,
    #[serde(default = "default_bounce_ratio")]
    pub bounce_ratio: f32,
    #[serde(default = "default_vibrato")]
    pub vibrato_semitones: f32,
    #[serde(default = "default_f0_min")]
    pub f0_min_hz: f32,
    #[serde(default = "default_f0_max")]
    pub f0_max_hz: f32,
    /// Studio Match-EQ (HPF + cắt bùn 285 Hz + presence + cắt hiss 6–10 kHz).
    #[serde(default = "default_true")]
    pub studio_eq: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EmotionPreset {
    pub label_vi: String,
    #[serde(default)]
    pub expressions: Vec<String>,
    pub f0_up_key: i32,
    pub index_rate: f32,
    pub protect: f32,
    pub vieneu_speed: f32,
}

impl VoiceProfile {
    pub fn load(path: &Path) -> Result<Self> {
        let raw = std::fs::read_to_string(path)
            .with_context(|| format!("Không đọc được file cấu hình giọng: {}", path.display()))?;
        let prof: Self = serde_json::from_str(&raw)?;
        Ok(prof)
    }

    pub fn resolve_emotion(&self, emotion: Option<&str>) -> &EmotionPreset {
        if let Some(key) = emotion {
            if let Some(p) = self.emotion_presets.get(key) {
                return p;
            }
            for p in self.emotion_presets.values() {
                if p.expressions.iter().any(|e| e == key) {
                    return p;
                }
            }
        }
        self.emotion_presets
            .get("default_playful")
            .or_else(|| self.emotion_presets.values().next())
            .expect("sparkle_voice_profile.json phải có ít nhất 1 preset cảm xúc")
    }
}
