import { CertificadoCorreoService } from './certificado-correo.service.js';
import { CertificadoEsterilizacion } from './entities/certificado-esterilizacion.entity.js';
import { type PermissionContext } from '../rbac/rbac-authorization.service.js';

const access = {
  permission: 'certificados.descargar',
  policy: { userId: 7, scopeIds: [2], ownScopeIds: [] },
  resourceScopeIds: [2],
} satisfies PermissionContext;

function setup() {
  const certificate = { id: 12, estado: 'Aprobado', pdf_url: 'certificados/test.pdf', hash_pdf: 'verified' };
  let stored: { intentos: number; estado: string } | null = null;
  const findCertificate = vi.fn().mockResolvedValue(certificate);
  const save = vi.fn(async (row: typeof stored) => (stored = row));
  const capture = vi.fn().mockResolvedValue(undefined);
  const getFile = vi.fn().mockResolvedValue(Buffer.from('%PDF-fixture'));
  const manager = {
    getRepository: (entity: unknown) => entity === CertificadoEsterilizacion
      ? { findOne: findCertificate }
      : { findOneBy: async () => stored, create: (row: object) => row, save },
  };
  const transaction = vi.fn(async (work) => work(manager));
  const requireEnabled = vi.fn();
  const service = new CertificadoCorreoService({ transaction } as never, { getFile } as never, { capture, requireEnabled } as never);
  return { service, capture, certificate, findCertificate, transaction, requireEnabled, save };
}

describe('Captura de correo de certificados con transporte simulado', () => {
  it('exige confirmación antes de abrir la transacción', async () => {
    const { service, transaction, capture } = setup();
    await expect(service.capture(12, false, access)).rejects.toMatchObject({ status: 400 });
    expect(transaction).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it('conserva el mismo resultado cuando se repite una captura exitosa', async () => {
    const { service, capture } = setup();
    const first = await service.capture(12, true, access);
    expect(first).toMatchObject({ estado: 'CAPTURADO', intentos: 1 });
    await expect(service.capture(12, true, access)).resolves.toEqual(first);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith(12, Buffer.from('%PDF-fixture'));
  });

  it('registra un código genérico y limita los reintentos manuales', async () => {
    const { service, capture } = setup();
    capture.mockRejectedValue(new Error('ruta interna que no debe aparecer en la respuesta'));
    for (let attempt = 1; attempt <= 3; attempt++) {
      await expect(service.capture(12, true, access)).resolves.toMatchObject({
        estado: 'FALLIDO', intentos: attempt, error_codigo: 'CAPTURA_NO_DISPONIBLE',
      });
    }
    await expect(service.capture(12, true, access)).rejects.toMatchObject({ status: 409 });
    expect(capture).toHaveBeenCalledTimes(3);
  });

  it('no captura un certificado fuera del ámbito ni un certificado anulado', async () => {
    const { service, capture, certificate, findCertificate } = setup();
    findCertificate.mockResolvedValueOnce(null);
    await expect(service.capture(12, true, access)).rejects.toMatchObject({ status: 404 });
    certificate.estado = 'Anulado';
    await expect(service.capture(12, true, access)).rejects.toMatchObject({ status: 409 });
    expect(capture).not.toHaveBeenCalled();
  });
});
