# Modelo de paquetes para la web de Ofistur

El paquete es una propuesta comercial de una agencia que puede presentarse en distintas composiciones de su sitio. Tiene contenido, condiciones y publicación propios. El diseño determina cómo se muestra esa información.

La primera versión admite propuestas a medida, viajes por temporada y salidas con fecha fija. La modalidad grupal es independiente de esas fechas: una propuesta grupal puede estar todavía a consulta.

## Alcance implementado — 5 de noviembre de 2026

Existe una primera implementación local del contrato. Los apartados posteriores conservan la propuesta ampliada; no todos sus campos ni entidades están implementados. Los contratos ejecutables son `src/types/webPackages.ts`, `src/lib/web-packages/content.ts` y los modelos Prisma `WebPackage` / `WebPackageRevision`.

| Área | Disponible en esta entrega |
| --- | --- |
| Persistencia | Paquete perteneciente a `Website`, UUID público, slug único por sitio y revisión de trabajo/publicada independientes. Revisiones JSON inmutables, versión esperada y restauración a un borrador nuevo |
| Presentación | Título, resumen, descripción, destino como texto o consulta explícita, portada con descripción, hasta tres fotos de biblioteca |
| Duración | `EXACT`, `MINIMUM`, `ON_REQUEST`, `UNCONFIRMED`; días/noches enteros opcionales, sin deducciones automáticas |
| Fechas | `FIXED` con `departures[{date,returnDate}]`, `SEASON` con `periods[{from,to}]`, consulta y pendiente. No hay identidades de salida, origen ni tarifa por salida todavía |
| Tarifa | Importe decimal como cadena validada en JSON, moneda explícita `ARS`/`USD`/`EUR` o `null` mientras falta elegir, base por persona/grupo/servicio y condiciones. No se agrega una columna Decimal ni conversión de moneda |
| Servicios | Lista de nombre, estado y detalle. Incluido, excluido, a consultar o desconocido. Los desconocidos no se exponen públicamente. Alcance, condiciones e itinerario son textos opcionales |
| Contacto | Nombre y WhatsApp comercial explícitos por paquete. Punto de partida opcional tomado del sitio público, sin relación automática con `User` ni tabla `WebSalesContact` |
| Publicación | Guardar, publicar, pausar, archivar, reactivar mediante publicación y duplicar. La vigencia pública usa fechas del viaje en Argentina; no hay ventanas independientes `startsAt` / `endsAt` |
| Rutas | `/viajes/[slug]`, estable desde la creación; no se ofrece cambiar slug ni crear redirecciones todavía |
| Diseño | Una plantilla de ficha, campos conectados en elementos comunes, repetición de tarjetas con destacados, orden manual, límite y exclusión del paquete actual. Datos y diseño tienen revisiones independientes |
| Vista previa | Revisión de trabajo autenticada mediante `?package=[UUID]`. La URL pública solo resuelve la revisión publicada y vigente |

La administración tiene búsqueda por título/destino y filtro de estado. El catálogo público de esta entrega no incluye buscador, filtros de región/tema ni orden por precio. Tampoco se implementaron `WebCollection`, `WebSalesContact`, `WebsiteRedirect`, un catálogo estructurado de destinos, importación de `Service` / `TravelGroup` o gestión de contactos deshabilitados con respaldo. Las consultas llevan nombre y URL de la propuesta; no se elige una salida particular.

Los tres registros de Mupu en el laboratorio son **ejemplos**, separados de las observaciones reales de `examples/mupu-packages.json`. No completan por inferencia los datos comerciales que faltan en esas observaciones. Las fechas de 2027 y el precio de prueba de Italia deben sustituirse por datos confirmados antes de un eventual uso real.

## Entidades y responsabilidades

Esta tabla describe el contrato ampliado propuesto. Las dos entidades de paquetes ya agregadas a Prisma y sus diferencias están indicadas en el alcance implementado anterior.

| Entidad | Responsabilidad y campos principales |
| --- | --- |
| `Website` | `id_agency`, identificador público estable, nombre, idioma inicial `es`, zona horaria IANA, contacto general, estado y referencias a revisiones de diseño. Un sitio por agencia en la primera versión |
| `WebsiteRevision` | Documento versionado con páginas, elementos, plantillas dinámicas y sistema visual. Autor, fecha y revisión esperada. Sus referencias a paquetes no contienen copias de precios o servicios |
| `WebPackage` | Identidad interna y pública estable, contador por agencia, `id_agency`, estado comercial, slug público estable y referencias a revisión de trabajo y publicada |
| `WebPackageRevision` | Contenido estructurado con `schemaVersion`, autor, fecha y metadata privada de origen. Cada revisión persistida es inmutable; guardar crea otra revisión |
| `WebMediaAsset` | Agencia propietaria, tipo de archivo, dimensiones, variantes, clave de almacenamiento, estado y disposición para uso público. La revisión del paquete guarda su referencia |
| `WebSalesContact` | Contacto comercial explícito de una agencia: nombre visible, WhatsApp normalizado, habilitación y vínculo opcional con un usuario de la misma agencia |
| `WebCollection` | Agrupación de una agencia con slug, nombre, orden y `kind`: `REGION` o `THEME`. Puede reunir propuestas por zona o tema; sus referencias se validan al publicar |
| `WebsiteRedirect` | Ruta anterior y destino canónico dentro del mismo sitio, para cambios de slug y migración |

```mermaid
flowchart LR
  Agency[Agencia] --> Website[Sitio]
  Website --> Design[Revisiones de diseño]
  Agency --> Package[Paquetes]
  Package --> Content[Revisiones de contenido]
  Content --> Media[Imágenes públicas]
  Content --> Contact[Contacto comercial]
  Design -. referencias de datos .-> Content
```

`Service` pertenece actualmente a una reserva y contiene datos operativos y financieros; no será la tabla del catálogo público. `TravelGroup` y `TravelGroupDeparture` podrán vincularse opcionalmente con un paquete en una entrega posterior. Ese vínculo exigirá elegir qué datos se sincronizan; no copiará costos, pasajeros ni disponibilidad operativa por defecto.

`Lead` está orientado a agencias interesadas en Ofistur. Si luego se incorpora un formulario de viajeros, tendrá su propio contrato de consulta por agencia y paquete.

## Contenido de una revisión

| Grupo | Campos propuestos | Uso y condiciones |
| --- | --- | --- |
| Presentación | `title`, `summary`, `description` | Título y resumen para tarjeta y ficha; descripción ampliada opcional. Texto editorial seguro, sin HTML arbitrario |
| Geografía | `geography.state`, `geography.destinations[]` | Estado `DEFINED`, `ON_REQUEST` o `UNCONFIRMED`. Cada destino tiene `name`, `countryCode` opcional y `destinationId` opcional |
| Clasificación | `classification.regionSlugs[]`, `travelStyle`, `collectionSlugs[]` | Regiones o destinos amplios separados de modalidad `UNSPECIFIED`, `INDIVIDUAL` o `GROUP` y de colecciones editoriales |
| Público | `audienceLabel` opcional | Permite describir, por ejemplo, una propuesta para mujeres sin usar esa etiqueta como destino geográfico |
| Imágenes | `coverAssetId`, `galleryAssetIds[]` | Portada y galería ordenada, con texto alternativo en el recurso o su uso. Una imagen general del destino no prueba un hotel incluido |
| Duración | `duration` | Duración exacta, mínima, a consultar o todavía sin confirmar |
| Fechas de viaje | `schedule` | Salidas fijas, períodos de temporada o fechas a consultar. Independientes de la vigencia de publicación |
| Precio | `pricing` | Importe exacto, desde, a consultar o sin confirmar. Moneda y base de cálculo explícitas cuando existe importe |
| Servicios | `services.transport`, `accommodation`, `meals`, `transfers`, `assistance`, `activities` | Cada servicio expresa estado y detalle; transporte puede agregar modalidad y alojamiento el nombre de la propiedad si está confirmado |
| Detalles adicionales | `additionalInclusions[]`, `additionalExclusions[]`, `itinerary[]`, `conditions` | Información opcional. Un itinerario usa tramos ordenados y puede cubrir varios días; no exige uno por cada día |
| Contacto | `contactPolicy` | `SITE_DEFAULT` o `ASSIGNED` con referencia a `WebSalesContact` |
| Publicación | `publication.startsAt`, `publication.endsAt` | Instantes opcionales para publicar o retirar una propuesta. Nunca sustituyen las fechas del viaje |

El nombre público del destino se conserva en la revisión para que un cambio en el catálogo auxiliar no reescriba una oferta publicada. `destinationId` facilita selección y trazabilidad; los cambios desde esa fuente se adoptan expresamente en una nueva revisión. Las colecciones referenciadas deben pertenecer a la misma agencia y estar disponibles públicamente. `regionSlugs` referencia colecciones `REGION`; `collectionSlugs` referencia colecciones `THEME`. El nombre público de una colección cambia mediante una acción explícita de publicación de esa colección.

Las imágenes y sus variantes se conservan mientras una versión publicada las utilice. Reemplazar una portada en un borrador no borra la portada vigente. La administración distinguirá recursos de trabajo de aquellos habilitados para uso público.

## Duración y fechas

`duration.mode` admite `EXACT`, `MINIMUM`, `ON_REQUEST` y `UNCONFIRMED`. Días y noches son enteros no negativos o valores pendientes. En los dos primeros modos se informa al menos un número positivo de días o noches. Si ambos están informados, días no puede ser menor que noches. Se admite una excursión de un día y cero noches. No se deduce automáticamente que días sea noches más uno.

`ON_REQUEST` es una decisión editorial visible; `UNCONFIRMED` es información pendiente del borrador. Una estadía mínima se muestra como tal y no se transforma en una duración fija.

`schedule` utiliza una de estas formas:

| Modo | Datos y reglas |
| --- | --- |
| `FIXED` | `departures[]` con identidad estable, `departureDate`, `returnDate` opcional, origen opcional y precio particular opcional. La vuelta no precede a la salida. Para ofrecerla debe existir una salida vigente |
| `SEASON` | `periods[]` con `from` y `to`, ambas con año. Se admite más de un período; el final no precede al inicio |
| `ON_REQUEST` | Fechas que se acuerdan con el vendedor; no se simulan fechas concretas |
| `UNCONFIRMED` | Ausencia de información durante la carga o importación; impide publicar hasta elegir una modalidad |

Fechas de viaje usan `YYYY-MM-DD`, evaluadas según la zona horaria del sitio. Fechas de guardado y publicación usan instantes UTC. Cuando existen ambos límites de publicación, el inicio precede al final. La vigencia se evalúa al leer contenido público, aunque una tarea programada no haya corrido. Las salidas o temporadas vencidas dejan de ofrecerse; el registro permanece disponible para revisar y reutilizar.

## Precio y condiciones

`pricing.mode` admite `EXACT`, `FROM`, `ON_REQUEST` y `UNCONFIRMED`.

- `EXACT` y `FROM` requieren `amount` decimal positivo, `currency` ISO, `basis` y las condiciones que explican la tarifa. `basis` admite `PER_PERSON`, `PER_GROUP` y `PER_SERVICE`. Para precio por persona se explicita la ocupación o condición aplicable.
- El contrato JSON transporta el importe como cadena decimal. La implementación actual conserva esa cadena en JSON validado; una persistencia relacional ampliada podrá utilizar Decimal. Los cálculos y comparaciones de importes no usan Float.
- `ON_REQUEST` no lleva importe ni moneda obligatorios. No se guarda cero para representar un precio pendiente.
- `UNCONFIRMED` conserva la ausencia durante la carga. Al publicar se elige un precio o se confirma expresamente la consulta de tarifa.
- La moneda procede del precio del paquete, sin inferirla de su región o categoría.

Una salida puede definir `pricingOverride` con el mismo contrato. En su ausencia hereda la tarifa general. Solo se calcula un mínimo entre tarifas vigentes con moneda, base y condiciones comparables; en los demás casos se muestran las condiciones por salida o una consulta de tarifa. No habrá conversión de moneda implícita.

## Servicios y datos que faltan

Cada servicio tiene `status`: `INCLUDED`, `EXCLUDED`, `ON_REQUEST` o `UNKNOWN`, más detalle opcional. `UNKNOWN` representa información ausente y nunca se presenta como servicio excluido o incluido.

Un icono de avión permite reconocer el modo de transporte, pero por sí solo no confirma que el pasaje esté incluido. Un campo de régimen indica un plan de comidas; tampoco prueba automáticamente su inclusión en la tarifa. Estas diferencias se conservan en las observaciones de Mupu.

La carga mostrará únicamente los detalles del servicio que el autor selecciona. Los servicios confirmados generan las listas de inclusiones y exclusiones; los que se consultan tienen una aclaración visible. Una lista vacía no equivale a que todo esté incluido.

## Guardado y publicación

`WebPackage.status` admite `DRAFT`, `PUBLISHED`, `PAUSED` y `ARCHIVED`. `hasUnpublishedChanges` se deriva de las revisiones de trabajo y publicada, en lugar de persistir otro estado equivalente.

| Operación | Resultado |
| --- | --- |
| Crear | Identidad nueva en `DRAFT`, sin versión pública |
| Guardar | Nueva revisión de trabajo; la revisión pública vigente permanece igual |
| Publicar | Validación y cambio atómico del puntero público, estado y rutas, usando revisión esperada |
| Pausar | Se conserva el contenido y se retira su oferta pública inmediatamente |
| Archivar | Se retira del catálogo activo y se mantiene para consulta y duplicación |
| Reactivar | Se vuelve a validar contenido, vigencia, imágenes y contacto antes de publicar |
| Duplicar | Nueva identidad, nuevo borrador, sin slug publicado ni historial público del original |

Guardar requiere un título y permite información incompleta. Publicar requiere:

1. Título, resumen y portada disponible para publicación de la misma agencia.
2. Geografía definida o elección explícita de destino a consultar. Una propuesta grupal puede usar esta segunda opción.
3. Duración, fechas y precio con modalidad elegida; ninguno conserva `UNCONFIRMED`.
4. Al menos una inclusión confirmada o una explicación explícita del alcance de la propuesta a medida.
5. Contacto comercial habilitado, o contacto general válido del sitio.
6. Fechas y períodos consistentes, vigencia válida y ausencia de colisiones de ruta.
7. Referencias y recursos autorizados para la misma agencia.

Los datos ampliados, como itinerario, galería o exclusiones detalladas, generan recomendaciones de calidad cuando faltan. No se obliga a completar servicios irrelevantes para la propuesta.

Un paquete es público solo si el sitio está publicado, el paquete está `PUBLISHED`, tiene una revisión pública válida y cumple las condiciones de vigencia. Un diseño restaurado no revive un paquete pausado ni una salida vencida. Pausar el sitio o paquete invalida sus respuestas públicas almacenadas; los plazos de caché respetan también el próximo límite de vigencia.

## Identidad y rutas

La clave interna y el contador por agencia se mantienen fuera de las URLs públicas. El identificador público estable se genera al crear la entidad. Los adaptadores privados validan siempre la agencia, incluso cuando reciben un identificador opaco.

El slug se reserva dentro del sitio al publicar y permanece estable cuando cambia el título. Un cambio explícito se publica junto con la redirección desde la ruta anterior. Los slugs archivados y los alias se consideran al detectar colisiones; no se reutilizan silenciosamente para otro paquete.

## Contacto con vendedores

El `User` actual no tiene un campo de WhatsApp. El contacto comercial será un dato explícito, con asociación opcional a un usuario de Ofistur. Vincularlo exige que el usuario pertenezca a la misma agencia.

El sitio tiene un contacto general. Cada paquete puede heredarlo o asignar otro. Si el contacto asignado deja de estar habilitado, la acción utiliza el general. Si tampoco está disponible, se muestra un canal alternativo configurado y se avisa en la administración; nunca se deriva a un contacto de otra agencia.

La consulta lleva nombre del paquete, URL canónica y salida elegida si la hay. Se genera una URL de WhatsApp con teléfono normalizado y texto codificado; la vista del editor no envía consultas. La primera versión no distribuye vendedores por turnos ni registra una venta a partir de un clic.

## Contrato con el editor y la web pública

La fuente `published-packages` resuelve recursos de la agencia del sitio. El diseño guarda qué fuente usar, filtros, orden, límite y la composición de sus tarjetas. Una plantilla dinámica resuelve el paquete del slug actual y alimenta la ficha.

Los contratos `PackageCardView` y `PackageDetailView` expondrán título, resumen, media aprobada, etiquetas calculadas de duración y precio, condiciones públicas y acción comercial. Los campos permitidos se declaran expresamente; nunca se devuelve un modelo Prisma completo al renderer.

La vista previa autenticada puede resolver una revisión de trabajo de la misma agencia mediante un contexto temporal. Ese contexto no se persiste en el diseño ni se acepta en las rutas públicas; el acceso público siempre resuelve la revisión publicada. Así se puede comprobar un paquete antes de publicarlo con el mismo renderer.

Las tarjetas repetidas combinan la identidad de su plantilla visual con la del recurso de ejecución. Seleccionar una pieza edita su composición común; cambiar el título del paquete abre la carga de contenido correspondiente. Los valores del paquete no se materializan como textos estáticos al guardar el diseño.

El catálogo público busca y filtra versiones publicadas. El orden por precio solo se ofrece cuando los importes son comparables. Un error al cargar datos, una búsqueda sin resultados y un catálogo todavía vacío tienen estados diferentes.

## Correspondencia con el sistema actual de Mupu

| Campo o comportamiento actual | Tratamiento propuesto |
| --- | --- |
| `title`, `description` | Título y descripción; el resumen se revisa o redacta sin inventar inclusiones |
| `img` | Origen para importar una portada; no es todavía un `WebMediaAsset` publicado |
| `destination`, `country`, `province`, `continent` | Proponer geografía y región con revisión. Una etiqueta de público como «Salida de Mujeres» no se convierte en un lugar |
| `travelTime` | Convertir solo expresiones reconocibles a duración exacta o mínima. Conservar el texto original como metadata si necesita revisión |
| `price`, `currency` | Parseo explícito; ante ausencia o ambigüedad usar `UNCONFIRMED` y borrador, sin moneda deducida de la categoría |
| `transport`, `hotel`, `regimen` | Separar modo, propiedad, plan y estado de inclusión; no asumir que un icono confirma una tarifa |
| `transfer`, `attendance`, `accommodation` | Importar la afirmación existente para revisión. El backoffice local inspeccionado inicializa estos valores en `true` al editar; confirmar contra la oferta antes de publicar |
| `excursions` | Detalle de actividades o itinerario a consultar según su contenido; no marcarlo automáticamente como incluido |
| `category` | Conservar código original y mapear a región, modalidad, colección o servicio. Asistencias y traslados requieren decidir su presentación antes de migrar |
| `keyWords` | Palabras de búsqueda complementarias; los campos estructurados alimentan la búsqueda por defecto |
| `expiresAt` | Vigencia para revisión; en el modelo local existe un índice TTL declarado. El nuevo sistema retira la publicación y conserva la entidad |
| URL con categoría e ID Mongo | Alias de migración hacia el slug canónico |

Fuentes locales: `mupuviajes/src/models/Travel.js`, `mupuviajes/src/components/TravelCard.jsx`, `mupuviajes/src/components/CardTravelDetail.jsx` y `mupu/mupu-back/src/app/travels/new/page.jsx`, relativos a la carpeta de proyectos `cobots`. El backoffice inspeccionado y la web tienen esquemas diferentes; su inspección no confirma qué formulario se utiliza hoy en producción ni qué índices existen en la base desplegada.

## Casos de aceptación

Los tres casos reales están en [los ejemplos de Mupu](examples/mupu-packages.json). Sus ausencias bloquean la publicación propuesta hasta que se revise el contenido; no se presentan como ofertas nuevas completas.

| Caso | Resultado requerido |
| --- | --- |
| Iguazú público | Conservar mínimo de tres noches, destino geográfico y servicios expresamente informados, sin inventar días, importe ni fechas |
| Tulum público | Conservar mínimo de cuatro noches y destino mexicano; ninguna regla de la región Caribe asigna una moneda |
| Mupu x Ellas público | Conservar mínimo de cinco noches, modalidad grupal y público descrito; no extraer destino o fechas actuales de una noticia de 2024 |
| Salida fija ilustrativa | Fechas completas, regreso válido y precio decimal con moneda y base. No representa una oferta observada de Mupu |
| Temporada ilustrativa | Ventana con año y vigencia de publicación independiente; al vencer deja de ofrecerse sin perder el registro |
| Cambio de un paquete publicado | Guardar un precio nuevo no modifica el público hasta publicar la revisión |
| Contacto deshabilitado | Respaldo dentro de la agencia; sin contacto válido no se genera una acción de WhatsApp rota |
| Datos o imágenes de otra agencia | Rechazo del guardado o publicación que intenta incorporarlos |

Quedan por validar comercialmente con Mupu las condiciones de cada tarifa, la fuente vigente de sus cargas y la política de revisión antes de publicar. El contrato admite esos datos sin imponerlos sobre las fichas actuales.
