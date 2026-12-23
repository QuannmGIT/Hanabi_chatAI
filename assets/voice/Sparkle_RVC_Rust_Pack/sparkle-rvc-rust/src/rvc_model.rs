use anyhow::Result;
use candle_core::{DType, Device, IndexOp, Module, Tensor, D};
use candle_nn::{
    conv1d, conv1d_no_bias, conv_transpose1d, embedding, linear, Conv1d, Conv1dConfig,
    ConvTranspose1d, ConvTranspose1dConfig, Embedding, Linear, VarBuilder,
};
use std::f32::consts::PI;
use std::path::Path;

/// TEMP DEBUG: dump tensor f32 + dims to SPARKLE_RVC_DEBUG_DIR (only when env set).
fn debug_dump(name: &str, t: &Tensor) {
    let Ok(dir) = std::env::var("SPARKLE_RVC_DEBUG_DIR") else {
        return;
    };
    if dir.is_empty() {
        return;
    }
    let dims = t.dims().to_vec();
    if let Ok(vals) = t
        .to_dtype(DType::F32)
        .and_then(|x| x.flatten_all())
        .and_then(|x| x.to_vec1::<f32>())
    {
        let mut bytes = Vec::with_capacity(vals.len() * 4);
        for v in &vals {
            bytes.extend_from_slice(&v.to_le_bytes());
        }
        let p = Path::new(&dir).join(format!("{name}.bin"));
        let _ = std::fs::write(&p, &bytes);
        let _ = std::fs::write(Path::new(&dir).join(format!("{name}.dims")), format!("{:?}", dims));
    }
}

/// LayerNorm (gamma/beta) cho chuỗi `[B, C, T]` dùng trong TextEncoder768.
struct ChannelLayerNorm {
    gamma: Tensor,
    beta: Tensor,
    eps: f64,
}

impl ChannelLayerNorm {
    fn load(channels: usize, vb: VarBuilder) -> Result<Self> {
        let gamma = vb.get(channels, "gamma")?;
        let beta = vb.get(channels, "beta")?;
        Ok(Self { gamma, beta, eps: 1e-5 })
    }

    fn forward(&self, x: &Tensor) -> Result<Tensor> {
        // x: [B, C, T] -> tính mean/var dọc chiều C (dim 1)
        let mean = x.mean_keepdim(1)?;
        let centered = x.broadcast_sub(&mean)?;
        let var = centered.sqr()?.mean_keepdim(1)?;
        let inv_std = (var + self.eps)?.sqrt()?.recip()?;
        let norm = centered.broadcast_mul(&inv_std)?;
        let g = self.gamma.reshape((1, (), 1))?;
        let b = self.beta.reshape((1, (), 1))?;
        Ok(norm.broadcast_mul(&g)?.broadcast_add(&b)?)
    }
}

struct RelMultiHeadAttention {
    conv_q: Conv1d,
    conv_k: Conv1d,
    conv_v: Conv1d,
    conv_o: Conv1d,
    emb_rel_k: Tensor, // [1, 21, 96]
    emb_rel_v: Tensor, // [1, 21, 96]
    n_heads: usize,
    head_dim: usize,
    window: usize,
}

impl RelMultiHeadAttention {
    fn load(channels: usize, n_heads: usize, window: usize, vb: VarBuilder) -> Result<Self> {
        let cfg = Conv1dConfig::default();
        let head_dim = channels / n_heads;
        Ok(Self {
            conv_q: conv1d(channels, channels, 1, cfg, vb.pp("conv_q"))?,
            conv_k: conv1d(channels, channels, 1, cfg, vb.pp("conv_k"))?,
            conv_v: conv1d(channels, channels, 1, cfg, vb.pp("conv_v"))?,
            conv_o: conv1d(channels, channels, 1, cfg, vb.pp("conv_o"))?,
            emb_rel_k: vb.get((1, 2 * window + 1, head_dim), "emb_rel_k")?,
            emb_rel_v: vb.get((1, 2 * window + 1, head_dim), "emb_rel_v")?,
            n_heads,
            head_dim,
            window,
        })
    }

    fn forward(&self, x: &Tensor) -> Result<Tensor> {
        let (b, c, t) = x.dims3()?;
        let scale = (self.head_dim as f64).sqrt().recip();

        let q = self.conv_q.forward(x)?
            .reshape((b, self.n_heads, self.head_dim, t))?
            .transpose(2, 3)?
            .contiguous()?; // [B, H, T, D]
        let k = self.conv_k.forward(x)?
            .reshape((b, self.n_heads, self.head_dim, t))?
            .transpose(2, 3)?
            .contiguous()?;
        let v = self.conv_v.forward(x)?
            .reshape((b, self.n_heads, self.head_dim, t))?
            .transpose(2, 3)?
            .contiguous()?;

        let q_scaled = (q * scale)?;
        let mut scores = q_scaled.matmul(&k.transpose(2, 3)?.contiguous()?)?; // [B, H, T, T]

        // Relative positional bias (window = 10 -> 21 vị trí tương đối), đúng chuẩn VITS:
        // các cặp |j - i| > window nhận bias 0 (không kẹp về biên) và không góp vào
        // số hạng value tương đối. Kẹp biên như trước làm hỏng attention trên câu dài
        // (T ~ 300-800 frame) → giọng bị khàn/rè.
        let w_len = 2 * self.window + 1;
        let mut rel_idx_vec = Vec::with_capacity(t * t);
        let mut rel_mask_vec = Vec::with_capacity(t * t);
        let wi = self.window as isize;
        for i in 0..t as isize {
            for j in 0..t as isize {
                let diff = j - i;
                if diff.unsigned_abs() <= self.window {
                    rel_idx_vec.push((diff + wi) as u32);
                    rel_mask_vec.push(1.0f32);
                } else {
                    // Vị trí ngoài cửa sổ: index bất kỳ, bị nhân bởi mask 0.
                    rel_idx_vec.push(0u32);
                    rel_mask_vec.push(0.0f32);
                }
            }
        }
        let rel_idx = Tensor::from_vec(rel_idx_vec, (1, 1, t, t), x.device())?
            .broadcast_as((b, self.n_heads, t, t))?
            .contiguous()?;
        let rel_mask = Tensor::from_vec(rel_mask_vec, (1, 1, t, t), x.device())?
            .to_dtype(x.dtype())?
            .broadcast_as((b, self.n_heads, t, t))?;

        let rel_k_t = self.emb_rel_k.i(0)?.t()?.contiguous()?; // [D, 21]
        let q_rel = q_scaled.broadcast_matmul(&rel_k_t)?;       // [B, H, T, 21]
        let rel_bias = q_rel.gather(&rel_idx, 3)?.broadcast_mul(&rel_mask)?;
        scores = (scores + rel_bias)?;

        let attn = candle_nn::ops::softmax(&scores, D::Minus1)?; // [B, H, T, T]
        let mut out = attn.matmul(&v)?;                          // [B, H, T, D]

        // Relative value term: chỉ các cặp trong cửa sổ |j - i| <= window mới góp
        // trọng số attention vào relative embedding (giống VITS).
        let zeros = Tensor::zeros((b, self.n_heads, t, w_len), attn.dtype(), x.device())?;
        let attn_windowed = attn.broadcast_mul(&rel_mask)?;
        let rel_w = zeros.scatter_add(&rel_idx, &attn_windowed, 3)?; // [B, H, T, 21]
        let rel_v = self.emb_rel_v.i(0)?;                            // [21, D]
        out = (out + rel_w.broadcast_matmul(&rel_v)?)?;

        let out = out.transpose(2, 3)?.contiguous()?.reshape((b, c, t))?;
        Ok(self.conv_o.forward(&out)?)
    }
}

struct FfnBlock {
    conv_1: Conv1d,
    conv_2: Conv1d,
}

impl FfnBlock {
    fn load(vb: VarBuilder) -> Result<Self> {
        let cfg = Conv1dConfig { padding: 1, ..Default::default() };
        Ok(Self {
            conv_1: conv1d(192, 768, 3, cfg, vb.pp("conv_1"))?,
            conv_2: conv1d(768, 192, 3, cfg, vb.pp("conv_2"))?,
        })
    }

    fn forward(&self, x: &Tensor) -> Result<Tensor> {
        let h = self.conv_1.forward(x)?.relu()?;
        Ok(self.conv_2.forward(&h)?)
    }
}

struct TextEncoder768 {
    emb_phone: Linear,
    emb_pitch: Embedding,
    attn_layers: Vec<RelMultiHeadAttention>,
    norm_1: Vec<ChannelLayerNorm>,
    ffn_layers: Vec<FfnBlock>,
    norm_2: Vec<ChannelLayerNorm>,
    proj: Conv1d,
}

impl TextEncoder768 {
    fn load(vb: VarBuilder) -> Result<Self> {
        let emb_phone = linear(768, 192, vb.pp("emb_phone"))?;
        let emb_pitch = embedding(256, 192, vb.pp("emb_pitch"))?;
        let enc = vb.pp("encoder");
        let mut attn_layers = Vec::with_capacity(6);
        let mut norm_1 = Vec::with_capacity(6);
        let mut ffn_layers = Vec::with_capacity(6);
        let mut norm_2 = Vec::with_capacity(6);
        for i in 0..6 {
            attn_layers.push(RelMultiHeadAttention::load(192, 2, 10, enc.pp(format!("attn_layers.{i}")))?);
            norm_1.push(ChannelLayerNorm::load(192, enc.pp(format!("norm_layers_1.{i}")))?);
            ffn_layers.push(FfnBlock::load(enc.pp(format!("ffn_layers.{i}")))?);
            norm_2.push(ChannelLayerNorm::load(192, enc.pp(format!("norm_layers_2.{i}")))?);
        }
        let proj = conv1d(192, 384, 1, Conv1dConfig::default(), vb.pp("proj"))?;
        Ok(Self { emb_phone, emb_pitch, attn_layers, norm_1, ffn_layers, norm_2, proj })
    }

    fn forward(&self, phone: &Tensor, pitch: &Tensor) -> Result<(Tensor, Tensor)> {
        let mut x = (self.emb_phone.forward(phone)? + self.emb_pitch.forward(pitch)?)?;
        x = candle_nn::ops::leaky_relu(&(x * (192.0f64).sqrt())?, 0.1)?;
        x = x.transpose(1, 2)?.contiguous()?; // [B, 192, T]

        for i in 0..6 {
            let a = self.attn_layers[i].forward(&x)?;
            x = self.norm_1[i].forward(&(x + a)?)?;
            let f = self.ffn_layers[i].forward(&x)?;
            x = self.norm_2[i].forward(&(x + f)?)?;
        }
        let stats = self.proj.forward(&x)?;
        let m_p = stats.narrow(1, 0, 192)?;
        let logs_p = stats.narrow(1, 192, 192)?;
        Ok((m_p, logs_p))
    }
}

struct CouplingLayer {
    pre: Conv1d,
    post: Conv1d,
    cond_layer: Conv1d,
    in_layers: Vec<Conv1d>,
    res_skip_layers: Vec<Conv1d>,
}

impl CouplingLayer {
    fn load(vb: VarBuilder) -> Result<Self> {
        let c1 = Conv1dConfig::default();
        let c5 = Conv1dConfig { padding: 2, ..Default::default() };
        let pre = conv1d(96, 192, 1, c1, vb.pp("pre"))?;
        let post = conv1d(192, 96, 1, c1, vb.pp("post"))?;
        let enc = vb.pp("enc");
        let cond_layer = conv1d(256, 1152, 1, c1, enc.pp("cond_layer"))?;
        let mut in_layers = Vec::with_capacity(3);
        let mut res_skip_layers = Vec::with_capacity(3);
        for i in 0..3 {
            in_layers.push(conv1d(192, 384, 5, c5, enc.pp(format!("in_layers.{i}")))?);
            let out_ch = if i < 2 { 384 } else { 192 };
            res_skip_layers.push(conv1d(192, out_ch, 1, c1, enc.pp(format!("res_skip_layers.{i}")))?);
        }
        Ok(Self { pre, post, cond_layer, in_layers, res_skip_layers })
    }

    fn forward_reverse(&self, x: &Tensor, g: &Tensor) -> Result<Tensor> {
        let x0 = x.narrow(1, 0, 96)?;
        let x1 = x.narrow(1, 96, 96)?;
        let mut h = self.pre.forward(&x0)?;
        let g_cond = self.cond_layer.forward(g)?; // [B, 1152, 1]
        let mut wn_out = Tensor::zeros_like(&h)?;

        for i in 0..3 {
            let hi = self.in_layers[i].forward(&h)?;
            let gc = g_cond.narrow(1, i * 384, 384)?;
            let acts = hi.broadcast_add(&gc)?;
            let t_act = acts.narrow(1, 0, 192)?.tanh()?;
            let s_act = candle_nn::ops::sigmoid(&acts.narrow(1, 192, 192)?)?;
            let gated = (t_act * s_act)?;
            let rs = self.res_skip_layers[i].forward(&gated)?;
            if i < 2 {
                h = (h + rs.narrow(1, 0, 192)?)?;
                wn_out = (wn_out + rs.narrow(1, 192, 192)?)?;
            } else {
                wn_out = (wn_out + rs)?;
            }
        }
        let m = self.post.forward(&wn_out)?;
        let x1_rev = (x1 - m)?;
        Ok(Tensor::cat(&[&x0, &x1_rev], 1)?)
    }
}

struct ResBlock1 {
    convs1: Vec<Conv1d>,
    convs2: Vec<Conv1d>,
}

impl ResBlock1 {
    fn load(ch: usize, k: usize, vb: VarBuilder) -> Result<Self> {
        let dils = [1usize, 3, 5];
        let mut convs1 = Vec::with_capacity(3);
        let mut convs2 = Vec::with_capacity(3);
        for (j, &dil) in dils.iter().enumerate() {
            let p1 = (k * dil - dil) / 2;
            let p2 = (k - 1) / 2;
            convs1.push(conv1d(
                ch, ch, k,
                Conv1dConfig { padding: p1, dilation: dil, ..Default::default() },
                vb.pp(format!("convs1.{j}")),
            )?);
            convs2.push(conv1d(
                ch, ch, k,
                Conv1dConfig { padding: p2, dilation: 1, ..Default::default() },
                vb.pp(format!("convs2.{j}")),
            )?);
        }
        Ok(Self { convs1, convs2 })
    }

    fn forward(&self, x: &Tensor) -> Result<Tensor> {
        let mut xr = x.clone();
        for j in 0..3 {
            let xt = candle_nn::ops::leaky_relu(&xr, 0.1)?;
            let xt = self.convs1[j].forward(&xt)?;
            let xt = candle_nn::ops::leaky_relu(&xt, 0.1)?;
            let xt = self.convs2[j].forward(&xt)?;
            xr = (xr + xt)?;
        }
        Ok(xr)
    }
}

struct GeneratorNsf40k {
    l_linear: Linear,
    conv_pre: Conv1d,
    cond: Conv1d,
    ups: Vec<ConvTranspose1d>,
    noise_convs: Vec<Conv1d>,
    resblocks: Vec<ResBlock1>,
    conv_post: Conv1d,
}

impl GeneratorNsf40k {
    fn load(vb: VarBuilder) -> Result<Self> {
        let l_linear = linear(1, 1, vb.pp("m_source.l_linear"))?;
        let conv_pre = conv1d(192, 512, 7, Conv1dConfig { padding: 3, ..Default::default() }, vb.pp("conv_pre"))?;
        let cond = conv1d(256, 512, 1, Conv1dConfig::default(), vb.pp("cond"))?;

        let up_specs = [
            (512, 256, 16, 10, 3),
            (256, 128, 16, 10, 3),
            (128,  64,  4,  2, 1),
            ( 64,  32,  4,  2, 1),
        ];
        let nc_specs = [
            (256, 80, 40, 20),
            (128,  8,  4,  2),
            ( 64,  4,  2,  1),
            ( 32,  1,  1,  0),
        ];

        let mut ups = Vec::with_capacity(4);
        let mut noise_convs = Vec::with_capacity(4);
        let mut resblocks = Vec::with_capacity(12);

        for i in 0..4 {
            let (ic, oc, uk, us, up) = up_specs[i];
            ups.push(conv_transpose1d(
                ic, oc, uk,
                ConvTranspose1dConfig { stride: us, padding: up, ..Default::default() },
                vb.pp(format!("ups.{i}")),
            )?);
            let (noc, nk, ns, np) = nc_specs[i];
            noise_convs.push(conv1d(
                1, noc, nk,
                Conv1dConfig { stride: ns, padding: np, ..Default::default() },
                vb.pp(format!("noise_convs.{i}")),
            )?);
            for (rbi, &ksz) in [3usize, 7, 11].iter().enumerate() {
                resblocks.push(ResBlock1::load(oc, ksz, vb.pp(format!("resblocks.{}", i * 3 + rbi)))?);
            }
        }
        let conv_post = conv1d_no_bias(32, 1, 7, Conv1dConfig { padding: 3, ..Default::default() }, vb.pp("conv_post"))?;
        Ok(Self { l_linear, conv_pre, cond, ups, noise_convs, resblocks, conv_post })
    }

    /// Tạo nguồn sóng điều hòa NSF 40 kHz (`upp = 400` mẫu/frame) trực tiếp trên Rust,
    /// Tái tạo đúng số học float32 của `SineGenerator` trong đồ thị ONNX RVC v2 40k
    /// (đã đối chiếu từng mẫu với ORT CPU):
    /// - `rad = frac(f0 / 40000)`, `cum = cumsum_f32(rad)` (tích lũy KHÔNG mod 1),
    ///   `mul9 = cum * 400`.
    /// - `Resize linear align_corners` ×400 được ORT CPU chạy như trilinear 3D (2 chiều
    ///   ngoài cùng kích thước 1 → trọng số 0.5), nên phải mô phỏng đúng thứ tự làm tròn
    ///   f32 của 8 số hạng để tái tạo cả jitter 1 ULP (nguồn gốc các "wrap giả" ở đoạn
    ///   không tiếng nói của mô hình gốc).
    /// - `wrap[i] = -1` khi `frac(up[i]) < frac(up[i-1])`; `phase = cumsum_f32(repeat(rad,400) + wrap)`.
    /// - `sin(phase * 2 * PI_f32) * 0.1 * uv` + nhiễu Gaussian biên độ
    ///   `uv * 0.003 + (1 - uv) * 0.1 / 3`.
    fn build_harmonic_source(&self, f0_hz: &[f32], dtype: DType, dev: &Device) -> Result<Tensor> {
        let t = f0_hz.len();
        if t == 0 {
            return Ok(Tensor::zeros((1, 1, 0), dtype, dev)?);
        }
        let upp = 400usize;
        let n = t * upp;

        // 1) rad = frac(f0 / 40000) và cumsum f32 tuần tự.
        let mut rad = Vec::with_capacity(t);
        let mut cum = Vec::with_capacity(t);
        let mut acc = 0.0f32;
        for &f0 in f0_hz {
            let q = f0 / 40000.0f32;
            let r = q - q.floor();
            acc = acc + r;
            rad.push(r);
            cum.push(acc);
        }
        let mul9: Vec<f32> = cum.iter().map(|&c| c * 400.0f32).collect();

        // 2) Resize linear align_corners ×400 (mô phỏng đúng nhánh trilinear của ORT CPU).
        let mut up = vec![0.0f32; n];
        let tf = (t - 1) as f32;
        let nf = (n - 1) as f32;
        let hi = tf;
        let dy = 0.5f32;
        let dz = 0.5f32;
        for s in 0..n {
            // C++: x_resized * (length_original - 1) / (length_resized - 1), float32.
            let mut in_x = ((s as f32) * tf) / nf;
            if in_x < 0.0 {
                in_x = 0.0;
            } else if in_x > hi {
                in_x = hi;
            }
            let ix1 = (in_x as usize).min(t - 1);
            let ix2 = (ix1 + 1).min(t - 1);
            let mut dx1 = (in_x - ix1 as f32).abs();
            let mut dx2 = (in_x - ix2 as f32).abs();
            if ix1 == ix2 {
                dx1 = 0.5f32;
                dx2 = 0.5f32;
            }
            let v0 = mul9[ix1];
            let v1 = mul9[ix2];
            let c2 = (dx2 * dy) * dz;
            let c1 = (dx1 * dy) * dz;
            // 8 số hạng cộng trái sang phải đúng như biểu thức C++ (4 cặp x1/x2).
            let mut sum = c2 * v0;
            sum = sum + c1 * v1;
            sum = sum + c2 * v0;
            sum = sum + c1 * v1;
            sum = sum + c2 * v0;
            sum = sum + c1 * v1;
            sum = sum + c2 * v0;
            sum = sum + c1 * v1;
            up[s] = sum;
        }

        // 3) frac & wrap_corr.
        let mut frac = vec![0.0f32; n];
        for i in 0..n {
            frac[i] = up[i] - up[i].floor();
        }
        let mut wrap = vec![0.0f32; n];
        for i in 1..n {
            if (frac[i] - frac[i - 1]) < 0.0f32 {
                wrap[i] = -1.0f32;
            }
        }

        // 4) phase = cumsum_f32(repeat(rad, 400) + wrap).
        let mut phase = vec![0.0f32; n];
        let mut pacc = 0.0f32;
        for i in 0..n {
            let add8 = rad[i / upp] + wrap[i];
            pacc = pacc + add8;
            phase[i] = pacc;
        }

        // 5) sine + nhiễu, đúng thứ tự làm tròn f32 của đồ thị ONNX.
        let deterministic = std::env::var("SPARKLE_RVC_DEBUG_SINE_NOISE")
            .map(|v| v == "0")
            .unwrap_or(false);
        let mut rng = rand::thread_rng();
        use rand::Rng;
        let mut spare_norm: Option<f32> = None;
        let mut randn = |rng: &mut rand::rngs::ThreadRng| -> f32 {
            if let Some(v) = spare_norm.take() {
                return v;
            }
            let u1: f32 = rng.gen_range(1e-7f32..1.0f32);
            let u2: f32 = rng.gen_range(0.0f32..1.0f32);
            let r = (-2.0f32 * u1.ln()).sqrt();
            let theta = 2.0 * PI * u2;
            spare_norm = Some(r * theta.sin());
            r * theta.cos()
        };
        let mut sine = Vec::with_capacity(n);
        for (fi, &f0) in f0_hz.iter().enumerate() {
            let uv = if f0 > 0.0 { 1.0f32 } else { 0.0f32 };
            // Mul_19 + Div_3 (Constant_111=0.003f32, Constant_112=1.0, Constant_107=0.1, Constant_114=3.0)
            let noise_amp = (uv * 0.003000000026077032f32)
                + (((1.0f32 - uv) * 0.1f32) / 3.0f32);
            let base = fi * upp;
            for k in 0..upp {
                let i = base + k;
                // CumSum_1 * 2.0 * PI_f32 (Constant_106 = 0x40490fdb = f32 π)
                let m15 = phase[i] * 2.0f32;
                let m16 = m15 * PI;
                let sinv = m16.sin();
                let mul22 = (sinv * 0.1f32) * uv;
                let noise = if deterministic {
                    0.0f32
                } else {
                    noise_amp * randn(&mut rng)
                };
                sine.push(mul22 + noise);
            }
        }
        if std::env::var("SPARKLE_RVC_DEBUG_DIR").map(|d| !d.is_empty()).unwrap_or(false) {
            let dbg_t = Tensor::from_vec(sine.clone(), (1, n, 1), dev)?;
            debug_dump("rust_sine", &dbg_t);
        }
        let s_t = Tensor::from_vec(sine, (1, n, 1), dev)?.to_dtype(dtype)?;
        let har = self.l_linear.forward(&s_t)?.tanh()?.transpose(1, 2)?.contiguous()?;
        debug_dump("rust_har", &har);
        Ok(har) // [1, 1, n]
    }

    fn forward(&self, z: &Tensor, f0_hz: &[f32], g: &Tensor) -> Result<Tensor> {
        let har = self.build_harmonic_source(f0_hz, z.dtype(), z.device())?;
        let mut h = self.conv_pre.forward(z)?.broadcast_add(&self.cond.forward(g)?)?;

        for i in 0..4 {
            h = candle_nn::ops::leaky_relu(&h, 0.1)?;
            if i == 0 {
                debug_dump("rust_dec_lrelu0", &h);
            }
            h = self.ups[i].forward(&h)?;
            let ns = self.noise_convs[i].forward(&har)?;
            // Cắt nhẹ nếu chiều dài chênh 1 mẫu do làm tròn padding
            let t_min = h.dim(2)?.min(ns.dim(2)?);
            h = (h.narrow(2, 0, t_min)? + ns.narrow(2, 0, t_min)?)?;
            if i == 0 {
                debug_dump("rust_dec_add1", &h);
            }

            let mut xs = self.resblocks[i * 3].forward(&h)?;
            xs = (xs + self.resblocks[i * 3 + 1].forward(&h)?)?;
            xs = (xs + self.resblocks[i * 3 + 2].forward(&h)?)?;
            h = (xs / 3.0)?;
        }
        h = candle_nn::ops::leaky_relu(&h, 0.01)?;
        let out = self.conv_post.forward(&h)?;
        debug_dump("rust_dec_convpost", &out);
        Ok(out.tanh()?)
    }
}

/// RVC v2 Synthesizer (`SynthesizerTrnMs768NSFsid`) chạy 100% Pure-Rust Candle
/// nạp trực tiếp `SparkleHSRJP.safetensors` (đã pre-fuse 104 lớp weight_norm).
pub struct RvcV2Synthesizer {
    enc_p: TextEncoder768,
    emb_g: Embedding,
    flows_rev: Vec<CouplingLayer>, // Thứ tự đảo: flows.6, flows.4, flows.2, flows.0
    dec: GeneratorNsf40k,
    pub device: Device,
    pub dtype: DType,
}

impl RvcV2Synthesizer {
    pub fn load(safetensors_path: &Path, device: Device) -> Result<Self> {
        // Dùng FP16 trên GPU CUDA để tiết kiệm VRAM & tăng tốc, F32 trên CPU
        let dtype = if device.is_cuda() { DType::F16 } else { DType::F32 };
        let vb = unsafe { VarBuilder::from_mmaped_safetensors(&[safetensors_path], dtype, &device)? };

        let enc_p = TextEncoder768::load(vb.pp("enc_p"))?;
        let emb_g = embedding(109, 256, vb.pp("emb_g"))?;
        let mut flows_rev = Vec::with_capacity(4);
        for fi in [6, 4, 2, 0] {
            flows_rev.push(CouplingLayer::load(vb.pp(format!("flow.flows.{fi}")))?);
        }
        let dec = GeneratorNsf40k::load(vb.pp("dec"))?;
        Ok(Self { enc_p, emb_g, flows_rev, dec, device, dtype })
    }

    /// Tổng hợp waveform 40 kHz `Vec<f32>` từ đặc trưng ContentVec `[T, 768]`,
    /// `pitch_coarse` (0..255) và `f0_hz` (Hz tại 100 frame/giây).
    pub fn infer(
        &self,
        phone_feats: &[f32],
        pitch_coarse: &[u32],
        f0_hz: &[f32],
        sid: u32,
        noise_scale: f32,
    ) -> Result<Vec<f32>> {
        let t = f0_hz.len();
        let phone = Tensor::from_slice(phone_feats, (1, t, 768), &self.device)?.to_dtype(self.dtype)?;
        let pitch = Tensor::from_slice(pitch_coarse, (1, t), &self.device)?;
        let sid_t = Tensor::from_slice(&[sid], (1,), &self.device)?;

        let (m_p, logs_p) = self.enc_p.forward(&phone, &pitch)?;
        debug_dump("rust_m_p", &m_p);
        debug_dump("rust_logs_p", &logs_p);
        let z_p = if noise_scale > 0.0 {
            let randn = Tensor::randn(0.0f32, 1.0, m_p.shape(), &self.device)?.to_dtype(self.dtype)?;
            (m_p + (logs_p.exp()? * randn)? * (noise_scale as f64))?
        } else {
            m_p
        };
        debug_dump("rust_z_p", &z_p);

        let g = self.emb_g.forward(&sid_t)?.unsqueeze(2)?; // [1, 256, 1]
        let mut z = z_p;
        for (li, layer) in self.flows_rev.iter().enumerate() {
            // ResidualCouplingBlock(reverse=True): torch.flip(x, [1]) đảo TOÀN BỘ trục kênh
            // (không phải chỉ hoán đổi 2 nửa) trước mỗi coupling layer.
            let flipped = z.flip(&[1])?;
            z = layer.forward_reverse(&flipped, &g)?;
            debug_dump(&format!("rust_flow_{li}"), &z);
        }

        let audio = self.dec.forward(&z, f0_hz, &g)?; // [1, 1, T * 400]
        debug_dump("rust_audio", &audio);
        let out = audio.to_dtype(DType::F32)?.flatten_all()?.to_vec1::<f32>()?;
        Ok(out)
    }
}
