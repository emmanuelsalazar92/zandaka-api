# Presupuestos mensuales — ZA-97

Implementación del 5 de noviembre de 2026. El nuevo plan mensual conserva el origen USD del ingreso, las asignaciones USD/CRC y el libre sin convertir. Usa `budget_plan`, un almacenamiento auxiliar independiente del presupuesto anterior. **No se preparó una base del usuario durante la implementación; sí se preparó después en la [entrega solicitada de testing del 5 de noviembre](deployments/2026-11-05-testing.md).** Para entregar otro bloque seguir [deploy-testing](deploy-testing.md); publicar imágenes no instala el esquema ni despliega testing.

## Movimientos de inicio de mes · ZA-120

- `GET /api/budget-plans/:id/month-start?userId=…` devuelve la revisión, pasos, evidencia y número de vínculos de pasos que ya no aparecen en el plan vigente.
- `PUT /api/budget-plans/:id/month-start/link` recibe `userId`, `revision`, `step` y `movementIds`. Comprueba el tipo, dirección, moneda y pertenencia. FX usa un gasto en la cuenta USD de ingreso o de reserva del plan y un ingreso CRC en otra cuenta propia. Un pago usa un gasto del sobre de esa línea. Para ambos se requiere un asiento de una sola línea por movimiento seleccionado. La transferencia ya registrada tiene dos líneas opuestas y debe coincidir con ambos extremos del paso.
- `POST /api/budget-plans/:id/month-start/transfer` recibe `userId`, `revision`, `step` y `transfer` con los campos de ZA-90 salvo `userId`. Usa los extremos calculados a partir del abono CRC y del sobre de fondos de la otra cuenta. Valida saldo suficiente y aplica recibo, traslado y vínculo en una misma transacción SQLite. Repetir el mismo `requestId` y cuerpo devuelve el resultado original.

Los vínculos son explícitos por plan y paso. Un mismo movimiento no confirma pasos distintos del mismo plan. Guardar o reabrir el plan deja los vínculos **Por revisar**. Finalizar o fondear preserva los vínculos vigentes porque esas acciones conservan el documento. La tasa real usa los dos importes de los movimientos vinculados. Aplicar el fondeo sigue siendo una operación aparte con su recibo de ZA-97. La [guía de despliegue](deploy-testing.md#za-120--preparar-los-vínculos-de-inicio-de-mes) documenta la tabla auxiliar.

## Seguimiento por sobre · ZA-121

`GET /api/budget-plans/:id/tracking?userId=…` lee la revisión guardada, el intervalo inclusivo del mes contable de Costa Rica y las filas por sobre. Usa `transactions.date` para el mes y conserva `created_at` como fecha de registro. Los importes son cadenas decimales. Las cuentas y categorías quedan restringidas al propietario. El gasto bruto se obtiene con una consulta agregada sobre débitos `EXPENSE`, incluidos los sobres actualmente inactivos. No hay conversión de moneda, modificación de saldos ni recálculo de snapshots.

`planned` es la suma de las líneas vigentes del sobre. El campo `hasPlan` distingue un sobre con gasto y sin plan de un importe pendiente de calcular. Las líneas sin destino verificable se cuentan en `unmappedCount`. `assigned` se verifica contra revisión, líneas, origen, destino e importes asentados del recibo de ZA-97. Un plan sin fondeo confirmado muestra cero. Un plan `funded` con comprobante incompleto o asientos no verificables muestra `null`. La fecha del recibo puede ser posterior al mes. Los ingresos, devoluciones sin relación explícita al gasto, ajustes y transferencias manuales no reducen el gasto ni se atribuyen como fondeo.

`GET /api/transactions` admite el filtro opcional `accountEnvelopeId`. Con ese filtro devuelve solo las líneas del sobre exacto, incluso si está inactivo. Con `type=EXPENSE`, devuelve solamente débitos. La ficha `GET /api/transactions/:id` conserva el movimiento completo. El nuevo seguimiento reutiliza el esquema existente y no requiere preparación adicional.

## Suscripciones · ZA-122

El catálogo por usuario se consulta en `GET /api/budget-plans/subscriptions`. `PUT /api/budget-plans/subscriptions/:id` guarda la definición con `userId`, `revision` y `definition`. Una incorporación copia precio, moneda, IVA, divisa y redondeo en una línea existente del modelo de plan. La línea guarda el ID y revisión del catálogo como referencia. Las tasas ajustadas, la fecha, la fuente de la cotización y la versión de cálculo corresponden al documento mensual guardado. Editar el catálogo no cambia los planes. Editar explícitamente la cotización de un borrador recalcula su previsión con el motor de ZA-97.

`GET /api/budget-plans/:id/subscriptions` devuelve previsiones y comprobantes. `PUT /api/budget-plans/:id/subscriptions/:lineId` vincula con `userId`, `revision`, `transactionId` y `transactionLineId`. Exige una línea de débito de un gasto propio en la cuenta y moneda previstas. Guarda la previsión revisada y la diferencia real menos previsto. Una línea contable se vincula a una sola ocurrencia entre todos los planes. El mismo intento puede repetirse. Cambiar explícitamente la previsión deja el vínculo por revisar y permite volver a confirmar la misma línea. No se agrupan diferentes líneas de importación por importe o descripción. Los vínculos no cambian el libro.

Antes de promover la API, preparar explícitamente el catálogo y los vínculos en testing. Ver [guía de despliegue](deploy-testing.md#za-122--preparar-el-catálogo-y-los-vínculos-de-suscripciones).

## Reserva de ingresos · ZA-123

`GET /api/budget-plans/:id/income-reserve?userId=…` devuelve la reserva rastreada. `PUT` guarda un conjunto de anotaciones con `userId`, `planRevision`, `revision` y `annotations`. Cada anotación selecciona una línea de ingreso USD del mes de cobro y especifica cuánto se reserva para el mes del plan. Se permiten varias quincenas por mes y repartir una línea de ingreso entre planes. El servidor valida la capacidad de crédito de forma transaccional, incluso entre planes guardados en paralelo.

Cada traslado identifica las dos líneas del movimiento USD a USD. Cada conversión identifica el débito USD y el crédito CRC registrados. El monto atribuido al paso puede ser parcial y se limita por el débito y la reserva rastreada en la cuenta de origen. Cada tramo se vincula a una sola anotación para evitar reutilización ambigua. El libre para reservar es el crédito de origen menos sus asignaciones, incluidas las partes ya convertidas. Los importes rastreados son anotaciones independientes de los saldos bancarios. Cambiar o quitar una anotación conserva los movimientos.

El bloque requiere preparar `budget_income_reserve` en testing. [Guía de despliegue](deploy-testing.md#za-123--preparar-el-rastreo-de-reservas)

## Modelo y compatibilidad

Un documento `version: 1` identifica mes presupuestado, mes de cobro, cuentas USD de referencia, modo de ingreso, cotización bancaria, líneas y sobres de fondos por cuenta. Los importes de entrada y resultados de planificación son cadenas decimales. El ingreso base es USD; los pagos pueden ser USD o CRC. No se deduce de nuevo un salario ya neto.

Los estados son `draft` → `finalized` → `funded`. Un preparado puede volver a borrador mientras no esté asignado. Cada escritura incrementa `revision`; una revisión obsoleta devuelve 409. Solo existe un plan por usuario y mes. El ID es un UUID generado antes de guardar, estable durante recuperación. Un borrador admite campos incompletos, pero referencias de cuentas/sobres inválidas se rechazan al guardar. Preparar exige cálculo completo, destinos y fuentes válidos; la disponibilidad se vuelve a comprobar al aplicar.

`budget`, sus líneas, sus contratos `/api/budgets` y las reglas salariales existentes no cambian. La web conserva los presupuestos anteriores en `/budgets/legacy` y sus detalles numéricos. No se convierten ni recalculan documentos históricos. Copiar asignaciones busca el plan nuevo inmediatamente anterior, genera IDs de línea nuevos y conserva ingreso/cotización del actual; requiere guardar explícitamente después.

## Cálculo reproducible

`src/utils/budget-plan.ts`, reflejado en la web, usa Decimal con 60 dígitos de precisión. No convertir resultados de pantalla nuevamente en entradas.

| Concepto                        | Regla                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ingreso neto                    | Entrada directa o bruto − CCSS real − renta real del comprobante. En modo comprobantes debe coincidir exactamente con quincena 1 + quincena 2. No se calcula renta con un tipo de cambio supuesto.                                                                                                                                                                                             |
| Compra presupuestaria USD → CRC | `floor(compra bancaria × (1 − margen / 100))`.                                                                                                                                                                                                                                                                                                                                                 |
| Venta presupuestaria CRC → USD  | `ceil(venta bancaria × (1 + margen / 100))`. Fuente y fecha manuales; margen entre 0 y 20 %.                                                                                                                                                                                                                                                                                                   |
| Compromiso fijo CRC             | Pago original CRC; reserva USD = CRC / compra. Si se elige colchón, subir **cada línea** al dólar entero siguiente antes de sumar.                                                                                                                                                                                                                                                             |
| Fijo USD                        | Reserva original USD; pago USD o equivalente CRC a compra. No se sube al dólar entero.                                                                                                                                                                                                                                                                                                         |
| Porcentaje                      | Porcentaje del neto USD; equivalente CRC a compra cuando corresponde. Sin redondeo adicional al dólar; conservar precisión intermedia.                                                                                                                                                                                                                                                         |
| Suscripción                     | Precio **antes de impuesto**, impuesto configurable explícito. Precio USD pagado CRC: sumar impuesto, multiplicar por venta, redondear al múltiplo de CRC 50 más cercano, obtener reserva USD dividiendo por compra y aplicar el colchón elegido. Precio CRC pagado CRC omite la conversión inicial. Un precio que ya incluye impuesto debe ingresarse con impuesto 0 para evitar duplicación. |
| Liquidación                     | Solo el importe que llegará al sobre se liquida a dos decimales, HALF_UP. La explicación conserva el equivalente previo; los porcentajes no se redondean antes de convertir.                                                                                                                                                                                                                   |
| Referencias                     | 50/30/20 del neto; un grupo excedido se muestra, no obliga a gastar sus referencias ni a convertir el 100 %.                                                                                                                                                                                                                                                                                   |
| Libre                           | Neto − reservas USD. Permanece en la cuenta USD seleccionada; no genera asignación automática. Cierre = neto − asignado − libre = 0.                                                                                                                                                                                                                                                           |

La cotización es una hipótesis de planificación, no una orden bancaria ni una cotización API. El impuesto y los rebajos son datos del usuario; no se presentan como tasas legales actualizadas. Los pagos reales, la conversión de divisas y los traslados bancarios deben registrarse mediante los flujos correspondientes antes de distribuir fondos entre sobres. No se ejecuta automáticamente el día 1.

## Aplicación sin crear dinero

El fondeo anterior generaba ajustes positivos y exigía distribuir el 100 %. El nuevo flujo no lo reutiliza: redistribuye **fondos ya existentes** usando `TransferService`, dentro de la misma cuenta y moneda de cada destino. La cuenta bancaria conserva su total. Se requiere un sobre de fondos distinto de todos los destinos por cada cuenta; no se compensa con el saldo de otra cuenta ni con el libre. No admite saldo insuficiente aunque la cuenta permita sobregiro.

Todo el lote se ejecuta en una transacción SQLite inmediata exterior: transferencias balanceadas, sus confirmaciones `transfer_request` y recibo/estado del plan se confirman juntos. Un fallo posterior revierte también las primeras líneas. Al aplicar se vuelven a validar propiedad, actividad, monedas, saldos, estado y revisión. La fecha contable no puede ser anterior al primer día del mes ni posterior a hoy en `America/Costa_Rica`.

La aplicación exige `requestId` UUID, revisión y fecha inmutables. Repetir el mismo intento en un plan ya asignado devuelve su recibo original sin nuevos movimientos; otro intento devuelve 409. Conservar `budget_plan`, sus recibos y `transfer_request` al revertir imágenes. No restaurar un respaldo sobre movimientos posteriores como consecuencia implícita de una reversión visual.

## Contrato HTTP

Base `/api/budget-plans`. `userId` sigue el contrato existente declarado por el cliente; **no agrega autenticación**. La web actual declara usuario 1. La comprobación de pertenencia limita referencias respecto de ese usuario declarado; no protege frente a alguien que suplante otro `userId`. La autenticación del producto requiere un trabajo separado antes de exponerlo a usuarios no confiables.

| Método y ruta                   | Entrada / efecto                                                                                                                          |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| GET `/`                         | `userId`, `page`, `pageSize`; listado paginado, sin escrituras.                                                                           |
| GET `/options`                  | `userId`; cuentas y sobres activos USD/CRC del usuario, saldos agregados en una consulta de sobres.                                       |
| GET `/:id`                      | `userId`; documento, revisión, cálculo y recibo persistido.                                                                               |
| PUT `/:id`                      | `{userId,expectedRevision,document}`; crear con revisión 0 o guardar borrador. Hash del cuerpo/revisión hace repetible el mismo guardado. |
| POST `/:id/finalize`            | `{userId,revision}`; validar y preparar; sin movimientos.                                                                                 |
| POST `/:id/reopen`              | `{userId,revision}`; volver a borrador antes de asignar.                                                                                  |
| POST `/:id/delete`              | `{userId,revision}`; eliminar solo borrador actual. Reservado al contrato API; la UI nueva no ofrece borrado del plan completo.           |
| GET `/:id/previous-assignments` | `userId`; propuesta de líneas/fuentes anteriores, sin guardar.                                                                            |
| GET `/:id/funding-preview`      | `userId`; destinos, fuentes, importes y disponibilidad actual.                                                                            |
| POST `/:id/fund`                | `{userId,revision,requestId,date}`; aplicar todo o nada, devolver recibo con IDs de movimientos.                                          |

Validación estricta con Zod, consultas parametrizadas, UUID y fechas válidas, máximos de 200 líneas/100 fuentes, importes acotados y precisión de entrada explícita. Error `FEATURE_NOT_READY` 503 si `budget_plan` falta o no coincide con la definición exacta; el arranque no la crea. Fondear además necesita la tabla de idempotencia de ZA-90. Errores inesperados no publican SQL/rutas internas. El recibo no contiene credenciales ni datos bancarios externos.

## Preparación y pruebas

El instalador compilado `node dist/scripts/enable-budget-plans.js --db <archivo existente de testing>` es aditivo, explícito y repetible; exige archivo existente, conserva tablas históricas y rechaza una definición incompatible o triggers inesperados. No ejecutar sobre la copia productiva de auditoría. La instalación inicial del helper SSH solo conocía ZA-90; la [ampliación posterior](testing-deployer-za97.md) incorpora el perfil za90-za97 y ya completó la aceptación Windows. La entrega real enlazada arriba preparó/verificó ambas tablas; las futuras entregas deben volver a verificar compatibilidad sin borrar filas o recibos. Ver la guía de despliegue y su estado vigente. El arranque de Presupuestos no prepara el esquema automáticamente.

`tests/budget-plan.test.ts` usa una DB temporal sintética y HTTP real. Comprueba cálculo, redondeo individual, entradas vacías, esquema repetible/incompatible, revisiones, pertenencia, cuerpos estrictos, preparación, aplicación USD/CRC balanceada, reintento, rollback completo, saldo insuficiente, fechas y copia/borrado. `npm test` también ejecuta las suites históricas. Las pruebas web cubren el contrato de recibos, recuperación y lectura accesible. Ninguna prueba usa bases del usuario.

## Cierre mensual (ZA-124)

`GET /api/budget-plans/:id/close-review?userId=…` devuelve el período, la fecha contable de corte en Costa Rica y la hora de revisión. Para un mes pasado, el corte es el último día. Para el mes en curso, es el día contable actual. Un mes futuro carece de corte.

Los saldos suman las líneas del libro hasta esa fecha, por moneda y sobre, para las cuentas actualmente activas en CRC o USD que existían al corte o tenían actividad registrada hasta entonces. Incluyen los sobres con actividad acumulada hasta el corte. Una conciliación abierta sigue pendiente aunque sea anterior al mes. Para marcar una cuenta como conciliada se requiere evidencia del período, un saldo real igual al del libro al corte y ausencia de movimientos con fecha contable posterior a la conciliación.

Las diferencias consultan los débitos del mes hasta el corte y las asignaciones confirmadas a esa fecha. Cada fuente indisponible vuelve como `null`. La revisión es de solo lectura y usa el esquema existente. No requiere tablas nuevas ni preparación adicional de SQLite.
