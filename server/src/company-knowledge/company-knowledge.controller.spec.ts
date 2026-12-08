import { Reflector } from '@nestjs/core';
import { UserRole } from '../../generated/prisma/client';
import { AuthGuard } from '../auth/auth.guard';
import { ROLES_KEY } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CompanyKnowledgeController } from './company-knowledge.controller';

describe('CompanyKnowledgeController authorization', () => {
  const reflector = new Reflector();

  it.each([
    'retry',
    'resolveUnknownDoclingAttempt',
    'saveRevision',
    'setFigureReviewed',
    'publish',
    'reject',
    'retrySearchIndex',
  ])('restricts %s to SUPER_ADMIN', (methodName) => {
    const handler =
      CompanyKnowledgeController.prototype[
        methodName as
          | 'retry'
          | 'resolveUnknownDoclingAttempt'
          | 'saveRevision'
          | 'setFigureReviewed'
          | 'publish'
          | 'reject'
          | 'retrySearchIndex'
      ];
    expect(
      reflector.getAllAndOverride<string[]>(ROLES_KEY, [
        handler,
        CompanyKnowledgeController,
      ]),
    ).toEqual([UserRole.SUPER_ADMIN]);
  });

  it('lets admins read extracted text, read-only', () => {
    expect(
      reflector.getAllAndOverride<string[]>(ROLES_KEY, [
        Object.getOwnPropertyDescriptor(
          CompanyKnowledgeController.prototype,
          'extractedText',
        )!.value as () => unknown,
        CompanyKnowledgeController,
      ]),
    ).toEqual([UserRole.ADMIN, UserRole.SUPER_ADMIN]);
  });

  it('keeps authentication and role guards on the controller', () => {
    expect(
      Reflect.getMetadata('__guards__', CompanyKnowledgeController),
    ).toEqual([AuthGuard, RolesGuard]);
  });
});
