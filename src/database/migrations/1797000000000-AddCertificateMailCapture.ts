import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCertificateMailCapture1797000000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE certificado_correo_capturas (
        certificado_id INT NOT NULL PRIMARY KEY,
        actor_id INT NOT NULL,
        estado VARCHAR(16) NOT NULL,
        intentos TINYINT UNSIGNED NOT NULL,
        error_codigo VARCHAR(32) NULL,
        actualizado_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        CONSTRAINT FK_correo_captura_certificado FOREIGN KEY (certificado_id)
          REFERENCES certificados_esterilizacion (id) ON DELETE RESTRICT,
        CONSTRAINT FK_correo_captura_actor FOREIGN KEY (actor_id) REFERENCES usuarios (id) ON DELETE RESTRICT,
        CONSTRAINT CK_correo_captura_intentos CHECK (intentos BETWEEN 1 AND 3),
        CONSTRAINT CK_correo_captura_estado CHECK (estado IN ('CAPTURADO', 'FALLIDO'))
      ) ENGINE=InnoDB
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE certificado_correo_capturas');
  }
}
