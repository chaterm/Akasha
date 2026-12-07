import { Module } from '@nestjs/common';
import { BackfillCommentsController } from './backfill-comments.controller';
import { ConfluenceImportService } from './confluence-import.service';
import { ImportModule } from '../../integrations/import/import.module';
import { PageModule } from '../../core/page/page.module';

@Module({
  imports: [ImportModule, PageModule],
  controllers: [BackfillCommentsController],
  providers: [ConfluenceImportService],
  exports: [ConfluenceImportService],
})
export class ConfluenceImportModule {}
