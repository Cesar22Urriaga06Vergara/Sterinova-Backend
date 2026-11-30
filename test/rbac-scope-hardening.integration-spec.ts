import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { createConnection } from 'mysql2/promise';
import { DataSource } from 'typeorm';
import { DATABASE_MIGRATIONS } from '../src/database/migration-registry.js';
import { STERINOVA_ENTITIES } from '../src/database/entities.js';
import { EnforceOrderDriverScope1796800000000 } from '../src/database/migrations/1796800000000-EnforceOrderDriverScope.js';
import { EnforceOrderCycleScope1796900000000 } from '../src/database/migrations/1796900000000-EnforceOrderCycleScope.js';
import { Auditoria, AccionAuditoria } from '../src/auditoria/entities/auditoria.entity.js';
import { AuditoriaService } from '../src/auditoria/auditoria.service.js';

describe('Aislamiento de Fase 2 con MariaDB desechable', () => {
  it('ejecuta la cadena vigente, filtra auditoría y aplica las dos restricciones de ámbito', async () => {
    const port = Number(process.env.RBAC_TEST_PORT);
    if (process.env.RBAC_TEST_DISPOSABLE_SERVER !== '1' || !Number.isInteger(port) || port < 1024 || port === 3306)
      throw new Error('La prueba requiere una instancia MariaDB desechable');
    const credentials = { host: '127.0.0.1', port, password: process.env.RBAC_TEST_PASSWORD };
    const admin = await createConnection({ ...credentials, user: 'root' });
    const database = 'sterinova_scope_test_' + randomBytes(8).toString('hex');
    const source = new DataSource({
      ...credentials, username: 'root', database, type: 'mariadb',
      entities: STERINOVA_ENTITIES, migrations: DATABASE_MIGRATIONS, migrationsTransactionMode: 'each',
    });
    try {
      await admin.query(`CREATE DATABASE \`${database}\``);
      await source.initialize();
      expect(await source.runMigrations()).toHaveLength(DATABASE_MIGRATIONS.length);
      expect(await source.showMigrations()).toBe(false);
      await source.query("INSERT INTO rbac_scopes (id, code, name, kind, parent_id) VALUES (10,'logistica-test','Logística','DEPARTMENT',1),(20,'planta-test','Planta','DEPARTMENT',1)");
      await source.query("INSERT INTO usuarios (id,nombre,email,password_hash) VALUES (7,'Prueba A','a@example.invalid','fixture'),(8,'Prueba B','b@example.invalid','fixture')");

      const audit = new AuditoriaService(source.getRepository(Auditoria));
      const event = { entidad: 'prueba', entidad_id: null, accion: AccionAuditoria.CREAR };
      const mine = await audit.create({ ...event, scope_id: 10, usuario_id: 7 });
      await audit.create({ ...event, scope_id: 10, usuario_id: 8 });
      await audit.create({ ...event, scope_id: 20, usuario_id: 7 });
      await audit.create({ ...event, usuario_id: 7 });
      const result = await audit.findAll({ page: 1, limit: 10 }, {
        permission: 'auditoria.ver',
        policy: { userId: 7, scopeIds: [], ownScopeIds: [10] },
        resourceScopeIds: [10],
      });
      expect(result.data.map(({ id }) => id)).toEqual([mine.id]);
      expect(result.total).toBe(1);

      const query = source.createQueryRunner();
      const cycleMigration = new EnforceOrderCycleScope1796900000000();
      const driverMigration = new EnforceOrderDriverScope1796800000000();
      try {
        // Isolate the two referential invariants from unrelated operational fields.
        await cycleMigration.down(query);
        await driverMigration.down(query);
        await query.query('CREATE TABLE fixture_conductores (id INT PRIMARY KEY, scope_id INT NOT NULL) ENGINE=InnoDB');
        await query.query('CREATE TABLE fixture_ordenes (id INT PRIMARY KEY, scope_id INT NULL, conductor_recoleccion_id INT NULL, conductor_entrega_id INT NULL) ENGINE=InnoDB');
        await query.query('CREATE TABLE fixture_ciclos (id INT PRIMARY KEY, orden_id INT NOT NULL, scope_id INT NULL) ENGINE=InnoDB');
        await query.query('RENAME TABLE logistica_conductores TO originales_conductores, ordenes_servicio TO originales_ordenes, ciclos_esterilizacion TO originales_ciclos, fixture_conductores TO logistica_conductores, fixture_ordenes TO ordenes_servicio, fixture_ciclos TO ciclos_esterilizacion');
        await query.query('INSERT INTO logistica_conductores VALUES (1,10),(2,20)');
        await query.query('INSERT INTO ordenes_servicio VALUES (1,10,1,NULL),(2,10,2,NULL)');
        await query.query('INSERT INTO ciclos_esterilizacion VALUES (1,1,10),(2,1,20)');
        await expect(driverMigration.up(query)).rejects.toThrow('Concilie');
        await expect(cycleMigration.up(query)).rejects.toThrow('Concilie');
        await query.query('DELETE FROM ciclos_esterilizacion WHERE id=2');
        await query.query('DELETE FROM ordenes_servicio WHERE id=2');
        await driverMigration.up(query);
        await cycleMigration.up(query);
        await expect(query.query('UPDATE ordenes_servicio SET conductor_entrega_id=2 WHERE id=1')).rejects.toMatchObject({ driverError: { code: 'ER_NO_REFERENCED_ROW_2' } });
        await expect(query.query('INSERT INTO ciclos_esterilizacion VALUES (3,1,20)')).rejects.toMatchObject({ driverError: { code: 'ER_NO_REFERENCED_ROW_2' } });
        await query.query('INSERT INTO ciclos_esterilizacion VALUES (4,1,10)');
        await cycleMigration.down(query);
        await driverMigration.down(query);
        await query.query('INSERT INTO ciclos_esterilizacion VALUES (3,1,20)');
      } finally {
        await query.release();
      }
    } finally {
      if (source.isInitialized) await source.destroy();
      await admin.query(`DROP DATABASE \`${database}\``);
      await admin.end();
    }
  }, 60_000);
});
