# Fase 5 — Operación, publicación y recuperación

## Hosting y promoción

Propuesta inicial: Next.js en Vercel y NestJS en Railway, con MariaDB en red privada y almacenamiento persistente para PDFs, sellos e imágenes cuando corresponda. Crear entornos separados para pruebas y producción. La API requiere Node 22, compilación, las dependencias de Chromium para Playwright y `npm run start:deploy` como entrada. Lanzar inicialmente una sola réplica para que migraciones, almacenamiento local y límites por proceso tengan un único responsable. Separar credenciales por ambiente y mantener acceso de base fuera de Internet.

1. Usar `dev` para integración y `main` para versiones aprobadas. Los workflows CI comprueban PR y ramas locales publicadas. Una vez autorizada la configuración remota, exigir que CI pase antes de fusionar.
2. Configurar despliegue manual o promoción manual. Mantener deshabilitada la publicación automática inicial en ambos proveedores. Antes de promover, revisar compatibilidad entre contratos, ejecutar la migración de ensayo en una base aislada y confirmar una copia recuperable.
3. Configurar DNS para los dominios aprobados de la interfaz y la API. Usar certificados TLS administrados por cada proveedor. Confirmar HTTPS, validez de la cadena, renovación administrada y redirección de HTTP. CORS debe incluir solo el origen HTTPS de la interfaz.
4. Guardar los valores sensibles en el gestor del proveedor. Configurar `NEXT_PUBLIC_API_URL` con el origen público de la API, y `PDF_RENDER_BASE_URL` con el frontend alcanzable desde el backend. Compartir `PDF_RENDER_SECRET` únicamente entre procesos del servidor. Autorizar solo la cadena real de proxies en `TRUSTED_PROXY_CIDRS`. Tras el primer arranque, retirar `ADMIN_NAME`, `ADMIN_EMAIL` y `ADMIN_PASSWORD`.
5. En Railway configurar `/health/ready` para dar paso al servicio, verificar `/health/live`, ejecutar las comprobaciones de sesión, ámbito y emisión con datos sintéticos en staging. El rollback de la aplicación exige compatibilidad del esquema. Si se requiere recuperar datos usar el protocolo independiente de restauración.

Referencias de operación: [Railway Healthchecks](https://docs.railway.com/deployments/healthchecks), [dominios de Vercel](https://vercel.com/docs/domains/working-with-domains/deploying-and-redirecting), [promoción de Vercel](https://vercel.com/docs/deployments/promoting-a-deployment).

## Disponibilidad y errores

- `availability.yml` ejecuta la sonda HTTPS cada 15 minutos desde la rama predeterminada cuando `AVAILABILITY_MONITOR_ENABLED=true` y los dos orígenes de variables están definidos. Comprueba readiness y la página de acceso. Un fallo persistente falla el workflow, con notificaciones de GitHub habilitadas para el equipo responsable. La programación de GitHub puede retrasarse. La sonda verifica el HTML público y las dependencias del endpoint de salud.
- Enviar JSON de Pino desde Railway a Loki con `job="sterinova-backend"` y journal del respaldo con `job="sterinova-backup"`. En la API, proyectar solo `res.statusCode`, nivel y correlación antes de almacenar. Una URL de validación puede contener un token en su ruta. Cargar las reglas de `ops/monitoring/sterinova.rules.yml` en Loki Ruler y conectar Alertmanager a un destino operativo antes de habilitar el entorno. Las reglas alertan por cinco respuestas HTTP 5xx en cinco minutos sostenidas dos minutos, fallo de respaldo o 26 horas sin mensaje de éxito. Separar ambientes mediante instancias o etiquetas de supervisión distintas.
- Triage de indisponibilidad: comparar API y frontend. Si falla readiness, revisar la señal de base, almacenamiento o render y correlacionar por `x-correlation-id`; si solo falla frontend, revisar DNS, TLS y release. Ante un respaldo ausente, verificar la última copia remota y el estado del timer. Probar los destinos de alertas con incidentes sintéticos en staging antes de activarlos. Evitar cuerpos, credenciales, documentos y tokens en el colector.

## Respaldo diario y recuperación

Instalar también `sterinova-backup-failure.service`. Incluir el journal de ambas unidades (`sterinova-backup.service` y `sterinova-backup-failure.service`) con `job="sterinova-backup"`. Si systemd marca el respaldo como fallido, incluso por error de arranque o timeout, la segunda unidad emite `STERINOVA_BACKUP_UNIT_FAILED`. Loki evalúa esta señal cada minuto, sin esperar la alerta de 26 horas. Validar en staging el recorrido hasta Alertmanager con un fallo de arranque y un timeout simulados.

Ejecutar el timer a las 02:00 de Bogotá desde un trabajador Linux privado con acceso a MariaDB y al destino de objetos. Instalar Node 22, cliente MariaDB compatible, age y AWS CLI. Provisionar cuenta de servicio, permisos de lectura necesarios para tabla, vistas, triggers, rutinas y eventos, y TLS verificado si la conexión cruza una red. Configurar en `/etc/sterinova/backup.env`:

| Variable | Contenido |
|---|---|
| `BACKUP_DB_NAME` | Un esquema autorizado |
| `BACKUP_DB_DEFAULTS_FILE` | Ruta absoluta al archivo MariaDB client, solo legible por el ejecutor |
| `BACKUP_AGE_RECIPIENT_FILE` | Ruta absoluta a receptores públicos age |
| `BACKUP_S3_PREFIX` | Prefijo S3 dedicado con política restringida |
| `BACKUP_WORK_DIR` | Directorio privado, definido por el servicio |

Usar identidad de carga sin claves en el repositorio y sin permisos de borrado. Custodiar la clave de descifrado por separado. Habilitar versión e inmutabilidad del destino y retención inicial propuesta de 30 copias diarias. El script usa dump consistente para tablas transaccionales, gzip y cifrado autenticado age antes de publicar. Evitar DDL concurrente durante el dump. Respaldar PDFs, sellos e imágenes por separado al mismo punto operativo. Validar también que los definidores de rutinas y triggers existan y sean apropiados en el ambiente de recuperación.

1. Seleccionar la última copia anterior al incidente y anotar su versión, el commit compatible y la hora de respaldo. Mantener producción aislada.
2. Descargar el objeto en un host privado. Descifrar y descomprimir mediante `age -d` y `gzip -d`. Verificar sus códigos de salida antes de restaurar. Usar permisos 0600 y almacenamiento cifrado para cualquier SQL temporal.
3. Importar a una base **nueva y aislada** con el cliente MariaDB y un archivo de opciones privado. Verificar tablas, conteos, migraciones, integridad de ámbito y rutinas/triggers. Recuperar los archivos correspondientes y verificar la apertura de PDFs, hash, sesión y acceso autorizado con una aplicación de prueba.
4. Medir tiempo de recuperación y comprobar el punto recuperado. Objetivos propuestos para validar: RPO de 24 horas y RTO de 4 horas. Aprobar el cambio de conexión únicamente con evidencia y autorización del responsable. Ensayar mensualmente y revisar alertas y copia más reciente.

Las configuraciones se entregan para revisión local. La activación de CI remota, alertas, trabajador, DNS y TLS, y el primer ensayo de restauración de nube requieren el entorno aprobado.
