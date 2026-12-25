import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const retentionMs = 60 * 60 * 1000;
const sweepIntervalMs = 60 * 1000;

@Injectable()
export class PageExportFiles implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PageExportFiles.name);
  private readonly directory = join(
    process.platform === 'win32' ? tmpdir() : '/tmp',
    `akasha-page-exports-${process.getuid?.() ?? 'local'}`,
  );
  private readonly expiryTimers = new Set<NodeJS.Timeout>();
  private sweepTimer: NodeJS.Timeout;

  async onModuleInit() {
    await this.removeExpiredFiles();
    this.sweepTimer = setInterval(
      () => void this.removeExpiredFiles(),
      sweepIntervalMs,
    ).unref();
  }

  onModuleDestroy() {
    clearInterval(this.sweepTimer);
    for (const timer of this.expiryTimers) clearTimeout(timer);
    this.expiryTimers.clear();
  }

  async store(content: string | Buffer | NodeJS.ReadableStream) {
    await this.ensurePrivateDirectory();
    const path = join(this.directory, randomUUID());
    const incomplete = `${path}.part`;
    const complete = `${path}.export`;
    try {
      if (typeof content === 'string' || Buffer.isBuffer(content)) {
        await writeFile(incomplete, content, { mode: 0o600, flag: 'wx' });
      } else {
        await pipeline(
          content,
          createWriteStream(incomplete, { mode: 0o600, flags: 'wx' }),
        );
      }
      await rename(incomplete, complete);
    } catch (error) {
      await this.remove(incomplete);
      throw error;
    }

    const expiry = setTimeout(() => {
      this.expiryTimers.delete(expiry);
      void this.remove(complete);
    }, retentionMs).unref();
    this.expiryTimers.add(expiry);
    return (await open(complete, 'r')).createReadStream();
  }

  private async ensurePrivateDirectory() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const directory = await lstat(this.directory);
    const uid = process.getuid?.();
    if (
      !directory.isDirectory() ||
      (uid !== undefined &&
        (directory.uid !== uid || (directory.mode & 0o077) !== 0))
    ) {
      throw new Error(
        'The export temporary directory must be private to the server user',
      );
    }
  }

  private async removeExpiredFiles() {
    try {
      await this.ensurePrivateDirectory();
      const cutoff = Date.now() - retentionMs;
      for (const entry of await readdir(this.directory, {
        withFileTypes: true,
      })) {
        if (
          !entry.isFile() ||
          !/^[a-f0-9-]{36}\.(?:export|part)$/.test(entry.name)
        )
          continue;
        const path = join(this.directory, entry.name);
        try {
          const file = await lstat(path);
          if (file.isFile() && file.mtimeMs <= cutoff) await this.remove(path);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      }
    } catch (error) {
      this.logger.warn('Could not clean temporary page exports', error);
    }
  }

  private async remove(path: string) {
    try {
      await unlink(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger.warn('Could not remove a temporary page export', error);
      }
    }
  }
}
