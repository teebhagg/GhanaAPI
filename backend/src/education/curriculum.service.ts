import { CACHE_MANAGER } from '@nestjs/cache-manager';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Cache } from 'cache-manager';
import curriculum from './data/general-science-curriculum.json';
import type { CurriculumQueryDto } from './dto/curriculum-query.dto';
import type {
  CurriculumEntry,
  CurriculumLevel,
  CurriculumStandard,
  CurriculumStrand,
  GeneralScienceCurriculum,
} from './curriculum.types';

@Injectable()
export class CurriculumService {
  private readonly data = curriculum as GeneralScienceCurriculum;

  constructor(@Inject(CACHE_MANAGER) private readonly cache: Cache) {}

  getLevels() {
    return this.wrap([
      ...new Set(this.data.levels.map((level) => level.level)),
    ]);
  }

  getSummary() {
    return this.wrap({
      ...this.data.summary,
      title: this.data.title,
      publisher: this.data.publisher,
      publication_date: this.data.publication_date,
      sources: this.data.sources,
    });
  }

  getCurriculum(query: CurriculumQueryDto) {
    const entries = this.getCurriculumEntries(query);
    const limit = query.limit ?? Math.min(entries.length || 1, 100);
    const offset = query.offset ?? 0;
    const data = entries
      .slice(offset, offset + limit)
      .map((entry) => this.toCompactEntry(entry));

    return {
      success: true,
      data,
      total: entries.length,
      pagination: {
        limit,
        offset,
        hasMore: offset + data.length < entries.length,
      },
      timestamp: new Date().toISOString(),
    };
  }

  getStrands() {
    const strands = new Map<string, CurriculumStrand>();

    for (const level of this.filteredLevels({})) {
      for (const subject of level.subjects) {
        for (const strand of subject.strands) {
          const key = `${strand.number}:${strand.name}`;
          const existing = strands.get(key) ?? {
            number: strand.number,
            name: strand.name,
            substrands: [],
          };

          for (const substrand of strand.substrands) {
            const exists = existing.substrands.some(
              (item) =>
                item.number === substrand.number &&
                item.name === substrand.name,
            );
            if (!exists) {
              existing.substrands.push({
                number: substrand.number,
                name: substrand.name,
                content_standards: [],
              });
            }
          }

          strands.set(key, existing);
        }
      }
    }

    return this.wrap([...strands.values()]);
  }

  getContentStandards(query: CurriculumQueryDto) {
    const entries = this.getCurriculumEntries(query).flatMap((entry) =>
      entry.substrand.content_standards.map((standard) =>
        this.toCompactStandard(entry, standard),
      ),
    );
    const limit = query.limit ?? Math.min(entries.length || 1, 100);
    const offset = query.offset ?? 0;
    const data = entries.slice(offset, offset + limit);

    return {
      success: true,
      data,
      total: entries.length,
      pagination: {
        limit,
        offset,
        hasMore: offset + data.length < entries.length,
      },
      timestamp: new Date().toISOString(),
    };
  }

  async getStandard(id: string) {
    const cached = await this.cache.get<CurriculumStandard>(
      `curriculum_standard_${id}`,
    );
    if (cached) return cached;

    for (const entry of this.getCurriculumEntries({})) {
      const standard = entry.substrand.content_standards.find(
        (item) => item.id === id,
      );
      if (standard) {
        const result = this.toCompactStandard(entry, standard);
        await this.cache.set(`curriculum_standard_${id}`, result, 3_600_000);
        return result;
      }
    }

    throw new NotFoundException(`Content standard ${id} not found`);
  }

  private filteredLevels(query: CurriculumQueryDto): CurriculumLevel[] {
    const levels = this.getLevels().data as string[];
    if (query.year && !levels.includes(query.year)) {
      throw new BadRequestException(`Invalid year: ${query.year}`);
    }

    const subjectFilter = query.subject?.toLocaleLowerCase();
    const strandFilter = query.strand?.toLocaleLowerCase();
    const substrandFilter = query.substrand?.toLocaleLowerCase();

    return this.data.levels
      .filter((level) => !query.year || level.level === query.year)
      .map((level) => ({
        ...level,
        subjects: level.subjects
          .filter(
            (subject) =>
              !subjectFilter ||
              subject.subject.toLocaleLowerCase() === subjectFilter,
          )
          .map((subject) => ({
            ...subject,
            strands: subject.strands
              .filter(
                (strand) =>
                  !strandFilter ||
                  strand.name.toLocaleLowerCase() === strandFilter,
              )
              .map((strand) => ({
                ...strand,
                substrands: strand.substrands.filter(
                  (substrand) =>
                    !substrandFilter ||
                    substrand.name?.toLocaleLowerCase() === substrandFilter,
                ),
              })),
          })),
      }))
      .filter((level) =>
        level.subjects.some((subject) =>
          subject.strands.some((strand) => strand.substrands.length),
        ),
      );
  }

  private getCurriculumEntries(query: CurriculumQueryDto): CurriculumEntry[] {
    return this.filteredLevels(query).flatMap((level) =>
      level.subjects.flatMap((subject) =>
        subject.strands.flatMap((strand) =>
          strand.substrands.map((substrand) => ({
            year: level.level,
            level: level.level,
            subject: subject.subject,
            strand,
            substrand,
          })),
        ),
      ),
    );
  }

  private toCompactStandard(
    entry: CurriculumEntry,
    standard: CurriculumStandard,
  ) {
    return {
      level: entry.level,
      year: entry.year,
      subject: entry.subject,
      strand: { number: entry.strand.number, name: entry.strand.name },
      substrand: { number: entry.substrand.number, name: entry.substrand.name },
      ...standard,
    };
  }

  private toCompactEntry(entry: CurriculumEntry) {
    return {
      ...entry,
      strand: { number: entry.strand.number, name: entry.strand.name },
      substrand: {
        number: entry.substrand.number,
        name: entry.substrand.name,
        learning_outcomes: entry.substrand.learning_outcomes ?? [],
        teaching_and_learning_resources:
          entry.substrand.teaching_and_learning_resources ?? [],
        content_standards: entry.substrand.content_standards.map((standard) =>
          this.toCompactStandard(entry, standard),
        ),
      },
    };
  }

  private wrap<T>(data: T) {
    return { success: true, data, timestamp: new Date().toISOString() };
  }
}
