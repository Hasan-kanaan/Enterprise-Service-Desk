import { LimitsModule } from '../limits/limits.module';
import { Test } from '@nestjs/testing';
import { Readable } from 'node:stream';
import { PrismaService } from '../prisma/prisma.service';
import { PrismaModule } from '../prisma/prisma.module';
import { CompanyKnowledgeProcessingWorker } from './company-knowledge-processing.worker';
import {
  COMPANY_KNOWLEDGE_DOCLING_CONFIG,
  companyKnowledgeDoclingConfig,
  type CompanyKnowledgeDoclingConfig,
} from './company-knowledge-docling.config';
import { CompanyKnowledgeDoclingHttpAdapter } from './company-knowledge-docling-http.adapter';
import {
  COMPANY_KNOWLEDGE_DOCLING_TASK_PORT,
  type CompanyKnowledgeDoclingTaskPort,
} from './company-knowledge-docling-task.port';
import { CompanyKnowledgeModule } from './company-knowledge.module';
import { CompanyKnowledgeStatusGateway } from './company-knowledge-status.gateway';
import { CompanyKnowledgeStorage } from './company-knowledge.storage';
import { CompanyKnowledgeTextExtractionService } from './company-knowledge-text-extraction.service';

class MockCompanyKnowledgeStorage extends CompanyKnowledgeStorage {
  put(): Promise<void> {
    return Promise.resolve();
  }

  stream(): Readable {
    return Readable.from([]);
  }

  remove(): Promise<void> {
    return Promise.resolve();
  }
}

function moduleBuilder(storage: CompanyKnowledgeStorage) {
  return Test.createTestingModule({
    imports: [LimitsModule, PrismaModule, CompanyKnowledgeModule],
  })
    .overrideProvider(PrismaService)
    .useValue({})
    .overrideProvider(CompanyKnowledgeStorage)
    .useValue(storage)
    .overrideProvider(CompanyKnowledgeTextExtractionService)
    .useValue({ extract: jest.fn() })
    .overrideProvider(CompanyKnowledgeStatusGateway)
    .useValue({ emitStatus: jest.fn() });
}

describe('CompanyKnowledgeModule Docling provider', () => {
  it('leaves the optional task port unavailable when Docling is disabled', async () => {
    const storage = new MockCompanyKnowledgeStorage();
    const moduleRef = await moduleBuilder(storage)
      .overrideProvider(COMPANY_KNOWLEDGE_DOCLING_CONFIG)
      .useValue(companyKnowledgeDoclingConfig({ NODE_ENV: 'test' }))
      .compile();

    try {
      const companyKnowledgeModule = moduleRef.select(CompanyKnowledgeModule);
      expect(
        companyKnowledgeModule.get(COMPANY_KNOWLEDGE_DOCLING_TASK_PORT, {
          strict: true,
        }),
      ).toBeUndefined();
      expect(
        companyKnowledgeModule.get(CompanyKnowledgeProcessingWorker, {
          strict: true,
        }),
      ).toHaveProperty('doclingTasks', undefined);
    } finally {
      await moduleRef.close();
    }
  });

  it('provides the adapter through the task port using the existing storage provider', async () => {
    const storage = new MockCompanyKnowledgeStorage();
    const config: CompanyKnowledgeDoclingConfig = companyKnowledgeDoclingConfig(
      {
        NODE_ENV: 'development',
        COMPANY_KNOWLEDGE_DOCLING_ENABLED: 'true',
        COMPANY_KNOWLEDGE_DOCLING_BASE_URL: 'http://localhost:5002',
      },
    );
    const moduleRef = await moduleBuilder(storage)
      .overrideProvider(COMPANY_KNOWLEDGE_DOCLING_CONFIG)
      .useValue(config)
      .compile();

    try {
      const adapter = moduleRef
        .select(CompanyKnowledgeModule)
        .get<CompanyKnowledgeDoclingTaskPort>(
          COMPANY_KNOWLEDGE_DOCLING_TASK_PORT,
          { strict: true },
        );
      expect(adapter).toBeInstanceOf(CompanyKnowledgeDoclingHttpAdapter);
      expect(adapter).toHaveProperty('storage', storage);
    } finally {
      await moduleRef.close();
    }
  });

  it('fails module initialization with a sanitized error for invalid enabled configuration', async () => {
    const names = [
      'NODE_ENV',
      'COMPANY_KNOWLEDGE_DOCLING_ENABLED',
      'COMPANY_KNOWLEDGE_DOCLING_BASE_URL',
    ] as const;
    const original = new Map(
      names.map((name) => [name, process.env[name]] as const),
    );
    process.env.NODE_ENV = 'production';
    process.env.COMPANY_KNOWLEDGE_DOCLING_ENABLED = 'true';
    process.env.COMPANY_KNOWLEDGE_DOCLING_BASE_URL =
      'http://docling.invalid:5002';

    try {
      await expect(
        moduleBuilder(new MockCompanyKnowledgeStorage()).compile(),
      ).rejects.toThrow(
        'COMPANY_KNOWLEDGE_DOCLING_BASE_URL must use HTTPS outside local development',
      );
    } finally {
      for (const name of names) {
        const value = original.get(name);
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});
