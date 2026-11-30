import type { MigrationInterface, QueryRunner } from 'typeorm';

export class EnforceOrderDriverScope1796800000000 implements MigrationInterface {
  name = 'EnforceOrderDriverScope1796800000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const conflicts: { id: number }[] = await queryRunner.query(`
      SELECT o.id
      FROM ordenes_servicio o
      LEFT JOIN logistica_conductores r ON r.id = o.conductor_recoleccion_id
      LEFT JOIN logistica_conductores e ON e.id = o.conductor_entrega_id
      WHERE (o.conductor_recoleccion_id IS NOT NULL AND
             (o.scope_id IS NULL OR r.id IS NULL OR r.scope_id <> o.scope_id))
         OR (o.conductor_entrega_id IS NOT NULL AND
             (o.scope_id IS NULL OR e.id IS NULL OR e.scope_id <> o.scope_id))
      LIMIT 1
    `);
    if (conflicts.length) {
      throw new Error('Hay órdenes con conductores sin ámbito compatible. Concilie los registros antes de migrar.');
    }

    // MySQL/MariaDB DDL commits implicitly. Reuse the index if a previous attempt created it.
    const drivers = await queryRunner.getTable('logistica_conductores');
    if (!drivers?.indices.some((index) => index.name === 'UQ_conductores_id_scope') &&
        !drivers?.uniques.some((unique) => unique.name === 'UQ_conductores_id_scope')) {
      await queryRunner.query(`
        ALTER TABLE logistica_conductores
        ADD UNIQUE INDEX UQ_conductores_id_scope (id, scope_id)
      `);
    }
    const orders = await queryRunner.getTable('ordenes_servicio');
    if (orders?.foreignKeys.some((key) => key.name === 'FK_orden_entrega_scope')) return;
    await queryRunner.query(`
      ALTER TABLE ordenes_servicio
        ADD CONSTRAINT CK_orden_conductor_scope CHECK (
          scope_id IS NOT NULL OR
          (conductor_recoleccion_id IS NULL AND conductor_entrega_id IS NULL)
        ),
        ADD CONSTRAINT FK_orden_recoleccion_scope
          FOREIGN KEY (conductor_recoleccion_id, scope_id)
          REFERENCES logistica_conductores (id, scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        ADD CONSTRAINT FK_orden_entrega_scope
          FOREIGN KEY (conductor_entrega_id, scope_id)
          REFERENCES logistica_conductores (id, scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const orders = await queryRunner.getTable('ordenes_servicio');
    if (orders?.foreignKeys.some((key) => key.name === 'FK_orden_entrega_scope')) {
      const dropCheck = queryRunner.connection.options.type === 'mariadb'
        ? 'DROP CONSTRAINT' : 'DROP CHECK';
      await queryRunner.query(`
        ALTER TABLE ordenes_servicio
          DROP FOREIGN KEY FK_orden_recoleccion_scope,
          DROP FOREIGN KEY FK_orden_entrega_scope,
          ${dropCheck} CK_orden_conductor_scope
      `);
    }
    await queryRunner.query('ALTER TABLE logistica_conductores DROP INDEX UQ_conductores_id_scope');
  }
}
