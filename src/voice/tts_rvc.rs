//! Optimized On-Demand Voice Engine (m10-performance + m12-lifecycle + m02-resource):
//! - Zero-RAM startup (`SparkleVoiceEngine::new` loads 0 MB until an RVC/Piper mode is actually requested)
//! - Modular split: `vieneu_maianh_rvc` loads ONLY RVC (skips 63 MB Piper), `vieneu_maianh` runs in `VieneuRustEngine`
//! - `release_unused()` drops idle ONNX sessions back to OS when switching back to `vieneu_maianh`
//! - Streamed `BufReader` into exact `Box<[T]>` slices for `SparkleIndex` (eliminates 62 MB peak double-alloc)

use crate::ai::prosody::{
    apply_final_limiter, apply_segment_dynamics, parse_prosody_script, SpeechSegment,
};
use crate::data::config::AppConfig;
use crate::voice::vi_g2p::{clean_for_speech, PiperPhonemeEncoder};
use half::f16;
use ort::environment::Environment;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Tensor;
use std::f32::consts::PI;
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

struct SparkleIndex {
    dim: usize,
    k: usize,
    offsets: Box<[usize]>,
    centroids: Box<[f32]>,
    vectors: Box<[f16]>,
}

impl SparkleIndex {
    /// Streams directly from disk into exact-sized `Box<[T]>` slices (zero 31 MB intermediate Vec<u8> copy).
    fn load(path: &Path) -> Result<Self, String> {
        let file = File::open(path).map_err(|e| format!("Failed to open SparkleHSRJP.spki: {e}"))?;
        let mut r = BufReader::with_capacity(64 * 1024, file);

        let mut hdr = [0u8; 16];
        r.read_exact(&mut hdr)
            .map_err(|e| format!("Invalid SparkleHSRJP.spki header: {e}"))?;
        if &hdr[0..4] != b"SPKI" {
            return Err("Invalid SparkleHSRJP.spki magic".to_string());
        }
        let n = u32::from_le_bytes(hdr[4..8].try_into().unwrap()) as usize;
        let dim = u32::from_le_bytes(hdr[8..12].try_into().unwrap()) as usize;
        let k = u32::from_le_bytes(hdr[12..16].try_into().unwrap()) as usize;

        let mut offsets = Vec::with_capacity(k + 1);
        let mut buf4 = [0u8; 4];
        for _ in 0..=k {
            r.read_exact(&mut buf4).map_err(|e| e.to_string())?;
            offsets.push(u32::from_le_bytes(buf4) as usize);
        }

        let cent_count = k * dim;
        let mut centroids = Vec::with_capacity(cent_count);
        for _ in 0..cent_count {
            r.read_exact(&mut buf4).map_err(|e| e.to_string())?;
            centroids.push(f32::from_le_bytes(buf4));
        }

        let vec_count = n * dim;
        let mut vectors = Vec::with_capacity(vec_count);
        let mut buf2 = [0u8; 2];
        for _ in 0..vec_count {
            r.read_exact(&mut buf2).map_err(|e| e.to_string())?;
            vectors.push(f16::from_le_bytes(buf2));
        }

        Ok(Self {
            dim,
            k,
            offsets: offsets.into_boxed_slice(),
            centroids: centroids.into_boxed_slice(),
            vectors: vectors.into_boxed_slice(),
        })
    }

    fn blend_features(&self, u12: &[f32], frames: usize, index_rate: f32) -> Vec<f32> {
        let rate = index_rate.clamp(0.0, 1.0);
        if rate <= 0.001 || frames == 0 {
            return u12.to_vec();
        }
        let d = self.dim;
        let mut out = vec![0.0f32; frames * d];
        let mut cent_dists = vec![(0.0f32, 0usize); self.k];

        for t in 0..frames {
            let q = &u12[t * d..(t + 1) * d];
            for c in 0..self.k {
                let cent = &self.centroids[c * d..(c + 1) * d];
                let mut dist = 0.0f32;
                for i in 0..d {
                    let diff = q[i] - cent[i];
                    dist += diff * diff;
                }
                cent_dists[c] = (dist, c);
            }
            cent_dists.select_nth_unstable_by(5.min(self.k - 1), |a, b| a.0.total_cmp(&b.0));

            let mut best: [(f32, usize); 8] = [(f32::INFINITY, 0); 8];
            let mut worst_idx = 0usize;
            let mut worst_dist = f32::INFINITY;

            for &(_, c) in cent_dists.iter().take(5) {
                let start = self.offsets[c];
                let end = self.offsets[c + 1];
                for v_idx in start..end {
                    let v_slice = &self.vectors[v_idx * d..(v_idx + 1) * d];
                    let mut dist = 0.0f32;
                    for i in 0..d {
                        let diff = q[i] - v_slice[i].to_f32();
                        dist += diff * diff;
                    }
                    if dist < worst_dist {
                        best[worst_idx] = (dist, v_idx);
                        worst_idx = 0;
                        worst_dist = best[0].0;
                        for b in 1..8 {
                            if best[b].0 > worst_dist {
                                worst_dist = best[b].0;
                                worst_idx = b;
                            }
                        }
                    }
                }
            }

            let mut w_sum = 0.0f32;
            let mut weights = [0.0f32; 8];
            for b in 0..8 {
                if best[b].0.is_finite() {
                    let inv = 1.0 / best[b].0.max(1e-6);
                    let w = inv * inv;
                    weights[b] = w;
                    w_sum += w;
                }
            }
            let dst = &mut out[t * d..(t + 1) * d];
            if w_sum > 0.0 {
                let inv_sum = 1.0 / w_sum;
                for b in 0..8 {
                    let w = weights[b] * inv_sum;
                    if w > 0.0 {
                        let v_slice = &self.vectors[best[b].1 * d..(best[b].1 + 1) * d];
                        for i in 0..d {
                            dst[i] += v_slice[i].to_f32() * w;
                        }
                    }
                }
                for i in 0..d {
                    dst[i] = dst[i] * rate + q[i] * (1.0 - rate);
                }
            } else {
                dst.copy_from_slice(q);
            }
        }
        out
    }
}

struct PiperState {
    encoder: PiperPhonemeEncoder,
    session: Session,
}

struct RvcState {
    contentvec: Session,
    rmvpe: Session,
    rvc: Session,
    index: Option<SparkleIndex>,
}

pub struct SparkleVoiceEngine {
    app_root: PathBuf,
    piper: Mutex<Option<PiperState>>,
    rvc: Mutex<Option<RvcState>>,
}

fn build_low_mem_session(env: &Environment, path_str: &str, label: &str) -> Result<Session, String> {
    let p = Path::new(path_str);
    if !p.exists() {
        return Err(format!("Không tìm thấy model {label}: {path_str}"));
    }
    let cpu_ep = ort::ep::CPU::default().with_arena_allocator(false).build();
    Session::builder(env)
        .map_err(|e| format!("ORT builder ({label}): {e}"))?
        .with_execution_providers([cpu_ep])
        .map_err(|e| format!("ORT EP ({label}): {e}"))?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|e| format!("ORT opt ({label}): {e}"))?
        .with_intra_threads(2)
        .map_err(|e| format!("ORT intra ({label}): {e}"))?
        .with_inter_threads(1)
        .map_err(|e| format!("ORT inter ({label}): {e}"))?
        .with_intra_op_spinning(false)
        .map_err(|e| format!("ORT spin ({label}): {e}"))?
        .with_inter_op_spinning(false)
        .map_err(|e| format!("ORT spin ({label}): {e}"))?
        .with_memory_pattern(false)
        .map_err(|e| format!("ORT mem ({label}): {e}"))?
        .with_device_allocated_initializers()
        .map_err(|e| format!("ORT init ({label}): {e}"))?
        .commit_from_file(p)
        .map_err(|e| format!("Không nạp được {label}: {e}"))
}

impl SparkleVoiceEngine {
    /// Zero-RAM constructor: models are loaded strictly on demand!
    pub fn new(app_root: PathBuf) -> Self {
        Self {
            app_root,
            piper: Mutex::new(None),
            rvc: Mutex::new(None),
        }
    }

    pub fn is_rvc_loaded(&self) -> bool {
        self.rvc.lock().map(|g| g.is_some()).unwrap_or(false)
    }

    pub fn is_any_loaded(&self) -> bool {
        let p = self.piper.lock().map(|g| g.is_some()).unwrap_or(false);
        let r = self.rvc.lock().map(|g| g.is_some()).unwrap_or(false);
        p || r
    }

    pub fn release_all(&self) {
        if let Ok(mut g) = self.piper.lock() {
            *g = None;
        }
        if let Ok(mut g) = self.rvc.lock() {
            *g = None;
        }
    }

    /// Drops unused heavy ONNX sessions immediately when user switches back to lightweight `vieneu_maianh`.
    pub fn release_unused(&self, voice_enabled: bool, voice_engine: &str) {
        if !voice_enabled || voice_engine != "piper_rvc" {
            if let Ok(mut g) = self.piper.lock() {
                *g = None;
            }
        }
        if !voice_enabled || voice_engine == "vieneu_maianh" {
            if let Ok(mut g) = self.rvc.lock() {
                *g = None;
            }
        }
    }

    pub fn synthesize_piper_rvc_wav(
        &self,
        env: &Environment,
        script: &str,
        cfg: &AppConfig,
    ) -> Result<Vec<u8>, String> {
        let parsed = parse_prosody_script(script);
        if parsed.is_empty() {
            return Ok(encode_wav_pcm16(&[0.0f32; 4000], 40000));
        }

        let sr_piper = 22050usize;
        let mut rvc_segments: Vec<(Vec<f32>, SpeechSegment)> = Vec::with_capacity(parsed.len());

        {
            let mut guard = self
                .piper
                .lock()
                .map_err(|_| "Piper lock poisoned".to_string())?;
            if guard.is_none() {
                let json_path = self.app_root.join("assets").join("vi_VN-vais1000-medium.onnx.json");
                let encoder = PiperPhonemeEncoder::from_json_file(&json_path)?;
                let session = build_low_mem_session(env, &cfg.piper_model_path, "Piper Vietnamese")?;
                *guard = Some(PiperState { encoder, session });
            }
            let st = guard.as_mut().unwrap();

            for seg in parsed {
                if seg.cue_file.is_some() {
                    rvc_segments.push((Vec::new(), seg));
                    continue;
                }
                let cleaned = clean_for_speech(&seg.text);
                if cleaned.trim().is_empty() {
                    continue;
                }
                let clauses = split_clauses(&cleaned);
                let mut piper_pieces: Vec<f32> = Vec::new();
                // Native Piper duration control: higher rate -> smaller length_scale
                let eff_scale = (cfg.piper_length_scale / seg.rate.clamp(0.72, 1.38)).clamp(0.65, 1.75);
                let scales = vec![0.60f32, eff_scale, 0.50f32];

                for (idx, cl) in clauses.iter().enumerate() {
                    let ids = st.encoder.text_to_phoneme_ids(cl);
                    if ids.len() <= 3 {
                        continue;
                    }
                    let len_i64 = ids.len() as i64;
                    let t_in = Tensor::from_array(([1usize, ids.len()], ids))
                        .map_err(|e| format!("Piper input tensor error: {e}"))?;
                    let t_len = Tensor::from_array(([1usize], vec![len_i64]))
                        .map_err(|e| format!("Piper len tensor error: {e}"))?;
                    let t_sc = Tensor::from_array(([3usize], scales.clone()))
                        .map_err(|e| format!("Piper scales tensor error: {e}"))?;

                    let outputs = st
                        .session
                        .run(ort::inputs![
                            "input" => t_in,
                            "input_lengths" => t_len,
                            "scales" => t_sc
                        ])
                        .map_err(|e| format!("Piper run error: {e}"))?;

                    let (_, data) = outputs[0]
                        .try_extract_tensor::<f32>()
                        .map_err(|e| format!("Piper extract error: {e}"))?;
                    let trimmed = trim_silence(data, sr_piper, 0.003, 30);
                    if !trimmed.is_empty() {
                        piper_pieces.extend_from_slice(trimmed);
                        if idx + 1 < clauses.len() {
                            let pause_s = if cl.ends_with(',') { 0.13 } else { 0.20 };
                            piper_pieces.resize(
                                piper_pieces.len() + ((sr_piper as f32 * pause_s) as usize),
                                0.0,
                            );
                        }
                    }
                }

                if piper_pieces.len() >= 400 {
                    let wav_16k = resample_sinc(&piper_pieces, 22050, 16000);
                    rvc_segments.push((wav_16k, seg));
                }
            }
        }

        if rvc_segments.is_empty() {
            return Ok(encode_wav_pcm16(&[0.0f32; 4000], 40000));
        }

        self.convert_segments_to_sparkle_wav(env, &rvc_segments, cfg)
    }

    fn load_cue_40k(&self, cue_name: &str) -> Option<Vec<f32>> {
        let p = self
            .app_root
            .join("assets")
            .join("rvc_models")
            .join("cues")
            .join(cue_name);
        let bytes = std::fs::read(&p).ok()?;
        if bytes.len() <= 44 || &bytes[0..4] != b"RIFF" {
            return None;
        }
        let pcm_bytes = &bytes[44..];
        let n = pcm_bytes.len() / 2;
        let mut out = Vec::with_capacity(n);
        for i in 0..n {
            let v = i16::from_le_bytes([pcm_bytes[i * 2], pcm_bytes[i * 2 + 1]]);
            out.push((v as f32) / 32768.0);
        }
        Some(out)
    }

    pub fn convert_segments_to_sparkle_wav(
        &self,
        env: &Environment,
        segments: &[(Vec<f32>, SpeechSegment)],
        cfg: &AppConfig,
    ) -> Result<Vec<u8>, String> {
        let mut full_40k: Vec<f32> = Vec::new();
        for (idx, (wav_16k, seg)) in segments.iter().enumerate() {
            if let Some(cue) = seg.cue_file {
                if let Some(cue_pcm) = self.load_cue_40k(cue) {
                    full_40k.extend_from_slice(&cue_pcm);
                    if idx + 1 < segments.len() && seg.pause_after_ms > 0 {
                        let pause_samples = (40_000usize * (seg.pause_after_ms as usize)) / 1000;
                        full_40k.resize(full_40k.len() + pause_samples, 0.0);
                    }
                }
                continue;
            }
            let mut seg_40k =
                self.convert_16k_to_sparkle_pcm(env, wav_16k, cfg, seg.pitch_st, seg.tail_glide_st)?;
            if seg_40k.is_empty() {
                continue;
            }
            apply_segment_dynamics(&mut seg_40k, 40_000, seg.gain, seg.style);
            full_40k.extend_from_slice(&seg_40k);

            if idx + 1 < segments.len() && seg.pause_after_ms > 0 {
                let pause_samples = (40_000usize * (seg.pause_after_ms as usize)) / 1000;
                full_40k.resize(full_40k.len() + pause_samples, 0.0);
            }
        }
        if full_40k.len() < 400 {
            return Ok(encode_wav_pcm16(&[0.0f32; 4000], 40000));
        }
        apply_final_limiter(&mut full_40k);
        Ok(encode_wav_pcm16(&full_40k, 40000))
    }

    fn convert_16k_to_sparkle_pcm(
        &self,
        env: &Environment,
        input_16k: &[f32],
        cfg: &AppConfig,
        pitch_offset_st: f32,
        tail_glide_st: f32,
    ) -> Result<Vec<f32>, String> {
        let mut wav_16k = trim_silence(input_16k, 16000, 0.004, 50).to_vec();
        if wav_16k.len() < 320 {
            return Ok(Vec::new());
        }

        let mut guard = self
            .rvc
            .lock()
            .map_err(|_| "RVC lock poisoned".to_string())?;
        if guard.is_none() {
            let contentvec = build_low_mem_session(env, &cfg.contentvec_path, "ContentVec")?;
            let rmvpe = build_low_mem_session(env, &cfg.rmvpe_path, "RMVPE")?;
            let rvc = build_low_mem_session(env, &cfg.rvc_model_path, "Sparkle RVC")?;
            let idx_p = Path::new(&cfg.rvc_index_bin_path);
            let index = if idx_p.exists() {
                SparkleIndex::load(idx_p).ok()
            } else {
                None
            };
            *guard = Some(RvcState {
                contentvec,
                rmvpe,
                rvc,
                index,
            });
        }
        let sess = guard.as_mut().unwrap();

        let peak_in = wav_16k.iter().fold(0.0f32, |m, &x| m.max(x.abs()));
        if peak_in > 1e-4 {
            let g = 0.80 / peak_in;
            for x in &mut wav_16k {
                *x *= g;
            }
        }

        let pad = 4000usize;
        let mut padded = Vec::with_capacity(wav_16k.len() + pad * 2);
        padded.resize(pad, 0.0f32);
        padded.extend_from_slice(&wav_16k);
        padded.resize(padded.len() + pad, 0.0f32);
        drop(wav_16k);
        let n_pad = padded.len();

        let cv_in = Tensor::from_array(([1usize, n_pad], padded.clone()))
            .map_err(|e| format!("CV tensor error: {e}"))?;
        let (u12_frames, u12_dim, u12_raw) = {
            let cv_out = sess
                .contentvec
                .run(ort::inputs!["audio" => cv_in])
                .map_err(|e| format!("ContentVec run error: {e}"))?;
            let (shape, data) = cv_out["unit12"]
                .try_extract_tensor::<f32>()
                .map_err(|e| format!("ContentVec extract error: {e}"))?;
            (shape[1] as usize, shape[2] as usize, data.to_vec())
        };

        let has_index = sess.index.is_some() && cfg.index_rate > 0.001;
        let eff_protect = cfg.protect.clamp(0.0, 0.5);
        let feats0_100 = if has_index && eff_protect < 0.5 {
            Some(interpolate_feats_2x(&u12_raw, u12_frames, u12_dim))
        } else {
            None
        };
        let u12_indexed = if let Some(ref idx) = sess.index {
            idx.blend_features(&u12_raw, u12_frames, cfg.index_rate)
        } else {
            u12_raw
        };
        let mut feats_100 = interpolate_feats_2x(&u12_indexed, u12_frames, u12_dim);
        drop(u12_indexed);

        let rm_in = Tensor::from_array(([1usize, n_pad], padded))
            .map_err(|e| format!("RMVPE tensor error: {e}"))?;
        let rm_thr = Tensor::from_array(([1usize], vec![0.03f32]))
            .map_err(|e| format!("RMVPE thr tensor error: {e}"))?;
        let raw_f0: Vec<f32> = {
            let rm_out = sess
                .rmvpe
                .run(ort::inputs!["waveform" => rm_in, "threshold" => rm_thr])
                .map_err(|e| format!("RMVPE run error: {e}"))?;
            let (_, data) = rm_out["pitchf"]
                .try_extract_tensor::<f32>()
                .map_err(|e| format!("RMVPE extract error: {e}"))?;
            data.to_vec()
        };

        let l = (u12_frames * 2).min(raw_f0.len());
        if l == 0 {
            return Ok(Vec::new());
        }

        // The retired high-pitched Sparkle VieNeu anchors were removed; the neutral Vietnamese
        // base voices (~212 Hz) are compensated into SparkleHSRJP's sweet 420-460 Hz register.
        let register_comp_st = if cfg.rvc_voice_id == "sparkle_hsr_jp" {
            7.2
        } else {
            0.0
        };
        let bounce_ratio = if cfg.rvc_voice_id == "sparkle_hsr_jp" {
            1.24
        } else {
            1.05
        };

        let pitchf = humanize_f0(
            &raw_f0[..l],
            (cfg.f0_up_key + register_comp_st + pitch_offset_st).clamp(-6.0, 16.0),
            cfg.f0_humanize,
            cfg.f0_vibrato_semitones,
            bounce_ratio,
            tail_glide_st,
        );

        if let Some(ref f0_orig) = feats0_100 {
            for t in 0..l {
                if pitchf[t] <= 0.0 {
                    for c in 0..u12_dim {
                        let k = t * u12_dim + c;
                        feats_100[k] = feats_100[k] * eff_protect + f0_orig[k] * (1.0 - eff_protect);
                    }
                }
            }
        }

        let mut feats_f16 = Vec::with_capacity(l * u12_dim);
        for &v in &feats_100[..l * u12_dim] {
            feats_f16.push(f16::from_f32(v));
        }
        drop(feats_100);

        let f0_mel_min = 1127.0f32 * (1.0f32 + 50.0 / 700.0).ln();
        let f0_mel_max = 1127.0f32 * (1.0f32 + 1100.0 / 700.0).ln();
        let mut pitch = Vec::with_capacity(l);
        for &f in &pitchf {
            if f <= 0.0 {
                pitch.push(0i64);
            } else {
                let mel = 1127.0f32 * (1.0f32 + f / 700.0).ln();
                let q = ((mel - f0_mel_min) * 254.0 / (f0_mel_max - f0_mel_min) + 1.0)
                    .clamp(1.0, 255.0);
                pitch.push(q.round() as i64);
            }
        }

        let t_feats = Tensor::from_array(([1usize, l, u12_dim], feats_f16))
            .map_err(|e| format!("RVC feats tensor error: {e}"))?;
        let t_plen = Tensor::from_array(([1usize], vec![l as i64]))
            .map_err(|e| format!("RVC p_len tensor error: {e}"))?;
        let t_pitch = Tensor::from_array(([1usize, l], pitch))
            .map_err(|e| format!("RVC pitch tensor error: {e}"))?;
        let t_pitchf = Tensor::from_array(([1usize, l], pitchf))
            .map_err(|e| format!("RVC pitchf tensor error: {e}"))?;
        let t_sid = Tensor::from_array(([1usize], vec![0i64]))
            .map_err(|e| format!("RVC sid tensor error: {e}"))?;

        let mut out_audio: Vec<f32> = {
            let rvc_out = sess
                .rvc
                .run(ort::inputs![
                    "feats" => t_feats,
                    "p_len" => t_plen,
                    "pitch" => t_pitch,
                    "pitchf" => t_pitchf,
                    "sid" => t_sid
                ])
                .map_err(|e| format!("RVC run error: {e}"))?;
            let (_, data) = rvc_out["audio"]
                .try_extract_tensor::<f16>()
                .map_err(|e| format!("RVC extract error: {e}"))?;
            let mut v = Vec::with_capacity(data.len());
            for x in data {
                v.push(x.to_f32());
            }
            v
        };

        let trim_out = 9000usize;
        let slice = if out_audio.len() > trim_out * 2 + 400 {
            let end = out_audio.len() - trim_out;
            &mut out_audio[trim_out..end]
        } else {
            &mut out_audio[..]
        };

        apply_sparkle_jp_studio_eq(slice, 40000.0);

        let fade = 600usize.min(slice.len() / 4);
        if fade > 1 {
            for i in 0..fade {
                let ramp = i as f32 / (fade - 1) as f32;
                slice[i] *= ramp;
                let end_i = slice.len() - 1 - i;
                slice[end_i] *= ramp;
            }
        }

        // Normalize base segment level to 0.72 so prosody `seg.gain` (0.48 whisper .. 1.30 loud) preserves rich dynamic range!
        let peak = slice.iter().fold(0.0f32, |m, &x| m.max(x.abs()));
        if peak > 0.01 {
            let gain = (0.72 / peak).min(3.0);
            for x in slice.iter_mut() {
                *x = (*x * gain).clamp(-0.95, 0.95);
            }
        }

        let trimmed = trim_silence(slice, 40000, 0.004, 30);
        Ok(trimmed.to_vec())
    }
}

fn split_clauses(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for ch in text.chars() {
        cur.push(ch);
        if matches!(ch, '.' | '!' | '?' | ';' | ',') {
            let t = cur.trim();
            if !t.is_empty() {
                out.push(t.to_string());
            }
            cur.clear();
        }
    }
    let rem = cur.trim();
    if !rem.is_empty() {
        out.push(rem.to_string());
    }
    if out.is_empty() {
        out.push(text.to_string());
    }
    out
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

fn humanize_f0(
    raw: &[f32],
    shift_semitones: f32,
    enable_humanize: bool,
    vibrato_st: f32,
    bounce_ratio: f32,
    tail_glide_st: f32,
) -> Vec<f32> {
    let n = raw.len();
    let shift_log2 = shift_semitones / 12.0;
    let mut out = raw.to_vec();
    if !enable_humanize {
        let shift_mul = 2.0f32.powf(shift_log2);
        for x in &mut out {
            if *x > 0.0 {
                *x *= shift_mul;
            }
        }
        return out;
    }

    // Compute segment median log2(F0) across all voiced frames for expressive anime pitch-range expansion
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
    let mut last_voiced_range: Option<(usize, usize)> = None;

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
        if len >= 4 {
            last_voiced_range = Some((i, j));
        }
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
                let phase = ((seed >> 8) as f32 / 16777216.0) * 2.0 * PI;
                for idx in 0..len {
                    let t_sec = idx as f32 * 0.01;
                    let env = ((t_sec / 0.10).min(1.0) * (((len - idx) as f32) / 4.0).min(1.0))
                        .clamp(0.0, 1.0);
                    let vib = vibrato_st * (2.0 * PI * 5.6 * t_sec + phase).sin() * env;
                    smooth[idx] += vib / 12.0;
                }
            }
            log_seg = smooth;
        }

        // Expand pitch bounce around segment median (matching Reina Ueda's lively 5.4st spread while preserving Vietnamese tone shapes!)
        for k in 0..len {
            let expanded = median_log2 + (log_seg[k] - median_log2) * bounce_ratio + shift_log2;
            out[i + k] = 2.0f32.powf(expanded).clamp(155.0, 820.0);
        }
        i = j;
    }

    // Apply Sparkle's signature teasing upward tail flip (`~ねっ？`, `~じゃん♪`, `~nhé?`, `~đó nha~`) on final voiced syllable!
    if tail_glide_st.abs() > 0.05 {
        if let Some((vs, ve)) = last_voiced_range {
            let vlen = ve - vs;
            let glide_frames = vlen.min(18);
            let start_f = ve - glide_frames;
            for idx in 0..glide_frames {
                let progress = (idx + 1) as f32 / (glide_frames as f32);
                // Smooth quadratic curve that flips playfully right at the end of the vowel
                let add_st = tail_glide_st * progress * progress;
                out[start_f + idx] = (out[start_f + idx] * 2.0f32.powf(add_st / 12.0)).clamp(155.0, 840.0);
            }
        }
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

/// 5-stage Studio Match-EQ calibrated directly from the 15 Honkai: Star Rail Reina Ueda Sparkle recordings:
/// - 135 Hz High-Pass (removes sub-chest rumble below Sparkle's 290 Hz floor)
/// - 285 Hz Peaking -4.8 dB (removes chest muddiness for sweet close-mic anime clarity)
/// - 1250 Hz Peaking +1.5 dB (forward anime vocal core)
/// - 3350 Hz Peaking +3.5 dB (Reina Ueda crisp vocal presence)
/// - 5800 Hz High-Shelf +3.9 dB (crystalline studio air & 8-18 kHz harmonic sheen)
fn apply_sparkle_jp_studio_eq(samples: &mut [f32], sr: f64) {
    if samples.len() < 64 {
        return;
    }
    let w0 = 2.0 * std::f64::consts::PI * 135.0 / sr;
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

    apply_peaking_eq(samples, sr, 285.0, 1.05, -4.8);
    apply_peaking_eq(samples, sr, 1250.0, 0.85, 1.5);
    apply_peaking_eq(samples, sr, 3350.0, 0.90, 3.5);
    apply_high_shelf_eq(samples, sr, 5800.0, 3.9);
}

fn encode_wav_pcm16(samples: &[f32], sr: u32) -> Vec<u8> {
    let data_bytes = (samples.len() * 2) as u32;
    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&(36 + data_bytes).to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&sr.to_le_bytes());
    buf.extend_from_slice(&(sr * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in samples {
        let v = (s.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        buf.extend_from_slice(&v.to_le_bytes());
    }
    buf
}
