import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PdfGeneratorService } from '../pdf/pdf-generator.service.js';
import type { PermissionContext } from '../rbac/rbac-authorization.service.js';
import { CertificadoCorreoCaptura } from './certificado-correo-captura.js';
import { certificateWhere } from './certificados.service.js';
import { CertificadoCorreo } from './entities/certificado-correo.entity.js';
import { CertificadoEsterilizacion } from './entities/certificado-esterilizacion.entity.js';

const MAX_ATTEMPTS = 3;

@Injectable()
export class CertificadoCorreoService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly pdfGenerator: PdfGeneratorService,
    private readonly mailbox: CertificadoCorreoCaptura,
  ) {}

  async capture(id: number, confirmado: boolean, access: PermissionContext) {
    if (confirmado !== true) throw new BadRequestException('Confirme explícitamente la captura de prueba');
    const where = this.where(id, access);
    this.mailbox.requireEnabled();

    return this.dataSource.transaction(async (manager) => {
      const certificate = await manager.getRepository(CertificadoEsterilizacion).findOne({
        where,
        select: { id: true, estado: true, pdf_url: true, hash_pdf: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!certificate) throw new NotFoundException('Certificado no encontrado');
      if (certificate.estado !== 'Aprobado' || !certificate.pdf_url || !certificate.hash_pdf)
        throw new ConflictException('La captura requiere un certificado aprobado con PDF emitido');

      const repository = manager.getRepository(CertificadoCorreo);
      const previous = await repository.findOneBy({ certificado_id: id });
      if (previous?.estado === 'CAPTURADO') return this.result(previous);
      if ((previous?.intentos ?? 0) >= MAX_ATTEMPTS)
        throw new ConflictException('Se agotaron los intentos de captura');

      const row = repository.create({
        certificado_id: id,
        actor_id: access.policy.userId!,
        estado: 'CAPTURADO',
        intentos: (previous?.intentos ?? 0) + 1,
        error_codigo: null,
      });
      try {
        const pdf = await this.pdfGenerator.getFile(certificate.pdf_url, certificate.hash_pdf);
        await this.mailbox.capture(id, pdf);
      } catch {
        row.estado = 'FALLIDO';
        row.error_codigo = 'CAPTURA_NO_DISPONIBLE';
      }
      return this.result(await repository.save(row));
    });
  }

  async status(id: number, access: PermissionContext) {
    const where = this.where(id, access);
    this.mailbox.requireEnabled();
    const certificate = await this.dataSource.getRepository(CertificadoEsterilizacion).findOne({
      where,
      select: { id: true },
    });
    if (!certificate) throw new NotFoundException('Certificado no encontrado');
    const record = await this.dataSource.getRepository(CertificadoCorreo).findOneBy({ certificado_id: id });
    return record ? this.result(record) : {
      certificado_id: id, estado: 'PENDIENTE', intentos: 0, error_codigo: null,
    };
  }

  private where(id: number, access: PermissionContext) {
    if (access?.permission !== 'certificados.descargar')
      throw new ForbiddenException('Falta autorización para la captura de prueba');
    return certificateWhere(access, id);
  }

  private result({ certificado_id, estado, intentos, error_codigo }: CertificadoCorreo) {
    return { certificado_id, estado, intentos, error_codigo };
  }
}
