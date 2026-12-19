import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import type {
  CreateStaffEmployeeInput,
  CreateStaffInviteInput,
  StaffLoginInput,
  StaffRedeemInput,
} from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { JWT_DEV_FALLBACK_SECRET } from '../../../shared/jwt-fallback';
import jsonwebtoken from 'jsonwebtoken';
import { randomBytes } from 'crypto';
import { SettingsService } from '../../settings/settings.service';
import { WechatService } from '../../wechat/wechat.service';

/** 去掉易混字符的邀请码字母表 */
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface StaffPrincipal {
  employeeId: string;
  name: string;
  title: string | null;
  storeId: string | null;
  store: {
    id: string;
    name: string;
    type: string;
    status: string;
  } | null;
}

/**
 * 员工端身份（D2 兜底，评估 §4.3 / §13 Q7）：
 * 管理员生成邀请码 → 员工用本人微信绑定一次 → 之后凭微信 openid 登录员工端。
 * 小程序 appId 未配置时，仅非生产环境允许 devOpenid 作为本地绑定标识。
 */
@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wechatService: WechatService,
  ) {}

  private get jwtSecret(): string {
    return process.env.JWT_SECRET || JWT_DEV_FALLBACK_SECRET;
  }

  private profileSelect = {
    id: true,
    name: true,
    title: true,
    storeId: true,
    isActive: true,
    boundAt: true,
    store: { select: { id: true, name: true, type: true, status: true } },
  };

  private toPrincipal(employee: {
    id: string;
    name: string;
    title: string | null;
    storeId: string | null;
    store: { id: string; name: string; type: string; status: string } | null;
  }): StaffPrincipal {
    return {
      employeeId: employee.id,
      name: employee.name,
      title: employee.title,
      storeId: employee.storeId,
      store: employee.store,
    };
  }

  private issueToken(employee: { id: string; name: string; storeId: string | null }) {
    return jsonwebtoken.sign(
      {
        sub: employee.id,
        type: 'employee',
        name: employee.name,
        storeId: employee.storeId,
      },
      this.jwtSecret,
      { expiresIn: '7d' },
    );
  }

  private async generateInviteCode(): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const bytes = randomBytes(8);
      let code = '';
      for (let i = 0; i < 8; i++) code += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
      const exists = await this.prisma.staffInvite.findUnique({ where: { code } });
      if (!exists) return code;
    }
    throw new Error('邀请码生成失败，请重试');
  }

  async listStaff() {
    const employees = await this.prisma.employee.findMany({
      orderBy: [{ isActive: 'desc' }, { sort: 'asc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        name: true,
        title: true,
        wecomUserid: true,
        storeId: true,
        wechatOpenid: true,
        boundAt: true,
        isActive: true,
        store: { select: { id: true, name: true, type: true, status: true } },
        staffInvites: {
          where: { usedAt: null, expiresAt: { gt: new Date() } },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, code: true, expiresAt: true, storeId: true },
        },
      },
    });
    return employees.map((e) => ({
      id: e.id,
      name: e.name,
      title: e.title,
      wecomUserid: e.wecomUserid,
      storeId: e.storeId,
      store: e.store,
      isActive: e.isActive,
      bound: Boolean(e.wechatOpenid),
      boundAt: e.boundAt,
      activeInvite: e.staffInvites[0] ?? null,
    }));
  }

  async createEmployee(input: CreateStaffEmployeeInput, adminId?: string) {
    if (input.storeId) await this.assertStore(input.storeId);
    return this.prisma.employee.create({
      data: {
        name: input.name.trim(),
        title: input.title?.trim() || null,
        storeId: input.storeId ?? null,
        isActive: true,
        createdById: adminId ?? null,
        updatedById: adminId ?? null,
      },
      select: this.profileSelect,
    });
  }

  private async assertStore(storeId: string) {
    const store = await this.prisma.store.findFirst({
      where: { id: storeId, deletedAt: null },
      select: { id: true, status: true },
    });
    if (!store) throw new BadRequestException('门店/总仓不存在');
    if (store.status !== 'ACTIVE') throw new BadRequestException('门店/总仓已停用');
    return store;
  }

  async updateStore(employeeId: string, storeId: string | null) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true },
    });
    if (!employee) throw new BadRequestException('员工不存在');
    if (storeId) await this.assertStore(storeId);
    return this.prisma.employee.update({
      where: { id: employeeId },
      data: { storeId },
      select: this.profileSelect,
    });
  }

  async createInvite(input: CreateStaffInviteInput, adminId?: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: input.employeeId },
      select: { id: true, isActive: true, storeId: true },
    });
    if (!employee) throw new BadRequestException('员工不存在');
    if (!employee.isActive) throw new BadRequestException('员工已停用');
    let storeId: string | null | undefined = input.storeId;
    if (storeId) {
      await this.assertStore(storeId);
      if (employee.storeId !== storeId) {
        await this.prisma.employee.update({ where: { id: employee.id }, data: { storeId } });
      }
    } else if (storeId === null) {
      await this.prisma.employee.update({ where: { id: employee.id }, data: { storeId: null } });
    } else {
      storeId = employee.storeId;
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + (input.expiresInHours ?? 24) * 3600 * 1000);
    const code = await this.generateInviteCode();
    return this.prisma.$transaction(async (tx) => {
      await tx.staffInvite.updateMany({
        where: { employeeId: employee.id, usedAt: null, expiresAt: { gt: now } },
        data: { expiresAt: now },
      });
      const invite = await tx.staffInvite.create({
        data: {
          code,
          employeeId: employee.id,
          storeId: storeId ?? null,
          expiresAt,
          createdById: adminId ?? null,
        },
      });
      return {
        id: invite.id,
        code: invite.code,
        expiresAt: invite.expiresAt,
        employeeId: invite.employeeId,
        storeId: invite.storeId,
      };
    });
  }

  /**
   * 解析微信身份：配置了 WX_APP_ID / WX_APP_SECRET 时走 code2Session；
   * 未配置时仅非生产环境接受 devOpenid（登录页填写的本地标识），生产明确报错。
   */
  private async resolveOpenid(input: { wxCode?: string; devOpenid?: string }): Promise<string> {
    const appId = this.settings.get('WX_APP_ID');
    const appSecret = this.settings.get('WX_APP_SECRET');
    if (appId && appSecret) {
      if (!input.wxCode) {
        throw new BadRequestException('缺少微信登录凭证 code');
      }
      const session = await this.wechatService.code2Session(input.wxCode);
      return session.openid;
    }
    if (process.env.NODE_ENV === 'production') {
      throw new BadRequestException('未配置小程序 AppID/Secret，无法完成员工微信绑定');
    }
    const dev = input.devOpenid?.trim();
    if (!dev) {
      throw new BadRequestException(
        '未配置小程序 AppID/Secret，本地开发请提供 devOpenid 作为绑定标识',
      );
    }
    return `dev:${dev}`;
  }

  async redeemInvite(input: StaffRedeemInput) {
    const invite = await this.prisma.staffInvite.findUnique({
      where: { code: input.code.trim().toUpperCase() },
      include: {
        employee: { select: { id: true, isActive: true, wechatOpenid: true, name: true } },
      },
    });
    if (!invite) throw new BadRequestException('邀请码无效');
    if (invite.usedAt) throw new BadRequestException('邀请码已使用');
    if (invite.expiresAt < new Date()) throw new BadRequestException('邀请码已过期');
    if (!invite.employee.isActive) throw new BadRequestException('员工已停用');

    const openid = await this.resolveOpenid(input);
    const boundOwner = await this.prisma.employee.findUnique({
      where: { wechatOpenid: openid },
      select: { id: true },
    });
    if (boundOwner && boundOwner.id !== invite.employeeId) {
      throw new BadRequestException('该微信已绑定其他员工');
    }
    if (invite.employee.wechatOpenid && invite.employee.wechatOpenid !== openid) {
      throw new BadRequestException('该员工已绑定其他微信，请联系管理员重置');
    }

    const now = new Date();
    const employee = await this.prisma.$transaction(async (tx) => {
      await tx.staffInvite.update({
        where: { id: invite.id },
        data: { usedAt: now, boundOpenid: openid },
      });
      return tx.employee.update({
        where: { id: invite.employeeId },
        data: {
          wechatOpenid: openid,
          boundAt: now,
          ...(invite.storeId ? { storeId: invite.storeId } : {}),
        },
        select: { ...this.profileSelect, wechatOpenid: true },
      });
    });

    return {
      token: this.issueToken(employee),
      employee: this.toPrincipal(employee),
      bound: true,
    };
  }

  async login(input: StaffLoginInput) {
    const openid = await this.resolveOpenid(input);
    const employee = await this.prisma.employee.findUnique({
      where: { wechatOpenid: openid },
      select: this.profileSelect,
    });
    if (!employee) throw new UnauthorizedException('该微信尚未绑定员工身份，请先用邀请码绑定');
    if (!employee.isActive) throw new UnauthorizedException('员工已停用，请联系管理员');
    return {
      token: this.issueToken(employee),
      employee: this.toPrincipal(employee),
    };
  }

  async verifyToken(token: string): Promise<StaffPrincipal> {
    let payload: any;
    try {
      payload = jsonwebtoken.verify(token, this.jwtSecret);
    } catch {
      throw new UnauthorizedException('登录已失效，请重新登录');
    }
    if (!payload?.sub || payload.type !== 'employee') {
      throw new UnauthorizedException('无效的员工端令牌');
    }
    const employee = await this.prisma.employee.findUnique({
      where: { id: payload.sub },
      select: this.profileSelect,
    });
    if (!employee) throw new UnauthorizedException('员工不存在');
    if (!employee.isActive) throw new UnauthorizedException('员工已停用');
    return this.toPrincipal(employee);
  }

  async me(employeeId: string) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: this.profileSelect,
    });
    if (!employee) throw new UnauthorizedException('员工不存在');
    return this.toPrincipal(employee);
  }
}
