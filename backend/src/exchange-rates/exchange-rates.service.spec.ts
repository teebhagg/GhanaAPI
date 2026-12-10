import { AppException } from '../common/exceptions/app-exception';
/* eslint-disable @typescript-eslint/unbound-method */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */

/* eslint-disable @typescript-eslint/no-unsafe-argument */
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../common/database/prisma.service';
import { ExchangeRatesService } from './exchange-rates.service';
import { AllRatesTodayProvider } from './providers/allratestoday.provider';
import { BankOfGhanaProvider } from './providers/bank-of-ghana.provider';
import { ExchangeRateApiProvider } from './providers/exchangerateapi.provider';
import { FixerProvider } from './providers/fixer.provider';

describe('ExchangeRatesService', () => {
  let service: ExchangeRatesService;
  let mockCacheManager: jest.Mocked<any>;
  let mockBogProvider: jest.Mocked<BankOfGhanaProvider>;
  let mockBogTableProvider: jest.Mocked<AllRatesTodayProvider>;
  let mockExchangeRateApiProvider: jest.Mocked<ExchangeRateApiProvider>;
  let mockFixerProvider: jest.Mocked<FixerProvider>;
  let mockPrismaService: jest.Mocked<PrismaService>;

  beforeEach(async () => {
    mockCacheManager = {
      get: jest.fn(),
      set: jest.fn(),
    };

    mockBogProvider = {
      fetchRates: jest.fn(),
      convertCurrency: jest.fn(),
    } as any;

    // Off by default: throws like a provider whose key is missing
    mockBogTableProvider = {
      fetchRates: jest
        .fn()
        .mockRejectedValue(new Error('BOG_TABLE_FALLBACK not enabled')),
      convertCurrency: jest
        .fn()
        .mockRejectedValue(new Error('BOG_TABLE_FALLBACK not enabled')),
    } as any;

    mockExchangeRateApiProvider = {
      fetchRates: jest.fn(),
      convertCurrency: jest.fn(),
    } as any;

    mockFixerProvider = {
      fetchRates: jest.fn(),
      convertCurrency: jest.fn(),
    } as any;

    mockPrismaService = {
      exchangeRateHistory: {
        createMany: jest.fn(),
        findMany: jest.fn(),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<PrismaService>;

    (
      mockPrismaService.exchangeRateHistory.createMany as jest.Mock
    ).mockResolvedValue({ count: 0 });
    (
      mockPrismaService.exchangeRateHistory.findMany as jest.Mock
    ).mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ExchangeRatesService,
        {
          provide: CACHE_MANAGER,
          useValue: mockCacheManager,
        },
        {
          provide: BankOfGhanaProvider,
          useValue: mockBogProvider,
        },
        {
          provide: AllRatesTodayProvider,
          useValue: mockBogTableProvider,
        },
        {
          provide: ExchangeRateApiProvider,
          useValue: mockExchangeRateApiProvider,
        },
        {
          provide: FixerProvider,
          useValue: mockFixerProvider,
        },
        {
          provide: PrismaService,
          useValue: mockPrismaService,
        },
      ],
    }).compile();

    service = module.get<ExchangeRatesService>(ExchangeRatesService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getCurrentRates', () => {
    it('should return cached rates if available', async () => {
      const mockRates = [
        { currency: 'USD', rate: 12.5, lastUpdated: new Date().toISOString() },
        { currency: 'EUR', rate: 13.2, lastUpdated: new Date().toISOString() },
      ];

      mockCacheManager.get.mockResolvedValue(mockRates);

      const result = await service.getCurrentRates(['USD', 'EUR']);

      expect(result).toEqual(mockRates);
      expect(mockCacheManager.get).toHaveBeenCalledWith('fx:current:EUR,USD');
      expect(mockBogProvider.fetchRates).not.toHaveBeenCalled();
      expect(
        mockPrismaService.exchangeRateHistory.createMany,
      ).not.toHaveBeenCalled();
    });

    it('should fetch from Bank of Ghana when not cached', async () => {
      const mockRates = [
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 12.5,
          provider: 'BOG',
          timestamp: new Date(),
        },
      ];

      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.fetchRates.mockResolvedValue(mockRates);

      const result = await service.getCurrentRates(['USD']);

      expect(result).toEqual(mockRates);
      expect(mockBogProvider.fetchRates).toHaveBeenCalledWith(
        'GHS',
        ['USD'],
        {},
      );
      expect(mockCacheManager.set).toHaveBeenCalledWith(
        'fx:current:USD',
        expect.arrayContaining([
          expect.objectContaining({
            targetCurrency: 'USD',
            provider: 'BOG',
          }),
        ]),
        30 * 60 * 1000,
      );
      expect(
        mockPrismaService.exchangeRateHistory.createMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.arrayContaining([
            expect.objectContaining({
              baseCurrency: 'GHS',
              targetCurrency: 'USD',
              provider: 'BOG',
            }),
          ]),
          skipDuplicates: true,
        }),
      );
    });

    it('should not store the same rate again on a later uncached read', async () => {
      const rates = () => [
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 12.5,
          provider: 'BOG',
          timestamp: new Date(),
        },
      ];
      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.fetchRates.mockImplementation(async () => rates());

      await service.getCurrentRates(['USD']);
      await service.getCurrentRates(['USD']);

      expect(
        mockPrismaService.exchangeRateHistory.createMany,
      ).toHaveBeenCalledTimes(1);
    });

    it('should store a rate again when it has changed', async () => {
      const at = (rate: number) => [
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate,
          provider: 'BOG',
          timestamp: new Date(),
        },
      ];
      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.fetchRates
        .mockResolvedValueOnce(at(12.5))
        .mockResolvedValueOnce(at(12.6));

      await service.getCurrentRates(['USD']);
      await service.getCurrentRates(['USD']);

      expect(
        mockPrismaService.exchangeRateHistory.createMany,
      ).toHaveBeenCalledTimes(2);
    });

    it('should store an unchanged rate again on a new day', async () => {
      const rates = () => [
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 12.5,
          provider: 'BOG',
          timestamp: new Date(),
        },
      ];
      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.fetchRates.mockImplementation(async () => rates());

      jest.useFakeTimers().setSystemTime(new Date('2026-11-16T10:00:00Z'));
      try {
        await service.getCurrentRates(['USD']);
        jest.setSystemTime(new Date('2026-11-17T10:00:00Z'));
        await service.getCurrentRates(['USD']);
      } finally {
        jest.useRealTimers();
      }

      expect(
        mockPrismaService.exchangeRateHistory.createMany,
      ).toHaveBeenCalledTimes(2);
    });

    it('should store once when two uncached reads overlap', async () => {
      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.fetchRates.mockImplementation(async () => [
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 12.5,
          provider: 'BOG',
          timestamp: new Date(),
        },
      ]);
      (
        mockPrismaService.exchangeRateHistory.createMany as jest.Mock
      ).mockImplementation(
        () => new Promise((resolve) => setTimeout(resolve, 10)),
      );

      await Promise.all([
        service.getCurrentRates(['USD']),
        service.getCurrentRates(['USD']),
      ]);

      expect(
        mockPrismaService.exchangeRateHistory.createMany,
      ).toHaveBeenCalledTimes(1);
    });

    it('should skip the cache when refresh is requested', async () => {
      mockCacheManager.get.mockResolvedValue([{ rate: 1 }]);
      mockBogProvider.fetchRates.mockResolvedValue([
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 12.5,
          provider: 'BOG',
          timestamp: new Date(),
        },
      ]);

      await service.getCurrentRates(['USD'], { refresh: true });

      expect(mockBogProvider.fetchRates).toHaveBeenCalledWith('GHS', ['USD'], {
        refresh: true,
      });
      expect(mockCacheManager.set).toHaveBeenCalled();
    });

    it('should use the BoG table copy before the keyed providers when enabled', async () => {
      const mockRates = [
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 0.0846,
          provider: 'allratestoday',
          timestamp: new Date(),
        },
      ];

      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.fetchRates.mockRejectedValue(
        new Error('unable to verify the first certificate'),
      );
      mockBogTableProvider.fetchRates.mockResolvedValue(mockRates);

      const result = await service.getCurrentRates(['USD']);

      expect(result).toEqual(mockRates);
      expect(mockExchangeRateApiProvider.fetchRates).not.toHaveBeenCalled();
      expect(mockFixerProvider.fetchRates).not.toHaveBeenCalled();
    });

    describe('when the BoG table copy lacks a requested currency', () => {
      const row = (targetCurrency: string, provider: string) => ({
        baseCurrency: 'GHS',
        targetCurrency,
        rate: 1,
        provider,
        timestamp: new Date(),
      });

      beforeEach(() => {
        mockCacheManager.get.mockResolvedValue(null);
        mockBogProvider.fetchRates.mockRejectedValue(new Error('down'));
      });

      it('asks the next provider for it', async () => {
        const usd = row('USD', 'allratestoday');
        const ngn = row('NGN', 'exchangerateapi');
        mockBogTableProvider.fetchRates.mockResolvedValue([usd]);
        mockExchangeRateApiProvider.fetchRates.mockResolvedValue([ngn]);

        expect(await service.getCurrentRates(['USD', 'NGN'])).toEqual([
          usd,
          ngn,
        ]);
        expect(mockExchangeRateApiProvider.fetchRates).toHaveBeenCalledWith(
          'GHS',
          ['NGN'],
        );
        expect(mockCacheManager.set).toHaveBeenCalled();
      });

      it('moves on when the table has none of them', async () => {
        const ngn = row('NGN', 'exchangerateapi');
        mockBogTableProvider.fetchRates.mockResolvedValue([]);
        mockExchangeRateApiProvider.fetchRates.mockResolvedValue([ngn]);

        expect(await service.getCurrentRates(['NGN'])).toEqual([ngn]);
      });

      it('does not cache an incomplete result', async () => {
        const usd = row('USD', 'allratestoday');
        mockBogTableProvider.fetchRates.mockResolvedValue([usd]);
        mockExchangeRateApiProvider.fetchRates.mockRejectedValue(
          new Error('down'),
        );
        mockFixerProvider.fetchRates.mockRejectedValue(new Error('no key'));

        expect(await service.getCurrentRates(['USD', 'NGN'])).toEqual([usd]);
        expect(mockCacheManager.set).not.toHaveBeenCalled();
      });
    });

    it('should fallback to ExchangeRateAPI when Bank of Ghana fails', async () => {
      const mockRates = [
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 12.5,
          provider: 'ExchangeRateAPI',
          timestamp: new Date(),
        },
      ];

      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.fetchRates.mockRejectedValue(new Error('BOG API failed'));
      mockExchangeRateApiProvider.fetchRates.mockResolvedValue(mockRates);

      const result = await service.getCurrentRates(['USD']);

      expect(result).toEqual(mockRates);
      expect(mockBogProvider.fetchRates).toHaveBeenCalled();
      expect(mockExchangeRateApiProvider.fetchRates).toHaveBeenCalledWith(
        'GHS',
        ['USD'],
      );
      expect(
        mockPrismaService.exchangeRateHistory.createMany,
      ).toHaveBeenCalled();
    });

    it('should fallback to Fixer when first two providers fail', async () => {
      const mockRates = [
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 12.5,
          provider: 'Fixer',
          timestamp: new Date(),
        },
      ];

      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.fetchRates.mockRejectedValue(new Error('BOG failed'));
      mockExchangeRateApiProvider.fetchRates.mockRejectedValue(
        new Error('ExchangeRateAPI failed'),
      );
      mockFixerProvider.fetchRates.mockResolvedValue(mockRates);

      const result = await service.getCurrentRates(['USD']);

      expect(result).toEqual(mockRates);
      expect(mockBogProvider.fetchRates).toHaveBeenCalled();
      expect(mockExchangeRateApiProvider.fetchRates).toHaveBeenCalled();
      expect(mockFixerProvider.fetchRates).toHaveBeenCalledWith('GHS', ['USD']);
      expect(
        mockPrismaService.exchangeRateHistory.createMany,
      ).toHaveBeenCalled();
    });

    it('should throw AppException when all providers fail', async () => {
      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.fetchRates.mockRejectedValue(new Error('BOG failed'));
      mockExchangeRateApiProvider.fetchRates.mockRejectedValue(
        new Error('ExchangeRateAPI failed'),
      );
      mockFixerProvider.fetchRates.mockRejectedValue(new Error('Fixer failed'));

      await expect(service.getCurrentRates(['USD'])).rejects.toThrow();

      expect((mockBogProvider as any).fetchRates).toHaveBeenCalled();
      expect(mockExchangeRateApiProvider.fetchRates).toHaveBeenCalled();
      expect((mockFixerProvider as any).fetchRates).toHaveBeenCalled();
      expect(
        mockPrismaService.exchangeRateHistory.createMany,
      ).not.toHaveBeenCalled();
    });

    it('does not send provider error text to the client, but keeps it as the cause', async () => {
      mockCacheManager.get.mockResolvedValue(null);
      const last = new Error(
        'connect ECONNREFUSED 10.0.0.7:5432 fixer key=abc',
      );
      mockBogProvider.fetchRates.mockRejectedValue(
        new Error('BOG secret-host'),
      );
      mockExchangeRateApiProvider.fetchRates.mockRejectedValue(
        new Error('ExchangeRateAPI https://v6.exchangerate-api.com/v6/KEY'),
      );
      mockFixerProvider.fetchRates.mockRejectedValue(last);

      const error = await service
        .getCurrentRates(['USD'])
        .then(() => undefined)
        .catch((e: unknown) => e as AppException);

      expect(error).toBeInstanceOf(AppException);
      expect(error?.getStatus()).toBe(503);
      expect(JSON.stringify([error?.message, error?.details])).not.toMatch(
        /ECONNREFUSED|secret-host|KEY|abc/,
      );
      expect(error?.cause).toBe(last);
    });

    it('should use default currencies when none provided', async () => {
      const mockRates = [
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 12.5,
          provider: 'BOG',
          timestamp: new Date(),
        },
        {
          baseCurrency: 'GHS',
          targetCurrency: 'EUR',
          rate: 13.2,
          provider: 'BOG',
          timestamp: new Date(),
        },
        {
          baseCurrency: 'GHS',
          targetCurrency: 'GBP',
          rate: 14.1,
          provider: 'BOG',
          timestamp: new Date(),
        },
        {
          baseCurrency: 'GHS',
          targetCurrency: 'NGN',
          rate: 0.08,
          provider: 'BOG',
          timestamp: new Date(),
        },
      ];

      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.fetchRates.mockResolvedValue(mockRates);

      const result = await service.getCurrentRates();

      expect(mockBogProvider.fetchRates).toHaveBeenCalledWith(
        'GHS',
        ['USD', 'EUR', 'GBP', 'NGN', 'CHF', 'JPY', 'CNY'],
        {},
      );
      expect(result).toEqual(mockRates);
      expect(
        mockPrismaService.exchangeRateHistory.createMany,
      ).toHaveBeenCalled();
    });

    it('should convert currency codes to uppercase', async () => {
      const mockRates = [
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 12.5,
          provider: 'BOG',
          timestamp: new Date(),
        },
      ];

      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.fetchRates.mockResolvedValue(mockRates);

      await service.getCurrentRates(['usd', 'eur']);

      expect(mockBogProvider.fetchRates).toHaveBeenCalledWith(
        'GHS',
        ['USD', 'EUR'],
        {},
      );
      expect(
        mockPrismaService.exchangeRateHistory.createMany,
      ).toHaveBeenCalled();
    });
  });

  describe('convertCurrency', () => {
    it('should return cached conversion if available', async () => {
      const mockConversion = {
        success: true,
        from: 'USD',
        to: 'GHS',
        amount: 100,
        result: 1250,
        rate: 12.5,
        lastUpdated: new Date().toISOString(),
      };

      mockCacheManager.get.mockResolvedValue(mockConversion);

      const body = { from: 'USD', to: 'GHS', amount: 100 };
      const result = await service.convertCurrency(body);

      expect(result).toEqual(mockConversion);
      expect(mockCacheManager.get).toHaveBeenCalledWith(
        'fx:convert:USD:GHS:100',
      );
      expect((mockBogProvider as any).convertCurrency).not.toHaveBeenCalled();
    });

    it('should fetch conversion from Bank of Ghana when not cached', async () => {
      const mockConversion = {
        from: 'USD',
        to: 'GHS',
        amount: 100,
        result: 1250,
        rate: 12.5,
        provider: 'BOG',
        timestamp: new Date(),
      };

      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.convertCurrency.mockResolvedValue(mockConversion);

      const body = { from: 'USD', to: 'GHS', amount: 100 };
      const result = await service.convertCurrency(body);

      expect(result).toEqual(mockConversion);
      expect((mockBogProvider as any).convertCurrency).toHaveBeenCalledWith(
        body,
      );
      expect(mockCacheManager.set).toHaveBeenCalledWith(
        'fx:convert:USD:GHS:100',
        mockConversion,
        30 * 60 * 1000,
      );
    });

    it('should fallback to other providers when BOG fails', async () => {
      const mockConversion = {
        from: 'USD',
        to: 'GHS',
        amount: 100,
        result: 1250,
        rate: 12.5,
        provider: 'ExchangeRateAPI',
        timestamp: new Date(),
      };

      mockCacheManager.get.mockResolvedValue(null);
      mockBogProvider.convertCurrency.mockRejectedValue(
        new Error('BOG failed'),
      );
      mockExchangeRateApiProvider.convertCurrency.mockResolvedValue(
        mockConversion,
      );

      const body = { from: 'USD', to: 'GHS', amount: 100 };
      const result = await service.convertCurrency(body);

      expect(result).toEqual(mockConversion);
      expect((mockBogProvider as any).convertCurrency).toHaveBeenCalled();
      expect(mockExchangeRateApiProvider.convertCurrency).toHaveBeenCalledWith(
        body,
      );
    });
  });

  describe('getHistoricalRates', () => {
    it('should return empty array for historical rates (not implemented)', async () => {
      const from = new Date('2023-01-01');
      const to = new Date('2023-01-31');
      const currency = 'USD';

      const result = await service.getHistoricalRates(from, to, currency, {
        granularity: 'raw',
      });

      expect(result).toEqual([]);
      expect(
        mockPrismaService.exchangeRateHistory.findMany,
      ).toHaveBeenCalledWith({
        where: {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          sourceTimestamp: {
            gte: from,
            lte: to,
          },
        },
        orderBy: {
          sourceTimestamp: 'asc',
        },
        take: 400,
      });
    });

    it('should map stored historical records into DTOs', async () => {
      const from = new Date('2023-01-01T00:00:00Z');
      const to = new Date('2023-01-31T23:59:59Z');
      const currency = 'usd';
      const snapshotDate = new Date('2023-01-15T12:00:00Z');

      (
        mockPrismaService.exchangeRateHistory.findMany as jest.Mock
      ).mockResolvedValue([
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 0.081,
          provider: 'bank-of-ghana',
          sourceTimestamp: snapshotDate,
        },
      ]);

      const result = await service.getHistoricalRates(from, to, currency, {
        granularity: 'raw',
      });

      expect(result).toEqual([
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 0.081,
          provider: 'bank-of-ghana',
          date: snapshotDate,
        },
      ]);
      expect(
        mockPrismaService.exchangeRateHistory.findMany,
      ).toHaveBeenCalledWith({
        where: {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          sourceTimestamp: {
            gte: from,
            lte: to,
          },
        },
        orderBy: { sourceTimestamp: 'asc' },
        take: 400,
      });
    });

    it('should read one row per day by default, not every snapshot', async () => {
      const day = new Date('2023-01-15T23:00:00Z');
      (mockPrismaService.$queryRaw as jest.Mock).mockResolvedValue([
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: '0.081',
          provider: 'bank-of-ghana',
          sourceTimestamp: day,
        },
      ]);

      const result = await service.getHistoricalRates(
        new Date('2023-01-01'),
        new Date('2023-01-31'),
        'usd',
      );

      expect(result).toEqual([
        {
          baseCurrency: 'GHS',
          targetCurrency: 'USD',
          rate: 0.081,
          provider: 'bank-of-ghana',
          date: day,
        },
      ]);
      expect(mockPrismaService.$queryRaw).toHaveBeenCalledTimes(1);
      expect(
        mockPrismaService.exchangeRateHistory.findMany,
      ).not.toHaveBeenCalled();
    });

    it('should pass the limit to raw queries', async () => {
      await service.getHistoricalRates(
        new Date('2023-01-01'),
        new Date('2023-01-31'),
        'USD',
        { granularity: 'raw', limit: 25 },
      );

      expect(
        mockPrismaService.exchangeRateHistory.findMany,
      ).toHaveBeenCalledWith(expect.objectContaining({ take: 25 }));
    });

    it('should reject a raw range longer than 366 days', async () => {
      await expect(
        service.getHistoricalRates(
          new Date('2022-01-01'),
          new Date('2023-06-01'),
          'USD',
          { granularity: 'raw' },
        ),
      ).rejects.toThrow(/at most 366 days/);
      expect(
        mockPrismaService.exchangeRateHistory.findMany,
      ).not.toHaveBeenCalled();
    });

    it('should reject a daily range longer than 5 years', async () => {
      await expect(
        service.getHistoricalRates(
          new Date('2015-01-01'),
          new Date('2026-01-01'),
          'USD',
        ),
      ).rejects.toThrow(/at most 5 years/);
      expect(mockPrismaService.$queryRaw).not.toHaveBeenCalled();
    });

    it('should accept a 2022-to-today daily range', async () => {
      await expect(
        service.getHistoricalRates(
          new Date('2022-01-01'),
          new Date('2026-11-15'),
          'USD',
        ),
      ).resolves.toEqual([]);
    });

    it('should throw when the date range is invalid', async () => {
      await expect(
        service.getHistoricalRates(
          new Date('invalid'),
          new Date('2023-01-01'),
          'USD',
        ),
      ).rejects.toThrow();

      await expect(
        service.getHistoricalRates(
          new Date('2023-01-02'),
          new Date('2023-01-01'),
          'USD',
        ),
      ).rejects.toThrow();
    });
  });

  describe('updateExchangeRates', () => {
    it('should handle scheduled rate updates (no-op in current implementation)', async () => {
      const spy = jest
        .spyOn(service, 'getCurrentRates')
        .mockResolvedValue([] as any);

      await service.updateExchangeRates();

      expect(spy).toHaveBeenCalledWith(undefined, { refresh: true });
      spy.mockRestore();
    });
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
