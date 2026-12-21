use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, HANDLE, HWND, POINT, RECT, SYSTEMTIME,
};
use windows_sys::Win32::Graphics::Gdi::{
    BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits,
    ReleaseDC, ScreenToClient, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT,
    DIB_RGB_COLORS, RGBQUAD, SRCCOPY,
};
use windows_sys::Win32::System::Memory::{GetProcessHeap, GetProcessHeaps, HeapCompact};
use windows_sys::Win32::System::ProcessStatus::K32EmptyWorkingSet;
use windows_sys::Win32::System::SystemInformation::GetLocalTime;
use windows_sys::Win32::System::Threading::{CreateMutexW, GetCurrentProcess};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows_sys::Win32::UI::Shell::ShellExecuteW;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetWindowLongPtrW, MessageBoxW, SetLayeredWindowAttributes, SetWindowDisplayAffinity,
    SetWindowLongPtrW, SetWindowPos, SystemParametersInfoW, GWL_EXSTYLE, HWND_NOTOPMOST, HWND_TOPMOST,
    LWA_COLORKEY, MB_ICONERROR, MB_ICONINFORMATION, MB_OK, SPI_GETWORKAREA, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOSIZE, SW_SHOWNORMAL, WDA_NONE, WS_EX_LAYERED,
};

fn to_wide(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
}

pub struct SingleInstanceGuard {
    handle: HANDLE,
}

impl SingleInstanceGuard {
    pub fn acquire(name: &str) -> Option<Self> {
        let wide = to_wide(name);
        unsafe {
            let handle = CreateMutexW(std::ptr::null(), 1, wide.as_ptr());
            if handle.is_null() {
                return None;
            }
            if GetLastError() == ERROR_ALREADY_EXISTS {
                CloseHandle(handle);
                return None;
            }
            Some(Self { handle })
        }
    }
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe {
                CloseHandle(self.handle);
            }
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct WorkArea {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

pub fn get_primary_work_area() -> WorkArea {
    unsafe {
        let mut rect = RECT {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        };
        let ok = SystemParametersInfoW(
            SPI_GETWORKAREA,
            0,
            &mut rect as *mut RECT as *mut std::ffi::c_void,
            0,
        );
        if ok != 0 && rect.right > rect.left && rect.bottom > rect.top {
            WorkArea {
                x: rect.left,
                y: rect.top,
                width: (rect.right - rect.left) as u32,
                height: (rect.bottom - rect.top) as u32,
            }
        } else {
            WorkArea {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
            }
        }
    }
}

pub fn enforce_topmost(hwnd: isize, enabled: bool) {
    if hwnd == 0 {
        return;
    }
    unsafe {
        let insert_after = if enabled { HWND_TOPMOST } else { HWND_NOTOPMOST };
        SetWindowPos(
            hwnd as HWND,
            insert_after,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

pub fn get_cursor_client_pos(hwnd: isize) -> Option<(i32, i32)> {
    if hwnd == 0 {
        return None;
    }
    unsafe {
        let mut pt = POINT { x: 0, y: 0 };
        if GetCursorPos(&mut pt) == 0 {
            return None;
        }
        if ScreenToClient(hwnd as HWND, &mut pt) == 0 {
            return None;
        }
        Some((pt.x, pt.y))
    }
}

pub fn is_any_mouse_button_down() -> bool {
    unsafe {
        let left = (GetAsyncKeyState(VK_LBUTTON as i32) as u16) & 0x8000 != 0;
        let right = (GetAsyncKeyState(VK_RBUTTON as i32) as u16) & 0x8000 != 0;
        left || right
    }
}

pub fn open_with_shell(target: &str) {
    let op = to_wide("open");
    let file = to_wide(target);
    unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            op.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        );
    }
}

pub fn show_message_box(title: &str, message: &str, is_error: bool) {
    let w_title = to_wide(title);
    let w_msg = to_wide(message);
    let flags = MB_OK | if is_error { MB_ICONERROR } else { MB_ICONINFORMATION };
    unsafe {
        MessageBoxW(std::ptr::null_mut(), w_msg.as_ptr(), w_title.as_ptr(), flags);
    }
}

/// Allows Sparkle's character and chat window to appear in OS screen capture
/// (Windows Snipping Tool / Win+Shift+S, Game Bar, recording apps...).
/// `WDA_NONE` is the Windows default; setting it explicitly clears any display
/// affinity set earlier. Sparkle's own in-app screenshot hides the window right
/// before its GDI capture instead of excluding it globally.
pub fn include_window_in_capture(hwnd: isize) {
    if hwnd == 0 {
        return;
    }
    unsafe {
        let _ = SetWindowDisplayAffinity(hwnd as HWND, WDA_NONE);
    }
}

/// Keeps the WebView2 transparent area genuinely transparent in OS screen captures
/// (Win+Shift+S Snipping Tool, Game Bar, GDI BitBlt...).
///
/// tao's `with_transparent(true)` implements transparency through
/// `DwmEnableBlurBehindWindow` with an empty blur region. On screen that looks
/// transparent, but capture APIs composite the window's redirection surface and
/// paint the whole transparent area opaque white. Calling
/// `SetLayeredWindowAttributes(..., LWA_COLORKEY)` once while the window is
/// layered switches it out of the DWM blur-behind glass path (the color key is
/// unused by the WebView2 child surface, so no page pixels are keyed out) and
/// the transparency is preserved by DWM/capture APIs from then on, including
/// when tao later toggles the click-through WS_EX_LAYERED style.
pub fn enable_transparent_capture(hwnd: isize) {
    if hwnd == 0 {
        return;
    }
    unsafe {
        let wnd = hwnd as HWND;
        let ex = GetWindowLongPtrW(wnd, GWL_EXSTYLE) as u32;
        if (ex & (WS_EX_LAYERED as u32)) == 0 {
            SetWindowLongPtrW(wnd, GWL_EXSTYLE, (ex | WS_EX_LAYERED as u32) as isize);
        }
        // Color key is a harmless magenta that never appears in the rendered page.
        let _ = SetLayeredWindowAttributes(wnd, 0x00FE00FE, 0, LWA_COLORKEY);
    }
}

/// Captures a rectangle of the Windows desktop (physical screen coordinates) via GDI BitBlt
/// and returns `(width, height, RGBA pixels)` in top-down row order.
pub fn capture_screen_region(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<(u32, u32, Vec<u8>), String> {
    if width <= 0 || height <= 0 || width > 16384 || height > 16384 {
        return Err("Kích thước vùng chụp màn hình không hợp lệ".to_string());
    }
    unsafe {
        let screen_dc = GetDC(std::ptr::null_mut());
        if screen_dc.is_null() {
            return Err("Không lấy được Device Context của màn hình".to_string());
        }
        let mem_dc = CreateCompatibleDC(screen_dc);
        if mem_dc.is_null() {
            ReleaseDC(std::ptr::null_mut(), screen_dc);
            return Err("Không tạo được Device Context bộ nhớ".to_string());
        }
        let bmp = CreateCompatibleBitmap(screen_dc, width, height);
        if bmp.is_null() {
            DeleteDC(mem_dc);
            ReleaseDC(std::ptr::null_mut(), screen_dc);
            return Err("Không tạo được bitmap màn hình".to_string());
        }
        let old = SelectObject(mem_dc, bmp as _);
        let blt_ok = BitBlt(
            mem_dc,
            0,
            0,
            width,
            height,
            screen_dc,
            x,
            y,
            SRCCOPY | CAPTUREBLT,
        );

        let result = if blt_ok == 0 {
            Err("BitBlt thất bại khi chụp màn hình".to_string())
        } else {
            let mut bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height, // top-down DIB
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB,
                    biSizeImage: 0,
                    biXPelsPerMeter: 0,
                    biYPelsPerMeter: 0,
                    biClrUsed: 0,
                    biClrImportant: 0,
                },
                bmiColors: [RGBQUAD {
                    rgbBlue: 0,
                    rgbGreen: 0,
                    rgbRed: 0,
                    rgbReserved: 0,
                }],
            };
            let mut pixels = vec![0u8; (width as usize) * (height as usize) * 4];
            let lines = GetDIBits(
                mem_dc,
                bmp,
                0,
                height as u32,
                pixels.as_mut_ptr() as *mut std::ffi::c_void,
                &mut bmi,
                DIB_RGB_COLORS,
            );
            if lines == 0 {
                Err("GetDIBits thất bại khi đọc điểm ảnh màn hình".to_string())
            } else {
                // GDI gives BGRA; convert to RGBA with an opaque alpha channel.
                for px in pixels.chunks_exact_mut(4) {
                    px.swap(0, 2);
                    px[3] = 255;
                }
                Ok((width as u32, height as u32, pixels))
            }
        };

        SelectObject(mem_dc, old);
        DeleteObject(bmp as _);
        DeleteDC(mem_dc);
        ReleaseDC(std::ptr::null_mut(), screen_dc);
        result
    }
}

/// Local wall-clock timestamp formatted as `YYYYMMDD_HHMMSS` for screenshot filenames.
pub fn local_timestamp_compact() -> String {
    unsafe {
        let mut st: SYSTEMTIME = std::mem::zeroed();
        GetLocalTime(&mut st);
        format!(
            "{:04}{:02}{:02}_{:02}{:02}{:02}",
            st.wYear, st.wMonth, st.wDay, st.wHour, st.wMinute, st.wSecond
        )
    }
}

extern "C" {
    fn _heapmin() -> i32;
}

/// Compacts all MSVC CRT & Win32 process heaps and returns unused Working Set pages immediately to Windows.
pub fn trim_process_memory() {
    unsafe {
        let _ = _heapmin();
        let mut heaps: [HANDLE; 64] = [std::ptr::null_mut(); 64];
        let count = GetProcessHeaps(heaps.len() as u32, heaps.as_mut_ptr()) as usize;
        for &h in heaps.iter().take(count.min(heaps.len())) {
            if !h.is_null() {
                let _ = HeapCompact(h, 0);
            }
        }
        let default_heap = GetProcessHeap();
        if !default_heap.is_null() {
            let _ = HeapCompact(default_heap, 0);
        }
        let proc = GetCurrentProcess();
        let _ = K32EmptyWorkingSet(proc);
    }
}
