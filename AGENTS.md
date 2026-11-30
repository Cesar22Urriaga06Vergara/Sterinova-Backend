# Sterinova Backend

## Reglas comunes

- Ejecutar únicamente el tramo de trabajo aprobado. Registrar evidencia y esperar aprobación explícita antes de avanzar cuando el roadmap establezca un punto de control.
- Empezar por [Fuentes vigentes](docs/FUENTES_VIGENTES.md) y el contexto rápido. Leer la entrada afectada, sus dependencias directas y sus pruebas. Consultar formatos institucionales únicamente cuando correspondan.
- Aplicar DRY y KISS. Reutilizar las reglas de dominio existentes, resolver la causa raíz y limitar el cambio al alcance aprobado. Se prohíben parches que oculten fallos, duplicación de reglas y abstracciones especulativas.
- Mantener TypeScript estricto, sin introducir `any`. Validar datos externos, gestionar errores explícitamente y preservar contratos y datos anteriores cuando el alcance no los modifique.
- Revisar el estado de Git antes de editar y preservar cambios ajenos. Registrar comandos ejecutados, resultado y limitaciones. No ejecutar migraciones, modificar bases o macros, enviar comunicaciones ni desplegar sin autorización para esa operación.
- Mantener secretos, credenciales, datos operativos y datos personales fuera de Git, logs y archivos de prueba. Usar variables de entorno y ejemplos sin secretos. Los documentos generados y las bases operativas se mantienen fuera del código fuente.
- La referencia funcional oficial de Nómina es la aplicación de escritorio `nomina`. Las carpetas `nomina web` y `app` quedan fuera del alcance como referencia, base de implementación o reparación.
## Backend — NestJS 12, TypeORM y MariaDB/MySQL

- Localizar el dominio con [Contexto rápido](docs/CONTEXTO_RAPIDO.md). Mantener módulos NestJS delimitados, controladores delgados, DTO validados y reglas en el servicio propietario.
- Autorizar cada operación y su alcance de datos en el servidor. Usar transacciones para invariantes que abarcan varias escrituras. Verificar concurrencia y reintentos cuando cambien operaciones que los admitan.
- Crear el administrador inicial por CLI o entorno privado. Prohibir el registro público de administradores. Si existe un endpoint de configuración inicial, exigir `SETUP_TOKEN` de entorno y responder 403 o 404 si ya existe un usuario. Usar bcrypt o Argon2 para contraseñas.
- En producción usar `npm run start:deploy` con migraciones y bootstrap idempotente antes de `start:prod`. Mantener `start:dev` y `start:prod` sin migraciones ni bootstrap automático. Tras el aprovisionamiento, retirar del proveedor `ADMIN_NAME`, `ADMIN_EMAIL` y `ADMIN_PASSWORD`. El bootstrap debe finalizar correctamente en producción cuando falten o ya exista un usuario.
- Ejecutar pruebas focalizadas con `npm test -- <archivo>` o `npm run test:e2e -- <archivo>`. Verificar con `npm run lint` y `npm run build` cuando el cambio afecte código o contratos.
