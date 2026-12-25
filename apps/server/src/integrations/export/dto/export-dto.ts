import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';

export enum ExportFormat {
  HTML = 'html',
  Markdown = 'markdown',
  PDF = 'pdf',
  Word = 'docx',
}

export enum PdfLayout {
  Continuous = 'continuous',
  A4 = 'a4',
}

const spaceExportFormats = [ExportFormat.HTML, ExportFormat.Markdown] as const;
type SpaceExportFormat = (typeof spaceExportFormats)[number];

export class ExportPageDto {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsString()
  @IsIn(Object.values(ExportFormat))
  format: ExportFormat;

  @IsOptional()
  @IsIn(Object.values(PdfLayout))
  pdfLayout?: PdfLayout;

  @IsOptional()
  @IsBoolean()
  includeChildren?: boolean;

  @IsOptional()
  @IsBoolean()
  includeAttachments?: boolean;
}

export class ExportSpaceDto {
  @IsString()
  @IsNotEmpty()
  spaceId: string;

  @IsString()
  @IsIn(spaceExportFormats)
  format: SpaceExportFormat;
}
