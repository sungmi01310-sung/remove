import { Module } from '@nestjs/common';
import { AiJobsModule } from '../ai-jobs/ai-jobs.module.js';
import { AuthorizationModule } from '../authorization/authorization.module.js';
import { ConsentsModule } from '../consents/consents.module.js';
import { TherapyNotesController } from './therapy-notes.controller.js';
import { TherapyNotesService } from './therapy-notes.service.js';

@Module({
  imports: [AuthorizationModule, ConsentsModule, AiJobsModule],
  controllers: [TherapyNotesController],
  providers: [TherapyNotesService],
})
export class TherapyNotesModule {}
