import { Module } from '@nestjs/common';
import { PatientCheckInsController } from './patient-check-ins.controller.js';
import { PatientCheckInsService } from './patient-check-ins.service.js';

@Module({ controllers: [PatientCheckInsController], providers: [PatientCheckInsService] })
export class PatientCheckInsModule {}
