# Nómina de escritorio — línea base de Fase 1

Referencia oficial: aplicación Python/Tkinter de la carpeta `nomina`. Este documento congela el comportamiento observado previo a la refactorización.

## Flujo que se debe preservar

1. Gestionar empleados, turnos y festivos. Asignar turnos por persona, fecha o patrón.
2. Seleccionar Excel del huellero, periodo y configuración de columnas en Procesar. Normalizar marcaciones y filtrar empleados del alcance local.
3. Comparar marcas con asignaciones y festivos. Separar incidencias, recargos dentro del horario y extras fuera del horario. El flujo arma también la auditoría de marcas de empleados no programados.
4. Revisar resultados en las vistas de análisis y exportar el comparativo y hojas de turnos o novedades según la operación.

## Responsabilidades registradas antes del paso 3

| Límite | Código | Responsabilidad y dependencia |
|---|---|---|
| Presentación | `main.py`, `ui/` | Ventanas, selección de fechas y archivos, validación de interacción, progreso y mensajes. `ui/ventana_procesar.py` coordina SQLite, normalización, comparación y exportación. El arranque de escritorio también gestiona el respaldo local. |
| Dominio | `models.py`, `core/calculadora_nomina.py`, `core/asignaciones.py`, `core/festivos.py` | Modelos de turno y asignación, patrones de fechas y clasificación de minutos. El cálculo de recargos recibe horas, turno y festivos. |
| Orquestación del cálculo | `core/comparador.py`, `core/procesamiento_lotes.py`, `core/metricas.py` | Cruce con programación y calendario, seguimiento de marcas, estados y totales. El comparador consume pandas y consulta `Database`; la frontera entre cálculo y persistencia ya está localizada. |
| SQLite | `db.py`, `core/rutas.py` | Apertura y ubicación de la base, esquema y operaciones sobre empleados, turnos, asignaciones y festivos. |
| Excel | `core/normalizador.py`, `core/exportador.py` | Lectura de hojas y columnas, normalización de fechas y marcas, generación de hojas, encabezados y formatos de salida. El contenido de celdas forma parte del comportamiento a conservar. |

## Casos reproducidos

Base SQLite temporal con festivo sintético el 6 de octubre de 2026, turnos sin descanso y empleados de prueba A–D. Comparar con `core.comparador.comparar` y exportar mediante `core.exportador.exportar_comparativo`.

| Caso | Entrada | Resultado observado |
|---|---|---|
| A. Nocturno con cambio a festivo | Turno 22:00–06:00 asignado el 5 de octubre. Marcas a las 22:00 del 5 y 06:00 del 6. | OK, RN 2 h, RND 6 h y 0 h extra. |
| B. Festivo con extra | Turno 06:00–14:00 el 6. Marcas 06:00 y 15:00. | OK, RF 8 h, EF 1 h y 1 h extra. |
| C. Ausencia | Mismo turno festivo, sin marcas. | AUSENCIA FESTIVO, recargos y extras en cero. |
| D. Una sola marca | Turno 06:00–14:00 el 5. Solo marca de las 06:00. | SALIDA ANTICIPADA, recargos y extras en cero. El primer ensayo esperaba SIN MARCACIÓN y la aplicación oficial devolvió otro estado. Conservar esta observación para revisión funcional. |

El Excel temporal abrió con `openpyxl` y contenía las hojas `Detalle` y `Resumen por empleado`. Los casos cubren SQLite → comparación → exportación con datos sintéticos. La suite de escritorio, ejecutada con Python 3.12 mediante `python -B -m unittest discover -s tests -q`, pasó 77 pruebas. Queda fuera de esta comprobación cualquier resultado visual del ejecutable o validación con datos reales.

Los pasos 1 y 2 establecieron la referencia inicial. En el paso 3, las lecturas de SQLite pasaron al adaptador `core/comparacion_sqlite.py`. El comparador calcula a partir de datos recibidos y conserva las llamadas existentes del escritorio mediante ese adaptador.

## Paso 4 — Paridad con el ejecutable de escritorio

- Referencia binaria: `nomina/dist/SistemaAsistencia.exe`. El ensayo verificó que el archivo PYZ de compilación está contenido byte a byte en el ejecutable y cargó de ese archivo los módulos de escritorio de normalización, cálculo, comparación, persistencia y exportación.
- Se procesó el mismo Excel de huellero sintético con cinco marcas y las mismas cuatro asignaciones en bases SQLite temporales separadas. Se comparó la salida del motor empaquetado con la ruta actual de escritorio y, para el árbol actual, se contrastó el adaptador SQLite con la entrada desacoplada.
- La normalización y el resultado de las cuatro personas coincidieron íntegramente. El resultado de cálculo tuvo 4 filas y 24 columnas. A conservó RN 2 h y RND 6 h. B conservó RF 8 h y EF 1 h. C conservó AUSENCIA FESTIVO. D conservó SALIDA ANTICIPADA de 480 minutos con cero horas extra.
- El Excel de ambas versiones coincidió en nombres y orden de hojas, valores, fórmulas, tipos, estilos, formatos numéricos, anchos, filtros y paneles fijos. Detalle tuvo 6 filas por 24 columnas y Resumen por empleado tuvo 6 filas por 8 columnas. Ambas hojas incluyeron encabezado y fila de totales.
- El SHA-256 del ejecutable coincidió antes y después: 35b47b9c3b0620a01393428f39013d4351e73eec0936051f468efd914486be48.
- La comparación ejercitó los módulos empaquetados mediante Python, sin abrir las ventanas Tkinter. Su alcance fue el conjunto sintético documentado, el contenido estructurado del Excel y el código empaquetado en esa versión.

## Propuesta de integración para revisión

1. Mantener en Python el normalizador, el comparador desacoplado, la calculadora y el exportador. Invocarlos inicialmente desde un proceso Python del lado servidor, con un contrato versionado de entradas, resultados e incidencias. Pasar las marcas, asignaciones, turnos y festivos correspondientes al periodo de la corrida. El proceso recibe sus datos desde el ERP, sin montar la base SQLite del escritorio.
2. Incorporar el punto de entrada en un módulo Nómina de NestJS. La API valida el archivo, el periodo y el alcance autorizado. TypeORM persiste en MariaDB/MySQL una corrida con su estado, versión de reglas y referencia a los datos de entrada, resultados y Excel. Un reintento debe recuperar o completar la misma corrida sin duplicar el resultado.
3. En Next.js presentar carga del huellero, selección del periodo, revisión de incidencias y descarga del Excel. La API devuelve resultados calculados por el motor. Cada entrega se controla con los cuatro casos de referencia y una comparación de ambas hojas antes de aceptar el cambio.

El cierre completo de Fase 1 requiere aprobación. Este paso no incorpora código de producción al ERP ni inicia la Fase 2.
