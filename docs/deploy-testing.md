# Desplegar un bloque en testing

## ZA-168 · Correcciones directas (pendiente de despliegue)

Actualizar Web y API juntas. En testing 3101 el esquema fue preparado para alpha.2. Verificar compatibilidad antes del despliegue. Solo si falta el esquema, confirmar identidad del archivo y montaje, detener escritores, respaldar SQLite de forma consistente, registrar SHA-256 y comprobar integridad, claves foráneas y conteos del libro y de reportes. Ejecutar con la API candidata y la ruta interna verificada:

```sh
node dist/scripts/enable-transaction-corrections.js --db <ruta-interna-verificada>
```

Validar tabla `transaction_correction` (vacía en la primera instalación), índice y dos disparadores, integridad, FK y conservación del historial. No requiere migrar importes. Ver [autorización, alcance y pruebas](transaction-corrections.md). En este bloque, el esquema compatible habilita las correcciones del libro 1 sin credenciales en la red local. Todo cliente que alcance la API puede consultar y corregir. No habilitar en redes sin confianza. La configuración anterior de propietario mantiene el acceso bloqueado. Probar con copia desechable, sin modificar el historial del 3101 ni usar esta función como limpieza de QA.

Para desactivar, establecer `ZANDAKA_CORRECTIONS_ENABLED=false` y recrear el backend. Conservar la tabla y recibos. Si ya existen correcciones, mantener una API compatible con la reproducción de las transferencias originales. Una versión anterior leería las líneas vigentes al reintentar una transferencia corregida. Revertir imágenes no revierte los importes y no autoriza restaurar la base.

## ZA-172 · PDF de Reportes y Proyectos (entrega pendiente)

La imagen de API instala Chrome en `/opt/puppeteer`. Conservar el valor integrado de `PUPPETEER_CACHE_DIR` y quitar cualquier ruta antigua de `PUPPETEER_EXECUTABLE_PATH` que apunte a `/root`. Mantener el usuario del servicio. Debe poder ejecutar el navegador y escribir en el directorio temporal del contenedor (normalmente `/tmp`). Cada render usa su propio HOME y directorios XDG, que se eliminan al cerrar Chrome. Este cambio es independiente de la preparación de SQLite de ZA-162.

La etapa `pdf-check` de cada arquitectura ejecuta la API compilada como `501:20` con `HOME=/`, red externa deshabilitada y una base sintética temporal. Comprueba las dos descargas por loopback, HTTP 200, MIME, firma, fin de archivo y cierre del navegador. Para repetir localmente usar `docker build --no-cache-filter pdf-check --progress=plain .` en el repositorio de API. La instalación previa de dependencias requiere red.

Tras una entrega autorizada, repetir el mismo ID histórico por la API interna y el proxy privado en `/api/reports/{id}/html` y `/api/reports/{id}/pdf`. Verificar también `/api/projects/{id}/pdf` con un proyecto existente o una copia desechable. Comprobar HTTP 200, `application/pdf`, firma `%PDF-` e integridad de SQLite. Registrar solo resultados técnicos. Para revertir, recuperar la imagen y configuración previas del bloque, conservando datos y tablas auxiliares. El digest anterior puede volver a fallar con el usuario de QA.

## ZA-162 · Preparación pendiente para Reportes

Antes de publicar este bloque en testing, verificar la ruta y volumen de SQLite, detener escrituras, crear un respaldo consistente y registrar SHA-256, integridad, claves foráneas y número de versiones y líneas. Con la imagen candidata de API y el montaje verificado, ejecutar `node dist/scripts/enable-report-trace.js --db <ruta-interna-verificada>`. El instalador explícito y repetible crea `report_snapshot_trace` con una fila por nueva versión. Rechaza esquemas incompatibles. El arranque de la API solo lee el esquema.

Confirmar que la tabla esté vacía en su primera instalación, que se conserven los conteos anteriores y que `PRAGMA integrity_check` devuelva `ok` y `PRAGMA foreign_key_check` cero filas. Publicar API antes de Web. Sin la tabla, el archivo histórico sigue disponible y generar devuelve conflicto. Verificar una versión anterior y una nueva de prueba en detalle, vista HTML y PDF. El corte corresponde al día de captura en Costa Rica (UTC−6). El mes del informe puede ser distinto. Comprobar que la versión nueva tenga una fila asociada y que una consulta posterior conserve los valores originales.

Para revertir, volver al par previo y conservar la tabla, versiones y respaldos. La versión previa ignora la tabla auxiliar. Las versiones creadas durante una reversión carecerán de esa evidencia. Registrar la entrega efectiva y cualquier reversión. La implementación local solo se ha probado en bases sintéticas.

**Último deploy operativo: [22 de noviembre de 2026](deployments/2026-11-22-testing.md), solicitud 3474c9b8-8970-4b45-b10a-d55a38ca8b64. Web 237d40f / API fc65024 en 192.168.31.76, auxiliares ya compatibles e historia conservada. Sin repetición de suites ni aceptación humana. Reconfirmar estado vigente en cada entrega; los registros inferiores son historia previa.**

**Último deploy operativo: [6 de noviembre de 2026](deployments/2026-11-06-testing.md), solicitud a41b3979-3590-4549-a825-e6b28bddfe8e. Web c22cfc1 / API af90bae en 192.168.31.76. Auxiliares existentes compatibles e historia conservada. Sin pruebas funcionales por petición explícita; aceptación funcional pendiente. Las referencias inferiores a .118 y al bloque anterior son históricas; inspeccionar siempre el destino vigente.**

Esta es la guía de entrada para retomar un despliegue sin depender del chat. Leer también [staging](staging.md) y los requisitos de los tickets posteriores que se incluyan en el bloque. El propietario solicita cuándo desplegar; no se despliega por cada ticket. Los proyectos web y API se promueven juntos mediante imágenes publicadas por GitHub desde `staging`.

**Preparación ZA-107/108/109:** consultar [entrega reversible del rediseño](redesign-release.md) y la documentación web `docs/release-readiness.md`. Incluyen la matriz de pantallas, comparación de rendimiento reconstruida, límites humanos y checklist por etapas. No añaden requisitos de DB, flags monetarios o cambios al endpoint SSH. Son preparación local, no una entrega aplicada. Mantener el perfil `za90-za97` y los controles de respaldo/preservación existentes. Si el propietario solicita únicamente deploy operativo, registrar la omisión de pruebas funcionales sin presentarla como aceptación humana.

El [desplegador SSH del Mac está instalado y pasó la aceptación de lectura desde Windows](testing-deployer-installed.md): identidad contrastada, cliente dedicado, servicios/montaje reales y protocolo de inspección/plan comprobados. **El primer deploy real terminó el 4 de noviembre de 2026 y creó `transfer_request` sin cambios históricos: [registro del bloque aplicado](deployments/2026-11-04-testing.md).** Ese registro acredita esa entrega; comprobar siempre el estado vigente al retomar. Usar el cliente `scripts/testing-ssh-client.mjs` conforme a esa guía. Cada bloque requiere petición del propietario, selección de imágenes y un plan nuevo; un push no despliega testing.

**Entrega anterior (historia): [testing del 5 de noviembre de 2026](deployments/2026-11-05-testing.md), solicitud `076e4ba3-c867-4877-864f-9680605fb4fb`. ZA-97 ya preparada: `budget_plan` creada en el primer intento y verificada compatible en el release final, con `transfer_request` y toda la historia conservadas. Web `a64a2bb` / API `1ec71ac`; 16 GET reales y 27 pruebas funcionales sobre la web publicada aprobadas. El registro incluye la incidencia HTTP LAN, rollback de imágenes y corrección. Verificar siempre el estado vigente antes de otra entrega.**

## Compatibilidad del Resumen — ZA-99

La nueva web requiere una API que implemente `GET /api/reports/monthly-expenses?month=YYYY-MM&type=EXPENSE`, para excluir transferencias del gasto. Promover una pareja del bloque ZA-99; una API anterior puede ignorar el filtro y no es suficiente para este Resumen. Omitir type conserva la consulta anterior. Ver [contrato](dashboard.md). **No requiere DB, tablas o migraciones adicionales.** Su implementación se incluyó en la entrega documentada del 6 de noviembre; eso no acredita una comprobación del estado remoto actual. Verificar en el futuro bloque gastos/actividad del mismo mes y atención independiente del período con datos aislados.

## Preparación de esquema: ZA-97 — requisito de cada bloque

**Todo bloque que incluya Presupuestos Marea (ZA-97) requiere `budget_plan`, además de `transfer_request` de ZA-90.** Al implementar el instalador el 5 de noviembre de 2026 solo se probaron bases sintéticas; la preparación real se ejecutó después, durante el deploy solicitado y registrado arriba. Las siguientes entregas deben verificar compatibilidad y conservar filas/recibos, sin borrar o recrear la tabla. Las tablas `budget` anteriores no cambian ni se migran. Ver [contrato de presupuestos](budget-plans.md).

**La ampliación ZA-97 está instalada y Windows completó su aceptación remota de solo lectura en `192.168.31.118`.** Ver [registro y contrato de la ampliación](testing-deployer-za97.md). El cliente está actualizado: crear un plan nuevo con perfil explícito `za90-za97`; deploy deriva su alcance del plan persistido y exige `budgetPlanReady` en el recibo. Un ACK o recibo antiguo con `transferRequestReady` no acredita ZA-97. Mantener el comando forzado y las restricciones existentes; no eludirlas ni cambiar pins para silenciar drift. La DB real no se preparó durante la instalación de la herramienta.

La ampliación debe cargar `installBudgetPlans` de `/app/dist/db/budget-plan.js` de la candidata, dentro de la misma transacción exterior de preparación, después del backup y con servicios detenidos. Debe verificar la definición con `budgetPlansReady`, rechazar triggers/DDL incompatibles, conservar filas y recibos existentes de ambas tablas auxiliares y demostrar que todas las demás tablas/objetos conservan sus valores. Excluir del fingerprint únicamente la creación esperada de objetos auxiliares; verificar por separado que no cambian sus filas preexistentes. Exigir en el recibo `budgetPlanReady`, tabla creada o ya compatible y preservación histórica, además de los controles actuales. Probar creación, repetición, incompatibilidad y rollback sobre SQLite sintético antes de instalar. Registrar nueva identidad/pins del helper y comprobar inspect/plan desde Windows antes de pedir el deploy.

Si se usa una intervención operativa local autorizada en lugar del helper ampliado, ejecutar **con la imagen API candidata**, el montaje real ya identificado y un backup consistente verificado:

```sh
node dist/scripts/enable-budget-plans.js --db /RUTA_INTERNA_REAL_DE_TESTING.db
```

El marcador debe sustituirse por la ruta comprobada. No arrancar el servidor ni crear una DB/volumen vacío para preparar. No ejecutar CLI manual y worker en paralelo. Comprobar `budget_plan` antes/después, integridad, referencias y preservación de libro, snapshots y presupuestos anteriores. El arranque no prepara el esquema. Sin tabla compatible, la nueva planificación responde 503; sin ZA-90 la aplicación a sobres tampoco puede completarse.

Al promover, comprobar lista/creación/guardado/preparación y consulta del recibo; probar asignación/reintento únicamente con datos aislados. No convertir divisas ni introducir fondos para una prueba visual. Al revertir imágenes **conservar `budget_plan`, `transfer_request` y todos sus recibos**. Registrar explícitamente qué quedó aplicado y qué continúa pendiente. No declarar completo un despliegue ZA-97 solo por actualizar contenedores o por aprobar salud.

## Preparación de esquema: ZA-90

**ZA-90 requiere crear la tabla auxiliar `transfer_request` en la base de testing antes de habilitar las nuevas transferencias. Actualizar las imágenes por sí solo no completa este despliegue.**

Al cerrar la implementación el 3 de noviembre de 2026, no se había ejecutado esta preparación en ninguna base del usuario ni desplegado testing. Esto es un registro histórico, no una afirmación del estado actual: inspeccionar testing al retomar y registrar el resultado.

| Requisito                  | Qué preparar o comprobar                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DB                         | Tabla nueva `transfer_request`: clave por usuario/intento, hash y referencia al movimiento confirmado.                                                        |
| Código API mínimo de ZA-90 | `47c276034efc498b85056c273a69ffcd054f10e2`, que contiene el endpoint y el script compilado.                                                                   |
| Código web mínimo de ZA-90 | `841a3cb1944e2fd0df673f9e3ea20f14e53fc565`, que usa `POST /api/transfers`.                                                                                    |
| Imágenes a promover        | Seleccionar las revisiones reales del bloque y sus digests publicados; los commits anteriores son referencias de inclusión, no órdenes de retroceder staging. |
| Falta de preparación       | La API devuelve `FEATURE_NOT_READY` (503), antes de escribir. El arranque y el POST no crean la tabla.                                                        |
| Efecto de la preparación   | Agrega únicamente la tabla y sus restricciones. No modifica tablas existentes, líneas históricas, saldos o snapshots.                                         |

La preparación explícita de ZA-90 forma parte de completar el deploy solicitado cuando ese ticket esté incluido. No dejarla como un paso olvidado que el propietario deba volver a pedir.

## 1. Identificar el entorno y las imágenes

**Compatibilidad ZA-88:** si el bloque incluye la ficha de movimientos, ambas imágenes deben incluir el ticket. La web consulta `GET /api/transactions/:id?userId=...`; la API debe devolver todas las líneas, incluidas las de sobres inactivos. ZA-88 no requiere cambios de DB. Verificar descripción completa, extremos de transferencia, fechas y retorno al historial con datos de prueba aislados. La preparación de `transfer_request` de ZA-90 sigue vigente si está incluido. Ver [contrato de consulta](transaction-detail.md).

1. Reconfirmar el destino vigente; la última IP comprobada fue `192.168.31.76` el 6 de noviembre de 2026. Proyecto `zandaka-testing`, contexto `desktop-linux`, servicios `backend` y `frontend`. La última entrega operativa registró web/API/proxy saludables; no se repite esa comprobación al preparar ZA-109. Las IP `.35` y `.118` pertenecen a fases anteriores; `.76` fue comunicada después por el propietario. Reconfirmar la IP, conservando la misma identidad SSH verificada. La DB dentro de la API es `/app/data/presupuesto.db`, bind desde `/Users/emmanuelsalazar/Documents/MacOS/Testing/data`, archivo host `presupuesto.db` dentro de esa carpeta. Reconfirmar mediante inspect el montaje, identidades e imágenes actuales; ver [instalación comprobada](testing-deployer-installed.md). No confundir el archivo del host con la ruta interna ni asumir que el esquema ya fue preparado.
2. Registrar tickets incluidos, commits de ambos repositorios, calidad CI y publicación efectiva de sus imágenes. Verificar disponibilidad y arquitectura del manifiesto para el host. Un job de calidad aprobado no demuestra que la imagen ya esté publicada.
3. Seleccionar los manifiestos específicos de las plataformas configuradas, verificar su pertenencia al índice OCI publicado y su revisión/arquitectura. El primer intento con índices multiarquitectura fue rechazado en la validación de candidatos; el bloque se completó con sus manifiestos por plataforma, conservando todos los controles. Seleccionar y registrar digests inmutables de `ghcr.io/emmanuelsalazar92/zandaka-api` y `ghcr.io/emmanuelsalazar92/zandaka-web`. Evitar depender de la etiqueta móvil `staging`; `latest` corresponde a main. Registrar el par anterior y la configuración necesaria para revertir.
4. Resolver `DB_PATH` efectivo y el montaje que lo conecta con la base persistente de testing. Mantener `API_INTERNAL_URL` apuntando a la API dentro de la red del despliegue, y comprobar CORS y puertos. No imprimir secretos en registros o documentación.

## 2. Respaldar e inspeccionar la base seleccionada

1. Verificar que el archivo existente y el volumen resueltos sean los de **testing**. `C:\sqlite\production-audit-2026-11-01.db` es una copia productiva de auditoría y no es un destino válido para este procedimiento.
2. Obtener un respaldo SQLite consistente y registrar ubicación y método. Usar la API de backup de SQLite o una copia con escrituras detenidas y tratamiento correcto de WAL/SHM. Copiar solo el archivo principal mientras hay escrituras no garantiza un respaldo consistente.
3. Registrar el esquema existente, el estado de `transfer_request` y comprobaciones de referencia del libro. Si la tabla ya existe, comparar columnas, clave primaria y referencias con `src/db/transfer-idempotency.ts`; `CREATE TABLE IF NOT EXISTS` no corrige una tabla incompatible.
4. Comprobar integridad y referencias antes/después. No usar este despliegue para corregir datos históricos o violaciones preexistentes; registrar cualquier diferencia introducida por la preparación.

## 3. Preparar la tabla con la imagen API candidata

En el flujo SSH gestionado, el worker realiza este paso después de detener API/web y verificar el respaldo. Invoca el instalador compilado dentro de una transacción exterior que verifica la preservación histórica. **No ejecutar además el CLI manual en paralelo.** Las indicaciones siguientes documentan la preparación equivalente para una intervención operativa manual autorizada; el recibo del worker registra lo efectivamente aplicado en el flujo automático.

Usar la **nueva imagen API seleccionada**, con el mismo archivo persistente de testing montado y la ruta interna ya verificada. Puede ejecutarse como contenedor temporal sin arrancar el servidor, con usuario/permisos compatibles con el servicio. El contenedor API anterior puede no contener el script: no asumir que basta con ejecutar el comando dentro de él. No crear un volumen vacío para este paso.

Dentro de esa imagen, desde `/app`, ejecutar:

```sh
node dist/scripts/enable-transfer-idempotency.js --db /RUTA_INTERNA_REAL_DE_TESTING.db
```

**La ruta anterior es un marcador, no una ruta detectada ni un comando listo para copiar sin sustituirla.** El script exige un archivo existente y una ruta explícita; no utiliza `DB_PATH` por defecto. La ejecución es aditiva y repetible.

Verificar salida y código de retorno, existencia y definición de `transfer_request`, y ausencia de cambios en las tablas y valores históricos registrados. Si falla, no habilitar el nuevo flujo ni presentar el despliegue como completo. No ejecutar `migrate-money`, herramientas de saneamiento o recálculos: no son requisitos de ZA-90.

## 4. Promover y comprobar web/API

1. Promover el par de imágenes por digest manteniendo el volumen preparado y las variables de testing. Comprobar salud, logs sin errores y proxy web/API. Registrar los digests efectivamente ejecutados, no solo las etiquetas solicitadas.
2. Verificar el recorrido de transferencias con datos de prueba aislados en testing: origen/destino válidos, importe positivo, resumen y confirmación. Cubrir sobres de la misma cuenta y cuentas de la misma moneda. No introducir movimientos en datos históricos para una prueba visual.
3. Confirmar que ya no aparece `FEATURE_NOT_READY`. Comprobar que un reintento del mismo UUID/cuerpo devuelve el mismo movimiento y no genera otro; conservar exactamente la clave original. No usar un UUID nuevo para simular un reintento.
4. Verificar también Movimientos, sobres y reportes HTML/PDF del bloque, además de móvil y temas. El contrato de reportes de Atlántico requiere web/API compatibles y los snapshots conservan sus valores históricos.
5. Probar creación/guardado/asignación también sobre el origen HTTP LAN real con API sintética interceptada. Localhost ofrece capacidades de contexto seguro que no garantiza una IP HTTP: ZA-97 necesitó corregir UUID para ese entorno. Salud y GET no sustituyen esta comprobación funcional. No introducir operaciones financieras de prueba sobre el libro del usuario.

El contrato de transferencia, sus límites y la recuperación por pestaña están en [transferencias](transfers.md) y en la [documentación web](https://github.com/emmanuelsalazar92/zandaka-web/blob/staging/docs/transfers.md).

## 5. Reversión y registro de entrega

Si debe revertirse la aplicación, promover el par anterior de imágenes y verificar salud. **Conservar `transfer_request` y sus confirmaciones**: las imágenes anteriores ignoran la tabla y borrarla puede permitir duplicados al reactivar el nuevo flujo. Revertir imágenes no requiere restaurar el respaldo de DB. Una restauración de respaldo puede descartar movimientos posteriores; evaluar expresamente el estado real antes de hacerlo.

Registrar el bloque en un documento fechado: tickets, commits/digests nuevos y anteriores, host/servicios sin secretos, base seleccionada, respaldo, si la tabla fue creada o ya existía y era compatible, verificaciones antes/después, resultado funcional y pendientes. Actualizar los tickets con lo efectivamente desplegado. El deploy solo se considera completo cuando la preparación de DB y las comprobaciones funcionales hayan terminado.

## ZA-100 · Medición de uso (sin preparación de DB)

ZA-100 no requiere migraciones, nuevas tablas, cambios de API, worker SSH o perfil de despliegue. La web exige plataforma Vercel y opt-in explícito ZANDAKA_ANALYTICS_ENABLED=true para cargar su SDK existente; dejarlo desactivado en testing Docker. No establecer VERCEL=1 ni añadir un colector implícitamente. La ausencia de métricas reales está documentada, no se interpreta como cero uso. Ver [catálogo y activación](https://github.com/emmanuelsalazar92/zandaka-web/blob/staging/docs/usage-analytics.md). Mantener las verificaciones de tablas auxiliares de los otros tickets incluidos. Revertir este cambio no necesita acciones en DB.

ZA-101 no requiere preparar la DB. La captura SQL/API queda apagada por defecto. Ver [medición temporal](sql-performance.md) para una ventana de diagnóstico.

## ZA-115 · Preparar almacenamiento de Proyectos

La pareja de imágenes que incluya ZA-115 requiere la tabla auxiliar project en la base real de testing, además de cualquier preparación del bloque anterior. La API no la crea al iniciar. El perfil actual del worker no verifica ni prepara esta tabla. Registrar explícitamente quién ejecutará la preparación y el resultado al planificar la entrega; un recibo previo de ZA-90/97 no la acredita.

Identificar el volumen, respaldar la base conforme a esta guía y verificar la ruta real desde el contenedor o tarea temporal que ejecute la nueva imagen API. Ejecutar node dist/scripts/enable-projects.js --db <ruta-real-existente-dentro-del-contenedor> después de resolver la ruta y antes de promover las imágenes. El marcador no es un comando para copiar sin sustituirlo. El instalador crea solo project y su índice, valida la estructura y rechaza una tabla incompatible. Registrar salida y código. Con ZANDAKA_PROJECT_OWNER_ID sin definir se usa el perfil 1; confirmar que coincide con la instalación o fijar el ID de perfil apropiado en la API. Mantener las restricciones de acceso de testing.

Tras la promoción, comprobar GET /api/projects con respuesta 200 y que el libro histórico conserva su contenido. Para mutaciones y accesibilidad usar una base desechable o las fixtures, no el libro real. Si falla la preparación, resolverla antes de declarar listo el bloque. En rollback, retornar al par anterior de imágenes y conservar project y sus datos; no restaurar el respaldo implícitamente. [Contrato de Proyectos](projects.md).

### Vínculos con movimientos · ZA-116

La imagen que incluye ZA-116 amplía el mismo comando `enable-projects.js --db` para preparar `project_transaction_line` y su índice junto a la tabla `project`. Ejecutar con la imagen API del bloque, sobre el volumen real de testing ya identificado y respaldado. La preparación es aditiva y transaccional. Al terminar, el instalador confirma las dos tablas y verifica las claves foráneas de los vínculos. El perfil existente de despliegue no prepara ni acredita estas tablas.

Comprobar la lectura paginada de movimientos de un proyecto del perfil autorizado antes de usar la vinculación. Un proyecto sin vínculos devuelve una lista vacía. Un 503 `FEATURE_NOT_READY` indica que falta almacenamiento compatible. Registrar la preparación efectiva y conservar ambas tablas y sus datos al revertir imágenes. El instalador no reescribe transacciones, saldos ni importes, y no debe ejecutarse sobre la copia de auditoría.

ZA-117 y ZA-118 usan esas mismas tablas auxiliares. Para verificar el PDF de Proyectos en el bloque de entrega, comprobar la generación en la imagen API con Chromium y fuentes del contenedor. Usar un proyecto sintético con varias páginas para comprobar totales, tildes, símbolo de colón y encabezados repetidos. La publicación de imágenes no ejecuta esta comprobación contra la base de testing.

## ZA-120 · Preparar los vínculos de inicio de mes

**Preparada en testing el 27 de noviembre de 2026.** El bloque requiere imágenes compatibles de web y API, las tablas de ZA-90 y ZA-97 y la tabla auxiliar `budget_month_start`. El perfil SSH existente no verifica ni prepara esta última. Confirmar el esquema si cambia el archivo o su montaje.

Verificar el montaje de testing, crear y comprobar un respaldo consistente de SQLite y ejecutar desde la nueva imagen de API `node dist/scripts/enable-budget-month-start.js --db <ruta-real-existente-dentro-del-contenedor>`. Sustituir el marcador por la ruta verificada. El instalador es transaccional, valida el esquema y crea solo la tabla auxiliar. Después, comprobar integridad y claves foráneas, y registrar el respaldo y la preparación efectiva. La copia de auditoría de producción queda fuera de este procedimiento.

Comprobar `GET /api/budget-plans/:id/month-start` con un plan del entorno antes de dar por entregado el bloque. Una respuesta 503 `FEATURE_NOT_READY` indica que falta almacenamiento compatible. Para confirmar y reintentar movimientos, usar datos sintéticos. Al revertir imágenes, conservar la tabla y sus vínculos junto con los recibos previos.

## ZA-122 · Preparar el catálogo y los vínculos de suscripciones

**Preparadas en testing el 27 de noviembre de 2026.** El bloque requiere las imágenes compatibles de Web y API, la tabla existente `budget_plan` y dos tablas auxiliares nuevas, `subscription_definition` y `subscription_charge`. El perfil de despliegue existente tampoco acredita estas tablas.

Identificar el volumen de testing, verificar un respaldo consistente de SQLite y ejecutar con la nueva imagen API `node dist/scripts/enable-budget-subscriptions.js --db <ruta-real-existente-dentro-del-contenedor>`. Sustituir el marcador por la ruta verificada. El script instala y valida ambas tablas en una transacción y verifica sus referencias. La preparación agrega almacenamiento y conserva las líneas, saldos, snapshots y planes históricos. Usar la base real de testing identificada en la entrega. La copia de auditoría de producción queda fuera del procedimiento.

Verificar integridad y los GET del catálogo y de un plan antes de dar por completo el bloque. Las escrituras de prueba usan datos sintéticos. Registrar quién ejecutó la preparación y su resultado. Al revertir imágenes, conservar las dos tablas auxiliares y sus datos.

## ZA-123 · Preparar el rastreo de reservas

**Preparación pendiente en testing.** ZA-123 añade la tabla auxiliar `budget_income_reserve`. El perfil SSH existente no la instala. Confirmar el montaje y crear y verificar un respaldo consistente. Usar la nueva imagen API para ejecutar `node dist/scripts/enable-budget-income-reserve.js --db <ruta-interna-verificada>` sobre el archivo persistente de testing. Sustituir el marcador por la ruta verificada. El instalador es transaccional y comprueba esquema y claves foráneas.

Después de promover el par, verificar el GET `/api/budget-plans/:id/income-reserve` y la pantalla **Reserva de ingresos** con un plan del entorno. Usar datos sintéticos para probar escrituras. Al revertir imágenes, conservar la tabla, el libro y el historial.

## ZA-125 · Diagnóstico operativo

ZA-157 · Consola directa (pendiente de despliegue). Actualizar API y Web juntas, sin migraciones ni configuración de operador. Abrir `/console` por HTTP en 3101 y pulsar Actualizar. Verificar `/api/health/summary` con cuatro estados y `/api/health` con HTTP 200 sin credenciales. El [diagnóstico detallado](diagnostic-health.md) sigue restringido y es opcional. Para revertir, recuperar el par anterior.

## ZA-127 · Monitor independiente

El monitor usa Web y liveness a través de la LAN desde otro equipo autorizado. Se opera por separado del deploy de imágenes y usa la red y el esquema existentes. Confirmar el alcance real e instalarlo conforme a la [guía operativa](health-monitor.md).

## ZA-148 · Preparar vínculos de transferencias importadas

La API de ZA-148 requiere una tabla auxiliar `imported_transfer_link` para confirmar y desvincular movimientos. Prepararla explícitamente antes de promover la imagen. El arranque y el worker SSH vigente no realizan esta preparación. Registrar el responsable, la preparación efectiva y su evidencia al planificar el bloque.

Verificar el volumen y el archivo real de testing, obtener un respaldo consistente y comprobar su integridad según esta guía. Con la imagen API candidata y el volumen de testing montado, sustituir el marcador por la ruta interna verificada al archivo existente.

```sh
node dist/scripts/enable-imported-transfer-links.js --db /RUTA_INTERNA_REAL_DE_TESTING.db
```

El instalador es aditivo y repetible. Valida tabla, índices, disparadores y claves foráneas. Verificar y registrar código de retorno, integridad y preservación de las transacciones y líneas existentes. Tras promover, comprobar el campo `importedTransferLink` mediante una consulta en testing y verificar confirmación, reintento y desvinculación sobre un libro sintético. Si hay que revertir las imágenes, conservar la tabla y su historial. Consultar el [contrato de ZA-148](imported-transfer-links.md).

### ZA-151 · Recibos de transferencias importadas

Ejecutar el mismo instalador con la imagen API que incluye ZA-151. Ahora verifica y prepara `imported_transfer_link` e `imported_transfer_import` en una sola operación. Conservar ambas tablas y sus registros al revertir imágenes. La primera acredita el vínculo y la segunda permite recuperar el ID de una importación marcada aunque se pierda la respuesta.

Las imágenes Web y API deben incluir ZA-151 juntas. Con datos sintéticos, verificar consulta de candidatos, importación marcada, recuperación del recibo con el mismo UUID y confirmación posterior en Movimientos. Registrar la preparación de ambas tablas antes de promover e identificar quién la ejecutó. El worker actual carece de esta preparación.

### ZA-152 · Verificación del bloque de transferencias

1. Registrar los digests de ambas imágenes candidatas del bloque ZA-148 a ZA-152 y los digests del par anterior. Confirmar que las dos imágenes candidatas incluyen el contrato de importación de ZA-151.
2. Identificar la base real de testing y obtener un respaldo consistente según la sección 2. Registrar su ubicación, resultado de `PRAGMA integrity_check` y cualquier incidencia previa de claves foráneas.
3. Ejecutar el instalador actualizado de ZA-151 con la imagen candidata de API. Verificar las definiciones de `imported_transfer_link` e `imported_transfer_import`, la integridad y las claves foráneas de las dos tablas. Conservar los movimientos existentes y dejar constancia de la preparación efectiva antes de promover las imágenes.
4. Promover el par y comprobar salud, consulta de detalles y acceso al importador. Ejecutar las pruebas de escritura con la base sintética reproducible que describe el contrato. [Validación de ZA-152](imported-transfer-links.md#validación-reproducible--za-152).
5. Para revertir el despliegue, promover el par previo registrado y comprobar salud. Conservar ambas tablas auxiliares, los vínculos y los recibos. Restaurar el respaldo solo tras evaluar qué escrituras posteriores se perderían y autorizar expresamente la restauración.
