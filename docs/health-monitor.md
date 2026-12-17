# ZA-127 · Monitor independiente de testing

Ejecutar el monitor desde un equipo autorizado de la LAN que permanezca encendido aunque el Mac Mini se apague. Windows es un candidato si puede alcanzar la web y el proxy del Mac y permanece despierto. El healthcheck de Docker sigue sirviendo dentro del Mac. Este monitor comprueba los dos destinos desde fuera del host, sin acceso a SQLite, SSH ni al diagnóstico de operadores.

## Instalar y ejecutar

1. Copiar `scripts/health-monitor.mjs` a un directorio local de la cuenta operadora con el Node de la versión del proyecto. Crear allí `testing-monitor.json`. El monitor usa solo módulos estándar de Node.
2. Confirmar la IP o el nombre vigente y probar los dos GET desde el equipo monitor. La portada debe responder HTTP 2xx y `/api/health` debe responder HTTP 2xx con el JSON de liveness. El ejemplo usa la última IP documentada y se debe ajustar si cambió. Los dos endpoints permanecen en la LAN existente.

```json
{
  "web": "http://192.168.31.76:3101/",
  "api": "http://192.168.31.76:3101/api/health",
  "stateFile": "testing-monitor-state.json"
}
```

3. Iniciar una sola instancia con `node health-monitor.mjs run testing-monitor.json` desde esa carpeta. Consultar en otra terminal con `node health-monitor.mjs status testing-monitor.json`. Durante la prueba inicial, verificar `coverage: recent` y ambos resultados `ok`. Si se instala un servicio o tarea programada, usar la cuenta operadora y la política de una sola instancia.
4. Para desactivar, detener el proceso o la tarea. Conservar el archivo de estado para reanudar el mismo historial y las incidencias abiertas. Si cambian los destinos, elegir un archivo de estado distinto para mantener separada la evidencia de la red anterior.

## Interpretar el estado y el registro

El monitor prueba ambos objetivos en paralelo cada **60 s**, con plazo de **5 s** por destino. Cada objetivo abre una incidencia tras dos fallos consecutivos y la cierra con la primera lectura correcta. El archivo guarda el último resultado y su hora UTC, la incidencia actual y las 100 transiciones más recientes. El reinicio recupera el estado del mismo par de destinos. El registro se actualiza por reemplazo atómico y debe permanecer en almacenamiento local.

| Campo o resultado                     | Interpretación                                                                                                                                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `coverage: recent`                    | El monitor guardó un latido reciente. Leer el estado individual de Web y API.                                                                                                                                            |
| `coverage: unknown`                   | Falta el latido, está en el futuro o tiene más de 125 s con los valores predeterminados. Las observaciones anteriores quedan como evidencia histórica. Revisar el proceso, el equipo monitor y la escritura del archivo. |
| `http_5xx`                            | El destino o su proxy respondieron con error del servidor. El código no localiza qué componente falló.                                                                                                                   |
| `timeout`, `dns`, `network`           | El destino fue inalcanzable desde el monitor por plazo, resolución o transporte. Puede ser un problema de red o del destino.                                                                                             |
| `unexpected_http`, `invalid_liveness` | Se obtuvo una respuesta distinta de la esperada. Verificar acceso, URL y salud del proxy. Los redireccionamientos quedan registrados en la URL original.                                                                 |
| `ok`                                  | Web recibió HTTP 2xx. API recibió el contrato de proceso. Estas señales cubren la portada y el liveness.                                                                                                                 |

En v1, la cuenta operadora consulta el registro local con `status`. La implementación no configura destinatarios, envíos externos, cuenta de pago, nuevos puertos ni tareas persistentes. Si el propio monitor se apaga, su último latido solo se puede consultar desde un proceso que pueda leer el archivo de estado.

## Reproducir la aceptación

Desde el repositorio, ejecutar `node --test tests/health-monitor.test.mjs`. El fixture usa HTTP loopback y lanza el monitor como un segundo proceso. Reproduce respuesta inicial, dos fallos y tres fallos adicionales, errores de transporte, timeout, pérdida de latido, reinicio sin duplicados y recuperación de ambas incidencias. Los intervalos acelerados se configuran solo en el fixture. Para validar cobertura real del Mac, repetir la comprobación de los dos GET desde el host definitivo.
