import type { PermissionContext } from '../rbac/rbac-authorization.service.js';
import { BadRequestException } from '@nestjs/common';
import { fechaVencimiento } from './fecha-vencimiento.js';
import { fechaHoyBogota } from '../common/fecha-bogota.js';
import { AuthService } from '../auth/auth.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { AccionAuditoria } from '../auditoria/entities/auditoria.entity.js';
import type { AnularCertificadoDto } from './dto/anular-certificado.dto.js';
import { prepararInformacionTecnica } from './informacion-tecnica.js';
import { CicloParametroEvaluacion } from '../planta/entities/ciclo-parametro-evaluacion.entity.js';
import type { EvaluacionParametro } from '../common/evaluacion-parametro.js';
import { siguienteConsecutivo } from '../documentos/consecutivo.js';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import {
  In,
  type DataSource,
  type EntityManager,
  type FindOptionsWhere,
  type Repository,
} from 'typeorm';
import { CertificadoEsterilizacion } from './entities/certificado-esterilizacion.entity.js';
import { SecuenciaConsecutivos } from '../documentos/entities/secuencia-consecutivos.entity.js';
import { CicloEsterilizacion } from '../planta/entities/ciclo-esterilizacion.entity.js';
import { CicloMaterialProcesado } from '../planta/entities/ciclo-material-procesado.entity.js';
import { FormatoResolverService } from '../formatos-documentales/formato-resolver.service.js';
import {
  PDF_RENDERER_VERSION,
  rendererVersionFor,
  PdfGeneratorService,
} from '../pdf/pdf-generator.service.js';
import { User } from '../users/entities/user.entity.js';
import {
  CICLO_OPERATIVO,
  COTIZACION_CON_ITEMS,
  ORDEN_CON_COTIZACION,
  USUARIO_OPERATIVO,
} from '../common/proyeccion-operativa.js';

const SEQUENCE_NAME = 'certificado_esterilizacion';
/**
 * Operational projection: Calidad executes on technical data, not on the
 * commercial terms of the quote. Items are loaded without unit prices and the
 * eager loading of the quote items is disabled.
 */
const CERTIFICATE_OPERATIVO = {
  id: true,
  elaborado_por_id: true,
  verificado_por_id: true,
  elaborado_at: true,
  verificado_at: true,
  fecha_esterilizacion: true,
  fecha_vencimiento: true,
  consecutivo: true,
  token_publico: true,
  ciclo_id: true,
  orden_id: true,
  equipo: true,
  ciclo: true,
  parametros_tecnicos: true,
  controles_biologicos: true,
  estado: true,
  motivo_anulacion: true,
  anulado_por_id: true,
  anulado_at: true,
  aprobador_id: true,
  aprobado_at: true,
  version_formato_id: true,
  snapshot_datos: true,
  pdf_url: true,
  hash_pdf: true,
  pdf_renderer_version: true,
  fecha_emision: true,
  created_at: true,
} as const;

const CERTIFICATE_RELATIONS = {
  cicloEsterilizacion: {
    orden: { cotizacion: { cliente: true, items: true }, materiales: true },
    operador: true,
  },
  aprobador: true,
} as const;

const CERTIFICATE_SELECT = {
  ...CERTIFICATE_OPERATIVO,
  cicloEsterilizacion: {
    ...CICLO_OPERATIVO,
    orden: {
      ...ORDEN_CON_COTIZACION,
      cotizacion: COTIZACION_CON_ITEMS,
    },
    operador: USUARIO_OPERATIVO,
  },
  aprobador: USUARIO_OPERATIVO,
} as const;

/**
 * El certificado no duplica ámbito: se autoriza por el ciclo que lo originó.
 * Registros sin ámbito, o con un ámbito no concedido, quedan denegados.
 */
export function certificateWhere(
  access: PermissionContext,
  id?: number,
): FindOptionsWhere<CertificadoEsterilizacion>[] {
  if (!access) throw new ForbiddenException('Falta contexto autorizado de certificados');
  const { scopeIds, ownScopeIds, userId } = access.policy;
  if (userId === null || !Number.isSafeInteger(userId) || userId < 1)
    throw new ForbiddenException('Falta contexto autorizado de certificados');
  const base = id === undefined ? {} : { id };
  const branches: FindOptionsWhere<CertificadoEsterilizacion>[] = [];
  if (scopeIds.length)
    branches.push({
      ...base,
      cicloEsterilizacion: { scope_id: In([...scopeIds]) },
    });
  if (ownScopeIds.length)
    branches.push({
      ...base,
      cicloEsterilizacion: {
        scope_id: In([...ownScopeIds]),
        operador_id: userId,
      },
    });
  if (!branches.length)
    throw new ForbiddenException('Sin ámbito autorizado');
  return branches;
}

@Injectable()
export class CertificadosService {
  constructor(
    @InjectRepository(CertificadoEsterilizacion)
    private readonly certificadoRepository: Repository<CertificadoEsterilizacion>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly formatoResolver: FormatoResolverService,
    private readonly pdfGenerator: PdfGeneratorService,
    private readonly authService: AuthService,
    private readonly auditoriaService: AuditoriaService,
  ) {}

  async anular(id: number, dto: AnularCertificadoDto, usuarioId: number, access: PermissionContext): Promise<CertificadoEsterilizacion> {
    const motivo = dto.motivo?.trim();
    if (!motivo) throw new BadRequestException('El motivo de anulación es obligatorio');
    if (!dto.password || !(await this.authService.verifyPassword(usuarioId, dto.password))) {
      throw new ForbiddenException('La contraseña de confirmación no es válida');
    }
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(CertificadoEsterilizacion);
      const certificate = await repository.findOne({
        where: certificateWhere(access, id),
        lock: { mode: 'pessimistic_write' },
      });
      if (!certificate) throw new NotFoundException(`Certificado #${id} no encontrado`);
      if (certificate.estado !== 'Aprobado') throw new ConflictException('Solo se puede anular un certificado aprobado');
      if (certificate.aprobador_id === usuarioId) {
        throw new ForbiddenException('Quien aprobó el ciclo no puede anular su certificado');
      }
      const cycle = await manager.getRepository(CicloEsterilizacion).findOne({
        where: { id: certificate.ciclo_id },
        select: { scope_id: true },
      });
      certificate.estado = 'Anulado';
      certificate.motivo_anulacion = motivo;
      certificate.anulado_por_id = usuarioId;
      certificate.anulado_at = new Date();
      const saved = await repository.save(certificate);
      await this.auditoriaService.create({
        scope_id: cycle?.scope_id ?? undefined,
        usuario_id: usuarioId,
        entidad: 'certificado',
        entidad_id: id,
        accion: AccionAuditoria.ANULAR,
        detalle: { motivo, consecutivo: certificate.consecutivo },
      }, manager);
      return saved;
    });
  }

  async emitirDesdeCiclo(
    manager: EntityManager,
    ciclo: CicloEsterilizacion,
    aprobadorId: number,
    aprobadoAt: Date,
    evaluaciones: EvaluacionParametro[] = [],
  ): Promise<CertificadoEsterilizacion> {
    const sequenceRepository = manager.getRepository(SecuenciaConsecutivos);
    const sequence = await sequenceRepository.findOne({
      where: { nombre: SEQUENCE_NAME },
      lock: { mode: 'pessimistic_write' },
    });

    if (!sequence) {
      throw new InternalServerErrorException(
        'No está inicializada la secuencia de certificados',
      );
    }
    const { valor: nextConsecutive, numero: consecutivo } =
      siguienteConsecutivo(sequence.ultimo_valor);
    const vencimiento = fechaVencimiento(ciclo.fecha_esterilizacion!);
    if (!ciclo.orden?.materiales?.length)
      throw new BadRequestException('La orden no tiene materiales recibidos');
    const tecnica = prepararInformacionTecnica(
      ciclo,
      ciclo.protocolo_version!,
      evaluaciones,
    );
    const procesadosRepo = manager.getRepository(CicloMaterialProcesado);
    const procesadosRows =
      typeof procesadosRepo?.find === 'function'
        ? await procesadosRepo.find({ where: { ciclo_id: ciclo.id } })
        : [];
    const procesadoPorMaterial = new Map<number, number>(
      (procesadosRows ?? [])
        .filter(
          (row): row is CicloMaterialProcesado =>
            row != null &&
            typeof row.orden_servicio_material_id === 'number' &&
            row.cantidad_procesada != null,
        )
        .map((row) => [
          row.orden_servicio_material_id,
          Number(row.cantidad_procesada),
        ]),
    );
    const materialesBase = [...ciclo.orden.materiales].sort(
      (a, b) => a.posicion - b.posicion,
    );
    const materiales = (
      procesadoPorMaterial.size > 0
        ? materialesBase.filter(
            (material) => (procesadoPorMaterial.get(material.id) ?? 0) > 0,
          )
        : materialesBase
    ).map(
      ({
        id,
        posicion,
        descripcion,
        referencia,
        lote,
        cantidad,
        cantidad_recibida,
        empaque,
        muestras_retencion,
        muestras_cliente,
        muestras_laboratorio,
        cotizacion_item_id,
      }) => ({
        id,
        posicion,
        descripcion,
        referencia,
        lote,
        cantidad:
          procesadoPorMaterial.size > 0
            ? procesadoPorMaterial.get(id)!
            : Number(cantidad_recibida ?? cantidad),
        empaque,
        muestras_retencion,
        muestras_cliente,
        muestras_laboratorio,
        cotizacion_item_id,
      }),
    );
    await manager.getRepository(CicloParametroEvaluacion).insert(
      evaluaciones.map((e) => ({
        ciclo_id: ciclo.id,
        parametro: e.parametro,
        criterio: e.criterio,
        evaluador_id: aprobadorId,
        evaluado_at: aprobadoAt,
      })),
    );
    sequence.ultimo_valor = nextConsecutive.toString();
    await sequenceRepository.save(sequence);

    const certificateRepository = manager.getRepository(
      CertificadoEsterilizacion,
    );
    const certificado = certificateRepository.create({
      consecutivo,
      token_publico: randomBytes(32).toString('base64url'),
      ciclo_id: ciclo.id,
      cicloEsterilizacion: ciclo,
      orden_id: ciclo.orden_id,
      orden: ciclo.orden,
      equipo: ciclo.equipo,
      ciclo: String(ciclo.id),
      parametros_tecnicos: {
        metodo: ciclo.metodo,
        temperatura: ciclo.temperatura,
        humedad: ciclo.humedad,
        presion: ciclo.presion,
        tiempo_exposicion: ciclo.tiempo_exposicion,
        tiempo_aireacion: ciclo.tiempo_aireacion,
        control_biologico: ciclo.control_biologico,
        control_quimico: ciclo.control_quimico,
      },
      controles_biologicos: ciclo.control_biologico,
      estado: 'Aprobado',
      aprobador_id: aprobadorId,
      aprobador: { id: aprobadorId },
      aprobado_at: aprobadoAt,
      fecha_emision: aprobadoAt,
      fecha_esterilizacion: ciclo.fecha_esterilizacion,
      fecha_vencimiento: vencimiento,
    });
    const client = ciclo.orden?.cotizacion?.cliente;
    const version = await this.formatoResolver.resolveCertificado(
      client?.id ?? null,
      manager,
    );
    const aprobador = await manager.getRepository(User).findOne({
      where: { id: aprobadorId },
    });
    if (!aprobador) {
      throw new NotFoundException(`Aprobador #${aprobadorId} no encontrado`);
    }
    const formatConfig = version.configuracion_json;
    const snapshot: Record<string, any> = {
      schema_version: 2,
      elaborado_por: ciclo.operador
        ? {
            id: ciclo.operador.id,
            nombre: ciclo.operador.nombre,
            apellido: ciclo.operador.apellido,
            cargo: ciclo.operador.cargo,
          }
        : null,
      materiales,
      informacion_tecnica: tecnica,
      evaluaciones: evaluaciones.map((e) => ({
        ...e,
        evaluador_id: aprobadorId,
        evaluado_at: aprobadoAt.toISOString(),
      })),
      documento: {
        tipo: 'CERTIFICADO',
        consecutivo,
        fecha_emision: aprobadoAt.toISOString(),
        fecha_esterilizacion: ciclo.fecha_esterilizacion,
        fecha_vencimiento: vencimiento,
      },
      formato: {
        id: version.id,
        version: version.version,
        codigo: formatConfig.document_code,
        fecha_version: version.fecha_version,
        renderer_key: version.renderer_key,
        configuracion_json: version.configuracion_json,
      },
      cliente: client
        ? {
            id: client.id,
            razon_social: client.razon_social,
            nit: client.nit,
            direccion: client.direccion,
            contacto: client.contacto,
            telefono: client.telefono,
            email: client.email,
          }
        : null,
      certificado: {
        consecutivo,
        equipo: ciclo.equipo,
        ciclo: String(ciclo.id),
        controles_biologicos: ciclo.control_biologico,
        token_publico: certificado.token_publico,
      },
      aprobador: {
        id: aprobador.id,
        nombre: aprobador.nombre,
        apellido: aprobador.apellido,
        cargo: aprobador.cargo,

      },
      ciclo_esterilizacion: {
        id: ciclo.id,
        equipo: ciclo.equipo,
        fecha_proceso: ciclo.fecha_proceso?.toISOString() ?? null,
        fecha_esterilizacion: ciclo.fecha_esterilizacion,
        tiempo_secado: ciclo.tiempo_secado,
        protocolo_version_id: ciclo.protocolo_version_id,
        metodo: ciclo.metodo,
        temperatura: ciclo.temperatura,
        humedad: ciclo.humedad,
        presion: ciclo.presion,
        tiempo_exposicion: ciclo.tiempo_exposicion,
        tiempo_aireacion: ciclo.tiempo_aireacion,
        control_biologico: ciclo.control_biologico,
        control_quimico: ciclo.control_quimico,
        orden: ciclo.orden
          ? {
              id: ciclo.orden.id,
              consecutivo: ciclo.orden.consecutivo,
              cotizacion: ciclo.orden.cotizacion
                ? {
                    cliente: ciclo.orden.cotizacion.cliente
                      ? {
                          id: ciclo.orden.cotizacion.cliente.id,
                          razon_social:
                            ciclo.orden.cotizacion.cliente.razon_social,
                          nit: ciclo.orden.cotizacion.cliente.nit,
                        }
                      : null,
                    items: (ciclo.orden.cotizacion.items ?? []).map((item) => ({
                      id: item.id,
                      descripcion: item.descripcion,
                      cantidad: item.cantidad,
                    })),
                  }
                : null,
            }
          : null,
      },
      reconstruido: false,
    };
    const storageKey = `certificados/${consecutivo}.pdf`;
    let generated = false;
    try {
      const result = await this.pdfGenerator.generate(snapshot, storageKey);
      generated = true;
      certificado.version_formato_id = version.id;
      certificado.snapshot_datos = snapshot;
      certificado.pdf_url = result.storageKey;
      certificado.hash_pdf = result.hash;
      certificado.pdf_renderer_version = PDF_RENDERER_VERSION;
      return await certificateRepository.save(certificado);
    } catch (error) {
      if (generated) await this.pdfGenerator.remove(storageKey);
      throw error;
    }
  }

  findAll(access: PermissionContext): Promise<CertificadoEsterilizacion[]> {
    return this.certificadoRepository.find({
      where: certificateWhere(access),
      relations: CERTIFICATE_RELATIONS,
      select: CERTIFICATE_SELECT,
      loadEagerRelations: false,
      order: { id: 'DESC' },
    });
  }

  async findOne(id: number, access: PermissionContext): Promise<CertificadoEsterilizacion> {
    const certificado = await this.certificadoRepository.findOne({
      where: certificateWhere(access, id),
      relations: CERTIFICATE_RELATIONS,
      select: CERTIFICATE_SELECT,
      loadEagerRelations: false,
    });
    if (!certificado) {
      throw new NotFoundException(`Certificado #${id} no encontrado`);
    }
    return certificado;
  }

  async ensurePdfCurrent(id: number, access: PermissionContext): Promise<CertificadoEsterilizacion> {
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(CertificadoEsterilizacion);
      const certificate = await repository.findOne({
        where: certificateWhere(access, id),
        relations: CERTIFICATE_RELATIONS,
        lock: { mode: 'pessimistic_write' },
      });
      if (!certificate) {
        throw new NotFoundException(`Certificado #${id} no encontrado`);
      }
      const rendererVersion = rendererVersionFor(certificate.snapshot_datos);
      if (
        certificate.pdf_url &&
        certificate.hash_pdf &&
        certificate.pdf_renderer_version === rendererVersion
      ) {
        try {
          await this.pdfGenerator.getFile(
            certificate.pdf_url,
            certificate.hash_pdf,
          );
          return certificate;
        } catch {
          // A missing or altered object is rebuilt from the persisted snapshot below.
        }
      }
      if (!certificate.pdf_url && !certificate.snapshot_datos) {
        return certificate;
      }
      if (!certificate.snapshot_datos) {
        throw new ConflictException(
          'El certificado no tiene una copia de datos para regenerar su PDF',
        );
      }

      const previousKey =
        certificate.pdf_url ?? `certificados/${certificate.consecutivo}.pdf`;
      const storageKey =
        certificate.pdf_renderer_version === rendererVersion
          ? previousKey
          : previousKey.replace(/\.pdf$/, `-${rendererVersion}.pdf`);
      const result = await this.pdfGenerator.generate(
        certificate.snapshot_datos,
        storageKey,
      );
      certificate.pdf_url = result.storageKey;
      certificate.hash_pdf = result.hash;
      certificate.pdf_renderer_version = rendererVersion;
      try {
        return await repository.save(certificate);
      } catch (error) {
        await this.pdfGenerator.remove(result.storageKey);
        throw error;
      }
    });
  }

  async validarToken(token: string) {
    const certificado = await this.certificadoRepository.findOne({
      where: { token_publico: token },
      relations: [
        'cicloEsterilizacion',
        'cicloEsterilizacion.orden',
        'cicloEsterilizacion.orden.cotizacion',
        'cicloEsterilizacion.orden.cotizacion.cliente',
      ],
    });
    if (!certificado) {
      throw new NotFoundException('No se encontró un certificado válido');
    }
    const fechaEmision = certificado.aprobado_at ?? certificado.created_at;
    const document = certificado.snapshot_datos?.documento as
      | Record<string, unknown>
      | undefined;
    const vencimiento =
      certificado.fecha_vencimiento ?? document?.fecha_vencimiento ?? null;
    const hoy = fechaHoyBogota();
    let estadoCalculado = certificado.estado;
    if (certificado.estado === 'Anulado') {
      estadoCalculado = 'Anulado';
    } else if (vencimiento && vencimiento < hoy) {
      estadoCalculado = 'Vencido';
    } else if (certificado.estado === 'Aprobado') {
      estadoCalculado = 'Vigente';
    }
    const cliente = certificado.cicloEsterilizacion?.orden?.cotizacion?.cliente;
    return {
      valido: estadoCalculado === 'Vigente',
      equipo: certificado.equipo,
      fecha_emision: fechaEmision,
      fecha_vencimiento: vencimiento,
      estado: estadoCalculado,
      cliente: cliente
        ? { razon_social: cliente.razon_social }
        : null,
      consecutivo: certificado.consecutivo,
    };
  }
}
