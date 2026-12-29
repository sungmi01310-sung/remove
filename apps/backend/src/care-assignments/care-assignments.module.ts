import { Module } from '@nestjs/common';
import { CareAssignmentsController } from './care-assignments.controller.js';
import { CareAssignmentsService } from './care-assignments.service.js';

@Module({ controllers: [CareAssignmentsController], providers: [CareAssignmentsService] })
export class CareAssignmentsModule {}
