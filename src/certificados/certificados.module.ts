import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CertificadoEsterilizacion } from './entities/certificado-esterilizacion.entity.js';
import { SecuenciaConsecutivos } from '../documentos/entities/secuencia-consecutivos.entity.js';
import { CertificadosService } from './certificados.service.js';
import { CertificadosController } from './certificados.controller.js';
import { FormatosDocumentalesModule } from '../formatos-documentales/formatos-documentales.module.js';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { CertificadoCorreoController } from './certificado-correo.controller.js';
import { CertificadoCorreoService } from './certificado-correo.service.js';
import { CertificadoCorreoCaptura } from './certificado-correo-captura.js';
import { CertificadoCorreo } from './entities/certificado-correo.entity.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([CertificadoEsterilizacion, SecuenciaConsecutivos, CertificadoCorreo]),
    FormatosDocumentalesModule,
    AuditoriaModule,
    AuthModule,
  ],
  controllers: [CertificadosController, CertificadoCorreoController],
  providers: [CertificadosService, CertificadoCorreoService, CertificadoCorreoCaptura],
  exports: [CertificadosService],
})
export class CertificadosModule {}
