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
import { Roles } from '../auth/decorators/roles.decorator';
import { RoleName } from '../../generated/prisma/enums';

@ApiTags('uploads')
@ApiBearerAuth()
@Controller('uploads')
export class UploadsController {
  constructor(private readonly storage: StorageService) {}

  @Roles(
    RoleName.TECHNICIAN,
    RoleName.SUPERVISOR,
    RoleName.OPERATIONS_MANAGER,
    RoleName.SENIOR_MANAGEMENT,
    RoleName.QUALITY_OFFICER,
  )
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

  @Roles(
    RoleName.TECHNICIAN,
    RoleName.SUPERVISOR,
    RoleName.OPERATIONS_MANAGER,
    RoleName.SENIOR_MANAGEMENT,
    RoleName.QUALITY_OFFICER,
  )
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
}

@Global()
@Module({
  controllers: [UploadsController],
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
