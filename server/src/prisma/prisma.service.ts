import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '../../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

export const DEFAULT_DATABASE_POOL_SIZE = 20;

export function databasePoolSize(
  value = process.env.DATABASE_POOL_SIZE,
): number {
  if (value === undefined || value.trim() === '')
    return DEFAULT_DATABASE_POOL_SIZE;
  const size = Number(value);
  if (!Number.isInteger(size) || size < 2 || size > 200)
    throw new Error('DATABASE_POOL_SIZE must be a whole number from 2 to 200');
  return size;
}

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    const adapter = new PrismaPg({
      connectionString: process.env.DATABASE_URL,
      max: databasePoolSize(),
      options: '-c TimeZone=UTC',
    });

    super({ adapter });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
