# Generador de webs de Ofistur con Mupu como primer caso

El checkout principal integra el editor avanzado, los paquetes, el catálogo y la administración de dominios de agencia.

El módulo permite que una agencia publique su presentación y sus propuestas de viaje, y derive las consultas a un vendedor. Mupu será el primer sitio construido y mantenido con el mismo generador que utilizarán las demás agencias. La carga de paquetes será una tarea independiente de la edición del diseño.

## Piloto en producción

El piloto habilita **Mi web** para Mupu Viajes (`id_agency: 1`) en el despliegue de producción de Vercel que proviene de `main` de `ignaciomazza/ofistur` en GitHub y pertenece al proyecto con dominio `ofistur.com` o `www.ofistur.com`. El servidor usa la agencia actual del usuario y los permisos de edición y publicación vigentes. La activación acompaña el despliegue de GitHub. [Variables de sistema de Vercel](https://vercel.com/docs/environment-variables/system-environment-variables)

Para cerrar el piloto desde GitHub, cambiá `PRODUCTION_PILOT.enabled` a `false` en `src/services/websites/pilot.ts` y desplegá el cambio. Un valor explícito de `OFISTUR_WEBSITES_PILOT_AGENCY_ID` diferente de `1` también cierra el piloto. Las vistas previas de Vercel quedan cerradas. El laboratorio `npm run dev:websites` y las pruebas locales conservan sus agencias ficticias. En esos entornos la variable puede seleccionar una sola agencia para verificar el aislamiento.

## Decisiones de la primera etapa

- Un sitio por agencia en la primera versión, con páginas, identidad visual y contactos propios.
- Los paquetes comerciales pertenecen a la agencia y pueden existir antes de una reserva o grupal operativo.
- Las plantillas de página, sección, tarjeta y ficha se componen de los mismos elementos editables. Cada inserción crea una composición independiente.
- El diseño guarda referencias a los datos de paquetes; el catálogo y las fichas resuelven las versiones publicadas de esos datos.
- Editor, vista previa y web pública comparten el mismo renderer, que es el componente encargado de representar el documento.
- Guardar un borrador y publicar son acciones distintas, tanto para el diseño como para los paquetes. Restaurar un diseño conserva los precios y estados vigentes de los paquetes.
- La consulta inicial utiliza WhatsApp con contexto del paquete y un contacto general de respaldo. Un clic no acredita una conversación ni crea automáticamente un cliente.
- La agencia acredita su dominio por DNS. El operador configura el destino y HTTPS. Meta, Analytics, pagos y compras quedan para etapas posteriores.

## Entregables

| Archivo                                                | Contenido                                                                                    |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| [Reutilización de Sites](SITES_REUSE_AUDIT.md)         | Módulos concretos, dependencias, diferencias de versiones y secuencia de adaptación          |
| [Modelo de paquetes](PACKAGE_MODEL.md)                 | Entidades, campos, publicación, precios, fechas, contactos y migración                       |
| [Estructura de Mupu](MUPU_SITE_STRUCTURE.md)           | Páginas, secciones, datos conectados, navegación y recorrido de consulta                     |
| [Casos públicos de Mupu](examples/mupu-packages.json)  | Tres fichas reales observadas y su correspondencia con el modelo propuesto                   |
| [Implementación de la base](IMPLEMENTATION_STAGE_2.md) | Módulo implementado, permisos, revisiones, renderer compartido, biblioteca inicial y pruebas |
| [Dominio propio](DOMAINS.md)                         | Verificación TXT, configuración del operador y prueba local                                  |
| [Almacenamiento de imágenes](MEDIA.md)               | Cargas propias, biblioteca y acceso público                                                  |

## Lo que cambia al contrastar la web actual

Las fichas de [Iguazú](https://mupuviajes.com/viaje/AR-A/67afb3a9ba5b951c7ac40bdd), [Tulum](https://mupuviajes.com/viaje/CA/67afb3a9ba5b951c7ac40be6) y [Mupu x Ellas](https://mupuviajes.com/viaje/GR/67afb3a9ba5b951c7ac40bec), revisadas en el navegador el 29 de octubre de 2026, presentan estadías mínimas. Sus fichas no muestran importes ni fechas concretas. El modelo admite estas propuestas y también viajes con salidas fijas o por temporada.

Las ausencias se conservan como información pendiente en los ejemplos de importación. El autor debe elegir expresamente si el precio o las fechas se consultan con el vendedor. La categoría de una propuesta tampoco determina su moneda ni sus inclusiones.

El menú comercial actual mezcla regiones, modalidades y servicios. El nuevo catálogo distinguirá destinos o regiones, modalidad grupal y servicios complementarios. Las categorías existentes se conservan como referencias de migración para resolver sus enlaces.

## Base de Ofistur que se aprovechará

La implementación seguirá [la arquitectura del repositorio](../ARCHITECTURE.md): pantallas en `src/app`, componentes por dominio en `src/components`, API en `src/pages/api`, servicios de negocio en `src/services`, contratos compartidos en `src/types` y núcleo del editor en `src/lib`.

Se aprovecharán autenticación, pertenencia a agencia, contadores, identificadores públicos y la infraestructura de almacenamiento. Los archivos actuales están orientados a adjuntos privados de reservas, pasajeros y servicios; las imágenes públicas necesitan un contrato propio de publicación y conservación. No se publicarán esos adjuntos privados mediante el catálogo.

Los tipos de identificador público deberán ampliarse para las nuevas entidades. Las rutas privadas usarán identificadores opacos; las rutas públicas de paquetes usarán un slug estable dentro del sitio.

## Secuencia para la segunda etapa

1. Incorporar `Website`, sus revisiones y el contrato de imágenes públicas, con permisos por agencia.
2. Adaptar identidad de elementos, historial y utilidades independientes de Sites, registrando su origen y pruebas asociadas.
3. Definir el documento inicial y su validación con las versiones de librerías actuales de Ofistur.
4. Representar una composición mínima con Container, Text, Image y Action en editor, vista previa y público.
5. Verificar guardado, revisión esperada, publicación y recarga, además del aislamiento entre dos agencias de prueba.
6. Incorporar `WebPackage` y sus revisiones para desarrollar la carga guiada y conectarla con la composición de Mupu.

La segunda etapa comienza con un documento pequeño y válido. Las capacidades adicionales se suman al mismo núcleo y al mismo sistema de operaciones e historial.

## Validación pendiente con Mupu

La definición cubre tres propuestas públicas reales y escenarios adicionales de fechas y precios descritos en el modelo. Antes de migrar contenido se confirmarán los contactos comerciales vigentes, la política de publicación y la información faltante de cada oferta. Las menciones históricas de viajes en la página institucional no prueban disponibilidad actual.

La prueba de uso con personal de Mupu corresponde a la etapa de carga: crear una propuesta, completar sus condiciones, previsualizarla, publicarla, corregirla y recibir una consulta contextualizada. La primera etapa no cambia la base de datos, los permisos existentes ni las webs publicadas.
