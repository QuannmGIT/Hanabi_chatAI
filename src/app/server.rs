use crate::ai::llm;
use crate::app::screenshot;
use crate::data::characters::{self, CharacterStore};
use crate::data::config::{
    normalize_voice_id, save_config, valid_vieneu_backend, AppConfig, NEW_TTS_ENGINE,
};
use crate::data::db::MemoryDb;
use crate::voice::asr_vi::VietnameseAsrEngine;
use crate::voice::sparkle_rvc::{emotion_for_preset, extract_exp_tag, SparkleRvcSidecar};
use crate::voice::tts_rvc::SparkleVoiceEngine;
use crate::voice::voice_cache;
use crate::voice::vieneu_rust::{
    builtin_clone_spec, f32_to_pcm16_le, VieNeuRustTTSProvider, ALT_CLONE_ID, DEFAULT_CLONE_ID,
    DEFAULT_CLONE_NAME, LEGACY_CLONE_ID, LEGACY_CLONE_REF,
};
use crate::UserEvent;
use base64::Engine as _;
use ort::environment::Environment;
use serde::Deserialize;
use std::fs::File;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::sync_channel;
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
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
    pub vieneu: Arc<VieNeuRustTTSProvider>,
    pub sparkle_rvc: Arc<SparkleRvcSidecar>,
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
        self.vieneu.is_available()
    }

    pub fn is_vieneu_loaded(&self) -> bool {
        self.vieneu.is_model_loaded()
    }

    /// Stops the VieNeu-Rust sidecar (and its Windows Job Object) when voice is disabled
    /// or another TTS engine is selected, so no orphan `vieneu.exe` stays alive.
    pub fn release_unused_vieneu(&self, voice_enabled: bool, voice_engine: &str) {
        if !voice_enabled || voice_engine != NEW_TTS_ENGINE {
            self.vieneu.shutdown();
        }
    }

    pub fn release_unused_sparkle_rvc(
        &self,
        voice_enabled: bool,
        voice_engine: &str,
        rvc_enabled: bool,
    ) {
        self.sparkle_rvc
            .release_unused(voice_enabled, voice_engine, rvc_enabled);
    }

    pub fn shutdown_vieneu(&self) {
        self.vieneu.shutdown();
        self.sparkle_rvc.shutdown();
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
            || self.sparkle_rvc.is_model_loaded()
            || self.voice.is_any_loaded()
            || self.is_asr_loaded()
            || llm::is_agent_loaded()
    }

    /// Drops ALL AI models (VieNeu-Rust model via `/v1/models/unload`, legacy RVC/ASR ONNX,
    /// DeepSeek TLS pool), shrinks SQLite cache, and compacts Win32 heaps + Working Set so
    /// only Live2D Sparkle stays in RAM! The tiny VieNeu-Rust HTTP server stays warm (~30 MB).
    pub fn unload_all_ai(&self) -> bool {
        if self.ai_active_ops.load(Ordering::Acquire) > 0 {
            return false;
        }
        let mut released_any = false;
        if self.vieneu.is_running() && self.vieneu.unload_model() {
            released_any = true;
        }
        if self.sparkle_rvc.is_running() {
            // Stops the RVC sidecar so its CUDA context + weights are fully released;
            // it is respawned lazily on the next Sparkle utterance.
            self.sparkle_rvc.shutdown();
            released_any = true;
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

    /// Streaming variant: duration is unknown until synthesis finishes, so use a safe
    /// estimate from the script length; the frontend clears it via `/api/ai/speech-ended`.
    pub fn mark_stream_speech_started(&self, text_chars: usize) {
        let now = now_ms();
        let est_dur_ms = (text_chars as u64).clamp(1, 4000).saturating_mul(90) + 2500;
        self.speech_end_est_ms
            .store(now.saturating_add(est_dur_ms + 4000), Ordering::Release);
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
        // A managed RVC sidecar may have already dropped its own model after
        // `idle_unload_seconds` while the process (and its CUDA context) is still
        // alive; keep the watchdog armed so the whole sidecar is still shut down
        // once `ai_unload_seconds` of inactivity has elapsed.
        if !self.is_any_ai_loaded() && !self.sparkle_rvc.is_running() {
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
    #[serde(default)]
    emotion: Option<String>,
}

#[derive(Debug, Deserialize)]
struct VieNeuTestReq {
    text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct VoiceCacheLookupReq {
    text: String,
    emotion: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SparkleRvcTestReq {
    text: Option<String>,
    emotion: Option<String>,
    f0_up_key: Option<f32>,
    index_rate: Option<f32>,
    protect: Option<f32>,
}

#[derive(Debug, Deserialize)]
struct CloneVoiceReq {
    id: Option<String>,
    name: Option<String>,
    ref_path: Option<String>,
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
    // VieNeu-TTS-Rust engine settings
    vieneu_rust_backend: Option<String>,
    vieneu_rust_voice: Option<String>,
    vieneu_rust_speed: Option<f32>,
    vieneu_rust_temperature: Option<f32>,
    vieneu_rust_top_k: Option<u32>,
    vieneu_rust_top_p: Option<f32>,
    vieneu_rust_repetition_penalty: Option<f32>,
    vieneu_rust_streaming: Option<bool>,
    vieneu_rust_port: Option<u16>,
    vieneu_clone_enabled: Option<bool>,
    vieneu_clone_voice_id: Option<String>,
    vieneu_clone_ref_path: Option<String>,
    // Sparkle RVC v2 sidecar settings
    sparkle_rvc_enabled: Option<bool>,
    sparkle_rvc_f0_up_key: Option<f32>,
    sparkle_rvc_index_rate: Option<f32>,
    sparkle_rvc_protect: Option<f32>,
    sparkle_rvc_port: Option<u16>,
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

/// Keeps only printable ASCII for HTTP header values (HTTP headers cannot carry UTF-8 here).
fn sanitize_header_ascii(s: &str) -> String {
    s.chars()
        .map(|c| {
            if c.is_ascii_graphic() || c == ' ' {
                c
            } else {
                ' '
            }
        })
        .collect::<String>()
        .trim()
        .chars()
        .take(240)
        .collect()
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
    state.release_unused_sparkle_rvc(
        new_cfg.voice_enabled,
        &new_cfg.voice_engine,
        new_cfg.sparkle_rvc_enabled,
    );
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
    if cfg.voice_engine == NEW_TTS_ENGINE && ch.voice_engine != cfg.voice_engine {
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
        let vieneu_status = state.vieneu.status(&cfg);
        let vieneu_loaded = vieneu_status.model_loaded;
        let rvc_loaded = state.voice.is_rvc_loaded();
        let sparkle_rvc_status = state.sparkle_rvc.status();
        let voice_ready = match cfg.voice_engine.as_str() {
            NEW_TTS_ENGINE => vieneu_ready,
            _ => true,
        };
        let body = serde_json::json!({
            "ok": true,
            "app": "sparkle-rust-standalone",
            "runtime": "100%-pure-rust-vieneu-http-auto-unload",
            "voice_ready": voice_ready,
            "voice_status": if voice_ready { "ready" } else { "missing_assets" },
            "voice_engine": &cfg.voice_engine,
            "vieneu_voice": &cfg.vieneu_voice,
            "rvc_voice_id": &cfg.rvc_voice_id,
            "character_name": &cfg.character_name,
            "active_character_id": state.active_char_id(),
            "vieneu_ready": vieneu_ready,
            "vieneu_loaded": vieneu_loaded,
            "vieneu_rust_backend": &cfg.vieneu_rust_backend,
            "vieneu_rust_voice": &cfg.vieneu_rust_voice,
            "vieneu_streaming": cfg.vieneu_rust_streaming,
            "vieneu_status": vieneu_status,
            "rvc_loaded": rvc_loaded,
            "sparkle_rvc_enabled": cfg.sparkle_rvc_enabled,
            "sparkle_rvc_ready": state.sparkle_rvc.is_available(),
            "sparkle_rvc_loaded": sparkle_rvc_status.model_loaded,
            "sparkle_rvc_status": sparkle_rvc_status,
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
        let prev_vieneu_backend = state.config.read().unwrap().vieneu_rust_backend.clone();
        let prev_vieneu_port = state.config.read().unwrap().vieneu_rust_port;
        let prev_sparkle_rvc_port = state.config.read().unwrap().sparkle_rvc_port;
        let touched_character_fields = patch.character_name.is_some()
            || patch.system_prompt.is_some()
            || patch.voice_engine.is_some()
            || patch.vieneu_voice.is_some()
            || patch.vieneu_rust_backend.is_some()
            || patch.vieneu_rust_port.is_some();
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
                let v = v.trim();
                // Legacy engine ids (vieneu_maianh / vieneu_maianh_rvc / piper_rvc) and loose
                // "vieneu*" aliases all converge onto the single VieNeu-TTS-Rust engine.
                if v == NEW_TTS_ENGINE || v.starts_with("vieneu") || v == "piper_rvc" {
                    cfg.voice_engine = NEW_TTS_ENGINE.to_string();
                }
            }
            if let Some(v) = patch.vieneu_clone_voice_id {
                let mut v = v.trim();
                if v.eq_ignore_ascii_case(LEGACY_CLONE_ID) {
                    v = DEFAULT_CLONE_ID;
                }
                if !v.is_empty()
                    && v.len() <= 64
                    && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
                {
                    cfg.vieneu_clone_voice_id = v.to_string();
                }
            }
            if let Some(v) = patch.vieneu_clone_ref_path {
                let mut v = v.trim();
                if v == LEGACY_CLONE_REF {
                    v = crate::voice::vieneu_rust::DEFAULT_CLONE_REF;
                }
                if !v.is_empty() && v.len() <= 512 {
                    cfg.vieneu_clone_ref_path = v.to_string();
                }
            }
            if let Some(v) = patch.vieneu_clone_enabled {
                cfg.vieneu_clone_enabled = v;
                let is_clone_voice = cfg.vieneu_voice == cfg.vieneu_clone_voice_id
                    || builtin_clone_spec(&cfg.vieneu_voice).is_some()
                    || cfg.vieneu_voice.eq_ignore_ascii_case(LEGACY_CLONE_ID);
                if !v && is_clone_voice {
                    cfg.vieneu_voice = "mai_anh".to_string();
                }
            }
            if let Some(v) = patch.vieneu_voice.or(patch.vieneu_rust_voice) {
                let v = v.trim();
                // Persisted display names ("Mai Anh", "Trúc Ly"…) map to v0.2.0 ids; values
                // already in id form ("mai_anh", "sparkle_clone") stay untouched.
                if !v.is_empty() && !v.starts_with("Sparkle") {
                    let clone_id = cfg.vieneu_clone_voice_id.clone();
                    let normalized = normalize_voice_id(v, &clone_id);
                    if cfg.vieneu_clone_enabled && normalized == clone_id {
                        cfg.vieneu_voice = clone_id;
                    } else if normalized == clone_id {
                        cfg.vieneu_voice = "mai_anh".to_string();
                    } else {
                        cfg.vieneu_voice = normalized;
                    }
                }
            }
            // Keep both voice fields in lock-step: the UI/history use `vieneu_voice`,
            // while the VieNeu-Rust provider reads `vieneu_rust_voice`.
            cfg.vieneu_rust_voice = cfg.vieneu_voice.clone();
            if let Some(v) = patch.vieneu_rust_backend {
                let v = v.trim();
                if valid_vieneu_backend(v) {
                    cfg.vieneu_rust_backend = v.to_string();
                }
            }
            if let Some(v) = patch.vieneu_rust_speed {
                cfg.vieneu_rust_speed = v.clamp(0.5, 2.0);
            }
            if let Some(v) = patch.vieneu_rust_temperature {
                cfg.vieneu_rust_temperature = v.clamp(0.1, 1.5);
            }
            if let Some(v) = patch.vieneu_rust_top_k {
                cfg.vieneu_rust_top_k = v.min(100);
            }
            if let Some(v) = patch.vieneu_rust_top_p {
                cfg.vieneu_rust_top_p = v.clamp(0.1, 1.0);
            }
            if let Some(v) = patch.vieneu_rust_repetition_penalty {
                cfg.vieneu_rust_repetition_penalty = v.clamp(1.0, 2.0);
            }
            if let Some(v) = patch.vieneu_rust_streaming {
                cfg.vieneu_rust_streaming = v;
            }
            if let Some(v) = patch.vieneu_rust_port {
                if v >= 1024 {
                    cfg.vieneu_rust_port = v;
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
            if let Some(v) = patch.sparkle_rvc_enabled {
                cfg.sparkle_rvc_enabled = v;
            }
            if let Some(v) = patch.sparkle_rvc_f0_up_key {
                cfg.sparkle_rvc_f0_up_key = (v.round() as i32).clamp(-2, 0);
            }
            if let Some(v) = patch.sparkle_rvc_index_rate {
                cfg.sparkle_rvc_index_rate = v.clamp(0.0, 1.0);
            }
            if let Some(v) = patch.sparkle_rvc_protect {
                cfg.sparkle_rvc_protect = v.clamp(0.0, 0.5);
            }
            if let Some(v) = patch.sparkle_rvc_port {
                if v >= 1024 {
                    cfg.sparkle_rvc_port = v;
                }
            }
            let _ = save_config(&cfg);
            let arc = Arc::new(cfg);
            *guard = Arc::clone(&arc);
            arc
        };

        // Backend or port changed → stop the current sidecar now; it respawns lazily on next TTS.
        if new_arc.vieneu_rust_backend != prev_vieneu_backend
            || new_arc.vieneu_rust_port != prev_vieneu_port
        {
            state.vieneu.shutdown();
        }
        // RVC sidecar binds VIENEU_BASE_URL at spawn: restart it when the upstream port changes.
        if new_arc.sparkle_rvc_port != prev_sparkle_rvc_port
            || new_arc.vieneu_rust_port != prev_vieneu_port
        {
            state.sparkle_rvc.shutdown();
        }
        state.release_unused_sparkle_rvc(
            new_arc.voice_enabled,
            &new_arc.voice_engine,
            new_arc.sparkle_rvc_enabled,
        );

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
                    state.release_unused_sparkle_rvc(
                        arc.voice_enabled,
                        &arc.voice_engine,
                        arc.sparkle_rvc_enabled,
                    );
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

    // --- VieNeu-TTS-Rust v0.2.0 engine endpoints -------------------------------------------
    if path == "/api/vieneu/status" && method == Method::Get {
        let cfg = state.effective_config();
        let status = state.vieneu.status(&cfg);
        let _ = req.respond(json_response(
            200,
            serde_json::json!({ "ok": true, "status": status }).to_string(),
        ));
        return;
    }

    if path == "/api/vieneu/voices" && method == Method::Get {
        let cfg = state.effective_config();
        let voices = state.vieneu.list_voices(&cfg);
        let _ = req.respond(json_response(200, voices.to_string()));
        return;
    }

    if path == "/api/vieneu/unload" && method == Method::Post {
        let was_loaded = state.vieneu.is_model_loaded();
        let rvc_was_loaded = state.sparkle_rvc.is_model_loaded();
        let unloaded = state.vieneu.unload_model();
        if rvc_was_loaded || state.sparkle_rvc.is_running() {
            state.sparkle_rvc.shutdown();
        }
        let _ = req.respond(json_response(
            200,
            serde_json::json!({
                "ok": true,
                "was_loaded": was_loaded || rvc_was_loaded,
                "unloaded": unloaded || rvc_was_loaded,
                "model_loaded": state.vieneu.is_model_loaded() || state.sparkle_rvc.is_model_loaded(),
                "sparkle_rvc_loaded": state.sparkle_rvc.is_model_loaded()
            })
            .to_string(),
        ));
        return;
    }

    // --- Sparkle RVC v2 sidecar endpoints (sparkle-rvc-rust.exe) ---------------------------
    if path == "/api/sparkle-rvc/status" && method == Method::Get {
        let cfg = state.effective_config();
        let status = state.sparkle_rvc.status();
        let _ = req.respond(json_response(
            200,
            serde_json::json!({
                "ok": true,
                "enabled": cfg.sparkle_rvc_enabled,
                "port": cfg.sparkle_rvc_port,
                "status": status
            })
            .to_string(),
        ));
        return;
    }

    // "Test giọng Sparkle": full VieNeu-TTS-Rust -> sparkle-rvc-rust pipeline with the
    // current slider values as absolute f0/index/protect overrides + chosen emotion preset.
    if (path == "/api/sparkle-rvc/test" || path == "/api/sparkle/test") && method == Method::Post {
        let _ai_guard = AiOpGuard::acquire(state);
        let body = read_body_string(&mut req);
        let test_req: SparkleRvcTestReq =
            serde_json::from_str(&body).unwrap_or(SparkleRvcTestReq {
                text: None,
                emotion: None,
                f0_up_key: None,
                index_rate: None,
                protect: None,
            });
        let cfg_snap = state.effective_config();
        if !state.sparkle_rvc.is_available() {
            let _ = req.respond(json_response(
                503,
                serde_json::json!({
                    "ok": false,
                    "error": format!(
                        "Không tìm thấy sparkle-rvc-rust.exe hoặc bộ mô hình trong {}",
                        state.sparkle_rvc.pack_dir().display()
                    )
                })
                .to_string(),
            ));
            return;
        }
        let text = test_req
            .text
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| {
                "Hừm, cậu đoán xem mình đang giấu gì trong tay nhỉ? Thử đi, biết đâu trúng thưởng đó!"
                    .to_string()
            });
        let test_exp_tag = extract_exp_tag(&text);
        let emotion = emotion_for_preset(
            test_req
                .emotion
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or(test_exp_tag.as_deref()),
        );
        let f0 = test_req
            .f0_up_key
            .map(|v| v.round() as i32)
            .unwrap_or(cfg_snap.sparkle_rvc_f0_up_key)
            .clamp(-2, 0);
        let index_rate = test_req
            .index_rate
            .unwrap_or(cfg_snap.sparkle_rvc_index_rate)
            .clamp(0.0, 1.0);
        let protect = test_req
            .protect
            .unwrap_or(cfg_snap.sparkle_rvc_protect)
            .clamp(0.0, 0.5);
        let ve_port = match state.vieneu.ensure_server(&cfg_snap) {
            Ok(p) => p,
            Err(err) => {
                let _ = req.respond(json_response(
                    503,
                    serde_json::json!({ "ok": false, "error": err }).to_string(),
                ));
                return;
            }
        };
        match state.sparkle_rvc.synthesize(
            &cfg_snap,
            ve_port,
            &text,
            Some(&emotion),
            Some((f0, index_rate, protect)),
        ) {
            Ok(res) => {
                let samples = res.wav.len().saturating_sub(44) / 2;
                let duration_ms = if res.sample_rate > 0 {
                    (samples as u64).saturating_mul(1000) / res.sample_rate as u64
                } else {
                    0
                };
                let wav_b64 = base64::engine::general_purpose::STANDARD.encode(&res.wav);
                let _ = req.respond(json_response(
                    200,
                    serde_json::json!({
                        "ok": true,
                        "text": text,
                        "emotion": emotion,
                        "voice": res.voice,
                        "backend": format!("Sparkle RVC v2 Pure-Rust ({})", res.device),
                        "device": res.device,
                        "sample_rate": res.sample_rate,
                        "samples": samples,
                        "duration_ms": duration_ms,
                        "vieneu_ms": res.vieneu_ms,
                        "rvc_ms": res.rvc_ms,
                        "total_ms": res.total_ms,
                        "cold_start_ms": res.vieneu_ms.saturating_add(res.rvc_ms),
                        "ttfa_ms": res.total_ms,
                        "rvc_applied": res.rvc_applied,
                        "fallback_reason": res.fallback_reason,
                        "f0_up_key": f0,
                        "index_rate": index_rate,
                        "protect": protect,
                        "wav_base64": wav_b64
                    })
                    .to_string(),
                ));
            }
            Err(err) => {
                let _ = req.respond(json_response(
                    500,
                    serde_json::json!({ "ok": false, "error": err }).to_string(),
                ));
            }
        }
        return;
    }

    // Quick verification action ("Test giọng VieNeu-Rust"): cold start + streaming TTFA +
    // 48 kHz clarity + lip-sync-friendly WAV returned as base64 for immediate playback.
    if path == "/api/vieneu/test" && method == Method::Post {
        let _ai_guard = AiOpGuard::acquire(state);
        let body = read_body_string(&mut req);
        let test_req: VieNeuTestReq = serde_json::from_str(&body).unwrap_or(VieNeuTestReq { text: None });
        let cfg_snap = state.effective_config();
        let text = test_req
            .text
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| {
                "Xin chào, mình là Sparkle. Giọng VieNeu-Rust đã sẵn sàng!".to_string()
            });
        let prep_start = Instant::now();
        let prep = match state.vieneu.prepare(&cfg_snap) {
            Ok(p) => p,
            Err(err) => {
                let _ = req.respond(json_response(
                    503,
                    serde_json::json!({ "ok": false, "error": err }).to_string(),
                ));
                return;
            }
        };
        let cold_start_ms = prep_start.elapsed().as_millis() as u64;
        let syn_start = Instant::now();
        match state.vieneu.synthesize_batch_prepared(&prep, &text, &cfg_snap) {
            Ok(batch) => {
                let total_ms = syn_start.elapsed().as_millis() as u64;
                let duration_ms = if batch.sample_rate > 0 {
                    (batch.samples as u64).saturating_mul(1000) / (batch.sample_rate as u64)
                } else {
                    0
                };
                let wav_b64 = base64::engine::general_purpose::STANDARD.encode(&batch.wav);
                let _ = req.respond(json_response(
                    200,
                    serde_json::json!({
                        "ok": true,
                        "text": text,
                        "voice": batch.voice,
                        "backend": batch.backend,
                        "sample_rate": batch.sample_rate,
                        "samples": batch.samples,
                        "duration_ms": duration_ms,
                        "cold_start_ms": cold_start_ms,
                        "ttfa_ms": batch.ttfa_ms,
                        "total_ms": total_ms,
                        "used_streaming": batch.used_streaming,
                        "clone_fallback": prep.clone_fallback,
                        "wav_base64": wav_b64
                    })
                    .to_string(),
                ));
            }
            Err(err) => {
                let _ = req.respond(json_response(
                    500,
                    serde_json::json!({ "ok": false, "error": err }).to_string(),
                ));
            }
        }
        return;
    }

    // Enroll/re-enroll a zero-shot clone voice from a reference WAV (default: Sparkle sample).
    if path == "/api/vieneu/clone" && method == Method::Post {
        let _ai_guard = AiOpGuard::acquire(state);
        let body = read_body_string(&mut req);
        let creq: CloneVoiceReq =
            serde_json::from_str(&body).unwrap_or(CloneVoiceReq { id: None, name: None, ref_path: None });
        let cfg_snap = state.effective_config();
        let id = creq
            .id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .map(|s| if s.eq_ignore_ascii_case(LEGACY_CLONE_ID) { DEFAULT_CLONE_ID.to_string() } else { s })
            .unwrap_or_else(|| {
                let cid = cfg_snap.vieneu_clone_voice_id.trim();
                if cid.is_empty() || cid.eq_ignore_ascii_case(LEGACY_CLONE_ID) {
                    DEFAULT_CLONE_ID.to_string()
                } else {
                    cid.to_string()
                }
            });
        let name = creq
            .name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                if let Some((builtin_name, _)) = builtin_clone_spec(&id) {
                    builtin_name.to_string()
                } else if id == LEGACY_CLONE_ID || id == DEFAULT_CLONE_ID {
                    DEFAULT_CLONE_NAME.to_string()
                } else {
                    id.clone()
                }
            });
        let ref_path = creq
            .ref_path
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                if id == ALT_CLONE_ID {
                    crate::voice::vieneu_rust::ALT_CLONE_REF.to_string()
                } else if id == DEFAULT_CLONE_ID {
                    cfg_snap.vieneu_clone_ref_path.clone()
                } else {
                    cfg_snap.vieneu_clone_ref_path.clone()
                }
            });
        match state.vieneu.clone_voice(&cfg_snap, &id, &name, &ref_path) {
            Ok(created) => {
                let _ = req.respond(json_response(
                    200,
                    serde_json::json!({
                        "ok": true,
                        "id": id,
                        "name": name,
                        "ref_path": ref_path,
                        "created": created,
                        "already_existed": !created
                    })
                    .to_string(),
                ));
            }
            Err(err) => {
                let _ = req.respond(json_response(
                    500,
                    serde_json::json!({ "ok": false, "error": err }).to_string(),
                ));
            }
        }
        return;
    }

    // ───────────────────── Dynamic voice cache (chat/LLM lines) ─────────────────────
    // The frontend checks this endpoint after a prebuilt miss and before `/api/tts`:
    // a hit returns the cached 48 kHz WAV from disk with zero TTS/RVC work.
    if path == "/api/voice-cache" && method == Method::Post {
        let body = read_body_string(&mut req);
        let Ok(creq) = serde_json::from_str::<VoiceCacheLookupReq>(&body) else {
            let _ = req.respond(json_response(400, r#"{"error":"Invalid JSON"}"#.to_string()));
            return;
        };
        let cfg_snap = state.effective_config();
        let key = voice_cache::cache_key(&cfg_snap, &creq.text, creq.emotion.as_deref(), state.sparkle_rvc.is_available());
        match voice_cache::get_by_key(&key) {
            Some(wav) => {
                let sr = voice_cache::wav_sample_rate(&wav).unwrap_or(48000);
                let mut resp = Response::from_data(wav).with_status_code(StatusCode(200));
                for (name, value) in [
                    ("Content-Type", "audio/wav".to_string()),
                    ("Cache-Control", "no-store".to_string()),
                    ("X-Voice-Cache", "hit".to_string()),
                    ("X-Voice-Cache-Key", key.clone()),
                    ("X-Sample-Rate", sr.to_string()),
                    ("X-Backend", "Voice cache (disk)".to_string()),
                    ("X-TTS-Hit", "1".to_string()),
                ] {
                    if let Ok(h) = Header::from_bytes(name.as_bytes(), value.as_bytes()) {
                        resp.add_header(h);
                    }
                }
                let _ = req.respond(resp);
            }
            None => {
                let _ = req.respond(json_response(
                    404,
                    serde_json::json!({
                        "ok": false,
                        "hit": false,
                        "key": key,
                        "missing": true
                    })
                    .to_string(),
                ));
            }
        }
        return;
    }

    if path == "/api/voice-cache/stats" && method == Method::Get {
        let st = voice_cache::stats();
        let _ = req.respond(json_response(
            200,
            serde_json::to_string(&st).unwrap_or_else(|_| "{}".to_string()),
        ));
        return;
    }

    if path == "/api/voice-cache/clear" && method == Method::Post {
        let removed = voice_cache::clear();
        let st = voice_cache::stats();
        let body = serde_json::json!({
            "ok": true,
            "removed": removed,
            "entries": st.entries,
            "bytes": st.bytes
        });
        let _ = req.respond(json_response(200, body.to_string()));
        return;
    }

    // Batch WAV synthesis (VieNeu-Rust -> optional Sparkle RVC v2) for `/api/tts` callers + stream fallback.
    if path == "/api/tts" && method == Method::Post {
        let body = read_body_string(&mut req);
        let Ok(treq) = serde_json::from_str::<TtsReq>(&body) else {
            let _ = req.respond(json_response(400, r#"{"error":"Invalid JSON"}"#.to_string()));
            return;
        };
        let cfg_snap = state.effective_config();
        let cache_key = voice_cache::cache_key(&cfg_snap, &treq.text, treq.emotion.as_deref(), state.sparkle_rvc.is_available());
        let rvc_expected = cfg_snap.voice_engine == NEW_TTS_ENGINE
            && cfg_snap.sparkle_rvc_enabled
            && state.sparkle_rvc.is_available();

        // Disk cache hit: replay the previously synthesized dynamic line without spawning
        // VieNeu/RVC. (Prebuilt fixed lines never reach this endpoint from the UI.)
        if let Some(wav) = voice_cache::get_by_key(&cache_key) {
            let sr = voice_cache::wav_sample_rate(&wav).unwrap_or(48000);
            let mut resp = Response::from_data(wav).with_status_code(StatusCode(200));
            for (name, value) in [
                ("Content-Type", "audio/wav".to_string()),
                ("Cache-Control", "no-store".to_string()),
                ("X-Voice-Cache", "hit".to_string()),
                ("X-Voice-Cache-Key", cache_key.clone()),
                ("X-Sample-Rate", sr.to_string()),
                ("X-Voice", cfg_snap.vieneu_rust_voice.clone()),
                ("X-Backend", "Voice cache (disk)".to_string()),
                ("X-TTS-Hit", "1".to_string()),
            ] {
                if let Ok(h) = Header::from_bytes(name.as_bytes(), value.as_bytes()) {
                    resp.add_header(h);
                }
            }
            let _ = req.respond(resp);
            return;
        }
        let _ai_guard = AiOpGuard::acquire(state);

        // 1) Sparkle RVC v2 path: forward emotion to sparkle-rvc-rust (it selects the
        //    profile preset params & base-voice speed) and return the converted 48 kHz WAV.
        if cfg_snap.voice_engine == NEW_TTS_ENGINE
            && cfg_snap.sparkle_rvc_enabled
            && state.sparkle_rvc.is_available()
        {
            let rvc_attempt: Result<(u16, crate::voice::sparkle_rvc::RvcSpeechResult), String> =
                match state.vieneu.ensure_server(&cfg_snap) {
                    Ok(ve_port) => {
                        let explicit = treq
                            .emotion
                            .as_deref()
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .map(|s| s.to_string());
                        let hint = explicit.or_else(|| extract_exp_tag(&treq.text));
                        let emotion = emotion_for_preset(hint.as_deref());
                        state
                            .sparkle_rvc
                            .synthesize(&cfg_snap, ve_port, &treq.text, Some(&emotion), None)
                            .map(|res| (ve_port, res))
                    }
                    Err(e) => Err(format!("VieNeu-Rust chưa sẵn sàng cho RVC: {e}")),
                };
            match rvc_attempt {
                Ok((_ve_port, res)) => {
                    // Only cache genuine RVC-converted output; a fallback WAV uses a
                    // different timbre and must not poison the RVC-parameter cache key.
                    let cached_stored = if res.rvc_applied {
                        voice_cache::put_by_key(&cache_key, &res.wav)
                    } else {
                        false
                    };
                    state.mark_speech_started(res.wav.len(), res.sample_rate);
                    let mut resp = Response::from_data(res.wav).with_status_code(StatusCode(200));
                    let backend = if res.rvc_applied {
                        format!("Sparkle RVC v2 Pure-Rust ({})", res.device)
                    } else {
                        format!("Sparkle RVC v2 fallback ({})", res.device)
                    };
                    let text_exp_tag = extract_exp_tag(&treq.text);
                    let emotion_hdr = emotion_for_preset(
                        treq.emotion
                            .as_deref()
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .or(text_exp_tag.as_deref()),
                    );
                    let headers = [
                        ("Content-Type", "audio/wav".to_string()),
                        ("Cache-Control", "no-store".to_string()),
                        ("X-Sample-Rate", res.sample_rate.to_string()),
                        ("X-Voice", res.voice.clone()),
                        ("X-Backend", backend),
                        ("X-TTFA-Ms", res.total_ms.to_string()),
                        ("X-Vieneu-Ms", res.vieneu_ms.to_string()),
                        ("X-Rvc-Ms", res.rvc_ms.to_string()),
                        ("X-Total-Ms", res.total_ms.to_string()),
                        ("X-Emotion", emotion_hdr),
                        ("X-Voice-Cache", if cached_stored { "stored" } else { "miss" }.to_string()),
                        ("X-Voice-Cache-Key", cache_key.clone()),
                        ("X-Sparkle-Rvc", if res.rvc_applied { "1".into() } else { "0".into() }),
                        (
                            "X-RVC-Fallback",
                            sanitize_header_ascii(res.fallback_reason.as_deref().unwrap_or("")),
                        ),
                    ];
                    for (name, value) in headers {
                        if let Ok(h) = Header::from_bytes(name.as_bytes(), value.as_bytes()) {
                            resp.add_header(h);
                        }
                    }
                    let _ = req.respond(resp);
                    return;
                }
                Err(e) => {
                    eprintln!("[Sparkle-RVC] Lỗi RVC, fallback về VieNeu trực tiếp: {e}");
                }
            }
        }

        // 2) Direct VieNeu-TTS-Rust (RVC disabled/unavailable or RVC failed).
        match state.vieneu.synthesize_batch(&treq.text, &cfg_snap) {
            Ok(batch) => {
                // A direct VieNeu fallback while RVC was expected must not poison the RVC-keyed cache.
                let cached_stored = if !rvc_expected {
                    voice_cache::put_by_key(&cache_key, &batch.wav)
                } else {
                    false
                };
                state.mark_speech_started(batch.wav.len(), batch.sample_rate);
                let mut resp = Response::from_data(batch.wav).with_status_code(StatusCode(200));
                let sr_str = batch.sample_rate.to_string();
                let ttfa_str = batch.ttfa_ms.to_string();
                for (name, value) in [
                    ("Content-Type", "audio/wav".to_string()),
                    ("Cache-Control", "no-store".to_string()),
                    ("X-Sample-Rate", sr_str),
                    ("X-Voice", batch.voice.clone()),
                    ("X-Backend", batch.backend.clone()),
                    ("X-TTFA-Ms", ttfa_str),
                    ("X-Voice-Cache", if cached_stored { "stored" } else { "miss" }.to_string()),
                    ("X-Voice-Cache-Key", cache_key.clone()),
                ] {
                    if let Ok(h) = Header::from_bytes(name.as_bytes(), value.as_bytes()) {
                        resp.add_header(h);
                    }
                }
                let _ = req.respond(resp);
            }
            Err(e) => {
                let _ = req.respond(json_response(
                    500,
                    serde_json::json!({ "ok": false, "error": e }).to_string(),
                ));
            }
        }
        return;
    }

    // Low-latency streaming PCM16 (s16le mono, chunked) for Web Audio scheduling + lip-sync.
    if path == "/api/tts/stream" && method == Method::Post {
        let body = read_body_string(&mut req);
        let Ok(treq) = serde_json::from_str::<TtsReq>(&body) else {
            let _ = req.respond(json_response(400, r#"{"error":"Invalid JSON"}"#.to_string()));
            return;
        };
        let cfg_snap = state.effective_config();
        let stream_cache_key = voice_cache::cache_key(&cfg_snap, &treq.text, treq.emotion.as_deref(), state.sparkle_rvc.is_available());
        // Dynamic-line cache hit: tell the caller to fall back to the batch WAV path
        // (`/api/tts`), which serves the cached 48 kHz WAV straight from disk.
        if voice_cache::get_by_key(&stream_cache_key).is_some() {
            let _ = req.respond(json_response(
                409,
                serde_json::json!({
                    "ok": false,
                    "fallback": true,
                    "cached": true,
                    "error": "voice_cache_hit"
                })
                .to_string(),
            ));
            return;
        }
        // RVC v2 conversion needs the complete VieNeu utterance (F0/ContentVec over the whole
        // sentence), so while Sparkle RVC is enabled the client falls back to the complete WAV
        // path `/api/tts` (48 kHz WAV). Direct PCM streaming resumes when RVC is toggled off.
        let rvc_active = cfg_snap.sparkle_rvc_enabled && state.sparkle_rvc.is_available();
        if cfg_snap.voice_engine != NEW_TTS_ENGINE || !cfg_snap.vieneu_rust_streaming || rvc_active {
            let reason = if rvc_active {
                "rvc_requires_batch"
            } else {
                "streaming_disabled"
            };
            let _ = req.respond(json_response(
                409,
                serde_json::json!({
                    "ok": false,
                    "fallback": true,
                    "error": reason
                })
                .to_string(),
            ));
            return;
        }
        // Prepare (sidecar auto-start + voice/clone enrollment) under the AI op guard, then
        // release it: the synthesis thread acquires its own guard for the stream lifetime.
        let prep = {
            let _ai_guard = AiOpGuard::acquire(state);
            match state.vieneu.prepare(&cfg_snap) {
                Ok(p) => p,
                Err(e) => {
                    let _ = req.respond(json_response(
                        503,
                        serde_json::json!({ "ok": false, "fallback": true, "error": e }).to_string(),
                    ));
                    return;
                }
            }
        };
        state.mark_stream_speech_started(treq.text.chars().count());
        let (tx, rx) = sync_channel::<Vec<u8>>(8);
        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_thread = Arc::clone(&cancel);
        let provider = Arc::clone(&state.vieneu);
        let st_thread = Arc::clone(state);
        let cfg_thread = Arc::clone(&cfg_snap);
        let text_thread = treq.text.clone();
        let prep_thread = prep.clone();
        let cache_key_thread = stream_cache_key.clone();
        let spawn_res = std::thread::Builder::new()
            .name("sparkle-vieneu-stream".to_string())
            .spawn(move || {
                let _ai_guard = AiOpGuard::acquire(&st_thread);
                let mut pcm_for_cache: Vec<u8> = Vec::new();
                let res = provider.synthesize_stream(
                    &prep_thread,
                    &text_thread,
                    &cfg_thread,
                    &mut |chunk| {
                        if cancel_thread.load(Ordering::Acquire) {
                            return false;
                        }
                        let bytes = f32_to_pcm16_le(chunk);
                        if bytes.is_empty() {
                            return true;
                        }
                        pcm_for_cache.extend_from_slice(&bytes);
                        tx.send(bytes).is_ok() && !cancel_thread.load(Ordering::Acquire)
                    },
                );
                match res {
                    Ok(summary) => {
                        if !cancel_thread.load(Ordering::Acquire)
                            && summary.samples_emitted > 0
                            && !pcm_for_cache.is_empty()
                        {
                            let wav = voice_cache::pcm16_le_to_wav(&pcm_for_cache, summary.sample_rate);
                            let _ = voice_cache::put_by_key(&cache_key_thread, &wav);
                        }
                        if summary.used_batch_fallback || summary.samples_emitted == 0 {
                            eprintln!(
                                "[VieNeu-Rust] stream summary: voice={} backend={} sr={} samples={} ttfa={:?}ms batch_fallback={}",
                                summary.voice,
                                summary.backend,
                                summary.sample_rate,
                                summary.samples_emitted,
                                summary.ttfa_ms,
                                summary.used_batch_fallback
                            );
                        }
                    }
                    Err(e) => {
                        eprintln!("[VieNeu-Rust] stream error: {e}");
                    }
                }
            });
        if let Err(e) = spawn_res {
            state.mark_speech_ended();
            let _ = req.respond(json_response(
                500,
                serde_json::json!({
                    "ok": false,
                    "fallback": true,
                    "error": format!("Không tạo được luồng stream: {e}")
                })
                .to_string(),
            ));
            return;
        }
        // Raw chunked writer: tiny_http's Response path buffers through a 1024-byte BufWriter
        // plus an 8192-byte chunk encoder without flushing, which would delay the first PCM
        // chunks until the whole clip finishes. Writing the HTTP/1.1 chunked framing directly
        // and flushing after every PCM chunk delivers each chunk as soon as VieNeu emits it.
        let ct = format!("audio/L16;rate={};channels=1", prep.sample_rate);
        let mut head = String::new();
        head.push_str("HTTP/1.1 200 OK\r\n");
        head.push_str(&format!("Content-Type: {ct}\r\n"));
        head.push_str("Cache-Control: no-store\r\n");
        head.push_str(&format!("X-Sample-Rate: {}\r\n", prep.sample_rate));
        head.push_str("X-Channels: 1\r\n");
        head.push_str("X-Format: pcm_s16le\r\n");
        head.push_str(&format!(
            "X-Backend: {}\r\n",
            prep.backend_label.replace(['\r', '\n'], " ")
        ));
        head.push_str(&format!(
            "X-Voice: {}\r\n",
            prep.voice.replace(['\r', '\n'], " ")
        ));
        head.push_str("Transfer-Encoding: chunked\r\n");
        head.push_str("Connection: close\r\n\r\n");

        let mut writer = req.into_writer();
        let mut client_alive = writer
            .write_all(head.as_bytes())
            .and_then(|_| writer.flush())
            .is_ok();
        while client_alive {
            match rx.recv() {
                Ok(bytes) => {
                    if bytes.is_empty() {
                        continue;
                    }
                    if cancel.load(Ordering::Acquire) {
                        break;
                    }
                    let mut frame = Vec::with_capacity(bytes.len() + 16);
                    frame.extend_from_slice(format!("{:x}\r\n", bytes.len()).as_bytes());
                    frame.extend_from_slice(&bytes);
                    frame.extend_from_slice(b"\r\n");
                    if writer.write_all(&frame).and_then(|_| writer.flush()).is_err() {
                        client_alive = false;
                    }
                }
                Err(_) => break,
            }
        }
        cancel.store(true, Ordering::Release);
        if client_alive {
            let _ = writer.write_all(b"0\r\n\r\n");
            let _ = writer.flush();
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
