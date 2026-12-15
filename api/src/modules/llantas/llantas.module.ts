import { Global, Module } from '@nestjs/common';
import { LlantasController } from './llantas.controller';
import { LlantasService } from './llantas.service';

/** Global: la campana (notificaciones) usa sus avisos. */
@Global()
@Module({ controllers: [LlantasController], providers: [LlantasService], exports: [LlantasService] })
export class LlantasModule {}
