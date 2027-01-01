import { Module } from '@nestjs/common';
import { AnalysisResultAccess } from './analysis-result-access.service.js';

@Module({ providers: [AnalysisResultAccess], exports: [AnalysisResultAccess] })
export class AnalysisResultsModule {}
