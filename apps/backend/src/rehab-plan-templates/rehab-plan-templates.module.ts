import { Module } from '@nestjs/common';
import { ExercisesModule } from '../exercises/exercises.module.js';
import { RehabPlanTemplatesController } from './rehab-plan-templates.controller.js';
import { RehabPlanTemplatesService } from './rehab-plan-templates.service.js';

@Module({ imports: [ExercisesModule], controllers: [RehabPlanTemplatesController], providers: [RehabPlanTemplatesService] })
export class RehabPlanTemplatesModule {}
