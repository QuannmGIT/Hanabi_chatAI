use anyhow::{bail, Context, Result};
use half::f16;
use rayon::prelude::*;
use safetensors::SafeTensors;
use std::path::Path;

/// Pure-Rust IVF-Flat L2 k-NN Index đọc trực tiếp `SparkleHSRJP_index.safetensors`
/// (thay thế hoàn toàn `faiss-cpu` C++ — không cần CMake/BLAS/OpenMP).
pub struct SparkleIvfIndex {
    pub dim: usize,
    pub nlist: usize,
    pub centroids: Vec<f32>,  // [nlist * dim]
    pub vectors: Vec<f16>,    // [ntotal * dim] (lossless FP16 -> chỉ tốn ~21.7 MB RAM)
    pub offsets: Vec<u32>,    // [nlist + 1]
}

impl SparkleIvfIndex {
    pub fn load(path: &Path) -> Result<Self> {
        let file = std::fs::File::open(path)
            .with_context(|| format!("Không mở được index SafeTensors: {}", path.display()))?;
        // mmap tránh cấp phát tạm 23 MB và giảm peak RAM lúc nạp model.
        let mapped = unsafe { memmap2::Mmap::map(&file) }
            .with_context(|| format!("Không mmap được index SafeTensors: {}", path.display()))?;
        let st = SafeTensors::deserialize(&mapped[..])?;

        let c_view = st.tensor("centroids")?;
        let c_shape = c_view.shape();
        if c_shape.len() != 2 {
            bail!("centroids shape không hợp lệ: {:?}", c_shape);
        }
        let nlist = c_shape[0];
        let dim = c_shape[1];
        let centroids: Vec<f32> = c_view
            .data()
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect();

        let v_view = st.tensor("vectors")?;
        let vectors: Vec<f16> = v_view
            .data()
            .chunks_exact(2)
            .map(|b| f16::from_le_bytes([b[0], b[1]]))
            .collect();

        let o_view = st.tensor("offsets")?;
        let offsets: Vec<u32> = o_view
            .data()
            .chunks_exact(4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect();

        Ok(Self {
            dim,
            nlist,
            centroids,
            vectors,
            offsets,
        })
    }

    #[inline]
    fn l2_sq_f32(a: &[f32], b: &[f32]) -> f32 {
        let mut acc = 0.0f32;
        for i in 0..a.len() {
            let d = a[i] - b[i];
            acc += d * d;
        }
        acc
    }

    #[inline]
    fn l2_sq_f16(a: &[f32], b: &[f16]) -> f32 {
        let mut acc = 0.0f32;
        for i in 0..a.len() {
            let d = a[i] - b[i].to_f32();
            acc += d * d;
        }
        acc
    }

    /// Trộn đặc trưng ContentVec `[T, 768]` với top-8 láng giềng gần nhất theo trọng số `1/d^2`
    /// chuẩn thuật toán RVC v2 (chạy song song đa nhân CPU qua Rayon).
    pub fn blend_features(
        &self,
        feats: &[f32], // [T * 768]
        frames: usize,
        index_rate: f32,
        nprobe: usize,
    ) -> Vec<f32> {
        if index_rate <= 1e-4 || frames == 0 {
            return feats.to_vec();
        }
        let k_top = 8usize;
        let dim = self.dim;
        let probe = nprobe.clamp(1, self.nlist);

        let mut out = vec![0.0f32; frames * dim];
        out.par_chunks_mut(dim)
            .enumerate()
            .for_each(|(t, dst)| {
                let q = &feats[t * dim..(t + 1) * dim];

                // 1. Tìm `probe` cụm centroid gần nhất
                let mut best_clusters: Vec<(f32, usize)> = (0..self.nlist)
                    .map(|ci| {
                        let c = &self.centroids[ci * dim..(ci + 1) * dim];
                        (Self::l2_sq_f32(q, c), ci)
                    })
                    .collect();
                best_clusters.select_nth_unstable_by(probe.saturating_sub(1), |a, b| {
                    a.0.total_cmp(&b.0)
                });

                // 2. Quét top-8 vector gần nhất trong các cụm đã chọn
                let mut top: Vec<(f32, usize)> = Vec::with_capacity(k_top + 1);
                for &(_, ci) in best_clusters.iter().take(probe) {
                    let s = self.offsets[ci] as usize;
                    let e = self.offsets[ci + 1] as usize;
                    for vi in s..e {
                        let v = &self.vectors[vi * dim..(vi + 1) * dim];
                        let dist = Self::l2_sq_f16(q, v);
                        if top.len() < k_top {
                            top.push((dist, vi));
                            if top.len() == k_top {
                                top.sort_by(|a, b| a.0.total_cmp(&b.0));
                            }
                        } else if dist < top[k_top - 1].0 {
                            top[k_top - 1] = (dist, vi);
                            top.sort_by(|a, b| a.0.total_cmp(&b.0));
                        }
                    }
                }

                if top.is_empty() {
                    dst.copy_from_slice(q);
                    return;
                }

                // 3. Tính trung bình có trọng số nghịch đảo bình phương khoảng cách (1 / d^2)
                let mut weights = [0.0f32; 8];
                let mut wsum = 0.0f32;
                for (i, &(dist, _)) in top.iter().enumerate() {
                    let w = 1.0 / (dist * dist + 1e-6);
                    weights[i] = w;
                    wsum += w;
                }

                let mut retrieved = vec![0.0f32; dim];
                for (i, &(_, vi)) in top.iter().enumerate() {
                    let wn = weights[i] / wsum;
                    let v = &self.vectors[vi * dim..(vi + 1) * dim];
                    for j in 0..dim {
                        retrieved[j] += wn * v[j].to_f32();
                    }
                }

                let keep = 1.0 - index_rate;
                for j in 0..dim {
                    dst[j] = index_rate * retrieved[j] + keep * q[j];
                }
            });

        out
    }
}
