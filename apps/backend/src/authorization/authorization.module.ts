import { Global, Module } from '@nestjs/common';
import { PatientAccessPolicy } from './patient-access.policy.js';

@Global()
@Module({ providers: [PatientAccessPolicy], exports: [PatientAccessPolicy] })
export class AuthorizationModule {}
