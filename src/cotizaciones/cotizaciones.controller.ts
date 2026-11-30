import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import * as XLSX from '@e965/xlsx';
import { PdfGeneratorService } from '../pdf/pdf-generator.service.js';
import { CotizacionesService } from './cotizaciones.service.js';
import { CreateCotizacionDto } from './dto/create-cotizacion.dto.js';
import {
  UpdateCotizacionDto,
  QuoteVersionDto,
} from './dto/update-cotizacion.dto.js';
import {
  ScopedPermissions,
  RequirePermission,
} from '../rbac/require-permission.decorator.js';
import type { RbacRequest } from '../rbac/authorization.guard.js';
import {
  ApiBody,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { UploadedQuoteItemImage } from './cotizacion-item-image.service.js';

@Controller('cotizaciones')
@ApiTags('Cotizaciones')
@ScopedPermissions()
export class CotizacionesController {
  constructor(
    private readonly cotizacionesService: CotizacionesService,
    private readonly pdfGenerator: PdfGeneratorService,
  ) {}

  @Post()
  @RequirePermission('cotizaciones.crear')
  @ApiHeader({
    name: 'x-scope-id',
    required: false,
    description:
      'Ámbito autorizado opcional; solo acota la operación. Al crear, el ámbito se deriva del cliente de la cotización.',
    schema: { type: 'integer', minimum: 1 },
  })
  @ApiOperation({ summary: 'Crear cotización' })
  @ApiResponse({ status: 201, description: 'Cotización creada' })
  @ApiResponse({ status: 400, description: 'Datos inválidos' })
  create(
    @Body() createCotizacionDto: CreateCotizacionDto,
    @Req() request: RbacRequest,
  ) {
    return this.cotizacionesService.create(createCotizacionDto, request.rbac);
  }

  @Get()
  @RequirePermission('cotizaciones.ver')
  @ApiOperation({ summary: 'Listar cotizaciones' })
  @ApiResponse({ status: 200, description: 'Lista de cotizaciones' })
  findAll(@Req() request: RbacRequest) {
    return this.cotizacionesService.findAll(request.rbac);
  }

  @Get('exportar')
  @CriticalRateLimit(10)
  @ApiOperation({ summary: 'Exportar cotizaciones a Excel' })
  @ApiResponse({ status: 200, description: 'Archivo Excel con cotizaciones' })
  @RequirePermission('cotizaciones.exportar')
  async exportar(@Req() request: RbacRequest, @Res() response: Response) {
    const cotizaciones = await this.cotizacionesService.findAll(request.rbac);
    const rows = cotizaciones.map((quote) => [
      quote.id,
      quote.consecutivo,
      quote.estado,
      quote.cliente?.razon_social ?? '',
      quote.fecha instanceof Date ? quote.fecha.toISOString().slice(0, 10) : String(quote.fecha ?? ''),
      Number(quote.total ?? 0),
    ]);
    const sheet = XLSX.utils.aoa_to_sheet([
      ['ID', 'Consecutivo', 'Estado', 'Cliente', 'Fecha', 'Total'],
      ...rows,
    ]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Cotizaciones');
    const bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });
    response.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.setHeader('Content-Disposition', 'attachment; filename="cotizaciones.xlsx"');
    return response.send(bytes);
  }

  @Get('iva-vigente')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('cotizaciones.crear')
  @ApiOperation({
    summary: 'Consultar la versión de IVA vigente para nuevos borradores',
  })
  currentIva() {
    return this.cotizacionesService.currentIva();
  }

  @Get(':id')
  @RequirePermission('cotizaciones.ver')
  @ApiOperation({ summary: 'Consultar cotización' })
  @ApiResponse({ status: 200, description: 'Cotización encontrada' })
  findOne(@Param('id', ParseIntPipe) id: number, @Req() request: RbacRequest) {
    return this.cotizacionesService.findOne(id, request.rbac);
  }

  @Get(':id/previsualizar')
  @CriticalRateLimit(10)
  @RequirePermission('cotizaciones.previsualizar')
  @ApiOperation({ summary: 'Previsualizar cotización' })
  @ApiResponse({ status: 200, description: 'Contenido de la cotización' })
  previsualizar(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: RbacRequest,
  ) {
    return this.cotizacionesService.previsualizar(id, request.rbac);
  }

  @Post(':id/emitir')
  @CriticalRateLimit(10)
  @RequirePermission('cotizaciones.emitir')
  @ApiOperation({ summary: 'Emitir cotización' })
  @ApiResponse({ status: 201, description: 'Cotización emitida' })
  emitir(@Param('id', ParseIntPipe) id: number, @Req() request: RbacRequest) {
    return this.cotizacionesService.emitir(id, request.rbac);
  }

  @Post(':id/aceptar')
  @RequirePermission('cotizaciones.aceptar')
  @ApiOperation({ summary: 'Registrar aceptación del cliente sobre cotización aprobada y emitida' })
  aceptar(@Param('id', ParseIntPipe) id: number, @Req() request: RbacRequest) {
    return this.cotizacionesService.aceptar(id, request.rbac);
  }

  @Get(':id/descargar')
  @CriticalRateLimit(10)
  @RequirePermission('cotizaciones.descargar')
  @ApiOperation({ summary: 'Descargar PDF de cotización' })
  @ApiResponse({ status: 200, description: 'Archivo PDF' })
  async descargar(
    @Param('id', ParseIntPipe) id: number,
    @Res() response: Response,
    @Req() request: RbacRequest,
  ) {
    const quote = await this.cotizacionesService.ensurePdfCurrent(
      id,
      request.rbac,
    );
    if (!quote.pdf_url)
      return response
        .status(404)
        .send({ message: 'La cotización aún no tiene PDF emitido' });
    const pdf = await this.pdfGenerator.getFile(
      quote.pdf_url,
      quote.hash_pdf ?? undefined,
    );
    response.setHeader(
      'Cache-Control',
      'private, no-store, no-cache, must-revalidate',
    );
    response.setHeader('Pragma', 'no-cache');
    response.setHeader('Content-Type', 'application/pdf');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="${quote.consecutivo}.pdf"`,
    );
    return response.send(pdf);
  }

  @Post(':id/aprobar')
  @RequirePermission('cotizaciones.aprobar_interna')
  @ApiOperation({ summary: 'Aprobar un borrador sin modificar su contenido' })
  aprobar(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: QuoteVersionDto,
    @Req() request: RbacRequest,
  ) {
    return this.cotizacionesService.aprobar(id, dto.version, request.rbac);
  }

  @Put(':id/items/:itemId/imagen')
  @CriticalRateLimit(5)
  @UseInterceptors(
    FileInterceptor('imagen', { limits: { fileSize: 5 * 1024 * 1024 } }),
  )
  @RequirePermission('cotizaciones.editar')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { imagen: { type: 'string', format: 'binary' } },
      required: ['imagen'],
    },
  })
  @ApiOperation({
    summary: 'Adjuntar una imagen opcional a un ítem de Insumos',
  })
  uploadItemImage(
    @Param('id', ParseIntPipe) id: number,
    @Param('itemId', ParseIntPipe) itemId: number,
    @UploadedFile() file: UploadedQuoteItemImage | undefined,
    @Req() request: RbacRequest,
  ) {
    return this.cotizacionesService.uploadItemImage(
      id,
      itemId,
      file,
      request.rbac,
    );
  }

  @Delete(':id/items/:itemId/imagen')
  @RequirePermission('cotizaciones.editar')
  @ApiOperation({ summary: 'Quitar la imagen de un ítem de Insumos' })
  removeItemImage(
    @Param('id', ParseIntPipe) id: number,
    @Param('itemId', ParseIntPipe) itemId: number,
    @Req() request: RbacRequest,
  ) {
    return this.cotizacionesService.removeItemImage(
      id,
      itemId,
      request.rbac,
    );
  }

  @Put(':id')
  @RequirePermission('cotizaciones.editar')
  @ApiOperation({ summary: 'Actualizar cotización' })
  @ApiResponse({ status: 200, description: 'Cotización actualizada' })
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() updateCotizacionDto: UpdateCotizacionDto,
    @Req() request: RbacRequest,
  ) {
    return this.cotizacionesService.update(
      id,
      updateCotizacionDto,
      request.rbac,
    );
  }

  @Delete(':id')
  @ApiForbiddenResponse({ description: 'Eliminación de cotizaciones denegada. Las cotizaciones se conservan; usar la solicitud de anulación cuando corresponda.' })
  // No permission is granted for quote deletion. The scoped guard denies this
  // route and the handler fails closed to keep the historical record intact.
  async remove(
    @Param('id', ParseIntPipe) _id: number,
    @Req() _request: RbacRequest,
  ): Promise<void> {
    throw new ForbiddenException(
      'La eliminación de cotizaciones no está autorizada; usa la solicitud de anulación cuando corresponda',
    );
  }
}
import { CriticalRateLimit } from '../auth/critical-rate-limit.decorator.js';
