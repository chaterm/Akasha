import {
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
import { LegacyLinkMigrationService } from './legacy-link-migration.service';

@Controller('pages/migration')
@UseGuards(JwtAuthGuard)
export class LegacyLinkMigrationController {
  constructor(
    private readonly service: LegacyLinkMigrationService,
    private readonly ability: SpaceAbilityFactory,
    @InjectKysely() private readonly db: KyselyDB,
  ) {}

  @Post('legacy-links')
  @HttpCode(HttpStatus.OK)
  async migrate(
    @Body() body: any,
    @AuthUser() user: User,
    @AuthWorkspace() workspace: Workspace,
  ) {
    const spaceId = String(body?.spaceId ?? '').trim();
    if (!spaceId || !Array.isArray(body?.mappings))
      throw new Error('spaceId and mappings are required');
    const permission = await this.ability.createForUser(user, spaceId);
    if (permission.cannot(SpaceCaslAction.Manage, SpaceCaslSubject.Settings))
      throw new ForbiddenException();
    const taskIds = Array.isArray(body.importTaskIds)
      ? body.importTaskIds.map(String)
      : [];
    const result = await this.service.migrate(
      {
        workspaceId: workspace.id,
        spaceId,
        importTaskIds: taskIds,
        mappings: body.mappings,
      },
      body.mode === 'apply',
    );
    return result;
  }
}
