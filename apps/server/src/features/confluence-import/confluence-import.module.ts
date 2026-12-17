import { Module } from '@nestjs/common';
import { BackfillCommentsController } from './backfill-comments.controller';
import { ConfluenceXmlHistoryService } from './confluence-xml-history.service';
import { ConfluenceImportService } from './confluence-import.service';
import { LegacyLinkMigrationController } from './legacy-link-migration.controller';
import { LegacyLinkMigrationService } from './legacy-link-migration.service';
import { ImportModule } from '../../integrations/import/import.module';
import { PageModule } from '../../core/page/page.module';

@Module({
  imports: [ImportModule, PageModule],
  controllers: [BackfillCommentsController, LegacyLinkMigrationController],
  providers: [
    ConfluenceImportService,
    LegacyLinkMigrationService,
    ConfluenceXmlHistoryService,
  ],
  exports: [ConfluenceImportService],
})
export class ConfluenceImportModule {}
