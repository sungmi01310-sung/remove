import { Module } from '@nestjs/common';
import { RehabGoalsController } from './rehab-goals.controller.js';
import { RehabGoalsService } from './rehab-goals.service.js';

@Module({ controllers: [RehabGoalsController], providers: [RehabGoalsService] })
export class RehabGoalsModule {}
