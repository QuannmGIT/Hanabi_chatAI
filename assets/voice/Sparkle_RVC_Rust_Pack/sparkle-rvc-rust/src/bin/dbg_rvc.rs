use anyhow::Result;
use candle_core::Device;
use sparkle_rvc_rust::rvc_model::RvcV2Synthesizer;
use std::path::Path;

fn read_f32(path: &Path) -> Result<Vec<f32>> {
    let b = std::fs::read(path)?;
    let mut v = Vec::with_capacity(b.len() / 4);
    for c in b.chunks_exact(4) {
        v.push(f32::from_le_bytes([c[0], c[1], c[2], c[3]]));
    }
    Ok(v)
}

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let dir = std::env::var("TEMP").unwrap_or_else(|_| "/tmp".into()) + "\\opencode";
    let model = &args[1];
    let feats = read_f32(Path::new(&format!("{dir}\\dbg_feats.bin")))?;
    let f0 = read_f32(Path::new(&format!("{dir}\\dbg_f0.bin")))?;
    let pitch_b = std::fs::read(format!("{dir}\\dbg_pitch.bin"))?;
    let pitch: Vec<u32> = pitch_b
        .chunks_exact(4)
        .map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();
    let t = f0.len();
    eprintln!("t={t}, feats={}, pitch={}", feats.len(), pitch.len());
    let dev = if args.iter().any(|a| a == "--cuda") {
        Device::new_cuda(0)?
    } else {
        Device::Cpu
    };
    let synth = RvcV2Synthesizer::load(Path::new(model), dev)?;
    let audio = synth.infer(&feats, &pitch, &f0, 0, 0.0)?;
    eprintln!("audio len {}", audio.len());
    let mut out = Vec::with_capacity(audio.len() * 4);
    for v in &audio {
        out.extend_from_slice(&v.to_le_bytes());
    }
    std::fs::write(format!("{dir}\\dbg_rust_audio.bin"), out)?;
    Ok(())
}
