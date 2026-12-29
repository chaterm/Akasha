import { IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class IselfAgentIdDto {
  @IsString()
  @Transform(trim)
  @MinLength(1)
  @MaxLength(100)
  agent_id: string;
}

export class CreateIselfAgentApiKeyDto extends IselfAgentIdDto {
  @IsString()
  @Transform(trim)
  @MinLength(1)
  @MaxLength(100)
  agent_name: string;
}
