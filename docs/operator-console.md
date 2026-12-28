# ZA-157 · Consola de testing

Abrir [Salud de la aplicación](http://mac-mini-de-emmanuel.local:3101/console) en el navegador. También funciona con la IP vigente del Mac y el mismo puerto. No requiere SSH, HTTPS, token ni configuración adicional.

La Web consulta [el resumen de salud](diagnostic-health.md) al cargar y al actualizar. Todos los clientes que alcancen la API o el proxy pueden leer esos estados. No habilitar permisos de operador para esta pantalla.

## Referencia opcional para diagnóstico técnico

Las instrucciones siguientes solo corresponden al acceso restringido a `/api/diagnostics/health`. La consola ya no administra credenciales.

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

## Túnel opcional

Desde la raíz de la API en Windows ejecutar con la IPv4 vigente del Mac. `-CheckConfig` solo imprime la configuración efectiva de OpenSSH.

```powershell
.\scripts\operator-console.ps1 -MacIPv4 192.168.31.76
```

Terminar el túnel con Ctrl+C al finalizar la consulta técnica.

## Verificación, revocación y recuperación

- Comprobar la ruta detallada por API interna y proxy con 401 sin credencial o credencial incorrecta, 403 para viewer y 200 con los cuatro controles y fecha para operator. Comprobar 200 anónimo en `/api/health` y la hora en Costa Rica tras volver a abrir la consola. No probar tokens por HTTP en la LAN.
- Para revocar, retirar el hash y recrear la API. Si era el último operador, desactivar el indicador y retirar la lista. Verificar 401 para la credencial anterior o 404 al desactivar. Retirar también la clave pública correspondiente y terminar sus túneles activos. Eliminar la entrada del gestor. Para recuperar, emitir credenciales nuevas y repetir el alta. Si cambia la clave del servidor, verificar su huella por un canal independiente antes de actualizar la confianza.
- Para revertir, desactivar el indicador, retirar el JSON y recrear la API antes de volver a imágenes anteriores. Retirar únicamente la configuración SSH dedicada. Confirmar 404 detallado y 200 básico.
