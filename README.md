# Rustify

Reproductor de escritorio para Windows construido con Tauri y Rust. Combina Spotify, archivos de audio locales y fondos de Wallpaper Engine en una interfaz React de estilo Ambient Glass.

## Ejecutable para Windows

Las versiones publicadas estarán disponibles en [GitHub Releases](https://github.com/mxto1447/rustify/releases), con un instalador y un ejecutable independiente para Windows x64. Se necesita WebView2 Runtime; si los binarios no están firmados, Windows puede mostrar una advertencia.

Para ejecutar el código fuente, instala las dependencias como se indica en **Compilación** y usa `Abrir Rustify.bat`. Las nuevas compilaciones generan `rustify.exe`. El release histórico asociado a `dev` contiene Sona y no corresponde a la versión actual.

## Contribuir

Cualquier persona con cuenta de GitHub puede proponer un cambio desde un fork, sin pedir acceso de escritura. La [guía de contribución](CONTRIBUTING.md) explica cómo probar el cambio y abrir un pull request hacia `main`.

## Funciones

- **Spotify:** inicio de sesión OAuth 2.0 con PKCE, búsqueda, playlists, canciones favoritas y recientes, cola, controles de reproducción y transferencia a dispositivos Spotify Connect.
- **Reproducción local:** búsqueda de música en carpetas elegidas y reproducción de MP3, FLAC, WAV, OGG y M4A.
- **Letras:** consulta de letras sincronizadas en LRCLIB, desplazamiento con la canción y caché local.
- **Wallpaper Engine:** detección de la instalación y biblioteca, fondos de Workshop y locales, sincronización del fondo activo, reproducción de video y páginas web, selección de fondos y aplicación al escritorio. Las escenas que no se pueden reproducir directamente pueden usar una captura de la ventana de Wallpaper Engine y su vista previa.
- **Fondos personalizados:** selección de video, GIF o imagen local, más fondos ambientales generados a partir de la portada.
- **Audio y visualización:** ecualizador de 10 bandas con presets, visualizador y modos de desenfoque, tinte, oscurecimiento y Zen.
- **Integración de Windows:** lectura de la sesión multimedia del sistema (SMTC) y controles de reproducción cuando Spotify Desktop está activo.
- **Cola unificada y recomendaciones:** cola única para Spotify, YouTube Music, música local y servidores (reordenable y persistente), mezcla "Para ti" y mixes por artista generados desde tu historial.
- **Sin conexión e importación:** descargas de YouTube Music a `Música/Rustify`, importación de playlists públicas de Spotify por enlace (sin iniciar sesión), CSV (Exportify/TuneMyMusic) y .M3U, y reanudación de la última sesión.
- **Modo inmersivo:** reproductor a pantalla completa con letras sincronizadas que también funciona en ventana, con minimizar, maximizar y pantalla completa real (F11).

Algunas funciones dependen de Spotify Desktop, una sesión de Spotify válida o de tener Wallpaper Engine instalado y en ejecución.

## Cómo está construido

```mermaid
flowchart LR
  UI[React + TypeScript\nVite] --> API[src/api.ts\nTauri invoke]
  API --> CMD[Comandos Tauri\nsrc-tauri/src/lib.rs]
  CMD --> SPOTIFY[Spotify Web API\nPermiso de biblioteca]
  CMD --> SOLOIST[Spotify Soloist\nSesión y reproducción]
  CMD --> AUDIO[librespot + rodio\nAudio local]
  CMD --> WALL[Wallpaper Engine\nWin32 + servidor local]
  CMD --> WIN[Windows SMTC]
  UI --> FX[Web Audio API\nEcualizador y visualizador]
```

- **Interfaz:** React 18 y TypeScript, con Vite como servidor y empaquetador. Los componentes están en `src/components/`, los estilos en `src/styles/app.css` y el procesamiento de audio web en `src/audioEngine.ts`.
- **Puente nativo:** `src/api.ts` encapsula las llamadas `invoke` de Tauri y los tipos compartidos están en `src/types.ts`.
- **Backend:** Tauri 2 y Rust. `src-tauri/src/lib.rs` registra los comandos invocados por la interfaz; los módulos separados gestionan Spotify, audio, letras, archivos locales, Wallpaper Engine, captura de ventanas, SMTC, optimización de memoria/CPU en Windows (`src-tauri/src/perf.rs`) y la configuración.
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

El build también ejecuta `tsc` y Vite. Tauri genera `rustify.exe` en `src-tauri/target/release/`. El identificador de instalación se conserva por compatibilidad y la carpeta de ajustes antigua se migra a `Rustify`.

Para compilar los recursos del instalador de Tauri en vez de solo el ejecutable:

```powershell
bun run tauri build
```

Para iniciar el modo de desarrollo:

```powershell
bun run tauri dev
```

## Configuración de Spotify

1. Obtén tu clave personal de [Spotify Soloist](https://developer.spotify.com/documentation/soloist) y el **Client ID** de tu aplicación personal en el [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) (con la Redirect URI `http://127.0.0.1:5173/callback`).
2. En la pantalla inicial de Rustify, introduce ambos datos y pulsa **Iniciar sesión en Soloist y Biblioteca**: la aplicación iniciará el receptor Soloist y autorizará tu biblioteca y playlists de una sola vez. La sesión se guarda: en los siguientes arranques Rustify entra directamente y reinicia Soloist en segundo plano.
3. Rustify se activa solo como dispositivo de Spotify Connect al reproducir. Si es la primera vez en esa red y Soloist aún no está emparejado, selecciona **Rustify Soloist** una vez en la lista de dispositivos de Spotify (o pulsa **Vincular Soloist automáticamente**).

## Actualizaciones sin reinstalar

Desde la pestaña **Novedades** de la barra lateral puedes revisar el historial de cambios integrado y comprobar nuevas publicaciones en GitHub Releases. Cuando exista una versión superior, pulsa **Actualizar ahora**: Rustify descargará el nuevo ejecutable verificado, reemplazará el binario en caliente y se reiniciará automáticamente conservando tu sesión y configuración.

## Estructura

```text
src/                         Interfaz React, componentes y audio web
src-tauri/src/               Backend Rust y comandos Tauri
src-tauri/capabilities/      Permisos de la aplicación Tauri
src-tauri/icons/             Iconos de Windows y Tauri
```

## Licencia

El código propio de Rustify se distribuye bajo la [GNU GPL versión 3](LICENSE) (`GPL-3.0-only`). Las dependencias, marcas y recursos de terceros conservan sus licencias y condiciones originales.

## Versionado y releases

Las versiones siguen la convención `MAJOR.MINOR.PATCH`; los cambios de cada versión se registran en [CHANGELOG.md](CHANGELOG.md). El proceso para actualizar la versión y generar un borrador de release está en [RELEASE.md](RELEASE.md).
