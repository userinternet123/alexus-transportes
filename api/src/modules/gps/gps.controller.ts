import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Contexto, Permisos } from '../../common/auth/decoradores';
import { Ctx } from '../../common/auth/tipos';
import { GpsService } from './gps.service';

/** RASTREO GPS por sede: posiciones (proveedor o app), última ubicación de cada cabezal y recorrido con excesos y paradas. */
@ApiTags('gps')
@ApiBearerAuth()
@Controller('gps')
export class GpsController {
  constructor(private readonly gps: GpsService) {}
  @Post('posiciones') @Permisos('gps.registrar') registrar(@Contexto() ctx: Ctx, @Body() b: unknown) { return this.gps.registrar(ctx, b); }
  @Get('ultimas') @Permisos('gps.ver') ultimas(@Contexto() ctx: Ctx) { return this.gps.ultimas(ctx); }
  @Get('recorrido') @Permisos('gps.ver') recorrido(@Contexto() ctx: Ctx, @Query() q: unknown) { return this.gps.recorrido(ctx, q); }
}
