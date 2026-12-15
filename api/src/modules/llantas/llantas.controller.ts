import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Contexto, Permisos } from '../../common/auth/decoradores';
import { Ctx } from '../../common/auth/tipos';
import { LlantasService } from './llantas.service';

/** LLANTAS en uso: montar, retirar, rotar, medir, reencauchar, desechar; mapa por unidad y rendimiento por marca.
 * (El registro de cada llanta —serie, marca, medida, precio— es el catálogo /llantas.) */
@ApiTags('llantas')
@ApiBearerAuth()
@Controller('gestion-llantas')
export class LlantasController {
  constructor(private readonly llantas: LlantasService) {}
  @Get() @Permisos('llantas.ver') inventario(@Query() q: unknown) { return this.llantas.inventario(q); }
  @Get('mapa') @Permisos('llantas.ver') mapa(@Query() q: unknown) { return this.llantas.mapa(q); }
  @Get('rendimiento') @Permisos('llantas.ver') rendimiento() { return this.llantas.rendimiento(); }
  @Get(':id') @Permisos('llantas.ver') detalle(@Param('id', ParseIntPipe) id: number) { return this.llantas.detalle(id); }
  @Post(':id/montar') @Permisos('llantas.editar') montar(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number, @Body() b: unknown) { return this.llantas.montar(ctx, id, b); }
  @Post(':id/retirar') @Permisos('llantas.editar') retirar(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number, @Body() b: unknown) { return this.llantas.retirar(ctx, id, b); }
  @Post(':id/rotar') @Permisos('llantas.editar') rotar(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number, @Body() b: unknown) { return this.llantas.rotar(ctx, id, b); }
  @Post(':id/mediciones') @Permisos('llantas.editar') medir(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number, @Body() b: unknown) { return this.llantas.medir(ctx, id, b); }
  @Post(':id/reencauche') @Permisos('llantas.editar') enviar(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number, @Body() b: unknown) { return this.llantas.enviarReencauche(ctx, id, b); }
  @Put(':id/reencauche/:rid') @Permisos('llantas.editar') resultado(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number, @Param('rid', ParseIntPipe) rid: number, @Body() b: unknown) { return this.llantas.resultadoReencauche(ctx, id, rid, b); }
  @Put(':id/desechar') @Permisos('llantas.eliminar') desechar(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number, @Body() b: unknown) { return this.llantas.desechar(ctx, id, b); }
}
