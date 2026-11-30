import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, IsNull, LessThanOrEqual, MoreThanOrEqual, type EntityManager, type FindOptionsWhere, type Repository } from 'typeorm';
import { resourceWhere } from '../rbac/resource-access.js';
import type { PermissionContext } from '../rbac/rbac-authorization.service.js';
import { Auditoria, AccionAuditoria } from './entities/auditoria.entity.js';

export type CreateAuditoriaEntry = {
  scope_id?: number;
  usuario_id: number | null;
  entidad: string;
  entidad_id: number | null;
  accion: AccionAuditoria;
  detalle?: Record<string, unknown> | null;
};

export type AuditoriaFilters = {
  page: number;
  limit: number;
  entidad?: string;
  usuario_id?: number;
  desde?: Date;
  hasta?: Date;
};

@Injectable()
export class AuditoriaService {
  constructor(
    @InjectRepository(Auditoria)
    private readonly auditoriaRepository: Repository<Auditoria>,
  ) {}

  create(
    entry: CreateAuditoriaEntry,
    manager?: EntityManager,
  ): Promise<Auditoria> {
    const repository = manager
      ? manager.getRepository(Auditoria)
      : this.auditoriaRepository;
    return repository.save(repository.create({
      ...entry,
      detalle: entry.detalle ?? null,
    }));
  }

  async findAll(filters: AuditoriaFilters, access: PermissionContext) {
    const criteria: FindOptionsWhere<Auditoria> = {};
    if (filters.entidad) criteria.entidad = filters.entidad;
    if (filters.usuario_id !== undefined) criteria.usuario_id = filters.usuario_id;
    if (filters.desde && filters.hasta) {
      criteria.created_at = Between(filters.desde, filters.hasta);
    } else if (filters.desde) {
      criteria.created_at = MoreThanOrEqual(filters.desde);
    } else if (filters.hasta) {
      criteria.created_at = LessThanOrEqual(filters.hasta);
    }
    const where = resourceWhere<Auditoria>(access, criteria, 'usuario_id')
      .filter((branch) => filters.usuario_id === undefined || branch.usuario_id === filters.usuario_id);
    if (access.includeUnscopedAudit) where.push({ ...criteria, scope_id: IsNull() });

    // TypeORM treats an empty OR array as no restriction.
    const [data, total] = where.length ? await this.auditoriaRepository.findAndCount({
      where,
      skip: (filters.page - 1) * filters.limit,
      take: filters.limit,
      order: { created_at: 'DESC' },
    }) : [[], 0];
    return {
      data,
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.ceil(total / filters.limit),
    };
  }
}
