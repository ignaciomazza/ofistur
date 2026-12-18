# Integración de Grupales: estado local

Los cambios de esta etapa no se desplegaron ni se aplicaron a la base de producción.

## Criterios acordados

- Conservar la vista y la exportación habituales. Agregar origen Habituales, Grupales y Total combinado.
- El filtro de creación usa `TravelGroup.created_at`, nunca la fecha de alta del pasajero.
- El filtro de viaje usa la fecha de salida del contexto grupal correspondiente.
- Las comisiones grupales no se asignan a vendedores ni equipos hasta definir esa regla.
- Facturas y notas de crédito usan el circuito y los documentos existentes de reservas habituales.

## Conexiones implementadas

| Circuito | Comportamiento |
| --- | --- |
| Permisos | Cada operación financiera reutiliza los permisos de Finanzas/Reservas. El acceso a Grupales por plan no concede permisos financieros. Se consulta el rol actual del usuario. |
| Clientes | El panel puede incluir actividad grupal, valores asignados y recibos del pasajero. Los nombres adicionales de un recibo no duplican su cobro. No se elimina un cliente con actividad o intentos fiscales vinculados. |
| Plantillas | Aplicación desde Cobros, vista previa por pasajero, fechas en Buenos Aires y reemplazo explícito de cuotas pendientes. Conserva pagos realizados y asignaciones de venta. La misma operación se recupera sin crear cuotas duplicadas. |
| Cuotas globales | Incluye cuotas grupales con identidad propia y acceso a su grupal. Excluye asignaciones de servicio: esos registros son valores de venta, no cuotas. Las acciones habituales siguen usando sus rutas originales. |
| Calendario | Agrega salidas, servicios, cuotas y vencimientos grupales, con permisos y alcance por usuario/equipo. Cada evento lleva a su grupal. |
| Caja y conciliación | Los pagos divididos se imputan a sus cuentas y monedas correspondientes. La cabecera funciona como respaldo de movimientos antiguos, no se suma nuevamente a las líneas. Los controles históricos guardados no se reescriben. |
| Saldos y Ganancias | Consulta de venta asignada, cobrado y saldo por moneda; conserva los ajustes de venta del pasajero y el circuito actual de recibos. No presenta impuestos estimados como datos fiscales ni calcula nuevas comisiones. |
| Operadores | Consulta pagos y vencimientos vinculados y los cobros asignados manualmente a servicios grupales. El operador se conserva como referencia del servicio al crear el ajuste; no se obtiene por coincidencia de nombres ni por proporciones. |
| Cuentas corrientes | El alta, la edición y la eliminación de un recibo grupal impactan el crédito en la misma transacción que el comprobante y las cuotas. Cada cuenta recibe el importe de sus líneas en su propia moneda. El movimiento identifica al recibo grupal, a su pasajero a través del recibo y al usuario que lo creó. El detalle en Cuentas Corrientes enlaza a la grupal. |
| Exportaciones | Las exportaciones habituales conservan su formato. La actividad combinada agrega origen y distingue el total habitual de las filas grupales. La exportación se bloquea si falla alguna parte de la consulta. |

La Caja ya incluía movimientos de ambos orígenes: su opción inicial sigue siendo Total combinado. Las demás vistas conservan Habituales como opción inicial.

## Facturación compartida con ARCA

La migración `20261102192000_group_fiscal_shared_ledger` permite que `Invoice` e `InvoiceIssuanceAttempt` identifiquen una reserva habitual o un pasajero grupal. Agrega referencias grupales y controles de origen, conserva los números existentes y mantiene la restricción de borrado de reservas con facturas.

Los servicios de inventario quedan identificados en el detalle de la factura grupal. Emisor, validación, numeración, autorización, recuperación y PDF reutilizan el circuito de Facturación.

### Desglose fiscal de los servicios de inventario

En **Grupales → Pasajeros y servicios → Servicios**, las agencias con desglose automático pueden activar **Calcular impuestos por pasajero para facturar**. El costo sigue siendo el total del proveedor. Cargá los importes de IVA del costo de **un pasajero**, las partes exentas y otros impuestos. Dejá en blanco lo que no corresponda. Hace falta al menos un importe explícito, que puede ser cero. Revisá la alícuota de la comisión y confirmá las bases, el IVA, el exento y el importe no gravado antes de guardar.

- El cálculo comparte la fórmula de Reservas para costo, venta e IVA de la comisión. La referencia es la venta de un cupo. Un servicio existente con precio total conserva esa modalidad y requiere que el total se pueda dividir entre los cupos en centavos exactos. El total pactado de un pasajero se revisa manualmente. La configuración de venta total por reserva sigue aplicando a Reservas.
- El bloque opcional `invoiceTax` de la nota estructurada conserva los importes confirmados y su referencia. Los importes anteriores de **Estimaciones de margen** mantienen su uso original. Se puede guardar solo el costo. El sistema no reconstruye ni modifica impuestos históricos. La facturación de servicios de una reserva vinculada conserva su propio desglose.
- Al facturar, cada servicio necesita una única asignación activa con la misma moneda y venta confirmada. La agencia debe seguir en modo automático. Si hay una factura previa del servicio, un precio pactado, datos incompletos o diferencias de precio, revisá el detalle y completá los importes manualmente. Para una factura parcial elegí **Usar importes manuales**. El IVA se calcula al completar cada base.
- La vista previa fiscal se solicita con `invoiceTax=1` y requiere permiso de facturación. Al emitir automáticamente, el servidor vuelve a leer los datos y compara `inventoryTaxRevisions` por servicio. Si la vista previa quedó desactualizada, volvé a cargar la grupal antes de confirmar. Se conserva la recuperación por clave de intento.

Los antiguos `TravelGroupInvoice` se conservan como registros internos históricos. El formulario advierte y bloquea al seleccionar un servicio incluido en un registro anterior del mismo pasajero. Si el registro no identifica servicios, el bloqueo cubre toda la selección. El servidor verifica el historial completo aunque el registro no esté en la página cargada. Un registro interno por sí solo no acredita autorización.

La migración `20261130185000_invoice_issuer_recovery` guarda el CUIT, el ambiente y los datos fiscales del intento. Reserva la numeración por ambiente, CUIT, punto de venta y tipo mientras el resultado está pendiente. Ambas migraciones son necesarias antes de habilitar la emisión de Grupales en producción. Se probaron en el laboratorio local.

### Emitir y recuperar facturas por pasajero

En **Grupales → Facturación**, elegí un pasajero y abrí **Emitir factura**. Seleccioná servicios en pesos o dólares de una sola moneda, revisá los datos fiscales y confirmá **Emitir en ARCA**. La factura autorizada muestra su número y CAE. **Descargar PDF** abre el comprobante guardado, y **Ver facturas de esta grupal en Facturación** permite buscar sus facturas por fecha. El listado general también admite un número de grupal cuando el origen es **Grupales**.

La consulta de cotización en USD es orientativa y espera hasta 10 segundos. Al escribir una cotización, la consulta se cancela. Si el campo queda vacío, el servidor busca el valor al emitir. La consulta de cotización por sí sola nunca genera una factura.

Si la emisión sigue pendiente después de 65 segundos, evitá iniciar otra. **Recuperar factura** usa la misma clave y puede completar la solicitud original. El navegador conserva la clave, el identificador del pasajero y si puede reenviar el formulario. Si el servidor todavía no encuentra el intento, se puede reenviar el formulario con los mismos datos y la misma clave. Los campos sin guardar pueden perderse al recargar la página. Cuando el servidor confirma un rechazo definitivo, el formulario vuelve a estar disponible. Los intentos inciertos y los rechazos se muestran sin acción de descarga. Cada pasajero mantiene su propio intento.

En producción, Grupales emite con las credenciales de ARCA de la agencia. Para Grupales, homologación se habilita fuera de producción con `AFIP_ENV=testing`. Las facturas identificadas como comprobantes de homologación se descargan en entornos fuera de producción. Una recuperación que consulta ARCA exige el mismo CUIT y ambiente con los que se inició el intento. Si las credenciales de entorno corresponden a un certificado delegado, `AFIP_GLOBAL_ISSUER_CUIT` vincula ese par completo al CUIT representado. Ofistur verifica que la clave pertenezca al certificado antes de utilizar el par.

Con las migraciones aplicadas en la base local de Grupales, `node tests/groupsRetryBrowser.mjs --invoices-only` verifica emisión, recuperación y PDF con datos ficticios y un simulador de ARCA.

### Buscar un comprobante desde un registro histórico

En **Grupales → Facturación → Registros internos históricos**, **Buscar comprobante fiscal** abre Facturas en otra pestaña. La búsqueda parte de la fecha, moneda, importe y receptor del registro. El receptor se carga desde Grupales con el permiso de Facturación de la sesión. Los filtros son editables. **Total combinado** incluye facturas de reservas habituales, de grupales y de la misma agencia que no tengan reserva ni grupal asociada.

Los resultados muestran el receptor fiscal, el tipo, el número y el CAE guardado de cada factura. **Descargar PDF** abre el PDF de esa fila. Compará esos datos con el comprobante que necesitás. El resultado de una búsqueda no registra una asociación con el histórico. Si la búsqueda queda vacía, ampliá el rango de fechas o quitá un filtro. La búsqueda solo consulta las facturas guardadas en Facturación y usa los permisos vigentes para listar y descargar.

### Recuperación de notas de crédito (26 de noviembre de 2026)

- En **Facturación**, el navegador guarda la clave y los campos enviados para poder elegir **Recuperar nota de crédito** tras una recarga o una respuesta perdida. La solicitud conserva su factura, tipo, fecha, cotización e importes ingresados. El almacenamiento del navegador no contiene nombres, documentos ni datos de conexión de ARCA. El alta y la recuperación esperan hasta 65 segundos por una ruta con presupuesto de 60 segundos.
- Para emitir sobre una factura grupal, ambos POST (`/api/groups/[id]/finance/credit-notes` y `/api/credit-notes`) requieren `idempotencyKey` de 16 a 100 caracteres y los permisos de facturación y edición de la grupal. Si un cliente anterior recibe `CREDIT_NOTE_KEY_REQUIRED`, debe actualizar el formulario o generar una clave, guardarla antes del primer envío y repetirla con los mismos campos. Las reservas habituales siguen admitiendo altas sin clave. Un pedido habitual sin clave puede continuar un envío pendiente si coincide con los mismos datos. Para recuperar también un 201 que se perdió después del guardado, el cliente debe repetir una clave explícita.
- La migración `20261126213000_credit_note_issuance_attempts` registra cada intento y reserva la serie por ambiente, CUIT, punto de venta y tipo. Antes de solicitar el CAE guarda el número, la factura asociada, el payload fiscal y los datos de los ítems. Incluye fecha efectiva y cotización resueltas. La nota, los ítems y el vínculo con el intento se guardan juntos. La migración `20261126214000_credit_note_public_id` permite conservar el identificador público que usa el PDF. Un reintento devuelve el mismo ID, CAE, número y acceso al PDF incluso si cambió la conexión. La misma clave con datos distintos devuelve un conflicto.
- Mientras el resultado esté pendiente, otro intento sobre la misma factura o serie espera a que se confirme el original. La recuperación consulta el número guardado en el CUIT y ambiente originales y compara el comprobante y su factura asociada. Si la consulta confirma ausencia y el último autorizado es el inmediatamente anterior, puede reenviar los mismos datos al mismo número. Un rechazo inequívoco con la numeración confirmada libre libera la serie. Un resultado incierto o una asociación diferente la mantiene reservada. La emisión de cargos de plataforma no admite los tipos de nota de crédito 3 y 8.
- El PDF de Grupales muestra la factura asociada y el CUIT con el que se autorizó la nota. Se renderiza desde el comprobante persistido con el mismo enlace público y contenido fiscal. Los identificadores internos del PDF pueden variar entre descargas.

## Límites explícitos del reporte

- Los filtros de estado, cuenta, medio de pago y equipo que todavía no tienen equivalente definido en el reporte grupal se rechazan al combinar. No se ignoran para producir un total aparentemente completo.
- Si una grupal conserva pasajeros vinculados a reservas habituales antiguas, la combinación exige revisar esa superposición antes de sumar importes.
- Los saldos de cuentas bancarias/caja son completos; el filtro de origen de Caja se aplica a los movimientos.
- Grupales reutiliza el bloque habitual Ajustar monto por servicio, con carga exclusivamente manual y sin botones para dividir el pago o usar costos. Se carga un monto por servicio y un contravalor explícito cuando corresponde. Se mantiene la restricción grupal existente de servicios de una misma moneda por recibo.
- Los recibos nuevos guardan `metadata.service_allocations_version = 1` y las líneas en `metadata.service_allocations`, con los mismos campos del ajuste habitual y una referencia de operador validada por la agencia. No requiere migración ni modificar filas anteriores.
- Los recibos anteriores no reciben ajustes ni atribuciones por operador. La API rechaza agregarles el nuevo ajuste y el formulario no lo ofrece al editarlos. Una edición habitual conserva su circuito existente.
- Un ajuste puede cubrir solo parte del cobro: el resto no se distribuye. La suma por moneda no puede superar los fondos disponibles ni lo acreditado al pasajero en moneda del servicio. Caja, saldo del pasajero y cuotas conservan su cálculo existente; el ajuste es un detalle de atribución, nunca un cobro adicional.
- El panel y la exportación de operadores identifican la columna Cobros asignados (Grupales). Solo suma las líneas manuales de ese operador, en moneda del servicio; no cambia la exportación habitual. Los recibos sin ajuste y servicios sin operador identificado no se atribuyen. Cambiar posteriormente el operador del inventario no redirige cobros anteriores.

## Auditoría del 3 de noviembre de 2026

La integración tiene circuitos operativos probados, pero todavía no está cerrada. No debe interpretarse esta matriz como autorización para desplegar.

### Corregido durante esta revisión

- Recibos globales y Verificación de ingresos paginan Habituales y Grupales por separado. Antes cargaban una sola página grupal, limitada por la API a 200 recibos, y el botón de continuación avanzaba solo las reservas habituales. Ahora una fuente agotada no se reinicia ni impide continuar la otra.
- Los errores de la fuente grupal se muestran. No se reemplazan silenciosamente por una lista vacía. Una exportación incompleta se bloquea; también se rechaza superar el límite de páginas en lugar de descargar un archivo truncado.
- Las páginas siguientes usan los filtros aplicados, evitando mezclar consultas durante la paginación. Se descartan respuestas de consultas anteriores.
- Edición y verificación de recibos comparan la versión leída antes de guardar. Si otra operación modificó el recibo, devuelven un conflicto y solicitan refrescar, conservando importes, cuotas y el ajuste manual. La autorización para verificar no usa datos de cuenta/método que hayan cambiado en simultáneo.
- La creación y edición validan que los clientes, métodos y cuentas identificados pertenezcan a la agencia, dentro de la misma transacción. La consulta global tampoco toma datos de un cliente de otra agencia ante referencias antiguas inconsistentes.

### Crédito de operador en recibos grupales (26 de noviembre de 2026)

La migración `20261126190000_group_receipt_operator_credit` agrega el vínculo de `CreditEntry` con `TravelGroupReceipt` y registra la clave de cada alta con crédito. Un reintento devuelve el recibo existente y una clave de un recibo eliminado queda registrada para impedir que vuelva a emitirse. La edición ajusta el saldo por diferencia y la eliminación revierte los importes de los movimientos vinculados. Ambos caminos requieren acceso a Recibos y a Cuentas Corrientes.

La migración conserva los recibos y movimientos previos. Solo los recibos emitidos con la nueva integración admiten nuevas imputaciones de crédito. La edición de un recibo anterior conserva sus imputaciones históricas y la reversión no toca movimientos habituales aunque coincidan sus identificadores.

### Recuperación de cobros grupales

- Enviá una clave aleatoria nueva como `request_key` al dar de alta un recibo en `POST /api/groups/{id}/finance/receipts` o cobrar cuotas en `POST /api/groups/{id}/bulk/collect`. El lote también acepta `requestKey`. La clave admite de 16 a 128 caracteres alfanuméricos, guiones y guiones bajos. Usá otra clave para iniciar un cobro nuevo por el mismo importe. Los clientes anteriores pueden seguir enviando altas sin clave, salvo para recibos con crédito de operador, donde ya era obligatoria.
- Ante una respuesta perdida, reenviá el mismo cuerpo con la misma clave o consultá `GET` en la misma ruta con `?request_key={clave}`. Un alta individual devuelve `201` y el reintento confirmado devuelve `200` con el recibo original. El lote devuelve `200` con `settled_count`, `receipts_count` y `buckets` originales, aunque hayan aparecido nuevas cuotas para los mismos pasajeros. Con `createReceipts: false` se registran las cuotas pagadas, con `receipt_id: null` y sin movimiento de Caja ni de Cuentas Corrientes.
- La consulta por clave exige acceso vigente a Recibos y, cuando corresponde, a Cuentas Corrientes. Puede recuperar un cobro confirmado después del cierre de la grupal. Una clave ausente o fuera del ámbito de consulta devuelve `404`. Reutilizar una clave de la misma agencia en otro grupal, en otra operación o con un cuerpo distinto devuelve `409`. La comparación admite cambios de orden en las propiedades de los objetos y conserva el orden de las listas.
- Si un recibo se anuló, la consulta conserva su resultado original e informa el ID en `reversed_receipt_ids`. El reenvío individual mantiene el `409` de la API y devuelve el recibo original junto con el conflicto. Un lote confirmado conserva todos sus buckets y agrega los IDs anulados. La migración aditiva `20261126210000_group_collection_attempts` amplía el registro existente de claves de crédito y conserva los IDs históricos disponibles. Para las claves anteriores, la consulta recupera el recibo disponible o su ID conservado. Cuando el recibo ya estaba eliminado antes de la migración, solo consta la anulación.
- En **Cobros**, el panel de intentos pendientes permite consultar por identificador incluso tras recargar, con independencia de las cuotas o del pasajero visible. El comprobante confirmado se puede descargar desde el resultado de la consulta. El navegador solo conserva las claves. Mientras la pestaña siga abierta puede reenviar la solicitud exacta. Si tras recargar todavía no consta un cobro, el usuario puede volver a cargarlo con la misma clave. El alta individual puede incluir `pendingPaymentIds` con las cuotas pendientes mostradas para evitar que una pantalla desactualizada redirija el cobro a otra cuota.
- El registro del intento, la emisión de recibos, la imputación de cuotas y los asientos de crédito se confirman en una transacción. Caja y los saldos financieros leen el recibo grupal guardado. El lote es un punto de entrada por API y las plantillas generan cuotas. La edición de un recibo existente ajusta sus imputaciones por el circuito de edición.

### Excedentes de pagos grupales a operadores (26 de noviembre de 2026)

- El saldo a favor es la diferencia entre el importe imputable (pago menos cargos) y lo asignado en moneda del pago. Se aplica cuando hay imputaciones y la diferencia supera 0,01. Los pagos con líneas de crédito de operador conservan el tratamiento habitual de Investments.
- «Dejar como saldo a favor (anticipo)» y «Registrar en cuenta corriente del operador» acreditan en una cuenta del operador, de la agencia y de la misma moneda. Ante una cuenta faltante, el formulario permite crearla en el mismo guardado, bloquear la operación o dejar el importe pendiente. Una cuenta deshabilitada admite reducciones y reversiones de su asiento existente. Para acreditarle un importe nuevo hay que habilitarla.
- Cuentas Corrientes muestra el número del pago grupal y enlaza a su grupal. El asiento guarda importe positivo y tipo `investment`, que resta del saldo con la convención habitual. Se identifica en la base por `travel_group_operator_payment_id` y en la referencia por `GOP-<id>-CARRY` o `GOP-<id>-EXCESS`. Para modificarlo se vuelve al pago de origen.
- `POST`, `PUT`, `PATCH` y `DELETE` actualizan el pago y el saldo en una sola transacción. Los cambios aplican la diferencia a la cuenta correspondiente y la eliminación revierte únicamente el asiento vinculado. Para operar sobre el saldo se requiere acceso al circuito grupal y a Cuentas Corrientes. Si hay líneas de pago, sus importes, cargos y moneda determinan los totales. Una edición que modifica el monto de un pago dividido debe incluir sus líneas actualizadas.
- El formulario envía `request_key` en el alta. Repetir la misma clave y los mismos datos recupera el pago existente. La clave también queda registrada si el pago se elimina. Las altas por API sin clave identifican operaciones nuevas. La edición y la eliminación bloquean la fila del pago hasta terminar la transacción.
- La migración aditiva `20261126200000_group_operator_payment_excess` conserva los datos anteriores. El listado distingue los importes acreditados, pendientes e históricos sin asiento. Para acreditar un saldo previo o volver a intentar uno pendiente se usa la confirmación al editar, que envía `reconcile_excess: true`. Reenviar las políticas guardadas conserva el pago histórico sin asiento.

### Detalle por operador

- En la grupal, abrí **Pagos → Detalle por operador** y elegí un operador con servicios o movimientos en el ámbito. El detalle puede seguir la salida activa, incluir toda la grupal o mostrar solo los registros generales sin salida. Las referencias a servicios de otro ámbito quedan visibles en las imputaciones y vencimientos, y su costo queda fuera del subtotal filtrado.
- En **Panel de operadores → Origen → Grupales**, elegí operador, período y base del rango. **Ver detalle por operador** abre el desglose de la grupal dentro del panel con esos filtros. Por creación se usa la fecha de alta de la grupal. Por viaje se usa la salida del registro o la fecha de la grupal para sus registros generales. El panel incluye servicios identificados sin pagos ni vencimientos. Los enlaces directos a Pagos se muestran cuando el permiso de la grupal está confirmado.
- En **Saldos → Origen → Grupales**, **Vencimientos de operadores** abre esa grupal en Pagos con los vencimientos primero. La lectura allí requiere el permiso de pagos de operadores de la grupal. La tabla de Saldos conserva los importes de los pasajeros.
- El costo informado se presenta por moneda. Para inventario se usa el costo total explícito, cuando existe, o el unitario por la cantidad comprada. El valor cero se muestra como importe y un valor ausente como «Sin dato». El saldo del costo usa las imputaciones explícitas de toda la grupal en moneda del servicio. Los movimientos listados respetan el ámbito elegido.
- Los pagos muestran sus importes por moneda, las imputaciones explícitas y el remanente sin imputar, calculado después de descontar cargos registrados. La acreditación de saldos a favor se consulta en el registro de pago y en Cuentas Corrientes. Los vencimientos conservan fecha, importe programado y estado registrado. La sección destaca el próximo y permite mostrar solo pendientes y vencidos. Un vencimiento histórico parcial puede estar vencido y conserva su importe original. Un pago imputado a un servicio reduce el saldo de su costo.
- Los vínculos llevan al inventario de la grupal, a los servicios de la reserva habitual vinculada cuando corresponde o al comprobante grupal del pago. Un movimiento con operador identificado puede aparecer sin servicio asociado. El detalle consulta `GET /api/groups/[id]/finance/operator-detail` y conserva la autorización de cada punto de entrada.

### Pendientes confirmados y orden de continuidad

| Prioridad | Circuito | Qué falta y por qué |
| --- | --- | --- |
| 3 | Filtros y estadísticas | Completar filtros de estado, cuenta, método y equipo en reportes grupales con semántica explícita. Por ahora se rechazan los filtros no soportados. El filtro de vendedor de Recibos no atribuye una grupal por suposición. Las estadísticas comerciales `/insights` y de pasajeros `/client-stats` siguen leyendo el circuito habitual; falta ampliar sus orígenes conservando el valor predeterminado y sin mezclar comisiones. |
| 4 | Compatibilidad histórica | Revisar en modo lectura los pasajeros grupales que siguen vinculados a reservas habituales. La suma combinada se bloquea ante esos vínculos para evitar duplicación. No desligar, convertir ni mover recibos/comprobantes antiguos automáticamente. |
| 4 | Cierre fiscal | Falta ejecutar el circuito contra ARCA en homologación con una configuración de prueba, además de las pruebas actuales con proveedor simulado. Mantener los documentos y servicios habituales. Los impuestos estimados del inventario continúan requiriendo revisión; la emisión usa importes manuales existentes. La migración fiscal está preparada y probada localmente, sin aplicar fuera del entorno local. |
| Decisión pendiente | Comisiones | Continúan pendientes por indicación del usuario. No asignar ventas grupales a vendedor/equipo ni convertir margen estimado en comisión hasta definir esa regla. |

## Verificación local reproducible

Preparación y pruebas de base de datos:

```sh
node scripts/groups-local.mjs --test
```

Revisión de pantallas en el puerto 3109:

```sh
node scripts/groups-local.mjs
```

El script admite exclusivamente la base local `ofistur_groups_local`, comprueba su marca de propiedad, bloquea credenciales externas y separa sus archivos temporales de los del trabajo paralelo de Mi web. No resetea bases ni acepta pérdida de datos.

Las pruebas crean agencias ficticias y las eliminan al terminar. ARCA se reemplaza por un proveedor simulado; no se emitieron comprobantes reales. Verifican facturas/reintentos, notas de crédito/PDF, conservación de registros anteriores durante la migración, permisos, plantillas, cuotas, calendario, clientes, reportes y monedas. También cubren más de 200 recibos, paginación independiente, errores parciales, controles entre agencias y ediciones/verificaciones concurrentes. La migración SQL se prueba en un esquema temporal dentro de una transacción que se revierte.

Las pruebas de crédito cubren altas simultáneas con la misma clave, edición y reversión por cuenta y moneda, permisos independientes, escrituras simultáneas en el saldo compartido y colisiones de IDs con recibos habituales. También verifican las referencias de la API de Cuentas Corrientes y que la migración deje intactos los comprobantes, movimientos y saldos históricos.

Con la base local preparada, `node tests/groupsOperatorDetailBrowser.mjs` recorre Pagos y el Panel de operadores con datos ficticios. Verifica operadores y salidas, importes por moneda, estados de vencimiento, enlaces y el perfil con permiso exclusivo del panel.
