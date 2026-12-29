import { Module } from '@nestjs/common';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';
import { McpAuthService } from './mcp-auth.service';
import { ApiKeyModule } from '../../features/api-key/api-key.module';
import { PageModule } from '../page/page.module';
import { SearchModule } from '../search/search.module';
import { SpaceModule } from '../space/space.module';
import { CommentModule } from '../comment/comment.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import { McpToolRegistry } from './mcp-tool-registry';
import { TemplateModule } from '../template/template.module';
import { WeeklyReportModule } from '../weekly-report/weekly-report.module';
import { AttachmentModule } from '../attachment/attachment.module';

@Module({
  imports: [
    ApiKeyModule,
    PageModule,
    SearchModule,
    SpaceModule,
    CommentModule,
    WorkspaceModule,
    AttachmentModule,
    TemplateModule,
    WeeklyReportModule,
  ],
  controllers: [McpController],
  providers: [McpService, McpAuthService, McpToolRegistry],
  exports: [McpToolRegistry],
})
export class McpModule {}
