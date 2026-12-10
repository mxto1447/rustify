# Cómo proponer un cambio

1. Crea un **fork** de [Rustify](https://github.com/mxto1447/rustify), clónalo y crea una rama desde `main`.
2. Haz un cambio que se pueda revisar por separado. Si corriges un error, añade una prueba cuando sea posible.
3. Envía la rama a tu fork. En GitHub selecciona **Contribute → Open pull request** y comprueba que el destino sea `mxto1447/rustify:main`.

## Antes de enviar código

Con los [requisitos de Windows](README.md#requisitos-para-compilar) instalados, ejecuta desde la raíz:

```powershell
bun install --frozen-lockfile
bun test
bun run tauri build --no-bundle
```

La compilación también comprueba TypeScript. Indica qué verificaste; para un cambio solo de documentación basta con revisar los enlaces y la vista previa. No compartas tokens, claves de Spotify ni capturas con datos personales.

## Qué pasa después

GitHub puede pedir a un mantenedor que autorice la primera ejecución de las pruebas de tu fork. Eso no impide abrir el PR. Atiende los comentarios en la misma rama: el PR se actualizará automáticamente. Abrirlo no da permiso para fusionarlo.

Al participar, respeta el [código de conducta](CODE_OF_CONDUCT.md). Para problemas de seguridad, sigue la [política de avisos privados](SECURITY.md) en vez de abrir un issue público.
