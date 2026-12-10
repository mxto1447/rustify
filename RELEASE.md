# Preparar un release de Rustify

Una etiqueta estable `vMAJOR.MINOR.PATCH` subida a un commit de `main` inicia la compilación Windows x64 y crea un **borrador**, no un release público. Revisa y publica el borrador manualmente en GitHub. Este procedimiento no usa ni modifica el release histórico de la etiqueta `dev`.

## Preparar la versión

1. Parte de `main` actualizado en una rama de trabajo y elige una versión estable. Incrementa `MAJOR` para cambios incompatibles, `MINOR` para funcionalidades compatibles y `PATCH` para correcciones compatibles. La primera etiqueta estable prevista es `v1.0.0`.
2. Actualiza todos los manifiestos y lockfiles versionados con Bun:

   ```powershell
   bun run scripts/version.mjs --set 1.0.0
   bun run scripts/version.mjs --check v1.0.0
   ```

   Sustituye `1.0.0` en ambos comandos por la versión elegida. El control comprueba `package.json`, las dos entradas de `package-lock.json`, la configuración de Tauri, `Cargo.toml` y la entrada del proyecto en `Cargo.lock`. `bun.lock` no contiene una versión del paquete raíz. Las preversiones y metadatos de compilación quedan fuera del flujo automático actual.
3. Añade al comienzo de [CHANGELOG.md](CHANGELOG.md) una única sección `## [1.0.0]`, con la versión elegida y notas de usuario verificables. El workflow usa exactamente esa sección como notas del borrador.
4. Ejecuta las pruebas y compila en Windows con Rust/MSVC, Bun y WebView2:

   ```powershell
   bun install --frozen-lockfile
   bun test
   rustup target add x86_64-pc-windows-msvc
   bun run tauri build --target x86_64-pc-windows-msvc --bundles nsis -- --locked
   ```

   Los resultados están en `src-tauri/target/x86_64-pc-windows-msvc/release/`: `rustify.exe` y `bundle/nsis/*-setup.exe`. Prueba el ejecutable desde una carpeta separada. Integra los cambios y espera a que pase CI en `main`.

## Validar en GitHub sin crear una etiqueta

Cuando el workflow esté en `main`, ve a **Actions → Borrador de release → Run workflow** y selecciona `main`. La ejecución manual compila ambos binarios, comprueba el arranque del ejecutable independiente y permite descargar `rustify-windows-release` desde la ejecución. No crea etiquetas ni borradores.

## Crear y revisar el borrador

Estas órdenes crean una etiqueta remota y activan el workflow; ejecútalas **solo cuando quieras preparar el release**:

```powershell
git fetch origin --tags
git switch main
git pull --ff-only origin main
bun run scripts/version.mjs --check v1.0.0
git tag --list v1.0.0
git ls-remote --tags origin refs/tags/v1.0.0
# Continúa únicamente si la etiqueta no existe ni local ni remotamente.
git tag -a v1.0.0 -m "Rustify v1.0.0"
git push origin refs/tags/v1.0.0
```

Consulta la ejecución **Borrador de release** en Actions. El workflow exige que el commit esté en la historia de `main`, que las versiones coincidan con la etiqueta y que existan las notas y ambos binarios. Compila el instalador NSIS, copia el ejecutable a otra carpeta y comprueba que permanezca en ejecución antes de crear el borrador.

En GitHub Releases, revisa las notas y prueba ambos archivos en un Windows x64 con WebView2 Runtime: el instalador `*-setup.exe` y `rustify.exe` independiente. Si no se han firmado, SmartScreen puede mostrar una advertencia. Publica el borrador manualmente cuando la revisión sea satisfactoria.

Si la ejecución falla, inspecciona el error en Actions antes de reintentar. Si ya se creó un borrador parcial, revisa y completa sus archivos manualmente o elimínalo desde GitHub antes de repetir la ejecución; no vuelvas a usar ni muevas una etiqueta ya publicada.
