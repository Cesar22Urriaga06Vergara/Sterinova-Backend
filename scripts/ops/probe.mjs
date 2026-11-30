const targets = [
  ['API', process.env.API_MONITOR_ORIGIN, '/health/ready', async (res) => (await res.json()).status === 'ok'],
  ['Frontend', process.env.FRONTEND_MONITOR_ORIGIN, '/login', async (res) =>
    res.headers.get('content-type')?.includes('text/html') &&
    (await res.text()).includes('Sterinova')],
];

for (const [name, origin, route, verify] of targets) {
  const url = URL.parse(origin ?? '');
  if (!url || url.protocol !== 'https:' || origin !== url.origin) {
    console.error(`${name}: configure un origen HTTPS sin ruta ni credenciales`);
    process.exitCode = 1;
    continue;
  }
  let healthy = false;
  for (let attempt = 0; attempt < 3 && !healthy; attempt++) {
    try {
      const response = await fetch(new URL(route, url), {
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000),
      });
      healthy = response.ok && await verify(response);
    } catch {
      // Keep probe logs free of URLs, response bodies and connection details.
    }
    if (!healthy && attempt < 2) await new Promise((resolve) => setTimeout(resolve, 15_000));
  }
  if (!healthy) {
    process.exitCode = 1;
    console.error(`${name}: disponibilidad degradada durante tres comprobaciones`);
  } else {
    console.log(`${name}: disponible`);
  }
}
