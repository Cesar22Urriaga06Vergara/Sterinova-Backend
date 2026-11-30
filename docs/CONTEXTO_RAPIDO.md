<a id="doc-contexto-rapido"></a>

# Contexto rápido — Sterinova Backend

## Stack comprobado

NestJS 12, TypeScript, TypeORM 0.3 y MariaDB/MySQL (`mysql2`). Los paquetes y comandos vigentes están en `package.json`.

## Entradas y módulos

- Entrada HTTP y composición: `src/main.ts`, `src/app.module.ts`.
- Configuración de datos: `src/database/`, especialmente `data-source.ts`, entidades y migraciones.
- Dominios: `src/auth/`, `src/users/`, `src/rbac/`, `src/clientes/`, `src/cotizaciones/`, `src/logistica/`, `src/ordenes-servicio/`, `src/planta/`, `src/calidad/`, `src/certificados/`, `src/formatos-documentales/`, `src/pdf/`.
- Compartidos: `src/common/` (guards, decorators y servicios); scripts operativos en `src/scripts/` y `scripts/`.

## Contratos y pruebas

Los estados `Borrador` de cotizaciones y `BORRADOR` de versiones de formatos documentales pertenecen a enums independientes. El valor persistido de cotizaciones sigue siendo `Borrador`; no requiere migración de datos.

- DTO y entidades viven junto al dominio que los usa, en sus carpetas `dto/` y `entities/`.
- Contrato API: [OpenAPI](arquitectura/openapi.json). Consulta [Arquitectura y contratos](ARQUITECTURA_Y_CONTRATOS.md) para el contexto técnico.
- Pruebas unitarias: junto al código en `src/**/*.spec.ts`; integración/E2E: `test/`. Configuración: archivos `vitest.config*.ts`.
- Comandos: `npm test`, `npm run test:e2e -- <archivo>`, `npm run build`.

## Documentación activa

- Punto de entrada: `docs/FUENTES_VIGENTES.md`; índice: `docs/FUENTES_VIGENTES.md`.
- Consulta [Requisitos y reglas](REQUISITOS_Y_REGLAS.md) y [Arquitectura y contratos](ARQUITECTURA_Y_CONTRATOS.md) para el estado y las decisiones técnicas. Las rutas históricas `docs/arquitectura/adr/` y `docs/base-de-datos/` están ausentes del árbol vigente.
- Para persistencia, consulta [Esquema y migraciones](ARQUITECTURA_Y_CONTRATOS.md#esquema-y-migraciones). Para procedimientos y pruebas, consulta [Operación y calidad](OPERACION_Y_CALIDAD.md).
- Los inventarios de auditoría y planes fechados se conservan como antecedentes en el historial de Git.

## Cómo localizar un cambio

Consulta primero [Fuentes vigentes](FUENTES_VIGENTES.md), ubica el dominio aquí y limita búsquedas a esa ruta y extensión. Si la tarea afecta el Frontend, usa su `docs/FUENTES_VIGENTES.md`. Sigue una llamada hacia sus dependencias directas; no abras todo el histórico, todas las pruebas ni el frontend si la tarea no lo requiere. Si el entorno contiene la carpeta local `docs/ejemplos-formatos/`, consulta sus formatos solo cuando la tarea los requiera. La carpeta está excluida de Git.
