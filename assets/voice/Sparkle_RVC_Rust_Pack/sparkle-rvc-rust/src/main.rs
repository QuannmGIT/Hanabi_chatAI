use sparkle_rvc_rust::config::VoiceProfile;
use sparkle_rvc_rust::pipeline::LazyRvcPipeline;
use axum::{
    body::Body,
    extract::State,
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::io::Read;
use std::sync::Arc;
use std::time::Instant;

struct AppState {
    http: ureq::Agent,
    vieneu_url: String,
    default_base_voice: String,
    rvc_enabled_default: bool,
    profile: VoiceProfile,
    rvc: LazyRvcPipeline,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)] // fields accepted for OpenAI-compatible request shape
struct SpeechRequest {
    #[serde(default = "default_model")]
    model: String,
    input: String,
    #[serde(default = "default_voice")]
    voice: String,
    #[serde(default = "default_fmt")]
    response_format: String,
    speed: Option<f32>,
    emotion: Option<String>,
    enable_rvc: Option<bool>,
    f0_up_key: Option<i32>,
    index_rate: Option<f32>,
    protect: Option<f32>,
    /// Offsets added on top of the selected emotion preset (used by the app's sliders so
    /// each emotion preset keeps its relative tuning).
    f0_offset: Option<i32>,
    index_offset: Option<f32>,
    protect_offset: Option<f32>,
    vieneu_base_voice: Option<String>,
}

fn default_model() -> String { "vieneu-v3-turbo".into() }
fn default_voice() -> String { "sparkle".into() }
fn default_fmt() -> String { "wav".into() }

#[derive(Serialize)]
struct VieNeuPayload<'a> {
    model: &'a str,
    input: &'a str,
    voice: &'a str,
    response_format: &'a str,
    speed: f32,
}

enum VieneuPostError {
    Transport(String),
    Status(u16, String),
    Read(String),
}

impl VieneuPostError {
    fn message(&self) -> String {
        match self {
            VieneuPostError::Transport(e) => format!("VieNeu transport error: {e}"),
            VieneuPostError::Status(code, body) => format!("VieNeu HTTP {code}: {body}"),
            VieneuPostError::Read(e) => format!("VieNeu read error: {e}"),
        }
    }
}

/// Minimal blocking HTTP POST to VieNeu-TTS-Rust (`ureq` instead of reqwest+rustls keeps
/// the sidecar binary small; it only ever talks to a local loopback HTTP server).
fn post_vieneu<T: Serialize>(
    http: &ureq::Agent,
    url: &str,
    payload: &T,
) -> Result<Vec<u8>, VieneuPostError> {
    match http
        .post(url)
        .set("Content-Type", "application/json")
        .send_json(payload)
    {
        Ok(resp) => {
            let mut buf = Vec::with_capacity(256 * 1024);
            resp.into_reader()
                .read_to_end(&mut buf)
                .map_err(|e| VieneuPostError::Read(e.to_string()))?;
            Ok(buf)
        }
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            Err(VieneuPostError::Status(
                code,
                body.chars().take(200).collect::<String>(),
            ))
        }
        Err(ureq::Error::Transport(t)) => Err(VieneuPostError::Transport(t.to_string())),
    }
}

#[derive(Serialize)]
struct HealthResponse<'a> {
    status: &'a str,
    runtime: &'a str,
    vieneu_upstream: String,
    device: &'a str,
    rvc_loaded_in_memory: bool,
    safetensors_found: bool,
    index_safetensors_found: bool,
    contentvec_onnx_found: bool,
    rmvpe_onnx_found: bool,
    idle_unload_seconds: u64,
}

async fn health(State(st): State<Arc<AppState>>) -> impl IntoResponse {
    let (m_ok, i_ok, cv_ok, rm_ok) = st.rvc.asset_status();
    Json(HealthResponse {
        status: "ok",
        runtime: "pure-rust-candle+ort",
        vieneu_upstream: st.vieneu_url.clone(),
        device: st.rvc.device_label(),
        rvc_loaded_in_memory: st.rvc.is_loaded().await,
        safetensors_found: m_ok,
        index_safetensors_found: i_ok,
        contentvec_onnx_found: cv_ok,
        rmvpe_onnx_found: rm_ok,
        idle_unload_seconds: st.profile.rvc_inference_defaults.idle_unload_seconds,
    })
}

/// Làm sạch văn bản trước khi đưa vào VieNeu-TTS-Rust: bỏ tag `[exp:...]` / `[emotion:...]`,
/// tag ngữ điệu `[trêu]...[/]`, cú pháp markdown và gộp khoảng trắng thừa.
fn sanitize_spoken_input(raw: &str) -> String {
    let mut no_links = String::with_capacity(raw.len());
    let mut rest = raw;
    // Markdown links [nhãn](url) -> nhãn
    while let Some(open) = rest.find('[') {
        no_links.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        if let Some(close) = after.find(']') {
            let inner = &after[..close];
            let tail = &after[close + 1..];
            if tail.starts_with('(') {
                if let Some(pclose) = tail.find(')') {
                    no_links.push_str(inner);
                    rest = &tail[pclose + 1..];
                    continue;
                }
            }
            // Bỏ mọi cụm trong ngoặc vuông (tag cảm xúc, tag prosody, cue không lời...)
            rest = tail;
        } else {
            rest = "";
        }
    }
    no_links.push_str(rest);

    let mut out = String::with_capacity(no_links.len());
    for line in no_links.lines() {
        let trimmed = line.trim_start_matches(|c: char| c == '#' || c == '>' || c == '-' || c == '*' || c == ' ');
        for ch in trimmed.chars() {
            if matches!(ch, '*' | '`' | '~' | '|') {
                continue;
            }
            out.push(ch);
        }
        out.push(' ');
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn wav_response(body: Vec<u8>, extra: &[(&'static str, String)]) -> Response {
    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "audio/wav")
        .header(header::CACHE_CONTROL, "no-store");
    for (k, v) in extra {
        let clean: String = v
            .chars()
            .map(|c| if c.is_ascii_graphic() || c == ' ' { c } else { '?' })
            .collect();
        builder = builder.header(*k, clean);
    }
    builder
        .body(Body::from(body))
        .unwrap_or_else(|_| (StatusCode::INTERNAL_SERVER_ERROR, "response build error").into_response())
}

async fn speech(
    State(st): State<Arc<AppState>>,
    Json(req): Json<SpeechRequest>,
) -> Response {
    let started = Instant::now();
    let clean_input = sanitize_spoken_input(&req.input);
    if clean_input.is_empty() {
        return (StatusCode::BAD_REQUEST, "input rỗng").into_response();
    }

    let preset = st.profile.resolve_emotion(req.emotion.as_deref());
    let base_voice = req
        .vieneu_base_voice
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&st.default_base_voice);
    let speed = req.speed.unwrap_or(preset.vieneu_speed);

    let payload = serde_json::json!({
        "model": req.model,
        "input": clean_input,
        "voice": base_voice,
        "response_format": "wav",
        "speed": speed,
    });

    let upstream_url = format!("{}/v1/audio/speech", st.vieneu_url);
    let vieneu_started = Instant::now();
    let base_wav = {
        let http = st.http.clone();
        let url = upstream_url.clone();
        let body = payload.clone();
        match tokio::task::spawn_blocking(move || post_vieneu(&http, &url, &body)).await {
            Ok(Ok(bytes)) => bytes,
            Ok(Err(VieneuPostError::Status(code, _))) => {
                return (
                    StatusCode::BAD_GATEWAY,
                    format!("VieNeu-TTS-Rust trả mã lỗi {code}"),
                )
                    .into_response()
            }
            Ok(Err(VieneuPostError::Read(e))) => {
                return (StatusCode::BAD_GATEWAY, format!("Đọc audio VieNeu lỗi: {e}")).into_response()
            }
            Ok(Err(VieneuPostError::Transport(e))) => {
                return (
                    StatusCode::BAD_GATEWAY,
                    format!("Không gọi được VieNeu-TTS-Rust: {e}"),
                )
                    .into_response()
            }
            Err(e) => {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Lỗi luồng gọi VieNeu: {e}"),
                )
                    .into_response()
            }
        }
    };
    let vieneu_ms = vieneu_started.elapsed().as_millis() as u64;

    let use_rvc = req.enable_rvc.unwrap_or(st.rvc_enabled_default);
    if !use_rvc {
        let rvc_ms = 0u64;
        return wav_response(
            base_wav,
            &[
                ("x-sparkle-rvc", "0".to_string()),
                ("x-vieneu-ms", vieneu_ms.to_string()),
                ("x-rvc-ms", rvc_ms.to_string()),
                ("x-total-ms", started.elapsed().as_millis().to_string()),
                ("x-sample-rate", "48000".to_string()),
                ("x-vieneu-voice", base_voice.to_string()),
                ("x-device", st.rvc.device_label().to_string()),
            ],
        );
    }

    let f0_up_key = (req.f0_up_key.unwrap_or(preset.f0_up_key) + req.f0_offset.unwrap_or(0))
        .clamp(-2, 0);
    let index_rate = (req.index_rate.unwrap_or(preset.index_rate) + req.index_offset.unwrap_or(0.0))
        .clamp(0.0, 1.0);
    let protect = (req.protect.unwrap_or(preset.protect) + req.protect_offset.unwrap_or(0.0))
        .clamp(0.0, 0.5);

    let rvc_started = Instant::now();
    match st.rvc.convert_wav(&base_wav, f0_up_key, index_rate, protect).await {
        Ok(sparkle_wav) => {
            let rvc_ms = rvc_started.elapsed().as_millis() as u64;
            wav_response(
                sparkle_wav,
                &[
                    ("x-sparkle-rvc", "1".to_string()),
                    ("x-vieneu-ms", vieneu_ms.to_string()),
                    ("x-rvc-ms", rvc_ms.to_string()),
                    ("x-total-ms", started.elapsed().as_millis().to_string()),
                    ("x-sample-rate", "48000".to_string()),
                    ("x-vieneu-voice", base_voice.to_string()),
                    ("x-device", st.rvc.device_label().to_string()),
                ],
            )
        }
        Err(e) => {
            tracing::warn!("RVC fallback về VieNeu gốc: {e:#}");
            let rvc_ms = rvc_started.elapsed().as_millis() as u64;
            wav_response(
                base_wav,
                &[
                    ("x-sparkle-rvc", "0".to_string()),
                    ("x-sparkle-rvc-fallback", format!("{e:#}")),
                    ("x-vieneu-ms", vieneu_ms.to_string()),
                    ("x-rvc-ms", rvc_ms.to_string()),
                    ("x-total-ms", started.elapsed().as_millis().to_string()),
                    ("x-sample-rate", "48000".to_string()),
                    ("x-vieneu-voice", base_voice.to_string()),
                    ("x-device", st.rvc.device_label().to_string()),
                ],
            )
        }
    }
}

// ---------------------------------------------------------------------------
// Offline pre-render (`sparkle-rvc-rust --prerender ...`)
// ---------------------------------------------------------------------------
//
// Fixed non-chat dialogue lines are rendered ahead of time through the exact same
// Pure-Rust pipeline (VieNeu-TTS-Rust -> Sparkle RVC v2) and written to
// `assets/voice/sparkle_prebuilt/wav/<fnv64>.wav` with a JSON manifest keyed by
// the FNV-1a 64-bit hash of the whitespace-normalized line. The web client plays
// these WAVs directly without calling `/api/tts`; only dynamic chat goes live.
//
// Required conversion params (per product spec for prebuilt lines):
//   f0_up_key  = preset pitch clamped to [-2, 0]
//   index_rate = 1.0  (maximum similarity to the target Sparkle voice)
//   protect    = 0.0

#[derive(Debug, Deserialize)]
struct CatalogFile {
    #[serde(default)]
    items: Vec<CatalogItem>,
}

#[derive(Debug, Deserialize)]
struct CatalogItem {
    text: String,
    #[serde(default)]
    emotion: Option<String>,
    #[serde(default)]
    preset: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PrebuiltDefaults {
    f0_up_key_min: i32,
    f0_up_key_max: i32,
    index_rate: f32,
    protect: f32,
    sample_rate: u32,
}

impl Default for PrebuiltDefaults {
    fn default() -> Self {
        Self {
            f0_up_key_min: -2,
            f0_up_key_max: 0,
            index_rate: 1.0,
            protect: 0.0,
            sample_rate: 48000,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PrebuiltEntry {
    text: String,
    file: String,
    #[serde(default)]
    emotion: String,
    #[serde(default)]
    preset: String,
    f0_up_key: i32,
    index_rate: f32,
    protect: f32,
    sample_rate: u32,
    duration_ms: u64,
    #[serde(default)]
    vieneu_ms: u64,
    #[serde(default)]
    rvc_ms: u64,
    #[serde(default)]
    bytes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PrebuiltManifest {
    version: u32,
    generator: String,
    defaults: PrebuiltDefaults,
    entries: BTreeMap<String, PrebuiltEntry>,
}

impl Default for PrebuiltManifest {
    fn default() -> Self {
        Self {
            version: 1,
            generator: "sparkle-rvc-rust --prerender (Pure-Rust VieNeu-TTS-Rust + RVC v2)".to_string(),
            defaults: PrebuiltDefaults::default(),
            entries: BTreeMap::new(),
        }
    }
}

fn fnv1a64_hex(text: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in text.as_bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}")
}

fn normalize_line_key(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn preset_key_for(raw: Option<&str>) -> String {
    let s = raw.unwrap_or("").trim().to_lowercase();
    match s.as_str() {
        "default_playful" | "teasing_smug" | "excited_win" | "shy_blush" | "calm_mysterious" => {
            return s
        }
        "" => return "default_playful".to_string(),
        _ => {}
    }
    if s.contains("smug")
        || s.contains("teas")
        || s.contains("winktease")
        || s.contains("tongue")
        || s.contains("trick")
        || s.contains("proud")
        || s.contains("smirk")
        || s.contains("trêu")
        || s == "tinhnghich"
    {
        "teasing_smug".to_string()
    } else if s.contains("excited")
        || s.contains("starry")
        || (s.contains("win") && !s.contains("wink"))
        || s.contains("laugh")
        || s.contains("sparkle")
        || s.contains("victory")
        || s.contains("celebrat")
        || s.contains("cheer")
        || s.contains("phấn")
        || s.contains("vui")
    {
        "excited_win".to_string()
    } else if s.contains("shy")
        || s.contains("blush")
        || s.contains("pout")
        || s.contains("embarrass")
        || s.contains("timid")
        || s.contains("bashful")
        || s.contains("kiss")
        || s.contains("ngượng")
        || s.contains("thẹn")
    {
        "shy_blush".to_string()
    } else if s.contains("calm")
        || s.contains("mysterious")
        || s.contains("serious")
        || s.contains("angry")
        || s.contains("surpris")
        || s.contains("sad")
        || s.contains("bí ẩn")
        || s.contains("nghiêm")
    {
        "calm_mysterious".to_string()
    } else {
        "default_playful".to_string()
    }
}

fn arg_value(args: &[String], name: &str) -> Option<String> {
    args.iter()
        .position(|a| a == name)
        .and_then(|i| args.get(i + 1))
        .cloned()
}

fn wav_duration_ms(wav: &[u8]) -> u64 {
    let cursor = std::io::Cursor::new(wav);
    let Ok(reader) = hound::WavReader::new(cursor) else {
        return 0;
    };
    let spec = reader.spec();
    let channels = spec.channels.max(1) as u64;
    let sr = spec.sample_rate.max(1) as u64;
    (reader.len() as u64 * 1000) / (sr * channels)
}

fn save_manifest_atomic(path: &Path, manifest: &PrebuiltManifest) -> anyhow::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(manifest)?)?;
    if path.exists() {
        let _ = std::fs::remove_file(path);
    }
    std::fs::rename(&tmp, path)?;
    Ok(())
}

async fn run_prerender(args: &[String]) -> anyhow::Result<()> {
    let catalog_path = PathBuf::from(
        arg_value(args, "--catalog").ok_or_else(|| anyhow::anyhow!("--prerender needs --catalog <json>"))?,
    );
    let out_dir = PathBuf::from(
        arg_value(args, "--out").unwrap_or_else(|| "prebuilt".to_string()),
    );
    let manifest_path = arg_value(args, "--manifest")
        .map(PathBuf::from)
        .unwrap_or_else(|| out_dir.join("manifest.json"));
    let force = args.iter().any(|a| a == "--force");
    let limit: Option<usize> = arg_value(args, "--limit").and_then(|v| v.parse().ok());

    let model_dir = PathBuf::from(std::env::var("SPARKLE_RVC_DIR").unwrap_or_else(|_| "./models".into()));
    let profile_path = PathBuf::from(
        std::env::var("SPARKLE_VOICE_PROFILE").unwrap_or_else(|_| "./sparkle_voice_profile.json".into()),
    );
    let vieneu_url = std::env::var("VIENEU_BASE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:8000".into())
        .trim_end_matches('/')
        .to_string();
    let default_base_voice =
        std::env::var("VIENEU_FEMALE_BASE_VOICE").unwrap_or_else(|_| "truc_ly".into());
    let use_cuda = std::env::var("SPARKLE_RVC_CUDA")
        .map(|v| !(v == "0" || v.eq_ignore_ascii_case("false")))
        .unwrap_or(true);

    let profile = VoiceProfile::load(&profile_path)?;
    let rvc = LazyRvcPipeline::new(model_dir, profile.clone(), use_cuda)?;
    let catalog_raw = std::fs::read_to_string(&catalog_path)?;
    let catalog: CatalogFile = serde_json::from_str(&catalog_raw)?;
    let items: Vec<CatalogItem> = match limit {
        Some(n) => catalog.items.into_iter().take(n).collect(),
        None => catalog.items,
    };

    let mut manifest: PrebuiltManifest = if manifest_path.is_file() {
        std::fs::read_to_string(&manifest_path)
            .ok()
            .and_then(|s| serde_json::from_str::<PrebuiltManifest>(&s).ok())
            .unwrap_or_default()
    } else {
        PrebuiltManifest::default()
    };
    manifest.defaults = PrebuiltDefaults::default();

    std::fs::create_dir_all(out_dir.join("wav"))?;
    let http = ureq::AgentBuilder::new()
        .timeout_connect(std::time::Duration::from_secs(3))
        .timeout_read(std::time::Duration::from_secs(300))
        .timeout_write(std::time::Duration::from_secs(30))
        .build();

    tracing::info!(
        "prerender: {} lines from {} -> {} (resume={})",
        items.len(),
        catalog_path.display(),
        out_dir.display(),
        !force
    );

    let mut generated = 0usize;
    let mut skipped = 0usize;
    let mut failed: Vec<(String, String)> = Vec::new();
    let total = items.len();

    for (idx, item) in items.iter().enumerate() {
        let norm = normalize_line_key(&item.text);
        let clean = sanitize_spoken_input(&item.text);
        if norm.is_empty() || clean.is_empty() {
            skipped += 1;
            continue;
        }
        let key = fnv1a64_hex(&norm);
        let rel_file = format!("wav/{key}.wav");
        let wav_path = out_dir.join(&rel_file);
        if !force {
            if let Some(existing) = manifest.entries.get(&key) {
                if wav_path.is_file() && wav_path.metadata().map(|m| m.len() > 44).unwrap_or(false) {
                    skipped += 1;
                    continue;
                }
                let _ = existing;
            }
        }

        let preset_key = item
            .preset
            .as_deref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| preset_key_for(item.emotion.as_deref()));
        let preset = profile.resolve_emotion(Some(&preset_key));
        let f0_up_key = preset.f0_up_key.clamp(-2, 0);
        let index_rate = 1.0f32;
        let protect = 0.0f32;

        let payload = VieNeuPayload {
            model: "vieneu-v3-turbo",
            input: &clean,
            voice: &default_base_voice,
            response_format: "wav",
            speed: preset.vieneu_speed,
        };
        let url = format!("{vieneu_url}/v1/audio/speech");
        let vieneu_started = Instant::now();
        let base_wav = match post_vieneu(&http, &url, &payload) {
            Ok(b) => b,
            Err(err) => {
                let msg = err.message();
                eprintln!("[prerender] {}/{total} FAIL key={key} {msg}", idx + 1);
                failed.push((key, msg));
                continue;
            }
        };
        let vieneu_ms = vieneu_started.elapsed().as_millis() as u64;

        let rvc_started = Instant::now();
        let sparkle_wav = match rvc
            .convert_wav(&base_wav, f0_up_key, index_rate, protect)
            .await
        {
            Ok(w) => w,
            Err(e) => {
                let msg = format!("RVC error: {e:#}");
                eprintln!("[prerender] {}/{total} FAIL key={key} {msg}", idx + 1);
                failed.push((key, msg));
                continue;
            }
        };
        let rvc_ms = rvc_started.elapsed().as_millis() as u64;

        let tmp_path = wav_path.with_extension("wav.tmp");
        let _ = std::fs::remove_file(&wav_path);
        if let Err(e) = std::fs::write(&tmp_path, &sparkle_wav).and_then(|_| std::fs::rename(&tmp_path, &wav_path)) {
            let msg = format!("write wav error: {e}");
            eprintln!("[prerender] {}/{total} FAIL key={key} {msg}", idx + 1);
            failed.push((key, msg));
            continue;
        }

        let duration_ms = wav_duration_ms(&sparkle_wav);
        manifest.entries.insert(
            key.clone(),
            PrebuiltEntry {
                text: norm.clone(),
                file: rel_file,
                emotion: item.emotion.clone().unwrap_or_default(),
                preset: preset_key,
                f0_up_key,
                index_rate,
                protect,
                sample_rate: 48000,
                duration_ms,
                vieneu_ms,
                rvc_ms,
                bytes: sparkle_wav.len(),
            },
        );
        generated += 1;
        if let Err(e) = save_manifest_atomic(&manifest_path, &manifest) {
            eprintln!("[prerender] WARN manifest save failed: {e}");
        }
        if generated <= 3 || generated % 10 == 0 {
            println!(
                "[prerender] {}/{total} key={key} f0={f0_up_key} idx={index_rate:.2} prot={protect:.2} vieNeu={vieneu_ms}ms rvc={rvc_ms}ms dur={duration_ms}ms",
                idx + 1
            );
        }
    }

    save_manifest_atomic(&manifest_path, &manifest)?;
    println!(
        "[prerender] DONE total={total} generated={generated} skipped={skipped} failed={} entries={} manifest={}",
        failed.len(),
        manifest.entries.len(),
        manifest_path.display()
    );
    if !failed.is_empty() {
        for (key, msg) in failed.iter().take(20) {
            eprintln!("  failed {key}: {msg}");
        }
        anyhow::bail!("prerender finished with {} failures", failed.len());
    }
    Ok(())
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(std::env::var("RUST_LOG").unwrap_or_else(|_| "info".into()))
        .init();

    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--prerender") {
        return run_prerender(&args).await;
    }

    let model_dir = PathBuf::from(std::env::var("SPARKLE_RVC_DIR").unwrap_or_else(|_| "./models".into()));
    let profile_path = PathBuf::from(
        std::env::var("SPARKLE_VOICE_PROFILE").unwrap_or_else(|_| "./sparkle_voice_profile.json".into()),
    );
    let vieneu_url = std::env::var("VIENEU_BASE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:8000".into())
        .trim_end_matches('/')
        .to_string();
    let default_base_voice =
        std::env::var("VIENEU_FEMALE_BASE_VOICE").unwrap_or_else(|_| "truc_ly".into());
    let use_cuda = std::env::var("SPARKLE_RVC_CUDA")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(true);
    let rvc_enabled_default = std::env::var("SPARKLE_RVC_ENABLED")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(true);
    let bind_addr = std::env::var("SPARKLE_RVC_BIND").unwrap_or_else(|_| "127.0.0.1:8010".into());

    let profile = VoiceProfile::load(&profile_path)?;
    let rvc = LazyRvcPipeline::new(model_dir, profile.clone(), use_cuda)?;
    let state = Arc::new(AppState {
        http: ureq::AgentBuilder::new()
            .timeout_connect(std::time::Duration::from_secs(3))
            .timeout_read(std::time::Duration::from_secs(300))
            .timeout_write(std::time::Duration::from_secs(30))
            .build(),
        vieneu_url,
        default_base_voice,
        rvc_enabled_default,
        profile,
        rvc,
    });

    // Tác vụ nền giải phóng VRAM khi không nói sau idle_unload_seconds
    let reaper_state = Arc::clone(&state);
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(5));
        loop {
            tick.tick().await;
            reaper_state.rvc.unload_if_idle().await;
        }
    });

    let app = Router::new()
        .route("/health", get(health))
        .route("/v1/audio/speech", post(speech))
        .with_state(state);

    tracing::info!("sparkle-rvc-rust lắng nghe tại http://{bind_addr} (device={})", app_state_device(&app));
    let listener = tokio::net::TcpListener::bind(&bind_addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}

fn app_state_device(_app: &Router) -> &'static str {
    "auto"
}
