import { Module } from '@nestjs/common';
import { AccountsController, AccountsService } from './accounts';
import { TreasuryController, TreasuryService } from './treasury';
import { JournalsController, JournalsService } from './journals';
import { ReceivablesController, ReceivablesService } from './receivables';
import { PayablesController, PayablesService } from './payables';
import { StatementsController, StatementsService } from './statements';

/**
 * Finance (§16, §17): chart of accounts, treasury, journals, receivables,
 * payables and the financial statements. The ledger itself (LedgerService)
 * lives in the global LedgerModule, because invoices, expenses and
 * procurement post to it from their own transactions.
 */
@Module({
  controllers: [
    AccountsController,
    TreasuryController,
    JournalsController,
    ReceivablesController,
    PayablesController,
    StatementsController,
  ],
  providers: [
    AccountsService,
    TreasuryService,
    JournalsService,
    ReceivablesService,
    PayablesService,
    StatementsService,
  ],
})
export class FinanceModule {}
