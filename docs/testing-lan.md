# ZA-171 · Acceso a testing desde Windows

Para la sesión en esta LAN, abrir [testing por IPv4](http://192.168.31.76:3101/) mientras el Mac conserve esa dirección. Confirmarla en los ajustes Wi-Fi del Mac antes de la sesión y tras cualquier reconexión. La IP anterior 192.168.31.118 no respondió en esta prueba. Usar el mismo origen durante la sesión para conservar el acceso a los borradores locales del navegador.

## Repetir desde cada equipo Windows

Desde la raíz de la API, cerrar pestañas de testing, dejar el cliente sin consultar el sitio y anotar cuánto tiempo pasó. No precalentar con ping, vaciar cachés ni detener el monitor. Sustituir la IP por la que indique el Mac.

```powershell
.\scripts\check-testing-lan.ps1 -MacIPv4 192.168.31.76
```

El primer GET mide la portada por IP. Después se compara el nombre en modo automático, IPv4, IPv6 y con la misma cabecera Host fijando la IP solo para esa petición. Al final se consulta la salud pública por ambas rutas. Sin reintentos ni redirecciones. Las marcas de curl son segundos acumulados desde el inicio. Para una conexión correcta, TCP tarda `connect − lookup` y la espera al primer byte tras conectar tarda `first_byte − connect`. HTTP 000 significa que no hubo respuesta HTTP. Consultar la línea Trying y el código de salida para distinguir resolución (6), conexión (7) y tiempo agotado (28).

Repetir en Brave tras la inactividad habitual y anotar el primer resultado antes de refrescar. Para comparar redes, registrar hora, IP y MAC de la interfaz en cada red, repetir la prueba y comparar la IP de Trying con la del Mac. Mantener intactas las comprobaciones de [ZA-127](health-monitor.md).

## Evidencia del 21 de diciembre de 2026 · Costa Rica

- 19:41:02 · El nombre resolvió a 192.168.31.76 en 9,5 ms. TCP tardó 125 ms y la portada devolvió 200 en 174 ms. La IP anterior agotó 5 s sin conectar.
- 19:41:25 · Por .76 la portada respondió 200 en 108 ms y la salud 200 en 23 ms con estado ok. Por nombre, la resolución terminó en 134 y 10 ms respectivamente, pero ambas conexiones fallaron antes de HTTP (curl 7, 2,58 y 2,20 s). La consulta DNS exclusiva de tipo A indicó nombre inexistente.
- 19:41:58 · El nombre volvió a resolver a .76 y respondió 200 en 89 ms. Forzar IPv4 funcionó. Forzar IPv6 no obtuvo dirección. En otra consulta anterior Windows había devuelto solo una dirección IPv6 de enlace local. No se registró la dirección intentada en los dos fallos de conexión, por lo que no se puede atribuir su causa a IPv6.

- 19:43:29 · Tras 90 s sin solicitudes de la prueba, el primer GET por .76 obtuvo 200 en 24 ms (TCP 3,7 ms). Por nombre Windows devolvió únicamente IPv6 de enlace local en 9,9 ms. El puerto 3101 rechazó la conexión tras 2,30 s. Forzar IPv4 por nombre falló en resolución (6), forzar IPv6 reprodujo el rechazo (7). Fijar .76 para el mismo nombre con `--resolve` devolvió 200 en 20 ms. Salud por .76 respondió 200 en 11 ms y por nombre volvió a fallar por IPv6.

La última serie confirma un fallo antes de HTTP al obtener únicamente IPv6 sin un puerto accesible en esa dirección. Falta identificar por qué a veces no aparece la IPv4 y comprobar en el Mac qué interfaces atienden el puerto. Se probó con curl desde un solo Windows, sin simular suspensión del Mac. El propietario pospuso el cambio de red. Quedan pendientes esa comparación y la validación en los demás clientes de la sesión.

## Estabilidad entre reconexiones

La IP numérica evita la dependencia del nombre, pero sigue sujeta a DHCP. Para conservar una URL, acordar con el propietario una red preferida y una reserva DHCP para la dirección MAC estable del Mac en esa red. Confirmar antes que el router permite la reserva y que la dirección está libre o asignada a ese dispositivo. Si la otra red usa una MAC distinta, verificar su concesión por separado. No duplicar una reserva de IP para dos dispositivos. Reversión mediante retirada de la reserva y renovación de la concesión. No requiere cambiar el DNS de la casa ni instalar servicios en Docker.
