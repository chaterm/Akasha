import {
  IsString,
  IsOptional,
  MinLength,
  MaxLength,
  IsNotEmpty,
  ValidateIf,
} from 'class-validator';

export class MovePageDto {
  @IsString()
  pageId: string;

  @ValidateIf((o) => o.position !== undefined)
  @IsString()
  @MinLength(5)
  @MaxLength(12)
  position?: string;

  @IsOptional()
  @IsNotEmpty()
  @IsString()
  parentPageId?: string | null;
}

export class MovePageToSpaceDto {
  @IsNotEmpty()
  @IsString()
  pageId: string;

  @IsNotEmpty()
  @IsString()
  spaceId: string;
}
