# Cambios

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
