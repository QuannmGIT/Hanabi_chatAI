@echo off
chcp 65001 >nul
setlocal
echo [Sparkle 100%% Rust] Dang dung ung dung...
"%~dp0sparkle-desktop.exe" --stop
timeout /t 1 >nul
endlocal
