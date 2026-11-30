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
