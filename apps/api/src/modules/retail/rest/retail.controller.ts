import {
  Controller,
  ForbiddenException,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from '../../../core/guards/jwt.guard';
import { CurrentUser } from '../../auth/decorators/decorators';
import { StockImportService } from '../services/stock-import.service';

interface AdminUser {
  id: string;
  type?: string;
  permissions?: string[];
  roles?: { slug?: string }[];
}

@Controller('retail/inventory')
@UseGuards(JwtAuthGuard)
export class RetailController {
  constructor(private readonly stockImportService: StockImportService) {}

  /**
   * 期初导入（CSV/XLSX）。JwtAuthGuard 同时接受小程序顾客 token，
   * 因此这里必须显式校验管理员身份与 inventory:import 权限。
   */
  @Post('import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  async importStock(@UploadedFile() file: any, @CurrentUser() user: AdminUser) {
    const isSuperAdmin = user?.roles?.some((r) => r.slug === 'super_admin');
    if (
      user?.type !== 'admin' ||
      (!isSuperAdmin && !(user.permissions ?? []).includes('inventory:import'))
    ) {
      throw new ForbiddenException('缺少权限：inventory:import');
    }
    const result = await this.stockImportService.import(file, user.id);
    return { success: true, data: result };
  }
}
