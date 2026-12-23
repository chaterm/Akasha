import { Logger } from '@nestjs/common';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import {
  buildAttachmentCandidates,
  logSlowImportPage,
  SLOW_IMPORT_PAGE_MS,
} from './import.utils';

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

describe('buildAttachmentCandidates', () => {
  it('can include Markdown and HTML files used as Confluence attachments', async () => {
    const extractDir = await mkdtemp(
      path.join(tmpdir(), 'attachment-candidates-'),
    );
    try {
      await writeFile(
        path.join(extractDir, 'attachments.md'),
        '# attachment',
        'utf8',
      );
      await writeFile(path.join(extractDir, 'image.png'), 'png', 'utf8');
      await writeFile(path.join(extractDir, 'attachment.HTML'), '<p>file</p>');

      const genericCandidates = await buildAttachmentCandidates(extractDir);
      expect(genericCandidates.has('attachments.md')).toBe(false);
      expect(genericCandidates.has('attachment.HTML')).toBe(false);

      const candidates = await buildAttachmentCandidates(extractDir, {
        includeMarkdown: true,
        includeHtml: true,
      });

      expect(candidates.has('attachments.md')).toBe(true);
      expect(candidates.has('attachment.HTML')).toBe(true);
      expect(candidates.has('image.png')).toBe(true);
    } finally {
      await rm(extractDir, { recursive: true, force: true });
    }
  });
});
