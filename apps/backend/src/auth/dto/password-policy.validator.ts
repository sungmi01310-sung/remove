import { registerDecorator, type ValidationOptions } from 'class-validator';
import { checkPasswordPolicy } from '../services/password.service.js';

/** 서버 비밀번호 정책(최소 15자·최대 128자·512바이트·제어문자 금지). 공백은 제거하지 않는다. */
export function IsPasswordPolicy(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'passwordPolicy',
      target: object.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => typeof value === 'string' && checkPasswordPolicy(value).ok,
      },
    });
}
