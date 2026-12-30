import { Module } from '@nestjs/common';
import { AiJobsModule } from '../ai-jobs/ai-jobs.module.js';
import { AuthorizationModule } from '../authorization/authorization.module.js';
import { ConsentsModule } from '../consents/consents.module.js';
import { FilesModule } from '../files/files.module.js';
import { ConsultationsController } from './consultations.controller.js';
import { ConsultationsService } from './consultations.service.js';

@Module({
  imports: [AuthorizationModule, ConsentsModule, FilesModule, AiJobsModule],
  controllers: [ConsultationsController],
  providers: [ConsultationsService],
  exports: [ConsultationsService],
})
export class ConsultationsModule {}
