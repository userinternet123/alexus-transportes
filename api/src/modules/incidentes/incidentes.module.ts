import { Global, Module } from '@nestjs/common';
import { TallerModule } from '../taller/taller.module';
import { IncidentesController } from './incidentes.controller';
import { IncidentesService } from './incidentes.service';

/** Global: el costo por km (viajes) y la campana (notificaciones) lo usan sin importarse en círculo. */
@Global()
@Module({ imports: [TallerModule], controllers: [IncidentesController], providers: [IncidentesService], exports: [IncidentesService] })
export class IncidentesModule {}
