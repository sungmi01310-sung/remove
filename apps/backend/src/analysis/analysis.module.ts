import { Module } from '@nestjs/common';
import { AnalysisContextFactory } from './analysis-context.factory.js';
import { AnalysisController } from './analysis.controller.js';

@Module({ controllers: [AnalysisController], providers: [AnalysisContextFactory], exports: [AnalysisContextFactory] })
export class AnalysisModule {}
