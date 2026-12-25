import { Module } from '@nestjs/common';
import { ExportService } from './export.service';
import { ExportController } from './export.controller';
import { StorageModule } from '../storage/storage.module';
import { TransclusionModule } from '../../core/page/transclusion/transclusion.module';
import { PagePdfRenderer } from './render-page-pdf';
import { PageDocxRenderer } from './render-page-docx';
import { PageExportResources } from './page-export-resources';
import { PageExportFiles } from './page-export-files';

@Module({
  imports: [StorageModule, TransclusionModule],
  providers: [
    ExportService,
    PagePdfRenderer,
    PageDocxRenderer,
    PageExportResources,
    PageExportFiles,
  ],
  controllers: [ExportController],
})
export class ExportModule {}
