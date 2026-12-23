//! Sparkle RVC v2 sidecar (`sparkle-rvc-rust.exe`): 100% Pure-Rust voice conversion
//! (Candle SafeTensors + Dynamic ORT ContentVec/RMVPE + Pure-Rust IVF-Flat index).
//!
//! Lifecycle mirrors `vieneu_rust`: the sidecar is spawned lazily with a Windows
//! kill-on-close Job Object, exposes `/health` (4 model flags + device + loaded state)
//! and `/v1/audio/speech` (OpenAI-compatible, forwards to VieNeu-TTS-Rust then converts
//! to Sparkle's voice). It keeps models in memory only while speaking and auto-unloads
//! after `idle_unload_seconds` (30 s).

use crate::data::config::{AppConfig, NEW_TTS_ENGINE};
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Default VieNeu-TTS-Rust voice used as the *timbre source* before RVC conversion.
/// A bright, young Northern Vietnamese female preset (Trúc Ly) converts cleanly to Sparkle.
pub const RVC_BASE_VOICE: &str = "truc_ly";

/// Slider defaults (match `default_playful` in `sparkle_voice_profile.json`).
pub const RVC_DEFAULT_F0: i32 = -1;
pub const RVC_DEFAULT_INDEX_RATE: f32 = 1.0;
pub const RVC_DEFAULT_PROTECT: f32 = 0.0;
pub const RVC_DEFAULT_PORT: u16 = 8010;

#[derive(Debug, Clone, Deserialize, Default)]
pub struct RvcHealth {
    pub status: Option<String>,
    pub runtime: Option<String>,
    pub vieneu_upstream: Option<String>,
    pub device: Option<String>,
    pub rvc_loaded_in_memory: Option<bool>,
    pub safetensors_found: Option<bool>,
    pub index_safetensors_found: Option<bool>,
    pub contentvec_onnx_found: Option<bool>,
    pub rmvpe_onnx_found: Option<bool>,
    pub idle_unload_seconds: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SparkleRvcStatus {
    pub available: bool,
    pub running: bool,
    pub model_loaded: bool,
    pub port: Option<u16>,
    pub device: Option<String>,
    pub runtime: Option<String>,
    pub safetensors_found: bool,
    pub index_safetensors_found: bool,
    pub contentvec_onnx_found: bool,
    pub rmvpe_onnx_found: bool,
    pub idle_unload_seconds: Option<u64>,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct RvcSpeechResult {
    pub wav: Vec<u8>,
    pub sample_rate: u32,
    pub voice: String,
    pub device: String,
    pub vieneu_ms: u64,
    pub rvc_ms: u64,
    pub total_ms: u64,
    pub rvc_applied: bool,
    pub fallback_reason: Option<String>,
}

// ---------------------------------------------------------------------------
// Managed child sidecar (kill-on-close Windows Job Object)
// ---------------------------------------------------------------------------

struct ManagedRvcServer {
    child: Child,
    job: Option<usize>,
    port: u16,
    requested_port: u16,
    upstream_url: String,
    #[allow(dead_code)]
    started_at: Instant,
}

impl Drop for ManagedRvcServer {
    fn drop(&mut self) {
        if let Some(job) = self.job.take() {
            close_job_handle_rvc(job);
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[cfg(windows)]
fn attach_kill_on_close_job_rvc(pid: u32) -> Option<usize> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
    };
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return None;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok_info = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const core::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        if ok_info == 0 {
            CloseHandle(job);
            return None;
        }
        let proc = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
        if proc.is_null() {
            CloseHandle(job);
            return None;
        }
        let ok_assign = AssignProcessToJobObject(job, proc);
        CloseHandle(proc);
        if ok_assign == 0 {
            CloseHandle(job);
            return None;
        }
        Some(job as usize)
    }
}

#[cfg(windows)]
fn close_job_handle_rvc(handle: usize) {
    use windows_sys::Win32::Foundation::CloseHandle;
    unsafe {
        CloseHandle(handle as _);
    }
}

#[cfg(not(windows))]
fn attach_kill_on_close_job_rvc(_pid: u32) -> Option<usize> {
    None
}

#[cfg(not(windows))]
fn close_job_handle_rvc(_handle: usize) {}

// ---------------------------------------------------------------------------
// Sidecar provider
// ---------------------------------------------------------------------------

pub struct SparkleRvcSidecar {
    app_root: PathBuf,
    server: Mutex<Option<ManagedRvcServer>>,
    last_error: Mutex<Option<String>>,
}

impl SparkleRvcSidecar {
    pub fn new(app_root: PathBuf) -> Self {
        Self {
            app_root,
            server: Mutex::new(None),
            last_error: Mutex::new(None),
        }
    }

    pub fn exe_path(&self) -> PathBuf {
        if let Ok(p) = std::env::var("SPARKLE_RVC_EXE") {
            let p = p.trim();
            if !p.is_empty() {
                return PathBuf::from(p);
            }
        }
        self.app_root.join("sparkle-rvc-rust.exe")
    }

    pub fn pack_dir(&self) -> PathBuf {
        if let Ok(p) = std::env::var("SPARKLE_RVC_PACK_DIR") {
            let p = p.trim();
            if !p.is_empty() {
                return PathBuf::from(p);
            }
        }
        self.app_root
            .join("assets")
            .join("voice")
            .join("Sparkle_RVC_Rust_Pack")
            .join("sparkle-rvc-rust")
    }

    pub fn models_dir(&self) -> PathBuf {
        self.pack_dir().join("models")
    }

    pub fn profile_path(&self) -> PathBuf {
        self.pack_dir().join("sparkle_voice_profile.json")
    }

    pub fn is_available(&self) -> bool {
        let exe = self.exe_path();
        let models = self.models_dir();
        exe.is_file()
            && self.profile_path().is_file()
            && models.join("SparkleHSRJP.safetensors").is_file()
            && models.join("SparkleHSRJP_index.safetensors").is_file()
            && models.join("contentvec.onnx").is_file()
            && models.join("rmvpe.onnx").is_file()
    }

    fn set_last_error(&self, err: Option<String>) {
        if let Ok(mut g) = self.last_error.lock() {
            *g = err;
        }
    }

    pub fn last_error(&self) -> Option<String> {
        self.last_error.lock().ok().and_then(|g| g.clone())
    }

    /// Returns the port of our live managed sidecar (reaps dead children).
    pub fn running_port(&self) -> Option<u16> {
        let mut guard = self.server.lock().ok()?;
        let alive = match guard.as_mut() {
            Some(srv) => matches!(srv.child.try_wait(), Ok(None)),
            None => return None,
        };
        if !alive {
            *guard = None;
            return None;
        }
        guard.as_ref().map(|s| s.port)
    }

    pub fn is_running(&self) -> bool {
        self.running_port().is_some()
    }

    pub fn is_model_loaded(&self) -> bool {
        let Some(port) = self.running_port() else {
            return false;
        };
        fetch_rvc_health(port, Duration::from_millis(450))
            .map(|h| h.rvc_loaded_in_memory.unwrap_or(false))
            .unwrap_or(false)
    }

    pub fn status(&self) -> SparkleRvcStatus {
        let available = self.is_available();
        let running_port = self.running_port();
        let health =
            running_port.and_then(|p| fetch_rvc_health(p, Duration::from_millis(900)).ok());
        // When the sidecar is not running (idle auto-unload), report the on-disk asset
        // presence so `/api/health` + the Settings UI still show accurate model flags.
        let (sf_disk, idx_disk, cv_disk, rm_disk) = if health.is_none() {
            let models = self.models_dir();
            (
                models.join("SparkleHSRJP.safetensors").is_file(),
                models.join("SparkleHSRJP_index.safetensors").is_file(),
                models.join("contentvec.onnx").is_file(),
                models.join("rmvpe.onnx").is_file(),
            )
        } else {
            (false, false, false, false)
        };
        SparkleRvcStatus {
            available,
            running: running_port.is_some(),
            model_loaded: health
                .as_ref()
                .and_then(|h| h.rvc_loaded_in_memory)
                .unwrap_or(false),
            port: running_port,
            device: health.as_ref().and_then(|h| h.device.clone()),
            runtime: health.as_ref().and_then(|h| h.runtime.clone()),
            safetensors_found: health
                .as_ref()
                .and_then(|h| h.safetensors_found)
                .unwrap_or(sf_disk),
            index_safetensors_found: health
                .as_ref()
                .and_then(|h| h.index_safetensors_found)
                .unwrap_or(idx_disk),
            contentvec_onnx_found: health
                .as_ref()
                .and_then(|h| h.contentvec_onnx_found)
                .unwrap_or(cv_disk),
            rmvpe_onnx_found: health
                .as_ref()
                .and_then(|h| h.rmvpe_onnx_found)
                .unwrap_or(rm_disk),
            idle_unload_seconds: health.as_ref().and_then(|h| h.idle_unload_seconds),
            last_error: self.last_error(),
        }
    }

    fn resolve_ort_dll(&self) -> Option<PathBuf> {
        if let Ok(env_path) = std::env::var("ORT_DYLIB_PATH") {
            let p = PathBuf::from(env_path.trim().trim_matches('"'));
            if p.is_file() {
                return Some(p);
            }
        }
        let local = self.app_root.join("onnxruntime.dll");
        if local.is_file() {
            return Some(local);
        }
        let runtime = self
            .app_root
            .join("tools")
            .join("vieneu")
            .join("runtime")
            .join("onnxruntime.dll");
        if runtime.is_file() {
            return Some(runtime);
        }
        None
    }

    /// Starts the sidecar when needed and returns its actual loopback port.
    /// Restarts it automatically when the port or VieNeu upstream changed / child died.
    pub fn ensure_server(&self, cfg: &AppConfig, vieneu_port: u16) -> Result<u16, String> {
        let requested_port = if cfg.sparkle_rvc_port < 1024 {
            RVC_DEFAULT_PORT
        } else {
            cfg.sparkle_rvc_port
        };
        let upstream_url = format!("http://127.0.0.1:{vieneu_port}");
        let mut guard = self
            .server
            .lock()
            .map_err(|_| "Sparkle-RVC mutex poisoned".to_string())?;
        if let Some(srv) = guard.as_mut() {
            let alive = matches!(srv.child.try_wait(), Ok(None));
            if alive && srv.requested_port == requested_port && srv.upstream_url == upstream_url {
                return Ok(srv.port);
            }
            *guard = None;
        }
        if !self.is_available() {
            let msg = format!(
                "Không tìm thấy Sparkle RVC v2 tại {} (cần sparkle-rvc-rust.exe, models/ và sparkle_voice_profile.json).",
                self.exe_path().display()
            );
            self.set_last_error(Some(msg.clone()));
            return Err(msg);
        }
        let port = if std::net::TcpListener::bind(("127.0.0.1", requested_port)).is_ok() {
            requested_port
        } else {
            free_loopback_port_rvc().unwrap_or(requested_port)
        };
        match self.spawn_managed(cfg, port, requested_port, &upstream_url) {
            Ok(srv) => {
                let actual = srv.port;
                self.set_last_error(None);
                *guard = Some(srv);
                Ok(actual)
            }
            Err(e) => {
                self.set_last_error(Some(e.clone()));
                Err(e)
            }
        }
    }

    fn spawn_managed(
        &self,
        cfg: &AppConfig,
        port: u16,
        requested_port: u16,
        upstream_url: &str,
    ) -> Result<ManagedRvcServer, String> {
        let exe = self.exe_path();
        let mut cmd = Command::new(&exe);
        if let Some(dll) = self.resolve_ort_dll() {
            cmd.env("ORT_DYLIB_PATH", dll);
        }
        let use_cuda = std::env::var("SPARKLE_RVC_CUDA")
            .map(|v| !(v == "0" || v.eq_ignore_ascii_case("false")))
            .unwrap_or(true);
        let base_voice = std::env::var("SPARKLE_RVC_BASE_VOICE")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| RVC_BASE_VOICE.to_string());
        cmd.env("SPARKLE_RVC_DIR", self.models_dir())
            .env("SPARKLE_VOICE_PROFILE", self.profile_path())
            .env("VIENEU_BASE_URL", upstream_url)
            .env("VIENEU_FEMALE_BASE_VOICE", base_voice)
            .env("SPARKLE_RVC_CUDA", if use_cuda { "true" } else { "false" })
            .env("SPARKLE_RVC_ENABLED", "true")
            .env("SPARKLE_RVC_BIND", format!("127.0.0.1:{port}"))
            .env(
                "RUST_LOG",
                std::env::var("SPARKLE_RVC_LOG").unwrap_or_else(|_| "info".to_string()),
            )
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // CREATE_NO_WINDOW (0x08000000)
            cmd.creation_flags(0x0800_0000);
        }
        let child = cmd
            .spawn()
            .map_err(|e| format!("Không thể chạy {}: {e}", exe.display()))?;
        let pid = child.id();
        let job = attach_kill_on_close_job_rvc(pid);
        let mut srv = ManagedRvcServer {
            child,
            job,
            port,
            requested_port,
            upstream_url: upstream_url.to_string(),
            started_at: Instant::now(),
        };
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            if let Ok(Some(status)) = srv.child.try_wait() {
                return Err(format!(
                    "Sparkle-RVC thoát ngay khi khởi động (mã {:?}). Kiểm tra xung đột cổng {port} hoặc tệp mô hình.",
                    status.code()
                ));
            }
            if let Ok(h) = fetch_rvc_health(port, Duration::from_millis(400)) {
                if h.status.as_deref().unwrap_or("ok") == "ok" {
                    let _ = cfg;
                    return Ok(srv);
                }
            }
            if Instant::now() >= deadline {
                return Err(format!(
                    "Hết thời gian chờ Sparkle-RVC khởi động trên cổng {port}."
                ));
            }
            std::thread::sleep(Duration::from_millis(60));
        }
    }

    /// Graceful shutdown: closing the Job Object + killing the child leaves no orphan `sparkle-rvc-rust.exe`.
    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.server.lock() {
            *guard = None;
        }
    }

    pub fn release_unused(&self, voice_enabled: bool, voice_engine: &str, rvc_enabled: bool) {
        if !voice_enabled || voice_engine != NEW_TTS_ENGINE || !rvc_enabled {
            self.shutdown();
        }
    }

    /// Full pipeline: VieNeu-TTS-Rust (base timbre) -> Sparkle RVC v2 (emotion preset + offsets).
    ///
    /// When `absolute` is `Some((f0, index, protect))`, those exact values override the
    /// emotion preset (used by the "Test giọng Sparkle" button). Otherwise the configured
    /// sliders are sent as offsets relative to the profile defaults so each emotion preset
    /// still picks its own `f0_up_key` / `index_rate` / `protect` / `vieneu_speed`.
    pub fn synthesize(
        &self,
        cfg: &AppConfig,
        vieneu_port: u16,
        text: &str,
        emotion: Option<&str>,
        absolute: Option<(i32, f32, f32)>,
    ) -> Result<RvcSpeechResult, String> {
        let port = self.ensure_server(cfg, vieneu_port)?;
        let started = Instant::now();
        let base_voice = std::env::var("SPARKLE_RVC_BASE_VOICE")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| RVC_BASE_VOICE.to_string());
        let mut body = serde_json::json!({
            "model": "vieneu-v3-turbo",
            "input": text,
            "voice": "sparkle",
            "response_format": "wav",
            "vieneu_base_voice": base_voice,
        });
        let obj = body.as_object_mut().expect("json object");
        if let Some(em) = emotion.map(str::trim).filter(|s| !s.is_empty()) {
            obj.insert("emotion".into(), serde_json::Value::String(em.to_string()));
        }
        match absolute {
            Some((f0, index_rate, protect)) => {
                obj.insert("f0_up_key".into(), serde_json::json!(f0.clamp(-2, 0)));
                obj.insert(
                    "index_rate".into(),
                    serde_json::json!(index_rate.clamp(0.0, 1.0)),
                );
                obj.insert(
                    "protect".into(),
                    serde_json::json!(protect.clamp(0.0, 0.5)),
                );
            }
            None => {
                let f0_off = cfg.sparkle_rvc_f0_up_key.clamp(-2, 0) - RVC_DEFAULT_F0;
                let idx_off = cfg.sparkle_rvc_index_rate.clamp(0.0, 1.0) - RVC_DEFAULT_INDEX_RATE;
                let prot_off = cfg.sparkle_rvc_protect.clamp(0.0, 0.5) - RVC_DEFAULT_PROTECT;
                obj.insert("f0_offset".into(), serde_json::json!(f0_off));
                obj.insert("index_offset".into(), serde_json::json!(idx_off));
                obj.insert("protect_offset".into(), serde_json::json!(prot_off));
            }
        }

        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(2))
            .timeout_read(Duration::from_secs(300))
            .timeout_write(Duration::from_secs(30))
            .build();
        let url = format!("http://127.0.0.1:{port}/v1/audio/speech");
        let resp = agent
            .post(&url)
            .set("Content-Type", "application/json")
            .send_json(body)
            .map_err(|e| match e {
                ureq::Error::Status(code, resp) => {
                    let body = resp.into_string().unwrap_or_default();
                    format!(
                        "Sparkle-RVC HTTP {code}: {}",
                        body.chars().take(280).collect::<String>()
                    )
                }
                ureq::Error::Transport(t) => format!("Không gọi được Sparkle-RVC: {t}"),
            })?;
        let hdr = |name: &str| resp.header(name).map(|s| s.trim().to_string());
        let sample_rate = hdr("x-sample-rate")
            .and_then(|s| s.parse::<u32>().ok())
            .unwrap_or(48_000);
        let voice = hdr("x-vieneu-voice").unwrap_or_else(|| RVC_BASE_VOICE.to_string());
        let device = hdr("x-device").unwrap_or_else(|| "unknown".to_string());
        let vieneu_ms = hdr("x-vieneu-ms")
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        let rvc_ms = hdr("x-rvc-ms")
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        let total_ms = hdr("x-total-ms")
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or_else(|| started.elapsed().as_millis() as u64);
        let rvc_applied = hdr("x-sparkle-rvc").as_deref() != Some("0");
        let fallback_reason = hdr("x-sparkle-rvc-fallback");

        let mut wav = Vec::with_capacity(256 * 1024);
        resp.into_reader()
            .read_to_end(&mut wav)
            .map_err(|e| format!("Đọc WAV từ Sparkle-RVC: {e}"))?;
        if wav.is_empty() {
            return Err("Sparkle-RVC trả về WAV rỗng".to_string());
        }
        Ok(RvcSpeechResult {
            wav,
            sample_rate,
            voice,
            device,
            vieneu_ms,
            rvc_ms,
            total_ms,
            rvc_applied,
            fallback_reason,
        })
    }
}

/// Maps an LLM emotion word, expression id (`Exp_03_Smug`) or preset key to a
/// `sparkle_voice_profile.json` emotion preset name (unknown values fall back to default_playful).
pub fn emotion_for_preset(raw: Option<&str>) -> String {
    let Some(s) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return "default_playful".to_string();
    };
    let lower = s.to_ascii_lowercase();
    // Explicit preset keys pass straight through.
    match lower.as_str() {
        "default_playful" | "teasing_smug" | "excited_win" | "shy_blush" | "calm_mysterious" => {
            return lower;
        }
        _ => {}
    }
    // Order matches `sparkle_voice_profile.json` expression lists:
    //   Exp_03_Smug / Exp_05_WinkTease / Exp_06_TongueBleh -> teasing_smug
    //   Exp_02_BigLaugh / Exp_07_SparkleEyes               -> excited_win
    //   Exp_08_ShyBlush / Exp_14_Pout / Exp_16_KissPucker  -> shy_blush
    //   Exp_09_Surprised / Exp_12_Angry                    -> calm_mysterious
    //   Exp_01_Happy / Exp_04_WinkL (+ neutral)            -> default_playful
    if lower.contains("smug")
        || lower.contains("teas")
        || lower.contains("winktease")
        || lower.contains("tongue")
        || lower.contains("trick")
        || lower.contains("proud")
        || lower.contains("smirk")
        || lower.contains("trêu")
        || lower == "tinhnghich"
    {
        "teasing_smug".to_string()
    } else if lower.contains("excited")
        || lower.contains("starry")
        || (lower.contains("win") && !lower.contains("wink"))
        || lower.contains("laugh")
        || lower.contains("sparkle")
        || lower.contains("victory")
        || lower.contains("celebrat")
        || lower.contains("cheer")
        || lower.contains("phấn")
        || lower.contains("vui")
    {
        "excited_win".to_string()
    } else if lower.contains("shy")
        || lower.contains("blush")
        || lower.contains("pout")
        || lower.contains("embarrass")
        || lower.contains("timid")
        || lower.contains("bashful")
        || lower.contains("kiss")
        || lower.contains("ngượng")
        || lower.contains("thẹn")
    {
        "shy_blush".to_string()
    } else if lower.contains("calm")
        || lower.contains("mysterious")
        || lower.contains("serious")
        || lower.contains("angry")
        || lower.contains("surpris")
        || lower.contains("sad")
        || lower.contains("bí ẩn")
        || lower.contains("nghiêm")
    {
        "calm_mysterious".to_string()
    } else {
        "default_playful".to_string()
    }
}

/// Extracts the first inline `[exp:Exp_XX_Name]` tag from text (for emotion preset selection).
pub fn extract_exp_tag(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let lower = text.to_ascii_lowercase();
    let mut from = 0usize;
    while let Some(rel) = lower[from..].find("[exp:") {
        let start = from + rel + 5;
        let tail = &lower[start..];
        let Some(end_rel) = tail.find(']') else {
            break;
        };
        let raw: String = text[start..start + end_rel]
            .trim()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
            .collect();
        if !raw.is_empty() {
            return Some(raw);
        }
        from = start + end_rel + 1;
        if from >= bytes.len() {
            break;
        }
    }
    None
}

fn free_loopback_port_rvc() -> Option<u16> {
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).ok()?;
    listener.local_addr().ok().map(|a| a.port())
}

fn fetch_rvc_health(port: u16, timeout: Duration) -> Result<RvcHealth, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(500))
        .timeout(timeout)
        .build();
    let resp = agent
        .get(&format!("http://127.0.0.1:{port}/health"))
        .call()
        .map_err(|e| format!("health: {e}"))?;
    let txt = resp
        .into_string()
        .map_err(|e| format!("health body: {e}"))?;
    serde_json::from_str::<RvcHealth>(&txt).map_err(|e| format!("health json: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emotion_mapping_covers_presets_and_expressions() {
        assert_eq!(emotion_for_preset(None), "default_playful");
        assert_eq!(emotion_for_preset(Some("Exp_03_Smug")), "teasing_smug");
        assert_eq!(emotion_for_preset(Some("Exp_05_WinkTease")), "teasing_smug");
        assert_eq!(emotion_for_preset(Some("Exp_07_SparkleEyes")), "excited_win");
        assert_eq!(emotion_for_preset(Some("Exp_08_ShyBlush")), "shy_blush");
        assert_eq!(emotion_for_preset(Some("Exp_12_Angry")), "calm_mysterious");
        assert_eq!(emotion_for_preset(Some("Exp_09_Surprised")), "calm_mysterious");
        assert_eq!(emotion_for_preset(Some("Exp_01_Happy")), "default_playful");
        assert_eq!(emotion_for_preset(Some("Exp_04_WinkL")), "default_playful");
        assert_eq!(emotion_for_preset(Some("Exp_02_BigLaugh")), "excited_win");
        assert_eq!(emotion_for_preset(Some("Exp_07_SparkleEyes")), "excited_win");
        assert_eq!(emotion_for_preset(Some("Exp_14_Pout")), "shy_blush");
        assert_eq!(emotion_for_preset(Some("Exp_16_KissPucker")), "shy_blush");
        assert_eq!(emotion_for_preset(Some("neutral")), "default_playful");
        assert_eq!(emotion_for_preset(Some("starry")), "excited_win");
        assert_eq!(emotion_for_preset(Some("wink")), "default_playful");
        assert_eq!(emotion_for_preset(Some("teasing")), "teasing_smug");
        assert_eq!(emotion_for_preset(Some("excited_win")), "excited_win");
        assert_eq!(emotion_for_preset(Some("calm_mysterious")), "calm_mysterious");
        assert_eq!(emotion_for_preset(Some("random_word")), "default_playful");
    }

    #[test]
    fn extracts_inline_exp_tag() {
        assert_eq!(
            extract_exp_tag("[exp:Exp_03_Smug] Hừm, đoán xem!"),
            Some("Exp_03_Smug".to_string())
        );
        assert_eq!(extract_exp_tag("Không có tag"), None);
        assert_eq!(
            extract_exp_tag("Xin chào [EXP: Exp_08_ShyBlush ] nha"),
            Some("Exp_08_ShyBlush".to_string())
        );
    }
}
