import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import * as JSZip from 'jszip';
import { PageExportFiles } from './page-export-files';

describe('PageExportFiles', () => {
  let directory: string;
  let files: PageExportFiles;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'akasha-export-test-'));
    files = Object.assign(new PageExportFiles(), { directory });
  });

  afterEach(async () => {
    files.onModuleDestroy();
    await rm(directory, { recursive: true, force: true });
  });

  it('serves a page ZIP and sweeps expired files on startup', async () => {
    const archive = new JSZip();
    archive.file('page.md', 'page export ZIP contents');
    const storedArchive = await files.store(
      archive.generateNodeStream({
        type: 'nodebuffer',
        streamFiles: true,
        compression: 'DEFLATE',
      }),
    );
    const downloaded = await JSZip.loadAsync(await buffer(storedArchive));
    expect(await downloaded.file('page.md').async('string')).toBe(
      'page export ZIP contents',
    );
    const [expired] = await readdir(directory);
    const oldTime = new Date(Date.now() - 61 * 60 * 1000);
    await utimes(join(directory, expired), oldTime, oldTime);

    expect(await buffer(await files.store('fresh export'))).toEqual(
      Buffer.from('fresh export'),
    );
    await writeFile(
      join(directory, 'unrelated.txt'),
      'outside the export files',
    );
    await utimes(join(directory, 'unrelated.txt'), oldTime, oldTime);

    await files.onModuleInit();

    const remaining = await readdir(directory);
    expect(remaining).not.toContain(expired);
    expect(remaining).toContain('unrelated.txt');
    expect(remaining.filter((name) => name.endsWith('.export'))).toHaveLength(
      1,
    );
  });

  it('removes an incomplete export when its source fails', async () => {
    const source = Readable.from(
      (async function* () {
        yield Buffer.from('partial');
        throw new Error('export failed');
      })(),
    );

    await expect(files.store(source)).rejects.toThrow('export failed');
    expect(await readdir(directory)).toEqual([]);
  });

  it('removes a finished export one hour after storing it', async () => {
    jest.useFakeTimers();
    const unlink = jest.spyOn(require('node:fs/promises'), 'unlink');
    try {
      expect(await buffer(await files.store('finished export'))).toEqual(
        Buffer.from('finished export'),
      );
      const [storedFile] = await readdir(directory);

      jest.advanceTimersByTime(60 * 60 * 1000 - 1);
      expect(unlink).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(unlink).toHaveBeenCalledWith(join(directory, storedFile));
      await unlink.mock.results[0].value;
      expect(await readdir(directory)).toEqual([]);
    } finally {
      unlink.mockRestore();
      jest.useRealTimers();
    }
  });
});
