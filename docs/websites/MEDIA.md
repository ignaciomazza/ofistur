# Fotos propias del generador

El selector consulta `GET /api/websites/media` y habilita la carga según
`upload.enabled`. La API calcula ese valor a partir de la configuración del
servidor sin contactar el almacenamiento. Los permisos, la cuota y el resultado
de cada carga se comprueban al usar el editor.

## Almacenamiento privado

Configurá estas variables del lado del servidor para usar el adaptador de Spaces
fuera del laboratorio.

| Variable | Valor |
| --- | --- |
| `OFISTUR_WEBSITES_MEDIA_BUCKET` | Bucket de imágenes opcional para el piloto de producción. Un valor explícito tiene prioridad. Un valor vacío deshabilita el almacenamiento. |
| `SPACES_ACCESS_KEY` | Clave de acceso de Spaces. Se acepta también el nombre histórico `SPACES_ACCES_KEY` cuando la variable principal está ausente. |
| `SPACES_SECRET_KEY` | Secreto de Spaces. |
| `SPACES_ENDPOINT` | Origen del servicio S3, por defecto `https://nyc3.digitaloceanspaces.com`. Se admite HTTP para loopback en pruebas con un servicio simulado. |
| `SPACES_REGION` | Región de firma, por defecto `us-east-1`, como en los adjuntos de Ofistur. |

Si la variable no está definida, solo el piloto activo en producción de Ofistur
reutiliza el bucket de logos (`SPACES_BUCKET`, por defecto `mupuviajes`).
Los logos públicos quedan en `agencies/<agencia>/logo-…`. Las imágenes del
sitio se escriben con ACL `private` y requieren lectura y escritura del servidor
en `website-media/v1/`. Evitá políticas de lectura pública sobre ese prefijo y
comprobá que el listado y las descargas anónimas estén bloqueados. No se usa
`SPACES_FILES_BUCKET` como alternativa. Las fotos se guardan con
la clave `website-media/v1/<agencia>/<sitio>/<sha256-del-webp>.webp`.

El editor lee los bytes mediante la ruta autenticada con control de agencia y
sitio. La ruta pública comprueba, en cada solicitud, que una revisión publicada
de página o de un paquete visible referencia la foto. Ambas rutas sirven los
bytes por Ofistur y conservan sus controles de caché.

Se mantienen PNG, JPG y WEBP de hasta 8 MiB, la normalización a WebP, lotes de
hasta 10 imágenes y la cuota de 200 imágenes o 200 MiB por sitio. Se deduplica
por el hash de los bytes normalizados dentro de cada sitio. Volver a subir el
mismo contenido reutiliza el registro y repone el objeto si faltaba.

Un fallo de escritura revierte el alta en la base. Si no se confirma una escritura
o el commit, puede quedar un objeto privado sin registro. Un reintento usa la
misma clave. Si se desactiva la configuración de Spaces, las fotos de ese destino
quedan inaccesibles hasta restaurarla. Conservá el mismo bucket para los
registros existentes.

## Laboratorio local

`OFISTUR_WEBSITES_LOCAL_BUILD=1` reserva la selección para el laboratorio.
Con su base local autorizada, usa `.local/website-media/uploads/`. Con una
configuración de base que no pasa el control local, la carga queda
deshabilitada. En ambos casos el adaptador de Spaces queda fuera de uso,
aunque sus variables estén presentes. Los archivos del laboratorio conservan sus
claves y permanecen en disco.

## Verificación sin provisionamiento

Ejecutá este comando desde la raíz con las dependencias del proyecto instaladas.

```sh
npm test -- tests/websitesMediaApi.test.ts tests/websitesMediaService.test.ts tests/websitesImageUpload.test.ts tests/websitesPublicRead.test.ts
```

La prueba de API pasa por el SDK de S3 con un transporte en memoria, un endpoint
`.invalid`, credenciales ficticias y la base simulada. Cubre la señal del editor,
la escritura privada, deduplicación, aislamiento del laboratorio, lectura de
páginas y paquetes publicados y fallos de almacenamiento.
