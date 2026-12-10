@echo off
title Rustify — Cliente de Spotify en Rust
set "EXE=%~dp0src-tauri\target\release\rustify.exe"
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
