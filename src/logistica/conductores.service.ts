import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Conductor } from './entities/conductor.entity.js';
import { SaveConductorDto } from './dto/save-conductor.dto.js';
import type { PermissionContext } from '../rbac/rbac-authorization.service.js';
import { creationScope, sharedScopeIds } from '../rbac/resource-access.js';
@Injectable()
export class ConductoresService {
  constructor(@InjectRepository(Conductor) private readonly repo: Repository<Conductor>) {}
  list(access: PermissionContext) {
    return this.repo.find({ where: { scope_id: In(sharedScopeIds(access)) }, order: { nombre_completo: 'ASC' } });
  }
  create(dto: SaveConductorDto, access: PermissionContext) {
    const scopeIds = sharedScopeIds(access);
    const scopeId = creationScope({ ...access, policy: { ...access.policy, scopeIds, ownScopeIds: [] } });
    return this.repo.save(this.repo.create({ ...dto, scope_id: scopeId }));
  }

  update(id: number, dto: SaveConductorDto, access: PermissionContext) {
    return this.updateScoped(id, dto, access);
  }

  setActive(id: number, activo: boolean, access: PermissionContext) {
    return this.updateScoped(id, { activo }, access);
  }

  private async updateScoped(id: number, changes: SaveConductorDto | Pick<Conductor, 'activo'>, access: PermissionContext) {
    const row = await this.repo.findOneBy({ id, scope_id: In(sharedScopeIds(access)) });
    if (!row) throw new NotFoundException('Conductor no encontrado');
    const result = await this.repo.update({ id, scope_id: row.scope_id }, changes);
    if (!result.affected) throw new NotFoundException('Conductor no encontrado');
    return Object.assign(row, changes);
  }
}
