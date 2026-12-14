# Vínculos de transferencias importadas · ZA-148

Una salida y una entrada que ya existen en el libro pueden representar el mismo traslado entre cuentas. El vínculo guarda sus identificadores, propietario y fechas de confirmación y desvinculación en `imported_transfer_link`. Los extremos se leen del libro original y conservan su tipo, fecha, descripción, cuenta, sobre, importe y texto de importe bancario si el importador lo registró. Los saldos y los agregados de ingresos y gastos siguen usando los movimientos originales. ZA-149 incorpora la lectura analítica del vínculo.

## Contrato HTTP

Las operaciones usan el alcance `userId` de la API existente. Este parámetro delimita las consultas y escrituras. El control de acceso al entorno sigue siendo necesario.

La ficha histórica se sirve por GET. La API actual carece de rutas de edición y borrado de movimientos registrados. Las referencias de SQLite restringen el borrado de ambos originales mientras exista su historial de vínculos.

| Operación                                                       | Cuerpo o alcance                                     |
| --------------------------------------------------------------- | ---------------------------------------------------- |
| `POST /api/transactions/imported-transfer-links`                | `{ "userId": 1, "outflowId": 101, "inflowId": 202 }` |
| `POST /api/transactions/imported-transfer-links/:linkId/unlink` | `{ "userId": 1 }`                                    |
| `GET /api/transactions/:id?userId=1`                            | Incluye el objeto `importedTransferLink`             |

Confirmar exige un `EXPENSE` con importe negativo y un `INCOME` con su opuesto exacto, ambos de una sola línea, en CRC o USD y en cuentas diferentes del mismo propietario. La API vuelve a validar los extremos mientras mantiene la transacción de escritura. Las dos mutaciones devuelven HTTP 200 con `id`, `state`, `previousLinkId`, `linkedAt`, `unlinkedAt` y los originales `outflow` e `inflow`. Cada original incluye `id`, `lineId`, `date`, `description`, `type`, `accountId`, `envelopeId`, `currency`, `amount` y `sourceAmountText`. Las fechas del vínculo son UTC en formato ISO 8601.

- El detalle devuelve `linked` si existe un vínculo activo y `unlinked` con el último vínculo cerrado si aplica. `none` indica que nunca se vinculó el movimiento. `unavailable` indica que falta almacenamiento compatible o que los originales de un vínculo no se pueden verificar.
- Un reintento con el mismo par y predecesor devuelve la misma revisión, incluso después de desvincularla. Desvincular dos veces conserva la primera fecha.
- Para volver a vincular el mismo par, enviar `previousLinkId` con el ID de su última revisión desvinculada. La confirmación crea una nueva revisión y conserva la anterior. Para confirmar un par nuevo, omitir `previousLinkId`. Un vínculo anterior con un tercer movimiento debe estar desvinculado.
- HTTP 400 indica datos o extremos inválidos. HTTP 404 cubre originales o vínculos ausentes y fuera del alcance. HTTP 409 indica un conflicto de membresía o de revisión. HTTP 503 `FEATURE_NOT_READY` indica que falta almacenamiento compatible.

Ejecutar la suite API para comprobar los contratos con un libro temporal y datos sintéticos. Consultar la [guía de despliegue](deploy-testing.md#za-148--preparar-vínculos-de-transferencias-importadas) antes de promover la imagen.

## Búsqueda y confirmación desde Movimientos · ZA-150

`GET /api/transactions/:id/imported-transfer-candidates?userId=1&days=5&page=1&q=referencia` busca la contrapartida de un movimiento registrado. `days` es el número de días naturales a cada lado de su fecha contable. Admite 0 a 30 y usa 5 por defecto. La respuesta incluye `anchor`, `items`, `page`, `pageSize` (10) y `hasNext`. La paginación admite hasta 100 páginas y ordena por distancia en días, fecha e ID. `q` admite hasta 100 caracteres y filtra la descripción, incluida la referencia bancaria escrita allí, o un ID exacto.

Se comprueban propietario, dirección, moneda, importe exacto, una sola línea, cuentas diferentes y ausencia de otro vínculo activo o evidencia de presupuesto incompatible. Cada candidato incluye fecha, importe, cuenta, categoría del sobre, descripción e ID. `previousLinkId` identifica la última revisión cerrada de ese par cuando se puede confirmar de nuevo. La consulta es de solo lectura y utiliza `Cache-Control: no-store`.

La ficha exige elegir y revisar ambos lados, incluso con una sola coincidencia. Confirmar revalida la elegibilidad en la transacción de ZA-148. Si se pierde la respuesta, el botón de reintento conserva los mismos IDs y la misma revisión. Si otra sesión cambió el vínculo, actualizar la ficha permite comprobar el estado actual. Desvincular también requiere confirmación y refresca la ficha y los resultados de Movimientos.

La API responde 400 para parámetros o movimientos incompatibles, 404 para el original ausente o fuera del alcance, 409 para un movimiento en uso y 503 si falta la preparación de ZA-148. ZA-150 utiliza el almacenamiento existente. Publicar web y API compatibles y comprobar el flujo con datos sintéticos según la [guía de despliegue](deploy-testing.md).

## Importar desde dos bancos · ZA-151

La revisión por lotes permite consultar una fila asignada y marcarla como **Transferencia pendiente de vincular**. La consulta muestra hasta diez contrapartes exactas en otras cuentas propias en los cinco días anteriores o posteriores. También muestra movimientos de la misma cuenta, día, signo y monto para detectar posibles duplicados. Si ya se registró la fila, abrir su ficha desde la revisión evita volver a importarla. Si representa una operación distinta, se puede confirmar esa decisión tras revisar posibles coincidencias.

El lote guarda la fila marcada y su recibo en una sola transacción SQLite. El ingreso o gasto conserva su clasificación hasta que se confirme el vínculo desde Movimientos. El recibo de importación lleva a la ficha por ID y el vínculo se confirma allí mediante ZA-150, incluso con una sola coincidencia. Una respuesta perdida se reintenta con el UUID original y devuelve el mismo ID. Si un movimiento similar aparece entre la consulta y la escritura, la API devuelve 409 y exige revisión.

- `POST /api/transactions/imported-transfer-rows/preview` recibe `userId`, `accountId`, `envelopeId`, `date`, `currency`, `type` e `amount`. Devuelve `counterparts` y `similar`. La consulta es de solo lectura.
- `POST /api/transactions/imported-transfer-rows` recibe los mismos datos, más `requestId`, `description`, `bankFormat`, los textos de origen disponibles y, tras revisar una coincidencia, `allowSimilar`. Devuelve `{ id }`. Una misma clave de un propietario con datos distintos devuelve 409. El código de referencia de BAC se conserva cuando existe. Las descripciones no identifican una transferencia.
- La pestaña conserva solo las filas marcadas y los identificadores de sus recibos al recargar. Incluye los datos procesados de esas filas para repetir exactamente una petición perdida. Los borradores sin enviar se pueden quitar. Las filas ordinarias mantienen el diario de ZA-96.

La imagen API que incluya ZA-151 prepara `imported_transfer_import` junto con `imported_transfer_link` usando el instalador de ZA-148 actualizado. Se conserva la evidencia previa y el libro original. Consultar la [guía de despliegue](deploy-testing.md).
