import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from './entities/user.entity.js';
import { CreateUserDto } from './dto/create-user.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import type { PermissionContext } from '../rbac/rbac-authorization.service.js';

export type PublicUser = Omit<User, 'password_hash'>;

function toPublicUser(user: User): PublicUser {
  const { password_hash: _passwordHash, ...result } = user;
  return result;
}

function isDuplicateEmail(error: unknown): boolean {
  return typeof error === 'object' && error !== null &&
    ('code' in error && (error.code === 'ER_DUP_ENTRY' || error.code === 'SQLITE_CONSTRAINT_UNIQUE'));
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  async findAll(context: PermissionContext): Promise<PublicUser[]> {
    if (context?.permission !== 'usuarios.ver' || !context.policy.userId || !context.policy.scopeIds.length)
      throw new ForbiddenException('La consulta de usuarios requiere permiso SCOPE explícito');
    const scopeIds = context.policy.scopeIds;
    const users = await this.usersRepository.createQueryBuilder('usuario')
      .where(`(
        EXISTS (SELECT 1 FROM rbac_scopes global_scope
          WHERE global_scope.id IN (:...scopeIds) AND global_scope.kind='GLOBAL' AND global_scope.active=1)
        OR EXISTS (SELECT 1 FROM rbac_user_role_assignments membership
          JOIN rbac_roles member_role ON member_role.id=membership.role_id AND member_role.active=1
          JOIN rbac_scopes member_scope ON member_scope.id=membership.scope_id AND member_scope.active=1
          WHERE membership.user_id=usuario.id AND membership.active=1 AND membership.scope_id IN (:...scopeIds))
        OR EXISTS (SELECT 1 FROM rbac_platform_owner owner
          JOIN rbac_roles owner_role ON owner_role.id=owner.role_id AND owner_role.active=1
          JOIN rbac_scopes owner_scope ON owner_scope.id=owner.scope_id AND owner_scope.active=1
          WHERE owner.user_id=usuario.id AND owner.scope_id IN (:...scopeIds))
      )`, { scopeIds })
      .orderBy('usuario.id', 'ASC')
      .getMany();
    return users.map(toPublicUser);
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.usersRepository
      .createQueryBuilder('usuario')
      .addSelect('usuario.password_hash')
      .where('LOWER(usuario.email) = LOWER(:email)', { email: email.trim() })
      .getOne();
  }

  findById(id: number): Promise<User | null> {
    return this.usersRepository
      .createQueryBuilder('usuario')
      .addSelect('usuario.password_hash')
      .where('usuario.id = :id', { id })
      .getOne();
  }

  findActiveById(id: number): Promise<User | null> {
    return this.usersRepository.findOne({ where: { id, activo: true } });
  }

  async create(createUserDto: CreateUserDto, initialActive = true): Promise<PublicUser> {
    const email = createUserDto.email.trim().toLowerCase();
    if (await this.usersRepository.findOne({ where: { email } })) {
      throw new ConflictException('Ya existe un usuario con ese correo');
    }
    const password_hash = await bcrypt.hash(createUserDto.password, 10);
    const user = this.usersRepository.create({
      nombre: createUserDto.nombre.trim(),
      apellido: createUserDto.apellido?.trim() || null,
      email,
      email_contacto: createUserDto.email_contacto?.trim().toLowerCase() || null,
      cargo: createUserDto.cargo?.trim() || null,
      celular: createUserDto.celular?.trim() || null,
      password_hash,
      password_version: 1,
      activo: initialActive,
    });
    try {
      return toPublicUser(await this.usersRepository.save(user as User));
    } catch (error) {
      if (isDuplicateEmail(error)) throw new ConflictException('Ya existe un usuario con ese correo');
      throw error;
    }
  }

  async update(id: number, dto: UpdateUserDto): Promise<PublicUser> {
    return this.usersRepository.manager.transaction(async (manager) => {
      const repository = manager.getRepository(User);
      const user = await repository.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!user) throw new NotFoundException(`Usuario #${id} no encontrado`);

      await this.assertNotProtected(repository, id);

      if (dto.email !== undefined) {
        throw new ForbiddenException('La identidad (correo) no puede modificarse; use el restablecimiento de contraseña');
      }
      if (dto.nombre !== undefined) user.nombre = dto.nombre.trim();
      if (dto.apellido !== undefined) user.apellido = dto.apellido?.trim() || null;
      if (dto.cargo !== undefined) user.cargo = dto.cargo?.trim() || null;
      if (dto.celular !== undefined) user.celular = dto.celular?.trim() || null;
      if (dto.email_contacto !== undefined) user.email_contacto = dto.email_contacto?.trim().toLowerCase() || null;
      try {
        return toPublicUser(await repository.save(user));
      } catch (error) {
        if (isDuplicateEmail(error)) throw new ConflictException('Ya existe un usuario con ese correo');
        throw error;
      }
    });
  }

  async setActive(id: number, activo: boolean, actorId: number): Promise<PublicUser> {
    if (!activo && id === actorId) {
      throw new ForbiddenException('No puedes desactivar tu propio usuario');
    }
    return this.usersRepository.manager.transaction(async (manager) => {
      const repository = manager.getRepository(User);
      const user = await repository.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!user) throw new NotFoundException(`Usuario #${id} no encontrado`);

      if (!activo) {
        await this.assertNotProtected(repository, id);
        await this.assertAnotherActiveAdmin(repository, id);
      }
      user.activo = activo;
      return toPublicUser(await repository.save(user));
    });
  }

  private async assertNotProtected(repository: Repository<User>, userId: number): Promise<void> {
    const protectedRows = await repository.manager.query(
      `SELECT 1 AS protected FROM rbac_platform_owner WHERE user_id=? UNION ALL SELECT 1 AS protected FROM rbac_user_role_assignments a JOIN rbac_scopes s ON s.id=a.scope_id WHERE a.user_id=? AND a.active=1 AND s.kind='GLOBAL' LIMIT 1`,
      [userId, userId],
    );
    if (protectedRows.length)
      throw new ForbiddenException('La cuenta global requiere administración técnica');
  }

  private async assertAnotherActiveAdmin(repository: Repository<User>, excludedId: number): Promise<void> {
    const [target] = await repository.query('SELECT rbac_is_global_admin(?) AS is_admin', [excludedId]);
    if (!Number(target?.is_admin)) return;
    const admins = await repository
      .createQueryBuilder('usuario')
      .where('rbac_is_global_admin(usuario.id) = 1')
      .andWhere('usuario.activo = :activo', { activo: true })
      .andWhere('usuario.id <> :excludedId', { excludedId })
      .setLock('pessimistic_write')
      .getMany();
    if (!admins.length) throw new ConflictException('Debe permanecer al menos un Admin activo');
  }

  async createWithAssignment(
    createUserDto: CreateUserDto,
    assignment: { role_id: number; scope_id: number },
    actorId: number,
  ): Promise<PublicUser> {
    const identity = JSON.stringify({
      nombre: createUserDto.nombre.trim(),
      apellido: createUserDto.apellido?.trim() || null,
      email: createUserDto.email.trim().toLowerCase(),
      email_contacto: createUserDto.email_contacto?.trim().toLowerCase() || null,
      cargo: createUserDto.cargo?.trim() || null,
      celular: createUserDto.celular?.trim() || null,
      password_hash: await bcrypt.hash(createUserDto.password, 10),
    });
    try {
      const [rows]: [{ user_id: number }[]] = await this.usersRepository.query(
        'CALL rbac_provision_user(?, ?, ?, ?)',
        [identity, assignment.role_id, assignment.scope_id, actorId],
      );
      const id = rows?.[0]?.user_id;
      if (!Number.isSafeInteger(id) || id < 1) throw new ServiceUnavailableException('No se pudo confirmar el alta');
      return toPublicUser(await this.usersRepository.findOneByOrFail({ id }));
    } catch (error) {
      if (isDuplicateEmail(error)) throw new ConflictException('Ya existe un usuario con ese correo');
      if (error instanceof QueryFailedError && isRolePolicyError(error.driverError))
        throw new ConflictException('El perfil o ámbito no permite completar el alta');
      // QueryFailedError may contain the hashed password and identity fields.
      throw new ServiceUnavailableException('No se pudo confirmar el alta');
    }
  }
}

function isRolePolicyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null &&
    'code' in error && error.code === 'ER_SIGNAL_EXCEPTION';
}
