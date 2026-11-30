# Fase 0 de Sterinova

## Decisión aprobada sobre Nómina

La aplicación de escritorio `nomina` es el sistema oficial y la única fuente de verdad funcional. `nomina web` y `app` se conservan en este inventario como evidencia histórica. Quedan descartados como referencia, base de implementación o proyecto por reparar.

## Inventario local

| Carpeta | Entradas y capacidades | Persistencia y distribución |
|---|---|---|
| acta_servicio | launcher.py, app/main.py, app/templates/acta_pdf.html, tests/test_flujo_acta.py. Entrada, salida, vista previa, novedades, historial, anulación y reenvío. | SQLite, Excel, PDF, PyInstaller, correo Windows o SMTP. Git local con cambios. |
| certificado_esterilizacion | launcher.py, app/main.py, app/templates/certificado_pdf.html, tests/test_app.py. Maestro, vista previa, emisión, historial, anulación y reenvío. | SQLite, Excel, PDF, PyInstaller y Outlook clásico. Carpeta sin Git detectable. |
| nomina | main.py, ui/, db.py, models.py y core/. Turnos, festivos, huellero, cálculo y exportación. | Tkinter, SQLite, Excel, PyInstaller. Carpeta sin Git detectable. |
| nomina web | Iniciar_Nomina_Web.bat, iniciar.ps1, app/main.py, database.py, models.py y security.py. Administración, asignación de coordinadores y registro de horas observadas. | FastAPI/Uvicorn, SQLAlchemy, SQLite local. Carpeta sin Git detectable. El lanzador configura localhost. |
| app | server.py, core/, public/, tests/smoke_asistencia.py, render.yaml. Asistencia y Nómina web/móvil, cálculo, conciliación y reportes. | SQLite y PWA/Capacitor. Repositorio con cambios locales y configuración de piloto Render. La configuración no acredita disponibilidad remota. |
| Sterinova-Backend y SterinovaFrontend | API y portal ERP/MES. Logística, Planta, Calidad y Certificados participan en el expediente. | Repositorios separados con cambios locales y bajas documentales previas. |

## Diagnóstico de Nómina

1. En un primer arranque sin archivo de sesión, el BAT ejecuta Windows PowerShell 5.1. En ese runtime falla RandomNumberGenerator.Fill con MethodNotFound antes de ejecutar Python. Se reprodujo la llamada aislada sin crear el archivo.
2. Si se supera ese paso, iniciar.ps1 consulta users antes de importar app.main, que crea el esquema con Base.metadata.create_all. Con SQLite vacío reproduje OperationalError, no such table: users. El escenario se probó en memoria, sin abrir ni modificar la base del usuario.
3. Se llamó al arranque de la aplicación directamente con SQLite en memoria y GET / devolvió HTTP 200 mediante ASGI. Eso verifica inicialización y respuesta de la pantalla de acceso en condiciones aisladas. Este resultado es histórico y corresponde al prototipo descartado.
4. El prototipo FastAPI cubre coordinación horaria. Sus rutas y dependencias no contienen el flujo de huellero, cálculo y exportación de nomina. La aplicación app sí contiene ese flujo y queda fuera del alcance de la integración.
5. La suite de nomina ejecutó 77 pruebas y pasó con Python 3.12. La prueba integral de app procesó huellero y descargó el reporte. El primer intento se interrumpió durante el cierre de sesión por WinError 10053. La repetición completa pasó en 15,8 segundos. No se verificó el despliegue remoto.

## Limpieza de archivos

- **Regenerables**. Cachés __pycache__, .next, tsbuildinfo y test-results, y directorios build de PyInstaller. Retirarlos cuando no haya ejecuciones activas y cuando la evidencia de pruebas ya esté registrada. En ambos repositorios ERP se comprobó que los artefactos habituales listados por git check-ignore ya están ignorados.
- **Revisar antes de retirar**. tmp7_2ru43i de Actas, tmp1owmx2ep y prueba_local_k6cd0iti de Certificados. La nomenclatura apunta a pruebas, pero falta confirmar referencias y propietario. Los .venv se pueden regenerar y actualmente sirven para reproducir el arranque.
- **Conservar**. dist que sirva para distribución, ejecutables, datos/ y data/, SQLite, salida/, respaldos, informes operativos, formatos institucionales y tutoriales vigentes. Los ejemplos y propuestas de formatos pueden archivarse después de identificar su versión aprobada.
- **Conciliar bajas existentes**. Git mostró 40 archivos rastreados ausentes en Backend y 8 en Frontend antes de esta intervención. Entre ellos había índices activos, OpenAPI, guías, artefactos de auditoría, CHANGELOG y CONTRIBUTING. Se repusieron las rutas necesarias para el índice y la arquitectura con contenido vigente. Revisar las demás bajas con su autor antes de confirmarlas. El OpenAPI anterior requiere contrastar su vigencia con controladores y DTO.
- **Decisión aplicada**. La limpieza de este pase corrige navegación y consolida referencias documentales. El inventario identifica candidatos físicos para revisión. Se conservaron los archivos locales y los cambios previos de código.

## Entrega para revisión

- [Arquitectura actual](ARQUITECTURA_Y_CONTRATOS.md).
- [AGENTS.md definitivo del Backend](../AGENTS.md) y [AGENTS.md definitivo del Frontend](../../SterinovaFrontend/AGENTS.md).
- Fase 0 aprobada. Fase 1 autorizada solo para endurecer exclusiones y presentar el inventario. La limpieza y la refactorización requieren confirmación explícita.
- [Inventario exacto para aprobación de limpieza](INVENTARIO_LIMPIEZA_FASE_1.md).
