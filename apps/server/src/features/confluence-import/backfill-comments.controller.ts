import {
  BadRequestException,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  PayloadTooLargeException,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@akasha/db/types/kysely.types';
import { User, Workspace } from '@akasha/db/types/entity.types';
import type { FastifyRequest } from 'fastify';
import { createWriteStream, promises as fs } from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { validate as isUuid } from 'uuid';
import * as bytes from 'bytes';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { FileInterceptor } from '../../common/interceptors/file.interceptor';
import SpaceAbilityFactory from '../../core/casl/abilities/space-ability.factory';
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from '../../core/casl/interfaces/space-ability.type';
import { PageAccessService } from '../../core/page/page-access/page-access.service';
import { EnvironmentService } from '../../integrations/environment/environment.service';
import { extractZip } from '../../integrations/import/utils/file.utils';
import { backfillComments, contentDir } from './backfill-comments';

@Controller('pages/migration')
@UseGuards(JwtAuthGuard)
export class BackfillCommentsController {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly spaceAbility: SpaceAbilityFactory,
    private readonly pageAccess: PageAccessService,
    private readonly environment: EnvironmentService,
  ) {}

  @Post('backfill-comments')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor)
  async backfill(
    @Req() req: FastifyRequest,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ) {
    const upload = await req.file({
      limits: {
        fileSize: bytes(this.environment.getFileImportSizeLimit()),
        fields: 3,
        files: 1,
      },
    });
    if (
      !upload ||
      upload.fieldname !== 'file' ||
      path.extname(upload.filename).toLowerCase() !== '.zip'
    ) {
      throw new BadRequestException(
        'Expected a Confluence ZIP in the file field',
      );
    }
    const readField = (name: string) => {
      const part = upload.fields[name];
      return part && !Array.isArray(part) && part.type === 'field'
        ? part.value
        : undefined;
    };
    const spaceId = readField('spaceId');
    const taskId = readField('importTaskId');
    const mode = readField('mode') ?? 'dry-run';
    if (
      typeof spaceId !== 'string' ||
      !isUuid(spaceId) ||
      typeof taskId !== 'string' ||
      !isUuid(taskId)
    ) {
      throw new BadRequestException(
        'Valid spaceId and importTaskId must precede the ZIP file',
      );
    }
    if (mode !== 'apply' && mode !== 'dry-run')
      throw new BadRequestException('Invalid backfill mode');
    const ability = await this.spaceAbility.createForUser(user, spaceId);
    if (ability.cannot(SpaceCaslAction.Manage, SpaceCaslSubject.Settings))
      throw new ForbiddenException();

    const root = await fs.mkdtemp(
      path.join(tmpdir(), 'akasha-comment-backfill-'),
    );
    try {
      const archive = path.join(root, 'input.zip');
      await pipeline(upload.file, createWriteStream(archive));
      if (upload.file.truncated) throw new PayloadTooLargeException();
      const dir = path.join(root, 'export');
      await fs.mkdir(dir);
      try {
        await extractZip(archive, dir);
      } catch {
        throw new BadRequestException('Failed to extract Confluence ZIP');
      }
      const result = await backfillComments(
        this.db,
        await contentDir(dir),
        taskId,
        mode === 'apply',
        spaceId,
        workspace.id,
        (page) => this.pageAccess.validateCanEdit(page, user),
      );
      return { mode, ...result };
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  }
}
