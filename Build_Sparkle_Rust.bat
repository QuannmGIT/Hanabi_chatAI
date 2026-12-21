@echo off
chcp 65001 >nul
setlocal
echo [Sparkle 100%% Rust] Dang bien dich lai sparkle-desktop.exe...
set "CARGO_TARGET_DIR=%TEMP%\sparkle-rust-target"
pushd "%~dp0"
cargo build --release
if errorlevel 1 (
    popd
    echo [LOI] Bien dich that bai.
    pause
    exit /b 1
)
popd
copy /Y "%CARGO_TARGET_DIR%\release\sparkle-desktop.exe" "%~dp0sparkle-desktop.exe" >nul
echo [Sparkle 100%% Rust] Bien dich thanh cong: "%~dp0sparkle-desktop.exe"
timeout /t 2 >nul
endlocal
