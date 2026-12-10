import axios from 'axios';
import { AllRatesTodayProvider } from './allratestoday.provider';

// Shape of https://allratestoday.com/api/open/central-bank/bog (trimmed)
const table = {
  bank: 'bog',
  rate_date: '2026-12-03',
  stale: false,
  rates: [
    { base: 'USD', quote: 'GHS', type: 'buy', value: 11.8041 },
    { base: 'USD', quote: 'GHS', type: 'middle', value: 11.81 },
    { base: 'USD', quote: 'GHS', type: 'sell', value: 11.8159 },
    { base: 'EUR', quote: 'GHS', type: 'buy', value: 12.7711 },
    { base: 'EUR', quote: 'GHS', type: 'sell', value: 12.7838 },
    { base: 'GBP', quote: 'GHS', type: 'middle', value: 15.3324 },
  ],
};

describe('AllRatesTodayProvider', () => {
  const saved = process.env.BOG_TABLE_FALLBACK;
  let provider: AllRatesTodayProvider;
  let mockedGet: jest.SpyInstance;

  beforeEach(() => {
    provider = new AllRatesTodayProvider();
    mockedGet = jest.spyOn(axios, 'get');
    process.env.BOG_TABLE_FALLBACK = 'allratestoday';
  });

  afterEach(() => {
    mockedGet.mockRestore();
  });

  afterAll(() => {
    if (saved === undefined) delete process.env.BOG_TABLE_FALLBACK;
    else process.env.BOG_TABLE_FALLBACK = saved;
  });

  it('should make no request unless BOG_TABLE_FALLBACK=allratestoday', async () => {
    delete process.env.BOG_TABLE_FALLBACK;

    await expect(provider.fetchRates('GHS', ['USD'])).rejects.toThrow(
      'BOG_TABLE_FALLBACK not enabled',
    );
    expect(mockedGet).not.toHaveBeenCalled();
  });

  it('should keep pairs that have both a buying and a selling rate', () => {
    const rates = AllRatesTodayProvider.parseTable(table);

    expect([...rates.keys()]).toEqual(['USD', 'EUR']);
    expect(rates.get('USD')).toEqual({ buy: 11.8041, sell: 11.8159 });
  });

  it('should reject a stale or empty table so the next provider runs', () => {
    expect(() =>
      AllRatesTodayProvider.parseTable({ ...table, stale: true }),
    ).toThrow('stale');
    expect(() => AllRatesTodayProvider.parseTable({ rates: [] })).toThrow(
      'no GHS rows',
    );
    expect(() => AllRatesTodayProvider.parseTable({})).toThrow('missing');
  });

  it('should return foreign units per GHS with the same arithmetic as the BoG page', async () => {
    mockedGet.mockResolvedValue({ data: table });

    const rates = await provider.fetchRates('GHS', ['USD', 'NGN']);

    expect(rates).toHaveLength(1);
    expect(rates[0]).toMatchObject({
      baseCurrency: 'GHS',
      targetCurrency: 'USD',
      provider: 'allratestoday',
    });
    expect(rates[0].rate).toBeCloseTo(1 / 11.8159, 10);
  });

  it('should convert foreign currency into GHS at the buying rate', async () => {
    mockedGet.mockResolvedValue({ data: table });

    const result = await provider.convertCurrency({
      from: 'USD',
      to: 'GHS',
      amount: 100,
    });

    expect(result.rate).toBeCloseTo(11.8041, 8);
    expect(result.provider).toBe('allratestoday');
  });

  it('should reuse the table for 30 minutes unless a refresh is requested', async () => {
    mockedGet.mockResolvedValue({ data: table });

    await provider.fetchRates('GHS', ['USD']);
    await provider.fetchRates('GHS', ['EUR']);
    expect(mockedGet).toHaveBeenCalledTimes(1);

    await provider.fetchRates('GHS', ['USD'], { refresh: true });
    expect(mockedGet).toHaveBeenCalledTimes(2);
  });
});
