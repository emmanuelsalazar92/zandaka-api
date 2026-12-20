# ZA-168 · Correcciones auditadas

## Activación

Preparación explícita y reversible según [despliegue de testing](deploy-testing.md). El instalador crea una tabla, un índice y dos disparadores contra edición y borrado de recibos. No altera movimientos al instalar. La cuenta del proceso que administra directamente SQLite sigue siendo de confianza.

El despliegue admite un propietario autorizado. Configurar solo en el backend:

- `ZANDAKA_CORRECTION_USER_ID` identifica al propietario del libro.
- `ZANDAKA_CORRECTION_ACTOR` identifica a la persona que custodia la clave. No compartir la clave ni reutilizar una de diagnóstico.
- `ZANDAKA_CORRECTION_TOKEN_SHA256` contiene los 64 caracteres hexadecimales en minúscula del SHA-256 de la clave textual. Usar 32 bytes aleatorios codificados como base64url sin relleno (43 caracteres). Custodiar la clave fuera del repositorio, URLs, registros y almacenamiento persistente de la Web.

Si falta configuración o esquema compatible, la ficha mantiene el contrato anterior. El GET ordinario solo comunica disponibilidad y la revisión vigente. Las rutas protegidas requieren `Authorization: Bearer <clave>` y responden con `Cache-Control: no-store`. Limitar su acceso a loopback o transporte protegido. La API no exige TLS al recibir una petición del proxy. El proxy debe preservar Authorization y omitirla de sus registros. La Web bloquea la introducción de la clave en HTTP LAN.

## Decisiones de producto

- Corregir descripción o importe en CRC o USD. Ingreso y gasto de una línea conservan su signo. Transferencia directa de dos líneas conserva origen, destino y suma cero. Se conservan fecha contable, tipo, moneda, cuentas, sobres e identificadores. No hay borrado. Para rectificar de nuevo, crear otra revisión.
- El libro toma los nuevos valores en la fecha original. Se conserva el registro anterior íntegro en la misma transacción SQLite, además del recibo con actor, fecha UTC, motivo y efecto firmado por línea. Los informes finalizados conservan las cifras publicadas y la consulta en vivo refleja la corrección. Una transferencia con solicitud original repetida devuelve el primer registro, incluso después de otra corrección.
- Bloquear ajustes, repartos múltiples, traslados entre monedas, importes no representables, catálogos inactivos o ajenos, movimientos marcados para transferencias importadas y vínculos bancarios incluso desvinculados. Bloquear conciliaciones de fecha igual o posterior en cualquiera de las cuentas, incluidas las cuadradas inactivas. Solo se exceptúan las ignoradas inactivas.
- Los proyectos con líneas vinculadas siguen intactos. Se bloquea toda línea usada por proyectos, pagos de suscripción, reservas de ingresos, pasos de inicio de mes o recibos de asignación. El gasto real de un presupuesto se deriva del libro actualizado, sin modificar el plan ni crear otra asignación.

## API

Bajo `/api/transactions/:id/corrections`, el actor y el propietario proceden exclusivamente de la configuración. Un movimiento ajeno o inexistente devuelve 404. Los intentos sin clave válida devuelven 401 y una instalación no habilitada devuelve 503.

1. Leer la revisión de `GET /api/transactions/:id?userId=N`. `GET /api/transactions/:id/corrections` devuelve los recibos más recientes primero.
2. `POST /preview` recibe `requestId` (UUID v4 nuevo), `revision` (inicial 0), `description`, `amount` (texto positivo sin signo con punto y hasta dos decimales) y `reason`. Devuelve la propuesta sin escribir, incluyendo `effects` por cuenta y sobre, y `confirmation` para vincular la aceptación al impacto mostrado.
3. Tras aceptación explícita, enviar a `POST /confirm` el mismo cuerpo más `confirmation`. Dentro de una transacción inmediata se comprueban revisión, referencias, capacidad monetaria e impacto. Se guardan evidencia, cabecera y líneas juntas. La revisión siguiente es el ID del último recibo de ese movimiento, no necesariamente la anterior más uno.
4. Si se pierde la respuesta, repetir exactamente el mismo cuerpo. La misma clave con otra intención devuelve 409. Consultar los recibos tras una recarga. No generar una segunda solicitud para comprobar la anterior.

## Prueba aislada

`node --test -r ts-node/register tests/transaction-correction.test.ts` usa SQLite temporal y API HTTP de loopback. Incluye rechazo por propietario o cuerpo inválido, precisión, referencia añadida después de la vista previa, conciliación BALANCED inactiva en destino, fallo inyectado en la segunda línea, reintento idéntico y conservación del snapshot. No limpia registros de QA ni accede a la base del usuario.
