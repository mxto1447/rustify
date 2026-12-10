# Rustify

Reproductor de escritorio para Windows construido con Tauri y Rust. Combina Spotify, archivos de audio locales y fondos de Wallpaper Engine en una interfaz React de estilo Ambient Glass.

## Ejecutable para Windows

El repositorio incluye la versión **v1** para Windows x64 en `releases/v1/`. Ejecuta `sona.exe` desde esa carpeta y conserva `sona_lib.dll` junto al ejecutable. Esta compilación se generó en modo release y sin instalador.

## Funciones

- **Spotify:** inicio de sesión OAuth 2.0 con PKCE, búsqueda, playlists, canciones favoritas y recientes, cola, controles de reproducción y transferencia a dispositivos Spotify Connect.
- **Reproducción local:** búsqueda de música en carpetas elegidas y reproducción de MP3, FLAC, WAV, OGG y M4A.
- **Letras:** consulta de letras sincronizadas en LRCLIB, desplazamiento con la canción y caché local.
- **Wallpaper Engine:** detección de la instalación y biblioteca, fondos de Workshop y locales, sincronización del fondo activo, reproducción de video y páginas web, selección de fondos y aplicación al escritorio. Las escenas que no se pueden reproducir directamente pueden usar una captura de la ventana de Wallpaper Engine y su vista previa.
- **Fondos personalizados:** selección de video, GIF o imagen local, más fondos ambientales generados a partir de la portada.
- **Audio y visualización:** ecualizador de 10 bandas con presets, visualizador y modos de desenfoque, tinte, oscurecimiento y Zen.
- **Integración de Windows:** lectura de la sesión multimedia del sistema (SMTC) y controles de reproducción cuando Spotify Desktop está activo.

Algunas funciones dependen de Spotify Desktop, una sesión de Spotify válida o de tener Wallpaper Engine instalado y en ejecución.

## Cómo está construido

```mermaid
flowchart LR
  UI[React + TypeScript\nVite] --> API[src/api.ts\nTauri invoke]
  API --> CMD[Comandos Tauri\nsrc-tauri/src/lib.rs]
  CMD --> SPOTIFY[Spotify Web API\nOAuth PKCE]
  CMD --> AUDIO[librespot + rodio\nAudio local]
  CMD --> WALL[Wallpaper Engine\nWin32 + servidor local]
  CMD --> WIN[Windows SMTC]
  UI --> FX[Web Audio API\nEcualizador y visualizador]
```

- **Interfaz:** React 18 y TypeScript, con Vite como servidor y empaquetador. Los componentes están en `src/components/`, los estilos en `src/styles/app.css` y el procesamiento de audio web en `src/audioEngine.ts`.
- **Puente nativo:** `src/api.ts` encapsula las llamadas `invoke` de Tauri y los tipos compartidos están en `src/types.ts`.
- **Backend:** Tauri 2 y Rust. `src-tauri/src/lib.rs` registra los comandos invocados por la interfaz; los módulos separados gestionan Spotify, audio, letras, archivos locales, Wallpaper Engine, captura de ventanas, SMTC y la configuración.
- **Medios:** Rust usa un servidor HTTP local para servir fondos de video con soporte de solicitudes parciales (`206 Partial Content`). La integración de escenas y captura de ventanas usa APIs Win32.

## Requisitos para compilar

- Windows 10/11 x64 y WebView2 Runtime.
- Bun, usado para instalar dependencias, ejecutar Vite y lanzar los comandos de Tauri.
- Rust estable con el target MSVC de 64 bits y las herramientas de compilación de C++ de Visual Studio.

## Compilación

Desde la raíz del repositorio, instala las dependencias y compila el ejecutable nativo:

```powershell
bun install
bun run tauri build --no-bundle
```

El build también ejecuta `tsc` y Vite. Tauri genera el binario en `src-tauri/target/release/`. Para actualizar la compilación versionada del repositorio, copia el ejecutable y la biblioteca nativa a `releases/v1/`:

```powershell
New-Item -ItemType Directory -Force releases/v1 | Out-Null
Copy-Item src-tauri/target/release/sona.exe releases/v1/sona.exe -Force
Copy-Item src-tauri/target/release/sona_lib.dll releases/v1/sona_lib.dll -Force
```

Para compilar los recursos del instalador de Tauri en vez de solo el ejecutable:

```powershell
bun run tauri build
```

Para iniciar el modo de desarrollo:

```powershell
bun run tauri dev
```

## Configuración de Spotify

La integración de Spotify Web API necesita un Client ID configurado desde la aplicación y las URI de redirección permitidas por Spotify para el flujo OAuth que usa el proyecto. Las funciones que leen Spotify Desktop mediante SMTC pueden funcionar sin esa configuración. No publiques credenciales personales ni tokens.

## Estructura

```text
src/                         Interfaz React, componentes y audio web
src-tauri/src/               Backend Rust y comandos Tauri
src-tauri/capabilities/      Permisos de la aplicación Tauri
src-tauri/icons/             Iconos de Windows y Tauri
releases/v1/                 Ejecutable y biblioteca nativa compilados
```

## Estado y distribución

El binario incluido es una compilación de Windows x64; para otros sistemas hay que compilar desde el código fuente con el toolchain correspondiente. Aún no se incluye un archivo de licencia.
