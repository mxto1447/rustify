# Cambios

## [3.0.0]

Reconstrucción mayor del motor de audio y la experiencia visual: integración completa del motor nativo **Mystify (Rust, sin Spotify Soloist, sin librespot y sin claves de desarrollador)** junto con **todas las funciones y el motor de reproducción de YouTube Music de Aeri** (`visionOS` + fallback `HLS itag 234`), **30 temas** y compatibilidad total con Wallpaper Engine, música local, Radio, LAN Jam, Plugins, Discord RPC y Scrobbling.

### Novedades

- **Motor Nativo Mystify para Spotify (sin Soloist):** integración de `mystify-core`, `mystify-audio`, `mystify-player` y `mystify-proto` con inicio de sesión OAuth 2.0 Device Flow en 1 clic (y autodetección DPoP de Spotify Desktop), descifrado PlayPlay, streaming directo desde CDN con **FLAC Lossless (24-bit)** y **Ogg Vorbis 320/160/96 kbps** (cuentas Free y Premium).
- **Motor YouTube Music + Ecosistema Aeri completo:**
  - Reproducción `visionOS` / `IOS_PRODUCER` / `ANDROID_VR` con selección de pista original (`xtags` `acont=original` sin doblajes automáticos) y **fallback HLS `itag 234` ADTS AAC** anti-cortes de 1 MiB.
  - **Descargas Offline** (`Música/Rustify Downloads`) servidas en `0 ms` sin conexión.
  - **SponsorBlock privado** (prefijo SHA-256) para saltar intros, anuncios y segmentos no musicales en YouTube Music.
  - **Charts** globales y por país, **Estados de ánimo y géneros**, sugerencias de búsqueda en vivo y pestaña de **Comentarios** en Now Playing.
  - **Enlace universal:** pega URLs de YouTube, YouTube Music, Spotify, Apple Music o TikTok para reproducir o abrir al instante.
  - **Transferencia de playlists** de Spotify a YouTube Music en 1 clic.
  - **Windows Keep Awake**, conmutador de **tono preservado / efecto vinilo** al cambiar velocidad, **salto de silencios finales** y **filtro de canciones explícitas (E)**.
- **Diseño Liquid Glass + Flat Mystify y Galería de 30 Temas:** cambia en vivo entre **Liquid Glass** (sliders de blur y opacidad) y **Flat Mystify (Spotify)**, con **30 temas** (13 Mystify + 17 Aeri con estilos *Spinning Record*, *Full-Bleed* y *Kawarp*).
- **Ecualizador de 6/12 bandas con Espectro FFT en vivo + Pitch & Key Shifter:** conmutador Basic/Pro, espectro FFT real desde Rust, Auto Preamp con limitador, 8 efectos DSP nativos y piano interactivo de 12 teclas con notación Camelot (`-12` a `+12` semitonos).
- **Cola inteligente con Deshacer (`Ctrl+Z`), Modos Aleatorios y Novedades:** reordenamiento, eliminación y restauración en 30 s, modos de aleatorio (Random, Balanced, Fresh, Smart), bucle A-B nativo y feed **What's New** de artistas seguidos.
- **Letras sincronizadas multi-fuente:** búsqueda concurrente en Spotify, LyricsPlus, BiniLyrics, YouTube Music (`ANDROID_MUSIC` timedLyricsModel) y LRCLIB con karaoke palabra a palabra, coros superpuestos, puntos instrumentales animados y romanización CJK local.

## [2.2.0]

Rediseño visual completo, sesión que ya no se pierde al reiniciar, Spotify Soloist integrado de verdad en la app, cola unificada entre todas las fuentes, recomendaciones "Para ti" según lo que escuchas, modo inmersivo con controles de ventana y nuevas funciones de Sonora (descargas sin conexión, importación sin login y reanudar sesión).

### Novedades

- **Nuevo diseño "Aurora Glass":** sistema de diseño con tokens de color, espaciado, radios y sombras coherentes; barra lateral, barra de título, dock, tarjetas, listas, modales, cola y ajustes rediseñados, con estados de foco/hover más claros y menos ruido visual.
- **Sin iniciar sesión cada vez:** si ya guardaste tu clave de Soloist o tu sesión de Spotify, Rustify entra directamente y restaura la sesión en segundo plano. Una caída momentánea de Soloist ya no borra tus tokens ni te devuelve al asistente de inicio.
- **Spotify Soloist integrado:**
  - Rustify se convierte solo en el dispositivo activo con el comando nativo `activate` de Soloist: ya no hace falta abrir la app de Spotify para elegir "Rustify Soloist".
  - Indicador de estado en la barra de título (iniciando, vinculando, listo, error) con la **calidad real de audio** (`Lossless 24-bit`, `Muy alta 320k`…) leída de `audio_quality`.
  - Vigilante (watchdog) que reinicia Soloist automáticamente si se cierra, reconexión del WebSocket con reintentos y cola de Spotify actualizada en vivo con el evento `queue_changed`.
- **Cola unificada:** "Añadir a la cola" y "Reproducir a continuación" funcionan con Spotify, YouTube Music, música local, Subsonic, Jellyfin y Deezer. La cola se puede reordenar, vaciar, guardar como playlist, se conserva entre reinicios y tiene prioridad sobre la playlist/radio en curso (también cuando el motor es Soloist).
- **Recomendaciones "Para ti":** mezcla personalizada en Inicio generada a partir de tu historial (con más peso a lo reciente, sin repetir lo ya escuchado y variando artistas) y **"Tus mixes"**: radios infinitas de tus artistas más escuchados.
- **Modo inmersivo con controles de ventana:** el reproductor a pantalla completa ya no fuerza la pantalla completa de Windows; puedes **minimizar, maximizar/restaurar, alternar pantalla completa real (F11) y cerrar** sin salir del modo, y arrastrar la ventana desde la barra superior. Rustify recuerda si prefieres abrirlo en pantalla completa.
- **Funciones de Sonora:**
  - **Descargas sin conexión** de YouTube Music (clic derecho → "Descargar sin conexión") reutilizando el spooler en RAM; se guardan en `Música/Rustify` y aparecen en tu biblioteca local.
  - **Importar playlists públicas de Spotify sin iniciar sesión** pegando el enlace (también editoriales `37i9…` y álbumes) e **importar CSV** de Exportify/TuneMyMusic.
  - **Reanudar donde lo dejaste:** Rustify recuerda la última canción, la posición y la cola y te ofrece continuar al abrir la app.
  - "Iniciar radio" ahora funciona con cualquier fuente (local, servidores, Deezer) usando YouTube Music como semilla.

### Correcciones

- Al terminar una canción de Subsonic, Jellyfin o Deezer ya no salta a tu música local: continúa con su propia cola.
- "Anterior" en Subsonic/Jellyfin/Deezer ya no envía el comando a Spotify, y en todas las fuentes locales reinicia la canción si llevas más de 3 segundos.
- El modo aleatorio ya no puede repetir la canción actual como "siguiente".
- "Añadir a la cola" con pistas locales o de servidores ya no falla llamando a la API de Spotify.
- La calidad de stream de Soloist nunca se rellenaba; ahora se muestra correctamente.

### Limpieza

- Quitados de la barra de título el chip "v2", el botón de atajos (sigue disponible con `?`) y el botón duplicado de Widget Island (accesible desde el mini-reproductor y el modo inmersivo).
- Eliminado código muerto del backend (`invalidate_stream_cache`, `fetch_lyrics`) y una propiedad de secreto de cliente sin uso en Ajustes.
- Eliminados identificadores personales de los datos de demostración del modo vista previa.

## [2.1.2]

Correcciones clave tras pruebas en vivo: minimizado nativo en pantalla completa, Radio de YouTube Music resiliente con fallback, proxy dedicado para Radio en vivo (sin cortes ni `.pls`/`.m3u` rotos), corrección de portadas gigantes en Proveedores/Radio y estadísticas Wrapped actualizadas en tiempo real y en vivo.

### Novedades y correcciones

- **Minimizado real desde Pantalla Completa (`minimize_main_window`):** nuevo comando nativo en Rust/Win32 (`ShowWindow(..., SW_MINIMIZE)`) tras salir de pantalla completa y bloqueo temporal de auto-restauración para evitar que Windows vuelva a expandir la ventana al instante.
- **Radio de YouTube Music arreglada:** corregido el modo `ytm:radio` en `handlePlayTrack`, inyección de `visitorData` en InnerTube `next`, fallback automático por búsqueda si un vídeo no tiene mix `RDAMVM`, y avance automático bajo demanda al pulsar Siguiente.
- **Radio en vivo sin bugs:** filtrado de emisoras rotas/HLS-only en Radio Browser, proxy de streaming en vivo sin `Accept-Ranges` ni `Range` para servidores Icecast/Shoutcast, resolución automática de playlists `.pls`/`.m3u` y protección contra duración `Infinity` en `formatMs`.
- **Portadas ajustadas correctamente:** añadidas reglas CSS dedicadas para `.track-thumb`, `.media-card-art`, `.card-grid` y tarjetas de Proveedores/Radio evitando imágenes a tamaño nativo gigante.
- **Wrapped en vivo y tiempo real:** recarga automática con evento `history-updated`, tarjeta **"Escuchando en vivo"** con temporizador segundo a segundo y suma en directo al tiempo total de escucha y rankings.

## [2.1.1]

Corrección crítica de arranque en Windows: solucionado el panic de Tokio al precalentar YouTube Music en `.setup()` / `ytm_prefetch` y añadido gestor nativo de instancia única para despertar la ventana desde la bandeja del sistema en lugar de chocar con WebView2 (`0x800700AA`).

### Novedades y correcciones

- **Corrección crítica de inicio (`tokio::spawn` fuera de runtime):** `youtube_music::prewarm()`, `prefetch_tracks()` y `get_or_start_spool()` ahora usan un dispatcher seguro (`Handle::try_current()` con fallback a `tauri::async_runtime::spawn`) y `ytm_prefetch` es comando `async`.
- **Instancia única nativa en Windows:** al abrir `rustify.exe` mientras ya existe una instancia minimizada en la bandeja del sistema, Rustify despierta y enfoca la ventana existente automáticamente en lugar de fallar con error WebView2 `0x800700AA`.

## [2.1.0]

Motor de reproducción ultrarrápido replicado de **Sonora** (Spooler RAM progresivo, WebSocket persistente para Soloist, Reproductor Integrado Rust 320k, Smart Bridge) y paridad 100% del ecosistema Sonora: **Subsonic/Navidrome, Jellyfin, Deezer, Radio en vivo, Hub de Plugins, Traductor de Letras IA, Libre.fm, OBS Exporter y Ecualizador Paramétrico**.

### Novedades y correcciones

- **Reproducción ultrarrápida estilo Sonora (YouTube Music y Spotify):**
  - Corregido el bug crítico en `audioEngine.ts` que suspendía `AudioContext` al cambiar de pista dejando el audio en silencio; añadida precarga *gapless* en el deck secundario y estado de carga (*spinner*) en el botón Play.
  - Nuevo **Spooler progresivo en RAM + Prefetch automático** para YouTube Music (HTTP/2, precalentamiento de `visitorData`, descarga por bloques de 2 MB, caché LRU de 8 pistas/48 MB, paso directo en saltos de barra y precarga de las próximas 2 pistas en cola/radio/playlists).
  - **Spotify Soloist por WebSocket persistente (<2 ms)** eliminando la reconexión TCP/WS en cada comando y extracción de color de acento e integraciones totalmente asíncronas.
  - **Reproductor Integrado Rust (`librespot` 320 kbps con precarga gapless) en 1 clic** desde Ajustes, login de biblioteca Spotify sin requerir Soloist, caché de estado/dispositivos Spotify Connect y **Smart Bridge (Spotify → YouTube Music)** automático.
- **Proveedores Multi-Fuente estilo Sonora:**
  - **Subsonic / OpenSubsonic / Navidrome** (auth MD5+Salt, búsqueda, álbumes, playlists y streaming proxy local).
  - **Jellyfin Music Server** (login directo, búsqueda, álbumes y streaming universal).
  - **Deezer Catalog** (Top Charts y búsqueda sin cuenta con reproducción completa) y **Radio en vivo (+30,000 emisoras)** con EQ y visualizador.
- **Hub de Plugins, Extensiones, Letras IA y Ecualizador Paramétrico:**
  - Nuevo **Hub de Plugins** con plugins locales de usuario (`%APPDATA%/Rustify/plugins/*.json`) para **Temas/CSS inyectados en vivo** y **Webhooks HTTP**, además de **OBS / Streamer File Exporter** (`now_playing.txt` y `now_playing.json`) y selector de tipografía.
  - **Lectura automática de archivos `.lrc` locales**, **Traductor de letras en tiempo real** (Google / Ollama IA local) y scrobbling para **Libre.fm**.
  - **Ecualizador Paramétrico real** (`Hz`, `Q`, `dB`, `Peaking/LowShelf/HighShelf/LowPass/HighPass`) y **selector de dispositivo de salida de audio (`setSinkId`)**.

## [2.0.0]

Rediseño visual completo **Obsidian Aurora v2.0**, nueva paleta de colores, corrección integral del dock inferior, entrada libre sin Spotify, Jams colaborativos con QR móvil, analítica Wrapped, Crossfade/Normalización DSP y Widget Island flotante.

### Novedades y correcciones

- **Nueva interfaz y paletas de color v2.0:**
  - Nuevo tema predeterminado **Obsidian Aurora**, además de los nuevos presets **Aurora Boreal** y **Amber Sunset** junto con los modos clásicos.
  - Dock inferior flotante estilo cápsula con corrección de desbordamiento del slider de volumen sobre pantalla completa, eliminación del doble anillo de foco en Play/Pause, botón de favoritos alineado al título, tooltip de tiempo al pasar el cursor por la barra de progreso y desvanecimiento suave inferior en el área principal.
  - Barra superior limpia con búsqueda unificada, indicador en vivo de Jam y acceso rápido al Widget Island; barra lateral con secciones de playlists colapsables e importador integrado.
- **Usabilidad e intuición:**
  - **Modo libre sin cuenta de Spotify:** entra directamente a YouTube Music, Música Local y Wallpaper Engine desde la pantalla inicial sin credenciales previas.
  - **Búsqueda unificada global (`Ctrl+K`):** resultados simultáneos de Spotify, YouTube Music y biblioteca local con filtros por fuente en un solo lugar.
  - **Ajustes en 4 pestañas + Panel de Salud del Sistema:** diagnóstico visual de Soloist, Spotify API, YouTube Music y Wallpaper Engine.
  - **Menú contextual (clic derecho):** acciones rápidas sobre cualquier canción en listas, búsqueda, álbumes, artistas, cola e historial.
- **Audio DSP y Letras Sonora ampliadas:**
  - **Crossfade de doble deck (`0–12 s`)**, **Normalización de volumen (ReplayGain)**, **Bass Boost (85 Hz)**, **Balance estéreo (L/C/R)** y **Bucle A-B** interactivo.
  - **Letras con ajuste de sincronización (`-0.25s` / `+0.25s`)** y **escala de fuente (`A-` / `A+`)** tanto en la vista de letras como en Pantalla Completa.
  - **Cola interactiva reordenable** arrastrando canciones o usando flechas, con limpieza rápida.
- **Pantalla Completa minimizable y Widget Island:**
  - Botón para **minimizar la ventana directamente desde el modo pantalla completa** restaurando el fullscreen al volver, además de salto directo al **Widget Island flotante** (`390×78`) con letra sincronizada en vivo.
- **Jams colaborativos, Control Remoto LAN (QR) y Wrapped Stats:**
  - **Sala Jam + Companion Móvil por QR:** servidor local en red Wi-Fi (`0.0.0.0:14280`) para escanear desde el móvil o conectar otro Rustify Desktop, con permisos configurables, cola colaborativa por YouTube Music, **Vote-Skip**, lista de participantes y **reacciones con emojis flotantes en vivo**.
  - **Estadísticas de escucha estilo Wrapped:** historial ampliado hasta 2,500 pistas, filtros (`Hoy`, `7 días`, `30 días`, `Todo`), racha diaria activa, gráfico de actividad por hora (`0–23h`) y últimos 7 días, Top 10 Artistas y Canciones, Top 5 Álbumes y botón **Copiar Wrapped**.
  - **Importador y exportador de playlists:** convierte playlists de Spotify a YouTube Music o importa/exporta archivos `.m3u` / `.m3u8`.

## [1.4.0]

Motor de YouTube Music replicado directamente de **Sonora (`ytmusic-rs`)**, Radio/Auto-Mix en YouTube Music y mejoras estéticas inspiradas en Sonora.

### Novedades y correcciones

- **Motor nativo de YouTube Music idéntico a Sonora (`ytmusic-rs`):**
  - Integrados los clientes InnerTube sin token `VISIONOS` (`1.02`) e `IOS_PRODUCER` (`0.147.945`) con contexto completo, `cpn` aleatorio y verificación previa por rango (`Range: bytes=0-0`) antes de confirmar la URL del stream, evitando cortes al segundo 1 y errores de reproducción en videos y canciones.
  - Añadidas las cabeceras de streaming de Sonora (`Accept-Encoding: identity`, `Origin: https://www.youtube.com`, `Referer: https://www.youtube.com/`) en el proxy Rust `/ytm-stream/{video_id}` con soporte completo de ecualizador de 10 bandas, preamplificador, velocidad y visualizador en tiempo real.
- **Radio y Auto-Mix en YouTube Music:**
  - Nuevo comando `ytm_get_radio` replicando el endpoint `next` (`RDAMVM{video_id}`) de Sonora para generar colas infinitas de pistas relacionadas desde cualquier canción o video, y llenado automático de cola en segundo plano al reproducir una pista suelta.
- **Estética y detalles de interfaz estilo Sonora:**
  - Filtros rápidos en resultados de YouTube Music (`Todo`, `Canciones`, `Artistas`, `Álbumes`) y botón directo de **Radio**.
  - Barras animadas de ecualización en la pista en reproducción, cabeceras con resplandor radial del color de acento adaptativo y barra de reproducción/tarjetas glass refinadas.

## [1.3.1]

Corrección de reproducción de videos y búsqueda en YouTube Music.

### Novedades y correcciones

- **Reproducción de videos de YouTube en YouTube Music:** servido el puente de YouTube IFrame Player desde `http://127.0.0.1:{puerto}/ytm-embed` para evitar el rechazo del origen `http://tauri.localhost` en videos de YouTube, y deduplicados los errores por pista.
- **Eliminado `AbortError` al cambiar o hacer fallback de pistas:** `LocalAudioEngine` ignora interrupciones `AbortError` provocadas por llamadas posteriores a `pause()` o `playUrl()`.
- **Estabilidad de búsqueda en YouTube Music:** configurado cliente HTTP/1.1 en `youtube_music.rs` con reintento automático ante conexiones cerradas y cancelación de respuestas obsoletas al escribir rápido.

## [1.3.0]

Reproducción completa en YouTube Music sin cortes al segundo 1, inicio de sesión y renovación con Refresh Token de Spotify, nuevas funciones inspiradas en Sonora y nuevo logotipo oficial de Rustify.

### Novedades y correcciones

- **Reproducción completa en YouTube Music (fix de corte al segundo 1):** integrado el reproductor oficial YouTube IFrame Player API en WebView2 para evitar los bloqueos HTTP 403 de rangos `>= 1 MB` en `googlevideo.com`, manteniendo el proxy Rust `/ytm-stream/{video_id}` como respaldo automático para pistas sin inserción.
- **Refresh Token en inicio de sesión y renovación automática:** ahora puedes iniciar sesión directamente con tu **Refresh Token** de Spotify sin abrir el navegador (tanto en la pantalla inicial como en Ajustes), los tokens guardados se restauran y renuevan proactivamente al iniciar la app y cada 45 minutos en segundo plano, y se añade el botón **Renovar token (Refresh)** en Ajustes.
- **Funciones de Sonora ampliadas:**
  - **Temporizador de apagado (Sleep Timer):** opciones de `15`, `30`, `45`, `60 min` o `Al terminar pista actual` desde el dock y la paleta de comandos (`Ctrl+P`), con atenuación suave de volumen en los últimos 3 segundos.
  - **Mini-Reproductor flotante siempre visible:** modo compacto (`400×156`) accesible desde la barra superior o `Ctrl+P` con controles de reproducción, progreso y volumen.
  - **Favoritos de YouTube Music:** guarda y reproduce tus canciones favoritas de YouTube Music desde el botón corazón en las listas o en el reproductor.
  - **Estadísticas de escucha:** nueva pestaña en Historial con total de reproducciones, tiempo estimado, desglose por fuente (Spotify / YouTube Music / Local), Top 5 Artistas y Top 5 Canciones.
- **Nuevo logotipo e iconos de Rustify:** nuevo emblema en degradado esmeralda a coral/óxido actualizado en la app, instalador y ejecutable de Windows (`icon.ico` multi-resolución).

## [1.2.1]

Corrección crítica de la reproducción de audio en YouTube Music y mejoras en el servidor multimedia local.

### Novedades y correcciones

- **Corrección de reproducción en YouTube Music (`NotSupportedError`):** se obtiene y cachea `visitorData` desde InnerTube (`/youtubei/v1/visitor_id`), se actualizan los clientes InnerTube (`ANDROID_VR 1.65.10`, `IOS 20.10.4` y `ANDROID 20.10.38`) con las cabeceras requeridas (`X-YouTube-Client-Name`, `X-YouTube-Client-Version`, `X-Goog-Visitor-Id`) y se priorizan formatos AAC (`audio/mp4`) y Opus (`audio/webm`) descartando códecs surround no soportados por WebView2.
- **Proxy de streaming `/ytm-stream/{video_id}`:** corregido el manejo de rangos HTTP para no enviar respuestas `206 Partial Content` cuando el cliente no solicitó cabecera `Range`.

## [1.2.0]

Gran actualización inspirada en Sonora con motor nativo en Rust, reproductor integrado de
YouTube Music, corrección crítica de Soloist (Issue #6) y herramientas avanzadas de escucha.

### Novedades y correcciones

- **Corrección de Issue #6 (Soloist):** corregido el parámetro `--cache-size` de `"32"` a `"100"`
  (mínimo oficial soportado por Soloist) para eliminar el error de arranque en Windows 10/11.
- **Reproductor de YouTube Music integrado en Rust:** busca canciones, artistas y álbumes en
  YouTube Music, explora las secciones de portada y reproduce audio en streaming a través del
  proxy Rust `/ytm-stream/{video_id}` con soporte `Range`, Web Audio EQ de 10 bandas,
  preamplificador y control de velocidad (`0.75x`–`1.5x`).
- **Letras multi-fuente palabra por palabra y romanización nativa:** cascada automática entre
  **LRCLIB → NetEase (`yrc` / `lrc`) → Kugou** con resaltado tipo karaoke y transliteración en
  Rust puro para japonés (Hiragana/Katakana), coreano (Hangul) y cirílico.
- **Discord Rich Presence nativo:** cliente IPC por named pipes de Windows en Rust con detección
  de cambios (0 % CPU en reposo), portada, álbum e insignia configurable.
- **Scrobbling e Historial unificado:** soporte integrado para **Last.fm**, **ListenBrainz** y
  **Maloja**, junto con historial persistente de hasta 500 pistas y filtros por fuente.
- **Páginas de Artista, Álbum, Radio y Lanzamientos:** navegación directa desde cualquier pista,
  cabeceras con carátula difuminada, radio automática y novedades de Spotify.
- **Paleta de comandos (`Ctrl+P`), Lightbox de carátula y Cola interactiva:** acceso rápido a
  vistas, temas (`Adaptativo`, `Medianoche`, `OLED`, `Nord`, `Rosa`, `Esmeralda`), copia de URL de
  carátula, eliminación de pistas en cola y pestaña de recientes.
- **Perfiles de EQ en disco, inicio con Windows y atajos ampliados:** guarda perfiles en
  `equalizer/*.json`, activa el inicio automático en Windows y controla la app con `Ctrl+P`,
  `Ctrl+→/←`, `Shift+→/←`, `M`, `/` y `Alt+1..6`.

## [1.1.0]

Inicio de sesión unificado, actualizaciones automáticas en la aplicación, historial
de versiones integrado y corrección crítica del consumo de GPU (100 %), CPU y memoria RAM en Windows x64.

### Novedades y correcciones

- **Corrección del error de GPU al 100 %:** se eliminaron los shaders Gaussianos CSS `filter: blur()`
  en tiempo real a pantalla completa, las 22 capas `backdrop-filter`, `mix-blend-mode: screen` y las
  animaciones infinitas de rotación/escala (`ambientDrift`, `gentleBreath`, `amDrift`) que saturaban
  el motor 3D/DWM a 60–240 Hz. Ahora las imágenes estáticas se desenfocan una sola vez en un lienzo
  compacto (0 % GPU continua), los videos se muestrean en baja resolución a 15 FPS, la captura de
  escenas pre-desenfoca en Rust a 320 px con cadencia suave y WebView2 conserva la caché de shaders
  y la oclusión nativa de ventanas (`CalculateNativeWinOcclusion`).
- **Inicio de sesión doble en un solo paso:** conecta simultáneamente Spotify Soloist y la
  Web API de Spotify (biblioteca, búsqueda y playlists privadas) desde la pantalla inicial,
  conservando la sesión entre reinicios.
- **Actualizador integrado sin reinstalar:** comprueba nuevas versiones en GitHub Releases,
  descarga `rustify.exe` en segundo plano, reemplaza el ejecutable en caliente y reinicia
  la aplicación automáticamente en 1 clic.
- **Apartado de Novedades (Changelog) en la app:** consulta la versión instalada, las notas
  de cada entrega y el estado de actualizaciones directamente desde la barra lateral.
- **Optimización extrema de CPU y RAM:** modo de 0 % CPU inmediato al perder el foco o minimizar,
  eliminación del registro continuo `--verbose` en Soloist, modo EcoQoS + prioridad baja de memoria
  y consolidación de procesos en WebView2.

## [1.0.0]

Primera versión estable de Rustify para Windows x64, posterior a la distribución
histórica de Sona publicada bajo la etiqueta `dev`.

### Funciones principales

- Reproducción y control de Spotify mediante emparejamiento con Spotify Connect;
  autorización independiente para consultar playlists privadas.
- Reproducción de archivos locales, letras sincronizadas, ecualizador y visualizador.
- Fondos de Wallpaper Engine y fondos personalizados, con integración multimedia de Windows.

Se requiere una sesión de Spotify emparejada, incluso para usar archivos locales.
Algunas funciones requieren Spotify Desktop o Wallpaper Engine.
