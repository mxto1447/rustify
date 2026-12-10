@echo off
title Rustify — Cliente de Spotify en Rust
set "EXE_TARGET=%~dp0src-tauri\target\x86_64-pc-windows-msvc\release\rustify.exe"
set "EXE=%~dp0src-tauri\target\release\rustify.exe"
if exist "%EXE_TARGET%" (
    start "" "%EXE_TARGET%"
    exit /b 0
)
if exist "%EXE%" (
    start "" "%EXE%"
    exit /b 0
)
echo Compilando Rustify por primera vez...
set "PATH=%USERPROFILE%\.bun\bin;%USERPROFILE%\.cargo\bin;%PATH%"
cd /d "%~dp0"
call bun run tauri build --no-bundle
if exist "%EXE%" (
    start "" "%EXE%"
) else (
    pause
)
