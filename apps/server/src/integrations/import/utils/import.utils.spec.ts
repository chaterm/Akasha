import { Logger } from '@nestjs/common';
import { logSlowImportPage, SLOW_IMPORT_PAGE_MS } from './import.utils';

describe('logSlowImportPage', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('warns with page details when a page exceeds the threshold', () => {
    logSlowImportPage({
      fileTaskId: 'task-1',
      filePath: 'space/big.html',
      sourceBytes: 4096,
      startedAt: Date.now() - SLOW_IMPORT_PAGE_MS - 100,
    });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        fileTaskId: 'task-1',
        filePath: 'space/big.html',
        sourceBytes: 4096,
        durationMs: expect.any(Number),
      }),
      'Slow import page',
    );
  });

  it('stays quiet for fast pages', () => {
    logSlowImportPage({
      fileTaskId: 'task-1',
      filePath: 'space/small.html',
      sourceBytes: 10,
      startedAt: Date.now(),
    });

    expect(warn).not.toHaveBeenCalled();
  });
});
