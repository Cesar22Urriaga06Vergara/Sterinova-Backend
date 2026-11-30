import { resourceWhere, creationScope } from '../rbac/resource-access.js';
import { CotizacionItem } from '../cotizaciones/entities/cotizacion-item.entity.js';
import { EstadoCotizacion } from '../cotizaciones/entities/estado-cotizacion.enum.js';
import {
  detectarDiscrepanciasCantidad,
  prepararMateriales,
  metodoOrden,
} from './materiales-orden.js';
import { UpdateMaterialesOrdenDto } from './dto/update-materiales-orden.dto.js';
import { OrdenServicioMaterial } from '../ordenes-servicio/entities/orden-servicio-material.entity.js';
import {
  EventoOrdenDatos,
  OrdenServicioEvento,
  TipoEventoOrden,
} from '../ordenes-servicio/entities/orden-servicio-evento.entity.js';
import { CicloEsterilizacion, EstadoCicloEsterilizacion } from '../planta/entities/ciclo-esterilizacion.entity.js';
import { CicloMaterialProcesado } from '../planta/entities/ciclo-material-procesado.entity.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, type EntityManager } from 'typeorm';
import { OrdenServicio } from '../ordenes-servicio/entities/orden-servicio.entity.js';
import { EstadoOrdenServicio } from '../ordenes-servicio/entities/estado-orden.enum.js';
import { Cotizacion } from '../cotizaciones/entities/cotizacion.entity.js';
import { CreateOrdenDto } from './dto/create-orden.dto.js';
import { UpdateEstadoOrdenDto } from './dto/update-estado-orden.dto.js';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, FindOptionsWhere } from 'typeorm';
import { SecuenciaConsecutivos } from '../documentos/entities/secuencia-consecutivos.entity.js';
import { siguienteConsecutivo } from '../documentos/consecutivo.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { AccionAuditoria } from '../auditoria/entities/auditoria.entity.js';
import { isDateString } from 'class-validator';
import type { PermissionContext } from '../rbac/rbac-authorization.service.js';
import { canAccessResource } from '../rbac/authorization-policy.js';
import { FormatoResolverService } from '../formatos-documentales/formato-resolver.service.js';
import { FormatoVersiones } from '../formatos-documentales/entities/formato-versiones.entity.js';
import { DocumentoEmitido } from './entities/documento-emitido.entity.js';
import { DocumentoEvento } from './entities/documento-evento.entity.js';
import { CreateDocumentoEmitidoDto } from './dto/create-documento-emitido.dto.js';
import { CreateDocumentoEventoDto } from './dto/documento-evento.dto.js';
import { ivaAmount } from '../tasas-fiscales/iva-amount.js';
import { Conductor } from './entities/conductor.entity.js';
import { ActaFase1Dto } from './dto/acta-fase1.dto.js';
import { ActaFase2Dto } from './dto/acta-fase2.dto.js';
import { CerrarActaDto } from './dto/cerrar-acta.dto.js';

const EVENTO_POR_ESTADO: Partial<
  Record<EstadoOrdenServicio, TipoEventoOrden>
> = {
  [EstadoOrdenServicio.RECOGIDO]: 'RECOGIDA',
  [EstadoOrdenServicio.EN_PLANTA]: 'RECEPCION_PLANTA',
  [EstadoOrdenServicio.ENTREGADO]: 'ENTREGA_CLIENTE',
};

const TRANSICIONES_ESTADO: Record<
  EstadoOrdenServicio,
  EstadoOrdenServicio[]
> = {
  [EstadoOrdenServicio.PENDIENTE]: [
    EstadoOrdenServicio.EN_RUTA,
    EstadoOrdenServicio.EN_PLANTA,
    EstadoOrdenServicio.CANCELADO,
  ],
  [EstadoOrdenServicio.EN_RUTA]: [
    EstadoOrdenServicio.RECOGIDO,
    EstadoOrdenServicio.CANCELADO,
  ],
  [EstadoOrdenServicio.RECOGIDO]: [
    EstadoOrdenServicio.EN_PLANTA,
    EstadoOrdenServicio.CANCELADO,
  ],
  [EstadoOrdenServicio.EN_PLANTA]: [
    EstadoOrdenServicio.CANCELADO,
  ],
  [EstadoOrdenServicio.PROCESADO]: [EstadoOrdenServicio.EN_PLANTA, EstadoOrdenServicio.ENTREGADO],
  [EstadoOrdenServicio.ENTREGADO]: [],
  [EstadoOrdenServicio.CANCELADO]: [],
};

function validarTransicionEstado(
  estadoActual: EstadoOrdenServicio,
  nuevoEstado: EstadoOrdenServicio,
) {
  if (estadoActual === nuevoEstado) return;

  const permitidos = TRANSICIONES_ESTADO[estadoActual] ?? [];
  if (!permitidos.includes(nuevoEstado)) {
    throw new BadRequestException(
      `Transición de estado no permitida: ${estadoActual} -> ${nuevoEstado}`,
    );
  }
}

function reprocesoDisponible(cycles: CicloEsterilizacion[]): boolean {
  return !cycles.some((cycle) => cycle.estado === EstadoCicloEsterilizacion.PENDIENTE_CALIDAD) &&
    cycles.some((cycle) => cycle.estado === EstadoCicloEsterilizacion.RECHAZADO &&
      cycle.reproceso_calidad_autorizado_por_id != null &&
      cycle.reproceso_planta_autorizado_por_id != null &&
      cycle.reproceso_calidad_autorizado_por_id !== cycle.reproceso_planta_autorizado_por_id &&
      !cycles.some((next) => next.ciclo_correccion_de_id === cycle.id));
}

@Injectable()
export class LogisticaService {
  constructor(
    @InjectRepository(OrdenServicio)
    private readonly ordenesRepository: Repository<OrdenServicio>,
    @InjectRepository(Cotizacion)
    private readonly cotizacionesRepository: Repository<Cotizacion>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auditoriaService: AuditoriaService,
    private readonly formatoResolver: FormatoResolverService,
    @InjectRepository(DocumentoEmitido)
    private readonly documentosEmitidosRepository: Repository<DocumentoEmitido>,
    @InjectRepository(DocumentoEvento)
    private readonly documentosEventosRepository: Repository<DocumentoEvento>,
  ) {}

  async createOrden(
    dto: CreateOrdenDto,
    usuarioId: number | null, access: PermissionContext): Promise<OrdenServicio> {
    // DATE stores a civil day: never truncate timestamps or shift time zones.
    if (
      typeof dto.fecha_programada !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(dto.fecha_programada) ||
      !isDateString(dto.fecha_programada, { strict: true })
    ) {
      throw new BadRequestException(
        'La fecha programada debe ser una fecha válida en formato YYYY-MM-DD, sin hora ni zona horaria',
      );
    }
    const saved = await this.dataSource.transaction(async (manager) => {
      const quotes = manager.getRepository(Cotizacion);
      const orders = manager.getRepository(OrdenServicio);
      const cotizacion = await quotes.findOne({
        where: resourceWhere<Cotizacion>(access, { id: dto.cotizacion_id }),
        lock: { mode: 'pessimistic_write' },
      });
      if (!cotizacion) throw new NotFoundException('Cotización no encontrada');
      if (cotizacion.estado !== EstadoCotizacion.ACEPTADA_CLIENTE) {
        throw new BadRequestException(
          'Solo se pueden generar órdenes desde cotizaciones ACEPTADA_CLIENTE (aceptadas por el cliente)',
        );
      }
      if (!dto.orden_compra_cliente?.trim()) {
        throw new BadRequestException(
          'La Orden de Compra del cliente es obligatoria para crear la orden',
        );
      }
      const formatos = dto.formatos ?? 'AMBOS';
      const [orderFormat, actaFormat] = await Promise.all([
        formatos !== 'ACTA' ? this.formatoResolver.resolveOrdenServicio(manager) : Promise.resolve(null),
        formatos !== 'ORDEN' ? this.formatoResolver.resolveActaServicio(manager) : Promise.resolve(null),
      ]);
      const year = new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        timeZone: 'America/Bogota',
      }).format(new Date());
      const name = `orden_servicio:${year}`;
      // Atomic initialization also serializes the first requests of a new year.
      await manager.query(
        'INSERT INTO secuencias_consecutivos (nombre, ultimo_valor) VALUES (?, 0) ON DUPLICATE KEY UPDATE nombre = VALUES(nombre)',
        [name],
      );
      const sequences = manager.getRepository(SecuenciaConsecutivos);
      const sequence = await sequences.findOne({
        where: { nombre: name },
        lock: { mode: 'pessimistic_write' },
      });
      if (!sequence)
        throw new Error('No se pudo inicializar la secuencia de órdenes');
      // Preserve the existing four-digit minimum for OS. COT/CER retain three.
      const { valor, numero } = siguienteConsecutivo(sequence.ultimo_valor, 4);
      // Explicit UPDATE avoids save() deciding to INSERT from an older
      // REPEATABLE READ snapshot during the first concurrent allocations.
      await manager.query(
        'UPDATE secuencias_consecutivos SET ultimo_valor = ? WHERE nombre = ?',
        [valor.toString(), name],
      );
      const actaSequenceName = `acta_servicio:${year}`;
      await manager.query(
        'INSERT INTO secuencias_consecutivos (nombre, ultimo_valor) VALUES (?, 0) ON DUPLICATE KEY UPDATE nombre = VALUES(nombre)',
        [actaSequenceName],
      );
      const actaSequence = await sequences.findOne({
        where: { nombre: actaSequenceName },
        lock: { mode: 'pessimistic_write' },
      });
      if (!actaSequence)
        throw new Error('No se pudo inicializar la secuencia de actas');
      const actaConsecutivo = siguienteConsecutivo(
        actaSequence.ultimo_valor,
        4,
      );
      await manager.query(
        'UPDATE secuencias_consecutivos SET ultimo_valor = ? WHERE nombre = ?',
        [actaConsecutivo.valor.toString(), actaSequenceName],
      );
      const items = await manager
        .getRepository(CotizacionItem)
        .find({ where: { cotizacion_id: dto.cotizacion_id } });
      const conductorRecoleccion = dto.conductor_recoleccion_id == null
        ? null
        : await manager.getRepository(Conductor).findOneBy({
            id: dto.conductor_recoleccion_id,
            scope_id: cotizacion.scope_id!,
            activo: true,
          });
      if (dto.conductor_recoleccion_id != null && !conductorRecoleccion) {
        throw new BadRequestException('El conductor debe estar activo y pertenecer al ámbito de la cotización');
      }
      const materiales = prepararMateriales(dto.materiales ?? [], items);
      for (const material of materiales) {
        const cotizado = items.find((item) => item.id === material.cotizacion_item_id);
        if (cotizado) material.descripcion = cotizado.descripcion;
      }
      // One quote may serve several orders (sedes or partial deliveries), but
      // the contracted quantity is never allocated twice (hoja de ruta D15).
      await this.assertSaldoDisponible(
        manager,
        dto.cotizacion_id,
        items,
        materiales,
      );
      const discrepancias = detectarDiscrepanciasCantidad(items, materiales);
      const savedOrder = await orders.save(
        orders.create({
          metodo_esterilizacion: metodoOrden(
            cotizacion.tipo_servicio,
            dto.metodo_esterilizacion ?? (cotizacion.metodo_esterilizacion === 'EtO' ? 'ETO' : cotizacion.metodo_esterilizacion === 'VAPOR' ? 'VAPOR' : undefined),
          ),
          consecutivo: `OS-${year}-${numero}`,
          cotizacion_id: dto.cotizacion_id,
          scope_id: creationScope(access, cotizacion.scope_id),
          creador_id: usuarioId,
          fecha_programada: dto.fecha_programada,
          estado: EstadoOrdenServicio.PENDIENTE,
          acta_consecutivo: formatos !== 'ORDEN' ? `AS-${year}-${actaConsecutivo.numero}` : null,
          formato_orden_version_id: orderFormat?.id ?? null,
          formato_acta_version_id: actaFormat?.id ?? null,
          generar_acta: formatos !== 'ORDEN',
          generar_orden: formatos !== 'ACTA',
          orden_compra_cliente: dto.orden_compra_cliente.trim(),
          conductor_asignado: conductorRecoleccion?.nombre_completo ?? dto.conductor_asignado ?? null,
          conductor_recoleccion_id: conductorRecoleccion?.id ?? null,
          vehiculo_placa: conductorRecoleccion?.placa_vehiculo ?? dto.vehiculo_placa ?? null,
          observaciones: dto.observaciones ?? null,
        }),
      );
      if (materiales.length)
        await manager.getRepository(OrdenServicioMaterial).insert(
          materiales.map((material) => ({
            ...material,
            orden_id: savedOrder.id,
          })),
        );
      if (discrepancias.length) {
        await this.auditoriaService.create(
          {
            usuario_id: usuarioId,
            entidad: 'orden_servicio',
            entidad_id: savedOrder.id,
            accion: AccionAuditoria.CREAR,
            detalle: { discrepancias_cantidad: discrepancias },
          },
          manager,
        );
      }
      return savedOrder;
    });
    return this.findOne(saved.id, access);
  }

  /**
   * Quantities already assigned to other orders of the same quote. Cancelled
   * orders release their quantities because they never entered the operation.
   */
  private async cantidadesAsignadas(
    manager: EntityManager,
    cotizacionId: number,
  ): Promise<Map<number, number>> {
    const rows = (await manager.query(
      `SELECT m.cotizacion_item_id AS item_id, SUM(m.cantidad) AS cantidad
         FROM ordenes_servicio_materiales m
         INNER JOIN ordenes_servicio o ON o.id = m.orden_id
        WHERE o.cotizacion_id = ? AND o.estado <> ?
        GROUP BY m.cotizacion_item_id`,
      [cotizacionId, EstadoOrdenServicio.CANCELADO],
    )) as Array<{ item_id: number | string; cantidad: number | string }>;
    return new Map(
      (rows ?? []).map((row) => [Number(row.item_id), Number(row.cantidad)]),
    );
  }

  /** The new order cannot allocate more than the pending contracted quantity. */
  private async assertSaldoDisponible(
    manager: EntityManager,
    cotizacionId: number,
    items: Array<{ id: number; cantidad: number; descripcion: string }>,
    materiales: Array<{
      cotizacion_item_id: number | null;
      cantidad: number;
      descripcion: string;
    }>,
  ): Promise<void> {
    const asignadas = await this.cantidadesAsignadas(manager, cotizacionId);
    for (const material of materiales) {
      if (material.cotizacion_item_id == null) continue;
      const item = items.find(
        (candidate) => candidate.id === material.cotizacion_item_id,
      );
      if (!item) continue;
      const cotizada = Number(item.cantidad);
      const pendiente =
        cotizada - (asignadas.get(material.cotizacion_item_id) ?? 0);
      if (material.cantidad > pendiente)
        throw new ConflictException(
          `La cantidad de «${material.descripcion}» excede el saldo pendiente de la cotización`,
        );
    }
  }

  async updateMateriales(
    id: number,
    dto: UpdateMaterialesOrdenDto,
    usuarioId: number, access: PermissionContext) {
    await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(OrdenServicio);
      const orden = await repository.findOne({
        where: resourceWhere<OrdenServicio>(access, { id }),
        lock: { mode: 'pessimistic_write' },
      });
      if (!orden) throw new NotFoundException('Orden no encontrada');
      if (orden.acta_fase >= 2 || orden.acta_cerrada_at) throw new ConflictException('La recepción del Acta está confirmada y sus datos están bloqueados');
      if (orden.version !== dto.version)
        throw new ConflictException(
          'La orden cambió; recargue antes de guardar',
        );
      if (
        [EstadoOrdenServicio.PROCESADO, EstadoOrdenServicio.CANCELADO].includes(
          orden.estado,
        ) ||
        (await manager
          .getRepository(OrdenServicioEvento)
          .existsBy({ orden_id: id })) ||
        (await manager
          .getRepository(CicloEsterilizacion)
          .existsBy({ orden_id: id }))
      ) {
        throw new ConflictException(
          'Los materiales están bloqueados después del registro del ciclo',
        );
      }
      const quote = await manager
        .getRepository(Cotizacion)
        .findOneByOrFail({ id: orden.cotizacion_id });
      for (const conductorId of [dto.conductor_recoleccion_id, dto.conductor_entrega_id]) {
        if (conductorId == null) continue;
        const driver = await manager.getRepository(Conductor).findOneBy({ id: conductorId, scope_id: orden.scope_id! });
        if (!driver || !driver.activo) throw new BadRequestException('El conductor debe estar activo y pertenecer al ámbito de la orden');
      }
      const items = await manager
        .getRepository(CotizacionItem)
        .find({ where: { cotizacion_id: orden.cotizacion_id } });
      const materiales = prepararMateriales(dto.materiales, items);
      const discrepancias = detectarDiscrepanciasCantidad(items, materiales);
      orden.metodo_esterilizacion = metodoOrden(
        quote.tipo_servicio,
        dto.metodo_esterilizacion ?? orden.metodo_esterilizacion ?? undefined,
      );
      for (const key of ['conductor_recoleccion_id','conductor_entrega_id','fecha_hora_recoleccion','lote_recoleccion','cajas_recibidas','cantidad_recibida','entregado_por_cliente','recibido_por_sterinova','fecha_hora_entrega','cajas_entregadas','cantidad_entregada','certificado_asociado','entregado_por_sterinova','recibido_por_cliente'] as const) {
        if (dto[key] !== undefined) Object.assign(orden, { [key]: dto[key] });
      }
      await manager
        .getRepository(OrdenServicioMaterial)
        .delete({ orden_id: id });
      await manager
        .getRepository(OrdenServicioMaterial)
        .insert(materiales.map((m) => ({ ...m, orden_id: id })));
      // Child-only edits must also invalidate optimistic versions of the header.
      orden.version = dto.version + 1;
      await repository.save(orden);
      await this.auditoriaService.create(
        {
          usuario_id: usuarioId,
          entidad: 'orden_servicio',
          entidad_id: id,
          accion: AccionAuditoria.EDITAR,
          detalle: {
            version_anterior: dto.version,
            materiales: materiales.length,
            discrepancias_cantidad: discrepancias,
          },
        },
        manager,
      );
    });
    return this.findOne(id, access);
  }

  async guardarFase1Acta(id: number, dto: ActaFase1Dto, usuarioId: number, access: PermissionContext) {
    await this.dataSource.transaction(async (manager) => {
      const orders = manager.getRepository(OrdenServicio);
      const order = await orders.findOne({ where: resourceWhere<OrdenServicio>(access, { id }), lock: { mode: 'pessimistic_write' } });
      if (!order) throw new NotFoundException('Orden no encontrada');
      if (order.acta_fase !== 1 || order.acta_cerrada_at) throw new ConflictException('La Fase 1 está bloqueada');
      if (order.version !== dto.version) throw new ConflictException('El Acta cambió; recargue antes de confirmar recepción');
      const linesRepo = manager.getRepository(OrdenServicioMaterial);
      const lines = await linesRepo.find({ where: { orden_id: id }, lock: { mode: 'pessimistic_write' } });
      this.validarLineasActa(lines, dto.materiales);
      await this.validarConductorActa(manager, order, dto.conductor_recoleccion_id);
      const byId = new Map(dto.materiales.map((line) => [line.material_id, line]));
      for (const line of lines) {
        const input = byId.get(line.id)!;
        line.lote = input.lote?.trim() || null;
        line.cantidad_recibida = input.cantidad_recibida;
        line.cajas_recibidas = input.cajas_recibidas;
      }
      await linesRepo.save(lines);
      order.fecha_hora_recoleccion = new Date(dto.fecha_hora_recoleccion);
      order.conductor_recoleccion_id = dto.conductor_recoleccion_id ?? null;
      order.entregado_por_cliente = dto.entregado_por_cliente.trim();
      order.recibido_por_sterinova = dto.recibido_por_sterinova?.trim() || null;
      order.observaciones_recepcion = dto.observaciones_recepcion?.trim() || null;
      order.acta_fase = 2;
      if ([EstadoOrdenServicio.PENDIENTE, EstadoOrdenServicio.EN_RUTA, EstadoOrdenServicio.RECOGIDO].includes(order.estado)) order.estado = EstadoOrdenServicio.EN_PLANTA;
      order.version = dto.version + 1;
      await orders.save(order);
      await this.auditoriaService.create({ usuario_id: usuarioId, entidad: 'orden_servicio', entidad_id: id, accion: AccionAuditoria.EDITAR, detalle: { acta_fase: 1, estado: 'CONFIRMADA', materiales: lines.length } }, manager);
    });
    return this.findOne(id, access);
  }

  async guardarFase2Acta(id: number, dto: ActaFase2Dto, usuarioId: number, access: PermissionContext) {
    await this.dataSource.transaction(async (manager) => {
      const orders = manager.getRepository(OrdenServicio);
      const order = await orders.findOne({ where: resourceWhere<OrdenServicio>(access, { id }), lock: { mode: 'pessimistic_write' } });
      if (!order) throw new NotFoundException('Orden no encontrada');
      if (order.estado === EstadoOrdenServicio.ENTREGADO) throw new ConflictException('La entrega ya fue registrada; no se puede modificar la Fase 2 del Acta');
      if (order.acta_fase !== 2 || order.acta_cerrada_at) throw new ConflictException('Confirme primero la recepción y complete Fase 2 en su orden actual');
      if (order.version !== dto.version) throw new ConflictException('El Acta cambió; recargue antes de guardar la entrega');
      const linesRepo = manager.getRepository(OrdenServicioMaterial);
      const lines = await linesRepo.find({ where: { orden_id: id }, lock: { mode: 'pessimistic_write' } });
      this.validarLineasActa(lines, dto.materiales);
      await this.validarConductorActa(manager, order, dto.conductor_entrega_id);
      const byId = new Map(dto.materiales.map((line) => [line.material_id, line]));
      for (const line of lines) {
        const input = byId.get(line.id)!;
        if (line.cantidad_recibida == null) throw new ConflictException('Complete las cantidades recibidas en Fase 1');
        if (input.cantidad_entregada > Number(line.cantidad_recibida)) throw new BadRequestException('La cantidad entregada no puede superar la recibida');
        line.cantidad_entregada = input.cantidad_entregada;
        line.cajas_entregadas = input.cajas_entregadas;
        line.visto_bueno = input.visto_bueno;
        line.devolucion_registrada = input.devolucion_registrada ?? false;
      }
      await linesRepo.save(lines);
      order.fecha_hora_entrega = new Date(dto.fecha_hora_entrega);
      order.conductor_entrega_id = dto.conductor_entrega_id ?? null;
      order.entregado_por_sterinova = dto.entregado_por_sterinova?.trim() || null;
      order.recibido_por_cliente = dto.recibido_por_cliente.trim();
      order.certificado_no = dto.certificado_no?.trim() || null;
      order.factura_no = dto.factura_no?.trim() || null;
      order.observaciones_cliente = dto.observaciones_cliente?.trim() || null;
      order.acta_fase = 3;
      order.version = dto.version + 1;
      await orders.save(order);
      await this.auditoriaService.create({ usuario_id: usuarioId, entidad: 'orden_servicio', entidad_id: id, accion: AccionAuditoria.EDITAR, detalle: { acta_fase: 2, estado: 'CONFIRMADA', materiales: lines.length } }, manager);
    });
    return this.findOne(id, access);
  }

  async cerrarActa(id: number, dto: CerrarActaDto, usuarioId: number, access: PermissionContext) {
    await this.dataSource.transaction(async (manager) => {
      const orders = manager.getRepository(OrdenServicio);
      const order = await orders.findOne({ where: resourceWhere<OrdenServicio>(access, { id }), lock: { mode: 'pessimistic_write' } });
      if (!order) throw new NotFoundException('Orden no encontrada');
      if (order.acta_fase !== 3 || order.acta_cerrada_at) throw new ConflictException('El Acta no está lista para cierre o ya está cerrada');
      if (order.version !== dto.version) throw new ConflictException('El Acta cambió; recargue antes de cerrar');
      const linesRepo = manager.getRepository(OrdenServicioMaterial);
      const lines = await linesRepo.find({ where: { orden_id: id }, lock: { mode: 'pessimistic_write' } });
      const hayDiferencia = lines.some((line) => Number(line.cantidad_entregada ?? 0) < Number(line.cantidad_recibida ?? 0) || line.devolucion_registrada);
      const tipo = dto.novedad_tipo;
      const motivo = dto.novedad_motivo?.trim() ?? '';
      if (hayDiferencia && (!tipo || !motivo)) throw new BadRequestException('Seleccione Entrega parcial o Devolución / Rechazo e indique el motivo para cerrar el Acta');
      if ((tipo && !motivo) || (!tipo && motivo)) throw new BadRequestException('El tipo de novedad y su motivo deben registrarse juntos');
      for (const line of lines) line.cantidad_devuelta = Number(Math.max(0, Number(line.cantidad_recibida ?? 0) - Number(line.cantidad_entregada ?? 0)).toFixed(3));
      await linesRepo.save(lines);
      order.novedad_tipo = tipo ?? null;
      order.novedad_motivo = motivo || null;
      order.acta_cerrada_at = new Date();
      order.version = dto.version + 1;
      await orders.save(order);
      await this.auditoriaService.create({ usuario_id: usuarioId, entidad: 'orden_servicio', entidad_id: id, accion: AccionAuditoria.EDITAR, detalle: { acta_fase: 3, acta_cerrada: true, novedad_tipo: tipo ?? null, devoluciones: lines.reduce((sum, line) => sum + Number(line.cantidad_devuelta), 0) } }, manager);
    });
    return this.findOne(id, access);
  }

  private validarLineasActa<T extends { material_id: number }>(lines: OrdenServicioMaterial[], inputs: T[]) {
    const ids = lines.map((line) => line.id);
    const submitted = inputs.map((line) => line.material_id);
    if (!ids.length || ids.length !== submitted.length || new Set(submitted).size !== submitted.length || submitted.some((id) => !ids.includes(id))) throw new BadRequestException('Incluya cada línea de la orden una sola vez');
  }

  private async validarConductorActa(manager: EntityManager, order: OrdenServicio, id: number) {
    const driver = await manager.getRepository(Conductor).findOneBy({ id, scope_id: order.scope_id!, activo: true });
    if (!driver) throw new BadRequestException('El conductor debe estar activo y pertenecer al ámbito de la orden');
  }

  async findAll(access: PermissionContext): Promise<Array<OrdenServicio & { reproceso_disponible: boolean }>> {
    const orders = await this.ordenesRepository.find({
      where: resourceWhere<OrdenServicio>(access),
      relations: [
        'cotizacion',
        'cotizacion.cliente',
        'cotizacion.items',
        'materiales',
        'eventos',
      ],
      order: { id: 'DESC' },
    });
    const processedIds = orders.filter((order) => order.estado === EstadoOrdenServicio.PROCESADO).map((order) => order.id);
    const cycles = processedIds.length ? await this.dataSource.getRepository(CicloEsterilizacion).find({
      where: { orden_id: In(processedIds) },
      select: ['id', 'orden_id', 'estado', 'ciclo_correccion_de_id', 'reproceso_calidad_autorizado_por_id', 'reproceso_planta_autorizado_por_id'],
    }) : [];
    return orders.map((order) => ({
      ...order,
      reproceso_disponible: order.estado === EstadoOrdenServicio.PROCESADO &&
        reprocesoDisponible(cycles.filter((cycle) => cycle.orden_id === order.id)),
    }));
  }

  async findOne(id: number, access: PermissionContext): Promise<OrdenServicio> {
    return this.readOrder(id, resourceWhere<OrdenServicio>(access, { id }));
  }

  private async readOrder(
    id: number,
    where: FindOptionsWhere<OrdenServicio> | FindOptionsWhere<OrdenServicio>[],
  ): Promise<OrdenServicio> {
    const orden = await this.ordenesRepository.findOne({
      where,
      relations: [
        'cotizacion',
        'cotizacion.cliente',
        'cotizacion.items',
        'materiales',
        'eventos',
      ],
    });
    if (!orden) {
      throw new NotFoundException(`Orden de servicio #${id} no encontrada`);
    }
    return orden;
  }

  async findOneForPdf(
    id: number,
    access: PermissionContext,
  ): Promise<OrdenServicio> {
    if (access?.permission !== 'logistica.ordenes.ver') {
      throw new ForbiddenException(
        'Falta contexto autorizado para consultar órdenes logísticas',
      );
    }

    // Historical orders may inherit their scope from the quote. Check both
    // records before returning the order to the PDF flow.
    const orden = await this.readOrder(id, { id });
    const quoteScope = orden.cotizacion?.scope_id ?? null;
    if (orden.cotizacion && quoteScope === null) {
      throw new NotFoundException(`Orden de servicio #${id} no encontrada`);
    }
    if (
      orden.scope_id !== null &&
      orden.scope_id !== undefined &&
      quoteScope !== null &&
      orden.scope_id !== quoteScope
    ) {
      throw new NotFoundException(`Orden de servicio #${id} no encontrada`);
    }

    const orderScope = orden.scope_id ?? quoteScope;
    const orderCreator =
      orden.creador_id ?? orden.cotizacion?.creador_id ?? null;
    if (
      !canAccessResource(access.policy, {
        scopeId: orderScope ?? null,
        creatorId: orderCreator,
      }) ||
      (quoteScope !== null &&
        !canAccessResource(access.policy, {
          scopeId: quoteScope,
          creatorId: orden.cotizacion?.creador_id ?? null,
        }))
    ) {
      throw new NotFoundException(`Orden de servicio #${id} no encontrada`);
    }
    return orden;
  }

  async updateEstado(
    id: number,
    dto: UpdateEstadoOrdenDto,
    usuarioId: number, access: PermissionContext): Promise<OrdenServicio> {
    if (!Object.values(EstadoOrdenServicio).includes(dto.estado)) {
      throw new BadRequestException('Estado de orden inválido');
    }

    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(OrdenServicio);
      const orden = await repository.findOne({
        where: resourceWhere<OrdenServicio>(access, { id }),
        lock: { mode: 'pessimistic_write' },
      });
      if (!orden)
        throw new NotFoundException(`Orden de servicio #${id} no encontrada`);
      const estadoAnterior = orden.estado;
      if (dto.estado === EstadoOrdenServicio.PROCESADO) {
        throw new BadRequestException(
          'El estado PROCESADO solo se registra al crear un ciclo de esterilización',
        );
      }
      validarTransicionEstado(estadoAnterior, dto.estado);
      if (estadoAnterior === dto.estado) {
        throw new ConflictException(
          `La orden ya se encuentra en estado ${dto.estado}`,
        );
      }
      const esReproceso = estadoAnterior === EstadoOrdenServicio.PROCESADO && dto.estado === EstadoOrdenServicio.EN_PLANTA;
      if (esReproceso) {
        const cycles = await manager.getRepository(CicloEsterilizacion).find({ where: { orden_id: id } });
        if (!reprocesoDisponible(cycles)) {
          throw new ConflictException('Solo se puede reabrir la orden si hay un ciclo rechazado con aprobación de Calidad y Planta y ninguno pendiente de Calidad');
        }
      }
      if (dto.estado === EstadoOrdenServicio.ENTREGADO && (orden.acta_fase ?? 1) < 3) {
        throw new ConflictException('Confirme la Fase 2 del Acta antes de entregar la orden');
      }
      if (
        dto.estado === EstadoOrdenServicio.ENTREGADO &&
        orden.metodo_esterilizacion
      ) {
        const cycles = await manager.getRepository(CicloEsterilizacion).find({
          where: { orden_id: id },
          relations: ['certificado'],
        });
        const approved = cycles.filter((cycle) => cycle.estado === EstadoCicloEsterilizacion.APROBADO);
        if (!approved.length || cycles.some((cycle) =>
          cycle.estado !== EstadoCicloEsterilizacion.APROBADO && cycle.estado !== EstadoCicloEsterilizacion.RECHAZADO ||
          cycle.estado === EstadoCicloEsterilizacion.APROBADO && (!cycle.certificado || cycle.certificado.estado !== 'Aprobado')
        )) {
          throw new ConflictException(
            'No se puede entregar la orden: los ciclos vigentes deben estar aprobados y certificados',
          );
        }
        const [materials, processed] = await Promise.all([
          manager.getRepository(OrdenServicioMaterial).find({ where: { orden_id: id } }),
          manager.getRepository(CicloMaterialProcesado).find({ where: { ciclo_id: In(approved.map((cycle) => cycle.id)) } }),
        ]);
        const totals = new Map<number, number>();
        for (const row of processed) totals.set(row.orden_servicio_material_id, (totals.get(row.orden_servicio_material_id) ?? 0) + Number(row.cantidad_procesada));
        if (!materials.length || materials.some((material) => (totals.get(material.id) ?? 0) < Number(material.cantidad_recibida ?? material.cantidad))) {
          throw new ConflictException('No se puede entregar la orden: faltan cantidades aprobadas tras el reproceso');
        }
      }
      const eventoTipo = esReproceso ? 'REPROCESO' : EVENTO_POR_ESTADO[dto.estado];
      let eventoDatos: EventoOrdenDatos | undefined;
      if (eventoTipo) {
        const evento = dto.evento;
        if (!evento || !evento.responsable.trim()) {
          throw new BadRequestException(
            'El hito requiere registrar el responsable y los datos reales del evento',
          );
        }
        const orderMaterials = await manager
          .getRepository(OrdenServicioMaterial)
          .find({ where: { orden_id: id } });
        const submittedIds = evento.materiales.map(
          ({ material_id }) => material_id,
        );
        const expectedIds = new Set(orderMaterials.map(({ id: materialId }) => materialId));
        if (
          !orderMaterials.length ||
          submittedIds.length !== expectedIds.size ||
          new Set(submittedIds).size !== submittedIds.length ||
          submittedIds.some((materialId) => !expectedIds.has(materialId))
        ) {
          throw new BadRequestException(
            'Registre una cantidad para cada material de la orden, sin repetir materiales',
          );
        }
        if (eventoTipo === 'ENTREGA_CLIENTE') {
          const received = new Map(orderMaterials.map(({ id, cantidad, cantidad_recibida }) => [id, Number(cantidad_recibida ?? cantidad)]));
          if (evento.materiales.some(({ material_id, cantidad }) =>
            cantidad > received.get(material_id)!,
          ))
            throw new BadRequestException(
              'La cantidad entregada no puede superar la cantidad recibida',
            );
          const actaLines = new Map(orderMaterials.map((line) => [line.id, line]));
          if (evento.materiales.some(({ material_id, cantidad, cajas }) => {
            const line = actaLines.get(material_id);
            return line?.cantidad_entregada == null ||
              Number(line.cantidad_entregada) !== Number(cantidad) ||
              (cajas != null && Number(line.cajas_entregadas) !== Number(cajas));
          }) || (Boolean(evento.recibido_por?.trim()) && evento.recibido_por?.trim() !== orden.recibido_por_cliente?.trim())) {
            throw new ConflictException('El evento de entrega debe coincidir con la Fase 2 del Acta');
          }
        }
        eventoDatos = {
          responsable: evento.responsable.trim(),
          recibido_por: evento.recibido_por?.trim() || null,
          entregado_por: evento.entregado_por?.trim() || null,
          transportista: evento.transportista?.trim() || null,
          observaciones: evento.observaciones?.trim() || null,
          materiales: evento.materiales.map((material) => ({
            material_id: material.material_id,
            cantidad: material.cantidad,
            cajas: material.cajas,
          })),
        };
        if (
          eventoTipo === 'RECEPCION_PLANTA' &&
          !eventoDatos.recibido_por
        ) {
          throw new BadRequestException(
            'Indique quién recibió el material en planta',
          );
        }
        if (
          eventoTipo === 'ENTREGA_CLIENTE' &&
          !eventoDatos.recibido_por
        ) {
          throw new BadRequestException(
            'Indique quién recibió el material por parte del cliente',
          );
        }
      }
      orden.estado = dto.estado;
      const saved = await repository.save(orden);
      if (eventoTipo && eventoDatos) {
        await manager.getRepository(OrdenServicioEvento).save(
          manager.getRepository(OrdenServicioEvento).create({
            orden_id: orden.id,
            tipo: eventoTipo,
            ocurrido_at: new Date(),
            usuario_id: usuarioId,
            datos_json: eventoDatos,
          }),
        );
      }
      await this.auditoriaService.create(
        {
          usuario_id: usuarioId,
          entidad: 'orden_servicio',
          entidad_id: id,
          accion: AccionAuditoria.CAMBIAR_ESTADO,
          detalle: {
            estado_anterior: estadoAnterior,
            estado_nuevo: dto.estado,
            evento: eventoTipo ?? null,
          },
        },
        manager,
      );
      return saved;
    });
  }

  async buildPdfSnapshot(
    orden: OrdenServicio,
    tipo: 'ORDEN_SERVICIO' | 'ACTA_SERVICIO',
  ): Promise<Record<string, any>> {
    const cliente = orden.cotizacion?.cliente;
    if (!cliente) {
      throw new InternalServerErrorException(
        'La orden no tiene un cliente asociado para generar el documento',
      );
    }
    if ((tipo === 'ACTA_SERVICIO' && orden.generar_acta === false) || (tipo === 'ORDEN_SERVICIO' && orden.generar_orden === false)) {
      throw new BadRequestException('Este formato no fue seleccionado para la orden');
    }

    const pinnedFormatId =
      tipo === 'ORDEN_SERVICIO'
        ? orden.formato_orden_version_id
        : orden.formato_acta_version_id;
    const formatVersion: FormatoVersiones = pinnedFormatId
      ? await this.formatoResolver.resolvePinnedVersion(pinnedFormatId)
      : tipo === 'ORDEN_SERVICIO'
        ? await this.formatoResolver.resolveOrdenServicio()
        : await this.formatoResolver.resolveActaServicio();
    const configuration = formatVersion.configuracion_json;
    const quoteItems = orden.cotizacion?.items ?? [];
    const materialSubtotal = (orden.materiales ?? []).reduce((sum, material) => {
      const item = quoteItems.find((candidate) => candidate.id === material.cotizacion_item_id);
      const quantity = tipo === 'ACTA_SERVICIO' ? Number(material.cantidad_entregada ?? 0) : Number(material.cantidad);
      return sum + (item ? quantity * Number(item.valor_unitario) : 0);
    }, 0);
    const transport = orden.cotizacion?.aplica_transporte ? Number(orden.cotizacion.valor_transporte ?? 0) : 0;
    const subtotalReal = Number((materialSubtotal + (tipo === 'ACTA_SERVICIO' ? 0 : transport)).toFixed(2));
    const ivaReal = ivaAmount(tipo === 'ACTA_SERVICIO' ? materialSubtotal + transport : subtotalReal, orden.cotizacion?.iva_tasa ?? '0.19');
    const totalReal = Number((subtotalReal + ivaReal + (tipo === 'ACTA_SERVICIO' ? transport : 0)).toFixed(2));
    const conductorIds = [orden.conductor_recoleccion_id, orden.conductor_entrega_id].filter((id): id is number => typeof id === 'number');
    const conductoresRuta = conductorIds.length
      ? await this.ordenesRepository.manager.getRepository(Conductor).findBy({ id: In(conductorIds) })
      : [];

    return {
      documento: {
        tipo,
        consecutivo:
          tipo === 'ACTA_SERVICIO'
            ? orden.acta_consecutivo ?? null
            : orden.consecutivo,
        fecha_programada: orden.fecha_programada,
        observaciones: orden.observaciones ?? null,
      },
      formato: {
        id: formatVersion.id,
        codigo: configuration.document_code,
        version: formatVersion.version,
        fecha_version:
          formatVersion.fecha_version ?? configuration.version_date ?? null,
        renderer_key: formatVersion.renderer_key,
        configuracion_json: configuration,
      },
      cliente: {
        razon_social: cliente.razon_social,
        direccion: cliente.direccion,
        nit: cliente.nit,
        telefono: cliente.telefono,
        email: cliente.email,
        contacto: cliente.contacto,
        cargo: cliente.cargo,
        ciudad: cliente.ciudad,
      },
      cotizacion: {
        tipo_servicio: orden.cotizacion?.tipo_servicio,
        metodo_esterilizacion: orden.cotizacion?.metodo_esterilizacion,
        aplica_esterilizacion: orden.cotizacion?.aplica_esterilizacion,
        aplica_empaque: orden.cotizacion?.aplica_empaque,
        aplica_transporte: orden.cotizacion?.aplica_transporte,
        valor_transporte: orden.cotizacion?.valor_transporte,
        subtotal: subtotalReal,
        iva_tasa: orden.cotizacion?.iva_tasa,
        iva: ivaReal,
        total: totalReal,
        items: quoteItems.map((item) => ({
          id: item.id,
          descripcion: item.descripcion,
          unidad: item.unidad,
          cantidad: item.cantidad,
          valor_unitario: item.valor_unitario,
          valor_total: item.valor_total,
        })),
      },
      orden: {
        consecutivo: orden.consecutivo,
        fecha_programada: orden.fecha_programada,
        metodo_esterilizacion: orden.metodo_esterilizacion,
        conductor_asignado: orden.conductor_asignado ?? null,
        vehiculo_placa: orden.vehiculo_placa ?? null,
        conductor_recoleccion_id: orden.conductor_recoleccion_id ?? null,
        conductor_entrega_id: orden.conductor_entrega_id ?? null,
        fecha_hora_recoleccion: orden.fecha_hora_recoleccion ?? null,
        lote_recoleccion: orden.lote_recoleccion ?? null,
        cajas_recibidas: orden.cajas_recibidas ?? null,
        cantidad_recibida: orden.cantidad_recibida ?? null,
        entregado_por_cliente: orden.entregado_por_cliente ?? null,
        recibido_por_sterinova: orden.recibido_por_sterinova ?? null,
        fecha_hora_entrega: orden.fecha_hora_entrega ?? null,
        cajas_entregadas: orden.cajas_entregadas ?? null,
        cantidad_entregada: orden.cantidad_entregada ?? null,
        certificado_asociado: orden.certificado_asociado ?? null,
        entregado_por_sterinova: orden.entregado_por_sterinova ?? null,
        recibido_por_cliente: orden.recibido_por_cliente ?? null,
        acta_fase: orden.acta_fase ?? 1,
        acta_cerrada_at: orden.acta_cerrada_at ?? null,
        certificado_no: orden.certificado_no ?? orden.certificado_asociado ?? null,
        factura_no: orden.factura_no ?? null,
        novedad_tipo: orden.novedad_tipo ?? null,
        novedad_motivo: orden.novedad_motivo ?? null,
        conductores_ruta: {
          recoleccion: conductoresRuta.find((c) => c.id === orden.conductor_recoleccion_id) ?? null,
          entrega: conductoresRuta.find((c) => c.id === orden.conductor_entrega_id) ?? null,
        },
        observaciones: orden.observaciones ?? null,
        observaciones_recepcion: orden.observaciones_recepcion ?? null,
        observaciones_cliente: orden.observaciones_cliente ?? null,
      },
      materiales: (orden.materiales ?? []).map((material) => ({
        id: material.id,
        descripcion: material.descripcion,
        referencia: material.referencia ?? null,
        lote: material.lote ?? null,
        cantidad: material.cantidad,
        cantidad_recibida: material.cantidad_recibida ?? null,
        cajas_recibidas: material.cajas_recibidas ?? null,
        cantidad_entregada: material.cantidad_entregada ?? null,
        cajas_entregadas: material.cajas_entregadas ?? null,
        visto_bueno: material.visto_bueno ?? null,
        devolucion_registrada: material.devolucion_registrada ?? false,
        cantidad_devuelta: material.cantidad_devuelta ?? 0,
        cotizacion_item_id: material.cotizacion_item_id,
        posicion: material.posicion,
        valor_unitario_pactado: quoteItems.find((item) => item.id === material.cotizacion_item_id)?.valor_unitario ?? null,
        cantidad_cotizada: quoteItems.find((item) => item.id === material.cotizacion_item_id)?.cantidad ?? null,
        valor_total_real: Number((Number(tipo === 'ACTA_SERVICIO' ? material.cantidad_entregada ?? 0 : material.cantidad) * Number(quoteItems.find((item) => item.id === material.cotizacion_item_id)?.valor_unitario ?? 0)).toFixed(2)),
      })),
      eventos: (orden.eventos ?? [])
        .slice()
        .sort(
          (left, right) =>
            left.ocurrido_at.getTime() - right.ocurrido_at.getTime(),
        )
        .map((evento) => ({
          tipo: evento.tipo,
          ocurrido_at: evento.ocurrido_at.toISOString(),
          ...evento.datos_json,
        })),
    };
  }

  /**
   * Approved quotes that still have pending quantity to deliver. A quote can
   * serve several orders (sedes or partial deliveries), so availability is
   * derived from the pending balance, not from the existence of an order.
   */
  async findCotizacionesAprobadasConSaldo(
    access: PermissionContext,
  ): Promise<Cotizacion[]> {
    const aprobadas = await this.cotizacionesRepository.find({
      where: resourceWhere<Cotizacion>(access, { estado: EstadoCotizacion.ACEPTADA_CLIENTE }),
      relations: ['cliente', 'items'],
      order: { id: 'DESC' },
    });

    const asignadas = await this.cantidadesAsignadasPorCotizacion();

    return aprobadas.filter((cotizacion) =>
      (cotizacion.items ?? []).some((item) => {
        const pendiente =
          Number(item.cantidad) - (asignadas.get(`${cotizacion.id}:${item.id}`) ?? 0);
        return pendiente > 0;
      }),
    );
  }

  private async cantidadesAsignadasPorCotizacion(): Promise<Map<string, number>> {
    const rows = (await this.dataSource.query(
      `SELECT o.cotizacion_id AS cotizacion_id, m.cotizacion_item_id AS item_id, SUM(m.cantidad) AS cantidad
         FROM ordenes_servicio_materiales m
         INNER JOIN ordenes_servicio o ON o.id = m.orden_id
        WHERE o.estado <> ?
        GROUP BY o.cotizacion_id, m.cotizacion_item_id`,
      [EstadoOrdenServicio.CANCELADO],
    )) as Array<{
      cotizacion_id: number | string;
      item_id: number | string;
      cantidad: number | string;
    }>;
    return new Map(
      (rows ?? []).map((row) => [
        `${row.cotizacion_id}:${row.item_id}`,
        Number(row.cantidad),
      ]),
    );
  }

  findDocumentoEmitido(
    tipo: 'ORDEN' | 'ACTA',
    consecutivo: string,
  ): Promise<DocumentoEmitido | null> {
    return this.documentosEmitidosRepository.findOne({
      where: { tipo, consecutivo },
    });
  }

  async upsertDocumentoEmitido(
    dto: CreateDocumentoEmitidoDto,
    usuarioId: number,
    pdfHash?: string | null,
  ): Promise<DocumentoEmitido> {
    return this.dataSource.transaction(async (manager) => {
      const documentosRepo = manager.getRepository(DocumentoEmitido);
      const eventosRepo = manager.getRepository(DocumentoEvento);

      const existente = await documentosRepo.findOne({
        where: { tipo: dto.tipo, consecutivo: dto.consecutivo },
        lock: { mode: 'pessimistic_write' },
      });
      if (!existente) {
        const emitido = documentosRepo.create({
          tipo: dto.tipo,
          consecutivo: dto.consecutivo,
          formato_version_id: dto.formato_version_id,
          snapshot_json: dto.snapshot_json,
          pdf_storage_key: dto.pdf_storage_key ?? null,
          pdf_hash: pdfHash ?? null,
          fecha_emision: new Date(dto.fecha_emision),
          usuario_id: usuarioId,
          estado: dto.estado ?? 'EMITIDO',
          orden_id: dto.orden_id ?? null,
        });
        const saved = await documentosRepo.save(emitido);
        await eventosRepo.save(
          eventosRepo.create({
            documento_emitido_id: saved.id,
            tipo_evento: 'EMISION',
            usuario_id: usuarioId,
            fecha: new Date(dto.fecha_emision),
            motivo: 'Emisión inicial del documento',
            datos_json: { consecutivo: dto.consecutivo, tipo: dto.tipo },
          }),
        );
        await this.auditoriaService.create(
          {
            usuario_id: usuarioId,
            entidad: 'documento_emitido',
            entidad_id: saved.id,
            accion: AccionAuditoria.CREAR,
            detalle: {
              tipo: dto.tipo,
              consecutivo: dto.consecutivo,
              estado: saved.estado,
            },
          },
          manager,
        );
        return saved;
      }

      existente.formato_version_id = dto.formato_version_id;
      existente.snapshot_json = dto.snapshot_json;
      existente.pdf_storage_key = dto.pdf_storage_key ?? existente.pdf_storage_key;
      existente.pdf_hash = pdfHash ?? existente.pdf_hash;
      existente.fecha_emision = new Date(dto.fecha_emision);
      existente.usuario_id = usuarioId;
      existente.estado = dto.estado ?? 'EMITIDO';
      const updated = await documentosRepo.save(existente);

      await eventosRepo.save(
        eventosRepo.create({
          documento_emitido_id: updated.id,
          tipo_evento: 'CORRECCION',
          usuario_id: usuarioId,
          fecha: new Date(dto.fecha_emision),
          motivo: 'Actualización de documento emitido tras cambios en la orden/acta',
          datos_json: { consecutivo: dto.consecutivo, tipo: dto.tipo, pdf_hash: pdfHash ?? null },
        }),
      );
      await this.auditoriaService.create(
        {
          usuario_id: usuarioId,
          entidad: 'documento_emitido',
          entidad_id: updated.id,
          accion: AccionAuditoria.EDITAR,
          detalle: {
            tipo: dto.tipo,
            consecutivo: dto.consecutivo,
            estado: updated.estado,
          },
        },
        manager,
      );
      return updated;
    });
  }

  async crearDocumentoEmitido(
    dto: CreateDocumentoEmitidoDto,
    usuarioId: number,
    pdfHash?: string | null,
  ): Promise<DocumentoEmitido> {
    return this.dataSource.transaction(async (manager) => {
      const documentosRepo = manager.getRepository(DocumentoEmitido);
      const eventosRepo = manager.getRepository(DocumentoEvento);

      const existente = await documentosRepo.findOne({
        where: { tipo: dto.tipo, consecutivo: dto.consecutivo },
      });
      if (existente)
        throw new ConflictException(
          `Ya existe un documento emitido ${dto.tipo} con consecutivo ${dto.consecutivo}`,
        );

      const emitido = documentosRepo.create({
        tipo: dto.tipo,
        consecutivo: dto.consecutivo,
        formato_version_id: dto.formato_version_id,
        snapshot_json: dto.snapshot_json,
        pdf_storage_key: dto.pdf_storage_key ?? null,
        pdf_hash: pdfHash ?? null,
        fecha_emision: new Date(dto.fecha_emision),
        usuario_id: dto.usuario_id,
        estado: dto.estado ?? 'EMITIDO',
        orden_id: dto.orden_id ?? null,
      });
      const saved = await documentosRepo.save(emitido);

      await eventosRepo.save(
        eventosRepo.create({
          documento_emitido_id: saved.id,
          tipo_evento: 'EMISION',
          usuario_id: dto.usuario_id,
          fecha: new Date(dto.fecha_emision),
          motivo: 'Emisión inicial del documento',
          datos_json: { consecutivo: dto.consecutivo, tipo: dto.tipo },
        }),
      );

      await this.auditoriaService.create(
        {
          usuario_id: dto.usuario_id,
          entidad: 'documento_emitido',
          entidad_id: saved.id,
          accion: AccionAuditoria.CREAR,
          detalle: {
            tipo: dto.tipo,
            consecutivo: dto.consecutivo,
            estado: saved.estado,
          },
        },
        manager,
      );

      return saved;
    });
  }

  async findDocumentosEmitidosPorOrden(
    ordenId: number,
    access: PermissionContext,
  ): Promise<DocumentoEmitido[]> {
    await this.findOne(ordenId, access);
    return this.documentosEmitidosRepository.find({
      where: { orden_id: ordenId },
      order: { fecha_emision: 'DESC' },
    });
  }

  async registrarEventoDocumento(
    documentoEmitidoId: number,
    dto: CreateDocumentoEventoDto,
  ): Promise<DocumentoEvento> {
    const documento = await this.documentosEmitidosRepository.findOne({
      where: { id: documentoEmitidoId },
    });
    if (!documento)
      throw new NotFoundException(
        `Documento emitido #${documentoEmitidoId} no encontrado`,
      );

    return this.dataSource.transaction(async (manager) => {
      const eventosRepo = manager.getRepository(DocumentoEvento);

      // Anulación o corrección invalida el documento anterior
      if (dto.tipo_evento === 'ANULACION') {
        documento.estado = 'ANULADO';
      } else if (dto.tipo_evento === 'CORRECCION') {
        documento.estado = 'CORREGIDO';
      }
      await manager.getRepository(DocumentoEmitido).save(documento);

      const evento = eventosRepo.create({
        documento_emitido_id: documentoEmitidoId,
        tipo_evento: dto.tipo_evento,
        usuario_id: dto.usuario_id,
        fecha: new Date(dto.fecha),
        motivo: dto.motivo ?? null,
        datos_json: dto.datos_json ?? null,
      });
      const saved = await eventosRepo.save(evento);

      await this.auditoriaService.create(
        {
          usuario_id: dto.usuario_id,
          entidad: 'documento_evento',
          entidad_id: saved.id,
          accion: AccionAuditoria.CREAR,
          detalle: {
            documentoEmitidoId: documentoEmitidoId,
            tipo_evento: dto.tipo_evento,
            estado_nuevo: documento.estado,
          },
        },
        manager,
      );

      return saved;
    });
  }
}
