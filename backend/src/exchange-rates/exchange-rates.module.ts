import { Module } from '@nestjs/common';
import { DatabaseModule } from '../common/database/database.module';
import { ExchangeRatesService } from './exchange-rates.service';
import { ExchangeRatesController } from './exchange-rates.controller';
import { AllRatesTodayProvider } from './providers/allratestoday.provider';
import { BankOfGhanaProvider } from './providers/bank-of-ghana.provider';
import { ExchangeRateApiProvider } from './providers/exchangerateapi.provider';
import { FixerProvider } from './providers/fixer.provider';

@Module({
  imports: [DatabaseModule],
  providers: [
    ExchangeRatesService,
    BankOfGhanaProvider,
    AllRatesTodayProvider,
    ExchangeRateApiProvider,
    FixerProvider,
  ],
  controllers: [ExchangeRatesController],
  exports: [ExchangeRatesService],
})
export class ExchangeRatesModule {}
