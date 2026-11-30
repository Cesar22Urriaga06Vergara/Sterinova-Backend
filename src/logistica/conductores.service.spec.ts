import { In } from 'typeorm';
import { ConductoresService } from './conductores.service.js';
import type { PermissionContext } from '../rbac/rbac-authorization.service.js';

describe('Alcance de conductores de Logística', () => {
  const access = {
    permission: 'logistica.ordenes.cambiar_estado',
    policy: { userId: 7, scopeIds: [2], ownScopeIds: [3] },
    resourceScopeIds: [2, 3],
  } satisfies PermissionContext;

  it('no convierte OWN en acceso al catálogo compartido', () => {
    const find = vi.fn();
    const service = new ConductoresService({ find } as never);
    expect(() => service.list({ ...access, policy: { ...access.policy, scopeIds: [] } })).toThrow();
    expect(find).not.toHaveBeenCalled();
  });

  it('restringe la escritura por identificador y ámbito en SQL', async () => {
    const findOneBy = vi.fn().mockResolvedValue({ id: 4, scope_id: 2, activo: true });
    const update = vi.fn().mockResolvedValue({ affected: 1 });
    const service = new ConductoresService({ findOneBy, update } as never);
    await expect(service.setActive(4, false, access)).resolves.toMatchObject({ activo: false });
    expect(findOneBy).toHaveBeenCalledWith({ id: 4, scope_id: In([2]) });
    expect(update).toHaveBeenCalledWith({ id: 4, scope_id: 2 }, { activo: false });
  });
});
