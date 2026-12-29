import { Module } from '@nestjs/common';
import { ClinicalAssessmentsController } from './clinical-assessments.controller.js';
import { ClinicalAssessmentsService } from './clinical-assessments.service.js';

@Module({ controllers: [ClinicalAssessmentsController], providers: [ClinicalAssessmentsService] })
export class AssessmentsModule {}
