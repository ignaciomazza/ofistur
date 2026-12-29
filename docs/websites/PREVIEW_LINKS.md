# Enlaces de vista previa

En **Mi web → Vista previa → Compartir**, un gerente o desarrollador puede
copiar el enlace activo de su agencia, quitarle el vencimiento o desactivarlo.
Quien tenga el enlace completo puede ver los últimos borradores guardados al
recargar. Desactivarlo elimina el registro y corta el acceso en la próxima
solicitud, incluso si el invitado ya abrió la web.

## Copia y migración

- La migración `20261229215600_website_preview_copy` agrega una columna opcional
  a `WebsitePreviewLink`. En producción, el pool `ofistur-app` y la conexión
  directa de migraciones deben apuntar a `defaultdb`. Verificá la coincidencia
  con `npm run db:check-alignment`.
- El servidor valida el acceso con `token_hash`. Para volver a copiar el enlace
  guarda `token_encrypted` con cifrado autenticado y una clave derivada por
  agencia y enlace. Puede configurarse `WEBSITE_PREVIEW_SECRET` en el servidor.
  Si se omite, se usa `JWT_SECRET` como material de derivación.
- Para un enlace anterior a la migración o después de rotar el secreto, abrí
  el enlace original completo una vez. Al validar el fragmento, el servidor
  guarda la copia cifrada sin cambiar la dirección ni su vigencia. La URL que
  queda en el navegador después de entrar no incluye el fragmento.
- La consulta de estado devuelve solo el identificador y el vencimiento.
  La acción de copiar vuelve a comprobar los permisos y la vigencia del enlace.
  Evitá registrar enlaces completos, cuerpos de intercambio y cookies.
