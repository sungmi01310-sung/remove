import { Module } from '@nestjs/common';
import { AnalysisResultsModule } from '../analysis-results/analysis-results.module.js';
import { PostureResultsController } from './posture-results.controller.js';
import { PostureResultsService } from './posture-results.service.js';

@Module({ imports: [AnalysisResultsModule], controllers: [PostureResultsController], providers: [PostureResultsService] })
export class PostureResultsModule {}
