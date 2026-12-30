import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CurriculumService } from './curriculum.service';

describe('CurriculumService', () => {
  let service: CurriculumService;
  const cache = { get: jest.fn(), set: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        CurriculumService,
        { provide: CACHE_MANAGER, useValue: cache },
      ],
    }).compile();
    service = module.get(CurriculumService);
  });

  it('exposes the levels, metadata, and source provenance in the dataset', () => {
    expect(service.getSummary().data.title).toContain('Ghana Science');
    expect(service.getSummary().data.sources).toHaveLength(3);
    expect(service.getSummary().data.sources[1]).toEqual(
      expect.objectContaining({ status: 'draft', levels: ['Basic 10'] }),
    );
    expect(service.getLevels().data).toEqual([
      'Basic 7',
      'Basic 8',
      'Basic 9',
      'Basic 10',
      'SHS 1',
      'SHS 2',
      'SHS 3',
    ]);
  });

  it('filters curriculum entries by level and subject', () => {
    const result = service.getCurriculum({
      year: 'SHS 1',
      subject: 'General Science',
    });
    expect(result.data.length).toBeGreaterThan(0);
    expect(
      result.data.every(
        (entry) =>
          entry.year === 'SHS 1' && entry.subject === 'General Science',
      ),
    ).toBe(true);
  });

  it('paginates content standards and omits nested standards from parent metadata', () => {
    const firstPage = service.getContentStandards({
      year: 'SHS 1',
      limit: 2,
      offset: 0,
    });
    const secondPage = service.getContentStandards({
      year: 'SHS 1',
      limit: 2,
      offset: 2,
    });

    expect(firstPage.data).toHaveLength(2);
    expect(firstPage.total).toBeGreaterThan(2);
    expect(firstPage.pagination.hasMore).toBe(true);
    expect(secondPage.data[0].id).not.toBe(firstPage.data[0].id);
    expect(firstPage.data[0].strand).toEqual({
      number: expect.any(Number),
      name: expect.any(String),
    });
    expect(firstPage.data[0].substrand).not.toHaveProperty('content_standards');
  });

  it('finds a content standard by its stable source ID', async () => {
    const standard = await service.getStandard('1.1.1.CS.1');

    expect(standard.id).toBe('1.1.1.CS.1');
    expect(
      standard.learning_indicators.some(
        (indicator) => indicator.id === '1.1.1.LI.1',
      ),
    ).toBe(true);
    expect(cache.set).toHaveBeenCalledWith(
      'curriculum_standard_1.1.1.CS.1',
      standard,
      3_600_000,
    );
  });

  it('uses cached standards and returns 404 for unknown IDs', async () => {
    const cached = { id: 'cached-standard' };
    cache.get.mockResolvedValueOnce(cached);
    await expect(service.getStandard('cached-standard')).resolves.toBe(cached);
    await expect(service.getStandard('not-a-standard')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('filters null substrand names safely and rejects unknown levels', () => {
    expect(() =>
      service.getCurriculum({ substrand: 'anything' }),
    ).not.toThrow();
    expect(service.getCurriculum({ substrand: 'anything' }).data).toHaveLength(
      0,
    );
    expect(() => service.getCurriculum({ year: 'SHS 9' })).toThrow(
      'Invalid year: SHS 9',
    );
  });

  it('returns strand metadata without embedding curriculum standards', () => {
    const strands = service.getStrands().data;
    expect(strands.length).toBeGreaterThan(0);
    expect(strands[0].substrands[0]).toEqual(
      expect.objectContaining({
        number: expect.any(Number),
        content_standards: [],
      }),
    );
  });
});
