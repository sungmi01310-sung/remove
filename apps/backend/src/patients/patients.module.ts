import { Module } from '@nestjs/common';
import { PatientTimelineService } from './patient-timeline.service.js';
import { PatientsController } from './patients.controller.js';
import { PatientsService } from './patients.service.js';

@Module({ controllers: [PatientsController], providers: [PatientsService, PatientTimelineService], exports: [PatientsService] })
export class PatientsModule {}
