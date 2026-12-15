import { Body, Controller, Get, Headers, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Contexto, Permisos, Publico } from '../../common/auth/decoradores';
import { Ctx } from '../../common/auth/tipos';
import { GeocercasService } from './geocercas.service';
import { GpsService } from './gps.service';

/** RASTREO GPS por sede: posiciones (proveedor o app), última ubicación de cada cabezal y recorrido con excesos y paradas. */
@ApiTags('gps')
@ApiBearerAuth()
@Controller('gps')
export class GpsController {
  constructor(private readonly gps: GpsService, private readonly geocercas: GeocercasService) {}
  @Post('posiciones') @Permisos('gps.registrar') registrar(@Contexto() ctx: Ctx, @Body() b: unknown) { return this.gps.registrar(ctx, b); }
  @Get('ultimas') @Permisos('gps.ver') ultimas(@Contexto() ctx: Ctx) { return this.gps.ultimas(ctx); }
  @Get('recorrido') @Permisos('gps.ver') recorrido(@Contexto() ctx: Ctx, @Query() q: unknown) { return this.gps.recorrido(ctx, q); }

  /**
   * Entrada de un proveedor de GPS (Traccar, flespi u otro): sin sesión, con el token de la integración en el
   * encabezado X-Token, Authorization: Bearer … o ?token= (para proveedores que solo permiten una URL).
   */
  @Post('entrada/:id') @Publico() @Throttle({ default: { limit: 600, ttl: 60_000 } })
  entrada(@Param('id', ParseIntPipe) id: number, @Headers('x-token') xToken: string | undefined, @Headers('authorization') auth: string | undefined, @Query('token') qToken: string | undefined, @Body() b: unknown) {
    return this.gps.entrada(id, xToken ?? auth?.replace(/^Bearer\s+/i, '') ?? qToken, b);
  }

  @Get('integraciones') @Permisos('gps.configurar') integraciones() { return this.gps.integraciones(); }
  @Post('integraciones') @Permisos('gps.configurar') crear(@Contexto() ctx: Ctx, @Body() b: unknown) { return this.gps.crearIntegracion(ctx, b); }
  @Put('integraciones/:id') @Permisos('gps.configurar') editar(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number, @Body() b: unknown) { return this.gps.editarIntegracion(ctx, id, b); }
  @Post('integraciones/:id/token') @Permisos('gps.configurar') token(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number) { return this.gps.nuevoToken(ctx, id); }
  @Post('integraciones/probar') @Permisos('gps.configurar') probar(@Contexto() ctx: Ctx, @Body() b: unknown) { return this.gps.probar(ctx, b); }
  @Get('geocercas') @Permisos('gps.ver') geocercasLista(@Contexto() ctx: Ctx) { return this.geocercas.listar(ctx); }
  @Get('geocercas/visitas') @Permisos('gps.ver') visitas(@Contexto() ctx: Ctx, @Query() q: unknown) { return this.geocercas.visitas(ctx, q); }
  @Post('geocercas') @Permisos('gps.configurar') geocercaCrear(@Contexto() ctx: Ctx, @Body() b: unknown) { return this.geocercas.crear(ctx, b); }
  @Put('geocercas/:id') @Permisos('gps.configurar') geocercaEditar(@Contexto() ctx: Ctx, @Param('id', ParseIntPipe) id: number, @Body() b: unknown) { return this.geocercas.editar(ctx, id, b); }
  @Put('identificadores') @Permisos('gps.configurar') ids(@Contexto() ctx: Ctx, @Body() b: unknown) { return this.gps.asignarIds(ctx, b); }
}
