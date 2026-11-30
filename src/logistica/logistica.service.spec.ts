import {
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { LogisticaService } from './logistica.service.js';
import { EstadoCotizacion } from '../cotizaciones/entities/estado-cotizacion.enum.js';
import { TipoServicioCotizacion } from '../cotizaciones/entities/tipo-servicio.enum.js';
import { EstadoOrdenServicio } from '../ordenes-servicio/entities/estado-orden.enum.js';
import type { OrdenServicio } from '../ordenes-servicio/entities/orden-servicio.entity.js';
import type { PermissionContext } from '../rbac/rbac-authorization.service.js';
import type { PermissionContext as ServicePermissionContext } from '../rbac/rbac-authorization.service.js';

const serviceAccess: ServicePermissionContext = {
  permission: 'fixture',
  policy: { userId: 1, scopeIds: [2], ownScopeIds: [] },
  resourceScopeIds: [2],
};

describe('LogisticaService PDF snapshot', () => {
  const formatVersion = {
    id: 21,
    version: 3,
    renderer_key: 'logistica_v1',
    fecha_version: '2024-10-15',
    configuracion_json: {
      document_code: 'R-ES-02',
      title: 'Orden de servicio',
      version_label: '03',
      version_date: '2024-10-15',
    },
  };
  const formatResolver = {
    resolveOrdenServicio: vi.fn().mockResolvedValue(formatVersion),
    resolveActaServicio: vi.fn().mockResolvedValue(formatVersion),
    resolvePinnedVersion: vi.fn().mockResolvedValue(formatVersion),
  };
  const service = new LogisticaService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    formatResolver as never,
  );

  it('uses the linked customer, quote values, actual format version, and order materials', async () => {
    const orden = {
      consecutivo: 'OS-2026-0001',
      fecha_programada: '2026-11-10',
      metodo_esterilizacion: 'ETO',
      observaciones: null,
      cotizacion: {
        tipo_servicio: TipoServicioCotizacion.INDUSTRIAL_ETO,
        subtotal: 1000,
        iva: 190,
        total: 1190,
        cliente: {
          razon_social: 'Cliente de prueba',
          direccion: null,
          nit: null,
          telefono: null,
          email: null,
        },
        items: [{ id: 8, cantidad: 1, valor_unitario: 1000, valor_total: 1000 }],
      },
      materiales: [
        {
          descripcion: 'Bata',
          referencia: null,
          lote: null,
          cantidad: 1,
          cotizacion_item_id: 8,
          posicion: 0,
        },
      ],
    } as OrdenServicio;

    const snapshot = await service.buildPdfSnapshot(orden, 'ORDEN_SERVICIO');

    expect(snapshot.cliente).toMatchObject({
      razon_social: 'Cliente de prueba',
      direccion: null,
      nit: null,
      telefono: null,
      email: null,
    });
    expect(snapshot.cotizacion).toMatchObject({
      tipo_servicio: TipoServicioCotizacion.INDUSTRIAL_ETO,
      items: [{ id: 8, cantidad: 1, valor_unitario: 1000, valor_total: 1000 }],
      subtotal: 1000,
      iva: 190,
      total: 1190,
    });
    expect(snapshot.materiales[0]).toMatchObject({
      descripcion: 'Bata',
      lote: null,
      cantidad: 1,
      cotizacion_item_id: 8,
      valor_unitario_pactado: 1000,
      valor_total_real: 1000,
    });
    expect(snapshot.documento).not.toHaveProperty('fecha_emision');
    expect(snapshot.orden).not.toHaveProperty('fecha_recepcion');
    expect(snapshot.formato).toMatchObject({
      codigo: 'R-ES-02',
      version: 3,
      configuracion_json: { version_label: '03' },
    });
  });

  it('rejects a PDF snapshot when the order has no linked customer', async () => {
    const orden = {
      consecutivo: 'OS-2026-0001',
      cotizacion: null,
      materiales: [],
    } as unknown as OrdenServicio;

    await expect(
      service.buildPdfSnapshot(orden, 'ACTA_SERVICIO'),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('limits PDF lookup to the order or linked quote scope', async () => {
    const orden = {
      id: 12,
      scope_id: null,
      creador_id: null,
      cotizacion: {
        scope_id: 7,
        creador_id: 2,
      },
    } as unknown as OrdenServicio;
    const repository = {
      findOne: vi.fn().mockResolvedValue(orden),
    };
    const scopedService = new LogisticaService(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const access: PermissionContext = {
      permission: 'logistica.ordenes.ver',
      policy: { userId: 1, scopeIds: [7], ownScopeIds: [] },
      resourceScopeIds: [7],
    };

    await expect(scopedService.findOneForPdf(12, access)).resolves.toBe(orden);
    await expect(
      scopedService.findOneForPdf(12, {
        ...access,
        policy: { userId: 1, scopeIds: [8], ownScopeIds: [] },
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('denies access when order and quote scopes conflict', async () => {
    const repository = {
      findOne: vi.fn().mockResolvedValue({
        id: 12,
        scope_id: 7,
        creador_id: 1,
        cotizacion: { scope_id: 8, creador_id: 1 },
      }),
    };
    const scopedService = new LogisticaService(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const access: PermissionContext = {
      permission: 'logistica.ordenes.ver',
      policy: { userId: 1, scopeIds: [7, 8], ownScopeIds: [] },
      resourceScopeIds: [7, 8],
    };

    await expect(
      scopedService.findOneForPdf(12, access),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('denies PDF access when a linked quote has no authorized scope', async () => {
    const repository = {
      findOne: vi.fn().mockResolvedValue({
        id: 12,
        scope_id: 7,
        creador_id: 1,
        cotizacion: { scope_id: null, creador_id: 1 },
      }),
    };
    const scopedService = new LogisticaService(
      repository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const access: PermissionContext = {
      permission: 'logistica.ordenes.ver',
      policy: { userId: 1, scopeIds: [7], ownScopeIds: [] },
      resourceScopeIds: [7],
    };

    await expect(
      scopedService.findOneForPdf(12, access),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('LogisticaService approved quotes', () => {
  it('limits quotes with pending quantity to the authorized scope', async () => {
    const quotesRepository = {
      find: vi.fn().mockResolvedValue([
        {
          id: 5,
          scope_id: 7,
          estado: EstadoCotizacion.ACEPTADA_CLIENTE,
          items: [{ id: 3, cantidad: 10 }],
        },
      ]),
    };
    const ordersRepository = {
      find: vi.fn().mockResolvedValue([]),
    };
    const dataSource = { query: vi.fn().mockResolvedValue([]) };
    const scopedService = new LogisticaService(
      ordersRepository as never,
      quotesRepository as never,
      dataSource as never,
      {} as never,
      {} as never,
    );
    const access: PermissionContext = {
      permission: 'logistica.cotizaciones_disponibles.ver',
      policy: { userId: 1, scopeIds: [7], ownScopeIds: [] },
      resourceScopeIds: [7],
    };

    await scopedService.findCotizacionesAprobadasConSaldo(access);

    const options = quotesRepository.find.mock.calls[0][0];
    expect(options.where).toHaveLength(1);
    expect(options.where[0]).toMatchObject({ estado: EstadoCotizacion.ACEPTADA_CLIENTE });
    expect(options.where[0].scope_id).toBeDefined();
  });
});

describe('LogisticaService operational quantity audit', () => {
  it('records quantity discrepancies without changing the commercial quote', async () => {
    const order = {
      id: 12,
      version: 4,
      estado: EstadoOrdenServicio.PENDIENTE,
      cotizacion_id: 7,
      metodo_esterilizacion: 'ETO',
    };
    const ordersRepository = {
      findOne: vi
        .fn()
        .mockResolvedValueOnce(order)
        .mockResolvedValueOnce({ ...order, version: 5 }),
      save: vi.fn(async (value) => value),
    };
    const quote = { tipo_servicio: 'INDUSTRIAL_ETO' };
    const cotizacionesRepository = {
      findOneByOrFail: vi.fn().mockResolvedValue(quote),
    };
    const items = [{ id: 8, descripcion: 'Bata', cantidad: 5 }];
    const itemsRepository = { find: vi.fn().mockResolvedValue(items) };
    const materialsRepository = {
      delete: vi.fn(),
      insert: vi.fn(),
    };
    const cyclesRepository = { existsBy: vi.fn().mockResolvedValue(false) };
    const eventsRepository = { existsBy: vi.fn().mockResolvedValue(false) };
    const repositories: Record<string, unknown> = {
      OrdenServicio: ordersRepository,
      Cotizacion: cotizacionesRepository,
      CotizacionItem: itemsRepository,
      OrdenServicioMaterial: materialsRepository,
      OrdenServicioEvento: eventsRepository,
      CicloEsterilizacion: cyclesRepository,
    };
    const manager = {
      getRepository: (entity: { name: string }) => repositories[entity.name],
    };
    const dataSource = {
      transaction: vi.fn(async (callback) => callback(manager)),
    };
    const auditoriaService = { create: vi.fn().mockResolvedValue(undefined) };
    const service = new LogisticaService(
      ordersRepository as never,
      {} as never,
      dataSource as never,
      auditoriaService as never,
      {} as never,
    );

    await service.updateMateriales(
      12,
      {
        version: 4,
        materiales: [
          { cotizacion_item_id: 8, descripcion: 'Bata', cantidad: 7 },
        ],
      },
      19, serviceAccess,
    );

    expect(auditoriaService.create).toHaveBeenCalledWith(
      {
        usuario_id: 19,
        entidad: 'orden_servicio',
        entidad_id: 12,
        accion: 'editar',
        detalle: {
          version_anterior: 4,
          materiales: 1,
          discrepancias_cantidad: [
            {
              cotizacion_item_id: 8,
              descripcion: 'Bata',
              cantidad_cotizada: 5,
              cantidad_operativa: 7,
              diferencia: 2,
              tipo: 'exceso',
            },
          ],
        },
      },
      manager,
    );
    expect(quote).toEqual({ tipo_servicio: 'INDUSTRIAL_ETO' });
    expect(items).toEqual([
      { id: 8, descripcion: 'Bata', cantidad: 5 },
    ]);
  });
});

describe('LogisticaService order creation scope', () => {
  it('limits the source quote to the authorized scope', async () => {
    const findOne = vi.fn().mockResolvedValue(null);
    const manager = {
      getRepository: () => ({ findOne }),
    };
    const service = new LogisticaService(
      {} as never,
      {} as never,
      {
        transaction: async (work: (value: unknown) => Promise<unknown>) =>
          work(manager),
      } as never,
      {} as never,
      {} as never,
    );
    const access: PermissionContext = {
      permission: 'logistica.ordenes.crear',
      policy: { userId: 8, scopeIds: [7], ownScopeIds: [] },
      resourceScopeIds: [7],
    };

    await expect(
      service.createOrden(
        { cotizacion_id: 99, fecha_programada: '2026-11-10' },
        8,
        access,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    const options = findOne.mock.calls[0][0];
    expect(options.where).toHaveLength(1);
    expect(options.where[0]).toMatchObject({ id: 99 });
    expect(options.where[0].scope_id).toBeDefined();
  });

  it('autoriza la orden antes de listar documentos emitidos sin filtrar scope_id en DocumentoEmitido', async () => {
    const ordersRepository = {
      findOne: vi.fn().mockResolvedValue({ id: 12, scope_id: 7 }),
    };
    const documentosEmitidosRepository = {
      find: vi.fn().mockResolvedValue([{ id: 1, tipo: 'ORDEN', orden_id: 12 }]),
    };
    const service = new LogisticaService(
      ordersRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      documentosEmitidosRepository as never,
      {} as never,
    );
    const access: PermissionContext = {
      permission: 'logistica.ordenes.ver',
      policy: { userId: 8, scopeIds: [7], ownScopeIds: [] },
      resourceScopeIds: [7],
    };

    const result = await service.findDocumentosEmitidosPorOrden(12, access);

    expect(ordersRepository.findOne).toHaveBeenCalledTimes(1);
    expect(documentosEmitidosRepository.find).toHaveBeenCalledWith({
      where: { orden_id: 12 },
      order: { fecha_emision: 'DESC' },
    });
    expect(result).toHaveLength(1);
  });
});
