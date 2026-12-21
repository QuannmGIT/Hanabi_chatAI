use crate::ai::llm;
use crate::app::screenshot;
use crate::data::characters::{self, CharacterStore};
use crate::data::config::{save_config, AppConfig};
use crate::data::db::MemoryDb;
use crate::voice::asr_vi::VietnameseAsrEngine;
use crate::voice::tts_rvc::SparkleVoiceEngine;
use crate::voice::vieneu_v3::VieneuRustEngine;
use crate::UserEvent;
use ort::environment::Environment;
use serde::Deserialize;
use std::fs::File;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tao::event_loop::EventLoopProxy;
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub struct AppState {
    pub app_root: PathBuf,
    pub config: RwLock<Arc<AppConfig>>,
    pub characters: RwLock<CharacterStore>,
    pub db: MemoryDb,
    pub ort_env: OnceLock<Result<Arc<Environment>, String>>,
    pub voice: SparkleVoiceEngine,
    pub vieneu: Mutex<Option<Arc<VieneuRustEngine>>>,
    pub asr: Mutex<Option<Arc<VietnameseAsrEngine>>>,
    pub ai_active_ops: AtomicUsize,
    pub last_ai_activity_ms: AtomicU64,
    pub speech_playing: AtomicBool,
    pub speech_end_est_ms: AtomicU64,
    pub proxy: EventLoopProxy<UserEvent>,
}

/// RAII Guard (`m12-lifecycle`): prevents auto-unload while an AI request is running
/// and refreshes the 30s inactivity timer on scope exit (including early returns/errors).
struct AiOpGuard<'a> {
    state: &'a AppState,
}

impl<'a> AiOpGuard<'a> {
    fn acquire(state: &'a AppState) -> Self {
        state.ai_active_ops.fetch_add(1, Ordering::AcqRel);
        state.last_ai_activity_ms.store(now_ms(), Ordering::Release);
        Self { state }
    }
}

impl Drop for AiOpGuard<'_> {
    fn drop(&mut self) {
        self.state.last_ai_activity_ms.store(now_ms(), Ordering::Release);
        self.state.ai_active_ops.fetch_sub(1, Ordering::AcqRel);
    }
}

impl AppState {
    /// Effective runtime config: global settings with the active character's name, persona
    /// and voice overrides merged in (used by LLM chat + TTS).
    pub fn effective_config(&self) -> Arc<AppConfig> {
        let base = Arc::clone(&self.config.read().unwrap());
        let mut cfg = (*base).clone();
        if let Ok(store) = self.characters.read() {
            if let Some(ch) = store.active() {
                characters::apply_character_to_config(&mut cfg, ch);
            }
        }
        Arc::new(cfg)
    }

    pub fn active_char_id(&self) -> String {
        self.characters
            .read()
            .map(|s| s.active_id_or_first())
            .unwrap_or_else(|_| "sparkle".to_string())
    }

    pub fn get_ort_env(&self) -> Result<&Arc<Environment>, String> {
        self.ort_env
            .get_or_init(|| {
                let ort_dll = self.app_root.join("onnxruntime.dll");
                let builder = if ort_dll.exists() {
                    ort::init_from(&ort_dll).map_err(|e| format!("ORT init_from failed: {e}"))?
                } else {
                    ort::init()
                };
                builder
                    .build()
                    .map(Arc::new)
                    .map_err(|e| format!("ORT env build failed: {e}"))
            })
            .as_ref()
            .map_err(Clone::clone)
    }

    pub fn is_vieneu_available(&self) -> bool {
        self.app_root
            .join("assets")
            .join("vieneu_v3")
            .join("heads.bin")
            .exists()
    }

    pub fn is_vieneu_loaded(&self) -> bool {
        self.vieneu.lock().map(|g| g.is_some()).unwrap_or(false)
    }

    pub fn get_or_load_vieneu(&self) -> Result<Arc<VieneuRustEngine>, String> {
        let mut guard = self
            .vieneu
            .lock()
            .map_err(|_| "VieNeu mutex poisoned".to_string())?;
        if let Some(ref existing) = *guard {
            return Ok(Arc::clone(existing));
        }
        let env = self.get_ort_env()?;
        let loaded = Arc::new(VieneuRustEngine::load(env, &self.app_root)?);
        *guard = Some(Arc::clone(&loaded));
        Ok(loaded)
    }

    pub fn release_unused_vieneu(&self, voice_enabled: bool, voice_engine: &str) {
        if !voice_enabled || !voice_engine.starts_with("vieneu") {
            if let Ok(mut g) = self.vieneu.lock() {
                *g = None;
            }
        }
    }

    pub fn get_or_load_asr(&self) -> Result<Arc<VietnameseAsrEngine>, String> {
        let mut guard = self.asr.lock().map_err(|_| "ASR mutex poisoned".to_string())?;
        if let Some(ref existing) = *guard {
            return Ok(Arc::clone(existing));
        }
        let env = self.get_ort_env()?;
        let loaded = Arc::new(VietnameseAsrEngine::load(env, &self.app_root)?);
        *guard = Some(Arc::clone(&loaded));
        Ok(loaded)
    }

    pub fn is_asr_loaded(&self) -> bool {
        self.asr.lock().map(|g| g.is_some()).unwrap_or(false)
    }

    pub fn is_any_ai_loaded(&self) -> bool {
        self.is_vieneu_loaded()
            || self.voice.is_any_loaded()
            || self.is_asr_loaded()
            || llm::is_agent_loaded()
    }

    /// Drops ALL AI models (VieNeu ONNX, Piper/RVC ONNX, Zipformer STT, DeepSeek TLS pool),
    /// shrinks SQLite cache, and compacts Win32 heaps + Working Set so only Live2D Sparkle stays in RAM!
    pub fn unload_all_ai(&self) -> bool {
        if self.ai_active_ops.load(Ordering::Acquire) > 0 {
            return false;
        }
        let mut released_any = false;
        if let Ok(mut g) = self.vieneu.lock() {
            if g.is_some() {
                *g = None;
                released_any = true;
            }
        }
        if self.voice.is_any_loaded() {
            self.voice.release_all();
            released_any = true;
        }
        if let Ok(mut g) = self.asr.lock() {
            if g.is_some() {
                *g = None;
                released_any = true;
            }
        }
        if llm::is_agent_loaded() {
            llm::unload_agent();
            released_any = true;
        }
        self.speech_playing.store(false, Ordering::Release);
        if released_any {
            self.db.shrink_memory();
            crate::app::win32::trim_process_memory();
        }
        released_any
    }

    pub fn mark_speech_started(&self, wav_bytes_len: usize, sample_rate: u32) {
        let now = now_ms();
        let dur_ms = if sample_rate > 0 && wav_bytes_len > 44 {
            (((wav_bytes_len - 44) as u64) * 1000) / ((sample_rate as u64) * 2)
        } else {
            3000
        };
        self.speech_end_est_ms
            .store(now.saturating_add(dur_ms + 2500), Ordering::Release);
        self.speech_playing.store(true, Ordering::Release);
        self.last_ai_activity_ms.store(now, Ordering::Release);
    }

    pub fn mark_speech_ended(&self) {
        let now = now_ms();
        self.speech_playing.store(false, Ordering::Release);
        self.last_ai_activity_ms.store(now, Ordering::Release);
        let unload_sec = self.config.read().unwrap().ai_unload_seconds;
        if unload_sec == 0 {
            let _ = self.unload_all_ai();
        }
    }

    /// Periodically called by the lightweight watchdog thread; zero allocations, no-op when already idle.
    pub fn maybe_auto_unload_ai(&self) {
        if self.ai_active_ops.load(Ordering::Acquire) > 0 {
            return;
        }
        let now = now_ms();
        if self.speech_playing.load(Ordering::Acquire) {
            let est_end = self.speech_end_est_ms.load(Ordering::Acquire);
            if now < est_end {
                return;
            }
            // Fallback when audio played via direct API or muted element without firing `ended`
            self.speech_playing.store(false, Ordering::Release);
            self.last_ai_activity_ms.store(est_end, Ordering::Release);
        }
        if !self.is_any_ai_loaded() {
            return;
        }
        let unload_ms = self
            .config
            .read()
            .unwrap()
            .ai_unload_seconds
            .saturating_mul(1000);
        let last = self.last_ai_activity_ms.load(Ordering::Acquire);
        if now.saturating_sub(last) >= unload_ms {
            let _ = self.unload_all_ai();
        }
    }
}

#[derive(Debug, Deserialize)]
struct ChatReq {
    message: String,
    images: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct ScreenshotCropReq {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

/// Rejects cross-origin browser requests to sensitive local-only endpoints (screenshots).
fn is_local_origin(req: &Request) -> bool {
    for h in req.headers() {
        if h.field.equiv("Origin") {
            let origin = h.value.as_str();
            return origin.starts_with("http://127.0.0.1")
                || origin.starts_with("http://localhost")
                || origin.starts_with("https://127.0.0.1")
                || origin.starts_with("https://localhost");
        }
    }
    true
}

#[derive(Debug, Deserialize)]
struct TtsReq {
    text: String,
}

#[derive(Debug, Deserialize)]
struct AddMemoryReq {
    content: String,
    importance: Option<i32>,
}

#[derive(Debug, Deserialize)]
struct UpdateConfigReq {
    api_base_url: Option<String>,
    api_key: Option<String>,
    model: Option<String>,
    character_name: Option<String>,
    user_name: Option<String>,
    system_prompt: Option<String>,
    voice_enabled: Option<bool>,
    ai_prosody_enabled: Option<bool>,
    voice_engine: Option<String>,
    vieneu_voice: Option<String>,
    rvc_voice_id: Option<String>,
    voice_volume: Option<f32>,
    f0_up_key: Option<f32>,
    f0_humanize: Option<bool>,
    f0_vibrato_semitones: Option<f32>,
    index_rate: Option<f32>,
    protect: Option<f32>,
    piper_length_scale: Option<f32>,
    ai_unload_seconds: Option<u64>,
    screenshot_save_local: Option<bool>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_config_req_ignores_retired_cat_fields() {
        let legacy = r#"{
            "idle_cat_seconds": 600,
            "cat_nap_seconds": 100,
            "cat_sleep_seconds": 200,
            "ai_unload_seconds": 30
        }"#;
        let req: UpdateConfigReq = serde_json::from_str(legacy)
            .expect("old clients still sending cat fields must not fail");
        assert_eq!(req.ai_unload_seconds, Some(30));
        assert!(req.screenshot_save_local.is_none());
    }
}

fn json_response(status: u16, body: String) -> Response<std::io::Cursor<Vec<u8>>> {
    let mut resp = Response::from_string(body).with_status_code(StatusCode(status));
    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], &b"application/json; charset=utf-8"[..]) {
        resp.add_header(h);
    }
    if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]) {
        resp.add_header(h);
    }
    resp
}

fn content_type_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "moc3" | "bin" => "application/octet-stream",
        _ => "application/octet-stream",
    }
}

fn safe_join(base: &Path, rel: &str) -> Option<PathBuf> {
    let trimmed = rel.split('?').next().unwrap_or("").trim_start_matches('/');
    let mut full = base.to_path_buf();
    for comp in Path::new(trimmed).components() {
        match comp {
            Component::Normal(p) => full.push(p),
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(full)
}

fn read_body_string(req: &mut Request) -> String {
    let mut s = String::with_capacity(256);
    let _ = req.as_reader().read_to_string(&mut s);
    s
}

/// Switches the active character, mirrors its persona/voice fields into config.json,
/// persists both files and releases voice engines that are no longer needed.
fn activate_character_state(
    state: &Arc<AppState>,
    id: &str,
) -> Result<(characters::Character, Arc<AppConfig>, Vec<characters::Character>), String> {
    let ch = {
        let mut store = state
            .characters
            .write()
            .map_err(|_| "characters lock poisoned".to_string())?;
        store.activate(id)?
    };
    let (new_cfg, chars) = {
        let mut guard = state
            .config
            .write()
            .map_err(|_| "config lock poisoned".to_string())?;
        let mut cfg = (**guard).clone();
        characters::apply_character_to_config(&mut cfg, &ch);
        let _ = save_config(&cfg);
        let arc = Arc::new(cfg);
        *guard = Arc::clone(&arc);
        let chars = state
            .characters
            .read()
            .map(|s| s.characters.clone())
            .unwrap_or_default();
        (arc, chars)
    };
    state
        .voice
        .release_unused(new_cfg.voice_enabled, &new_cfg.voice_engine);
    state.release_unused_vieneu(new_cfg.voice_enabled, &new_cfg.voice_engine);
    crate::app::win32::trim_process_memory();
    Ok((ch, new_cfg, chars))
}

/// When config.json is edited through /api/config, mirror persona/voice fields back to the
/// currently active character card so both stores stay consistent.
fn sync_active_character_from_config(state: &Arc<AppState>, cfg: &AppConfig) {
    let Ok(mut store) = state.characters.write() else {
        return;
    };
    let active_id = store.active_id_or_first();
    let Some(ch) = store.characters.iter_mut().find(|c| c.id == active_id) else {
        return;
    };
    let mut changed = false;
    if !cfg.character_name.trim().is_empty() && ch.name != cfg.character_name {
        ch.name = cfg.character_name.clone();
        changed = true;
    }
    if !cfg.system_prompt.trim().is_empty() && ch.personality != cfg.system_prompt {
        ch.personality = cfg.system_prompt.clone();
        changed = true;
    }
    if matches!(cfg.voice_engine.as_str(), "vieneu_maianh" | "vieneu_maianh_rvc" | "piper_rvc")
        && ch.voice_engine != cfg.voice_engine
    {
        ch.voice_engine = cfg.voice_engine.clone();
        changed = true;
    }
    if !cfg.vieneu_voice.trim().is_empty()
        && !cfg.vieneu_voice.starts_with("Sparkle")
        && ch.vieneu_voice != cfg.vieneu_voice
    {
        ch.vieneu_voice = cfg.vieneu_voice.clone();
        changed = true;
    }
    if changed {
        ch.updated_at = now_ms() / 1000;
        let _ = store.save();
    }
}

fn handle_request(mut req: Request, state: &Arc<AppState>) {
    let method = req.method().clone();
    let raw_url = req.url().to_string();
    let path = raw_url.split('?').next().unwrap_or("/");

    // Control & health endpoints (100% Pure Rust, zero Python subprocess!)
    if path == "/health" || path == "/api/health" {
        let cfg = state.effective_config();
        let vieneu_ready = state.is_vieneu_available();
        let vieneu_loaded = state.is_vieneu_loaded();
        let rvc_loaded = state.voice.is_rvc_loaded();
        let voice_ready = match cfg.voice_engine.as_str() {
            "vieneu_maianh" | "vieneu_maianh_rvc" => vieneu_ready,
            _ => true,
        };
        let body = serde_json::json!({
            "ok": true,
            "app": "sparkle-rust-standalone",
            "runtime": "100%-pure-rust-int8-auto-unload",
            "voice_ready": voice_ready,
            "voice_status": if voice_ready { "ready" } else { "missing_assets" },
            "voice_engine": &cfg.voice_engine,
            "vieneu_voice": &cfg.vieneu_voice,
            "rvc_voice_id": &cfg.rvc_voice_id,
            "character_name": &cfg.character_name,
            "active_character_id": state.active_char_id(),
            "vieneu_ready": vieneu_ready,
            "vieneu_loaded": vieneu_loaded,
            "rvc_loaded": rvc_loaded,
            "asr_ready": true,
            "asr_loaded": state.is_asr_loaded(),
            "llm_loaded": llm::is_agent_loaded(),
            "ai_loaded": state.is_any_ai_loaded(),
            "ai_unload_seconds": cfg.ai_unload_seconds
        })
        .to_string();
        let _ = req.respond(json_response(200, body));
        return;
    }

    if path == "/show" {
        let _ = state.proxy.send_event(UserEvent::ShowPet);
        let _ = req.respond(json_response(200, r#"{"ok":true}"#.to_string()));
        return;
    }
    if path == "/toggle-chat" {
        let _ = state.proxy.send_event(UserEvent::ToggleChat);
        let _ = req.respond(json_response(200, r#"{"ok":true}"#.to_string()));
        return;
    }
    if path == "/toggle-visible" {
        let _ = state.proxy.send_event(UserEvent::ToggleVisible);
        let _ = req.respond(json_response(200, r#"{"ok":true}"#.to_string()));
        return;
    }
    if path == "/toggle-topmost" {
        let _ = state.proxy.send_event(UserEvent::ToggleTopMost);
        let _ = req.respond(json_response(200, r#"{"ok":true}"#.to_string()));
        return;
    }
    if path == "/quit" {
        let _ = state.proxy.send_event(UserEvent::QuitAll);
        let _ = req.respond(json_response(200, r#"{"ok":true}"#.to_string()));
        return;
    }

    if path == "/api/ai/speech-ended" && method == Method::Post {
        state.mark_speech_ended();
        let _ = req.respond(json_response(
            200,
            serde_json::json!({"ok": true, "ai_loaded": state.is_any_ai_loaded()}).to_string(),
        ));
        return;
    }

    if path == "/api/ai/unload" && method == Method::Post {
        let unloaded = state.unload_all_ai();
        let _ = req.respond(json_response(
            200,
            serde_json::json!({
                "ok": true,
                "unloaded": unloaded,
                "ai_loaded": state.is_any_ai_loaded()
            })
            .to_string(),
        ));
        return;
    }

    // Config API
    if path == "/api/config" && method == Method::Get {
        let pub_cfg = state.config.read().unwrap().to_public();
        let _ = req.respond(json_response(
            200,
            serde_json::to_string(&pub_cfg).unwrap_or_else(|_| "{}".to_string()),
        ));
        return;
    }

    if path == "/api/config" && method == Method::Post {
        let body = read_body_string(&mut req);
        let Ok(patch) = serde_json::from_str::<UpdateConfigReq>(&body) else {
            let _ = req.respond(json_response(400, r#"{"error":"Invalid JSON"}"#.to_string()));
            return;
        };
        let mut rvc_model_changed = false;
        let touched_character_fields = patch.character_name.is_some()
            || patch.system_prompt.is_some()
            || patch.voice_engine.is_some()
            || patch.vieneu_voice.is_some();
        let new_arc = {
            let mut guard = state.config.write().unwrap();
            let mut cfg = (**guard).clone();
            if let Some(v) = patch.api_base_url {
                if !v.trim().is_empty() {
                    cfg.api_base_url = v.trim().to_string();
                }
            }
            if let Some(v) = patch.api_key {
                if !v.trim().is_empty() {
                    cfg.api_key = v.trim().to_string();
                }
            }
            if let Some(v) = patch.model {
                if !v.trim().is_empty() {
                    cfg.model = v.trim().to_string();
                }
            }
            if let Some(v) = patch.character_name {
                if !v.trim().is_empty() {
                    cfg.character_name = v.trim().to_string();
                }
            }
            if let Some(v) = patch.user_name {
                if !v.trim().is_empty() {
                    cfg.user_name = v.trim().to_string();
                }
            }
            if let Some(v) = patch.system_prompt {
                if !v.trim().is_empty() {
                    cfg.system_prompt = v.trim().to_string();
                }
            }
            if let Some(v) = patch.voice_enabled {
                cfg.voice_enabled = v;
            }
            if let Some(v) = patch.ai_prosody_enabled {
                cfg.ai_prosody_enabled = v;
            }
            if let Some(v) = patch.voice_engine {
                if matches!(v.as_str(), "vieneu_maianh" | "vieneu_maianh_rvc" | "piper_rvc") {
                    cfg.voice_engine = v;
                }
            }
            if let Some(v) = patch.vieneu_voice {
                let v = v.trim();
                // Retired Sparkle timbre presets are no longer accepted; only neutral Vietnamese
                // base voices remain (the Sparkle identity is the SparkleHSRJP RVC model).
                if !v.is_empty() && !v.starts_with("Sparkle") {
                    cfg.vieneu_voice = v.to_string();
                }
            }
            if let Some(v) = patch.rvc_voice_id {
                if v == "sparkle_hsr_jp" {
                    let before = (
                        cfg.rvc_voice_id.clone(),
                        cfg.rvc_model_path.clone(),
                        cfg.rvc_index_bin_path.clone(),
                    );
                    cfg.apply_rvc_voice_preset(&state.app_root, &v);
                    let after = (
                        cfg.rvc_voice_id.clone(),
                        cfg.rvc_model_path.clone(),
                        cfg.rvc_index_bin_path.clone(),
                    );
                    if before != after {
                        rvc_model_changed = true;
                    }
                }
            }
            if let Some(v) = patch.voice_volume {
                cfg.voice_volume = v.clamp(0.0, 1.0);
            }
            if let Some(v) = patch.f0_up_key {
                cfg.f0_up_key = v.clamp(-6.0, 14.0);
            }
            if let Some(v) = patch.f0_humanize {
                cfg.f0_humanize = v;
            }
            if let Some(v) = patch.f0_vibrato_semitones {
                cfg.f0_vibrato_semitones = v.clamp(0.0, 0.35);
            }
            if let Some(v) = patch.index_rate {
                cfg.index_rate = v.clamp(0.0, 1.0);
            }
            if let Some(v) = patch.protect {
                cfg.protect = v.clamp(0.0, 0.5);
            }
            if let Some(v) = patch.piper_length_scale {
                cfg.piper_length_scale = v.clamp(0.7, 1.6);
            }
            if let Some(v) = patch.ai_unload_seconds {
                cfg.ai_unload_seconds = v.clamp(0, 3600);
            }
            if let Some(v) = patch.screenshot_save_local {
                cfg.screenshot_save_local = v;
            }
            let _ = save_config(&cfg);
            let arc = Arc::new(cfg);
            *guard = Arc::clone(&arc);
            arc
        };

        // Immediately release unused heavy ONNX models from RAM!
        if rvc_model_changed {
            state.voice.release_all();
        } else {
            state
                .voice
                .release_unused(new_arc.voice_enabled, &new_arc.voice_engine);
        }
        state.release_unused_vieneu(new_arc.voice_enabled, &new_arc.voice_engine);
        if touched_character_fields {
            sync_active_character_from_config(state, &new_arc);
        }
        crate::app::win32::trim_process_memory();

        let pub_cfg = new_arc.to_public();
        let _ = req.respond(json_response(
            200,
            serde_json::to_string(&pub_cfg).unwrap_or_else(|_| "{}".to_string()),
        ));
        return;
    }

    // Characters / Character Cards API (multi-character profiles, Live2D models, card import/export)
    if path == "/api/characters" && method == Method::Get {
        let (active_id, chars) = {
            let store = state.characters.read().unwrap();
            (store.active_id_or_first(), store.characters.clone())
        };
        let models = characters::scan_models(&state.app_root);
        let body = serde_json::json!({
            "ok": true,
            "active_id": active_id,
            "characters": chars,
            "models": models,
        });
        let _ = req.respond(json_response(200, body.to_string()));
        return;
    }

    if path == "/api/characters/models" && method == Method::Get {
        let models = characters::scan_models(&state.app_root);
        let _ = req.respond(json_response(
            200,
            serde_json::json!({"ok": true, "models": models}).to_string(),
        ));
        return;
    }

    if path == "/api/characters" && method == Method::Post {
        let body = read_body_string(&mut req);
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) else {
            let _ = req.respond(json_response(
                400,
                r#"{"ok":false,"error":"Invalid JSON"}"#.to_string(),
            ));
            return;
        };
        let activate_now = val
            .get("activate")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let input = match characters::parse_card_input(&val) {
            Ok(i) => i,
            Err(e) => {
                let _ = req.respond(json_response(
                    400,
                    serde_json::json!({"ok": false, "error": e}).to_string(),
                ));
                return;
            }
        };
        let created = {
            let mut store = match state.characters.write() {
                Ok(g) => g,
                Err(_) => {
                    let _ = req.respond(json_response(
                        500,
                        serde_json::json!({"ok": false, "error": "characters lock poisoned"}).to_string(),
                    ));
                    return;
                }
            };
            match store.create(&input) {
                Ok(c) => c,
                Err(e) => {
                    let _ = req.respond(json_response(
                        400,
                        serde_json::json!({"ok": false, "error": e}).to_string(),
                    ));
                    return;
                }
            }
        };
        if activate_now {
            if let Err(e) = activate_character_state(state, &created.id) {
                let _ = req.respond(json_response(
                    500,
                    serde_json::json!({"ok": false, "error": e}).to_string(),
                ));
                return;
            }
        }
        let (active_id, chars) = {
            let store = state.characters.read().unwrap();
            (store.active_id_or_first(), store.characters.clone())
        };
        let pub_cfg = state.config.read().unwrap().to_public();
        let body = serde_json::json!({
            "ok": true,
            "character": created,
            "active_id": active_id,
            "characters": chars,
            "config": pub_cfg,
        });
        let _ = req.respond(json_response(200, body.to_string()));
        return;
    }

    if path == "/api/characters/import" && method == Method::Post {
        let body = read_body_string(&mut req);
        let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) else {
            let _ = req.respond(json_response(
                400,
                serde_json::json!({"ok": false, "error": "Tệp thẻ nhân vật không hợp lệ."}).to_string(),
            ));
            return;
        };
        let input = match characters::parse_card_input(&val) {
            Ok(i) => i,
            Err(e) => {
                let _ = req.respond(json_response(
                    400,
                    serde_json::json!({"ok": false, "error": e}).to_string(),
                ));
                return;
            }
        };
        let created = match state.characters.write().unwrap().create(&input) {
            Ok(c) => c,
            Err(e) => {
                let _ = req.respond(json_response(
                    400,
                    serde_json::json!({"ok": false, "error": e}).to_string(),
                ));
                return;
            }
        };
        let (active_id, chars) = {
            let store = state.characters.read().unwrap();
            (store.active_id_or_first(), store.characters.clone())
        };
        let body = serde_json::json!({
            "ok": true,
            "character": created,
            "active_id": active_id,
            "characters": chars,
        });
        let _ = req.respond(json_response(200, body.to_string()));
        return;
    }

    if let Some(rest) = path.strip_prefix("/api/characters/") {
        let parts: Vec<&str> = rest.split('/').filter(|s| !s.is_empty()).collect();
        match (method.clone(), parts.as_slice()) {
            (Method::Post, [id, "activate"]) => {
                match activate_character_state(state, id) {
                    Ok((ch, cfg, chars)) => {
                        let body = serde_json::json!({
                            "ok": true,
                            "active_id": ch.id,
                            "character": ch,
                            "characters": chars,
                            "config": cfg.to_public(),
                        });
                        let _ = req.respond(json_response(200, body.to_string()));
                    }
                    Err(e) => {
                        let _ = req.respond(json_response(
                            400,
                            serde_json::json!({"ok": false, "error": e}).to_string(),
                        ));
                    }
                }
                return;
            }
            (Method::Get, [id, "export"]) => {
                let card = {
                    let store = state.characters.read().unwrap();
                    store.export_card(id)
                };
                match card {
                    Ok(v) => {
                        let _ = req.respond(json_response(200, v.to_string()));
                    }
                    Err(e) => {
                        let _ = req.respond(json_response(
                            404,
                            serde_json::json!({"ok": false, "error": e}).to_string(),
                        ));
                    }
                }
                return;
            }
            (Method::Post, [id]) | (Method::Put, [id]) => {
                let body = read_body_string(&mut req);
                let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) else {
                    let _ = req.respond(json_response(
                        400,
                        r#"{"ok":false,"error":"Invalid JSON"}"#.to_string(),
                    ));
                    return;
                };
                let input = match characters::parse_card_input(&val) {
                    Ok(i) => i,
                    Err(e) => {
                        let _ = req.respond(json_response(
                            400,
                            serde_json::json!({"ok": false, "error": e}).to_string(),
                        ));
                        return;
                    }
                };
                let updated = {
                    let mut store = match state.characters.write() {
                        Ok(g) => g,
                        Err(_) => {
                            let _ = req.respond(json_response(
                                500,
                                serde_json::json!({"ok": false, "error": "characters lock poisoned"}).to_string(),
                            ));
                            return;
                        }
                    };
                    match store.update(id, &input) {
                        Ok(c) => c,
                        Err(e) => {
                            let _ = req.respond(json_response(
                                400,
                                serde_json::json!({"ok": false, "error": e}).to_string(),
                            ));
                            return;
                        }
                    }
                };
                let is_active = updated.id == state.active_char_id();
                if is_active {
                    let mut guard = state.config.write().unwrap();
                    let mut cfg = (**guard).clone();
                    characters::apply_character_to_config(&mut cfg, &updated);
                    let _ = save_config(&cfg);
                    let arc = Arc::new(cfg);
                    *guard = Arc::clone(&arc);
                    drop(guard);
                    state
                        .voice
                        .release_unused(arc.voice_enabled, &arc.voice_engine);
                    state.release_unused_vieneu(arc.voice_enabled, &arc.voice_engine);
                }
                let (active_id, chars) = {
                    let store = state.characters.read().unwrap();
                    (store.active_id_or_first(), store.characters.clone())
                };
                let pub_cfg = state.config.read().unwrap().to_public();
                let body = serde_json::json!({
                    "ok": true,
                    "character": updated,
                    "active_id": active_id,
                    "characters": chars,
                    "config": pub_cfg,
                });
                let _ = req.respond(json_response(200, body.to_string()));
                return;
            }
            (Method::Delete, [id]) => {
                let result = {
                    let mut store = state.characters.write().unwrap();
                    store.delete(id)
                };
                match result {
                    Ok(()) => {
                        // Deleted cards must not leave orphaned chats/memories behind in SQLite.
                        let _ = state.db.purge_character(id);
                        let (active_id, chars) = {
                            let store = state.characters.read().unwrap();
                            (store.active_id_or_first(), store.characters.clone())
                        };
                        let body = serde_json::json!({
                            "ok": true,
                            "active_id": active_id,
                            "characters": chars,
                        });
                        let _ = req.respond(json_response(200, body.to_string()));
                    }
                    Err(e) => {
                        let _ = req.respond(json_response(
                            400,
                            serde_json::json!({"ok": false, "error": e}).to_string(),
                        ));
                    }
                }
                return;
            }
            _ => {}
        }
    }

    // History API (SQLite, scoped per active character)
    if path == "/api/history" && method == Method::Get {
        let char_id = state.active_char_id();
        match state.db.recent_messages(&char_id, 60) {
            Ok(msgs) => {
                let _ = req.respond(json_response(
                    200,
                    serde_json::to_string(&msgs).unwrap_or_else(|_| "[]".to_string()),
                ));
            }
            Err(e) => {
                let _ = req.respond(json_response(500, serde_json::json!({"error": e}).to_string()));
            }
        }
        return;
    }

    if path == "/api/history" && method == Method::Delete {
        let char_id = state.active_char_id();
        let _ = state.db.clear_messages(&char_id);
        let _ = req.respond(json_response(200, r#"{"ok":true}"#.to_string()));
        return;
    }

    // Memories API (SQLite, scoped per active character)
    if path == "/api/memories" && method == Method::Get {
        let char_id = state.active_char_id();
        let items = state.db.list_memories(&char_id, 100).unwrap_or_default();
        let _ = req.respond(json_response(
            200,
            serde_json::to_string(&items).unwrap_or_else(|_| "[]".to_string()),
        ));
        return;
    }

    if path == "/api/memories" && method == Method::Post {
        let body = read_body_string(&mut req);
        if let Ok(mreq) = serde_json::from_str::<AddMemoryReq>(&body) {
            let char_id = state.active_char_id();
            match state
                .db
                .add_memory(&char_id, &mreq.content, mreq.importance.unwrap_or(2))
            {
                Ok(item) => {
                    let _ = req.respond(json_response(
                        200,
                        serde_json::json!({"ok": true, "item": item}).to_string(),
                    ));
                }
                Err(e) => {
                    let _ = req.respond(json_response(500, serde_json::json!({"error": e}).to_string()));
                }
            }
        } else {
            let _ = req.respond(json_response(400, r#"{"error":"Invalid JSON"}"#.to_string()));
        }
        return;
    }

    if let Some(id_str) = path.strip_prefix("/api/memories/") {
        if method == Method::Delete {
            if let Ok(id) = id_str.parse::<i64>() {
                let _ = state.db.delete_memory(id);
                let _ = req.respond(json_response(200, r#"{"ok":true}"#.to_string()));
                return;
            }
        }
    }

    // Screenshot API (modeled after N.E.K.O: full-frame preview -> region selection -> JPEG 720p)
    if path == "/api/screenshot/available" && method == Method::Get {
        let save_local = state.config.read().unwrap().screenshot_save_local;
        let dir = screenshot::screenshots_dir();
        let _ = req.respond(json_response(
            200,
            serde_json::json!({
                "ok": true,
                "available": true,
                "save_local": save_local,
                "save_dir": dir.to_string_lossy(),
            })
            .to_string(),
        ));
        return;
    }

    if path == "/api/screenshot/start" && method == Method::Post {
        if !is_local_origin(&req) {
            let _ = req.respond(json_response(
                403,
                serde_json::json!({"ok": false, "error": "Chỉ cho phép gọi từ ứng dụng Sparkle cục bộ"}).to_string(),
            ));
            return;
        }
        // Hide the transparent WebView window first so Sparkle herself is not baked into the capture.
        let _ = state.proxy.send_event(UserEvent::HideForScreenshot);
        std::thread::sleep(Duration::from_millis(180));
        let captured = screenshot::capture_work_area();
        let _ = state.proxy.send_event(UserEvent::ShowForScreenshot);

        match captured {
            Ok(frame) => {
                let width = frame.width;
                let height = frame.height;
                match screenshot::encode_preview_data_url(&frame) {
                    Ok(preview) => {
                        screenshot::store_frame(frame);
                        let _ = req.respond(json_response(
                            200,
                            serde_json::json!({
                                "ok": true,
                                "data_url": preview,
                                "width": width,
                                "height": height,
                            })
                            .to_string(),
                        ));
                    }
                    Err(err) => {
                        screenshot::clear_frame();
                        let _ = req.respond(json_response(
                            500,
                            serde_json::json!({"ok": false, "error": err}).to_string(),
                        ));
                    }
                }
            }
            Err(err) => {
                screenshot::clear_frame();
                let _ = req.respond(json_response(
                    500,
                    serde_json::json!({"ok": false, "error": err}).to_string(),
                ));
            }
        }
        return;
    }

    if path == "/api/screenshot/commit" && method == Method::Post {
        if !is_local_origin(&req) {
            let _ = req.respond(json_response(
                403,
                serde_json::json!({"ok": false, "error": "Chỉ cho phép gọi từ ứng dụng Sparkle cục bộ"}).to_string(),
            ));
            return;
        }
        let body = read_body_string(&mut req);
        let Ok(crop_req) = serde_json::from_str::<ScreenshotCropReq>(&body) else {
            let _ = req.respond(json_response(
                400,
                serde_json::json!({"ok": false, "error": "Vùng chụp không hợp lệ"}).to_string(),
            ));
            return;
        };
        let Some(frame) = screenshot::take_frame() else {
            let _ = req.respond(json_response(
                409,
                serde_json::json!({"ok": false, "error": "Phiên chụp màn hình đã hết hạn, hãy chụp lại"}).to_string(),
            ));
            return;
        };
        let save_local = state.config.read().unwrap().screenshot_save_local;
        match screenshot::commit_crop(
            frame,
            crop_req.x,
            crop_req.y,
            crop_req.width,
            crop_req.height,
            save_local,
        ) {
            Ok((data_url, saved_path, width, height)) => {
                let _ = req.respond(json_response(
                    200,
                    serde_json::json!({
                        "ok": true,
                        "data_url": data_url,
                        "saved_path": saved_path,
                        "width": width,
                        "height": height,
                    })
                    .to_string(),
                ));
            }
            Err(err) => {
                let _ = req.respond(json_response(
                    500,
                    serde_json::json!({"ok": false, "error": err}).to_string(),
                ));
            }
        }
        return;
    }

    if path == "/api/screenshot/cancel" && method == Method::Post {
        screenshot::clear_frame();
        let _ = req.respond(json_response(200, r#"{"ok":true}"#.to_string()));
        return;
    }

    // Chat LLM API
    if path == "/api/chat" && method == Method::Post {
        let _ai_guard = AiOpGuard::acquire(state);
        let body = read_body_string(&mut req);
        let Ok(creq) = serde_json::from_str::<ChatReq>(&body) else {
            let _ = req.respond(json_response(400, r#"{"error":"Invalid JSON"}"#.to_string()));
            return;
        };
        let images: Vec<String> = creq
            .images
            .unwrap_or_default()
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| s.starts_with("data:image/") && s.len() <= 4_000_000)
            .take(4)
            .collect();
        let mut user_msg = creq.message.trim().to_string();
        if user_msg.is_empty() && images.is_empty() {
            let _ = req.respond(json_response(400, r#"{"error":"Tin nhắn trống"}"#.to_string()));
            return;
        }
        if user_msg.is_empty() {
            user_msg = "Cậu xem ảnh chụp màn hình này giúp mình nhé!".to_string();
        }

        let char_id = state.active_char_id();
        let history = state.db.recent_messages(&char_id, 24).unwrap_or_default();
        let memories = state.db.list_memories(&char_id, 30).unwrap_or_default();
        let cfg_snap = state.effective_config();

        let db_user_text = if images.is_empty() {
            user_msg.clone()
        } else {
            format!("[Ảnh chụp màn hình] {user_msg}")
        };
        let _ = state.db.add_message(&char_id, "user", &db_user_text, "");

        match llm::generate_reply(&cfg_snap, &history, &memories, &user_msg, &images) {
            Ok(reply) => {
                let mut saved_mems = Vec::new();
                for m in &reply.new_memories {
                    if let Ok(Some(item)) = state.db.add_memory(&char_id, m, 2) {
                        saved_mems.push(item);
                    }
                }
                let saved_msg = state
                    .db
                    .add_message(&char_id, "assistant", &reply.text, &reply.expression)
                    .ok();
                let resp_json = serde_json::json!({
                    "ok": true,
                    "reply": reply.text,
                    "speech_text": reply.speech_text,
                    "expression": reply.expression,
                    "emotion": reply.emotion,
                    "style": reply.style,
                    "character_id": char_id,
                    "character_name": cfg_snap.character_name,
                    "saved_memories": saved_mems,
                    "message": saved_msg,
                });
                let _ = req.respond(json_response(200, resp_json.to_string()));
            }
            Err(err) => {
                let _ = req.respond(json_response(502, serde_json::json!({"ok": false, "error": err}).to_string()));
            }
        }
        return;
    }

    // Background ASR warmup endpoint (triggered right when user clicks Mic so 0 MB at idle + 0ms wait after speaking!)
    if path == "/api/stt/warmup" && method == Method::Post {
        let _ai_guard = AiOpGuard::acquire(state);
        let ok = state.get_or_load_asr().is_ok();
        let _ = req.respond(json_response(200, serde_json::json!({"ok": ok}).to_string()));
        return;
    }

    // Pure-Rust Offline Vietnamese Speech-to-Text (lazy-loaded on first Mic usage)
    if path == "/api/stt" && method == Method::Post {
        let _ai_guard = AiOpGuard::acquire(state);
        let mut wav_bytes = Vec::with_capacity(64 * 1024);
        let _ = req.as_reader().read_to_end(&mut wav_bytes);
        let engine = match state.get_or_load_asr() {
            Ok(e) => e,
            Err(err) => {
                let _ = req.respond(json_response(
                    503,
                    serde_json::json!({"ok": false, "error": err}).to_string(),
                ));
                return;
            }
        };
        match engine.transcribe_wav(&wav_bytes) {
            Ok(text) => {
                let _ = req.respond(json_response(
                    200,
                    serde_json::json!({"ok": true, "text": text}).to_string(),
                ));
            }
            Err(e) => {
                let _ = req.respond(json_response(
                    500,
                    serde_json::json!({"ok": false, "error": e}).to_string(),
                ));
            }
        }
        return;
    }

    // 100% Pure-Rust TTS API: VieNeu v3 Turbo INT8 Mai Anh (48kHz), VieNeu Mai Anh -> Sparkle RVC (40kHz), and Piper -> Sparkle RVC (40kHz)
    if path == "/api/tts" && method == Method::Post {
        let _ai_guard = AiOpGuard::acquire(state);
        let body = read_body_string(&mut req);
        let Ok(treq) = serde_json::from_str::<TtsReq>(&body) else {
            let _ = req.respond(json_response(400, r#"{"error":"Invalid JSON"}"#.to_string()));
            return;
        };
        let cfg_snap = state.effective_config();

        if cfg_snap.voice_engine == "vieneu_maianh" {
            match state
                .get_or_load_vieneu()
                .and_then(|eng| eng.synthesize_48k_wav(&treq.text, &cfg_snap.vieneu_voice))
            {
                Ok(wav) => {
                    state.mark_speech_started(wav.len(), 48_000);
                    let mut resp = Response::from_data(wav).with_status_code(StatusCode(200));
                    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], &b"audio/wav"[..]) {
                        resp.add_header(h);
                    }
                    let _ = req.respond(resp);
                    return;
                }
                Err(e) => {
                    let _ = req.respond(json_response(500, serde_json::json!({"error": e}).to_string()));
                    return;
                }
            }
        }

        let env = match state.get_ort_env() {
            Ok(e) => e,
            Err(err) => {
                let _ = req.respond(json_response(503, serde_json::json!({"error": err}).to_string()));
                return;
            }
        };

        if cfg_snap.voice_engine == "vieneu_maianh_rvc" {
            match state
                .get_or_load_vieneu()
                .and_then(|eng| eng.synthesize_16k_segments(&treq.text, &cfg_snap.vieneu_voice))
                .and_then(|segs| state.voice.convert_segments_to_sparkle_wav(env, &segs, &cfg_snap))
            {
                Ok(wav_bytes) => {
                    state.mark_speech_started(wav_bytes.len(), 40_000);
                    let mut resp = Response::from_data(wav_bytes).with_status_code(StatusCode(200));
                    if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], &b"audio/wav"[..]) {
                        resp.add_header(h);
                    }
                    let _ = req.respond(resp);
                    return;
                }
                Err(e) => {
                    let _ = req.respond(json_response(500, serde_json::json!({"error": e}).to_string()));
                    return;
                }
            }
        }

        match state.voice.synthesize_piper_rvc_wav(env, &treq.text, &cfg_snap) {
            Ok(wav_bytes) => {
                state.mark_speech_started(wav_bytes.len(), 40_000);
                let mut resp = Response::from_data(wav_bytes).with_status_code(StatusCode(200));
                if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], &b"audio/wav"[..]) {
                    resp.add_header(h);
                }
                let _ = req.respond(resp);
            }
            Err(e) => {
                let _ = req.respond(json_response(500, serde_json::json!({"error": e}).to_string()));
            }
        }
        return;
    }

    // Zero-copy streamed static file serving (only vendor JS libs & binary media assets use long max-age;
    // Live2D models, textures, expressions & web UI always revalidate so updated .moc3/.exp3 load immediately!)
    let (file_path, is_immutable_asset) = if path == "/" || path == "/index.html" {
        (Some(state.app_root.join("assets").join("web").join("index.html")), false)
    } else if let Some(rel) = path.strip_prefix("/assets/web/") {
        (safe_join(&state.app_root.join("assets").join("web"), rel), false)
    } else if let Some(rel) = path.strip_prefix("/assets/live2d/") {
        (safe_join(&state.app_root.join("assets").join("live2d"), rel), false)
    } else if let Some(rel) = path.strip_prefix("/assets/") {
        (safe_join(&state.app_root.join("assets"), rel), true)
    } else {
        (safe_join(&state.app_root.join("assets").join("web"), path), false)
    };

    if let Some(fp) = file_path {
        if let Ok(file) = File::open(&fp) {
            if file.metadata().map(|m| m.is_file()).unwrap_or(false) {
                let mime = content_type_for(&fp);
                let mut resp = Response::from_file(file).with_status_code(StatusCode(200));
                if let Ok(h) = Header::from_bytes(&b"Content-Type"[..], mime.as_bytes()) {
                    resp.add_header(h);
                }
                let cache_hdr: &[u8] = if is_immutable_asset {
                    b"public, max-age=86400"
                } else {
                    b"no-cache"
                };
                if let Ok(h) = Header::from_bytes(&b"Cache-Control"[..], cache_hdr) {
                    resp.add_header(h);
                }
                let _ = req.respond(resp);
                return;
            }
        }
    }

    let _ = req.respond(Response::from_string("Not Found").with_status_code(StatusCode(404)));
}

/// Spawns a bounded 4-thread worker pool (replaces unbounded thread-per-request OS thread churn).
pub fn spawn_server(port: u16, state: Arc<AppState>) -> Result<u16, String> {
    let server = Server::http(("127.0.0.1", port))
        .or_else(|_| Server::http(("127.0.0.1", 0)))
        .map_err(|e| format!("Failed to bind local HTTP server: {e}"))?;
    let actual_port = server.server_addr().to_ip().map(|a| a.port()).unwrap_or(port);
    let server = Arc::new(server);

    for idx in 0..4 {
        let srv = Arc::clone(&server);
        let st = Arc::clone(&state);
        let _ = std::thread::Builder::new()
            .name(format!("sparkle-http-{idx}"))
            .spawn(move || {
                while let Ok(req) = srv.recv() {
                    handle_request(req, &st);
                }
            });
    }

    Ok(actual_port)
}
