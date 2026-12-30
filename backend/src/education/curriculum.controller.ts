import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ContentStandardsQueryDto,
  CurriculumQueryDto,
} from './dto/curriculum-query.dto';
import { CurriculumService } from './curriculum.service';

@ApiTags('Curriculum')
@Controller('education/curriculum')
export class CurriculumController {
  constructor(private readonly service: CurriculumService) {}

  @Get()
  @ApiOperation({ summary: 'Fetch curriculum entries' })
  getCurriculum(@Query() query: CurriculumQueryDto) {
    return this.service.getCurriculum(query);
  }

  @Get('summary')
  @ApiOperation({ summary: 'Fetch curriculum summary' })
  getSummary() {
    return this.service.getSummary();
  }

  @Get('content-standards')
  @ApiOperation({ summary: 'Fetch paginated content standards' })
  getContentStandards(@Query() query: ContentStandardsQueryDto) {
    return this.service.getContentStandards(query);
  }

  @Get('content-standards/:id')
  @ApiOperation({ summary: 'Fetch a content standard by source ID' })
  getStandard(@Param('id') id: string) {
    return this.service.getStandard(id);
  }

  @Get('strands')
  @ApiOperation({ summary: 'Fetch all strands and substrands' })
  getStrands() {
    return this.service.getStrands();
  }

  @Get('levels')
  @ApiOperation({ summary: 'Fetch available curriculum levels' })
  getLevels() {
    return this.service.getLevels();
  }
}
