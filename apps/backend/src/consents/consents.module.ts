import { Global, Module } from '@nestjs/common';
import { ConsentPolicy } from './consent.policy.js';
import { ConsentsController } from './consents.controller.js';
import { ConsentsService } from './consents.service.js';

@Global()
@Module({ controllers: [ConsentsController], providers: [ConsentsService, ConsentPolicy], exports: [ConsentPolicy] })
export class ConsentsModule {}
