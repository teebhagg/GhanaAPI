import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CurriculumQueryDto } from './curriculum-query.dto';

describe('CurriculumQueryDto', () => {
  it('accepts and converts valid pagination values', async () => {
    const query = plainToInstance(CurriculumQueryDto, {
      year: 'SHS 1',
      limit: '10',
      offset: '20',
    });

    expect(query.limit).toBe(10);
    expect(query.offset).toBe(20);
    await expect(validate(query)).resolves.toHaveLength(0);
  });

  it.each([
    ['limit', 'abc'],
    ['limit', '0'],
    ['limit', '101'],
    ['offset', '-1'],
  ])('rejects invalid %s=%s pagination values', async (key, value) => {
    const query = plainToInstance(CurriculumQueryDto, { [key]: value });
    await expect(validate(query)).resolves.not.toHaveLength(0);
  });

  it('rejects repeated scalar filters instead of passing arrays to the service', async () => {
    const query = plainToInstance(CurriculumQueryDto, {
      subject: ['Science', 'General Science'],
    });
    await expect(validate(query)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'subject' }),
      ]),
    );
  });
});
