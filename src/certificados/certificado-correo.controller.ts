import { Body, Controller, Get, Header, HttpCode, Param, ParseIntPipe, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Equals } from 'class-validator';
import { CriticalRateLimit } from '../auth/critical-rate-limit.decorator.js';
import type { RbacRequest } from '../rbac/authorization.guard.js';
import { RequirePermission, ScopedPermissions } from '../rbac/require-permission.decorator.js';
import { CertificadoCorreoService } from './certificado-correo.service.js';

class ConfirmarCapturaDto {
  @ApiProperty({ type: Boolean, enum: [true] })
  @Equals(true)
  confirmado: boolean;
}

class EstadoCapturaDto {
  @ApiProperty()
  certificado_id: number;

  @ApiProperty({ enum: ['PENDIENTE', 'CAPTURADO', 'FALLIDO'] })
  estado: string;

  @ApiProperty()
  intentos: number;

  @ApiProperty({ type: String, nullable: true })
  error_codigo: string | null;
}

@Controller('certificados')
@ScopedPermissions()
@ApiTags('Certificados')
export class CertificadoCorreoController {
  constructor(private readonly correo: CertificadoCorreoService) {}

  @Get(':id/correo/captura')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('certificados.descargar')
  @ApiOperation({ summary: 'Consultar el estado de la captura de correo del certificado' })
  @ApiResponse({ status: 200, type: EstadoCapturaDto })
  @ApiResponse({ status: 404, description: 'Certificado no encontrado' })
  @ApiResponse({ status: 503, description: 'Buzón local deshabilitado' })
  status(@Param('id', ParseIntPipe) id: number, @Req() request: RbacRequest) {
    return this.correo.status(id, request.rbac);
  }

  @Post(':id/correo/captura')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @CriticalRateLimit(5)
  @RequirePermission('certificados.descargar')
  @ApiOperation({ summary: 'Capturar un correo de prueba de certificado en el buzón local' })
  @ApiResponse({ status: 200, type: EstadoCapturaDto })
  @ApiResponse({ status: 400, description: 'Confirmación inválida' })
  @ApiResponse({ status: 404, description: 'Certificado no encontrado' })
  @ApiResponse({ status: 409, description: 'Certificado no elegible o intentos agotados' })
  @ApiResponse({ status: 503, description: 'Buzón local deshabilitado' })
  capture(@Param('id', ParseIntPipe) id: number, @Body() dto: ConfirmarCapturaDto, @Req() request: RbacRequest) {
    return this.correo.capture(id, dto.confirmado, request.rbac);
  }
}
