import {
  Controller,
  Global,
  Module,
  ParseFilePipe,
  Post,
  UploadedFile,
  UseInterceptors,
  MaxFileSizeValidator,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { MAX_UPLOAD_BYTES, StorageService } from './storage.service';
import { RequirePermission } from '../permissions/require-permission.decorator';

@ApiTags('uploads')
@ApiBearerAuth()
@Controller('uploads')
export class UploadsController {
  constructor(private readonly storage: StorageService) {}

  @RequirePermission('uploads.photos')
  @Post('work-order-photo')
  @ApiOperation({
    summary: 'Upload one work-order photo; returns its key and public URL',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      // Held in memory then handed to the driver — the size cap below keeps
      // that bounded, and it avoids a temp file the local driver would only
      // have to move anyway.
      limits: { fileSize: MAX_UPLOAD_BYTES },
    }),
  )
  async uploadWorkOrderPhoto(
    @UploadedFile(
      new ParseFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: MAX_UPLOAD_BYTES })],
      }),
    )
    file: Express.Multer.File,
  ) {
    return this.storage.save(file, 'work-orders');
  }

  @RequirePermission('uploads.photos')
  @Post('inspection-photo')
  @ApiOperation({
    summary: 'Upload one inspection photo; returns its key and public URL',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  async uploadInspectionPhoto(
    @UploadedFile(
      new ParseFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: MAX_UPLOAD_BYTES })],
      }),
    )
    file: Express.Multer.File,
  ) {
    return this.storage.save(file, 'inspections');
  }

  // A photo of the till receipt behind an expense claim. Anyone who can
  // submit a claim can attach one.
  @RequirePermission('expenses.submit')
  @Post('expense-receipt')
  @ApiOperation({ summary: 'Upload an expense receipt photo' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  async uploadExpenseReceipt(
    @UploadedFile(
      new ParseFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: MAX_UPLOAD_BYTES })],
      }),
    )
    file: Express.Multer.File,
  ) {
    return this.storage.save(file, 'expenses');
  }

  // Audit photos and CAPA evidence. Open to everyone who can own an action,
  // which is everyone: the proof is taken by whoever did the work.
  @RequirePermission('quality.ownActions')
  @Post('quality-evidence')
  @ApiOperation({ summary: 'Upload a QA audit photo or CAPA evidence' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  async uploadQualityEvidence(
    @UploadedFile(
      new ParseFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: MAX_UPLOAD_BYTES })],
      }),
    )
    file: Express.Multer.File,
  ) {
    return this.storage.save(file, 'quality');
  }

  // A scan or photo of a supplier's paper invoice.
  @RequirePermission('finance.manageBills')
  @Post('supplier-bill')
  @ApiOperation({ summary: 'Upload a photo of a supplier bill' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES } }),
  )
  async uploadSupplierBill(
    @UploadedFile(
      new ParseFilePipe({
        validators: [new MaxFileSizeValidator({ maxSize: MAX_UPLOAD_BYTES })],
      }),
    )
    file: Express.Multer.File,
  ) {
    return this.storage.save(file, 'bills');
  }
}

@Global()
@Module({
  controllers: [UploadsController],
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
