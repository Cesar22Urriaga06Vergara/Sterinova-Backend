import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { Request } from 'express';
import { CertificadoCorreoController } from './certificado-correo.controller.js';
import { CertificadoCorreoService } from './certificado-correo.service.js';

describe('Contrato HTTP de captura de prueba', () => {
  it('rechaza una confirmación mal tipada y cualquier destinatario del cliente', async () => {
    const capture = vi.fn().mockResolvedValue({ estado: 'CAPTURADO' });
    const module = await Test.createTestingModule({
      controllers: [CertificadoCorreoController],
      providers: [{ provide: CertificadoCorreoService, useValue: { capture } }],
    }).compile();
    const app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    const rbac = { permission: 'certificados.descargar' };
    app.use((req: Request & { rbac?: object }, _res: unknown, next: () => void) => {
      req.rbac = rbac;
      next();
    });
    try {
      await app.init();
      const server = app.getHttpServer();
      const url = '/certificados/12/correo/captura';
      for (const payload of [{}, { confirmado: false }, { confirmado: 'true' }, { confirmado: true, destinatario: 'otro@sandbox.invalid' }]) {
        await request(server).post(url).send(payload).expect(400);
      }
      expect(capture).not.toHaveBeenCalled();
      await request(server).post(url).send({ confirmado: true }).expect(200);
      expect(capture).toHaveBeenCalledExactlyOnceWith(12, true, rbac);
    } finally {
      await app.close();
    }
  });
});
