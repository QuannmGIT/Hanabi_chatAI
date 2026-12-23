use crate::config::VoiceProfile;
use crate::index::SparkleIvfIndex;
use crate::rvc_model::RvcV2Synthesizer;
use anyhow::{bail, Context, Result};
use candle_core::Device;
use ort::environment::Environment;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::TensorRef;
use std::io::Cursor;
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

struct LoadedRuntime {
    synth: RvcV2Synthesizer,
    index: Option<SparkleIvfIndex>,
    contentvec: Session,
    rmvpe: Session,
    last_used: Instant,
}

/// Quản lý Lazy-Load + tự động giải phóng VRAM/RAM sau `idle_unload_seconds` nhàn rỗi.
pub struct LazyRvcPipeline {
    model_dir: PathBuf,
    profile: VoiceProfile,
    /// CUDA đã khả dụng lúc khởi động? `Device` thật được tạo bên trong `LoadedRuntime`
    /// và giải phóng hoàn toàn (kể cả CUDA context + VRAM) khi auto-unload do nhàn rỗi.
    cuda: bool,
    env: Environment,
    state: Mutex<Option<LoadedRuntime>>,
}

impl LazyRvcPipeline {
    pub fn new(model_dir: PathBuf, profile: VoiceProfile, use_cuda: bool) -> Result<Self> {
        let cuda = if use_cuda {
            match Device::new_cuda(0) {
                // Thử tạo rồi thả ngay để xác nhận CUDA khả dụng mà không giữ VRAM khi chưa nói.
                Ok(probe) => {
                    drop(probe);
                    true
                }
                Err(e) => {
                    tracing::warn!("Không khởi tạo được CUDA ({}), chuyển sang CPU", e);
                    false
                }
            }
        } else {
            false
        };
        let env = create_ort_env()?;
        Ok(Self {
            model_dir,
            profile,
            cuda,
            env,
            state: Mutex::new(None),
        })
    }

    pub fn device_label(&self) -> &'static str {
        if self.cuda { "cuda:0" } else { "cpu" }
    }

    pub async fn is_loaded(&self) -> bool {
        self.state.lock().await.is_some()
    }

    /// Resolves an optional environment override for a model file (absolute path, or
    /// relative to the model directory) so variants like ONNX FP16/INT8 can be A/B tested
    /// without touching the original files or the persisted profile.
    fn resolve_override(&self, env_key: &str, configured: &str) -> PathBuf {
        match std::env::var(env_key) {
            Ok(v) if !v.trim().is_empty() => {
                let p = PathBuf::from(v.trim());
                if p.is_absolute() {
                    p
                } else {
                    self.model_dir.join(p)
                }
            }
            _ => self.model_dir.join(configured),
        }
    }

    fn contentvec_path(&self) -> PathBuf {
        // Prefer the pre-quantized INT8 ContentVec when it sits next to the original:
        // ~3.1x smaller on disk, ~290 MB lower RSS, 1.5-2x faster CPU MatMul. The original
        // `contentvec.onnx` is kept untouched as fallback; env override still wins.
        let env_override = std::env::var("SPARKLE_RVC_CONTENTVEC_ONNX")
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false);
        if !env_override {
            let int8 = self.model_dir.join("contentvec.int8.onnx");
            if int8.exists() {
                return int8;
            }
        }
        self.resolve_override(
            "SPARKLE_RVC_CONTENTVEC_ONNX",
            &self.profile.rvc_model.contentvec_onnx_file,
        )
    }

    fn rmvpe_path(&self) -> PathBuf {
        self.resolve_override(
            "SPARKLE_RVC_RMVPE_ONNX",
            &self.profile.rvc_model.rmvpe_onnx_file,
        )
    }

    pub fn asset_status(&self) -> (bool, bool, bool, bool) {
        let m = &self.profile.rvc_model;
        (
            self.model_dir.join(&m.safetensors_file).exists(),
            self.model_dir.join(&m.index_safetensors_file).exists(),
            self.contentvec_path().exists(),
            self.rmvpe_path().exists(),
        )
    }

    pub async fn unload_if_idle(&self) {
        let timeout = Duration::from_secs(self.profile.rvc_inference_defaults.idle_unload_seconds);
        if timeout.is_zero() {
            return;
        }
        let mut guard = self.state.lock().await;
        if let Some(rt) = guard.as_ref() {
            if rt.last_used.elapsed() >= timeout {
                tracing::info!("Giải phóng VRAM/RAM RVC v2 do nhàn rỗi > {}s", timeout.as_secs());
                // Drop toàn bộ runtime (Candle tensors + CUDA device/context + ORT sessions)
                // để trả VRAM về cho cảnh 3D; lần nói sau sẽ nạp lại lazily.
                *guard = None;
            }
        }
    }

    fn load_runtime(&self) -> Result<LoadedRuntime> {
        let m = &self.profile.rvc_model;
        let st_path = self.model_dir.join(&m.safetensors_file);
        let idx_path = self.model_dir.join(&m.index_safetensors_file);
        let cv_path = self.contentvec_path();
        let rmvpe_path = self.rmvpe_path();
        tracing::info!(
            "RVC ONNX models: contentvec={} rmvpe={}",
            cv_path.file_name().and_then(|s| s.to_str()).unwrap_or("?"),
            rmvpe_path.file_name().and_then(|s| s.to_str()).unwrap_or("?"),
        );

        if !st_path.exists() {
            bail!("Thiếu model RVC {} trong {}", m.safetensors_file, self.model_dir.display());
        }
        if !cv_path.exists() || !rmvpe_path.exists() {
            bail!(
                "Thiếu model ONNX nền ({} hoặc {}) trong {}",
                cv_path.display(),
                rmvpe_path.display(),
                self.model_dir.display()
            );
        }

        let device = if self.cuda {
            Device::new_cuda(0).context("Không tạo được CUDA device cho Sparkle RVC v2")?
        } else {
            Device::Cpu
        };

        // Nạp song song: Candle synth (mmap safetensors) trên luồng hiện tại, index mmap +
        // hai session ORT (ContentVec, RMVPE) trên các luồng scoped riêng để giảm cold start.
        let env = self.env.clone();
        let (synth_res, index_res, contentvec_res, rmvpe_res) = std::thread::scope(|scope| {
            let h_idx = scope.spawn(|| {
                if idx_path.exists() {
                    SparkleIvfIndex::load(&idx_path).map(Some)
                } else {
                    Ok(None)
                }
            });
            let env_cv = env.clone();
            let cv_p = cv_path.clone();
            let h_cv = scope.spawn(move || build_ort_session(&env_cv, &cv_p, "contentvec"));
            let env_rm = env.clone();
            let rm_p = rmvpe_path.clone();
            let h_rm = scope.spawn(move || build_ort_session(&env_rm, &rm_p, "rmvpe"));

            let synth = RvcV2Synthesizer::load(&st_path, device);
            let index = h_idx
                .join()
                .unwrap_or_else(|_| Err(anyhow::anyhow!("Luồng nạp index RVC gặp panic")));
            let contentvec = h_cv
                .join()
                .unwrap_or_else(|_| Err(anyhow::anyhow!("Luồng nạp ContentVec gặp panic")));
            let rmvpe = h_rm
                .join()
                .unwrap_or_else(|_| Err(anyhow::anyhow!("Luồng nạp RMVPE gặp panic")));
            (synth, index, contentvec, rmvpe)
        });

        Ok(LoadedRuntime {
            synth: synth_res?,
            index: index_res?,
            contentvec: contentvec_res?,
            rmvpe: rmvpe_res?,
            last_used: Instant::now(),
        })
    }

    /// Chuyển đổi buffer WAV từ VieNeu-TTS-Rust (48 kHz) sang giọng Sparkle (WAV 48 kHz).
    pub async fn convert_wav(
        &self,
        wav_bytes: &[u8],
        f0_up_key: i32,
        index_rate: f32,
        protect: f32,
    ) -> Result<Vec<u8>> {
        let (samples_in, sr_in) = decode_wav_mono(wav_bytes)?;
        if samples_in.is_empty() {
            bail!("WAV đầu vào rỗng");
        }
        // Tiền xử lý giống legacy `tts_rvc.rs`:
        // 48k -> 16k bằng windowed-sinc (khử aliasing), cắt im lặng, chuẩn hóa đỉnh 0.80, pad 0.25s.
        let mut audio_16k = resample_sinc(&samples_in, sr_in as usize, 16000);
        audio_16k = trim_silence(&audio_16k, 16000, 0.004, 50).to_vec();
        if audio_16k.len() < 320 {
            bail!("Audio đầu vào quá ngắn");
        }
        let peak_in = audio_16k.iter().fold(0.0f32, |m, &x| m.max(x.abs()));
        if peak_in > 1e-4 {
            let g = 0.80 / peak_in;
            for x in &mut audio_16k {
                *x *= g;
            }
        }

        // Đệm 0.25s im lặng mỗi đầu (giống pipeline huấn luyện RVC v2) để ContentVec/RMVPE ổn định mép câu.
        let pad = 4000usize;
        let mut padded = vec![0f32; audio_16k.len() + pad * 2];
        padded[pad..pad + audio_16k.len()].copy_from_slice(&audio_16k);
        drop(audio_16k);

        let mut guard = self.state.lock().await;
        if guard.is_none() {
            tracing::info!("Đang nạp Sparkle RVC v2 (Pure-Rust Candle + Dynamic ORT)...");
            *guard = Some(self.load_runtime()?);
        }
        let rt = guard.as_mut().unwrap();
        rt.last_used = Instant::now();

        let eff_index_rate = index_rate.clamp(0.0, 1.0);
        let eff_protect = protect.clamp(0.0, 0.5);

        // 1. Trích xuất ContentVec 768-dim (50 Hz) + F0 RMVPE (100 Hz) song song trên 2
        // session ORT độc lập (mỗi session inter_op=1, intra_op=SPARKLE_RVC_ORT_THREADS).
        let (cv_res, rm_res) = std::thread::scope(|scope| {
            let LoadedRuntime { contentvec, rmvpe, .. } = rt;
            let padded_ref = &padded;
            let h_cv = scope.spawn(move || run_contentvec(contentvec, padded_ref));
            let h_rm = scope.spawn(move || run_rmvpe(rmvpe, padded_ref));
            let cv = h_cv
                .join()
                .unwrap_or_else(|_| Err(anyhow::anyhow!("Luồng ContentVec gặp panic")));
            let rm = h_rm
                .join()
                .unwrap_or_else(|_| Err(anyhow::anyhow!("Luồng RMVPE gặp panic")));
            (cv, rm)
        });
        let (u12_50hz, frames50) = cv_res?;
        let f0_all = rm_res?;
        if frames50 == 0 {
            bail!("ContentVec không trả về khung đặc trưng nào");
        }
        if let Ok(dir) = std::env::var("SPARKLE_RVC_DEBUG_DIR") {
            if !dir.is_empty() {
                let _ = std::fs::write(PathBuf::from(dir).join("pipe_u12.bin"), bytemuck_cast(&u12_50hz));
            }
        }

        // 2. Pha trộn chỉ mục giọng Sparkle (Pure-Rust IVF-Flat) ở 50 Hz
        let use_index = rt.index.is_some() && eff_index_rate > 1e-4;
        let u12_indexed_owned: Option<Vec<f32>> = if use_index {
            Some(rt.index.as_ref().unwrap().blend_features(
                &u12_50hz,
                frames50,
                eff_index_rate,
                self.profile.rvc_inference_defaults.nprobe,
            ))
        } else {
            None
        };
        let u12_indexed: &[f32] = u12_indexed_owned.as_deref().unwrap_or(&u12_50hz);

        // 3. Nội suy 2x (50 Hz -> 100 Hz) chuẩn RVC v2
        let mut feats_100 = interpolate_feats_2x(u12_indexed, frames50, 768);
        let orig_100 = if use_index && eff_protect < 0.5 {
            Some(interpolate_feats_2x(&u12_50hz, frames50, 768))
        } else {
            None
        };
        drop(u12_50hz);
        drop(u12_indexed_owned);

        // 4. Bù quãng giọng + humanize F0 (legacy)
        let frames = (frames50 * 2).min(f0_all.len());
        if frames == 0 {
            bail!("RMVPE không trả về khung cao độ nào");
        }
        feats_100.truncate(frames * 768);
        let defaults = &self.profile.rvc_inference_defaults;
        let shift_st = (f0_up_key as f32 + defaults.register_comp_semitones).clamp(-6.0, 16.0);
        let f0_hz = humanize_f0(
            &f0_all[..frames],
            shift_st,
            defaults.f0_humanize,
            defaults.vibrato_semitones,
            defaults.bounce_ratio,
            defaults.f0_min_hz,
            defaults.f0_max_hz,
        );

        // 5. Bảo vệ phụ âm vô thanh (`protect`): trộn về đặc trưng gốc khi không có cao độ
        if let Some(orig) = orig_100.as_ref() {
            for t in 0..frames {
                if f0_hz[t] <= 0.0 {
                    let row_b = &mut feats_100[t * 768..(t + 1) * 768];
                    let row_o = &orig[t * 768..(t + 1) * 768];
                    for j in 0..768 {
                        row_b[j] = row_b[j] * eff_protect + row_o[j] * (1.0 - eff_protect);
                    }
                }
            }
        }

        // 6. Lượng tử hóa F0 sang mel-pitch rời rạc 0..255 chuẩn RVC v2
        let pitch_coarse = f0_to_coarse(&f0_hz);

        if let Ok(dir) = std::env::var("SPARKLE_RVC_DEBUG_DIR") {
            if !dir.is_empty() {
                let dir = PathBuf::from(dir);
                let _ = std::fs::write(dir.join("pipe_padded.bin"), bytemuck_cast(&padded));
                let _ = std::fs::write(dir.join("pipe_feats.bin"), bytemuck_cast(&feats_100));
                let _ = std::fs::write(dir.join("pipe_f0.bin"), bytemuck_cast(&f0_hz));
                let pitch_f32: Vec<f32> = pitch_coarse.iter().map(|&p| p as f32).collect();
                let _ = std::fs::write(dir.join("pipe_pitch.bin"), bytemuck_cast(&pitch_f32));
                let _ = std::fs::write(dir.join("pipe_frames.txt"), format!("{} {}", frames, frames50));
            }
        }

        // 7. Chạy bộ tổng hợp Pure-Rust Candle (40 kHz)
        let audio_40k = rt.synth.infer(
            &feats_100,
            &pitch_coarse,
            &f0_hz,
            self.profile.rvc_model.speaker_id,
            defaults.noise_scale,
        )?;
        // Cập nhật mốc nhàn rỗi SAU khi suy luận xong (không tính thời gian inference vào idle).
        rt.last_used = Instant::now();

        // 8. Hậu xử lý giống legacy `tts_rvc.rs`:
        // cắt pad 2 đầu -> studio EQ -> fade -> normalize 0.72 -> trim silence -> sinc 40k->48k.
        let mut audio = audio_40k;
        let trim_out = 9000usize;
        if audio.len() > trim_out * 2 + 400 {
            let end = audio.len() - trim_out;
            audio = audio[trim_out..end].to_vec();
        }
        if defaults.studio_eq {
            apply_sparkle_jp_studio_eq(&mut audio, 40000.0);
        }
        let fade = 600usize.min(audio.len() / 4);
        if fade > 1 {
            for i in 0..fade {
                let ramp = i as f32 / (fade - 1) as f32;
                audio[i] *= ramp;
                let end_i = audio.len() - 1 - i;
                audio[end_i] *= ramp;
            }
        }
        let peak = audio.iter().fold(0.0f32, |m, &x| m.max(x.abs()));
        if peak > 0.01 {
            let gain = (0.72 / peak).min(3.0);
            for x in &mut audio {
                *x = (*x * gain).clamp(-0.95, 0.95);
            }
        }
        let trimmed = trim_silence(&audio, 40000, 0.004, 30);
        let src_sr = self.profile.rvc_model.sample_rate as usize;
        let out_sr = self.profile.rvc_inference_defaults.resample_sr;
        let audio_out = resample_sinc(trimmed, src_sr, out_sr as usize);
        encode_wav_pcm16(&audio_out, out_sr)
    }
}

fn bytemuck_cast(v: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(v.len() * 4);
    for &x in v {
        out.extend_from_slice(&x.to_le_bytes());
    }
    out
}

fn create_ort_env() -> Result<Environment> {
    let dll = std::env::var("ORT_DYLIB_PATH")
        .ok()
        .map(|s| s.trim().trim_matches('"').to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            let exe_dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
            [
                "onnxruntime.dll",
                "runtime/onnxruntime.dll",
                "runtime/onnxruntime.so",
                "libonnxruntime.so",
                "libonnxruntime.dylib",
            ]
            .iter()
            .map(|rel| exe_dir.join(rel))
            .find(|p| p.exists())
        });
    let builder = match dll {
        Some(path) => ort::init_from(&path).with_context(|| {
            format!(
                "Không nạp được ONNX Runtime động từ {} (đặt ORT_DYLIB_PATH đúng đường dẫn)",
                path.display()
            )
        })?,
        None => ort::init(),
    };
    builder
        .with_name("sparkle-rvc-rust")
        .build()
        .context("Không tạo được môi trường ONNX Runtime")
}

/// Builds an ORT session with full graph optimizations and a single inter-op thread
/// (the two sessions themselves already run concurrently on separate OS threads).
fn build_ort_session(env: &Environment, path: &std::path::Path, label: &str) -> Result<Session> {
    let intra = std::env::var("SPARKLE_RVC_ORT_THREADS")
        .ok()
        .and_then(|v| v.trim().parse::<usize>().ok())
        .filter(|&v| v > 0)
        .unwrap_or(4);
    // ort::Error<SessionBuilder> không Send+Sync nên phải đổi sang String trước khi qua anyhow `?`.
    Session::builder(env)
        .map_err(|e| anyhow::anyhow!("ORT builder ({label}): {e}"))?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|e| anyhow::anyhow!("ORT opt-level ({label}): {e}"))?
        .with_intra_threads(intra)
        .map_err(|e| anyhow::anyhow!("ORT intra ({label}): {e}"))?
        .with_inter_threads(1)
        .map_err(|e| anyhow::anyhow!("ORT inter ({label}): {e}"))?
        .with_parallel_execution(false)
        .map_err(|e| anyhow::anyhow!("ORT execution-mode ({label}): {e}"))?
        .commit_from_file(path)
        .map_err(|e| anyhow::anyhow!("Không nạp được {}: {e}", path.display()))
}

fn run_contentvec(session: &mut Session, audio_16k: &[f32]) -> Result<(Vec<f32>, usize)> {
    // contentvec.onnx chuẩn RVC v2: input "audio" [1, N] -> các đầu ra units9 / unit12 / unit12s.
    // Chọn đầu ra 768 chiều `unit12` ([1, T, 768]) thay vì units9 (256 chiều).
    let n = audio_16k.len();
    let input = TensorRef::from_array_view(([1usize, n], audio_16k))?;
    let outputs = session
        .run(ort::inputs!["audio" => input])
        .context("ContentVec chạy thất bại")?;

    let out = outputs
        .get("unit12")
        .or_else(|| outputs.get("unit12s"))
        .unwrap_or(&outputs[0]);
    let (shape, raw) = out.try_extract_tensor::<f32>()?;

    let dim = 768usize;
    let (t50, transposed) = if shape.len() == 3 && shape[2] as usize == dim {
        (shape[1] as usize, false)
    } else if shape.len() == 3 && shape[1] as usize == dim {
        (shape[2] as usize, true)
    } else {
        bail!("ContentVec output shape không như mong đợi: {:?}", shape);
    };

    if t50 == 0 {
        return Ok((Vec::new(), 0));
    }

    if transposed {
        // [1, 768, T] -> [T, 768]
        let mut trans = vec![0.0f32; t50 * dim];
        for c in 0..dim {
            for i in 0..t50 {
                trans[i * dim + c] = raw[c * t50 + i];
            }
        }
        Ok((trans, t50))
    } else {
        Ok((raw[..t50 * dim].to_vec(), t50))
    }
}

fn run_rmvpe(session: &mut Session, audio_16k: &[f32]) -> Result<Vec<f32>> {
    // rmvpe.onnx: inputs "waveform" [1, N] + "threshold" [1] -> output "pitchf" [1, T] (Hz, 100 Hz).
    let n = audio_16k.len();
    let waveform = TensorRef::from_array_view(([1usize, n], audio_16k))?;
    let outputs = if session.inputs().len() >= 2 {
        let threshold_data = [0.03f32];
        let threshold = TensorRef::from_array_view(([1usize], &threshold_data[..]))?;
        session
            .run(ort::inputs!["waveform" => waveform, "threshold" => threshold])
            .context("RMVPE chạy thất bại")?
    } else {
        session
            .run(ort::inputs!["waveform" => waveform])
            .context("RMVPE chạy thất bại")?
    };

    let out = outputs
        .get("pitchf")
        .or_else(|| outputs.get("f0"))
        .unwrap_or(&outputs[0]);
    let (_, f0_raw) = out.try_extract_tensor::<f32>()?;
    Ok(f0_raw.to_vec())
}

fn interpolate_feats_2x(u12: &[f32], frames: usize, dim: usize) -> Vec<f32> {
    let out_frames = frames * 2;
    let mut out = vec![0.0f32; out_frames * dim];
    for t in 0..frames {
        let src = &u12[t * dim..(t + 1) * dim];
        let next = if t + 1 < frames {
            &u12[(t + 1) * dim..(t + 2) * dim]
        } else {
            src
        };
        let dst0 = &mut out[(t * 2) * dim..(t * 2 + 1) * dim];
        dst0.copy_from_slice(src);
        let dst1 = &mut out[(t * 2 + 1) * dim..(t * 2 + 2) * dim];
        for c in 0..dim {
            dst1[c] = 0.5 * (src[c] + next[c]);
        }
    }
    out
}

fn f0_to_coarse(f0: &[f32]) -> Vec<u32> {
    let f0_min = 50.0f32;
    let f0_max = 1100.0f32;
    let mel_min = 1127.0 * (1.0 + f0_min / 700.0).ln();
    let mel_max = 1127.0 * (1.0 + f0_max / 700.0).ln();

    f0.iter()
        .map(|&hz| {
            if hz <= 0.0 {
                1u32
            } else {
                let mel = 1127.0 * (1.0 + hz / 700.0).ln();
                let scaled = (mel - mel_min) * 254.0 / (mel_max - mel_min) + 1.0;
                scaled.round().clamp(1.0, 255.0) as u32
            }
        })
        .collect()
}

fn decode_wav_mono(bytes: &[u8]) -> Result<(Vec<f32>, u32)> {
    let mut reader = hound::WavReader::new(Cursor::new(bytes))?;
    let spec = reader.spec();
    let ch = spec.channels as usize;
    let raw: Vec<f32> = match spec.sample_format {
        hound::SampleFormat::Int => {
            let max_v = ((1i64 << (spec.bits_per_sample - 1)) as f32).max(1.0);
            reader.samples::<i32>().map(|s| s.unwrap_or(0) as f32 / max_v).collect()
        }
        hound::SampleFormat::Float => {
            reader.samples::<f32>().map(|s| s.unwrap_or(0.0)).collect()
        }
    };
    let mono = if ch <= 1 {
        raw
    } else {
        raw.chunks(ch).map(|c| c.iter().sum::<f32>() / ch as f32).collect()
    };
    Ok((mono, spec.sample_rate))
}

fn encode_wav_pcm16(samples: &[f32], sr: u32) -> Result<Vec<u8>> {
    let mut buf = Cursor::new(Vec::new());
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: sr,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    {
        let mut writer = hound::WavWriter::new(&mut buf, spec)?;
        for &s in samples {
            let clamped = s.clamp(-1.0, 1.0);
            writer.write_sample((clamped * 32767.0) as i16)?;
        }
        writer.finalize()?;
    }
    Ok(buf.into_inner())
}

fn trim_silence(samples: &[f32], sr: usize, thresh: f32, pad_ms: usize) -> &[f32] {
    let first = samples.iter().position(|&x| x.abs() > thresh);
    let last = samples.iter().rposition(|&x| x.abs() > thresh);
    match (first, last) {
        (Some(f), Some(l)) if l >= f => {
            let pad = (sr * pad_ms) / 1000;
            let s = f.saturating_sub(pad);
            let e = (l + 1 + pad).min(samples.len());
            &samples[s..e]
        }
        _ => &samples[0..0],
    }
}

/// Windowed-sinc resampler (Hann window, 12 taps mỗi phía, cutoff 0.92) giống legacy.
fn resample_sinc(input: &[f32], sr_in: usize, sr_out: usize) -> Vec<f32> {
    if input.is_empty() || sr_in == sr_out {
        return input.to_vec();
    }
    let ratio = sr_out as f64 / sr_in as f64;
    let out_len = ((input.len() as f64) * ratio).round() as usize;
    let mut out = vec![0.0f32; out_len];
    let taps = 12isize;
    let cutoff = ratio.min(1.0) * 0.92;

    for i in 0..out_len {
        let src_pos = (i as f64) / ratio;
        let center = src_pos.floor() as isize;
        let mut acc = 0.0f64;
        let mut wsum = 0.0f64;
        for k in -taps..=taps {
            let idx = center + k;
            if idx < 0 || (idx as usize) >= input.len() {
                continue;
            }
            let x = src_pos - idx as f64;
            let sinc = if x.abs() < 1e-7 {
                1.0
            } else {
                let px = std::f64::consts::PI * cutoff * x;
                px.sin() / px
            };
            let win = 0.5 * (1.0 + (std::f64::consts::PI * (x / (taps as f64 + 1.0))).cos());
            let w = sinc * win;
            acc += (input[idx as usize] as f64) * w;
            wsum += w;
        }
        if wsum.abs() > 1e-8 {
            out[i] = (acc / wsum) as f32;
        }
    }
    out
}

/// Mở rộng quãng giọng + làm mượt log2(F0) + vibrato nhẹ giống legacy `tts_rvc.rs`.
fn humanize_f0(
    raw: &[f32],
    shift_semitones: f32,
    enable_humanize: bool,
    vibrato_st: f32,
    bounce_ratio: f32,
    f0_min_hz: f32,
    f0_max_hz: f32,
) -> Vec<f32> {
    let n = raw.len();
    let shift_log2 = shift_semitones / 12.0;
    let mut out = raw.to_vec();
    let clamp_lo = if f0_min_hz > 0.0 { f0_min_hz } else { 1.0 };
    let clamp_hi = if f0_max_hz > clamp_lo { f0_max_hz } else { 1e9 };
    if !enable_humanize {
        let shift_mul = 2.0f32.powf(shift_log2);
        for x in &mut out {
            if *x > 0.0 {
                *x = (*x * shift_mul).clamp(clamp_lo, clamp_hi);
            }
        }
        return out;
    }

    let mut voiced_logs: Vec<f32> = out
        .iter()
        .filter(|&&v| v > 55.0)
        .map(|&v| v.log2())
        .collect();
    let median_log2 = if !voiced_logs.is_empty() {
        let mid = voiced_logs.len() / 2;
        voiced_logs.select_nth_unstable_by(mid, |a, b| a.total_cmp(b));
        voiced_logs[mid]
    } else {
        8.5
    };

    let mut i = 0;
    let mut seed: u32 = 0x5A17_9E37;
    while i < n {
        if out[i] <= 0.0 {
            i += 1;
            continue;
        }
        let mut j = i;
        while j < n && out[j] > 0.0 {
            j += 1;
        }
        let len = j - i;
        let mut seg: Vec<f32> = out[i..j].to_vec();

        if len >= 3 {
            for k in 1..len - 1 {
                let nb = 0.5 * (seg[k - 1] + seg[k + 1]);
                if nb > 0.0 && (12.0 * (seg[k].max(1.0) / nb).log2()).abs() > 4.5 {
                    seg[k] = nb;
                }
            }
        }

        let mut log_seg: Vec<f32> = seg.iter().map(|&v| v.max(1.0).log2()).collect();
        if len >= 4 {
            let mut smooth = vec![0.0f32; len];
            let k_w = [0.028f32, 0.234, 0.476, 0.234, 0.028];
            for idx in 0..len {
                let mut acc = 0.0f32;
                for (o, &w) in k_w.iter().enumerate() {
                    let s_idx = (idx as isize + o as isize - 2).clamp(0, (len - 1) as isize) as usize;
                    acc += log_seg[s_idx] * w;
                }
                smooth[idx] = acc;
            }
            if len >= 10 && vibrato_st > 0.001 {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                let phase = ((seed >> 8) as f32 / 16777216.0) * 2.0 * std::f32::consts::PI;
                for idx in 0..len {
                    let t_sec = idx as f32 * 0.01;
                    let env = ((t_sec / 0.10).min(1.0) * (((len - idx) as f32) / 4.0).min(1.0))
                        .clamp(0.0, 1.0);
                    let vib = vibrato_st
                        * (2.0 * std::f32::consts::PI * 5.6 * t_sec + phase).sin()
                        * env;
                    smooth[idx] += vib / 12.0;
                }
            }
            log_seg = smooth;
        }

        for k in 0..len {
            let expanded = median_log2 + (log_seg[k] - median_log2) * bounce_ratio + shift_log2;
            out[i + k] = 2.0f32.powf(expanded).clamp(clamp_lo, clamp_hi);
        }
        i = j;
    }
    out
}

fn biquad_filter(samples: &mut [f32], b0: f64, b1: f64, b2: f64, a1: f64, a2: f64) {
    let mut x1 = 0.0f64;
    let mut x2 = 0.0f64;
    let mut y1 = 0.0f64;
    let mut y2 = 0.0f64;
    for s in samples.iter_mut() {
        let x0 = *s as f64;
        let y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1;
        x1 = x0;
        y2 = y1;
        y1 = y0;
        *s = y0 as f32;
    }
}

fn apply_peaking_eq(samples: &mut [f32], sr: f64, freq: f64, q: f64, gain_db: f64) {
    let a = 10.0f64.powf(gain_db / 40.0);
    let w0 = 2.0 * std::f64::consts::PI * freq / sr;
    let alpha = w0.sin() / (2.0 * q);
    let cosw = w0.cos();
    let a0 = 1.0 + alpha / a;
    biquad_filter(
        samples,
        (1.0 + alpha * a) / a0,
        (-2.0 * cosw) / a0,
        (1.0 - alpha * a) / a0,
        (-2.0 * cosw) / a0,
        (1.0 - alpha / a) / a0,
    );
}

fn apply_high_shelf_eq(samples: &mut [f32], sr: f64, freq: f64, gain_db: f64) {
    let a = 10.0f64.powf(gain_db / 40.0);
    let w0 = 2.0 * std::f64::consts::PI * freq / sr;
    let cosw = w0.cos();
    let sinw = w0.sin();
    let alpha = sinw * 0.5 * std::f64::consts::SQRT_2;
    let two_sqrt_a_alpha = 2.0 * a.sqrt() * alpha;
    let a0 = (a + 1.0) - (a - 1.0) * cosw + two_sqrt_a_alpha;
    let b0 = a * ((a + 1.0) + (a - 1.0) * cosw + two_sqrt_a_alpha);
    let b1 = -2.0 * a * ((a - 1.0) + (a + 1.0) * cosw);
    let b2 = a * ((a + 1.0) + (a - 1.0) * cosw - two_sqrt_a_alpha);
    let a1 = 2.0 * ((a - 1.0) - (a + 1.0) * cosw);
    let a2 = (a + 1.0) - (a - 1.0) * cosw - two_sqrt_a_alpha;
    biquad_filter(samples, b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0);
}

/// Studio Match-EQ 5 tầng tối ưu theo 49 file giọng Sparkle gốc (Test\Sparkle):
/// - HPF 100.8 Hz (dọn rumble, giữ ấm vùng 250–300 Hz)
/// - Peaking 285 Hz Q1.05 -2.67 dB (giảm bùn chest)
/// - Peaking 3450 Hz Q0.90 +4.41 dB (presence Reina Ueda)
/// - Peaking 6848 Hz Q1.80 -8.00 dB (cắt hiss/rè vùng 6–9 kHz của RVC)
/// - High-shelf 9513 Hz +2.49 dB (air >=10 kHz)
fn apply_sparkle_jp_studio_eq(samples: &mut [f32], sr: f64) {
    if samples.len() < 64 {
        return;
    }
    let w0 = 2.0 * std::f64::consts::PI * 100.8 / sr;
    let alpha = w0.sin() / std::f64::consts::SQRT_2;
    let cosw = w0.cos();
    let a0 = 1.0 + alpha;
    biquad_filter(
        samples,
        (1.0 + cosw) * 0.5 / a0,
        -(1.0 + cosw) / a0,
        (1.0 + cosw) * 0.5 / a0,
        (-2.0 * cosw) / a0,
        (1.0 - alpha) / a0,
    );
    apply_peaking_eq(samples, sr, 285.0, 1.05, -2.67);
    apply_peaking_eq(samples, sr, 3450.0, 0.90, 4.41);
    apply_peaking_eq(samples, sr, 6848.0, 1.80, -8.00);
    apply_high_shelf_eq(samples, sr, 9513.0, 2.49);
}
