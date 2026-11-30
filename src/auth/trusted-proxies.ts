import type { Application } from 'express';
import { isIP } from 'node:net';

export function configureTrustedProxies(app: Pick<Application, 'set'>, raw?: string): void {
  if (!raw?.trim()) {
    app.set('trust proxy', false);
    return;
  }

  const addresses = raw.split(',').map((entry) => entry.trim());
  for (const entry of addresses) {
    const [address, prefix, extra] = entry.split('/');
    const family = isIP(address);
    if (!family || extra !== undefined ||
        (prefix !== undefined && (!/^[1-9]\d*$/.test(prefix) || Number(prefix) > (family === 4 ? 32 : 128)))) {
      throw new Error('TRUSTED_PROXY_CIDRS debe contener direcciones IP o redes CIDR explícitas y válidas');
    }
  }
  app.set('trust proxy', addresses);
}
