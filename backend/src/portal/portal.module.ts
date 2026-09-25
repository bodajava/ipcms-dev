import { Module } from '@nestjs/common';
import { PdfModule } from '../pdf/pdf.module';
import { PortalController } from './portal.controller';
import { PortalService } from './portal.service';

/**
 * The customer portal (بوابة العملاء). Staff manage who has portal access
 * from the customer file (CustomersModule); this module serves the portal
 * itself, to CUSTOMER logins only.
 */
@Module({
  imports: [PdfModule],
  controllers: [PortalController],
  providers: [PortalService],
})
export class PortalModule {}
