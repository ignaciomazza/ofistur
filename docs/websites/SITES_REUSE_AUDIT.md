# Reutilización de Sites de Cobots en Ofistur

La reutilización comenzará por identidad, historial y utilidades puras. Los contratos de layout, la representación visual y la edición se adaptarán por capacidad. El catálogo turístico y la conexión con Ofistur tendrán contratos propios.

## Fuentes y alcance

Se inspeccionó el árbol de trabajo de `cobots-studio`, con HEAD `854cc69cbf93be2e6879b6d31e44266d71a31cab`, el 29 de octubre de 2026. Las rutas de esta sección son relativas a ese repositorio. La clasificación combina lectura de implementaciones y análisis de imports estáticos con el compilador TypeScript. Distingue dependencias de ejecución de imports utilizados únicamente como tipos; no certifica todavía un port funcional.

Las reglas de referencia son `docs/system-direction/sites-architecture-constitution.md` y `docs/system-direction/sites-universal-section-recipes.md`. Algunas notas de bloques antiguos describen restricciones superadas; las capacidades actuales se deben contrastar con el código y sus pruebas.

## Diferencias de entorno

Los valores son los declarados en los respectivos `package.json`, no versiones verificadas de todos los paquetes instalados.

| Componente | Cobots | Ofistur | Consecuencia |
| --- | --- | --- | --- |
| Next | 16.2.12 | ^15.5.9 | Revisar componentes, rutas y APIs del framework al trasladar código |
| React | 19.2.4 | ^18.2.0 | Adaptar componentes y hooks a React 18 |
| Zod | ^4.3.5 | ^3.25.7 | Reexpresar el contrato necesario con Zod 3 y verificar refinamientos y errores |
| Tailwind | ^4 | ^3.4.1 | Revisar tokens, estilos y utilidades; no asumir paridad visual |
| Prisma Client | ^6.19.1 | ^5.22.0 | Persistencia y transacciones propias de Ofistur |
| Framer Motion | ^12.25.0 | ^11.11.17 | Revisar las interacciones que realmente entren en el alcance |

No se propone actualizar todo Ofistur para importar Sites. La adaptación debe funcionar con el entorno del proyecto.

## Módulos candidatos

Todas las rutas de la tabla existen en el código inspeccionado. «Adaptación pequeña» significa que la lógica está aislada; sus tipos, políticas y pruebas igualmente deben verificarse en Ofistur.

| Capacidad y archivo de origen | Clasificación | Dependencias observadas y decisión |
| --- | --- | --- |
| Identidad y capabilities en `src/lib/sites/core-contracts.ts` | Adaptación pequeña | Sin imports de ejecución ni de tipos. Reutilizar identidad estable, separación de tipo y rol, y declaración de capacidades. Las superficies de edición son una decisión de producto de Ofistur |
| Historial en `src/lib/sites/editor-history.ts` | Adaptación pequeña | Importa únicamente el tipo de documento de Sites. Generalizar su límite de tipo al documento de Ofistur y conservar undo, redo y agrupación de cambios |
| Colores en `src/lib/sites/color-literal.ts` | Adaptación pequeña | Sin imports. Reutilizar validación, normalización y conversión de colores |
| JSON estructurado en `src/lib/sites/json-ld.ts` | Adaptación pequeña | Sin imports. Conservar el escape al serializar datos para un script de JSON-LD |
| Dimensiones en `src/lib/sites/dimensions.ts` | Adaptar tipos y políticas | Sin imports de ejecución, pero ligado a tipos de Sites y a límites concretos. Mantener una autoridad para unidades y restricciones |
| Responsive en `src/lib/sites/responsive.ts` | Adaptar tipos y políticas | Sin imports de ejecución; depende del documento y LayoutBox. Reutilizar precedencia e identificación del origen de un valor, verificando los cortes de pantalla en el renderer |
| Contenedores en `src/lib/sites/container-contract.ts` | Adaptar tipos y políticas | Imports de tipos de documento y zonas. Las capacidades son útiles; regiones y comportamientos admitidos requieren ajuste |
| Tipos en `src/lib/sites/core/types.ts` | Extraer subconjunto | Tiene imports de tipos del catálogo de Cobots. Incluye contratos comerciales y de presentación más amplios que la primera versión de Ofistur |
| Esquema en `src/lib/sites/core/schema.ts` | Adaptación importante | Depende de Zod y de rutas, acciones, hero, formularios, slots, tipografía, normalización y semántica. Su ubicación en `core` no lo vuelve autónomo |
| Comandos en `src/lib/sites/editor-commands.ts` | Adaptación importante | Invoca resolución, inserción, movimientos entre padres, preflight, semántica y plan de inicio. Reutilizar la estructura de comando, resultado y rechazo, con operaciones de Ofistur |
| Selección en `src/lib/sites/editor-selection.ts` | Adaptación importante | Conoce hero, footer, zonas y slots concretos. Conservar selección lógica por identidad; limitar referencias al documento nuevo |
| Árbol en `src/lib/sites/editor-tree.ts` | Adaptación importante | Proyecta navbar, hero, productos, catálogo y regiones propias. El árbol nuevo debe derivarse del mismo documento y orden que usa el renderer |
| Recetas en `src/lib/sites/section-recipes.ts` | Adaptar composiciones | Incluye textos, imágenes, layout y una dependencia de formularios. Reutilizar el patrón de inserción y crear contenido e identidades propias para Ofistur |
| Fuente de productos en `src/lib/sites/product-source.ts` | Reutilizar patrón | El registry acepta la fuente concreta `storefront-products`. Crear un adaptador para paquetes publicados, conservando la separación entre origen y presentación |
| Presentación en `src/lib/sites/product-presentation.ts` | Reemplazar dominio | Incluye formato ARS, stock, precio positivo y reglas de disponibilidad comercial. Un paquete a consultar o con otra moneda no puede heredar esas reglas |
| Imagen en `src/components/sites/site-image.tsx` | Adaptar componente | Usa tipos de media del catálogo y espera variantes generadas al subir. Acordar primero el contrato de media y la generación de tamaños en Ofistur |
| Hijos de contenedor en `src/components/sites/site-container-children.tsx` | Adaptación importante | Depende del orden de zonas, del renderer de elementos y de etiquetas del árbol. Separar el contrato de hijos y callbacks del entorno de Cobots |
| Guardado en `src/lib/sites/editor-save.ts` | Reutilizar patrón | Depende del esquema y de mensajes del storefront. Mantener `expectedRevision`, errores claros y separación de guardar y publicar |
| SEO en `src/lib/sites/seo.ts` | Implementación de Ofistur | Consulta Prisma y utiliza estructuración y URLs de Cobots. Crear consultas y proyecciones públicas propias |
| Editor en `src/app/(app)/app/sites/diseno/sites-design-editor.tsx` | Referencia de experiencia | El archivo supera las 27000 líneas e integra muchas capacidades, rutas y paneles. Construir un shell de Ofistur que orqueste componentes pequeños y comandos compartidos |

## Contratos que se conservan

1. Identidad estable por instancia, independiente del tipo y del rol visual.
2. Una representación del documento para editor, vista previa y público; el editor agrega selección y controles.
3. Una sola autoridad para cada intención de contenido, layout y apariencia, con precedencia explícita.
4. Operaciones serializables con resultado de éxito, cambio nulo o rechazo. Un rechazo conserva el documento y el historial.
5. Referencias a recursos externos separadas de su presentación. Un precio pertenece al paquete; su tamaño o color pertenece al diseño.
6. Plantillas que insertan composiciones ordinarias con IDs nuevos. El contenido de navbar, portada, tarjetas y pie debe seguir siendo direccionable por el editor.
7. Documento versionado y validación semántica: IDs únicos, árbol válido, referencias disponibles y rutas sin colisiones.
8. Diferencia entre deshacer durante una sesión, guardar una revisión y restaurar una versión publicada.

El autor podrá crear contenedores vacíos y composiciones propias. Las capacidades disponibles se mostrarán gradualmente en la interfaz, sin convertir las plantillas en bloques cerrados.

## Código que queda fuera de la primera adaptación

Carrito, checkout, pagos, stock, seguimiento de pedidos, suscripciones comerciales, credenciales y consultas de organizaciones de Cobots, integraciones de medición y compatibilidad con diseños antiguos de sus clientes. Los formularios comerciales de Cobots tampoco se conectan al modelo `Lead` de Ofistur: ese modelo representa consultas de agencias interesadas en el sistema.

Sliders, carruseles, movimiento avanzado y campos de contacto con envío tendrán entregas específicas. El campo de búsqueda y su acción se incorporarán con el comportamiento de búsqueda del catálogo.

## Incorporación al repositorio

El primer traslado será un subconjunto local con origen y revisión registrados. No habrá imports ni symlinks que obliguen a desplegar con el repositorio hermano presente. Una librería compartida entre productos se evaluará después de probar las fronteras en ambos dominios.

La estructura prevista respeta las capas de Ofistur:

| Destino previsto | Responsabilidad |
| --- | --- |
| `src/types/websites` | Contratos compartidos y proyecciones públicas |
| `src/lib/websites` | Documento, elementos, comandos, historial y resolución visual sin consultas de negocio |
| `src/services/websites` | Publicación, revisiones, media y consultas por agencia |
| `src/services/web-packages` | Carga, validación y lectura pública de paquetes |
| `src/components/websites` | Renderer y controles de edición |
| `src/app` y `src/pages/api` | Composición de pantallas y adaptadores HTTP |

## Verificación durante la adaptación

Las pruebas de referencia incluyen `tests/site-editor-commands.test.ts`, `site-editor-selection.test.ts`, `site-editor-tree.test.ts`, `site-responsive-authority.test.ts`, `site-section-recipes.test.ts`, `site-image-presentation.test.ts` y `site-json-ld-security.test.ts`.

Se trasladarán las pruebas que verifiquen contratos vigentes en el subconjunto incorporado. Las pruebas de Ofistur deben cubrir edición y recarga, undo y redo, movimientos con identidad conservada, duplicación con IDs nuevos, publicación atómica, conflictos de revisión y aislamiento entre agencias. Las comprobaciones de navegador compararán editor, vista previa y público con paquetes reales de Mupu. Ninguna de esas pruebas se considera superada por esta inspección estática.
