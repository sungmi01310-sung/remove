import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

/** 전역 DB 모듈: PrismaService 하나를 앱 전체에서 재사용한다. */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
