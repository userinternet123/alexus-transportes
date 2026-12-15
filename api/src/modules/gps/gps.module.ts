import { Module } from '@nestjs/common';
import { GpsController } from './gps.controller';
import { GeocercasService } from './geocercas.service';
import { GpsService } from './gps.service';

@Module({ controllers: [GpsController], providers: [GpsService, GeocercasService], exports: [GpsService] })
export class GpsModule {}
