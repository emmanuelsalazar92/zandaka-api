# Clasificación de transferencias vinculadas · ZA-149

Un vínculo activo clasifica la entrada y la salida como transferencia para las lecturas de flujo. Cada lado conserva su propia fecha contable. Al desvincularlos, recuperan su clasificación original.

| Lectura                               | Tratamiento                                                                                                                                                                                                                                    |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resumen y reporte de gastos mensuales | Excluyen el débito vinculado. La consulta histórica sin filtro `type` conserva las transferencias nativas que ya incluía.                                                                                                                      |
| Movimientos                           | `type=TRANSFER` incluye los dos registros y `type=INCOME/EXPENSE` los excluye. Cada resultado conserva el tipo contable y expone `importedTransferCounterpartId` cuando hay vínculo activo. La ficha permite abrir la contraparte.             |
| Proyectos                             | Los movimientos vinculados quedan fuera de búsqueda, nuevos vínculos de gastos o devoluciones y del PDF. Los vínculos existentes se conservan visibles como excluidos de los totales. Desvincular la transferencia restablece su elegibilidad. |
| Presupuestos y cierre mensual         | El seguimiento operativo usa los gastos sin vínculo activo. La asignación, los saldos al corte y la conciliación usan las líneas del libro. La nómina ingresada manualmente conserva sus valores.                                              |
| Evidencia de Presupuestos             | Antes de confirmar, la API comprueba los respaldos existentes de apertura de mes, cargos y reserva. Si un extremo ya respalda un presupuesto, devuelve 409 para que el vínculo no invalide esa evidencia silenciosamente.                      |
| Reportes PDF y versiones históricas   | Las versiones existentes conservan sus datos. El reporte financiero actual captura saldos y no tiene indicadores de ingresos o gastos. Los reportes nuevos del mismo formato siguen capturando saldos del libro.                               |

La clasificación se resuelve en una subconsulta con índices de ambos extremos y alcance de propietario. Las lecturas antiguas siguen disponibles si falta el almacenamiento de ZA-148. Para desplegar este cambio, seguir la [preparación de ZA-148](deploy-testing.md#za-148--preparar-vínculos-de-transferencias-importadas).

En una medición local con 12 000 movimientos sintéticos y 1 500 vínculos, la mediana de 15 lecturas de una página de 25 movimientos fue 58,9 ms sin la tabla y 56,7 ms con los vínculos. El reporte mensual pasó de 3,5 a 3,4 ms. La prueba de plan de consulta confirma el uso de los índices de ambos extremos.
