# Base del módulo de webs

La segunda etapa incorporó un sitio por agencia, revisiones de contenido, guardado de borradores, publicación explícita y un editor inicial con Container, Text, Image y Action. Las ampliaciones posteriores conservan esa base. Desde el 5 de noviembre también existe la carga de paquetes conectada con el catálogo y una ficha dinámica, descrita a continuación.

La [auditoría del 18 de noviembre de 2026](AUDIT_2026-11-18.md) documenta las correcciones posteriores, las comprobaciones de concurrencia, la revisión de interfaz y la deuda de arquitectura pendiente. Diseño y paquetes comparten ahora el bloqueo del sitio al modificarse para garantizar que la publicación no deje fichas sin plantilla ni direcciones en conflicto. Las confirmaciones para descartar cambios usan un diálogo común del módulo.

## Biblioteca de paquetes paginada — 18 de noviembre de 2026

La biblioteca administrativa `/websites/packages` muestra 12 propuestas por página, con navegación anterior/siguiente y números de página. En celular los números se reemplazan por una indicación compacta de página actual y total. Se conservan las vistas de lista y tarjetas, controles propios, sidebar, colores, búsqueda y filtros. Con hasta 12 resultados no aparece el paginador, por lo que el catálogo actual de Mupu mantiene su composición.

La búsqueda, el estado y el orden se aplican al catálogo completo antes de elegir una página. Cambiarlos vuelve a la primera página; cambiar entre lista y tarjetas conserva la página. Al abrir y cerrar una propuesta se mantienen vista, búsqueda, orden, filtros y página. Si archivar una propuesta reduce la cantidad de páginas de un filtro, la siguiente lectura ajusta la página a la última válida. El catálogo no elimina los archivados del filtro «Todos», conservando el funcionamiento anterior.

La carga se divide en tres recursos privados con sesión y pertenencia a agencia revalidadas:

- `GET /api/websites/packages/context`: identidad del sitio, disponibilidad pública, permiso para publicar y contacto comercial sugerido. No envía el documento del editor, el catálogo ni sus revisiones al navegador.
- `GET /api/websites/packages/catalog`: página de resúmenes y metadatos de paginación. Acepta `page`, `search`, `filter` y `sort` validados; el tamaño de página es fijo. No devuelve descripciones extensas, contacto, itinerario, condiciones ni historial.
- `GET /api/websites/packages/[id]`: contenido y revisiones de la propuesta elegida, únicamente cuando se abre o recarga su edición. La revisión de borrador debe pertenecer al paquete.

`POST /api/websites/packages?response=item` devuelve el estado actualizado de esa propuesta, sin releer ni enviar todo el catálogo después de guardar, publicar, pausar, archivar o restaurar. La respuesta anterior de la API y del servicio se conserva por defecto para los consumidores existentes. Los controles de versión, transacciones, permisos y origen siguen aplicándose.

El servidor lee un índice pequeño de identificadores, nombres, destinos, estados y orden, acotado por el límite vigente de 100 paquetes por sitio. Aplica las mismas reglas de búsqueda sin tildes y orden español mediante las funciones compartidas de JavaScript, sin depender de extensiones o reglas de orden específicas de PostgreSQL. Después consulta los resúmenes de los 12 identificadores elegidos. No lee cuerpos ni historial para construir ese índice. Las lecturas del índice y la página comparten una transacción `RepeatableRead` para conservar un conteo y una selección coherentes ante cambios concurrentes. No se agrega caché persistente ni se amplía el límite de paquetes.

En el cliente, `useWebsitePackageCatalog` separa la consulta del catálogo de `useWebsitePackagesSession`, que mantiene únicamente el paquete en edición. La búsqueda espera 250 ms al escribir; las peticiones anteriores se cancelan y sus respuestas no reemplazan resultados más nuevos. Hay estados diferenciados de carga, error con reintento y catálogo vacío. El cambio de página lleva el foco y el desplazamiento a la biblioteca; se anuncia el rango de resultados y los controles tienen nombres accesibles.

Prueba de volumen con agencia ficticia independiente: 100 paquetes, cuatro estados y 300 revisiones, con descripciones e itinerarios extensos. La respuesta JSON completa anterior ocupó **1.769.250 bytes**; la primera página de 12 resúmenes, **3.512 bytes**, y el contexto, **207 bytes**. Son tamaños de JSON en UTF-8 sin compresión, no tiempos de carga ni una medición de todos los recursos del navegador.

Verificación: **474 pruebas generales y 16 de integración local aprobadas**, TypeScript y ESLint correctos en los archivos modificados, compilación completa aprobada. Se comprobaron las nueve páginas sin omisiones ni duplicados, orden español, búsquedas que encuentran resultados de otras páginas, caracteres literales, estados, vencimiento sobre la revisión publicada, entradas inválidas, acceso entre agencias y el límite de 100 contando archivados. Las pruebas también contrastaron el tamaño de respuesta y la disponibilidad del detalle e historial por separado.

En navegador se verificaron 12 tarjetas por página, retorno a página 2 conservando la vista, búsqueda «Iguazu» desde página 9, guardado individual con historial, publicación/pausa y archivo del único borrador de la última página de un filtro. El catálogo ajustó ese filtro de 25 a 24 resultados y de tres a dos páginas. En 390 px funcionaron los controles compactos sin desborde horizontal. La agencia ficticia y sus datos se retiraron; se restableció la sesión de Mupu y se compararon sus datos con una huella previa, distinguiendo el registro normal de último acceso.

El catálogo público de la web, el renderer y el editor no cambian. No hay dependencias, migraciones, despliegues ni cambios de bases remotas. Las constancias y la captura quedan en `.local/packages-pagination-*` y `.local/qa/packages-pagination-100.jpg`.

## Lecturas públicas sin consultas repetidas — 18 de noviembre de 2026

El título de la pestaña y el contenido de una página pública comparten la lectura del sitio dentro de una misma petición. `src/app/w/[websiteId]/[[...path]]/public-data.ts` utiliza `React.cache` únicamente en el contexto de renderizado del servidor; el resultado no se conserva para otra petición. Se mantienen `force-dynamic`, `revalidate = 0` y las respuestas de medios con `Cache-Control: no-store`. No se agrega una caché por tiempo ni una invalidación pendiente después de publicar.

La elección de esta memoización se apoya en el alcance por petición documentado por [React](https://react.dev/reference/react/cache) y en su uso entre metadatos y páginas documentado por [Next.js 15](https://nextjs.org/docs/15/app/api-reference/functions/generate-metadata). La lectura compartida también asegura que título y contenido usen la misma revisión dentro de esa carga.

`src/services/websites/publication.ts` concentra las lecturas públicas sin memoización persistente:

- La lectura del sitio usa una consulta SQL parametrizada para obtener identidad, documento publicado y contenido de las revisiones públicas de sus paquetes. No carga revisiones privadas, historial ni autores. Al ser una sola sentencia, las relaciones se leen sobre una misma instantánea de PostgreSQL.
- Cada petición de imagen verifica de nuevo sitio publicado, pertenencia del archivo a sitio/agencia, estado `READY` y referencias vigentes. Obtiene el documento y solo los paquetes públicos que podrían usar ese archivo como portada o galería, junto con los datos mínimos para resolver su ubicación. No vuelve a cargar todo el catálogo ni hace una segunda búsqueda del archivo.
- Las uniones verifican que cada revisión pertenezca a su sitio o paquete. Los parámetros se construyen con `Prisma.sql`; no se interpola SQL recibido del visitante.

`src/lib/web-packages/publication.ts` comparte la validación, orden, vigencia y proyección pública de paquetes entre estos lectores y las comprobaciones de publicación existentes. Los vencimientos se evalúan en cada lectura, en el día de Argentina, sin necesitar una escritura ni esperar una limpieza de caché. La lectura administrativa de paquetes obtiene únicamente su revisión de borrador; las comprobaciones públicas obtienen únicamente la publicada.

Medición de sentencias SQL emitidas por Prisma en dos compilaciones locales equivalentes, mediante peticiones HTTP separadas y con Mupu sin modificar:

| Petición medida | Antes | Después | Respuesta |
| --- | ---: | ---: | --- |
| Inicio, incluyendo metadatos y contenido | 9 | 1 | `200` |
| Ficha de Iguazú, incluyendo metadatos y contenido | 9 | 1 | `200` |
| Archivo de imagen público | 6 | 1 | `200` |

Son consultas por cada petición indicada, no un tiempo de carga ni una cuenta total de todos los recursos del navegador. La instrumentación registra sentencias parametrizadas sin sus valores y permanece en `.local/`; no se agrega registro de consultas al código de la aplicación.

Verificación: 460 pruebas generales y 14 de integración con PostgreSQL local aprobadas, TypeScript y ESLint de los archivos modificados correctos, y compilación completa aprobada. La compilación conserva un aviso previo de orden de clases en el sidebar general, ajeno a esta optimización. Las pruebas cubren portadas, galerías, fondos compartidos, archivos ajenos, revisiones de otro sitio, contenido incompleto, notas sin confirmar y vencimiento justo a medianoche de Argentina. También comprueban que un borrador nuevo no cambie los datos ni las imágenes públicas hasta publicarse.

El flujo HTTP sobre la compilación optimizada usó una agencia ficticia: una página inicialmente `404` pasó a `200` en la primera petición posterior a publicar; pausa, reactivación, archivo y retiro del sitio cambiaron de inmediato las respuestas de ficha y medios. Se conservaron las comprobaciones de origen, permisos y versiones. La agencia ficticia se retiró al terminar. Las ocho rutas actuales de Mupu y sus imágenes se verificaron sin guardar ni publicar sobre sus datos; sus registros se compararon con una huella anterior.

No cambian el documento JSON, el renderer, los estilos, la interfaz, las revisiones ni los permisos. No se agregan dependencias, migraciones o índices, ni se despliega. Las mediciones, el flujo HTTP y la comparación de datos quedan en `.local/public-reads-*`.

## Separación de componentes — 18 de noviembre de 2026

Las entradas `WebsiteEditor.tsx` y `WebsitePackages.tsx` quedan como composición de pantallas, con unas 300 líneas cada una, frente a las 1.851 y 1.466 anteriores. Se conservan las hojas de estilo, los elementos de la interfaz, etiquetas, selectores propios y estructura HTML; los componentes nuevos devuelven los mismos paneles o fragmentos, sin agregar contenedores visuales.

La carpeta `src/components/websites/editor/` separa estas responsabilidades:

| Pieza | Responsabilidad |
| --- | --- |
| `useWebsiteEditorSession` | Carga inicial, documento, selección de página/región/elemento, un único historial, agrupación de escritura, portapapeles, errores, borrador, publicación y restauración. |
| `useWebsiteEditorWorkspace` | Dispositivo de vista, panel activo, referencias del lienzo, foco del texto y apertura/cierre de paneles móviles con restauración de foco y scroll. |
| `useWebsiteElementActions` | Inserción de elementos y secciones, duplicación, copiado/pegado, atajos, movimientos y elección de imágenes o fondos. Usa los comandos puros existentes. |
| `useWebsiteEditorCanvas` | Conexión del renderer compartido con edición de texto, selección y arrastre. Conserva la memoización del contenido del lienzo. |
| `WebsiteEditorToolbar` | Barra superior, dispositivos, historial, guardado y acciones de publicación. |
| `WebsiteEditorToolsPanel` | Estructura, inserción, páginas, regiones compartidas y revisiones guardadas. |
| `WebsiteEditorSelectionPanel` | Acciones del elemento seleccionado, inspector, portapapeles, promoción de regiones compartidas y orden/ubicación. |
| `WebsiteSiteSettings` | Nombre, colores, tipografía y cabecera fija del sitio. |

La carpeta `src/components/websites/packages/` contiene `useWebsitePackagesSession`, la barra de acciones y un componente por paso: presentación, fechas/tarifa, servicios y revisión. El estado del formulario sigue en una única sesión, por encima de los pasos condicionales; pasar de uno a otro no reinicia los datos. Las preferencias de vista, búsqueda y filtros permanecen en la pantalla principal y se conservan al abrir/cerrar una propuesta. `PackageField` mantiene el marcado y los estilos comunes de los campos.

Los paneles reciben contratos tipados acotados al estado y las acciones que necesitan. No se introduce un contexto global nuevo ni se copian borradores entre paneles. `useWebsiteDetailsMenu` comparte el cierre de menús al tocar fuera y con Escape. Los servicios, validación del documento, comandos, API, renderer, contratos JSON y esquema de datos permanecen iguales.

Verificación: 451 pruebas generales y 11 de integración local aprobadas, TypeScript, ESLint y compilación completa con `npm run build:websites:local`. En navegador se comprobaron los cuatro pasos con valores editados, mantenimiento de datos al volver a un paso, cancelación y descarte, selectores propios, edición sobre el lienzo, deshacer/rehacer, copiado entre páginas, orden por teclado y tamaño de texto móvil sin alterar computadora. Una agencia ficticia independiente permitió guardar, recargar y publicar desde ambas pantallas, y restaurar una revisión del diseño como nuevo borrador sin cambiar la publicación. Se contrastaron los campos persistidos y la ficha pública con la base local. La prueba se retiró al terminar; Mupu y la cuenta local original se compararon con una huella anterior. Las constancias están en `.local/refactor-components-*`.

La comprobación móvil usó un ancho real de 390 px, sin desborde horizontal, con foco inicial y recuperación al cerrar ambos paneles. También se abrió la biblioteca de imágenes desde el fondo de un contenedor. Al finalizar se restableció la sesión de Mupu: su registro habitual de último acceso cambió al iniciar sesión; el contenido, las revisiones y las imágenes conservaron sus huellas anteriores.

## Paquetes conectados — 5 de noviembre de 2026

`/websites/packages` permite cargar una propuesta en cuatro pasos: presentación y fotos; duración, fechas y tarifa; servicios y alcance; revisión y contacto comercial. Reutiliza la biblioteca del sitio para portada y hasta tres fotos de galería. Se distinguen datos pendientes de una elección explícita «a consultar». Las modalidades cubren viajes a medida, temporadas y salidas fijas, sin deducir inclusiones, monedas ni una cantidad de días a partir de las noches.

La migración aditiva `20261105100000_add_web_packages` crea `WebPackage` y `WebPackageRevision`. El primero pertenece al sitio y conserva identidad pública, slug estable, estado y versión; el segundo guarda contenido JSON validado e inmutable. Guardar, publicar, pausar, archivar y restaurar usan transacciones y versión esperada. Guardar una nueva tarifa conserva la revisión pública anterior. Restaurar crea un nuevo borrador. Los estados son `DRAFT`, `PUBLISHED`, `PAUSED` y `ARCHIVED`; archivar conserva el historial y permite duplicar como propuesta nueva.

La publicación exige título, resumen, destino o consulta explícita, portada y descripción, modalidad de duración/fechas/precio, inclusiones confirmadas o alcance explicado y WhatsApp comercial válido. Un importe exige moneda elegida, base y condiciones. Se transporta y persiste como cadena decimal dentro de JSON, sin convertirlo a Float para validaciones. Los días usan `YYYY-MM-DD`; la vigencia se evalúa al leer, en `America/Argentina/Buenos_Aires`. Una propuesta con todas sus salidas o temporadas vencidas deja de mostrarse sin borrar el registro.

El diseño admite una página con `packageTemplate: true` y contenedores con `packageCollection`. Cada pieza conserva los controles normales del editor y puede vincularse a un campo permitido mediante `packageField`. `src/lib/web-packages/templates.ts` ofrece una composición inicial de catálogo y ficha hecha con Container, Text, Image y Action. El contenedor determina destacados, orden, límite de tarjetas y exclusión de la propuesta actual. En el lienzo se edita una composición de tarjeta; el renderer repite sus piezas con identidades y anclas únicas. No se guardan copias del contenido de los paquetes en el diseño.

Los textos conectados se modifican desde Paquetes; sobre el lienzo conservan tipografía, interlineado, alineación y ajustes por dispositivo. La barra de texto protege su contenido y permite editar la apariencia; deshacer recupera los estilos anteriores. Las etiquetas editoriales de botones siguen siendo editables. Fotos y acciones conectadas resuelven los datos del paquete sin reemplazar los estilos del elemento.

La ficha pública se resuelve en `/w/[websiteId]/viajes/[slug]` usando una única plantilla. La dirección interna de la plantilla, `/viajes/detalle`, no es una ficha pública. El editor y la vista previa autenticada pueden elegir un paquete y revisar su borrador mediante `?package=[UUID]`; la ruta pública utiliza exclusivamente su revisión publicada y vigente. Las páginas normales no pueden ocupar la ruta de un paquete publicado ni retirar su plantilla al publicar el diseño.

La consulta genera un enlace de WhatsApp con nombre de la propuesta y URL canónica completa, incluido el prefijo local `/w/[websiteId]`. No envía mensajes desde el editor. El contacto se carga explícitamente en cada propuesta; la interfaz puede tomar como punto de partida un WhatsApp ya público del sitio. No se leen teléfonos privados de usuarios. No hay asignación automática de vendedores ni selección de salida en esta entrega.

La API `/api/websites/packages` aplica los mismos permisos de escritura y publicación que el diseño, revalida agencia y rol, rechaza otro origen y comprueba que todas las fotos pertenezcan al sitio. Las colisiones de versión devuelven `409`. Los medios públicos incluyen únicamente referencias del diseño publicado o de paquetes publicados y vigentes. Los servicios `UNKNOWN` y los datos de modalidades inactivas se retiran de la representación pública. La lectura privada de datos ajenos se rechaza aunque se conozca un UUID.

Mupu tiene tres ejemplos identificados como demostración local: Patagonia a medida, Iguazú en temporada e Italia con salida fija. Las fechas de 2027 y el precio de Italia son ficticios, no una cotización. Las tres fichas editoriales anteriores fueron reemplazadas por una plantilla; Inicio y Viajes se conectaron a los registros. Se conservaron las revisiones previas, las catorce imágenes y las ediciones recientes del usuario. La referencia histórica `examples/mupu-refined-design.mjs` no debe ejecutarse para reemplazar este documento conectado.

Verificación: 440 pruebas aprobadas y siete omitidas sin conexión explícita a una base descartable, además de TypeScript, ESLint y compilación completa. El flujo HTTP con una agencia local descartable comprobó permisos, aislamiento de imágenes y agencia, separación borrador/publicado, escrituras concurrentes, restauración, pausa/reactivación, vencimiento, colisión de rutas y retiro del sitio. En pantalla se cargó una propuesta con una foto de biblioteca, se guardó y revisó sin publicarla, y se archivó; solo se retiraron esos datos descartables. Se probaron siete rutas en 320, 390, 640 y 1280 px y los cuatro pasos de carga en 320 y 390 px, sin desbordes ni errores de consola observados. También se comprobó estilo de texto conectado con deshacer y menú móvil con cabecera fija.

La migración se aplicó únicamente a `ofistur_websites_editor_local`, con copia previa en `.local/backups/2026-11-05-before-packages.dump`. Las constancias están en `.local/web-packages-flow-verification.json`, `.local/web-packages-browser-verification.json` y `.local/mupu-packages-final-verification.json`. No se desplegó ni modificó una base remota. Las colecciones por regiones, búsqueda pública, importación operativa, redirecciones, contactos reutilizables y programación de publicaciones permanecen pendientes; el alcance implementado se detalla en [PACKAGE_MODEL.md](PACKAGE_MODEL.md).

## Interfaz de Paquetes y selectores propios — 5 de noviembre de 2026

El menú **Mi web** incluye **Paquetes web** inmediatamente debajo de **Diseñar mi web**, tanto en la barra principal de Ofistur como en la navegación de estudios. Ambos accesos conservan los permisos existentes del módulo; al entrar a paquetes no queda marcado también el enlace de diseño como página activa.

Paquetes utiliza la cabecera, la sidebar y la distribución general de Ofistur, mediante `LayoutWrapper`. Solo `/websites` y `/websites/preview` conservan el espacio de estudio sin sidebar. La pantalla de contenido no agrega otra marca, navegación propia ni una segunda cabecera fija.

La administración abre en una lista con foto pequeña, nombre/destino, tarifa y estado. Mantiene la vista de tarjetas como alternativa y la búsqueda por nombre/destino. **Filtros** despliega estado y orden cuando se necesitan; no se muestran todos los contadores y controles al entrar. La vista, la búsqueda y el orden se conservan al abrir y volver de una propuesta. Los ejemplos locales continúan identificados.

La edición ocupa una sola columna, sin lista lateral de paquetes ni vista previa permanente. Los cuatro pasos conservan sus campos, validaciones y controles por dispositivo. Presentación muestra nombre, resumen, destino y portada; descripción ampliada, galería y dirección quedan en **Más detalles**. Guardar está disponible durante la carga y publicar aparece en Revisión. **Más acciones** reúne vista previa guardada y duplicación; la vista previa de la propuesta también permanece en el paso de revisión. Volver a **Paquetes** recupera la biblioteca. Cambiar de paso lleva al comienzo de los controles, respetando movimiento reducido.

Una confirmación propia con `dialog` protege la salida por la sidebar y el regreso al catálogo cuando hay cambios pendientes. **Seguir editando** mantiene el formulario y **Descartar cambios** continúa la acción solicitada. El navegador conserva su aviso de recarga/cierre. La integración respeta el tema general claro u oscuro, incluidos los selectores de Paquetes, sin cambiar el tema visual del lienzo.

`WebsiteSelect` reemplaza los veintiún `select` nativos de Paquetes, editor, inspector, barra de texto, controles de fondo y vista previa. Usa un botón `combobox`, un `listbox` propio y búsqueda cuando hay más de siete opciones. Admite flechas, inicio/final en listas cortas, selección con Enter, Escape, Tab y cierre al hacer clic fuera; devuelve el foco al control cuando corresponde. El menú se posiciona dentro de la ventana y fuera de las zonas con recorte del inspector. La barra de texto reconoce el foco en ese menú para conservar la selección y el formato sobre el lienzo. El cambio mantiene controles deshabilitados, historial y edición por dispositivo.

Se conservaron las superficies claras y el azul de Ofistur, con iconos del sistema, bordes suaves y estados compactos. Las transiciones son breves y se omiten con movimiento reducido. No se agregaron dependencias, migraciones ni cambios de datos. La verificación inicial de selectores, tipografía con deshacer y navegación de vista previa queda en `.local/packages-ui-browser-verification.json`. La revisión integrada comprobó navegación con sidebar, tarjetas/lista, búsqueda, filtros y estado vacío, los cuatro pasos en escritorio, conservación de campos opcionales, menú de acciones, tema oscuro y confirmación de salida con cancelación y descarte. El listado se comprobó a 320, 390, 768 y 1280 px y la presentación básica a 320 px, sin desborde horizontal. Se aprobaron 440 pruebas y se omitieron siete sin su conexión explícita, además de TypeScript, ESLint y compilación completa. Las nuevas constancias están en `.local/packages-integrated-browser-verification.json` y las capturas en `.local/qa/packages-integrated-ofistur.jpg` y `.local/qa/packages-integrated-edit.jpg`.

## Interfaz

El editor usa superficies claras, tipografía compacta y un único acento azul. La estructura ocupa la columna izquierda, el sitio se edita en el centro y el inspector muestra las propiedades del elemento seleccionado. La selección, los estados de acciones y el cambio de ancho de la vista previa tienen transiciones breves que respetan la preferencia de movimiento reducido.

La composición inicial pertenece al documento y se puede modificar con los mismos elementos que agrega el usuario. El nombre de la agencia se toma de Ofistur al crear el sitio; no hay identificadores ni contenido específico de Mupu en el núcleo.

El editor admite agregar páginas y elementos, retirar páginas secundarias, cambiar contenido y apariencia, duplicar, eliminar, ordenar y mover elementos entre contenedores. Un árbol inválido se rechaza conservando el documento. Deshacer y rehacer operan sobre el historial local; guardar crea una revisión persistida distinta.

### Edición sobre el lienzo — 2 de noviembre de 2026

Los textos y las etiquetas de los botones se escriben directamente sobre la página. Al enfocar un texto aparece una barra junto al bloque con jerarquía, tipografía, tamaño, negrita, cursiva, color, interlineado y alineación. La barra distingue entre una selección de caracteres y el texto completo; cambiar un control conserva la selección. El formato de una palabra no modifica las demás.

El panel derecho controla el bloque que contiene ese texto: ancho, alto, medidas mínimas y máximas, posición dentro del contenedor, espacio interior, márgenes verticales, fondo y radio. Un acceso permite seleccionar el contenedor padre. Los enlaces de los botones permanecen en ese panel; el contenido y su formato se trabajan sobre el lienzo. Agregar un texto lo enfoca con el contenido inicial seleccionado.

La escritura actualiza el documento local en cada entrada sin reconstruir el DOM del texto activo. Los cambios externos, como deshacer o aplicar formato, restauran la selección mediante posiciones de caracteres. Una secuencia de escritura se agrupa en el historial; una pausa superior a 1,2 segundos, cambiar de elemento o aplicar formato inicia otra operación. Se admiten deshacer y rehacer desde el texto con `Ctrl/⌘+Z`, `Ctrl/⌘+Shift+Z` y `Ctrl+Y`. `Escape` cierra la barra. Guardar y publicar siguen siendo acciones explícitas.

Los documentos guardados como texto plano siguen siendo válidos. Los estilos de caracteres son rangos opcionales, ordenados y sin superposición; solo admiten propiedades tipográficas validadas. No se persiste HTML de `contentEditable`. El pegado incorpora texto plano, los saltos de línea se conservan y las marcas usadas por el navegador para ubicar el cursor no se guardan. Las nuevas medidas también son opcionales dentro del documento JSON, por lo que este cambio no necesita una migración de base de datos.

Validación de este flujo: escritura en medio de una frase sin mover el cursor, formato de una palabra, controles del popup conservando la selección, agregar texto con foco inicial, deshacer/rehacer de una secuencia, saltos de línea, vaciado y reescritura, edición de botones, cambio de jerarquía y tipografía, límites del bloque, recarga y publicación local. En un lienzo de 390 px no hubo desborde horizontal y la barra quedó fuera del texto activo. La ruta pública devolvió `200` sin sesión y conservó el formato y el ancho guardados sin controles de edición. Se utilizó una agencia local de verificación independiente de los borradores del usuario. TypeScript, ESLint y la compilación local pasaron, junto con 362 pruebas generales; las 7 pruebas de integración con conexión explícita permanecen omitidas en esa ejecución general.

### Arrastre sobre el lienzo — 2 de noviembre de 2026

Cada elemento muestra una manija de arrastre al pasar el puntero o seleccionarlo. Permite reordenar bloques y moverlos entre contenedores directamente en el lienzo. Con mouse también se puede iniciar el movimiento desde el espacio interior libre de un contenedor o desde una imagen; los textos y botones conservan su edición directa. En pantallas táctiles se usa la manija para conservar el desplazamiento normal de la página.

La línea azul señala la posición de inserción y un contorno identifica el contenedor de destino. Los bordes de un bloque permiten ubicarlo antes o después; el interior de un contenedor permite insertar dentro, incluso cuando está vacío. Durante el movimiento aparece también el destino «Soltar en la página» para sacar un elemento de su contenedor. El cálculo respeta columnas, filas, grillas y la distribución móvil según el ancho real del lienzo.

El gesto comienza después de recorrer 6 px y mantiene capturado el puntero. Acercarse al borde desplaza el lienzo para alcanzar elementos fuera de la vista. El documento cambia únicamente al soltar en un destino válido; cada traslado ocupa una operación de deshacer y conserva el contenido y los identificadores del bloque y sus descendientes. `Escape`, perder el foco de la ventana o soltar fuera del lienzo cancela el movimiento. Los destinos inválidos se señalan y se rechazan: un bloque no puede entrar en sí mismo ni en sus descendientes, superar la profundidad de ocho niveles ni agregar elementos a un destino con cuarenta hijos. Si la página cambia durante el gesto, se cancela para no aplicar una ubicación calculada sobre otra versión.

La manija admite teclado: `Espacio` o `Enter` inicia, `↑` y `↓` ordenan, `→` entra en un contenedor adyacente, `←` sale al nivel superior, `Enter` confirma y `Escape` cancela. Las instrucciones y el destino se anuncian a lectores de pantalla. Las flechas del inspector siguen disponibles como alternativa. La vista previa y la web pública usan el mismo renderer sin controles de arrastre. No se agregaron dependencias ni cambios al esquema de la base.

Validación: 44 pruebas del módulo aprobadas, incluidas 12 nuevas de destinos, historial, límites, filas/grillas, distribución móvil, teclado y desplazamiento. TypeScript del módulo, ESLint y la compilación local completa pasaron; la compilación se ejecutó en una copia temporal para conservar el servidor de desarrollo.

En el navegador se comprobó reordenar, trasladar entre contenedores, entrar en uno vacío, salir a la página, usar filas y grillas, cancelar, deshacer y editar texto después de moverlo. Un traslado guardado se conservó al recargar. Publicado únicamente en el laboratorio local, la ruta pública respondió `200` sin sesión con el orden nuevo y sin controles de arrastre. Se usó una agencia ficticia independiente y se retiraron sus datos al terminar; los borradores del usuario y producción permanecieron fuera de estas pruebas.

### Controles del editor — 2 de noviembre de 2026

El editor tiene una única barra superior propia: nombre del sitio, estado de guardado, vista de computadora o celular, deshacer/rehacer, vista previa, guardado y publicación. Las acciones frecuentes usan iconos con nombres accesibles y ayudas al pasar el puntero o recibir foco. Publicar conserva su texto; guardar se destaca cuando hay cambios pendientes. Las acciones de sitio menos frecuentes se agrupan en un menú, y los avisos de éxito no desplazan el lienzo. La cabecera general de Ofistur se omite únicamente en el editor y su vista previa.

La izquierda separa Estructura, Elementos, Páginas e Historial. Los contenedores del árbol se pueden plegar y los nombres largos tienen una ayuda con su texto completo. La inserción utiliza cuatro botones con icono y etiqueta breve. El historial identifica la versión actual y la publicada y permite restaurar desde una acción compacta.

El inspector usa una misma apariencia para campos, unidades, colores y botones. Presenta tamaño, distribución y espaciado; mínimos/máximos, apariencia, identidad y ubicación quedan plegados. Los selectores de distribución y alineación son visuales. El dispositivo seleccionado se comparte entre la barra y el inspector. La edición del texto sigue sobre el lienzo y su barra flotante respeta el espacio de la cabecera. Duplicar y eliminar quedan junto al encabezado de propiedades.

En pantallas de hasta 900 px los paneles se abren sobre el lienzo mediante controles explícitos. Al abrirlos se mueve el foco al cierre, se mantiene la navegación por teclado dentro del panel y se bloquea el desplazamiento del fondo; al cerrar o volver a escritorio se restauran el foco y el scroll. El arrastre queda oculto mientras un panel está abierto. La barra se adapta a 320 px sin desborde horizontal. Las transiciones de botones, ayudas, vistas y paneles respetan la preferencia de movimiento reducido.

No se modificaron el contrato del documento, las revisiones ni los permisos, ni se agregaron dependencias o migraciones. La implementación usa iconos SVG propios y conserva el renderer compartido.

Verificación: TypeScript, ESLint y compilación local aprobados; 261 pruebas del checkout aprobadas y siete pruebas de integración omitidas sin su conexión explícita. La comprobación manual usó una agencia ficticia independiente en la base local: inserción, duplicación, deshacer/rehacer, creación y eliminación de páginas, escritura y formato contextual, campos de tamaño y apariencia, distribución móvil, arrastre entre contenedores y cancelación por teclado, guardado, publicación, restauración y retiro de publicación. Se verificaron 320 px, 390 px y escritorio, foco de los paneles, cambio de ancho y ausencia de errores del navegador. La agencia ficticia se retiró al terminar; una comparación de los registros confirmó que el sitio y las dos revisiones originales permanecen iguales.

### Composición de varias páginas — 2 de noviembre de 2026

La biblioteca de elementos agrega seis secciones de partida: navegación, portada, tres propuestas, imagen con texto, contacto y pie de página. Todas se componen de los mismos cuatro elementos editables y generan identidades nuevas; no introducen bloques cerrados. Las secciones se insertan al final de la página, mientras que los elementos individuales respetan el contenedor seleccionado. Una página vacía ofrece un acceso para empezar a componer.

El panel Páginas permite crear, renombrar, cambiar la dirección y duplicar páginas completas. Cambiar una dirección actualiza los enlaces internos exactos en todo el documento, conservando consultas y anclas; no modifica enlaces externos ni rutas descendientes distintas. La dirección de Inicio permanece `/`. Las copias reciben identidades nuevas y mantienen sus anclas locales. Estas operaciones participan del historial y la validación habitual del documento.

Los botones ofrecen un selector de páginas y secciones, además del campo de enlace. La vista previa conserva el ancla al navegar a otra página, vuelve arriba al cambiar de página sin ancla y mantiene visible su barra de navegación. Las imágenes admiten proporción original, 16:9, 4:3, 1:1 o 3:4, con recorte o imagen completa. Las proporciones se guardan como valores de texto cerrados: un decimal como 4/3 sufría una diferencia de precisión al persistirse en JSONB y dejaba el estado de guardado pendiente. Los documentos anteriores siguen siendo válidos sin estos campos opcionales. No hay cambios de esquema ni migraciones para esta ampliación.

La barra distingue un borrador guardado que tiene cambios pendientes de publicar; una versión ya publicada no vuelve a habilitar Publicar hasta guardar otra revisión. Una actualización de desarrollo conserva el documento local ya cargado, en lugar de reemplazar cambios sin guardar con una lectura inicial.

**Demo conservada para revisar:** agencia ficticia «Mupu · demo del editor», separada del borrador anterior. Se construyó desde los controles del editor: Inicio, Viajes y La agencia, 80 elementos, cuatro niveles de composición y cuatro recursos de imagen. Los destinos son contenido ilustrativo, sin precios ni ofertas comerciales. En esa primera verificación, el encabezado y el pie eran elementos de cada página. La ampliación que se describe a continuación los convierte en partes compartidas. Tampoco se agregan formularios, carga de paquetes, subida de fotos propias ni servicios externos en esta verificación.

- Editor de la demo: `http://localhost:3110/websites`. Cuenta local: `mupu-demo-editor@example.invalid` / `MupuDemoLocal2026!`.
- Web publicada únicamente en local: `http://127.0.0.1:3110/w/4006a280-a07b-46c1-9daf-392973846376`.
- El borrador anterior sigue en la cuenta `websites-local@example.invalid` desde `http://127.0.0.1:3110/websites`; no se reemplazó por la demo.

Comprobaciones: creación de las tres páginas, inserción y edición de secciones, fotos y textos; cambio de dirección con actualización de enlaces; copia completa y deshacer/rehacer; traslado de un título entre contenedores y recuperación; cambio de jerarquía y tamaño desde la barra contextual; guardado y recarga; navegación entre páginas y anclas; separación entre borrador y publicado antes de volver a publicar. Las tres rutas y los cuatro recursos públicos devolvieron 200 sin sesión; la API privada, 401. En 390 y 320 px no hubo desborde horizontal. La comparación de huellas confirmó que la agencia, el usuario, el sitio, sus dos revisiones y los medios del borrador anterior permanecieron intactos. El documento y las constancias locales quedan en `.local/multipage-demo-document.json` y `.local/multipage-verification.json`.

Pruebas: 49 del módulo aprobadas, incluidas cuatro de composición de varias páginas, identidad, cambio de direcciones y proporciones. La suite completa pasó 265 pruebas; las siete de integración con una base descartable explícita permanecieron omitidas en esa ejecución. Se verificó además el flujo real con la base del laboratorio, el navegador y HTTP. TypeScript, ESLint y la compilación local pasaron. Esto documenta el alcance comprobado; no reemplaza una prueba de aceptación por parte de la agencia ni implica una publicación en Internet.

### Cabecera y pie compartidos — 2 de noviembre de 2026

El documento admite `shared: { header: WebsiteElement[], footer: WebsiteElement[] }` como campo opcional. Cada parte se guarda una sola vez y el renderer compone cabecera, contenido de la página y pie en ese orden. Las páginas nuevas y las copias incluyen automáticamente ambas partes, sin copiar sus elementos. Los documentos y las revisiones anteriores que no tienen `shared` siguen siendo válidos y mantienen su representación. No se modifican las tablas ni se agrega una migración.

El panel ofrece Cabecera, Página y Pie. Una marca sobre el lienzo indica qué partes son compartidas y permite entrar directamente en su edición; al elegir un texto se enfoca la escritura sobre el lienzo. Los elementos, estilos, imágenes y enlaces siguen usando los mismos controles. La estructura y el arrastre operan sobre la parte activa: no se puede mover por error un elemento del contenido a una parte compartida. El inspector avisa que los cambios de una parte compartida afectan todas las páginas. Los presets de navegación y pie crean esas partes una sola vez o abren la existente.

Para aprovechar un diseño anterior, se puede seleccionar un contenedor de primer nivel y elegir **Compartir sección → Cabecera o Pie**. La operación conserva los identificadores y retira las copias idénticas del extremo correspondiente de las otras páginas. Compara contenido, enlaces, anclas y diseño, omitiendo únicamente identidades; conserva las variantes distintas y las copias situadas en otra posición dentro del contenido. La cantidad unificada aparece en un aviso. Una parte compartida existente no se reemplaza mediante esta operación. La conversión completa es una sola operación de deshacer.

Los comandos de elementos aceptan una región opcional (`page` por defecto). Guardado, publicación y restauración siguen siendo del documento completo. Los límites de 400 elementos y ocho niveles incluyen las partes compartidas una sola vez. Los identificadores son únicos en todo el documento y las anclas compartidas no pueden colisionar con las de ninguna página. Los enlaces locales de una parte compartida se comprueban en cada página donde aparece. La resolución y la autorización de imágenes incluyen también estos elementos; cambiar la dirección de una página actualiza sus enlaces dentro de cabecera y pie.

La demo de Mupu se convirtió desde el editor: se unificaron dos copias de la cabecera y dos del pie. El documento conserva 54 elementos propios, incluyendo una cabecera y un pie; todas las páginas mantienen exactamente su contenido anterior. Se editaron ambas partes una sola vez y se comprobó su propagación en las tres páginas, la vista previa y las tres rutas públicas locales. También se verificaron deshacer/rehacer de la conversión, ordenamiento dentro de cabecera, duplicación de página sin duplicar ni alterar lo compartido, guardado, recarga y restauración de una revisión con partes compartidas.

La publicación no cambia al guardar el borrador. Tras publicar las marcas de prueba únicamente en el laboratorio, se restauró la revisión compartida con los textos originales y se volvió a publicar en local. La demo quedó con sus textos anteriores, una cabecera y un pie compartidos. En 390 px las tres páginas públicas y el editor móvil no desbordaron horizontalmente. Las revisiones anteriores y el borrador de la otra cuenta local permanecieron intactos según comparación de registros y huellas.

Verificación: 59 pruebas del módulo aprobadas, diez de ellas para regiones compartidas, compatibilidad, identidad, límites, anclas, medios, conversión y navegación. Suite completa: 275 pruebas aprobadas y siete de integración omitidas sin una base descartable explícita. Se comprobó además el flujo real con navegador, API y la base del laboratorio. TypeScript, ESLint y compilación completa correctos. El respaldo previo está en `.local/shared-before-backup.json`; las constancias de borrador, publicación y restauración en `.local/shared-verification-*.json`, y las del navegador en `.local/shared-browser-verification.json`. El documento final queda en `.local/shared-demo-document.json`.

## Persistencia y concurrencia

La migración `20261029180000_add_websites` crea `Website`, `WebsiteRevision` y `WebMediaAsset`. Los modelos tienen relaciones con la agencia y los autores existentes; no reemplazan las tablas de reservas, documentos o archivos privados.

Cada revisión guardada contiene una copia del documento validado. El sitio tiene un puntero al borrador y otro a la versión publicada. Restaurar crea un nuevo borrador desde una revisión anterior y mantiene la versión pública vigente.

Todas las mutaciones exigen `expectedVersion`. La transacción reclama la versión mediante una actualización condicional del sitio; si otro escritor ya la cambió, devuelve `409`. La validación de referencias y la creación de revisiones forman parte de la misma transacción. El estado de respuesta se obtiene antes de liberar el bloqueo, para no atribuir al guardado los datos de un escritor posterior.

El panel muestra las últimas cien revisiones, con sus identificadores públicos. La lectura carga el documento de trabajo y los metadatos de historial, en lugar de descargar el contenido de todas las revisiones.

## Representación y publicación

`WebsiteRenderer` se usa en el editor, la vista previa autenticada y la ruta pública. Las reglas de distribución para celular se resuelven mediante consultas al ancho del contenedor, por lo que también funcionan al reducir el lienzo dentro del editor.

El esquema admite borradores incompletos. Publicar exige páginas con contenido, textos completos, imágenes disponibles con descripción y enlaces seguros que apunten a páginas o anclas existentes. El árbol tiene límites de páginas, elementos y profundidad, comprobados antes de la validación recursiva.

Las rutas de prueba son `/w/[websiteId]` y sus páginas hijas. Se resuelven por un identificador público opaco; las rutas privadas existentes de Ofistur conservan su espacio. Estas URLs llevan `noindex`. La conexión de dominios propios tendrá su entrega de hosting.

Las lecturas públicas utilizan exclusivamente la revisión publicada. Retirar la publicación hace que el sitio y sus rutas de media devuelvan ausencia de contenido. No se utiliza caché persistente para esas lecturas en esta etapa.

## Permisos y medios

Gerentes, desarrolladores y administrativos pueden guardar borradores y restaurar revisiones. Publicar o retirar una publicación requiere gerente o desarrollador. El servidor revalida la existencia, agencia y rol del usuario en la base; no confía únicamente en el rol del token. Las escrituras verifican también el origen de la solicitud.

La biblioteca inicial utiliza seis imágenes ya públicas del proyecto. Agregar una de ellas crea o reutiliza una referencia de media perteneciente al sitio y la agencia. Los elementos no aceptan HTML ni URLs arbitrarias de imágenes. No se reutilizan adjuntos privados de pasajeros o reservas.

Las imágenes del editor se sirven mediante una ruta autenticada. La ruta pública verifica que el sitio esté publicado y que su documento público use ese recurso. La carga de fotos propias ya funciona en el laboratorio local, según la ampliación que se describe a continuación. El almacenamiento y la entrega de archivos en otros entornos requieren una implementación específica de hosting.

### Imágenes propias y biblioteca local — 3 de noviembre de 2026

Agregar una imagen abre la biblioteca; cambiar una imagen existente utiliza el mismo selector. **Mis imágenes** muestra los archivos propios de la agencia, permite buscar por nombre y subir hasta diez archivos por selección. **De ejemplo** conserva las seis fotos iniciales. Elegir un archivo existente reutiliza su identificador, tanto en páginas normales como en cabecera y pie compartidos. La aplicación conserva los controles de descripción, recorte, proporción y tamaño del bloque. La biblioteca es un diálogo con foco y cierre por Escape; se adapta a pantallas pequeñas y el arrastre del editor permanece inactivo mientras está abierta.

Se admiten PNG, JPEG y WEBP de hasta 8 MB por archivo, sin animación. El servidor comprueba el formato real, limita la lectura de la solicitud y la cantidad de píxeles antes de procesar la imagen. Corrige la orientación, reduce las fotos a un máximo de 2400 px por lado y genera WEBP sin los metadatos originales. Los PNG se codifican sin pérdida y conservan sus transparencias cuando las tienen. El nombre legible se separa de la ubicación del archivo. El límite de la biblioteca es de 200 archivos propios y 200 MB de contenido normalizado por sitio.

Los archivos se guardan en `.local/website-media/uploads/<agencia>/<sitio>/<hash>.webp`, dentro de este checkout. Las rutas se construyen en el servidor, se comprueban los directorios y se rechazan enlaces simbólicos. La escritura usa un archivo temporal y un cambio de nombre atómico. Una transacción con bloqueo por sitio comprueba duplicados y cuotas; volver a subir el mismo contenido reutiliza el recurso existente. Si falla la creación del registro, se retira únicamente el archivo recién creado por ese intento. Un fallo ambiguo al confirmar la transacción puede dejar un archivo sin referencia; se conserva para no retirar uno que hubiera quedado confirmado. No se implementa limpieza automática ni eliminación desde la biblioteca en esta entrega, para mantener las referencias usadas por revisiones anteriores.

`WebMediaAsset` registra `source: LOCAL_UPLOAD`, la clave interna, el tipo y el tamaño normalizados. No se agregan columnas ni migraciones. La carga exige el entorno del laboratorio y la base `ofistur_websites_editor_local` en `127.0.0.1:5432`; no usa servicios externos. `.local` queda fuera del seguimiento de Git y del seguimiento de cambios del servidor de desarrollo. Para respaldar o trasladar estas imágenes deben conservarse juntos la base y `.local/website-media`.

Las imágenes subidas se guardan en la biblioteca en cuanto termina la carga, independientemente del guardado de diseño. Seleccionar, reemplazar o quitar una imagen del lienzo participa de deshacer/rehacer y no elimina su archivo. Guardar un borrador no vuelve público el recurso; la ruta pública sirve únicamente los archivos referenciados por la revisión publicada. La API privada revalida sesión, rol y agencia, y otra agencia no puede leer el archivo. Publicar en este laboratorio continúa habilitando únicamente la URL local.

Rutas nuevas y ampliadas: `POST /api/websites/media/upload` recibe un archivo binario; `GET /api/websites/media` devuelve la biblioteca y la configuración local de carga. Las rutas privadas y públicas existentes de media sirven los archivos normalizados como imágenes, conservando las redirecciones de las fotos de ejemplo. No exponen una carpeta pública de archivos.

La prueba utiliza una copia del logo y una foto de portada del proyecto anterior de Mupu; ese proyecto permanece sin modificaciones. El logo se coloca en la cabecera compartida y la misma foto se reutiliza en Inicio y Viajes. El respaldo de la demo anterior está en `.local/media-before-backup.json`; las comprobaciones y el documento final se conservan en `.local/media-verification-*.json` y `.local/media-demo-document.json`.

Verificación de esta ampliación: 85 pruebas del módulo aprobadas, incluidas 26 nuevas para procesamiento, almacenamiento, permisos y reutilización. La suite completa aprobó 301 pruebas; las siete de integración con una base descartable permanecen omitidas sin su conexión explícita. TypeScript, ESLint del módulo y compilación de producción correctos. En el navegador se comprobó la carga conjunta del PNG del logo y el JPEG de portada, búsqueda, selección, reutilización entre páginas, deshacer/rehacer, guardado y conservación después de reiniciar el servidor. El diálogo se revisó a 320 y 390 px, incluido foco, cierre y ausencia de desborde horizontal.

La comprobación HTTP sobre la base local confirmó aislamiento entre agencias, rechazo de cargas sin sesión, de otro origen y con formato falso, privacidad antes de publicar y entrega de las imágenes de la revisión publicada. Dos cargas concurrentes del mismo contenido reutilizaron el identificador existente sin aumentar los dos archivos de la biblioteca. Las tres páginas públicas se verificaron en navegador y por HTTP; el borrador original y las revisiones previas conservaron sus huellas. Las constancias están en `.local/media-browser-verification.json`, `.local/media-http-*.log` y `.local/media-verification-*.json`.

### Fondos de imagen en contenedores — 3 de noviembre de 2026

Los contenedores pueden usar una foto de la misma biblioteca que los elementos de imagen. El panel **Fondo** permite elegir, reemplazar y quitar la imagen, cubrir el contenedor o mostrarla completa, elegir entre nueve posiciones y ajustar horizontal y verticalmente de 0 a 100%. En esta primera entrega la posición era compartida entre computadora y celular; la ampliación siguiente permite separarla. El tamaño de la sección sigue dependiendo de su contenido y de los controles de altura existentes.

La capa de color permite elegir tono y opacidad de 0 a 100%; al agregar una imagen comienza en negro al 40%. Es una capa del fondo CSS, junto con la foto, sin elementos adicionales sobre el contenido. Respeta las esquinas redondeadas y permite editar, seleccionar, arrastrar y usar enlaces como antes. El contenido conserva su propia opacidad. El control **Color del contenido** establece un color heredable; los elementos con un color propio lo conservan. Quitar la imagen mantiene los hijos, sus estilos y el color base del contenedor. Reemplazarla conserva posición, ajuste y superposición. Los selectores de color actualizan el lienzo durante la selección.

El documento incorpora `backgroundImage` opcional o nulo únicamente en contenedores: `assetId`, `fit`, `position: {x, y}` y `overlay: {color, opacity}`. Los documentos y revisiones anteriores siguen siendo válidos con `schemaVersion: 1`; no hay migraciones. No se admiten URLs arbitrarias ni valores fuera de rango. La enumeración de recursos incluye fondos anidados y de regiones compartidas, sin duplicados. Por eso el guardado comprueba pertenencia a la agencia y al sitio, y la ruta pública autoriza también una imagen usada exclusivamente como fondo de la revisión publicada.

Verificado con la foto de Mupu en **Invitación a conversar** de Inicio: posición 30% / 20%, capa `#102e3b` al 60% y contenido blanco. La demo anterior se conserva en `.local/background-before-backup.json`. Se comprobaron selección desde biblioteca, reemplazo conservando ajustes, quitar, deshacer/rehacer, guardado, recarga, lienzo de 390 px, panel a 320 px y publicación exclusivamente local. La web pública conserva el fondo y el enlace a la sección de consultas funciona. El borrador original, las revisiones previas y los seis recursos de la biblioteca conservaron su contenido. Un intento de guardar un fondo con una imagen ajena se rechazó sin modificar la versión.

Las 15 pruebas nuevas cubren compatibilidad, validación, referencias de recursos, capas, representación pública, regiones compartidas e historial. La suite completa aprobó 316 pruebas; siete de integración permanecen omitidas sin su base descartable explícita. TypeScript, ESLint y compilación correctos. Constancias en `.local/background-browser-verification.json`, `.local/background-verification-*.json` y `.local/background-*.log`; captura en `.local/qa/container-background.jpg`.

### Medidas y fondos por dispositivo — 3 de noviembre de 2026

El inspector tiene un selector persistente **Editando computadora / celular**, sincronizado con la barra superior y el ancho del lienzo. Cambiar la vista no modifica el documento. Ancho, alto, mínimos, máximos, posición del bloque, distribución, columnas, alineación, separación, espacio interior y márgenes verticales se editan de manera independiente para cada dispositivo. La posición horizontal/vertical y el ajuste de la foto de fondo también son independientes. La imagen, los colores, la capa de color y el contenido siguen compartidos; el panel de fondo lo indica.

Los valores de computadora conservan su ubicación anterior en `layout`. `layout.mobile` agrega propiedades opcionales para las medidas y los espacios, además de sus campos existentes `flow` y `columns`. `backgroundImage.mobile` agrega posición y ajuste, sin duplicar la referencia al archivo. El documento conserva `schemaVersion: 1` y no requiere migraciones. La validación incluye rangos y relaciones de mínimos/máximos para las dos vistas. Un valor móvil explícito `null` significa automático/sin límite; un cero explícito se conserva.

Los documentos anteriores conservan su aspecto sin reescritura: celular usa su distribución anterior y el espacio interior se limita a 24 px cuando no tiene un valor propio. Al editar un valor responsive por primera vez, el editor conserva los valores efectivos de la otra vista antes de cambiarlo. Así, editar computadora no altera celular aunque el documento sea anterior a esta ampliación. Los valores móviles explícitos pueden superar 24 px, dentro del límite general de 160 px. Las operaciones conservan deshacer/rehacer, duplicación, regiones compartidas y revisiones.

El renderer público y la vista previa resuelven la variante por el ancho del sitio: celular hasta 639 px inclusive; computadora desde 640 px. Los anchos se limitan al espacio disponible. El editor respeta además la vista elegida aunque los paneles laterales reduzcan el lienzo a menos de 640 px; su arrastre usa ese mismo dispositivo y se cancela al cambiar de vista durante el movimiento. Los elementos de imagen resuelven también su altura por dispositivo, por lo que una altura fija en computadora no impide que celular use altura automática.

La demo local conserva **Invitación a conversar** con variantes distintas: computadora, ancho 960 px, altura mínima 320 px, interior 56 px, separación 28 px, márgenes 24/28 px y fondo centrado; celular, ancho 340 px, altura mínima 360 px, interior 32 px, separación 16 px, márgenes 12/20 px y fondo arriba al centro. Las otras páginas, los hijos, las imágenes y los colores se conservaron. Respaldo previo en `.local/responsive-before-backup.json`.

Verificación: 23 pruebas nuevas y 339 aprobadas en la suite completa; siete de integración omitidas sin una base descartable explícita. TypeScript, ESLint y compilación correctos. El navegador comprobó independencia en ambos sentidos, deshacer/rehacer, guardado y recarga de las dos variantes, una imagen de 240 px de alto en computadora con altura automática de 456 px en celular, y el lienzo de computadora dentro de una ventana de 1080 px. El panel a 320 px no desbordó. Las rutas públicas locales se verificaron en 1280, 640, 639, 390 y 320 px; la variante cambió en el límite previsto sin desborde horizontal. Los intentos de guardar límites o posiciones móviles inválidos se rechazaron sin alterar la versión. Las revisiones previas, los seis recursos y el borrador original conservaron sus huellas. Constancias en `.local/responsive-browser-verification.json`, `.local/responsive-verification-*.json` y `.local/responsive-*.log`; capturas en `.local/qa/responsive-desktop.jpg` y `.local/qa/responsive-mobile.jpg`.

### Tipografía por dispositivo sobre el lienzo — 3 de noviembre de 2026

La barra flotante de edición de texto incluye **Computadora / Celular**, sincronizado con la barra superior y el inspector. Tamaño e interlineado se aplican a las palabras seleccionadas o al texto completo, con valores independientes por dispositivo. La alineación siempre corresponde al bloque completo y también es independiente. El texto y las etiquetas de botones usan el mismo flujo. Tipografía, jerarquía, negrita, cursiva y color continúan compartidos. La selección se conserva al cambiar de vista, y el bloque permanece visible para seguir editando.

`appearance.mobile` agrega tamaño, interlineado y alineación para celular. Los rangos de texto admiten `style.mobile` con tamaño e interlineado; `null` significa heredar el bloque de esa vista. Los valores anteriores siguen siendo los de computadora. Los documentos sin esos campos conservan su aspecto, incluidos los tamaños automáticos de títulos. Antes de modificar computadora, el editor conserva los valores anteriores de celular; quitar una excepción al aplicar formato al texto completo afecta únicamente la métrica y el dispositivo editados. El esquema sigue en versión 1, con validación estricta y sin migraciones.

La representación pública y el DOM editable resuelven las mismas variables tipográficas y el mismo límite de 639/640 px. La escritura conserva los rangos y sus valores móviles mediante metadatos validados, sin persistir HTML. La barra distingue selección, texto completo y valores mixtos. Sus campos numéricos guardan el dispositivo de su borrador para que un cambio de foco no confirme un valor en la otra vista. Durante la edición se omite la transición de ancho del lienzo para evitar que el texto seleccionado y la barra queden fuera de la vista al cambiar de dispositivo.

La demo local conserva **Título de consulta** con 40 px, interlineado 1,15 y alineación izquierda en computadora; en celular, 28 px, interlineado 1,35 y alineación centrada. La palabra **viaje** usa 32 px e interlineado 1,5 solo en celular, con negrita compartida. Se comprobaron cuatro cambios de vista con esa palabra seleccionada y el campo de interlineado enfocado: computadora conservó 40/46 px y celular 32/48 px en esa palabra. Se verificaron escritura, deshacer, guardado y recarga; también una prueba de etiqueta de botón de 18 px en celular frente a 15 px en computadora, retirada con deshacer para conservar su diseño guardado.

Verificación: 19 pruebas nuevas y 358 aprobadas en la suite completa; siete de integración omitidas sin su base descartable explícita. TypeScript, ESLint y compilación correctos. La publicación exclusivamente local mostró los mismos tamaños, interlineados y alineaciones que el editor en 1280, 640, 639, 390 y 320 px, sin desborde horizontal. La barra flotante a 320 px midió 292 × 188 px y quedó dentro de la pantalla. La API rechazó tamaños, alineaciones e interlineados inválidos sin cambiar la versión. Las revisiones anteriores, los seis recursos y el borrador original conservaron sus huellas. Respaldo en `.local/text-responsive-before-backup.json`; constancias en `.local/text-responsive-verification-*.json`, `.local/text-responsive-browser-verification.json` y `.local/text-responsive-*.log`. Captura del editor en `.local/qa/text-responsive-mobile.jpg`.

### Visibilidad por dispositivo — 3 de noviembre de 2026

El inspector incorpora **Visibilidad**, con controles independientes **Mostrar en computadora** y **Mostrar en celular** para contenedores, textos, imágenes y botones. Se puede mostrar un elemento en ambas vistas, en una sola o en ninguna. Ocultarlo conserva contenido, estilos, identidad y posición en la estructura. La estructura marca los nodos ocultos para la vista actual con un ojo tachado y permite seleccionarlos para recuperarlos. El inspector explica el estado; si lo oculta un contenedor antecesor, ofrece **Ir al contenedor**. La edición sobre el lienzo y la manija de arrastre no se habilitan para un elemento oculto.

El documento agrega `visibility?: { desktop: boolean, mobile: boolean }` en la base de cada elemento. La ausencia del campo conserva ambas vistas visibles, sin reescribir documentos anteriores ni cambiar la versión 1 del esquema. La API acepta únicamente las dos banderas booleanas validadas. Las operaciones existentes conservan el campo al guardar, restaurar, mover, duplicar y deshacer/rehacer; no se agrega una migración.

El renderer resuelve la visibilidad con las mismas reglas del editor, la vista previa y el sitio publicado: computadora desde 640 px, celular hasta 639 px inclusive. Usa `display: none`, por lo que los nodos ocultos no ocupan espacio ni exponen interacciones por teclado o al lector de pantalla. Un contenedor oculto oculta también a sus hijos; sus banderas propias no se modifican. Los nodos y las referencias a medios continúan en la revisión. El editor respeta la vista elegida también cuando los paneles reducen el ancho del lienzo.

El arrastre usa los elementos visibles para calcular posiciones, pero conserva los índices y los límites del árbol completo. Saltea hermanos ocultos tanto con puntero como con teclado; estos siguen contando para la cantidad máxima de hijos. Los nodos ocultos tampoco pueden iniciar un arrastre durante el cambio de ancho de la vista. El contenido que permanece oculto en ambas vistas no bloquea la publicación por campos incompletos. Los elementos visibles se validan por dispositivo, incluidos sus enlaces a anclas; un enlace visible a un ancla oculta se señala indicando la vista afectada.

La demo local deja **Foto de portada** visible solo en computadora y **Antetítulo** visible solo en celular. Se comprobó ocultar la imagen en ambas vistas, seleccionarla nuevamente desde la estructura y recuperarla. Al ocultarla en celular, la portada pasó de 864 px a 384 px sin reservar el espacio de la foto. También se ocultó un contenedor, se seleccionó uno de sus hijos y se recuperó desde el control del antecesor. Esa prueba se deshizo para conservar la visibilidad anterior del contenedor. Un traslado por teclado alrededor de un hermano oculto respetó el orden del árbol completo y se recuperó con deshacer.

Verificación: 14 pruebas nuevas, 372 aprobadas en la suite completa y siete de integración omitidas sin su base descartable explícita. TypeScript, ESLint y compilación correctos. Guardado, recarga y publicación exclusivamente local conservaron las dos configuraciones; el borrador original, las revisiones anteriores y los seis recursos mantuvieron sus huellas. Las tres rutas públicas devolvieron 200. En navegador se verificaron 1280, 640, 639, 390 y 320 px: foto y antetítulo alternaron según la vista, con cero rectángulos de contenido para el nodo oculto y sin desborde horizontal. El panel de propiedades midió 292 px a 320 px y permitió acceder a ambos controles. La API rechazó banderas incompletas, tipos incorrectos y dispositivos no admitidos sin modificar la versión. Respaldo en `.local/visibility-before-backup.json`; constancias en `.local/visibility-verification-*.json`, `.local/visibility-browser-verification.json` y `.local/visibility-*.log`; captura en `.local/qa/device-visibility.jpg`.

### Copiar y pegar entre páginas — 3 de noviembre de 2026

El encabezado del inspector incluye **Copiar elemento** y **Pegar elemento**, además de duplicar y eliminar. Seleccionar un contenedor copia toda su sección, incluidos los elementos anidados. La copia permanece disponible al cambiar de página o guardar. El pegado normal inserta después del elemento seleccionado, también si es un contenedor; sin selección, agrega al final de la parte activa. **Pegar dentro** agrega al final del contenedor seleccionado. Pegar repetidamente produce copias hermanas, sin anidarlas accidentalmente. El panel indica qué se copió y dónde se pegará; **Vaciar copia** permite descartarla.

Los atajos son `⌘/Ctrl+C`, `⌘/Ctrl+V` y `⌘/Ctrl+Shift+V` para pegar dentro. Se aplican fuera de inputs, selectores, textos editables y la barra de formato. Allí se conserva la edición normal de texto. La copia pertenece a la sesión del editor y al sitio actual: no lee ni reemplaza el portapapeles del sistema, no cruza cuentas y se limpia al recargar la pestaña o abrir otro sitio. Es una instantánea; editar o eliminar el origen después de copiar no modifica su contenido.

El nuevo módulo `src/lib/websites/clipboard.ts` clona el árbol completo y genera identificadores nuevos en cada pegado. Conserva estilos, tamaños, espaciados, fondos, capas de color, tipografía, rangos de caracteres y visibilidad para ambos dispositivos. Las referencias a imágenes se reutilizan sin crear archivos ni registros adicionales. Las copias se editan de forma independiente. No se cambia el esquema del documento ni se agrega una migración.

Las anclas que colisionan en el destino reciben sufijos `-copia`, `-copia-2`, etc., respetando su longitud máxima. Las referencias a anclas dentro de la sección copiada apuntan a la nueva copia. Las anclas externas al bloque mantienen la página de origen; los enlaces a otras páginas conservan su destino aunque su dirección haya cambiado después de copiar. Para pegar en cabecera o pie se reservan las anclas de todas las páginas. Los enlaces externos permanecen iguales.

Cada pegado es una sola operación de deshacer/rehacer y se valida antes de modificar el documento. Se respetan los límites de elementos, hijos y profundidad. Un destino inválido conserva tanto el documento como la copia disponible. `element.add` admite ahora un índice opcional para insertar entre hermanos; los comandos existentes sin índice siguen agregando al final.

La demo local agrega en **Viajes** la sección **Consulta · copia de Inicio**, tomada de **Invitación a conversar**. Se comprobó el pegado repetido con anclas únicas, el pegado dentro de otro contenedor, deshacer/rehacer, edición independiente, guardado, recarga y publicación exclusivamente local. La copia conserva en computadora 56 px de espaciado interior, texto de 40 px alineado a la izquierda y fondo centrado; en celular, 32 px, texto de 28 px centrado, la palabra «viaje» de 32 px y el fondo alineado arriba. El panel y sus acciones caben en una pantalla de 320 px sin desborde horizontal.

Verificación: 17 pruebas nuevas para árboles completos y textos individuales, instantáneas, posiciones, identidad, medios, ajustes por dispositivo, anclas, enlaces, regiones compartidas, límites y recuperación. Suite completa: 389 aprobadas y siete de integración omitidas sin su base descartable explícita. TypeScript, ESLint y compilación local correctos. La API rechazó un guardado con identidad repetida sin cambiar la versión. Las tres rutas públicas devolvieron 200; Inicio, La agencia, cabecera, pie, las revisiones anteriores, los seis medios y la cuenta del borrador original permanecieron intactos. Respaldo en `.local/clipboard-before-backup.json`; constancias en `.local/clipboard-verification-*.json`, `.local/clipboard-browser-verification.json` y `.local/clipboard-*.log`; captura en `.local/qa/clipboard-pages.jpg`.

### Composición de Mupu e imágenes enlazadas — 4 de noviembre de 2026

La demo de Mupu usa ahora siete páginas y 236 elementos comunes: portada, catálogo editorial, presentación de la agencia, contacto y tres fichas de destino. Mantiene cabecera y pie compartidos, variantes de computadora y celular y los recursos propios existentes. La fuente editorial es `docs/websites/examples/mupu-design.mjs`; no se agregaron reglas específicas de Mupu al renderer. Las fichas son una maquetación de propuestas, sin crear paquetes ni afirmar precios, fechas o servicios no confirmados. El detalle y los pendientes de datos conectados están en `MUPU_SITE_STRUCTURE.md`.

Las imágenes admiten `href?: string`, configurable en **Acción → Página o sección** y **Enlace de la imagen (opcional)**. Un valor ausente o vacío mantiene la imagen sin enlace. En el sitio y la vista previa se representa como un enlace accesible usando la descripción de la imagen; en el editor mantiene la selección y no navega. Los destinos locales se resuelven dentro del sitio actual. El logo de Mupu vuelve al inicio y las imágenes destacadas llevan a las fichas correspondientes.

Los enlaces de imágenes comparten las reglas de seguridad, páginas y anclas por dispositivo de los botones. Un destino inseguro no genera un enlace en el renderer y bloquea la publicación si la imagen está visible. Cambiar la dirección de una página también actualiza sus imágenes enlazadas, incluidas cabecera y pie; copiar una sección adapta sus enlaces a las anclas nuevas y conserva los destinos externos al bloque. El campo es opcional: las revisiones anteriores se representan sin cambios y no se necesita migración. La navegación de texto marca con `aria-current="page"` el destino exactamente igual a la página actual.

La lectura pública incorpora una entrada breve en la primera sección y transiciones de botones e imágenes enlazadas. Estas se desactivan al preferir movimiento reducido. El editor no aplica esas animaciones de entrada para conservar la estabilidad de selección y arrastre. Los enlaces de imágenes tienen un indicador de foco visible para uso con teclado.

Verificación: 14 pruebas nuevas de imágenes enlazadas, compatibilidad, seguridad, navegación dentro del sitio, edición, anclas por dispositivo, cambios de ruta, copia y página activa. Suite completa: 403 aprobadas y siete omitidas sin la base descartable de integración. TypeScript, ESLint y compilación local correctos. Las siete páginas y los cinco medios usados devolvieron 200; la API privada sin sesión, 401. Un enlace de imagen de tipo inválido se rechazó con 422 sin cambiar la versión. Las siete páginas se revisaron en navegador a 640, 390 y 320 px, sin desborde horizontal, enlaces vacíos ni imágenes rotas detectadas; la portada también a 1280 px. Se comprobó el recorrido portada → catálogo → ficha, las consultas con destino indicado, la navegación por imagen y logo dentro de la vista previa, y edición/deshacer de un enlace del logo y un título desde el editor. Las 18 revisiones anteriores, los seis medios y el borrador original permanecieron intactos. Constancias y respaldo en `.local/mupu-polish-*`; captura en `.local/qa/mupu-home-redesign.jpg`.

### Revisión de presentación y contacto — 4 de noviembre de 2026

La fuente editorial `docs/websites/examples/mupu-refined-design.mjs` reemplaza la composición de la demo anterior y conserva las siete rutas existentes. Se revisaron contenido, fotos, jerarquías, consultas, anclas, destinos relacionados y datos del pie. El sitio sigue siendo un documento de elementos comunes, sin un renderer específico de Mupu. El detalle editorial y sus fuentes están en `MUPU_SITE_STRUCTURE.md`.

Capacidades incorporadas al modelo:

- Los botones admiten `variant?: "solid" | "outline" | "text"`. El inspector ofrece **Estilo del enlace**, con botón sólido, botón con borde y enlace de texto. Los últimos dos no muestran controles de fondo que no aplicarían a su apariencia. La ausencia del campo conserva el botón anterior. Los enlaces de texto mantienen un área vertical de acción y una indicación de foco; la página actual sigue subrayada en navegación.
- `appearance.border?: { width: number; color: string }` permite un borde del bloque de hasta 6 px y un color validado. Se edita en Apariencia. Copiar, guardar y deshacer/rehacer conservan tanto borde como variante del botón.
- Los destinos admiten correo mediante `mailto:` con una sola dirección simple y teléfono mediante `tel:` con dígitos y prefijo internacional opcional. Se rechazan parámetros, múltiples destinatarios, caracteres de control y extensiones no admitidas. El renderer no antepone la ruta del sitio a estos enlaces. No se realizan envíos desde el generador.
- `layout.stackOnTablet?: boolean` agrega **Apilar columnas en pantallas medianas**. Entre 640 y 959 px, el contenedor optado usa una columna; desde 960 px conserva la distribución de computadora y hasta 639 px mantiene sus ajustes de celular. La bandera es un comportamiento del contenedor, nunca se copia dentro de `layout.mobile`. La representación forzada de computadora del editor mantiene esa vista; el sitio y la vista previa responden a su ancho real. El campo ausente conserva el comportamiento anterior.
- La ruta pública utiliza regiones semánticas `header`, `main` y `footer`, con un acceso de teclado **Saltar al contenido**. Los identificadores de ese acceso no pueden colisionar con anclas permitidas del documento. La vista previa y el editor no crean regiones `main` anidadas. El logo compartido se carga sin esperar a la carga diferida del resto de las imágenes. Los títulos con familia serif usan un espaciado de letras más adecuado a esa tipografía.

Todos los campos nuevos son opcionales dentro del documento de versión 1 y no requieren una migración de base de datos ni dependencias nuevas. Las referencias a medios siguen pasando por la autorización de agencia, sitio y revisión publicada.

Verificación: 19 pruebas nuevas; suite completa de 422 aprobadas y siete omitidas sin la base descartable de integración. TypeScript, ESLint y compilación local correctos. Las siete rutas y los ocho recursos usados devolvieron 200; la API privada sin sesión, 401. Un guardado con un enlace de imagen de tipo inválido se rechazó con 422 y conservó la versión. Las 21 revisiones anteriores, los seis medios previos y la cuenta original conservaron sus datos; se agregaron siete medios optimizados y revisiones nuevas únicamente en el laboratorio. Se revisaron 56 combinaciones de página y ancho en navegador, los enlaces a secciones y páginas, el foco del acceso de teclado y los controles nuevos con deshacer. Las constancias están en `.local/mupu-refinement-*` y las capturas en `.local/qa/mupu-refinement-*.jpg`.

## Navegación móvil y ajustes de Mupu — 4 de noviembre de 2026

Los contenedores admiten `mobileMenu?: boolean`, opcional en el documento de versión 1. El inspector ofrece **Desplegar como menú en celular**. Hasta 639 px de ancho del sitio, sus hijos aparecen en un panel al tocar **Menú**; desde 640 px conservan la distribución de computadora. La cabecera compartida de Mupu utiliza este comportamiento y coloca la M y el botón en una fila de 76 px de alto, con áreas de acción de al menos 44 px.

El panel usa enlaces reales dentro de una región `nav`, un botón con `aria-expanded` y un destino único de `aria-controls`. Se cierra al elegir un enlace, tocar fuera, salir con Tab, presionar Escape o volver al ancho de computadora. Escape devuelve el foco al botón. El ancho observado es el del sitio, también dentro de la vista previa. Los eventos y el observador se limpian al cerrar o desmontar. La apertura y el icono tienen una transición breve que respeta la preferencia de movimiento reducido.

En el lienzo de edición, los hijos se mantienen expandidos para seleccionarlos, cambiar sus textos, arrastrarlos y reordenarlos. El inspector aclara que el comportamiento plegable se prueba en la vista previa. En celular el contenedor de menú se expande dentro del lienzo para hacer legibles los enlaces; esto no cambia los tamaños guardados ni el sitio mostrado al visitante. Se rechazan banderas de tipo incorrecto y menús anidados. Copiar, guardar, restaurar y deshacer/rehacer conservan el comportamiento y sus ajustes por dispositivo. Los documentos sin la bandera mantienen su representación anterior.

También se ajustó el ancho visible de los botones: cuando el elemento tiene un ancho explícito, la superficie del enlace ocupa ese ancho en el dispositivo correspondiente; el modo automático conserva su tamaño por contenido. La portada y Contacto de Mupu utilizan botones de 280 px en celular, limitados por el espacio disponible. Se equilibraron los renglones de los títulos, se simplificó la portada de Contacto y se retiró el recuadro redundante del cierre del pie compartido. El ejemplo reproducible se mantiene en `docs/websites/examples/mupu-refined-design.mjs`.

Verificación: cinco pruebas nuevas; suite completa de 427 aprobadas y siete omitidas por no indicar una base descartable de integración. TypeScript, ESLint y compilación local correctos. Se revisaron las siete páginas en siete anchos entre 320 y 1280 px, sin desbordes horizontales ni bloques recortados. Se probó el menú con clic, Enter, Tab y Escape; el cierre al salir y cambiar de ancho; la navegación pública y la vista previa guardada; y el control del inspector con deshacer. Las 26 revisiones anteriores y los 14 medios se conservaron; se agregaron dos revisiones en la base exclusiva del laboratorio y la cuenta original mantuvo su huella. No se incorporaron dependencias, migraciones, integraciones ni despliegues. Constancias en `.local/mupu-mobile-nav-*` y capturas en `.local/qa/mupu-mobile-menu-*.jpg`.

## Cabecera fija — 4 de noviembre de 2026

El documento admite `stickyHeader?: boolean`, opcional en la versión 1. En **Estilo del sitio → Cabecera → Mantener visible al desplazarse** se activa el comportamiento para la cabecera compartida de todas las páginas. Los documentos anteriores conservan su disposición normal. El comando de ajustes guarda la opción únicamente cuando se incluye explícitamente; los cambios de color, nombre o tipografía no la reinician. Participa del guardado, revisiones y deshacer/rehacer habituales, sin migraciones ni dependencias nuevas.

La cabecera utiliza `position: sticky` y permanece dentro del flujo: el contenido comienza después de su altura, sin desplazamientos al iniciar el scroll. Se agrega un fondo opaco del tema y una separación inferior sutil. Un observador mide su altura real, incluidos cambios de dispositivo, y ajusta el margen de desplazamiento de anclas y controles con foco. Los enlaces a secciones dejan 24 px adicionales debajo de la cabecera. Las direcciones abiertas directamente con un fragmento se corrigen tras medir la cabecera; los fragmentos mal formados no generan errores. El acceso **Saltar al contenido** conserva su destino y foco.

La vista previa mide además su barra superior para colocar la cabecera del sitio debajo de ella. El menú móvil permanece unido a la cabecera y limita su altura al espacio disponible; sus opciones conservan un alto táctil mínimo y se desplazan dentro del panel cuando la ventana es baja. Los observadores se desconectan y sus variables se retiran al desmontar. En el lienzo la cabecera continúa en su posición normal para seleccionar y mover sus elementos; el comportamiento fijo se verifica en la vista previa.

Mupu quedó con la opción activada únicamente en el laboratorio local. Se conservó todo el documento anterior y se agregó solo la preferencia. Sus 28 revisiones previas, 14 medios y la cuenta original mantuvieron su contenido; se agregó una revisión nueva. Respaldo y comprobaciones en `.local/mupu-sticky-header-*`.

Verificación: cuatro pruebas nuevas; suite completa de 431 aprobadas y siete omitidas sin base descartable de integración. TypeScript, ESLint y compilación local correctos. Se comprobaron las siete páginas antes y después de desplazarse en 320 y 1280 px, sin superposición inicial ni desbordes. En navegador se probaron las anclas por clic y por dirección directa, el acceso de teclado, el menú móvil después de bajar, la barra de la vista previa, el menú con una ventana de 320 px de alto y el ajuste del editor con deshacer. Capturas en `.local/qa/mupu-sticky-header-*.jpg`. No se desplegó ni se modificó ningún entorno remoto.

## Rutas principales

| Ruta                                               | Responsabilidad                                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `/websites`                                        | Creación del sitio y editor                                                                |
| `/websites/preview`                                | Vista previa del borrador guardado, con navegación entre páginas dentro de la vista previa |
| `/api/websites`                                    | Lectura privada, creación y operaciones de guardar, publicar, retirar y restaurar          |
| `/api/websites/media`                              | Biblioteca de referencias propias y selección de una imagen inicial                        |
| `/api/websites/media/[assetId]`                    | Resolución privada de una imagen de la agencia                                             |
| `/api/public/websites/[websiteId]/media/[assetId]` | Resolución de una imagen usada por el sitio publicado                                      |
| `/w/[websiteId]/[[...path]]`                       | Página pública del documento publicado                                                     |

## Referencias de Sites

El historial se adaptó de `src/lib/sites/editor-history.ts` de Cobots, HEAD `854cc69cbf93be2e6879b6d31e44266d71a31cab`, eliminando su dependencia del documento comercial de Cobots. Identidades estables, comandos con rechazo sin mutación y separación entre borrador y publicado siguen los contratos auditados. El esquema y los componentes son un subconjunto propio compatible con React 18 y Zod 3 de Ofistur.

La edición contextual toma como referencia `site-contextual-text-toolbar.tsx` y los marcadores de selección de `site-inline-text-selection.ts`, revisados en Cobots HEAD `38205aad976d47d87c834c6724d6cd72f3b65239`. El contrato de rangos y los controles de Ofistur son propios; no dependen del runtime comercial de Cobots.

## Activación y pruebas

### Prueba manual en esta computadora

Para el checkout principal integrado, usá [la guía actual del laboratorio y dominios](DOMAINS.md). Los pasos y constancias de esta sección corresponden al worktree de origen.

Con PostgreSQL local encendido (Postgres.app en esta computadora), ejecutar desde la carpeta del proyecto:

```sh
npm run dev:websites
```

Abrir [el editor local](http://127.0.0.1:3110/websites). Si solicita iniciar sesión, usar la cuenta ficticia:

- Email: `websites-local@example.invalid`
- Contraseña de prueba: `OfisturLocal2026!`

El comando prepara `ofistur_websites_editor_local` en `127.0.0.1:5432`, inicializa el esquema si la base es nueva, comprueba la alineación y crea la agencia de prueba si aún no existe. La base y los borradores se conservan al detener el servidor con `Ctrl+C` y volver a ejecutar el comando. No se resetea una base existente ni se aceptan automáticamente cambios que puedan borrar datos. Una base con el mismo nombre y sin la marca de este laboratorio se rechaza.

El proceso hijo utiliza una configuración propia: las credenciales heredadas de la terminal y los archivos `.env` no se incorporan al entorno de la app. `DATABASE_URL`, `DIRECT_URL` y `SHADOW_DATABASE_URL` apuntan a la misma base local; el servidor escucha únicamente en `127.0.0.1`. Los servicios de almacenamiento usan un destino local deshabilitado. El `.env` habitual no se modifica.

Recorrido recomendado: crear el sitio, editar un título, guardar, agregar una imagen de biblioteca, revisar la vista de celular, publicar y abrir la URL local. Guardar luego un cambio sin publicarlo y comprobar que la vista pública conserva la versión anterior. Finalmente restaurar una revisión y retirar la publicación. **Publicar dentro de este entorno solo habilita la URL local de prueba; no despliega la aplicación ni cambia Mupu en Internet.**

Este chat trabaja en una carpeta independiente, con dependencias y base de borradores propias. Los archivos generados del laboratorio se guardan en `.cache/next-websites-local`; `.cache` queda fuera del seguimiento de cambios de Webpack y Workflow. Los reinicios normales conservan el esquema existente. Para preparar únicamente la base sin iniciar la app, ejecutar `npm run dev:websites -- --setup-only`. Este laboratorio se usa para pruebas manuales; la suite de integración continúa exigiendo su propia base descartable con prefijo `ofistur_websites_test_`.

Comprobado el 2 de noviembre de 2026: ingreso con la cuenta ficticia, creación del sitio, edición, guardado y publicación en la base local. La ruta publicada respondió `200` sin sesión y la API privada respondió `401`. Las pruebas del arranque local comprueban que no se heredan secretos del shell o de los archivos de entorno y que se rechaza cualquier otra base de destino.

### Activación en otro entorno

Antes de habilitar el módulo en un entorno, seguir [la guía de migraciones](../DATABASE_RUNTIME_MIGRATIONS.md): comprobar alineación de runtime y conexión de migraciones, revisar las migraciones pendientes y aplicar la migración nueva en la base correspondiente. La verificación de esta entrega usa una base PostgreSQL temporal local; no aplica cambios a la base habitual de las agencias.

`tests/websitesDocument.test.ts` verifica estructura, límites, operaciones, historial y representación segura. `tests/websitesIntegration.test.ts` comprueba persistencia, publicación, restauración, rollback, escrituras concurrentes, aislamiento, medios y permisos a través del adaptador HTTP.

La integración se ejecuta únicamente con `WEBSITES_TEST_DATABASE_URL`. Exige un servidor local y un nombre de base que empiece por `ofistur_websites_test_`; nunca toma `DATABASE_URL` como destino implícito. En esa base se debe cargar el esquema de prueba antes de ejecutar la suite.

```sh
npm run test -- tests/websitesDocument.test.ts
WEBSITES_TEST_DATABASE_URL='postgresql://usuario@127.0.0.1:5432/ofistur_websites_test_ejemplo' npm run test -- tests/websitesIntegration.test.ts
```

Verificación realizada el 29 de octubre de 2026:

- Migración aplicada sobre una base local descartable con el esquema anterior; validación de Prisma, generación del cliente y comprobación de alineación correctas.
- 18 pruebas del documento y 7 pruebas de integración con PostgreSQL aprobadas.
- Suite general: 348 pruebas aprobadas; las 7 de integración se omiten sin su conexión explícita. La suite general se ejecutó con un `JWT_SECRET` exclusivo de prueba.
- TypeScript, ESLint sobre los archivos del módulo y compilación de producción correctos. La compilación se ejecutó en una copia temporal del proyecto para no interferir con el entorno de desarrollo habitual.
- Recorrido en navegador: crear sitio, editar, guardar, seleccionar una imagen, publicar, comprobar separación entre borrador y público, restaurar una revisión, retirar publicación, agregar una segunda página y navegar entre páginas desde la vista previa y la URL pública. Lienzo de celular verificado con 390 px, sin desborde horizontal.

La base habitual de las agencias no fue modificada. La migración incluida debe aplicarse mediante el procedimiento del entorno antes de utilizar `/websites` allí.


### Carpeta independiente — 2 de noviembre de 2026

El trabajo continúa en `/Users/ignaciomazza/.codex/worktrees/ofistur-websites/ofistur`, rama local `codex/ofistur-websites`, partiendo de `main` en `18e4d8ebedb67f0bd3930d9cae1db542f80674aa`. Se trasladaron los 51 archivos del módulo, su documentación y sus pruebas, más las integraciones de navegación, layout y los tres modelos de webs. Los cambios en curso de planes, registro y finanzas del otro chat no forman parte de este checkout.

Las dependencias están copiadas físicamente y el cliente Prisma se generó aquí. No hay enlaces a las dependencias originales ni se copió ningún `.env`. El editor escucha en `127.0.0.1:3110`; el proceso anterior del puerto 3108 se detuvo. Este chat quedó asociado a la carpeta nueva.

Se respaldó `ofistur_websites_local` y se restauró en `ofistur_websites_editor_local`. Se comprobaron cantidades y huellas de los registros: una agencia, un usuario, un sitio, dos revisiones y cero recursos de media, con coincidencia exacta de contenido e identificadores. El respaldo completo está en `.local/backups/2026-11-02-websites-before-separation.dump`; `.local/database-transfer.json` guarda la comprobación y `.local/transfer-manifest.json`, la huella de los archivos copiados. Las dos bases quedan separadas y la original no se modificó.

La carpeta original conserva su copia del módulo porque contiene archivos con cambios compartidos que no conviene retirar mientras el otro chat trabaja. Los cambios nuevos se hacen exclusivamente en este checkout. El reinicio normal no sincroniza automáticamente un esquema existente; `--setup-only` permite solicitar la sincronización y sigue rechazando pérdidas de datos.

Validación: 45 pruebas del módulo, TypeScript y ESLint aprobados. La suite completa de este checkout pasó 261 pruebas; las siete de integración permanecieron omitidas al no indicar una base descartable. En el navegador se abrió el borrador conservado desde la dirección nueva. La vista pública local respondió `200` sin sesión y la API privada devolvió `401` sin autenticación. Una segunda comparación de registros confirmó que ambas bases conservan la misma copia inicial y que la original no cambió.
