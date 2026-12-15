import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Contexto, Permisos } from '../../common/auth/decoradores';
import { Ctx } from '../../common/auth/tipos';
import { IncidentesService } from './incidentes.service';

/** INCIDENTES Y MULTAS por sede: accidentes, multas, robos y daños, con seguro, responsable y costo neto. */
@ApiTags('incidentes')
@ApiBearerAuth()
@Controller('incidentes')
export class IncidentesController {
  constructor(private readonly incidentes: IncidentesService) {}
  @Get() @Permisos('incidentes.ver') listar(@Contexto() ctx: Ctx, @Query() q: unknown) { return this.incidentes.listar(ctx, q); }
  @Get('indicadores') @Permisos('incidentes.ver') indicadores(@Contexto() ctx: Ctx, @Query() q: unknown) { return this.incidentes.indicadores(ctx, q); }
  @Get(':id') @Permisos('incidentes.ver') detalle(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number) { return this.incidentes.detalle(ctx, id); }
  @Post() @Permisos('incidentes.registrar') crear(@Contexto() ctx: Ctx, @Body() b: unknown) { return this.incidentes.crear(ctx, b); }
  @Put(':id') @Permisos('incidentes.editar') editar(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number, @Body() b: unknown) { return this.incidentes.editar(ctx, id, b); }
  @Put(':id/descuento-aplicado') @Permisos('incidentes.editar') descuento(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number) { return this.incidentes.aplicarDescuento(ctx, id); }
  @Put(':id/estado') @Permisos('incidentes.editar') estado(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number, @Body() b: unknown) { return this.incidentes.cambiarEstado(ctx, id, b); }
  @Post(':id/notas') @Permisos('incidentes.ver') nota(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number, @Body() b: unknown) { return this.incidentes.agregarNota(ctx, id, b); }
}
