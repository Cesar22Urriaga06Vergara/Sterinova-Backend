# Fase 4 — Rendimiento y compilación

El resumen gerencial ejecuta una consulta agregada con filtros de ámbito y el detalle consulta el recuento y la página. Ambos sirven datos operativos y aplican la política de acceso por solicitud. Sus respuestas usan Cache-Control private, no-store. La reducción de consultas repetidas se limita en este tramo a activos públicos y no requiere cachear resultados de negocio.

Next.js declara 300 segundos de caché pública para cuatro imágenes de public, con revalidación al vencer. Los nombres de esas imágenes pueden mantenerse entre despliegues, por lo que se conservó una vigencia corta. Los activos versionados de Next.js mantienen su política incorporada.

next build utiliza la compilación y minificación de producción de Next.js. La configuración desactiva mapas de navegador y de servidor. La comprobación de configuración cubre las cuatro rutas públicas y ambas opciones de mapas. La compilación de este entorno depende de que next/font pueda obtener Geist y Geist Mono. Se conserva la configuración de fuentes.
