# Propuesta histórica de AGENTS.md para Sterinova

Las reglas activas están en [AGENTS.md del Backend](../AGENTS.md) y [AGENTS.md del Frontend](../../SterinovaFrontend/AGENTS.md).

## Reglas comunes

- Ejecutar exclusivamente la fase aprobada. Entregar evidencia y esperar aprobación explícita antes de iniciar la siguiente.
- Leer Fuentes vigentes y contrastar documentación, entrada del módulo, dependencias y pruebas. Registrar reglas de negocio pendientes de confirmación.
- Aplicar DRY y KISS. Reutilizar lógica que represente la misma regla de dominio. Resolver la causa raíz con un cambio acotado y verificable. Se prohíben parches temporales que oculten errores, duplicación de reglas y abstracciones especulativas.
- Exigir tipado estricto, validación de entradas externas y manejo explícito de errores. Prohibir any en código nuevo. Conservar contratos y compatibilidad de datos cuando aplique.
- Proteger secretos y datos personales. Usar variables de entorno y ejemplos sin valores sensibles. Excluir credenciales, bases operativas e información personal de código, Git, pruebas y logs. No ejecutar migraciones, modificar bases, enviar comunicaciones ni desplegar sin autorización para esa operación.
- Revisar Git antes de editar, preservar cambios previos y registrar prueba, resultado y limitaciones. Exigir aprobación para el siguiente tramo de trabajo.

## Backend

- Aplicar experto-full-stack y nestjs-best-practices en desarrollo backend. Aplicar karpathy-guidelines en toda edición y systematic-debugging ante fallos. Usar verification-before-completion al cerrar.
- Mantener módulos NestJS delimitados por dominio, controladores delgados, DTO validados y reglas de negocio en los servicios propietarios. Usar transacciones en invariantes que abarcan varias escrituras.
- Aplicar autorización en servidor por operación y alcance de datos. En revisiones de seguridad, consultar security-best-practices e insecure-defaults.
- Mantener bootstrap de administración por CLI o entorno privado, hashing robusto y ausencia de registro público. Conservar start:dev y start:prod sin migraciones automáticas y start:deploy como entrada de despliegue aprobada.
- Verificar pruebas focalizadas y, según el cambio, tipos, compilación, lint y contratos.

## Frontend

- Preservar el bloque generado por Next.js y consultar la documentación de la versión instalada. Activar antigravity-ui para UI, frontend-design y ui-styling para vistas nuevas, y las guías de React/Next para arquitectura o rendimiento.
- Usar componentes pequeños y tipados, respetar las fronteras servidor/cliente y reutilizar los contratos de API. Tratar permisos visuales como apoyo de la interfaz y exigir autorización en el backend.
- Preservar el flujo operativo aprobado, accesibilidad por teclado, estados de carga, error y vacío. Verificar documentos con vista previa, exportación e impresión cuando estén en alcance.
- Ejecutar lint, tipos y pruebas focalizadas. Usar playwright-interactive o webapp-testing para verificar cambios visibles y flujos de usuario.

Esta propuesta conserva las instrucciones específicas de cada repositorio cuando se incorpore a sus AGENTS.md activos.
