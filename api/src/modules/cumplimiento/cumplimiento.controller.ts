import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Contexto, Permisos } from '../../common/auth/decoradores';
import { Ctx } from '../../common/auth/tipos';
import { CumplimientoService } from './cumplimiento.service';

/** CUMPLIMIENTO por sede: documentos de las unidades, licencias y horas de servicio y descanso de los pilotos. */
@ApiTags('cumplimiento')
@ApiBearerAuth()
@Controller('cumplimiento')
export class CumplimientoController {
  constructor(private readonly cumplimiento: CumplimientoService) {}
  @Get('documentos') @Permisos('flota.ver') documentos(@Contexto() ctx: Ctx) { return this.cumplimiento.documentos(ctx); }
  @Get('pilotos') @Permisos('pilotos.ver') pilotos(@Contexto() ctx: Ctx) { return this.cumplimiento.pilotos(ctx); }
}
