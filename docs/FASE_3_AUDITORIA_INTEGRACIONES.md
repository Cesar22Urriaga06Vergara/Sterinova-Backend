# Fase 3.1 — Auditoría previa de integraciones

## Alcance

Revisión local del ERP y de su interfaz al cierre de Fase 2. Fuentes comprobadas: controladores, servicios, rutas del frontend, manifiestos de dependencias, nombres de variables en las plantillas y las 106 operaciones del contrato OpenAPI. Las aplicaciones de escritorio se consultaron como antecedentes de operación para Actas y Certificados. La revisión no incluyó cuentas de proveedor, solicitudes a proveedores de integración ni datos operativos.

## Estado del ERP

| Canal | Backend | Frontend | Estado comprobado |
|---|---|---|---|
| Correo de Certificados | Calidad emite desde el ciclo y Certificados permite validar y descargar el PDF. La descarga puede recuperar o regenerar el artefacto. | Calidad permite descargar el PDF y exportar el listado. | Flujo documental implementado. Envío, reenvío, entrega y webhooks sin implementación en el ERP. |
| Correo de Cotizaciones | El controlador expone aprobación interna, emisión, descarga y registro de aceptación por separado. El permiso histórico cotizaciones.enviar y el valor ENVIADA siguen en el código. | La pantalla vigente ofrece emisión, descarga y registro de aceptación. | La emisión crea el documento. La aceptación registra la respuesta de negocio. El transporte de correo queda pendiente. |
| Correo de recuperación | Una acción autorizada entrega un token de un uso con expiración. La base conserva el hash. | Administración forma el enlace y ofrece copiarlo. | Operación manual con enlace. |
| Pagos | forma_pago es una condición comercial de la cotización. El ERP registra precios e IVA. | Se presenta la condición en el formulario y en el documento. | La revisión no encontró checkout, transacción, confirmación, proveedor ni webhook. Las reglas vigentes dejan por definir el recaudo y la acción de Finanzas. |
| WhatsApp | El ERP almacena teléfonos como datos de contacto. | Se muestran datos de contacto. | La revisión no encontró SDK, enlace de envío, webhook ni contrato de proveedor. |

Los manifiestos y las plantillas de entorno de ambos repositorios carecen de dependencias y variables de transportes para esos tres canales. El contrato publicado carece de endpoints de recepción de webhooks para esos canales.

En escritorio, Certificados documenta borrador y envío mediante Outlook clásico. Actas documenta Outlook o SMTP después del cierre. Esos flujos están fuera del ERP web y sirven para aclarar destinatarios, adjuntos y revisión humana antes del sandbox.

El código actual de Cotizaciones difiere de pasajes antiguos que describen la aceptación como futura. La ruta vigente POST /cotizaciones/:id/aceptar registra la aceptación. El comportamiento de negocio de los estados debe conservarse hasta que Comercial apruebe cambios.

## Suites antiguas de integración

La comprobación previa en MariaDB temporal se reprodujo también sobre el commit de cierre de Fase 1, bb57a24. Ambos ensayos dieron 20 pruebas fallidas, 1 aprobada y 12 omitidas en estas tres suites.

| Archivo | Evidencia | Tratamiento propuesto |
|---|---|---|
| test/rbac-migration-chain.integration-spec.ts | Dos fallos. La comprobación de cadena vacía usa una cifra histórica de permisos y el escenario poblado encuentra global_assignable ausente. La restauración de respaldo fue omitida sin una copia de prueba autorizada. | Actualizar las aserciones al catálogo vigente y separar las verificaciones de actualización y restauración por versión de origen. Conservar cobertura de la cadena. |
| test/rbac-quote-pilot.integration-spec.ts | Dieciocho fallos, una prueba aprobada y una omitida. El piloto crea usuarios y JWT con contrato anterior. Los JWT de fixture carecen de password_version y varias rutas responden 401 donde se esperaba comprobar autorización u operación. | Reescribir los fixtures y el acceso usando sesiones vigentes. Modularizar escenarios de Comercial, Logística, Planta y Calidad. Retirar el piloto anterior solo después de recuperar esa cobertura. |
| test/rbac-users.integration-spec.ts | La preparación de suite falla al insertar usuarios con la columna rol retirada. Sus diez casos quedan omitidos. | Migrar los fixtures a usuarios y asignaciones RBAC vigentes y conservar las pruebas de delegación, revocación e identidad. |

La prueba rbac-scope-hardening.integration-spec.ts aprobada en Fase 2 valida la cadena vigente, OWN de auditoría y restricciones de ámbito. Las tres suites anteriores siguen siendo evidencia de deuda de pruebas independiente.

## Entrada propuesta a Fase 3.2

1. Aprobar el primer alcance y el transporte de pruebas. Propongo correo de Certificados como primer tramo. Confirmar el disparador, quién confirma el envío, qué destinatarios se permiten y qué buzón captura las pruebas. La emisión y la entrega del correo deben quedar en estados independientes.
2. Registrar una solicitud de salida vinculada al documento y a su versión. Usar un identificador idempotente que cubra reintentos de la misma solicitud. Cada reenvío intencional exige una acción autorizada y un motivo. Si el proveedor pudo aceptar el mensaje sin que el ERP recibiera respuesta, conciliar ese intento antes de repetirlo.
3. Para Pagos, aprobar primero proveedor sandbox, quién solicita el cobro, referencia de negocio, monto y moneda. Al integrar, comprobar en servidor la autenticidad del webhook, la correspondencia con la transacción y el resultado ante eventos repetidos o fuera de orden.
4. Para WhatsApp, aprobar primero canal de prueba, plantillas y destinatarios autorizados. Al integrar, validar callbacks y aplicar el mismo control de duplicados. Incorporar variables de entorno sin valores en los ejemplos al elegir cada adaptador.

La auditoría previa se aprobó antes de implementar la captura de certificados. El alcance del sandbox y sus verificaciones se documentan a continuación.

## Paso 3.2 — Captura local de correo de certificados

- La API de laboratorio consulta el estado con GET `/certificados/{id}/correo/captura` y solicita la captura con POST en la misma ruta. El POST exige `{"confirmado":true}`, la capacidad `certificados.descargar`, el ámbito o propiedad del ciclo, un certificado aprobado y un PDF emitido con hash. La petición acepta únicamente la confirmación.
- Configurar `CERTIFICATE_MAIL_CAPTURE_DIR` con una carpeta local dedicada a una sola base de pruebas y restringida al proceso del ERP. Si está vacía, la API responde 503. También queda deshabilitada con `NODE_ENV=production`. Usar certificados sintéticos y una carpeta de captura independiente de servicios que pudieran distribuir archivos.
- El transporte guarda un `.eml` local dirigido a `captura@sandbox.invalid`. La aplicación valida el hash del PDF con el lector existente. MariaDB registra el último actor, la fecha, el estado, el contador de intentos y un código de error genérico. La ruta tiene límite de cinco solicitudes por minuto. El estado CAPTURADO representa un archivo disponible en el buzón de pruebas.
- Una fila por certificado, el bloqueo transaccional y la publicación atómica del archivo evitan duplicados. Una respuesta perdida devuelve el estado ya registrado. Cada intento posterior a un fallo exige otra confirmación, hasta tres intentos en total. El GET permite consultar el estado sin lanzar otro intento.
- Las pruebas unitarias usan transporte simulado. La prueba `rbac-certificate-mail.integration-spec.ts` deposita un único mensaje sintético solo con confirmación explícita, usando `CERTIFICATE_CAPTURE_TEST_CONFIRMED=1`, MariaDB desechable y una carpeta temporal. Comprueba la propiedad y el ámbito, la confirmación, la concurrencia, el destinatario fijo y los bytes del adjunto.
- OpenAPI incorpora dos operaciones y conserva los contratos de las 106 anteriores. No hay conexión SMTP, proveedor externo ni webhooks en este transporte local. Pagos y WhatsApp quedan pendientes para un siguiente tramo de Fase 3.

### Evidencia del paso 3.2

- La captura autorizada procesó un PDF sintético con hash verificado. Dos solicitudes simultáneas produjeron un archivo y un registro CAPTURADO con un intento. La validación HTTP rechazó confirmaciones ausentes, falsas o de tipo incorrecto y un campo destinatario.
- Las suites de migración y Cotizaciones pasaron los casos habilitados. Se conservaron las pruebas históricas de transición de administradores en la versión de esquema correspondiente. El piloto usa la cadena vigente, el procedimiento RBAC y JWT con password_version. La prueba de aprobación comercial habilita ese permiso expresamente dentro de su base de prueba.
- La prueba integral de las tres suites actualizadas más la de captura dio 31 aprobadas, 2 fallidas y 2 omitidas. Las omisiones corresponden a la restauración desde un respaldo real y al render PDF con servicios externos. Las dos fallas históricas correspondieron a la escritura directa de asignaciones durante el alta. En el código vigente, [`createWithAssignment`](../src/users/users.service.ts) llama al procedimiento protegido [`rbac_provision_user`](../src/database/migrations/1797100000000-ProvisionUserWithRoles.ts). La rutina valida al administrador global y registra la identidad, la asignación inicial y la auditoría en una transacción con reversión ante error. La Ronda 3 verificó la llamada en pruebas focalizadas. Sigue pendiente repetir [la integración de usuarios](../test/rbac-users.integration-spec.ts) en MariaDB desechable y comprobar los permisos de ejecución con la cuenta de la aplicación.
- Se registró CicloMaterialProcesado en el catálogo de entidades TypeORM para que Planta y la emisión de certificados puedan usar el esquema ya migrado. La prueba del piloto confirmó el recorrido hasta Calidad.
- Backend completó build, lint y 70 pruebas focalizadas aprobadas, con dos omitidas. El build de Frontend volvió a detenerse por la descarga de Geist y Geist Mono. La configuración de fuentes se preservó.

## Verificación del corte

- Commit local de cierre de Fase 2: 29127d5 en dev. Los stashes 531719f y dda4e82 conservan sus referencias.
- Backend: build y lint aprobaron. Pasaron 22 pruebas focalizadas de seguridad de autenticación y controladores de Cotizaciones y Certificados.
- Frontend: 100 pruebas aprobaron y TypeScript terminó sin errores. Lint informó una advertencia existente en UploadSealDialog.tsx por el uso de img. El build estándar se detuvo al no poder descargar Geist y Geist Mono desde Google Fonts en este entorno.
- La revisión de 106 operaciones del OpenAPI y la auditoría de manifiestos, código y plantillas de entorno se hicieron sin exponer valores de configuración. git diff --check y la comprobación de espacios del informe aprobaron.
