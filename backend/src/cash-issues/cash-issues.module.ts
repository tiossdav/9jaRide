import { Module } from '@nestjs/common';
import { LedgerModule } from '../ledger/ledger.module';
import { MessagesModule } from '../messages/messages.module';
import { SupportModule } from '../support/support.module';
import { CashIssuesAdminController, CashIssuesApprovalController, DriverCashIssuesController } from './cash-issues.controller';
import { CashIssuesService } from './cash-issues.service';

@Module({
  imports: [LedgerModule, MessagesModule, SupportModule],
  controllers: [DriverCashIssuesController, CashIssuesAdminController, CashIssuesApprovalController],
  providers: [CashIssuesService],
  exports: [CashIssuesService],
})
export class CashIssuesModule {}
