import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { blankIsInvalid } from '../../common/validation/blank-is-invalid';

export class CurriculumQueryDto {
  @ApiPropertyOptional({
    description: 'Filter by curriculum level',
    example: 'SHS 1',
  })
  @IsOptional()
  @IsString()
  year?: string;

  @ApiPropertyOptional({
    description: 'Filter by subject',
    example: 'General Science',
  })
  @IsOptional()
  @IsString()
  subject?: string;

  @ApiPropertyOptional({ description: 'Filter by strand' })
  @IsOptional()
  @IsString()
  strand?: string;

  @ApiPropertyOptional({ description: 'Filter by substrand' })
  @IsOptional()
  @IsString()
  substrand?: string;

  @ApiPropertyOptional({
    description: 'Number of results to return (1–100)',
    minimum: 1,
    maximum: 100,
    type: Number,
  })
  @IsOptional()
  @Type(() => Number)
  @Transform(blankIsInvalid)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Number of results to skip',
    minimum: 0,
    type: Number,
  })
  @IsOptional()
  @Type(() => Number)
  @Transform(blankIsInvalid)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class ContentStandardsQueryDto extends CurriculumQueryDto {}
