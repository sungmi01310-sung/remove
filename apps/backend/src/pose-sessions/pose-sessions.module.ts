import { Global, Module } from '@nestjs/common';
import { PoseSessionsController } from './pose-sessions.controller.js';
import { PoseSessionsService } from './pose-sessions.service.js';

/** 동의 철회 시 진행 중 기록을 중단하도록 ConsentsService가 주입받는다(Global). */
@Global()
@Module({ controllers: [PoseSessionsController], providers: [PoseSessionsService], exports: [PoseSessionsService] })
export class PoseSessionsModule {}
