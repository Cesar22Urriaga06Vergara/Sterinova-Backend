import { ForbiddenException } from '@nestjs/common';
import { In } from 'typeorm';
import { AuditoriaService } from './auditoria.service.js';

describe('Aislamiento SQL de auditoría', () => {
  const findAndCount = vi.fn(async () => [[], 0]);
  const service = new AuditoriaService({ findAndCount } as never);
  const filters = { page: 1, limit: 10 };
  const access = {
    permission: 'auditoria.ver',
    policy: { userId: 7, scopeIds: [1, 2], ownScopeIds: [3] },
    resourceScopeIds: [2, 3],
  } as const;

  beforeEach(() => findAndCount.mockClear());

  it('limita todos los ámbitos, incluso si la política contiene el ámbito global', async () => {
    await service.findAll(filters, access);
    expect(findAndCount).toHaveBeenCalledWith(expect.objectContaining({
      where: [{ scope_id: In([1, 2]) }, { scope_id: In([3]), usuario_id: 7 }],
    }));
  });

  it('mantiene el filtro solicitado y el propietario como intersección', async () => {
    await service.findAll({ ...filters, usuario_id: 9 }, access);
    expect(findAndCount).toHaveBeenCalledWith(expect.objectContaining({
      where: [{ scope_id: In([1, 2]), usuario_id: 9 }],
    }));
  });

  it('devuelve vacío cuando un permiso OWN solicita otro usuario', async () => {
    const own = { ...access, policy: { ...access.policy, scopeIds: [] } };
    const result = await service.findAll({ ...filters, usuario_id: 9 }, own);
    expect(result).toMatchObject({ data: [], total: 0 });
    expect(findAndCount).not.toHaveBeenCalled();
  });

  it('deniega la consulta sin contexto antes de consultar SQL', async () => {
    await expect(service.findAll(filters, undefined as never)).rejects.toBeInstanceOf(ForbiddenException);
    expect(findAndCount).not.toHaveBeenCalled();
  });
});
