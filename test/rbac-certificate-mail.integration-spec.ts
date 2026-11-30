import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createConnection } from 'mysql2/promise';
import { DataSource } from 'typeorm';
import { CertificadoCorreoCaptura } from '../src/certificados/certificado-correo-captura.js';
import { CertificadoCorreoService } from '../src/certificados/certificado-correo.service.js';
import { STERINOVA_ENTITIES } from '../src/database/entities.js';
import { AddCertificateMailCapture1797000000000 } from '../src/database/migrations/1797000000000-AddCertificateMailCapture.js';
import type { PermissionContext } from '../src/rbac/rbac-authorization.service.js';
import { PdfGeneratorService } from '../src/pdf/pdf-generator.service.js';

describe('Correo de certificado en buzón local con MariaDB', () => {
  it.skipIf(process.env.CERTIFICATE_CAPTURE_TEST_CONFIRMED !== '1')(
    'captura un PDF sintético una sola vez y conserva su estado',
    async () => {
      const port = Number(process.env.RBAC_TEST_PORT);
      if (process.env.RBAC_TEST_DISPOSABLE_SERVER !== '1' || !Number.isInteger(port) || port < 1024 || port === 3306)
        throw new Error('La prueba requiere una instancia MariaDB desechable');
      const options = { host: '127.0.0.1', port, password: process.env.RBAC_TEST_PASSWORD };
      const admin = await createConnection({ ...options, user: 'root' });
      const database = `sterinova_capture_${randomBytes(8).toString('hex')}`;
      const source = new DataSource({
        ...options, type: 'mariadb', database, username: 'root', entities: STERINOVA_ENTITIES,
      });
      const directory = await mkdtemp(path.join(tmpdir(), 'sterinova-mailbox-'));
      const before = process.env.CERTIFICATE_MAIL_CAPTURE_DIR;
      try {
        process.env.CERTIFICATE_MAIL_CAPTURE_DIR = directory;
        await admin.query(`CREATE DATABASE \`${database}\``);
        await source.initialize();
        await source.query('CREATE TABLE usuarios (id INT PRIMARY KEY) ENGINE=InnoDB');
        await source.query('CREATE TABLE ciclos_esterilizacion (id INT PRIMARY KEY, scope_id INT NOT NULL, operador_id INT NOT NULL) ENGINE=InnoDB');
        await source.query(`CREATE TABLE certificados_esterilizacion (
          id INT PRIMARY KEY, ciclo_id INT NOT NULL, estado VARCHAR(20),
          pdf_url VARCHAR(100), hash_pdf VARCHAR(64)
        ) ENGINE=InnoDB`);
        const query = source.createQueryRunner();
        try {
          await new AddCertificateMailCapture1797000000000().up(query);
        } finally {
          await query.release();
        }
        await source.query('INSERT INTO usuarios VALUES (7)');
        await source.query('INSERT INTO ciclos_esterilizacion VALUES (11,2,7),(12,3,8)');
        const fixture = Buffer.from('%PDF-1.4\n% Certificado ficticio de sandbox\n%%EOF\n');
        const hash = createHash('sha256').update(fixture).digest('hex');
        await source.query("INSERT INTO certificados_esterilizacion VALUES (1,11,'Aprobado','fixture.pdf',?),(2,12,'Aprobado','fixture.pdf',?)", [hash, hash]);
        const getFile = vi.fn().mockResolvedValue(fixture);
        const pdf = new PdfGeneratorService({ getFile } as never, {} as never);
        const service = new CertificadoCorreoService(source, pdf, new CertificadoCorreoCaptura());
        const access: PermissionContext = {
          permission: 'certificados.descargar',
          policy: { userId: 7, scopeIds: [], ownScopeIds: [2] },
          resourceScopeIds: [2],
        };
        await expect(service.status(1, access)).resolves.toMatchObject({ estado: 'PENDIENTE', intentos: 0 });
        await expect(service.capture(1, false, access)).rejects.toMatchObject({ status: 400 });
        await expect(service.capture(2, true, access)).rejects.toMatchObject({ status: 404 });
        expect(await readdir(directory)).toEqual([]);
        const captures = await Promise.all([service.capture(1, true, access), service.capture(1, true, access)]);
        expect(captures[0]).toMatchObject({ estado: 'CAPTURADO', intentos: 1 });
        expect(captures[1]).toEqual(captures[0]);
        expect(getFile).toHaveBeenCalledTimes(1);
        expect(await service.status(1, access)).toEqual(captures[0]);
        expect(await readdir(directory)).toEqual(['certificado-1.eml']);
        const message = await readFile(path.join(directory, 'certificado-1.eml'), 'utf8');
        expect(message).toContain('To: captura@sandbox.invalid\r\n');
        expect(message).toContain(fixture.toString('base64'));
        expect(await source.query('SELECT actor_id,intentos,estado FROM certificado_correo_capturas')).toEqual([
          { actor_id: 7, intentos: 1, estado: 'CAPTURADO' },
        ]);
      } finally {
        if (before === undefined) delete process.env.CERTIFICATE_MAIL_CAPTURE_DIR;
        else process.env.CERTIFICATE_MAIL_CAPTURE_DIR = before;
        try {
          if (source.isInitialized) await source.destroy();
          await admin.query(`DROP DATABASE IF EXISTS \`${database}\``);
        } finally {
          await admin.end();
          await rm(directory, { recursive: true, force: true });
        }
      }
    }, 30_000,
  );
});
