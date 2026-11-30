import type { PermissionContext } from '../rbac/rbac-authorization.service.js';
import { resourceWhere } from '../rbac/resource-access.js';
import { CicloParametroEvaluacion } from '../planta/entities/ciclo-parametro-evaluacion.entity.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuthService } from '../auth/auth.service.js';
import { CertificadosService } from '../certificados/certificados.service.js';
import {
  CicloEsterilizacion,
  EstadoCicloEsterilizacion,
} from '../planta/entities/ciclo-esterilizacion.entity.js';
import { ApproveCycleDto } from './dto/approve-cycle.dto.js';
import { RejectCycleDto } from './dto/reject-cycle.dto.js';
import { PdfGeneratorService } from '../pdf/pdf-generator.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { AccionAuditoria } from '../auditoria/entities/auditoria.entity.js';
import { AutorizarReprocesoDto } from '../planta/dto/autorizar-reproceso.dto.js';

@Injectable()
export class CalidadService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly authService: AuthService,
    private readonly certificadosService: CertificadosService,
    private readonly pdfGenerator: PdfGeneratorService,
    private readonly auditoriaService: AuditoriaService,
  ) {}

  async autorizarReproceso(id: number, dto: AutorizarReprocesoDto, usuarioId: number, access?: PermissionContext) {
    const motivo = dto.motivo?.trim();
    if (!motivo) throw new BadRequestException('Documente el motivo del reproceso');
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(CicloEsterilizacion);
      const cycle = await repository.findOne({
        where: access ? resourceWhere<CicloEsterilizacion>(access, { id }, 'operador_id') : { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!cycle) throw new NotFoundException(`Ciclo #${id} no encontrado`);
      if (cycle.estado !== EstadoCicloEsterilizacion.RECHAZADO) throw new ConflictException('Solo puede autorizarse el reproceso de un ciclo rechazado');
      if (cycle.operador_id === usuarioId) throw new ForbiddenException('El operador no puede autorizar el reproceso de su propio ciclo desde Calidad');
      if (cycle.reproceso_calidad_autorizado_por_id != null) throw new ConflictException('Calidad ya autorizó este reproceso');
      cycle.reproceso_calidad_autorizado_por_id = usuarioId;
      cycle.reproceso_calidad_autorizado_at = new Date();
      cycle.reproceso_calidad_motivo = motivo;
      const saved = await repository.save(cycle);
      await this.auditoriaService.create({
        scope_id: cycle.scope_id ?? undefined,
        usuario_id: usuarioId,
        entidad: 'ciclo',
        entidad_id: id,
        accion: AccionAuditoria.APROBAR,
        detalle: { tipo: 'reproceso_calidad', motivo },
      }, manager);
      return saved;
    });
  }

  findReprocesos(access: PermissionContext): Promise<CicloEsterilizacion[]> {
    return this.dataSource.getRepository(CicloEsterilizacion).find({
      where: resourceWhere<CicloEsterilizacion>(access, { estado: EstadoCicloEsterilizacion.RECHAZADO }, 'operador_id'),
      relations: { orden: true },
      select: {
        id: true,
        orden_id: true,
        estado: true,
        motivo_rechazo: true,
        reproceso_calidad_autorizado_por_id: true,
        reproceso_calidad_autorizado_at: true,
        reproceso_planta_autorizado_por_id: true,
        reproceso_planta_autorizado_at: true,
        orden: { id: true, consecutivo: true },
      },
      loadEagerRelations: false,
      order: { id: 'DESC' },
    });
  }

  findPendientes(access?: PermissionContext): Promise<CicloEsterilizacion[]> {
    return this.dataSource.getRepository(CicloEsterilizacion).find({
      where: access ? resourceWhere<CicloEsterilizacion>(access, {estado: EstadoCicloEsterilizacion.PENDIENTE_CALIDAD}, 'operador_id') : { estado: EstadoCicloEsterilizacion.PENDIENTE_CALIDAD },
      relations: [
        'orden',
        'orden.cotizacion',
        'orden.cotizacion.cliente',
        'operador',
      ],
      order: { fecha_proceso: 'ASC', id: 'ASC' },
    });
  }

  async findCicloPendiente(id: number, access?: PermissionContext): Promise<CicloEsterilizacion> {
    const cycle = await this.dataSource
      .getRepository(CicloEsterilizacion)
      .findOne({
        where: access ? resourceWhere<CicloEsterilizacion>(access, {id, estado: EstadoCicloEsterilizacion.PENDIENTE_CALIDAD}, 'operador_id') : { id, estado: EstadoCicloEsterilizacion.PENDIENTE_CALIDAD },
        relations: [
          'orden',
          'orden.cotizacion',
          'orden.cotizacion.cliente',
          'orden.cotizacion.items',
          'orden.materiales',
          'protocolo_version',
          'operador',
        ],
      });
    if (!cycle) {
      throw new NotFoundException(`Ciclo pendiente #${id} no encontrado`);
    }
    return cycle;
  }

  async aprobar(
    dto: ApproveCycleDto,
    aprobadorId: number,
    access?: PermissionContext,
    ip?: string,
    cargo?: string,
  ) {
    const passwordValida = await this.authService.verifyPassword(
      aprobadorId,
      dto.password,
    );
    if (!passwordValida) {
      await this.recordFailedAttempt({
        usuario_id: aprobadorId,
        entidad: 'ciclo',
        entidad_id: dto.ciclo_id,
        accion: AccionAuditoria.APROBAR,
        detalle: { resultado: 'fallido', causa: 'confirmacion_invalida' },
      });
      throw new ForbiddenException('La contraseña de Calidad no es válida');
    }

    let generatedPdfKey: string | null = null;
    try {
      return await this.dataSource.transaction(async (manager) => {
        const cycleRepository = manager.getRepository(CicloEsterilizacion);
        const cycle = await cycleRepository.findOne({
          where: access ? resourceWhere<CicloEsterilizacion>(access, {id: dto.ciclo_id}, 'operador_id') : { id: dto.ciclo_id },
          relations: [
            'orden',
            'orden.cotizacion',
            'orden.cotizacion.cliente',
            'orden.cotizacion.items',
            'orden.materiales',
            'protocolo_version',
            'operador',
          ],
          lock: { mode: 'pessimistic_write' },
        });
        if (!cycle) {
          throw new NotFoundException(`Ciclo #${dto.ciclo_id} no encontrado`);
        }
        if (cycle.operador_id === aprobadorId) throw new ForbiddenException('El operador no puede aprobar su propio ciclo');
        this.assertPending(cycle);

        const decidedAt = new Date();
        const certificate = await this.certificadosService.emitirDesdeCiclo(
          manager,
          cycle,
          aprobadorId,
          decidedAt,
          dto.evaluaciones,
        );
        generatedPdfKey = certificate.pdf_url;
        cycle.estado = EstadoCicloEsterilizacion.APROBADO;
        cycle.revisado_por = aprobadorId;
        cycle.revisado_en = decidedAt;
        cycle.motivo_rechazo = null;
        await cycleRepository.save(cycle);
        await this.auditoriaService.create(
          {
            scope_id: cycle.scope_id ?? undefined,
            usuario_id: aprobadorId,
            entidad: 'ciclo',
            entidad_id: cycle.id,
            accion: AccionAuditoria.APROBAR,
            detalle: {
              estado_anterior: EstadoCicloEsterilizacion.PENDIENTE_CALIDAD,
              estado_nuevo: cycle.estado,
              ...(ip ? { ip } : {}),
              ...(cargo ? { cargo } : {}),
            },
          },
          manager,
        );
        await this.auditoriaService.create(
          {
            scope_id: cycle.scope_id ?? undefined,
            usuario_id: aprobadorId,
            entidad: 'certificado',
            entidad_id: certificate.id,
            accion: AccionAuditoria.EMITIR,
            detalle: {
              ciclo_id: cycle.id,
              consecutivo: certificate.consecutivo,
            },
          },
          manager,
        );

        return certificate;
      });
    } catch (error) {
      await this.recordFailedAttempt({
        usuario_id: aprobadorId,
        entidad: 'ciclo',
        entidad_id: dto.ciclo_id,
        accion: AccionAuditoria.APROBAR,
        detalle: { resultado: 'fallido' },
      });
      if (generatedPdfKey) {
        try {
          await this.pdfGenerator.remove(generatedPdfKey);
        } catch {
          /* Preservar el error de la transacción. */
        }
      }
      throw error;
    }
  }

  async rechazar(
    dto: RejectCycleDto,
    revisorId: number,
    access?: PermissionContext,
    ip?: string,
    cargo?: string,
  ) {
    const motivo = dto.motivo.trim();
    if (!motivo) {
      await this.recordFailedAttempt({
        usuario_id: revisorId,
        entidad: 'ciclo',
        entidad_id: dto.ciclo_id,
        accion: AccionAuditoria.RECHAZAR,
        detalle: { resultado: 'fallido', causa: 'motivo_vacio' },
      });
      throw new BadRequestException('El motivo de rechazo es obligatorio');
    }

    try {
      return await this.dataSource.transaction(async (manager) => {
        const cycleRepository = manager.getRepository(CicloEsterilizacion);
        const cycle = await cycleRepository.findOne({
          where: access ? resourceWhere<CicloEsterilizacion>(access, {id: dto.ciclo_id}, 'operador_id') : { id: dto.ciclo_id },
          relations: ['protocolo_version'],
          lock: { mode: 'pessimistic_write' },
        });
        if (!cycle) {
          throw new NotFoundException(`Ciclo #${dto.ciclo_id} no encontrado`);
        }
        this.assertPending(cycle);

        if (dto.evaluaciones?.length) {
          const rows = cycle.protocolo_version?.especificaciones_json.filas as
            | { parametro: string; aplicable: boolean; opciones: string[] }[]
            | undefined;
          const entries = dto.evaluaciones;
          if (
            !rows ||
            new Set(entries.map((e) => e.parametro)).size !== entries.length ||
            entries.some(
              (e) =>
                !rows.some(
                  (r) =>
                    r.parametro === e.parametro &&
                    r.aplicable &&
                    r.opciones[e.opcion] !== undefined,
                ),
            )
          )
            throw new BadRequestException('Evaluaciones ajenas al protocolo');
          await manager
            .getRepository(CicloParametroEvaluacion)
            .insert(
              entries.map((e) => ({
                ciclo_id: cycle.id,
                parametro: e.parametro,
                criterio: e.criterio,
                evaluador_id: revisorId,
                evaluado_at: new Date(),
              })),
            );
        }
        cycle.estado = EstadoCicloEsterilizacion.RECHAZADO;
        cycle.revisado_por = revisorId;
        cycle.revisado_en = new Date();
        cycle.motivo_rechazo = motivo;
        const saved = await cycleRepository.save(cycle);
        await this.auditoriaService.create(
          {
            scope_id: cycle.scope_id ?? undefined,
            usuario_id: revisorId,
            entidad: 'ciclo',
            entidad_id: cycle.id,
            accion: AccionAuditoria.RECHAZAR,
            detalle: {
              estado_anterior: EstadoCicloEsterilizacion.PENDIENTE_CALIDAD,
              estado_nuevo: cycle.estado,
              evaluaciones: dto.evaluaciones ?? [],
              ...(ip ? { ip } : {}),
              ...(cargo ? { cargo } : {}),
            },
          },
          manager,
        );
        return saved;
      });
    } catch (error) {
      await this.recordFailedAttempt({
        usuario_id: revisorId,
        entidad: 'ciclo',
        entidad_id: dto.ciclo_id,
        accion: AccionAuditoria.RECHAZAR,
        detalle: { resultado: 'fallido' },
      });
      throw error;
    }
  }

  private async recordFailedAttempt(
    entry: Parameters<AuditoriaService['create']>[0],
  ) {
    try {
      await this.auditoriaService.create(entry);
    } catch {
      /* Preservar el error de dominio original. */
    }
  }

  private assertPending(cycle: CicloEsterilizacion): void {
    if (cycle.estado !== EstadoCicloEsterilizacion.PENDIENTE_CALIDAD) {
      throw new BadRequestException('El ciclo ya fue revisado');
    }
  }
}
