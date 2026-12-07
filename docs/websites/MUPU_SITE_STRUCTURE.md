# Estructura inicial de la web de Mupu

La web presentará la agencia, permitirá explorar propuestas y facilitará una consulta con contexto. La portada tendrá una entrada clara al catálogo y contenido institucional breve; la ficha concentrará la información necesaria para hablar con un vendedor.

La composición de Mupu será configuración del generador. Sus nombres, contactos, colores y recursos no formarán parte de las reglas del núcleo.

## Catálogo conectado y marca — 5 de noviembre de 2026

El laboratorio conserva siete rutas públicas, pero ahora utiliza cinco páginas de diseño: Inicio, Viajes, Somos Mupu, Contacto y una plantilla de ficha. `/viajes/patagonia`, `/viajes/iguazu` y `/viajes/italia` resuelven esa misma plantilla con datos distintos. `/viajes/detalle` identifica la plantilla dentro del editor y no es una página pública. La cabecera y el pie continúan compartidos.

Los destacados de Inicio y el catálogo de Viajes se alimentan de `/websites/packages`. Cambiar una foto, duración o tarifa en el registro actualiza sus superficies al publicar ese paquete; cambiar la composición de tarjeta o ficha actualiza el diseño al publicar el sitio. Cada flujo conserva sus propios borradores e historial. El texto conectado mantiene sus controles de apariencia sobre el lienzo y sus ajustes por dispositivo.

Las tres propuestas actuales son demostraciones explícitas: Patagonia a medida con duración/fechas/tarifa a consultar; Iguazú con mínimo de tres noches y temporada ilustrativa de enero a marzo de 2027; Italia con once días, diez noches, salida ilustrativa en mayo de 2027 y tarifa ficticia desde USD 2590. No constituyen nuevas ofertas comerciales de Mupu. No se afirmaron servicios incluidos sin confirmación. La consulta de cada ficha identifica la propuesta y su URL local completa.

Se revisó visualmente la parte pública accesible del [Instagram de Mupu](https://www.instagram.com/mupuviajesturismo/) como referencia de identidad: rojo, azules, títulos serif con presencia y fotografías de destinos/personas. Se llevó la tinta general a azul `#253f62` y el texto secundario a `#596b82`, conservando papel cálido, rojo oscuro legible y la M original con transparencia. Es una interpretación del material visible, sin afirmar acceso a un manual de marca, una tipografía oficial o publicaciones que requerían autenticación adicional. No se subieron archivos ni se modificó Instagram.

La migración del diseño partió de la última revisión local del usuario y conservó sus ediciones, incluida la disposición móvil que tenía guardada. Las catorce imágenes y todas las revisiones anteriores permanecen disponibles. `examples/mupu-refined-design.mjs` documenta la composición editorial anterior; la fuente de las nuevas piezas conectadas es `src/lib/web-packages/templates.ts`. No ejecutar el ejemplo histórico para reemplazar el sitio actual.

Verificación local: siete rutas en cuatro anchos (320, 390, 640 y 1280 px), sin desbordes, identidades HTML duplicadas ni imágenes rotas observadas; menú móvil, navegación de fichas, consulta contextual y controles de apariencia con deshacer. Los cuatro pasos de carga también se revisaron a 320 y 390 px. El precio y las fechas reales, el catálogo completo, la búsqueda pública y las redirecciones del sitio anterior requieren otra entrega y revisión comercial.

## Maquetación local — 4 de noviembre de 2026

La demo del generador ahora tiene una portada con fotografía de fondo a todo el ancho, destinos destacados, presentación institucional, recorrido de asesoramiento y consulta. Usa el logo y los recursos ya cargados, una paleta de papel claro, tinta y rojo, y dos familias tipográficas disponibles en el proyecto. La cabecera y el pie siguen compartidos y todos los bloques se editan con los controles comunes del generador.

Páginas de esta composición: Inicio (`/`), Viajes (`/viajes`), Somos Mupu (`/la-agencia`), Contacto (`/contacto`) y fichas editoriales para Patagonia, Iguazú e Italia (`/viajes/patagonia`, `/viajes/iguazu`, `/viajes/italia`). Se conservó `/la-agencia#consultas` como destino válido para enlaces de revisiones anteriores. El logo vuelve al inicio y las fotos destacadas abren las fichas. La navegación identifica la página actual.

Las fichas ofrecen consulta al inicio y al final, con el destino incluido en el mensaje de WhatsApp. Los dos teléfonos, correo, dirección y horarios se contrastaron con la [página de contacto de Mupu](https://mupuviajes.com/contacto) el 4 de noviembre de 2026. Las pruebas revisaron los destinos de los enlaces y no enviaron mensajes. Las imágenes siguen siendo ilustrativas y las fichas explican que fechas, duración, servicios incluidos y cotización se confirman con el vendedor.

Esta entrega es composición editorial: **todavía no hay una colección conectada ni registros de paquetes creados por estas fichas**. La carga de paquetes y la plantilla dinámica definidas más abajo siguen pendientes. No se agregaron buscadores, filtros ni formularios decorativos sin funcionamiento. La fuente de la composición está en `docs/websites/examples/mupu-design.mjs`, que recibe las referencias a medios y páginas; la instancia guardada usa exclusivamente los elementos validados del documento.

La demo está en `http://localhost:3110/w/4006a280-a07b-46c1-9daf-392973846376` y se modifica desde `http://localhost:3110/websites`, con la cuenta local de demostración existente. Se guardó como revisión nueva y se habilitó únicamente en el laboratorio local. Las 18 revisiones anteriores, los seis medios y la cuenta del borrador original conservaron sus datos. Respaldo previo en `.local/mupu-polish-before-backup.json`; documento en `.local/mupu-polish-document.json`; comprobaciones en `.local/mupu-polish-verification.json` y `.local/mupu-polish-browser.json`; captura en `.local/qa/mupu-home-redesign.jpg`.

## Navegación y páginas

### Marca de cabecera — 4 de noviembre de 2026

La cabecera compartida utiliza ahora únicamente la **M original de Mupu**, con fondo transparente, obtenida del favicon del proyecto original y convertida a PNG para cargarla en el editor. El recurso servido conserva la transparencia y las proporciones: bloque de 56 × 48 px en computadora y 44 × 38 px en celular, con ajuste `contain` y enlace al inicio. El logo está disponible como medio reutilizable. Solo se modificó ese elemento de la cabecera; las páginas, el pie, las 25 revisiones anteriores y los trece medios previos conservaron sus datos.

La fuente editorial admite `assets.monogram` y conserva el logo completo como alternativa cuando esa referencia no se proporciona. Respaldo en `.local/mupu-monogram-before-backup.json`; comprobaciones de transparencia, documento, revisiones y siete rutas en `.local/mupu-monogram-verification.json`; comprobaciones del navegador en `.local/mupu-monogram-browser.json`; capturas en `.local/qa/mupu-monogram-desktop.jpg` y `.local/qa/mupu-monogram-mobile.jpg`. Todo permanece en el laboratorio local.

### Revisión detallada de la demo — 4 de noviembre de 2026

La segunda pasada de diseño reemplaza la composición anterior por `examples/mupu-refined-design.mjs`, conservando la fuente anterior como referencia. Se revisaron las siete páginas, sus recorridos y sus ajustes en computadora, celular y anchos intermedios. La instancia sigue siendo un documento del generador con cabecera y pie compartidos; ahora tiene 344 elementos y las mismas siete rutas.

Correcciones principales:

- **Inicio:** fotografía panorámica de lagos patagónicos, marca visible en el título, texto más breve, dos acciones alineadas con la lectura y contraste reforzado. Patagonia e Italia comparten la primera composición de destinos; Iguazú tiene una sección propia. El contenido de la agencia usa una fotografía de una experiencia de Mupu x Ellas y enlaza a su historia.
- **Destinos y fichas:** accesos reales a cada destino dentro del catálogo; portada de ficha con consulta visible, inspiración específica para el lugar, información que necesita el vendedor y dos destinos relacionados. Las ideas de actividades se distinguen expresamente de un itinerario o de servicios incluidos. Se mantuvieron fechas, duración y cotización a consultar.
- **Somos Mupu:** contenido propio en lugar de repetir Inicio. Incluye las fotografías de Marcelo A. Zuttarelli y Agustín Zuttarelli, con los roles publicados en la [web de la agencia](https://mupuviajes.com/nosotros), y una experiencia de Mupu x Ellas identificada como archivo. La fotografía histórica no anuncia una salida actual.
- **Contacto:** consulta directa al principio de la página, WhatsApp principal y alternativo, teléfono, correo, dirección, horario y acceso al mapa. Las preguntas habituales explican cómo empezar, cómo se consulta y dónde se confirman los servicios. Los datos se contrastaron con la [página de contacto de Mupu](https://mupuviajes.com/contacto).
- **Pie:** navegación, teléfono y correo activables, horario, ubicación y red social. Los datos útiles están disponibles en todas las páginas.
- **Imágenes:** se corrigió la descripción de Iguazú para identificar al coatí que muestra la foto, en vez de describir cataratas. Se reemplazó la foto identificada como norte argentino en el texto institucional por material de la web original de Mupu. Se cargaron siete copias optimizadas mediante el cargador local: 7,16 MB de archivos fuente quedaron en 2,74 MB, una reducción del 61,7 %, conservando los seis recursos anteriores.
- **Adaptación:** se corrigió el título «Patagonia», que se cortaba dentro de una columna estrecha a 640 px. Las composiciones que lo necesitan ahora pueden apilarse entre 640 y 959 px sin cambiar las medidas ni los estilos de las dos vistas guardadas. Se comprobó la acción principal de Inicio dentro de la primera pantalla en celular.

La comprobación de distribución recorrió las siete páginas a 320, 390, 639, 640, 768, 959, 960 y 1280 px: 56 vistas sin desborde horizontal, imágenes rotas detectadas ni títulos de destino partidos. Cada página mantuvo un encabezado principal y una región `main`. Se probaron los accesos a secciones, destinos relacionados, la historia de Mupu y el salto de teclado al contenido. Los enlaces a teléfono y correo se comprobaron sin iniciar comunicaciones. En el editor se modificaron y recuperaron con deshacer el estilo de un enlace, un borde y el apilamiento de columnas; quedó sin cambios pendientes.

Las 21 revisiones y los seis medios que existían antes de esta pasada se conservaron, al igual que la cuenta del borrador original. El respaldo es `.local/mupu-refinement-before-backup.json`; el documento actual, `.local/mupu-refinement-document.json`; la verificación de datos, `.local/mupu-refinement-verification.json`; las 56 vistas, `.local/mupu-refinement-browser.json`; y el recorrido interactivo, `.local/mupu-refinement-journey.json`. Capturas en `.local/qa/mupu-refinement-home.jpg`, `.local/qa/mupu-refinement-phone.jpg` y `.local/qa/mupu-refinement-about.jpg`. No hubo despliegue ni modificación de bases remotas. La conexión con paquetes reales sigue pendiente.

El logo enlaza al inicio. La navegación principal ofrece Viajes, Grupales, Turismo receptivo, Nosotros y Contacto, además de una acción comercial visible. Las regiones se recorren dentro del catálogo, evitando convertir cada categoría en una entrada principal.

| Página | Ruta propuesta | Función y composición |
| --- | --- | --- |
| Inicio | `/` | Presentación breve, buscador, propuestas destacadas, regiones, introducción a grupales, confianza y contacto |
| Catálogo | `/viajes` | Búsqueda, filtros, resultados y tarjetas conectadas a paquetes publicados |
| Ficha de propuesta | `/viajes/[slug]` | Una plantilla dinámica compartida que resuelve el contenido de cada paquete |
| Grupales | `/grupales` | Introducción editorial y colección conectada filtrada por modalidad grupal |
| Turismo receptivo | `/turismo-receptivo` | Presentación de experiencias en Argentina y contacto. Conserva un lugar para el contenido de `/inbound` |
| Nosotros | `/nosotros` | Historia, forma de trabajo, equipo y valores revisados |
| Contacto | `/contacto` | Vendedores o canales habilitados, ubicación, horarios y explicación del proceso de consulta |
| Información comercial | `/contacto#politicas` inicialmente | Contenido revisado por Mupu sobre contratación, pagos y cancelaciones, preservando el acceso desde los enlaces actuales |

Las rutas se resuelven después de identificar el sitio por su dominio o dirección de prueba. No deben ocupar accidentalmente la portada o las rutas privadas de Ofistur. Las páginas editoriales y las rutas de sistema reservadas se validan conjuntamente para evitar colisiones.

Idioma inicial español. El sitio actual tiene versiones en inglés; se inventariarán sus URLs para una entrega de idiomas o su tratamiento de migración, sin prometer traducciones automáticas.

## Composición del inicio

| Orden | Sección | Contenido y comportamiento |
| --- | --- | --- |
| 1 | Navegación | Logo, enlaces y consulta general; composición editable compartida entre páginas |
| 2 | Portada | Foto, título, explicación breve de la propuesta de Mupu y acción hacia el catálogo |
| 3 | Buscar viaje | Campo y Action dentro de un Container con comportamiento de búsqueda; envía la consulta al catálogo |
| 4 | Propuestas destacadas | Colección de paquetes publicados elegida por criterio editorial; una tarjeta compartida se repite por recurso |
| 5 | Explorar regiones | Composición de imágenes y acciones hacia filtros reales del catálogo |
| 6 | Viajes grupales | Introducción breve y propuestas grupales; permite destacar Mupu x Ellas con contenido revisado |
| 7 | Conocer Mupu | Imagen, texto y acceso a Nosotros; evita que toda la historia institucional ocupe la portada |
| 8 | Confianza y contacto | Testimonios revisados o referencias verificables, explicación breve del asesoramiento y consulta |
| 9 | Pie | Contactos, ubicación, redes y enlaces de información comercial |

Los destacados sin resultados no dejan una sección vacía. La portada puede ofrecer una entrada general al catálogo o el autor puede ocultar esa composición. Los testimonios no requieren una integración con Google en esta etapa, y las cifras históricas de reseñas no se publican como contadores actuales automáticos.

## Tarjeta de paquete

La composición inicial usa Container, Image, Text y Action. Muestra portada, título, destino cuando esté definido, duración con su modalidad, precio con sus condiciones y acceso a la ficha.

Cada Text conectado elige una propiedad permitida del paquete. Por ejemplo, el texto de duración resuelve «mínimo de tres noches» y el precio puede resolver «consultar tarifa», siempre que esa modalidad haya sido elegida por el autor. Los campos ausentes se omiten o tienen un estado editorial explícito.

El autor puede reorganizar la imagen, los textos y las acciones. La colección administra repetición, filtros y paginación; la tarjeta mantiene su composición editable.

## Ficha de paquete

La ficha inicial reúne:

1. Nombre, resumen, portada o galería y una acción de consulta.
2. Destinos, duración y fechas o modalidad a consultar.
3. Precio, moneda, base de cálculo y condiciones cuando hay una tarifa publicada.
4. Servicios incluidos, excluidos y sujetos a consulta, derivados de sus estados explícitos.
5. Itinerario, alojamiento y detalles ampliados cuando estén cargados.
6. Contacto comercial con contexto y propuestas relacionadas publicadas.

Las secciones sin contenido opcional se omiten con distribución coherente. Se muestran las advertencias editoriales que afecten a la propuesta, como fechas por acordar; no se muestran mensajes técnicos del cargador de datos.

La acción de consulta estará disponible al inicio y después de la información. En celular puede mantenerse accesible una acción compacta que no tape contenido ni controles. La plantilla admite esos cambios de presentación sin duplicar los datos del paquete.

La información debe llegar en el contenido inicial de la página para que el visitante y los buscadores puedan leer la ficha sin depender exclusivamente de una carga posterior en el navegador. Los controles interactivos agregan búsqueda, selección de salida y navegación sobre ese contenido.

## Catálogo y clasificación

Filtros iniciales: texto, región o destino y modalidad individual o grupal. Se ofrece filtro por fechas cuando existan salidas o temporadas definidas. Los paquetes con fechas a consultar se identifican explícitamente y no se presentan como coincidencias de una fecha garantizada.

Argentina, Brasil, Caribe, Europa y otras regiones se mapearán desde el contenido existente. Grupales describe una modalidad; Cruceros o Eventos pueden ser colecciones. Asistencias y Traslados representan servicios complementarios: conservarán un acceso editorial hasta definir una ficha específica de servicio, sin obligarlos a tener noches, hotel o destino.

La búsqueda utiliza contenido publicado y permite enlaces compartibles mediante parámetros, por ejemplo `/viajes?region=caribe` o `/viajes?modalidad=grupal`. Solo se muestran filtros con datos disponibles. Un fallo de carga tiene su propio mensaje y opción de reintento; una búsqueda vacía propone quitar filtros o consultar al equipo.

## Datos institucionales y contactos

La página pública de [Contacto](https://mupuviajes.com/contacto), revisada el 29 de octubre de 2026, muestra canales comerciales, correo, ubicación, horarios y un recorrido de asesoramiento con agentes. Esos datos se cargarán como configuración revisable del sitio. Los contactos no quedarán escritos dentro de cada botón o plantilla.

La página de [Nosotros](https://mupuviajes.com/nosotros) reúne historia, equipo y experiencias anteriores. Las noticias de viajes pasados se conservarán como contenido histórico cuando corresponda; no alimentan las fechas de una oferta actual. [Turismo receptivo](https://mupuviajes.com/inbound) aporta contenido institucional que puede componerse con imagen, texto y acciones comunes.

En la primera versión, la consulta principal deriva a WhatsApp. Los formularios de newsletter o receptivo actuales no se importan como controles decorativos: un formulario con envío requiere su contrato de destino, validación y respuesta. Su implementación será una capacidad explícita posterior.

## Relación con los elementos del generador

| Superficie | Elementos y datos |
| --- | --- |
| Portada, Nosotros y Contacto | Container, Text, Image, Action e Icon; contenido editorial del sitio |
| Buscador | Container con comportamiento de búsqueda, Field y Action |
| Catálogo | Colección con fuente `published-packages` y composición editable de tarjeta |
| Ficha | Plantilla dinámica con contexto de un paquete y elementos conectados a propiedades permitidas |
| Servicios y fechas repetidos | Colecciones de datos acotadas con una composición por ítem |
| Navegación y pie | Composiciones reutilizadas por las páginas del mismo sitio, con edición por elemento |

Galería, repetición de datos y búsqueda tienen comportamientos propios, mientras mantienen la presentación y la selección de sus piezas. Una grilla de tarjetas no necesita un renderer distinto por agencia.

## Migración de rutas

| Ruta anterior | Destino previsto |
| --- | --- |
| `/viajes/[cat]/[ord]` | Catálogo con filtro equivalente, conservando parámetros válidos |
| `/viaje/[cat]/[id]` | Slug del paquete cuya metadata de origen contenga ese ID |
| `/busqueda/[texto]` | `/viajes?q=...`, con codificación correcta |
| `/inbound` | `/turismo-receptivo` |
| `/nosotros`, `/contacto` y sus enlaces internos | Conservar ruta o redirección equivalente al publicar |

La correspondencia se genera a partir de los registros importados y se verifica antes del cambio de dominio. Una oferta retirada no se redirige a otra oferta distinta fingiendo equivalencia. Los destinos de alias pertenecen al mismo sitio y no forman cadenas o ciclos.

## Comprobaciones para la demostración de Mupu

- Publicar una propuesta hace que aparezca en las colecciones correspondientes y permite abrir su ficha.
- Cambiar una tarifa en borrador conserva el precio público hasta publicar la revisión.
- Mover o cambiar la apariencia de la tarjeta afecta a su composición, sin reescribir los paquetes.
- La consulta incluye el paquete y, cuando corresponde, la salida seleccionada, y usa el vendedor o respaldo configurado.
- Una oferta pausada desaparece de listados y de su ficha pública aunque siga referenciada por un diseño guardado.
- La composición se puede modificar y publicar en computadora, con verificación de lectura y uso en celular.
- Otra agencia puede usar la misma plantilla con su nombre, contactos, imágenes y catálogo propios.
