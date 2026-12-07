import { BadRequestException } from '@nestjs/common';
import {
  LegacyLinkMigrationService,
  resolveMappingTaskId,
} from './legacy-link-migration.service';

const mapping = { confluencePageId: '101', akashaPageId: 'page-a', title: 'A' };

describe('resolveMappingTaskId', () => {
  it('keeps the import task of each page when a space has several tasks', () => {
    const tasks = ['task-1', 'task-2'];
    expect(
      resolveMappingTaskId({ ...mapping, importTaskId: 'task-2' }, tasks),
    ).toBe('task-2');
    expect(
      resolveMappingTaskId({ ...mapping, importTaskId: 'task-1' }, tasks),
    ).toBe('task-1');
  });

  it('falls back to the only task for older callers', () => {
    expect(resolveMappingTaskId(mapping, ['task-1'])).toBe('task-1');
    expect(resolveMappingTaskId(mapping, [])).toBeNull();
  });

  it('rejects missing or unknown tasks instead of guessing', () => {
    expect(() => resolveMappingTaskId(mapping, ['task-1', 'task-2'])).toThrow(
      BadRequestException,
    );
    expect(() =>
      resolveMappingTaskId({ ...mapping, importTaskId: 'other' }, ['task-1']),
    ).toThrow(BadRequestException);
  });
});

describe('LegacyLinkMigrationService', () => {
  function createDb(inserted: unknown[]) {
    const query = (result: unknown) => {
      const chain: any = {
        select: () => chain,
        where: () => chain,
        execute: async () => result,
        executeTakeFirstOrThrow: async () => result,
      };
      return chain;
    };
    const trx = {
      insertInto: () => ({
        values: (rows: unknown[]) => {
          inserted.push(...rows);
          return { onConflict: () => ({ execute: async () => undefined }) };
        },
      }),
    };
    return {
      selectFrom: (table: string) =>
        table === 'pages'
          ? query([{ id: 'page-a', slugId: 'Nx2xvmcosB' }])
          : query({ slug: 'hh90oy5l' }),
      transaction: () => ({ execute: async (cb: any) => cb(trx) }),
    };
  }

  it('writes absolute target URLs based on APP_URL', async () => {
    const inserted: any[] = [];
    const service = new LegacyLinkMigrationService(
      createDb(inserted) as never,
      { getAppUrl: () => 'http://akasha-test.intsig.net/' } as never,
    );
    await service.migrate(
      {
        workspaceId: 'ws',
        spaceId: 'space',
        importTaskIds: ['task-1'],
        mappings: [
          { ...mapping, importTaskId: 'task-1' },
          { ...mapping, confluencePageId: '102', akashaPageId: 'missing' },
        ],
      },
      true,
    );
    expect(inserted.map((row) => [row.legacyPageId, row.targetUrl])).toEqual([
      ['101', 'http://akasha-test.intsig.net/s/hh90oy5l/p/Nx2xvmcosB'],
      ['102', null],
    ]);
  });
});
