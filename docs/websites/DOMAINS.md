# Dominio propio

En **Mi web → Dominio propio**, un gerente o desarrollador puede asociar un nombre al sitio de su agencia. El administrativo conserva el acceso de edición y gestión de paquetes. Se mantiene el contrato vigente de planes de Ofistur, que no define un nivel para este módulo.

1. Creá el sitio y guardá un nombre de dominio, como `viajes.tuagencia.com`.
2. Agregá el TXT que muestra Ofistur en el proveedor que administra el DNS. El nombre completo es `_ofistur-web.<dominio>` y el valor se genera para ese sitio. Algunos proveedores solicitan el nombre relativo a la zona.
3. Elegí **Verificar pertenencia**. Si el TXT falta o es distinto, el dominio queda pendiente. Una falla temporal de DNS permite reintentar y conserva la verificación anterior. Si el TXT desaparece o cambia, una nueva comprobación retira la asociación pública. Conviene conservar el registro mientras se use el dominio.
4. Publicá el diseño desde el editor y publicá los paquetes que quieras mostrar. Cuando el DNS y HTTPS del hosting estén listos, **Abrir dominio público** abre la web de la agencia. Cada paquete y medio responde según su estado de publicación. El enlace de Ofistur `/w/<id>` sigue disponible mientras el sitio esté publicado.

Solo un sitio puede tener un nombre verificado a la vez. Para transferirlo, quitá la asociación anterior y usá el TXT nuevo. Cambiar el nombre quita la asociación anterior de inmediato. Retirar la publicación oculta ambas URLs y conserva la verificación del dominio. La verificación se inicia desde el panel.

## Configuración del operador

- Aplicar las migraciones de sitios, paquetes y dominios que falten y regenerar Prisma en el entorno elegido. Las migraciones de paquetes y dominios son aditivas. [Guía de migraciones](../DATABASE_RUNTIME_MIGRATIONS.md)
- Configurar `WEBSITES_BACKOFFICE_HOSTS` con todos los nombres del backoffice y sus alias, separados por comas, sin protocolo ni ruta. La lista también reserva esos nombres para el backoffice. Con la variable vacía, los dominios de agencia quedan deshabilitados.
- En el hosting o proxy TLS, dar de alta cada dominio aprobado y dirigirlo al mismo servicio Next.js, preservando el `Host` recibido. Informar a la agencia el registro de destino que indique ese hosting. El TXT de Ofistur acredita la pertenencia para la aplicación. La emisión y renovación de HTTPS, y cualquier validación adicional del hosting, corresponden al operador.
- Evitar cachés compartidas entre nombres y conservar `Cache-Control: no-store` en las rutas públicas dinámicas y en los medios. Mantener las cookies de sesión limitadas al host del backoffice. En el dominio de agencia, `/api/`, `/_next/` y `/.well-known/` son espacios reservados para el servicio, sus recursos estáticos y la infraestructura.
- Configurar el almacenamiento de fotos propias cuando se habiliten las cargas en un entorno compartido. [Almacenamiento de imágenes](MEDIA.md)

El checkout contiene una referencia genérica a Vercel y configuración para servicios de almacenamiento y PostgreSQL. La recepción de dominios de agencia usa una interfaz de hosting independiente del proveedor. El operador debe confirmar el hosting del proyecto, sus destinos DNS y su procedimiento TLS. Ofistur todavía no automatiza el alta en el hosting, la renovación de certificados ni los chequeos periódicos del TXT. Los dominios de agencia verificados en HTTPS emiten su URL canónica por página o ficha. `/w` y los dominios del laboratorio se sirven con `noindex`.

## Prueba local

Con PostgreSQL escuchando en `127.0.0.1:5432`, ejecutar `npm run dev:websites -- --isolated` y abrir `http://127.0.0.1:3108/websites`. Usá la cuenta ficticia que imprime el comando. Este modo usa `ofistur_websites_test_local` y `.local/website-media-isolated`. Para preparar solo la base, agregá `--setup-only`. Las pruebas de persistencia se ejecutan con `npm run test:websites:local`.

El laboratorio acepta nombres `.test`. Para comprobar la verificación positiva, iniciar un DNS de prueba en loopback con el TXT que se genera y pasar `--dns-port=<puerto>` al comando. Con `curl --resolve viajes.test:3108:127.0.0.1 http://viajes.test:3108/` se comprueba el nombre sin editar DNS ni el archivo de hosts. Un navegador de prueba puede usar una regla de resolución equivalente. Los borradores del worktree de origen y del laboratorio principal siguen en sus bases respectivas.
