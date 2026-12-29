import { Module } from '@nestjs/common';
import { PostureResultsController } from './posture-results.controller.js';
import { PostureResultsService } from './posture-results.service.js';

@Module({ controllers: [PostureResultsController], providers: [PostureResultsService] })
export class PostureResultsModule {}
