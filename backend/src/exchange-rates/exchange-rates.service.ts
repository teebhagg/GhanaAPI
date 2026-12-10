import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { Cache } from 'cache-manager';
import { PrismaService } from '../common/database/prisma.service';
import { AppException } from '../common/exceptions/app-exception';
import { ConvertCurrencyDto } from './dto/convert-currency.dto';
import { ExchangeRateDto } from './dto/exchange-rate.dto';
import {
  HISTORICAL_DEFAULT_LIMIT,
  HistoricalGranularity,
  SUPPORTED_CURRENCIES,
} from './dto/historical-query.dto';
import { HistoricalRateDto } from './dto/historical-rate.dto';
import { AllRatesTodayProvider } from './providers/allratestoday.provider';
import { BankOfGhanaProvider } from './providers/bank-of-ghana.provider';
import { ExchangeRateApiProvider } from './providers/exchangerateapi.provider';
import { FixerProvider } from './providers/fixer.provider';
import {
  ConversionResult,
  FallbackResult,
  RateData,
} from './providers/rate-provider.interface';

const PROVIDERS_FAILED_MESSAGE =
  'Exchange rates are temporarily unavailable. Please try again later.';
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RAW_RANGE_DAYS = 366;
const MAX_DAILY_RANGE_DAYS = 5 * 366;

// cache-manager v7 takes milliseconds
const CACHE_TTL_MS = 30 * 60 * 1000;

@Injectable()
export class ExchangeRatesService {
  private readonly logger = new Logger(ExchangeRatesService.name);
  private readonly supportedCurrencies = SUPPORTED_CURRENCIES;
  private readonly base = 'GHS';
  // Last stored rate per provider and pair, so reads do not insert duplicates
  private readonly lastPersisted = new Map<
    string,
    { day: string; rate: number }
  >();

  constructor(
    private readonly exchangeRateApi: ExchangeRateApiProvider,
    private readonly fixer: FixerProvider,
    private readonly bog: BankOfGhanaProvider,
    private readonly bogTable: AllRatesTodayProvider,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
    private readonly prisma: PrismaService,
  ) {}

  async getCurrentRates(
    currencies?: string[],
    options: { refresh?: boolean } = {},
  ): Promise<ExchangeRateDto[]> {
    const list = (
      currencies?.length ? currencies : this.supportedCurrencies
    ).map((c) => c.toUpperCase());
    const cacheKey = `fx:current:${[...list].sort().join(',')}`;
    // The scheduled refresh skips the cache, otherwise it would mostly read
    // the entry it wrote 30 minutes earlier and never reach the providers
    if (!options.refresh) {
      const cached = await this.cache.get<ExchangeRateDto[]>(cacheKey);
      if (cached) return cached;
    }

    const providers = [
      () => this.bog.fetchRates(this.base, list, options),
      () => this.fetchTableRates(list, options),
      () => this.exchangeRateApi.fetchRates(this.base, list),
      () => this.fixer.fetchRates(this.base, list),
    ];

    const merged = await this.getDataWithFallback(providers);
    if (!merged.success) {
      // prefer BoG-specific error code when scraping fails
      throw AppException.rateProviderFailed(
        merged.message,
        undefined,
        merged.cause,
      );
    }

    const rates = this.mapToExchangeRateDtos(merged.data as RateData[]);

    await this.persistRates(rates);

    // Only cache when successful and nothing requested is missing
    if (this.missingFrom(list, rates).length === 0) {
      await this.cache.set(cacheKey, rates, CACHE_TTL_MS);
    }
    return rates;
  }

  private missingFrom(
    list: string[],
    rates: Array<{ targetCurrency: string }>,
  ): string[] {
    const have = new Set(rates.map((rate) => rate.targetCurrency));
    return list.filter((code) => !have.has(code));
  }

  /**
   * The BoG table copy has no NGN row, so currencies it lacks are asked from
   * the next providers. Throws when it has none of the requested currencies.
   */
  private async fetchTableRates(
    list: string[],
    options: { refresh?: boolean },
  ): Promise<RateData[]> {
    const rates = await this.bogTable.fetchRates(this.base, list, options);
    if (rates.length === 0) {
      throw new Error(`BoG table has no rate for ${list.join(', ')}`);
    }
    const missing = this.missingFrom(list, rates);
    if (missing.length === 0) return rates;

    const rest = await this.getDataWithFallback([
      () => this.exchangeRateApi.fetchRates(this.base, missing),
      () => this.fixer.fetchRates(this.base, missing),
    ]);
    return [...rates, ...(rest.data as RateData[])];
  }

  async getHistoricalRates(
    from: Date,
    to: Date,
    currency: string,
    options: { granularity?: HistoricalGranularity; limit?: number } = {},
  ): Promise<HistoricalRateDto[]> {
    const granularity = options.granularity ?? 'daily';
    const limit = options.limit ?? HISTORICAL_DEFAULT_LIMIT;
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw AppException.badRequest('Invalid date range provided');
    }

    if (from > to) {
      throw AppException.badRequest('`from` date must be before `to` date');
    }

    const maxDays =
      granularity === 'raw' ? MAX_RAW_RANGE_DAYS : MAX_DAILY_RANGE_DAYS;
    if ((to.getTime() - from.getTime()) / DAY_MS > maxDays) {
      throw AppException.badRequest(
        granularity === 'raw'
          ? `Range too large: raw snapshots can cover at most ${MAX_RAW_RANGE_DAYS} days, use granularity=daily for longer ranges`
          : `Range too large: daily rates can cover at most 5 years`,
      );
    }

    const code = currency.toUpperCase();

    // Check if today is in the requested date range
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayEnd = new Date(today);
    todayEnd.setHours(23, 59, 59, 999);

    const toDateOnly = new Date(to);
    toDateOnly.setHours(23, 59, 59, 999);

    const todayInRange =
      today >= from && today <= toDateOnly && todayEnd <= toDateOnly;

    // If today is in range, check if today's data exists
    if (todayInRange) {
      const todayDataExists = await this.prisma.exchangeRateHistory.findFirst({
        where: {
          baseCurrency: this.base,
          targetCurrency: code,
          sourceTimestamp: {
            gte: today,
            lte: todayEnd,
          },
        },
      });

      // If today's data doesn't exist, fetch and store it
      if (!todayDataExists) {
        this.logger.log(
          `Today's exchange rate for ${code} not found in database, fetching from BoG...`,
        );
        try {
          // Fetch current rates for this currency (will auto-persist via persistRates)
          await this.getCurrentRates([code]);
          this.logger.log(
            `Successfully fetched and stored today's exchange rate for ${code}`,
          );
        } catch (error) {
          this.logger.warn(
            `Failed to fetch today's exchange rate for ${code}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          // Continue with existing historical data even if fetch fails
        }
      }
    }

    // Always bounded: one row per day by default, and never more than `limit`
    const history =
      granularity === 'raw'
        ? await this.prisma.exchangeRateHistory.findMany({
            where: {
              baseCurrency: this.base,
              targetCurrency: code,
              sourceTimestamp: { gte: from, lte: to },
            },
            orderBy: { sourceTimestamp: 'asc' },
            take: limit,
          })
        : await this.prisma.$queryRaw<
            Array<{
              baseCurrency: string;
              targetCurrency: string;
              rate: unknown;
              provider: string;
              sourceTimestamp: Date;
            }>
          >`
            SELECT * FROM (
              SELECT DISTINCT ON (date_trunc('day', "sourceTimestamp"))
                     "baseCurrency", "targetCurrency", "rate", "provider", "sourceTimestamp"
              FROM exchange_rate_history
              WHERE "baseCurrency" = ${this.base}
                AND "targetCurrency" = ${code}
                AND "sourceTimestamp" BETWEEN ${from} AND ${to}
              ORDER BY date_trunc('day', "sourceTimestamp"), "sourceTimestamp" DESC
            ) latest_per_day
            ORDER BY "sourceTimestamp" ASC
            LIMIT ${limit}
          `;

    return history.map((record) => ({
      baseCurrency: record.baseCurrency,
      targetCurrency: record.targetCurrency,
      rate: Number(record.rate),
      provider: record.provider,
      date: record.sourceTimestamp,
    }));
  }

  @Cron('0 */30 * * * *') // every 30 minutes
  async updateExchangeRates() {
    try {
      await this.getCurrentRates(undefined, { refresh: true });
    } catch (error) {
      this.logger.warn(
        `Scheduled rate update failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async getDataWithFallback(
    providers: Array<() => Promise<any[]>>,
  ): Promise<FallbackResult> {
    const errors: string[] = [];
    let cause: unknown;
    for (const p of providers) {
      try {
        const res = await p();
        if (Array.isArray(res))
          return { success: true, message: '', data: res }; // even if empty, don't 500
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push(msg);
        cause = e;
        continue;
      }
    }
    // All threw: the provider messages go to the log and to /status through
    // the cause. They never reach the client, which gets a fixed message.
    this.logger.warn(
      `[ExchangeRates] All providers failed: ${errors.join(' | ')}`,
    );
    return {
      success: false,
      message: PROVIDERS_FAILED_MESSAGE,
      data: [],
      cause,
    };
  }

  async convertCurrency(body: ConvertCurrencyDto) {
    const cacheKey = `fx:convert:${body.from}:${body.to}:${body.amount}`;
    const cached = await this.cache.get<ConversionResult>(cacheKey);
    if (cached) return cached;

    const providers = [
      () => this.bog.convertCurrency(body),
      () => this.bogTable.convertCurrency(body),
      () => this.exchangeRateApi.convertCurrency(body),
      () => this.fixer.convertCurrency(body),
    ];

    const result = await this.getDataWithFallbackForConversion(providers);

    if (!result.success) {
      throw AppException.rateProviderFailed(
        result.message,
        undefined,
        result.cause,
      );
    }

    const conversion = result.data[0] as ConversionResult;

    // Only cache when successful
    await this.cache.set(cacheKey, conversion, CACHE_TTL_MS);
    return conversion;
  }

  private mapToExchangeRateDtos(rates: RateData[]): ExchangeRateDto[] {
    return rates
      .filter((rate) => Number.isFinite(rate.rate))
      .map((rate) => {
        const timestamp = rate.timestamp ?? new Date();
        const target = rate.targetCurrency?.toUpperCase?.();
        return {
          baseCurrency: rate.baseCurrency ?? this.base,
          targetCurrency: target ?? rate.targetCurrency,
          rate: rate.rate,
          provider: rate.provider,
          timestamp,
        };
      });
  }

  // Overlapping reads must not both pass the "already stored" check before
  // either insert finishes, so persistence runs one batch at a time.
  private persistQueue: Promise<void> = Promise.resolve();

  private persistRates(rates: ExchangeRateDto[]): Promise<void> {
    this.persistQueue = this.persistQueue.then(() =>
      this.persistRatesNow(rates),
    );
    return this.persistQueue;
  }

  private async persistRatesNow(rates: ExchangeRateDto[]) {
    // Providers without their own timestamp are stamped "now", so the unique
    // constraint cannot dedupe them. Store a rate once per day unless it changed.
    const day = new Date().toISOString().slice(0, 10);
    const changed = rates.filter((rate) => {
      const key = `${rate.provider}:${rate.baseCurrency}:${rate.targetCurrency}`;
      const last = this.lastPersisted.get(key);
      return !last || last.day !== day || last.rate !== rate.rate;
    });
    if (!changed.length) return;

    try {
      await this.prisma.exchangeRateHistory.createMany({
        data: changed.map((rate) => ({
          baseCurrency: rate.baseCurrency,
          targetCurrency: rate.targetCurrency,
          rate: rate.rate,
          provider: rate.provider,
          sourceTimestamp: rate.timestamp,
        })),
        skipDuplicates: true,
      });
      for (const rate of changed) {
        this.lastPersisted.set(
          `${rate.provider}:${rate.baseCurrency}:${rate.targetCurrency}`,
          { day, rate: rate.rate },
        );
      }
    } catch (error) {
      this.logger.warn(
        `Failed to persist exchange rate history: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async getDataWithFallbackForConversion(
    providers: Array<() => Promise<ConversionResult>>,
  ): Promise<FallbackResult> {
    let cause: unknown;
    for (const p of providers) {
      try {
        const res = await p();
        if (res) return { success: true, message: '', data: [res] };
      } catch (e: unknown) {
        cause = e;
        continue;
      }
    }
    this.logger.warn(
      `[ExchangeRates] All conversion providers failed: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
    );
    return {
      success: false,
      message: PROVIDERS_FAILED_MESSAGE,
      data: [],
      cause,
    };
  }
}
