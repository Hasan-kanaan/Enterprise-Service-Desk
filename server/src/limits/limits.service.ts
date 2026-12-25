import {
  Injectable,
  Logger,
  OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { Redis } from 'iovalkey';
import type { ServiceCheck } from '../monitoring/service-checks';
import { deployedMode, jwtSecret } from '../security/security.config';
import type { LimitRule, LimitStore, SlowdownRule } from './limit-store';
import { MemoryLimitStore } from './memory-limit-store';
import { ValkeyLimitStore } from './valkey-limit-store';

const COMMAND_TIMEOUT_MS = 250;
const PAUSE_AFTER_FAILURE_MS = 5000;

export function valkeyUrl(env: NodeJS.ProcessEnv = process.env) {
  const value = env.VALKEY_URL?.trim();
  if (!value) {
    if (deployedMode(env)) throw new Error('Production requires VALKEY_URL');
    return null;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Invalid VALKEY_URL');
  }
  if (!['redis:', 'rediss:'].includes(url.protocol))
    throw new Error('Invalid VALKEY_URL');
  return value;
}

@Injectable()
export class LimitsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LimitsService.name);
  private readonly memory: LimitStore = new MemoryLimitStore();
  private readonly secret = createHmac('sha256', jwtSecret())
    .update('limit-keys')
    .digest();
  private readonly client: Redis | null;
  private readonly shared: LimitStore | null;
  private pausedUntil = 0;
  private usingMemory = false;

  constructor() {
    const url = valkeyUrl();
    this.client = url
      ? new Redis(url, {
          keyPrefix: `${process.env.VALKEY_KEY_PREFIX || 'service-desk'}:limits:`,
          enableOfflineQueue: false,
          autoResendUnfulfilledCommands: false,
          maxRetriesPerRequest: 0,
          connectTimeout: 2000,
          commandTimeout: COMMAND_TIMEOUT_MS,
          retryStrategy: (times) => Math.min(times * 200, 5000),
        })
      : null;
    this.client?.on('error', () => undefined);
    this.shared = this.client ? new ValkeyLimitStore(this.client) : null;
  }

  async onModuleInit() {
    if (!this.client) {
      this.logger.warn(
        'VALKEY_URL is not set: limits are counted in memory, by this server only',
      );
      return;
    }
    const until = Date.now() + 2000;
    while (this.client.status !== 'ready' && Date.now() < until)
      await new Promise((resolve) => setTimeout(resolve, 20));
  }

  onModuleDestroy() {
    this.client?.disconnect();
  }

  key(kind: string, ...identifiers: (string | number)[]) {
    const hash = createHmac('sha256', this.secret)
      .update(JSON.stringify(identifiers.map(String)))
      .digest('base64url')
      .slice(0, 24);
    return `${kind}:${hash}`;
  }

  take(rules: LimitRule[]) {
    return this.run((store) => store.take(rules));
  }

  giveBack(rule: LimitRule, amount: number, at: number) {
    return this.run((store) => store.giveBack(rule, amount, at));
  }

  used(rule: LimitRule) {
    return this.run((store) => store.used(rule));
  }

  attempt(rules: SlowdownRule[]) {
    return this.run((store) => store.attempt(rules));
  }

  forget(keys: string[], undo: string[] = []) {
    return this.run((store) => store.forget(keys, undo));
  }

  async check(): Promise<ServiceCheck> {
    if (!this.client)
      return {
        configured: false,
        detail:
          'VALKEY_URL is not set: limits are counted in memory, by this server only',
      };
    const started = Date.now();
    try {
      await this.client.ping();
      return {
        configured: true,
        reachable: true,
        latencyMs: Date.now() - started,
      };
    } catch {
      return {
        configured: true,
        reachable: false,
        latencyMs: Date.now() - started,
        detail:
          'Connection failed. Limits are counted in memory, by each server separately, until it is back',
      };
    }
  }

  private async run<T>(action: (store: LimitStore) => Promise<T>): Promise<T> {
    if (
      this.shared &&
      this.client?.status === 'ready' &&
      Date.now() >= this.pausedUntil
    )
      try {
        const result = await action(this.shared);
        this.report(false);
        return result;
      } catch {
        this.pausedUntil = Date.now() + PAUSE_AFTER_FAILURE_MS;
      }
    if (this.shared) this.report(true);
    return action(this.memory);
  }

  private report(memory: boolean) {
    if (memory === this.usingMemory) return;
    this.usingMemory = memory;
    if (memory)
      this.logger.error(
        'Valkey is unavailable: limits are counted in memory until it is back',
      );
    else this.logger.log('Valkey is back: limits are shared again');
  }
}
