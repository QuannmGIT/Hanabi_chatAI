# Hanabi / Sparkle — AI Desktop Companion (100% Rust)

Ứng dụng bạn đồng hành AI trên desktop dành cho **Windows**, viết hoàn toàn bằng **Rust** kết hợp giao diện **WebView2** nền trong suốt: hỗ trợ nhân vật **Live2D** và **MMD 3D**, trò chuyện thông minh với LLM (DeepSeek / OpenAI-compatible API), **trí nhớ dài hạn SQLite**, giọng nói tiếng Việt thuần Rust (**VieNeu TTS / Piper + RVC** qua ONNX Runtime), nhận dạng giọng nói (**ASR**) và **chụp màn hình** để AI quan sát trực tiếp.

---

## Tính năng nổi bật

- **Nhân vật 2D Live2D & 3D MMD**:
  - Hỗ trợ Live2D (Cubism Core + PixiJS) với 12 tư thế/biểu cảm (`HappySmile`, `FoxWink`, `Smug`, `Starry`, `Surprised`, `Shy`, `Angry`, `Sad`, `Neutral`, `LipSyncA`, `LipSyncIE`, `LipSyncOU`), theo dõi ánh mắt toàn màn hình và lip-sync theo giọng nói.
  - Hỗ trợ hiển thị 3D MMD (`three.js` + `@moeru/three-mmd`), mô phỏng vật lý tóc/trang phục và bảng tùy chỉnh trang phục.
- **Trò chuyện AI (Brain + Director JSON)**:
  - Tương thích DeepSeek và các API chuẩn OpenAI (`/chat/completions`).
  - Tự động điều khiển biểu cảm, ngữ điệu và kịch bản đọc giọng nói theo từng câu trả lời.
  - Hỗ trợ gửi kèm ảnh chụp vùng màn hình (multimodal) để nhân vật nhìn và phản hồi theo nội dung bạn đang mở.
- **Giọng nói tiếng Việt & Micro hoàn toàn Offline (ONNX thuần Rust)**:
  - 3 chế độ giọng: `vieneu_maianh` (VieNeu TTS), `vieneu_maianh_rvc` (VieNeu + chuyển giọng RVC Sparkle), và `piper_rvc` (Piper + RVC).
  - Nhận dạng giọng nói tiếng Việt qua Micro (ASR ONNX INT8).
  - Cơ chế **Lazy Load & Auto-Unload**: chỉ nạp model khi sử dụng và tự động giải phóng RAM khi nhàn rỗi.
- **Trí nhớ dài hạn & Thẻ nhân vật**:
  - Lưu lịch sử hội thoại và trí nhớ dài hạn riêng cho từng nhân vật trong **SQLite**.
  - Trình quản lý thẻ nhân vật (tạo mới, chỉnh sửa, import/export, tự động quét model trong `assets/live2d/`).
- **Tiện ích & Mini-game tương tác**:
  - Cửa sổ nền trong suốt, click-through thông minh, luôn nổi trên cùng (Always on Top), tích hợp System Tray và phím tắt toàn cục.
  - Chế độ **Tự động trò chuyện & hành động** khi rảnh (Auto Chat).
  - Mini-game chơi trực tiếp cùng nhân vật: **Kéo – Búa – Bao** và **Đoán Tay**.

---

## Yêu cầu hệ thống

- **Hệ điều hành**: Windows 10 / Windows 11 (64-bit).
- **Runtime giao diện**: [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) (thường đã cài sẵn trên Windows 10/11).
- **Công cụ biên dịch** (khi build từ mã nguồn):
  - [Rust toolchain](https://rustup.rs/) (`rustc`, `cargo` bản stable).
  - Visual Studio Build Tools (workload *Desktop development with C++* / MSVC).
- **LLM API**: API Key từ DeepSeek hoặc bất kỳ nhà cung cấp nào hỗ trợ chuẩn OpenAI Chat Completions API.

---

## Cài đặt & Biên dịch

### 1. Clone repository

```powershell
git clone <url-repository-cua-ban>
cd Hanabi_chatAI
```

### 2. Chuẩn bị các file model & runtime

- Đảm bảo 2 file `onnxruntime.dll` và `onnxruntime_providers_shared.dll` nằm ở thư mục gốc (cùng cấp với `sparkle-desktop.exe`).
- Các model mặc định trong dự án sử dụng **đường dẫn tương đối** tính từ thư mục gốc ứng dụng:

| Thành phần | Đường dẫn tương đối mặc định | Bắt buộc? |
| :--- | :--- | :--- |
| VieNeu TTS (giọng tiếng Việt) | `assets/vieneu_v3/` | Có (cho chế độ `vieneu_maianh`) |
| ASR nhận dạng giọng nói | `assets/asr_vi/` | Tùy chọn (khi dùng Micro) |
| Model RVC Sparkle | `assets/rvc_models/SparkleHSRJP.onnx` & `.spki` | Tùy chọn (khi bật RVC) |
| Pretrain RVC (ContentVec & RMVPE) | `assets/rvc_models/pretrain/content_vec_500.onnx` & `rmvpe.onnx` | Chỉ cần nếu dùng chế độ `*_rvc` |
| Piper TTS (tiếng Việt) | `assets/piper_voices/vi_VN-vais1000-medium.onnx` | Chỉ cần nếu dùng chế độ `piper_rvc` |

> Nếu bạn chưa có các file pretrain RVC (`content_vec_500.onnx`, `rmvpe.onnx`), chỉ cần chọn chế độ giọng **`vieneu_maianh`** trong phần Cài đặt — ứng dụng sẽ chạy ngay bằng VieNeu TTS thuần Rust mà không cần RVC.

### 3. Build bản Release

**Cách 1 — Chạy script có sẵn (khuyên dùng):**

```bat
Build_Sparkle_Rust.bat
```

Script sẽ biên dịch `cargo build --release` vào thư mục tạm (`%TEMP%\sparkle-rust-target`) và tự động chép `sparkle-desktop.exe` ra thư mục gốc.

**Cách 2 — Build thủ công bằng PowerShell:**

```powershell
$env:CARGO_TARGET_DIR = "$env:TEMP\sparkle-rust-target"
cargo build --release
Copy-Item "$env:TEMP\sparkle-rust-target\release\sparkle-desktop.exe" .\sparkle-desktop.exe -Force
```

### 4. Khởi chạy & Dừng ứng dụng

- **Chạy ứng dụng**: chạy `Start_Sparkle_Rust.bat` hoặc mở trực tiếp `sparkle-desktop.exe`.
- **Dừng ứng dụng**: chạy `Stop_Sparkle_Rust.bat`, chọn **Thoát Sparkle** ở khay hệ thống (System Tray), hoặc chạy:

```powershell
.\sparkle-desktop.exe --stop
```

---

## Cấu hình lần đầu (API Key & Giọng nói)

1. Sau khi khởi chạy, nhấp chuột phải vào biểu tượng **Sparkle** dưới khay hệ thống (System Tray) và chọn **Cài đặt API Key & Giọng** (hoặc bấm nút cài đặt trên thanh nổi cạnh nhân vật).
2. Điền thông tin kết nối LLM:
   - **API Base URL**: URL endpoint tương thích OpenAI (ví dụ `https://api.deepseek.com/v1` hoặc gateway của bạn).
   - **API Key**: khóa API cá nhân của bạn.
   - **Model**: tên model muốn dùng (ví dụ `deepseek-chat`).
3. Chọn **Chế độ giọng nói**:
   - `vieneu_maianh`: nhẹ nhất, chạy trực tiếp bằng VieNeu TTS có sẵn trong `assets/vieneu_v3/`.
   - `vieneu_maianh_rvc`: VieNeu TTS kết hợp chuyển giọng RVC Sparkle (yêu cầu đủ model RVC + pretrain).
   - `piper_rvc`: Piper TTS kết hợp RVC (yêu cầu thêm model Piper ONNX).
4. Lưu cài đặt và bắt đầu trò chuyện.

> **Bảo mật**: Toàn bộ cấu hình (bao gồm API Key), thẻ nhân vật và cơ sở dữ liệu trí nhớ được lưu cục bộ tại `%LOCALAPPDATA%\SparkleRust\`, hoàn toàn tách biệt khỏi thư mục mã nguồn để tránh lộ thông tin cá nhân khi push lên Git.

---

## Phím tắt toàn cục

| Phím tắt | Chức năng |
| :--- | :--- |
| `Ctrl + Shift + C` | Bật / Tắt khung trò chuyện |
| `Ctrl + Shift + M` | Bật / Tắt nói chuyện qua Micro (ASR) |
| `Ctrl + Shift + S` | Chụp vùng màn hình để gửi kèm vào khung chat |
| `Ctrl + Shift + H` | Ẩn / Hiện toàn bộ cửa sổ nhân vật |
| `Ctrl + Shift + T` | Bật / Tắt chế độ luôn nổi trên cùng (Always on Top) |

Tất cả các thao tác trên cùng mục **Thẻ nhân vật**, **Trí nhớ dài hạn**, **Cài đặt** cũng có sẵn trong menu chuột phải ở **System Tray**.

---

## Cấu trúc thư mục

```text
Hanabi_chatAI/
├─ src/
│  ├─ main.rs                    # Điểm khởi chạy: cửa sổ trong suốt, WebView2, tray, phím tắt
│  ├─ app/                       # Tầng runtime desktop
│  │  ├─ server.rs               # HTTP server nội bộ (mặc định 127.0.0.1:48931) & API /api/*
│  │  ├─ win32.rs                # Win32: click-through, TopMost, chụp màn hình, single-instance
│  │  └─ screenshot.rs           # Pipeline chụp màn hình, crop vùng chọn, tự dọn ảnh sau 7 ngày
│  ├─ data/                      # Tầng dữ liệu bền vững
│  │  ├─ config.rs               # Cấu hình app (%LOCALAPPDATA%\SparkleRust\config.json)
│  │  ├─ db.rs                   # SQLite lịch sử chat & trí nhớ dài hạn theo từng nhân vật
│  │  └─ characters.rs           # Quản lý thẻ nhân vật & quét model Live2D
│  ├─ ai/                        # Tầng trí tuệ nhân tạo
│  │  ├─ llm.rs                  # Client LLM + chuẩn Brain/Director JSON (emotion/style/text)
│  │  └─ prosody.rs              # Phân tách ngữ điệu, khoảng nghỉ và âm thanh biểu cảm
│  └─ voice/                     # Tầng giọng nói thuần Rust (ONNX)
│     ├─ vi_g2p.rs               # Chuyển văn bản tiếng Việt sang âm vị
│     ├─ vieneu_v3.rs            # Engine VieNeu TTS (ONNX)
│     ├─ tts_rvc.rs              # Pipeline Piper / VieNeu + chuyển giọng RVC
│     └─ asr_vi.rs               # Nhận dạng giọng nói tiếng Việt (ONNX INT8)
├─ assets/
│  ├─ web/                       # Giao diện WebView2 (HTML / CSS / JS)
│  │  ├─ index.html
│  │  ├─ css/app.css
│  │  └─ js/                     # Live2D, MMD 3D, chat, thẻ nhân vật, auto-chat, mini-games
│  ├─ libs/                      # Thư viện frontend (Cubism Core, PixiJS, Three.js, three-mmd)
│  ├─ live2d/                    # Các model Live2D (sparkle_v2_vts, mao_pro, yui-*)
│  ├─ mmd/                       # Các model MMD 3D (Sparxie, Evanescia)
│  ├─ rvc_models/                # Model RVC SparkleHSRJP & audio cues
│  ├─ vieneu_v3/                 # Model VieNeu TTS
│  ├─ asr_vi/                    # Model ASR tiếng Việt
│  ├─ branding/icon.ico          # Biểu tượng ứng dụng & khay hệ thống
│  └─ vi_VN-vais1000-medium.onnx.json
├─ scripts/
│  └─ test_brain_director.py     # Script kiểm thử end-to-end /api/chat -> /api/tts
├─ build.rs                      # Nhúng icon Windows vào file thực thi
├─ Cargo.toml / Cargo.lock
├─ Build_Sparkle_Rust.bat        # Build release
├─ Start_Sparkle_Rust.bat        # Chạy ứng dụng
├─ Stop_Sparkle_Rust.bat         # Dừng ứng dụng
└─ onnxruntime*.dll              # Thư viện ONNX Runtime cho Windows
```

---

## Dữ liệu người dùng, Biến môi trường & Kiểm thử

### Dữ liệu cục bộ

Được lưu tại `%LOCALAPPDATA%\SparkleRust\`:
- `config.json`: cấu hình API, giọng nói và đường dẫn model.
- `characters.json`: danh sách thẻ nhân vật.
- `sparkle_memory.db`: cơ sở dữ liệu SQLite chứa lịch sử hội thoại và trí nhớ dài hạn.
- `WebView2/`: dữ liệu cache của WebView2.
- Ảnh chụp màn hình cục bộ (tự động dọn các file cũ hơn 7 ngày).

### Biến môi trường tùy chọn

- `SPARKLE_RUST_PORT`: đổi cổng HTTP server nội bộ (mặc định `48931`).
- `SPARKLE_BASE_URL`: URL server dùng cho script kiểm thử `scripts/test_brain_director.py` (mặc định `http://127.0.0.1:48931`).

### API nội bộ chính

Server nội bộ lắng nghe tại `http://127.0.0.1:48931`:
- `GET /api/health` — kiểm tra trạng thái app và các engine giọng nói.
- `GET / POST /api/config` — đọc / cập nhật cấu hình.
- `GET / POST /api/characters` — quản lý thẻ nhân vật & quét model.
- `POST /api/chat` — gửi tin nhắn (và ảnh chụp màn hình nếu có) tới LLM.
- `POST /api/tts` — tổng hợp giọng nói trả về file WAV.
- `POST /api/stt` — nhận dạng giọng nói từ micro.
- `GET / POST /api/memories` & `GET / DELETE /api/history` — quản lý trí nhớ và lịch sử trò chuyện.

### Kiểm thử & phát triển giao diện

- **Chạy unit test Rust**:

```powershell
cargo test
```

- **Kiểm thử luồng Chat → TTS trên ứng dụng đang chạy** (yêu cầu Python 3):

```powershell
python scripts/test_brain_director.py
```

- **Chỉnh sửa giao diện**: khi sửa các file trong `assets/web/`, bạn **không cần build lại Rust** — chỉ cần khởi động lại ứng dụng để WebView2 nạp giao diện mới.

---

## Khắc phục sự cố

- **Báo lỗi thiếu `content_vec_500.onnx` hoặc `rmvpe.onnx`**: chuyển chế độ giọng sang `vieneu_maianh` trong Cài đặt, hoặc đặt đúng 2 file pretrain vào `assets/rvc_models/pretrain/` (hoặc trỏ đường dẫn tương ứng trong `config.json`).
- **Ứng dụng không khởi động / báo lỗi ONNX Runtime**: kiểm tra `onnxruntime.dll` và `onnxruntime_providers_shared.dll` đã nằm cùng thư mục với `sparkle-desktop.exe`.
- **Cửa sổ không hiển thị giao diện**: cài đặt hoặc cập nhật **Microsoft Edge WebView2 Runtime** (Evergreen Bootstrapper).
- **Trùng cổng `48931`**: đặt biến môi trường `SPARKLE_RUST_PORT` sang một cổng trống khác trước khi khởi chạy.
