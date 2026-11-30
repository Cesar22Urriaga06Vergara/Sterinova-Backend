# Arquitectura actual de Sterinova

Esta referencia describe el código local y los límites entre aplicaciones. Las reglas aprobadas viven en [Requisitos y reglas](REQUISITOS_Y_REGLAS.md). El [inventario de Fase 0](FASE_0.md) documenta el estado de los proyectos y sus verificaciones.

## ERP y MES

- Backend en NestJS 12 y TypeScript, con TypeORM y el controlador mysql2 para MariaDB/MySQL. `src/app.module.ts` registra autenticación, usuarios, RBAC, clientes, productos, cotizaciones, Logística, Planta, Calidad, Certificados, formatos, PDF y auditoría.
- Frontend en Next.js 16 y React 19 con rutas App Router. Las vistas de Logística, Planta y Calidad consumen la API y están bajo `src/app/(erp)`.
- Logística expone recepción, entrega y cierre del acta. La orden conecta el expediente con sus materiales. Calidad llama a la emisión de certificados desde la aprobación del ciclo. El certificado guarda datos de emisión, hash y versión del renderizador, con capacidad de regeneración.
- Las plantillas documentales locales y el renderizador del ERP existen en código separado. La paridad visual y funcional requiere pruebas con documentos de referencia.
- El documento de arquitectura aportado describe Nuxt/Vue y NestJS 11 como parte de una propuesta. Los manifiestos locales determinan el stack vigente. La revisión de Fase 0 cubre el workspace local.

## Aplicaciones independientes

Actas y Certificados son aplicaciones Python/Flask de escritorio para Windows. Sus plantillas, flujos y registros son referencias para comparar con los módulos del ERP. La aplicación de escritorio `nomina` es la única referencia funcional oficial de Nómina. La aplicación web/móvil `app` y el prototipo `nomina web` quedan fuera del alcance como referencia, base de implementación o reparación. Consulta el inventario para identificar carpetas, prestaciones y límites comprobados.

## Contratos y operación

Las rutas actuales se verifican en los controladores y DTO del backend. El [contrato OpenAPI](arquitectura/openapi.json) se genera desde los metadatos NestJS y se contrastó con el árbol de módulos actual en Fase 1. Para comandos y procedimientos vigentes, consulta [Operación y calidad](OPERACION_Y_CALIDAD.md).

## Esquema y migraciones

Las entidades de TypeORM definen tablas, columnas y relaciones. El [registro de migraciones](../src/database/migration-registry.ts) establece la cadena de cambios del esquema y [la configuración de TypeORM](../src/database/data-source.ts) indica cómo se aplica.

## Seguridad de datos y límites HTTP

- El backend deriva los ámbitos y los permisos del usuario autenticado. El ámbito seleccionado acota su política de acceso. En Auditoría, las concesiones SCOPE consultan únicamente los ámbitos autorizados. Las concesiones OWN requieren además el usuario de la sesión como propietario del evento. El acceso a eventos históricos sin ámbito exige una concesión global de auditoría y una sesión sin selección de ámbito.
- Las migraciones `1796800000000-EnforceOrderDriverScope` y `1796900000000-EnforceOrderCycleScope` usan claves foráneas compuestas para que conductores y ciclos con ámbito pertenezcan al ámbito de su orden. Una orden histórica sin ámbito puede continuar sin conductores; los ciclos históricos con ámbito nulo conservan su estado. Las migraciones detienen la aplicación ante asociaciones incompatibles para permitir su conciliación.
- El esquema corresponde a la operación interna de Sterinova organizada por ámbitos (departamentos, equipos y plantas). MariaDB verifica las relaciones de alcance y el backend aplica RBAC y la propiedad de fila en las consultas y mutaciones. Las credenciales de aplicación identifican al servicio, mientras que el usuario operador se identifica en la API. Los catálogos compartidos de conductores, administración de productos y sellos exigen una concesión SCOPE, además del permiso correspondiente. Los sellos son referencias institucionales compartidas. La búsqueda de referencias de catálogo para cotizar conserva el ámbito de la cotización.
- Para seleccionar o cambiar el cliente asociado a una cotización se conserva la política OWN original. La auditoría de decisiones de Calidad, emisión, anulación y descarga de certificados toma el ámbito del ciclo persistido.
- El límite HTTP global es de 100 solicitudes por minuto. Autenticación, restablecimientos, validación pública de certificados, aprobaciones o rechazos de Calidad, anulaciones e importaciones/cargas protegidas tienen límites de 5 por minuto. La emisión del certificado ocurre en la aprobación de Calidad. La autorización de reproceso y la descarga o regeneración documental aplicable tienen límites de 10 por minuto. El servidor devuelve HTTP 429 al agotar el cupo. El ERP actual carece de un endpoint de reenvío de certificados.
- Los contadores operan por endpoint, IP y proceso. Con `TRUSTED_PROXY_CIDRS` vacío, Express usa la dirección de la conexión directa. En nube, configura únicamente las IP o redes CIDR de los proxies que controlas y que sobrescriben las cabeceras reenviadas al recibir tráfico externo. El arranque rechaza valores inválidos, confianza universal y números de saltos. Para múltiples réplicas, el límite global del despliegue requiere contadores compartidos o un límite equivalente en el perímetro.
