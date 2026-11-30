import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

@Entity('certificado_correo_capturas')
export class CertificadoCorreo {
  @PrimaryColumn({ type: 'int' })
  certificado_id: number;

  @Column({ type: 'int' })
  actor_id: number;

  @Column({ type: 'varchar', length: 16 })
  estado: 'CAPTURADO' | 'FALLIDO';

  @Column({ type: 'tinyint', unsigned: true })
  intentos: number;

  @Column({ type: 'varchar', length: 32, nullable: true })
  error_codigo: 'CAPTURA_NO_DISPONIBLE' | null;

  @UpdateDateColumn({ type: 'datetime' })
  actualizado_at: Date;
}
