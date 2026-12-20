import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { StaffService, type StaffPrincipal } from '../services/staff.service';

/**
 * 员工端 REST 鉴权：只接受 type='employee' 的 JWT（与 Admin / User 体系隔离），
 * 从 token 加载员工与所属门店，挂到 request.staff；绝不信任请求体里的身份字段。
 */
@Injectable()
export class StaffAuthGuard implements CanActivate {
  constructor(private readonly staffService: StaffService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const authHeader: string | undefined = req?.headers?.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      throw new UnauthorizedException('请先登录员工端');
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) throw new UnauthorizedException('请先登录员工端');
    const staff: StaffPrincipal = await this.staffService.verifyToken(token);
    req.staff = staff;
    return true;
  }
}
