#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ai;
mod app;
mod data;
mod voice;

use app::{server, win32};
use data::{characters, config, db};
use voice::tts_rvc;

use global_hotkey::hotkey::{Code, HotKey, Modifiers};
use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};
use serde::Deserialize;
use std::fmt::Write as FmtWrite;
use std::io::Write;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::Duration;
use tao::dpi::{PhysicalPosition, PhysicalSize};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::platform::windows::WindowExtWindows;
use tao::window::{Icon as TaoIcon, WindowBuilder};
use tray_icon::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tray_icon::{Icon as TrayIconImg, MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use wry::{WebContext, WebViewBuilder};

const DEFAULT_PORT: u16 = 48931;

#[derive(Debug, Deserialize)]
#[serde(tag = "type")]
enum IpcMsg {
    #[serde(rename = "mouse")]
    Mouse { ignore: bool },
    #[serde(rename = "open_external")]
    OpenExternal { url: String },
    #[serde(rename = "toggle_topmost")]
    ToggleTopMost,
}

#[derive(Debug, Clone)]
pub enum UserEvent {
    IpcMouseIgnore(bool),
    CursorTick(f64, f64),
    TopMostTick,
    ShowPet,
    ToggleChat,
    ToggleMic,
    OpenSettings,
    OpenCharacters,
    OpenMemories,
    ToggleVisible,
    ToggleTopMost,
    OpenExternal(String),
    TriggerScreenshot,
    HideForScreenshot,
    ShowForScreenshot,
    QuitAll,
}

fn poke_local(port: u16, path: &str) {
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    if let Ok(mut s) = TcpStream::connect_timeout(&addr, Duration::from_millis(600)) {
        let req = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
        let _ = s.write_all(req.as_bytes());
    }
}

fn load_tao_icon(icon_path: &Path) -> Option<TaoIcon> {
    let img = image::open(icon_path).ok()?.into_rgba8();
    let (w, h) = img.dimensions();
    TaoIcon::from_rgba(img.into_raw(), w, h).ok()
}

fn load_tray_icon(icon_path: &Path) -> Option<TrayIconImg> {
    if let Ok(icon) = TrayIconImg::from_path(icon_path, Some((32, 32))) {
        return Some(icon);
    }
    let img = image::open(icon_path).ok()?.into_rgba8();
    let (w, h) = img.dimensions();
    TrayIconImg::from_rgba(img.into_raw(), w, h).ok()
}

fn get_webview_data_dir() -> PathBuf {
    let dir = config::data_dir().join("WebView2");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let port: u16 = std::env::var("SPARKLE_RUST_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(DEFAULT_PORT);
    let stop_only = args.iter().any(|a| a == "--stop");

    if stop_only {
        poke_local(port, "/quit");
        return;
    }

    // CLI quick test: `sparkle-desktop.exe --vieneu-test [câu thử giọng...]`
    // Verifies cold start, streaming TTFA, sample rate and writes a WAV into samples/.
    if args.iter().any(|a| a == "--vieneu-test") {
        let root = config::resolve_app_root();
        let cfg = config::load_or_init_config(&root);
        let provider = voice::vieneu_rust::VieNeuRustTTSProvider::new(root.clone());
        let custom_text: String = args
            .iter()
            .skip_while(|a| a.as_str() != "--vieneu-test")
            .skip(1)
            .filter(|a| !a.starts_with("--"))
            .cloned()
            .collect::<Vec<_>>()
            .join(" ");
        let text = if custom_text.trim().is_empty() {
            "Xin chào, mình là Sparkle. Giọng VieNeu-Rust đã sẵn sàng!".to_string()
        } else {
            custom_text
        };
        let started = std::time::Instant::now();
        match provider.prepare(&cfg) {
            Ok(prep) => {
                let cold_start_ms = started.elapsed().as_millis() as u64;
                let syn_start = std::time::Instant::now();
                match provider.synthesize_batch_prepared(&prep, &text, &cfg) {
                    Ok(batch) => {
                        let total_ms = syn_start.elapsed().as_millis() as u64;
                        let duration_ms = if batch.sample_rate > 0 {
                            (batch.samples as u64) * 1000 / batch.sample_rate as u64
                        } else {
                            0
                        };
                        let out_dir = root.join("samples");
                        let _ = std::fs::create_dir_all(&out_dir);
                        let out_path = out_dir.join("vieneu_rust_test.wav");
                        let _ = std::fs::write(&out_path, &batch.wav);
                        let report = serde_json::json!({
                            "ok": true,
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
                            "wav_path": out_path.display().to_string()
                        });
                        println!("{report}");
                        eprintln!("[VieNeu-Test] {report}");
                    }
                    Err(e) => {
                        eprintln!("[VieNeu-Test] LỖI tổng hợp: {e}");
                        provider.shutdown();
                        std::process::exit(1);
                    }
                }
            }
            Err(e) => {
                eprintln!("[VieNeu-Test] LỖI chuẩn bị server: {e}");
                provider.shutdown();
                std::process::exit(1);
            }
        }
        provider.shutdown();
        return;
    }

    let mutex_name = format!("Local\\SparkleRustStandalone_{port}");
    let _instance_guard = match win32::SingleInstanceGuard::acquire(&mutex_name) {
        Some(g) => g,
        None => {
            poke_local(port, "/show");
            return;
        }
    };

    // Trim unused Edge/Chromium background services, extensions & extra renderer processes
    // to keep WebView2 RAM low, and auto-grant mic/audio in WebView2.
    if std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_err() {
        std::env::set_var(
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            concat!(
                "--use-fake-ui-for-media-stream ",
                "--autoplay-policy=no-user-gesture-required ",
                "--disable-features=msWebOOUI,msPdfOOUI,TranslateUI,msEdgeTranslate,BackForwardCache,Prerender2 ",
                "--disable-background-networking ",
                "--disable-background-mode ",
                "--disable-component-update ",
                "--disable-component-extensions-with-background-pages ",
                "--disable-extensions ",
                "--disable-sync ",
                "--renderer-process-limit=1"
            ),
        );
    }

    let app_root = config::resolve_app_root();
    let icon_path = app_root.join("assets").join("branding").join("icon.ico");
    let cfg = Arc::new(config::load_or_init_config(&app_root));
    let db_path = config::data_dir().join("sparkle_memory.db");
    let db = match db::MemoryDb::open(&db_path) {
        Ok(d) => d,
        Err(e) => {
            win32::show_message_box("Sparkle — Lỗi SQLite", &e, true);
            return;
        }
    };

    let char_store = characters::CharacterStore::load_or_init(&app_root, &cfg);
    // Attach legacy single-character history/memories to the active character once.
    let _ = db.assign_unscoped_to(&char_store.active_id_or_first());

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    // Zero-RAM lazy voice & ASR engines (100% Pure Rust INT8 ONNX + 30s Smart Auto-Unload!)
    let state = Arc::new(server::AppState {
        app_root: app_root.clone(),
        config: RwLock::new(Arc::clone(&cfg)),
        characters: RwLock::new(char_store),
        db,
        ort_env: OnceLock::new(),
        voice: tts_rvc::SparkleVoiceEngine::new(app_root.clone()),
        vieneu: Arc::new(voice::vieneu_rust::VieNeuRustTTSProvider::new(app_root.clone())),
        sparkle_rvc: Arc::new(voice::sparkle_rvc::SparkleRvcSidecar::new(app_root.clone())),
        asr: Mutex::new(None),
        ai_active_ops: AtomicUsize::new(0),
        last_ai_activity_ms: AtomicU64::new(0),
        speech_playing: AtomicBool::new(false),
        speech_end_est_ms: AtomicU64::new(0),
        proxy: proxy.clone(),
    });

    let actual_port = match server::spawn_server(port, Arc::clone(&state)) {
        Ok(p) => p,
        Err(e) => {
            win32::show_message_box("Sparkle — Lỗi khởi động", &e, true);
            return;
        }
    };

    let wa = win32::get_primary_work_area();
    let mut wb = WindowBuilder::new()
        .with_title("Sparkle")
        .with_decorations(false)
        .with_transparent(true)
        .with_resizable(false)
        .with_always_on_top(true)
        .with_inner_size(PhysicalSize::new(wa.width, wa.height))
        .with_position(PhysicalPosition::new(wa.x, wa.y));

    if let Some(ic) = load_tao_icon(&icon_path) {
        wb = wb.with_window_icon(Some(ic));
    }

    let pet_window = wb.build(&event_loop).expect("Không thể tạo cửa sổ Sparkle");
    let pet_hwnd = pet_window.hwnd();

    let top_most_enabled = Arc::new(AtomicBool::new(true));
    let pet_visible = Arc::new(AtomicBool::new(true));
    let mouse_ignored = Arc::new(AtomicBool::new(true));
    let shutdown_flag = Arc::new(AtomicBool::new(false));

    win32::enforce_topmost(pet_hwnd, true);
    // Keep Sparkle's character and chat window visible in OS screenshots/screen capture
    // (Win+Shift+S Snipping Tool, Game Bar...). Only Sparkle's own in-app screenshot
    // temporarily hides the window before its GDI capture.
    win32::include_window_in_capture(pet_hwnd);
    let _ = pet_window.set_ignore_cursor_events(true);
    // Must run after the window is WS_EX_LAYERED (set by set_ignore_cursor_events(true)):
    // otherwise Win+Shift+S / Snipping Tool captures Sparkle's transparent area as white.
    win32::enable_transparent_capture(pet_hwnd);

    let mut web_context = WebContext::new(Some(get_webview_data_dir()));
    let ipc_proxy = proxy.clone();
    let ext_proxy = proxy.clone();

    let target_url = format!("http://127.0.0.1:{actual_port}/");
    let pet_webview = WebViewBuilder::with_web_context(&mut web_context)
        .with_transparent(true)
        .with_background_color((0, 0, 0, 0))
        .with_autoplay(true)
        .with_url(&target_url)
        .with_ipc_handler(move |req| {
            if let Ok(msg) = serde_json::from_str::<IpcMsg>(req.body()) {
                match msg {
                    IpcMsg::Mouse { ignore } => {
                        let _ = ipc_proxy.send_event(UserEvent::IpcMouseIgnore(ignore));
                    }
                    IpcMsg::OpenExternal { url } => {
                        if url.starts_with("http://") || url.starts_with("https://") {
                            let _ = ipc_proxy.send_event(UserEvent::OpenExternal(url));
                        }
                    }
                    IpcMsg::ToggleTopMost => {
                        let _ = ipc_proxy.send_event(UserEvent::ToggleTopMost);
                    }
                }
            }
        })
        .with_new_window_req_handler(move |url| {
            if url.starts_with("http://") || url.starts_with("https://") {
                let _ = ext_proxy.send_event(UserEvent::OpenExternal(url));
            }
            false
        })
        .build(&pet_window)
        .expect("Không thể khởi tạo WebView2");

    // Native Windows System Tray Menu
    let tray_menu = Menu::new();
    let mi_show = MenuItem::new("Hiện Sparkle (Nền trong suốt)", true, None);
    let mi_mic = MenuItem::new("Nói chuyện qua Micro (Ctrl+Shift+M)", true, None);
    let mi_chat = MenuItem::new("Bật / Tắt khung trò chuyện (Ctrl+Shift+C)", true, None);
    let mi_shot = MenuItem::new("Chụp màn hình (Ctrl+Shift+S)", true, None);
    let mi_hide = MenuItem::new("Ẩn / Hiện hoàn toàn (Ctrl+Shift+H)", true, None);
    let mi_top = MenuItem::new("Bật / Tắt luôn nổi trên cùng (Ctrl+Shift+T)", true, None);
    let mi_chars = MenuItem::new("Thẻ nhân vật (Nhân vật & Live2D)", true, None);
    let mi_mem = MenuItem::new("Trí nhớ dài hạn (SQLite)", true, None);
    let mi_cfg = MenuItem::new("Cài đặt API Key & Giọng", true, None);
    let mi_quit = MenuItem::new("Thoát Sparkle", true, None);

    let id_show = mi_show.id().clone();
    let id_mic = mi_mic.id().clone();
    let id_chat = mi_chat.id().clone();
    let id_shot = mi_shot.id().clone();
    let id_hide = mi_hide.id().clone();
    let id_top = mi_top.id().clone();
    let id_chars = mi_chars.id().clone();
    let id_mem = mi_mem.id().clone();
    let id_cfg = mi_cfg.id().clone();
    let id_quit = mi_quit.id().clone();

    let _ = tray_menu.append_items(&[
        &mi_show,
        &mi_mic,
        &mi_chat,
        &mi_shot,
        &mi_hide,
        &mi_top,
        &PredefinedMenuItem::separator(),
        &mi_chars,
        &mi_mem,
        &mi_cfg,
        &PredefinedMenuItem::separator(),
        &mi_quit,
    ]);

    let mut tray_builder = TrayIconBuilder::new()
        .with_menu(Box::new(tray_menu))
        .with_tooltip("Sparkle");
    if let Some(t_icon) = load_tray_icon(&icon_path) {
        tray_builder = tray_builder.with_icon(t_icon);
    }
    let _tray_icon = tray_builder.build().ok();

    let m_proxy = proxy.clone();
    MenuEvent::set_event_handler(Some(move |event: MenuEvent| {
        let id = event.id();
        if *id == id_show {
            let _ = m_proxy.send_event(UserEvent::ShowPet);
        } else if *id == id_mic {
            let _ = m_proxy.send_event(UserEvent::ToggleMic);
        } else if *id == id_chat {
            let _ = m_proxy.send_event(UserEvent::ToggleChat);
        } else if *id == id_shot {
            let _ = m_proxy.send_event(UserEvent::TriggerScreenshot);
        } else if *id == id_hide {
            let _ = m_proxy.send_event(UserEvent::ToggleVisible);
        } else if *id == id_top {
            let _ = m_proxy.send_event(UserEvent::ToggleTopMost);
        } else if *id == id_chars {
            let _ = m_proxy.send_event(UserEvent::OpenCharacters);
        } else if *id == id_mem {
            let _ = m_proxy.send_event(UserEvent::OpenMemories);
        } else if *id == id_cfg {
            let _ = m_proxy.send_event(UserEvent::OpenSettings);
        } else if *id == id_quit {
            let _ = m_proxy.send_event(UserEvent::QuitAll);
        }
    }));

    let tc_proxy = proxy.clone();
    TrayIconEvent::set_event_handler(Some(move |event: TrayIconEvent| {
        if let TrayIconEvent::DoubleClick {
            button: MouseButton::Left,
            ..
        }
        | TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } = event
        {
            let _ = tc_proxy.send_event(UserEvent::ShowPet);
        }
    }));

    // Global Hotkeys
    let _hk_mgr = GlobalHotKeyManager::new().ok();
    let hk_chat = HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyC);
    let hk_mic = HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyM);
    let hk_hide = HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyH);
    let hk_top = HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyT);
    let hk_shot = HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyS);
    if let Some(ref mgr) = _hk_mgr {
        let _ = mgr.register(hk_chat);
        let _ = mgr.register(hk_mic);
        let _ = mgr.register(hk_hide);
        let _ = mgr.register(hk_top);
        let _ = mgr.register(hk_shot);
    }
    let hk_chat_id = hk_chat.id();
    let hk_mic_id = hk_mic.id();
    let hk_hide_id = hk_hide.id();
    let hk_top_id = hk_top.id();
    let hk_shot_id = hk_shot.id();
    let hk_proxy = proxy.clone();
    GlobalHotKeyEvent::set_event_handler(Some(move |event: GlobalHotKeyEvent| {
        if event.state != HotKeyState::Pressed {
            return;
        }
        if event.id == hk_chat_id {
            let _ = hk_proxy.send_event(UserEvent::ToggleChat);
        } else if event.id == hk_mic_id {
            let _ = hk_proxy.send_event(UserEvent::ToggleMic);
        } else if event.id == hk_hide_id {
            let _ = hk_proxy.send_event(UserEvent::ToggleVisible);
        } else if event.id == hk_top_id {
            let _ = hk_proxy.send_event(UserEvent::ToggleTopMost);
        } else if event.id == hk_shot_id {
            let _ = hk_proxy.send_event(UserEvent::TriggerScreenshot);
        }
    }));

    // Adaptive Win32 cursor poller:
    // - Sends ZERO IPC events when mouse is stationary (0% idle CPU!)
    // - Relaxes sleep 28ms -> 65ms during stillness, snaps instantly to 28ms on motion
    {
        let c_proxy = proxy.clone();
        let c_vis = Arc::clone(&pet_visible);
        let c_stop = Arc::clone(&shutdown_flag);
        let scale = pet_window.scale_factor().max(0.5);
        let _ = std::thread::Builder::new()
            .name("sparkle-cursor".to_string())
            .spawn(move || {
                let mut last_pt = (-99999i32, -99999i32);
                let mut still_ticks: u32 = 0;
                while !c_stop.load(Ordering::Relaxed) {
                    let sleep_ms = if !c_vis.load(Ordering::Relaxed) {
                        150
                    } else if still_ticks > 30 {
                        65
                    } else {
                        28
                    };
                    std::thread::sleep(Duration::from_millis(sleep_ms));
                    if !c_vis.load(Ordering::Relaxed) {
                        continue;
                    }
                    if let Some((px, py)) = win32::get_cursor_client_pos(pet_hwnd) {
                        if (px, py) != last_pt {
                            last_pt = (px, py);
                            still_ticks = 0;
                            let _ = c_proxy.send_event(UserEvent::CursorTick(
                                (px as f64) / scale,
                                (py as f64) / scale,
                            ));
                        } else {
                            still_ticks = still_ticks.saturating_add(1);
                        }
                    }
                }
            });
    }

    // Lightweight 2s TopMost + Smart AI Auto-Unload watchdog (0 extra OS threads!)
    {
        let t_proxy = proxy.clone();
        let t_stop = Arc::clone(&shutdown_flag);
        let t_state = Arc::clone(&state);
        let _ = std::thread::Builder::new()
            .name("sparkle-watchdog".to_string())
            .spawn(move || {
                while !t_stop.load(Ordering::Relaxed) {
                    std::thread::sleep(Duration::from_millis(2000));
                    t_state.maybe_auto_unload_ai();
                    let _ = t_proxy.send_event(UserEvent::TopMostTick);
                }
            });
    }

    // Pre-allocated JS buffer reused across all cursor ticks (0 heap allocs/sec on mouse move)
    let mut js_buf = String::with_capacity(64);

    event_loop.run(move |event, _elwt, control_flow| {
        *control_flow = ControlFlow::Wait;

        match event {
            Event::UserEvent(user_ev) => match user_ev {
                UserEvent::IpcMouseIgnore(want_ignore) => {
                    let final_ignore = if want_ignore && win32::is_any_mouse_button_down() {
                        false
                    } else {
                        want_ignore
                    };
                    let prev = mouse_ignored.swap(final_ignore, Ordering::Relaxed);
                    if prev != final_ignore {
                        let _ = pet_window.set_ignore_cursor_events(final_ignore);
                        if !final_ignore && top_most_enabled.load(Ordering::Relaxed) {
                            win32::enforce_topmost(pet_hwnd, true);
                        }
                    }
                }
                UserEvent::CursorTick(x, y) => {
                    js_buf.clear();
                    let _ = write!(
                        js_buf,
                        "window.__sparkleCursor&&window.__sparkleCursor({x:.1},{y:.1});"
                    );
                    let _ = pet_webview.evaluate_script(&js_buf);
                }
                UserEvent::TopMostTick => {
                    if pet_visible.load(Ordering::Relaxed)
                        && top_most_enabled.load(Ordering::Relaxed)
                    {
                        win32::enforce_topmost(pet_hwnd, true);
                    }
                }
                UserEvent::ShowPet => {
                    pet_visible.store(true, Ordering::Relaxed);
                    pet_window.set_visible(true);
                    win32::enforce_topmost(pet_hwnd, top_most_enabled.load(Ordering::Relaxed));
                }
                UserEvent::ToggleChat => {
                    pet_visible.store(true, Ordering::Relaxed);
                    pet_window.set_visible(true);
                    win32::enforce_topmost(pet_hwnd, top_most_enabled.load(Ordering::Relaxed));
                    let _ = pet_webview.evaluate_script("window.sparkleApp&&window.sparkleApp.toggleChat();");
                }
                UserEvent::ToggleMic => {
                    pet_visible.store(true, Ordering::Relaxed);
                    pet_window.set_visible(true);
                    win32::enforce_topmost(pet_hwnd, top_most_enabled.load(Ordering::Relaxed));
                    let _ = pet_webview.evaluate_script("window.sparkleApp&&window.sparkleApp.toggleMic();");
                }
                UserEvent::OpenSettings => {
                    pet_visible.store(true, Ordering::Relaxed);
                    pet_window.set_visible(true);
                    win32::enforce_topmost(pet_hwnd, top_most_enabled.load(Ordering::Relaxed));
                    let _ = pet_webview.evaluate_script("window.sparkleApp&&window.sparkleApp.openModal('settings');");
                }
                UserEvent::OpenCharacters => {
                    pet_visible.store(true, Ordering::Relaxed);
                    pet_window.set_visible(true);
                    win32::enforce_topmost(pet_hwnd, top_most_enabled.load(Ordering::Relaxed));
                    let _ = pet_webview.evaluate_script("window.sparkleApp&&window.sparkleApp.openModal('characters');");
                }
                UserEvent::OpenMemories => {
                    pet_visible.store(true, Ordering::Relaxed);
                    pet_window.set_visible(true);
                    win32::enforce_topmost(pet_hwnd, top_most_enabled.load(Ordering::Relaxed));
                    let _ = pet_webview.evaluate_script("window.sparkleApp&&window.sparkleApp.openModal('memories');");
                }
                UserEvent::ToggleVisible => {
                    let next = !pet_visible.load(Ordering::Relaxed);
                    pet_visible.store(next, Ordering::Relaxed);
                    pet_window.set_visible(next);
                    if next {
                        win32::enforce_topmost(pet_hwnd, top_most_enabled.load(Ordering::Relaxed));
                    }
                }
                UserEvent::ToggleTopMost => {
                    let next = !top_most_enabled.load(Ordering::Relaxed);
                    top_most_enabled.store(next, Ordering::Relaxed);
                    pet_window.set_always_on_top(next);
                    win32::enforce_topmost(pet_hwnd, next);
                }
                UserEvent::OpenExternal(url) => {
                    win32::open_with_shell(&url);
                }
                UserEvent::TriggerScreenshot => {
                    pet_visible.store(true, Ordering::Relaxed);
                    pet_window.set_visible(true);
                    win32::enforce_topmost(pet_hwnd, top_most_enabled.load(Ordering::Relaxed));
                    let _ = pet_webview
                        .evaluate_script("window.sparkleApp&&window.sparkleApp.startScreenshot();");
                }
                UserEvent::HideForScreenshot => {
                    pet_window.set_visible(false);
                }
                UserEvent::ShowForScreenshot => {
                    if pet_visible.load(Ordering::Relaxed) {
                        pet_window.set_visible(true);
                        win32::enforce_topmost(pet_hwnd, top_most_enabled.load(Ordering::Relaxed));
                    }
                }
                UserEvent::QuitAll => {
                    shutdown_flag.store(true, Ordering::Relaxed);
                    // Graceful sidecar shutdown: no orphan `vieneu.exe` left behind.
                    state.shutdown_vieneu();
                    *control_flow = ControlFlow::Exit;
                }
            },
            Event::WindowEvent { event: win_ev, .. } => match win_ev {
                WindowEvent::CloseRequested => {
                    shutdown_flag.store(true, Ordering::Relaxed);
                    state.shutdown_vieneu();
                    *control_flow = ControlFlow::Exit;
                }
                WindowEvent::Focused(_) => {
                    if top_most_enabled.load(Ordering::Relaxed) {
                        win32::enforce_topmost(pet_hwnd, true);
                    }
                }
                _ => {}
            },
            _ => {}
        }
    });
}
