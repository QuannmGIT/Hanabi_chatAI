# sparkle-rvc-rust (100% Pure Rust — Không Python, Không PyTorch, Không FAISS C++)

Dịch vụ HTTP chuẩn OpenAI (`/v1/audio/speech`) thuần Rust nối liền `VieNeu-TTS-Rust` -> RVC v2 giọng Sparkle:
- **Bộ tổng hợp RVC v2 (`src/rvc_model.rs`):** Thuần Rust bằng `candle-core` + `candle-nn`, nạp trực tiếp `models/SparkleHSRJP.safetensors` (đã pre-fuse sẵn 104 lớp `weight_norm` từ `SparkleHSRJP.pth`).
- **Bộ tìm kiếm âm sắc (`src/index.rs`):** Thuần Rust + `rayon`, nạp trực tiếp `models/SparkleHSRJP_index.safetensors` (trích xuất không suy hao từ file FAISS `.index`, giảm nửa dung lượng xuống ~23 MB và loại bỏ hoàn toàn `faiss-sys`).
- **Trích xuất đặc trưng & cao độ (`src/pipeline.rs`):** Chạy `contentvec.onnx` và `rmvpe.onnx` bằng `ort` chế độ `load-dynamic` (dùng chung đúng file `libonnxruntime.so` / `onnxruntime.dll` đã có sẵn của `VieNeu-TTS-Rust`).

## Cách biên dịch & chạy
1. Đặt 2 file ONNX nền (`contentvec.onnx` và `rmvpe.onnx`) vào thư mục `models/` cùng `SparkleHSRJP.safetensors` và `SparkleHSRJP_index.safetensors`.
2. Biên dịch bản tối ưu (thêm `--features cuda` nếu chạy GPU NVIDIA):
   ```bash
   cargo build --release --features cuda
   ```
3. Trỏ `ORT_DYLIB_PATH` tới thư viện ONNX Runtime (dùng chung với `VieNeu-TTS-Rust`) và chạy:
   ```bash
   export ORT_DYLIB_PATH=/path/to/libonnxruntime.so
   export VIENEU_BASE_URL=http://127.0.0.1:8000
   export VIENEU_FEMALE_BASE_VOICE="<tên giọng nữ sáng VieNeu>"
   export SPARKLE_RVC_DIR=./models
   ./target/release/sparkle-rvc-rust
   ```

## Tối ưu ONNX: ContentVec INT8 (tự động ưu tiên)
- Nếu có `models/contentvec.int8.onnx` (nén INT8 trọng số MatMul, ~117 MB thay vì ~361 MB), sidecar tự động dùng file này; file gốc `contentvec.onnx` được giữ nguyên làm fallback và không bao giờ bị ghi đè.
- Có thể tạo lại bằng `python scripts/build_contentvec_int8.py` (cần `onnx` + `onnxruntime`). Có thể ghi đè bằng biến môi trường `SPARKLE_RVC_CONTENTVEC_ONNX`.
- Kết quả A/B (4 câu mẫu, RTX 3050 6GB + Ryzen 5 7640HS): RSS sidecar sau khi nạp giảm ~291 MB (1656 -> 1365 MB), RVC warm nhanh hơn (~0.72-0.98 s so với ~1.0-1.8 s), sai khác phổ so với bản gốc ~1.2-1.3 dB - thấp hơn ngưỡng nhiễu giữa các lần chạy lặp lại (~4.3 dB).
