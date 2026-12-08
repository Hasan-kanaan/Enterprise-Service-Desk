import { AsyncLocalStorage } from 'node:async_hooks';
import type { UserRole } from '../../generated/prisma/client';

/**
 * What every log line and audit row needs to know about the request it came
 * from. The auth guard fills in the actor once it knows who is calling.
 */
export type RequestContext = {
  requestId: string;
  ipAddress?: string;
  actor?: {
    id: number;
    displayName: string;
    role: UserRole;
    sessionId?: string;
  };
};

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(context: RequestContext, action: () => T) {
  return storage.run(context, action);
}

export function requestContext(): RequestContext | undefined {
  return storage.getStore();
}

export function setContextActor(actor: RequestContext['actor']) {
  const context = storage.getStore();
  if (context) context.actor = actor;
}
