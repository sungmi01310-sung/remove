import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '@remove/shared-types';

export const ROLES_KEY = 'remove:roles';
/** 허용 역할 선언. 서버가 검증한 Membership.role 기준으로 RolesGuard가 확인한다(불일치 403). */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
