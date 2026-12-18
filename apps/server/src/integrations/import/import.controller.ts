import {
  BadRequestException,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import SpaceAbilityFactory from '../../core/casl/abilities/space-ability.factory';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { User, Workspace } from '@akasha/db/types/entity.types';
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from '../../core/casl/interfaces/space-ability.type';
import { FileInterceptor } from '../../common/interceptors/file.interceptor';
import * as bytes from 'bytes';
import * as path from 'path';
import { ImportService } from './services/import.service';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { EnvironmentService } from '../environment/environment.service';
import { AuditEvent, AuditResource } from '../../common/events/audit-events';
import {
  AUDIT_SERVICE,
  IAuditService,
} from '../../integrations/audit/audit.service';
import { validate as isUuid } from 'uuid';
import { FileImportSource } from './utils/file.utils';
import { ErrorCode, errorBody } from '../../common/errors/error-codes';

@Controller()
export class ImportController {
  private readonly logger = new Logger(ImportController.name);

  constructor(
    private readonly importService: ImportService,
    private readonly spaceAbility: SpaceAbilityFactory,
    private readonly environmentService: EnvironmentService,
    @Inject(AUDIT_SERVICE) private readonly auditService: IAuditService,
  ) {}

  @UseInterceptors(FileInterceptor)
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('pages/import')
  async importPage(
    @Req() req: any,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ) {
    const validFileExtensions = ['.md', '.html', '.docx', '.pdf'];

    const maxFileSize = bytes('100mb');

    let file = null;
    try {
      file = await req.file({
        limits: { fileSize: maxFileSize, fields: 4, files: 1 },
      });
    } catch (err: any) {
      this.logger.error(err.message);
      if (err?.statusCode === 413) {
        throw new BadRequestException(
          errorBody(
            ErrorCode.FILE_TOO_LARGE,
            `File too large. Exceeds the 100mb import limit`,
            { limit: '100mb' },
          ),
        );
      }
    }

    if (!file) {
      throw new BadRequestException('Failed to upload file');
    }

    if (
      !validFileExtensions.includes(path.extname(file.filename).toLowerCase())
    ) {
      throw new BadRequestException(
        errorBody(ErrorCode.FILE_TYPE_INVALID, 'Invalid import file type.'),
      );
    }

    const spaceId = file.fields?.spaceId?.value;

    if (!spaceId) {
      throw new BadRequestException('spaceId is required');
    }

    const ability = await this.spaceAbility.createForUser(user, spaceId);
    if (ability.cannot(SpaceCaslAction.Edit, SpaceCaslSubject.Page)) {
      throw new ForbiddenException();
    }

    const createdPage = await this.importService.importPage(
      file,
      user.id,
      spaceId,
      workspace.id,
    );

    const ext = path.extname(file.filename).toLowerCase();
    const sourceMap: Record<string, string> = {
      '.md': 'markdown',
      '.html': 'html',
      '.docx': 'docx',
      '.pdf': 'pdf',
    };

    if (createdPage) {
      this.auditService.log({
        event: AuditEvent.PAGE_CREATED,
        resourceType: AuditResource.PAGE,
        resourceId: createdPage.id,
        spaceId,
        metadata: {
          source: sourceMap[ext],
          fileName: file.filename,
        },
      });
    }

    return createdPage;
  }

  @UseInterceptors(FileInterceptor)
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('pages/import-zip')
  async importZip(
    @Req() req: any,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ) {
    const validFileExtensions = ['.zip'];

    const maxFileSize = bytes(this.environmentService.getFileImportSizeLimit());

    let file = null;
    try {
      file = await req.file({
        limits: { fileSize: maxFileSize, fields: 6, files: 1 },
      });
    } catch (err: any) {
      this.logger.error(err.message);
      if (err?.statusCode === 413) {
        throw new BadRequestException(
          errorBody(
            ErrorCode.FILE_TOO_LARGE,
            `File too large. Exceeds the ${this.environmentService.getFileImportSizeLimit()} import limit`,
            { limit: this.environmentService.getFileImportSizeLimit() },
          ),
        );
      }
    }

    if (!file) {
      throw new BadRequestException('Failed to upload file');
    }

    if (
      !validFileExtensions.includes(path.extname(file.filename).toLowerCase())
    ) {
      throw new BadRequestException(
        errorBody(
          ErrorCode.FILE_TYPE_INVALID,
          'Invalid import file extension.',
        ),
      );
    }

    const spaceId = file.fields?.spaceId?.value;
    const source = file.fields?.source?.value;
    const confluenceSpaceId = file.fields?.confluenceSpaceId?.value;
    const confluenceSpaceKey = file.fields?.confluenceSpaceKey?.value;

    const xml = source === FileImportSource.ConfluenceXml;
    const previewTaskId = file.fields?.previewTaskId?.value;
    if (!Object.values(FileImportSource).includes(source)) {
      throw new BadRequestException('Invalid import source');
    }
    if (xml && previewTaskId !== undefined && !isUuid(previewTaskId)) {
      throw new BadRequestException('Invalid Confluence XML preview task ID');
    }

    if (!spaceId) {
      throw new BadRequestException('spaceId is required');
    }

    const importMetadata = xml
      ? { previewTaskId: previewTaskId ?? null }
      : buildConfluenceImportMetadata(
          source,
          confluenceSpaceId,
          confluenceSpaceKey,
        );

    const ability = await this.spaceAbility.createForUser(user, spaceId);
    if (
      xml
        ? ability.cannot(SpaceCaslAction.Manage, SpaceCaslSubject.Settings)
        : ability.cannot(SpaceCaslAction.Edit, SpaceCaslSubject.Page)
    ) {
      throw new ForbiddenException();
    }

    if (!xml || previewTaskId)
      this.auditService.log({
        event: AuditEvent.PAGE_IMPORTED,
        resourceType: AuditResource.PAGE,
        resourceId: spaceId,
        spaceId,
        metadata: {
          fileName: file.filename,
          source,
          spaceId,
        },
      });

    return this.importService.importZip(
      file,
      source,
      user.id,
      spaceId,
      workspace.id,
      importMetadata,
    );
  }
}

export function buildConfluenceImportMetadata(
  source: unknown,
  rawSpaceId: unknown,
  rawSpaceKey: unknown,
) {
  if (source !== 'confluence') return undefined;

  const spaceId = String(rawSpaceId ?? '').trim();
  const spaceKey = String(rawSpaceKey ?? '').trim();
  if (!spaceId && !spaceKey) return undefined;
  if (!spaceId || !spaceKey) {
    throw new BadRequestException(
      'Confluence space ID and Key must be provided together',
    );
  }
  if (!/^[1-9]\d{0,19}$/.test(spaceId)) {
    throw new BadRequestException('Invalid Confluence space ID');
  }
  if (spaceKey.length > 255 || /[\u0000-\u001f\u007f]/.test(spaceKey)) {
    throw new BadRequestException('Invalid Confluence space Key');
  }

  return {
    confluence: { spaceId, spaceKey },
  };
}
