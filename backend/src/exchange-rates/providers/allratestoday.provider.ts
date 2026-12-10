import { Injectable } from '@nestjs/common';
import axios from 'axios';
import { BankOfGhanaProvider } from './bank-of-ghana.provider';

const TABLE_URL = 'https://allratestoday.com/api/open/central-bank/bog';

type TableRow = { base: string; quote: string; type: string; value: number };
type TableResponse = {
  rate_date?: string;
  stale?: boolean;
  rates?: TableRow[];
};

/**
 * The Bank of Ghana's official buying and selling rates, read as JSON from
 * a copy of the table instead of the bank's HTML page. Off unless
 * BOG_TABLE_FALLBACK=allratestoday, so nothing is requested by default.
 *
 * Rows come as GHS per 1 unit of the foreign currency, the same convention
 * as the BoG page, so rates and conversions reuse the parent's arithmetic.
 */
@Injectable()
export class AllRatesTodayProvider extends BankOfGhanaProvider {
  name = 'allratestoday';

  private table:
    | { ts: number; rates: Map<string, { buy: number; sell: number }> }
    | undefined;
  private readonly tableTtlMs = 30 * 60 * 1000;

  /** GHS per 1 unit of each currency, from rows quoted against GHS. */
  static parseTable(body: unknown): Map<string, { buy: number; sell: number }> {
    const data = body as TableResponse;
    if (!Array.isArray(data?.rates)) throw new Error('BoG table missing');
    if (data.stale) throw new Error(`BoG table is stale (${data.rate_date})`);

    const quotes = new Map<string, { buy?: number; sell?: number }>();
    for (const row of data.rates) {
      if (row.quote !== 'GHS' || !/^[A-Z]{3}$/.test(row.base)) continue;
      if (row.type !== 'buy' && row.type !== 'sell') continue;
      if (!(typeof row.value === 'number' && row.value > 0)) continue;
      quotes.set(row.base, { ...quotes.get(row.base), [row.type]: row.value });
    }

    const rates = new Map<string, { buy: number; sell: number }>();
    for (const [code, q] of quotes) {
      if (q.buy && q.sell) rates.set(code, { buy: q.buy, sell: q.sell });
    }
    if (rates.size === 0) throw new Error('BoG table has no GHS rows');
    return rates;
  }

  protected async loadRates(
    refresh = false,
  ): Promise<Map<string, { buy: number; sell: number }>> {
    if (process.env.BOG_TABLE_FALLBACK !== 'allratestoday') {
      throw new Error('BOG_TABLE_FALLBACK not enabled');
    }
    const now = Date.now();
    if (!refresh && this.table && now - this.table.ts < this.tableTtlMs) {
      return this.table.rates;
    }

    const res = await axios.get(TABLE_URL, { timeout: 20000 });
    const rates = AllRatesTodayProvider.parseTable(res.data);
    this.table = { ts: now, rates };
    return rates;
  }
}
