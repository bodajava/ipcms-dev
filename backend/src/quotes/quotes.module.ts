import { Module } from '@nestjs/common';
import { PdfModule } from '../pdf/pdf.module';
import { SignaturesModule } from '../signatures/signatures.module';
import { QuotesController } from './quotes.controller';
import { QuotesService } from './quotes.service';

// Split into dto / pricing / service / controller files; re-exported here so
// existing imports from './quotes.module' keep working.
export { QuotesService } from './quotes.service';
export { QuotesController } from './quotes.controller';
export * from './quotes.dto';

@Module({
  imports: [PdfModule, SignaturesModule],
  controllers: [QuotesController],
  providers: [QuotesService],
})
export class QuotesModule {}
