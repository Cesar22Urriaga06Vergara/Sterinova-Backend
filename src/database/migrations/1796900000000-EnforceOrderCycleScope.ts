import type { MigrationInterface, QueryRunner } from 'typeorm';

export class EnforceOrderCycleScope1796900000000 implements MigrationInterface {
  name = 'EnforceOrderCycleScope1796900000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const conflicts: { id: number }[] = await queryRunner.query(`
      SELECT c.id
      FROM ciclos_esterilizacion c
      JOIN ordenes_servicio o ON o.id = c.orden_id
      WHERE c.scope_id IS NOT NULL AND
        (o.scope_id IS NULL OR c.scope_id <> o.scope_id)
      LIMIT 1
    `);
    if (conflicts.length) throw new Error('Concilie los ámbitos incompatibles entre ciclos y órdenes antes de migrar.');

    const orders = await queryRunner.getTable('ordenes_servicio');
    if (!orders?.indices.some(({ name }) => name === 'UQ_orden_id_scope') &&
        !orders?.uniques.some(({ name }) => name === 'UQ_orden_id_scope')) {
      await queryRunner.query('ALTER TABLE ordenes_servicio ADD UNIQUE INDEX UQ_orden_id_scope (id, scope_id)');
    }
    const cycles = await queryRunner.getTable('ciclos_esterilizacion');
    if (cycles?.foreignKeys.some(({ name }) => name === 'FK_ciclo_orden_scope')) return;
    await queryRunner.query(`
      ALTER TABLE ciclos_esterilizacion
      ADD CONSTRAINT FK_ciclo_orden_scope FOREIGN KEY (orden_id, scope_id)
        REFERENCES ordenes_servicio (id, scope_id) ON UPDATE RESTRICT ON DELETE RESTRICT
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const cycles = await queryRunner.getTable('ciclos_esterilizacion');
    if (cycles?.foreignKeys.some(({ name }) => name === 'FK_ciclo_orden_scope')) {
      await queryRunner.query('ALTER TABLE ciclos_esterilizacion DROP FOREIGN KEY FK_ciclo_orden_scope');
    }
    await queryRunner.query('ALTER TABLE ordenes_servicio DROP INDEX UQ_orden_id_scope');
  }
}
