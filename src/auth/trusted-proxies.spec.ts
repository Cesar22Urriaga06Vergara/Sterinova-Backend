import express from 'express';
import request from 'supertest';
import { configureTrustedProxies } from './trusted-proxies.js';

describe('Configuración de proxies Express', () => {
  function server(proxies?: string) {
    const app = express();
    configureTrustedProxies(app, proxies);
    app.get('/', (req, res) => res.json({ ip: req.ip }));
    return app;
  }

  it('usa la dirección de conexión cuando no hay proxies configurados', async () => {
    const { body } = await request(server()).get('/').set('X-Forwarded-For', '192.0.2.10');
    expect(body.ip).toMatch(/127\.0\.0\.1$/);
  });

  it('usa la dirección reenviada solo cuando el salto inmediato está autorizado', async () => {
    const trusted = await request(server('127.0.0.1/32')).get('/').set('X-Forwarded-For', '192.0.2.10');
    const other = await request(server('192.0.2.20')).get('/').set('X-Forwarded-For', '192.0.2.10');
    expect(trusted.body.ip).toBe('192.0.2.10');
    expect(other.body.ip).toMatch(/127\.0\.0\.1$/);
  });

  it.each(['true', '1', '0.0.0.0/0', '::/0', '192.0.2.9/33', 'proxy.local'])(
    'rechaza configuraciones amplias o inválidas: %s',
    (value) => expect(() => server(value)).toThrow('TRUSTED_PROXY_CIDRS'),
  );
});
