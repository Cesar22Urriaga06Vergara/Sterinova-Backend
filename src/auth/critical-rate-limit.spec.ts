import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Request } from 'express';
import request from 'supertest';
import { CalidadController } from '../calidad/calidad.controller.js';
import { CalidadService } from '../calidad/calidad.service.js';
import { UsersService } from '../users/users.service.js';
import { ProductosController } from '../productos/productos.controller.js';
import { ProductosService } from '../productos/productos.service.js';

describe('Límite HTTP de aprobaciones de Calidad', () => {
  it('limita la ruta crítica antes de volver a ejecutar su servicio', async () => {
    const aprobar = vi.fn().mockResolvedValue({});
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ limit: 100, ttl: 60_000 }])],
      controllers: [CalidadController],
      providers: [
        { provide: CalidadService, useValue: { aprobar } },
        { provide: UsersService, useValue: { findById: async () => ({}) } },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    }).compile();
    const app = module.createNestApplication();
    try {
      app.use((req: Request & { user?: { id: number } }, _res: unknown, next: () => void) => {
        req.user = { id: 7 };
        next();
      });
      await app.init();
      for (let i = 0; i < 5; i++) {
        await request(app.getHttpServer()).post('/calidad/aprobar').send({}).expect(201);
      }
      const response = await request(app.getHttpServer()).post('/calidad/aprobar').send({}).expect(429);
      expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
      expect(aprobar).toHaveBeenCalledTimes(5);
    } finally {
      await app.close();
    }
  });
});

describe('Límite HTTP de cargas de catálogo', () => {
  it('limita la sexta carga de Excel antes de invocar la importación', async () => {
    const importExcel = vi.fn().mockResolvedValue({ created: 0, updated: 0, errors: [] });
    const module = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ limit: 100, ttl: 60_000 }])],
      controllers: [ProductosController],
      providers: [
        { provide: ProductosService, useValue: { importExcel } },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
      ],
    }).compile();
    const app = module.createNestApplication();
    try {
      await app.init();
      const upload = () => request(app.getHttpServer()).post('/productos/importar-excel')
        .attach('archivo', Buffer.from('fixture'), 'catalogo.xlsx');
      for (let i = 0; i < 5; i++) await upload().expect(201);
      await upload().expect(429);
      expect(importExcel).toHaveBeenCalledTimes(5);
    } finally {
      await app.close();
    }
  });
});
