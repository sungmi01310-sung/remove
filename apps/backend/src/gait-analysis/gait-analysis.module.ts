import { Module } from '@nestjs/common';
import { AnalysisResultsModule } from '../analysis-results/analysis-results.module.js';
import { GaitAnalysisController } from './gait-analysis.controller.js';
import { GaitAnalysisService } from './gait-analysis.service.js';

@Module({ imports: [AnalysisResultsModule], controllers: [GaitAnalysisController], providers: [GaitAnalysisService] })
export class GaitAnalysisModule {}
