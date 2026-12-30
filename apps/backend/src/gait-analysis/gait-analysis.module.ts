import { Module } from '@nestjs/common';
import { GaitAnalysisController } from './gait-analysis.controller.js';
import { GaitAnalysisService } from './gait-analysis.service.js';

@Module({ controllers: [GaitAnalysisController], providers: [GaitAnalysisService] })
export class GaitAnalysisModule {}
