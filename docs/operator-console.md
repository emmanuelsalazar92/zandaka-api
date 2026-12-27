# ZA-157 · Consola de testing desde Windows

**Pendiente de activar en el Mac.** El operador abre [la consola](http://127.0.0.1:3157/console) con un túnel SSH autenticado. La Web sigue en 3101 y la API interna conserva el control de acceso. El túnel protege el trayecto Windows–Mac. No hay cambios de DNS, HTTPS general, SQLite, monitor, claves ni permisos del desplegador.

## Preparación única por el administrador

1. Usar imágenes Web y API con ZA-157. Crear una credencial diferente por operador según [ZA-125](diagnostic-health.md). Generar 32 bytes aleatorios en base64url sin relleno. Entregar el token por un gestor privado, sin argumentos de proceso, historial de terminal, chat, URL ni logs. Guardar solo el SHA-256 hexadecimal del texto del token en los permisos. No registrar Authorization en el proxy.
2. En la configuración privada de la API de testing definir `ZANDAKA_OPERATOR_DIAGNOSTICS_ENABLED=true` y `ZANDAKA_DIAGNOSTICS_ACCESS_JSON` con la lista JSON compacta de objetos `tokenSha256` y `role` de ZA-125. Máximo 16 KiB, 100 entradas, hashes únicos, al menos un operador. Omitir por completo `ZANDAKA_DIAGNOSTICS_ACCESS_FILE` y `ZANDAKA_DIAGNOSTICS_TRUSTED_NETWORK`. Recrear el servicio con esa configuración. Confirmar que el lanzador la mantiene, que el puerto de API sigue interno y que el montaje de SQLite es el único esperado. Si el lanzador descarta los ajustes, detener la activación y corregir la configuración persistente del servicio, sin relajar inspect.
3. En Windows generar una clave exclusiva con frase de paso, sin reemplazar claves existentes. Usar OpenSSH y conservar la identidad del Mac previamente verificada como `zandaka-testing-mac` en `~/.ssh/zandaka_testing_known_hosts`.

   ```powershell
   ssh-keygen.exe -t ed25519 -f "$HOME/.ssh/zandaka_console_ed25519"
   ```

4. En el Mac autorizar solo la pública nueva en una cuenta aislada `zandaka-console`, sin permisos sobre Docker, la DB ni los despliegues. Restringir esa cuenta en sshd a autenticación de clave pública, sin sesiones y con reenvío TCP local exclusivamente al 3101. Ejemplo de bloque al final de la configuración, sujeto a revisión del administrador.

   ```text
   Match User zandaka-console
       AuthenticationMethods publickey
       MaxSessions 0
       AllowTcpForwarding local
       AllowStreamLocalForwarding no
       PermitOpen 127.0.0.1:3101
       AllowAgentForwarding no
       X11Forwarding no
       PermitTTY no
       PermitTunnel no
   ```

   Añadir en authorized_keys de esa cuenta la línea pública con el prefijo `restrict,port-forwarding,permitopen="127.0.0.1:3101"`. Validar sintaxis y configuración efectiva de la cuenta y del usuario de despliegue antes de recargar SSH. Probar que el usuario nuevo no abre shell ni otros destinos. El puerto web completo está dentro del alcance del túnel. Mantener intacta la autorización de despliegue.

## Uso habitual

Desde la raíz de la API en Windows ejecutar con la IPv4 vigente del Mac. `-CheckConfig` solo imprime la configuración efectiva de OpenSSH.

```powershell
.\scripts\operator-console.ps1 -MacIPv4 192.168.31.76
```

Conservar la terminal abierta. Ante error de clave, puerto ocupado o fallo del túnel, no introducir credenciales. Verificar el proceso local y la identidad del Mac antes de continuar. Abrir **http://127.0.0.1:3157/console** en el perfil personal. En la primera consulta marcar el guardado en el gestor del navegador y aceptar el aviso. Después usar **Usar acceso guardado**. Se requiere un gestor compatible con PasswordCredential. Evitar sincronizar la credencial en equipos compartidos. Cerrar el acceso en la consola y terminar el túnel con Ctrl+C.

## Verificación, revocación y recuperación

- Comprobar la ruta detallada por API interna y proxy con 401 sin credencial o credencial incorrecta, 403 para viewer y 200 con los cuatro controles y fecha para operator. Comprobar 200 anónimo en `/api/health` y la hora en Costa Rica tras volver a abrir la consola. No probar tokens por HTTP en la LAN.
- Para revocar, retirar el hash y recrear la API. Si era el último operador, desactivar el indicador y retirar la lista. Verificar 401 para la credencial anterior o 404 al desactivar. Retirar también la clave pública correspondiente y terminar sus túneles activos. Eliminar la entrada del gestor. Para recuperar, emitir credenciales nuevas y repetir el alta. Si cambia la clave del servidor, verificar su huella por un canal independiente antes de actualizar la confianza.
- Para revertir, desactivar el indicador, retirar el JSON y recrear la API antes de volver a imágenes anteriores. Retirar únicamente la configuración SSH dedicada. Confirmar 404 detallado y 200 básico.

## Pruebas locales Windows

Con SQLite temporal, API Express y proxy Next compilado en loopback, ambas rutas dieron 401 sin token y con token inválido, 403 para viewer, 200 para operator con los cuatro controles y 200 anónimo en salud básica. El proveedor de cotización fue simulado. `npm run test:diagnostics` cubre permisos, configuración ambigua y monitor. En Web, Playwright cubre guardado voluntario, reapertura y revocación con gestor simulado. Faltan el alta real, comprobar el túnel y el gestor del navegador del operador en el laboratorio.
