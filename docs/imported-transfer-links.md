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
