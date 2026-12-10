import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { InjectKysely } from 'nestjs-kysely';
import { KyselyDB } from '@akasha/db/types/kysely.types';
import { User, Workspace } from '@akasha/db/types/entity.types';
import { AuthUser } from '../../common/decorators/auth-user.decorator';
import { AuthWorkspace } from '../../common/decorators/auth-workspace.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import SpaceAbilityFactory from '../../core/casl/abilities/space-ability.factory';
import {
  SpaceCaslAction,
  SpaceCaslSubject,
} from '../../core/casl/interfaces/space-ability.type';
import { PageAccessService } from '../../core/page/page-access/page-access.service';
import { backfillComments } from './backfill-comments';

@Controller('pages/migration')
@UseGuards(JwtAuthGuard)
export class BackfillCommentsController {
  constructor(
    @InjectKysely() private readonly db: KyselyDB,
    private readonly spaceAbility: SpaceAbilityFactory,
    private readonly pageAccess: PageAccessService,
  ) {}

  @Post('backfill-comments')
  @HttpCode(HttpStatus.OK)
  async backfill(
    @Body()
    body: {
      spaceId?: unknown;
      importTaskId?: unknown;
      mode?: unknown;
      comments?: unknown;
    },
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ) {
    const spaceId = String(body?.spaceId ?? '').trim();
    const taskId = String(body?.importTaskId ?? '').trim();
    const mode = body?.mode ?? 'dry-run';
    if (!/^[0-9a-f-]{36}$/i.test(spaceId) || !/^[0-9a-f-]{36}$/i.test(taskId)) {
      throw new BadRequestException(
        'Valid spaceId and importTaskId are required',
      );
    }
    if (mode !== 'apply' && mode !== 'dry-run') {
      throw new BadRequestException('Invalid backfill mode');
    }
    if (!Array.isArray(body.comments)) {
      throw new BadRequestException('comments must be an array');
    }
    const ability = await this.spaceAbility.createForUser(user, spaceId);
    if (ability.cannot(SpaceCaslAction.Manage, SpaceCaslSubject.Settings)) {
      throw new ForbiddenException();
    }
    const result = await backfillComments(
      this.db,
      taskId,
      mode === 'apply',
      spaceId,
      workspace.id,
      body.comments,
      (page) => this.pageAccess.validateCanEdit(page, user),
    );
    return { mode, ...result };
  }
}
