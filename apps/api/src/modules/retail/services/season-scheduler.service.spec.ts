import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SEASON_TEMPLATE } from './outreach-task.service';
import {
  RETAIL_SEASON_CRON_EXPRESSION,
  RETAIL_SEASON_RUN_LABEL,
  RETAIL_SEASON_TIMEZONE,
  SeasonSchedulerService,
  seasonLabelFor,
  seasonScheduleKeyFor,
} from './season-scheduler.service';

function createService(opts?: {
  settings?: Record<string, string>;
  lastCampaign?: any;
  createImpl?: any;
}) {
  const settings = {
    get: vi.fn((key: string) => opts?.settings?.[key]),
  };
  const outreachTaskService = {
    latestScheduledCampaign: vi.fn(async () => opts?.lastCampaign ?? null),
    createSeasonCampaign: vi.fn(
      opts?.createImpl ??
        (async () => ({
          campaign: { id: 'camp_1' },
          created: 3,
          skippedNoAssignee: 1,
          skippedExisting: false,
        })),
    ),
  };
  const service = new SeasonSchedulerService(settings as any, outreachTaskService as any);
  return { service, settings, outreachTaskService };
}

describe('SeasonSchedulerService', () => {
  it('默认配置：开启、周期 180 天、无默认筛选、默认文案、每日 06:30 Asia/Shanghai', () => {
    const { service } = createService();

    expect(service.seasonConfig()).toEqual({
      enabled: true,
      intervalDays: 180,
      category: null,
      size: null,
      messageTemplate: DEFAULT_SEASON_TEMPLATE,
      schedule: {
        expression: '30 6 * * *',
        runTime: '每日 06:30',
        timeZone: 'Asia/Shanghai',
      },
    });
  });

  it('读取平台参数覆盖周期、筛选、模板与开关', () => {
    const { service } = createService({
      settings: {
        RETAIL_SEASON_CRON_ENABLED: 'false',
        RETAIL_SEASON_INTERVAL_DAYS: '90',
        RETAIL_SEASON_CATEGORY: ' 大衣 ',
        RETAIL_SEASON_SIZE: ' M ',
        RETAIL_SEASON_MESSAGE_TEMPLATE: '{{season}}换季新品到了',
      },
    });

    expect(service.seasonConfig()).toMatchObject({
      enabled: false,
      intervalDays: 90,
      category: '大衣',
      size: 'M',
      messageTemplate: '{{season}}换季新品到了',
    });
  });

  it('非法配置回退默认值，不关闭调度', () => {
    const { service } = createService({
      settings: {
        RETAIL_SEASON_INTERVAL_DAYS: '0',
        RETAIL_SEASON_CATEGORY: 'x'.repeat(51),
        RETAIL_SEASON_SIZE: 'M'.repeat(21),
        RETAIL_SEASON_MESSAGE_TEMPLATE: 'x'.repeat(501),
      },
    });

    expect(service.seasonConfig()).toMatchObject({
      enabled: true,
      intervalDays: 180,
      category: null,
      size: null,
      messageTemplate: DEFAULT_SEASON_TEMPLATE,
    });
  });

  it('非整数 / 非数字周期回退默认 180 天', () => {
    const nonInteger = createService({ settings: { RETAIL_SEASON_INTERVAL_DAYS: '1.5' } });
    const notNumber = createService({ settings: { RETAIL_SEASON_INTERVAL_DAYS: 'abc' } });
    expect(nonInteger.service.seasonConfig().intervalDays).toBe(180);
    expect(notNumber.service.seasonConfig().intervalDays).toBe(180);
  });

  it('开关关闭时不扫描', async () => {
    const { service, outreachTaskService } = createService({
      settings: { RETAIL_SEASON_CRON_ENABLED: 'false' },
    });

    await expect(
      service.runScheduledSeason(new Date('2026-12-21T06:30:00+08:00')),
    ).resolves.toBeNull();
    expect(outreachTaskService.latestScheduledCampaign).not.toHaveBeenCalled();
    expect(outreachTaskService.createSeasonCampaign).not.toHaveBeenCalled();
  });

  it('按上海时区推导季节与幂等键，调用同一换季草稿 service（trigger=SCHEDULER）', async () => {
    const { service, outreachTaskService } = createService({
      settings: {
        RETAIL_SEASON_CATEGORY: '大衣',
        RETAIL_SEASON_SIZE: 'M',
        RETAIL_SEASON_MESSAGE_TEMPLATE: '{{season}}换季',
      },
    });
    const asOf = new Date('2026-12-21T06:30:00+08:00');

    const res = await service.runScheduledSeason(asOf);

    expect(outreachTaskService.createSeasonCampaign).toHaveBeenCalledWith(
      null,
      {
        name: '2026秋冬换季经营草稿',
        season: '2026秋冬',
        category: '大衣',
        size: 'M',
        messageTemplate: '{{season}}换季',
      },
      { trigger: 'SCHEDULER', scheduleKey: 'SEASON:2026秋冬:2026-12-21' },
    );
    expect(res).toMatchObject({
      asOf: asOf.toISOString(),
      season: '2026秋冬',
      scheduleKey: 'SEASON:2026秋冬:2026-12-21',
      campaignId: 'camp_1',
      created: 3,
      skippedNoAssignee: 1,
      skippedExisting: false,
      skippedInterval: false,
    });
  });

  it('距上次定时草稿不足周期 → 跳过不生成', async () => {
    const { service, outreachTaskService } = createService({
      settings: { RETAIL_SEASON_INTERVAL_DAYS: '180' },
      lastCampaign: {
        id: 'camp_old',
        season: '2026秋冬',
        scheduleKey: 'SEASON:2026秋冬:2026-12-01',
        createdAt: new Date('2026-12-01T06:30:00+08:00'),
      },
    });

    const res = await service.runScheduledSeason(new Date('2026-12-21T06:30:00+08:00'));

    expect(outreachTaskService.createSeasonCampaign).not.toHaveBeenCalled();
    expect(res).toMatchObject({
      created: 0,
      skippedInterval: true,
      skippedExisting: false,
    });
  });

  it('超过周期后恢复生成', async () => {
    const { service, outreachTaskService } = createService({
      settings: { RETAIL_SEASON_INTERVAL_DAYS: '180' },
      lastCampaign: {
        id: 'camp_old',
        season: '2026秋冬',
        scheduleKey: 'SEASON:2026秋冬:2026-01-01',
        createdAt: new Date('2026-01-01T06:30:00+08:00'),
      },
    });

    const res = await service.runScheduledSeason(new Date('2026-12-21T06:30:00+08:00'));

    expect(outreachTaskService.createSeasonCampaign).toHaveBeenCalledTimes(1);
    expect(res?.skippedInterval).toBe(false);
    expect(res?.created).toBe(3);
  });

  it('同一 scheduleKey 已存在 → 透传 skippedExisting 且不重复生成', async () => {
    const { service } = createService({
      createImpl: async () => ({
        campaign: { id: 'camp_existing' },
        created: 0,
        skippedNoAssignee: 0,
        skippedExisting: true,
      }),
    });

    const res = await service.runScheduledSeason(new Date('2026-12-21T06:30:00+08:00'));

    expect(res).toMatchObject({
      campaignId: 'camp_existing',
      created: 0,
      skippedExisting: true,
      skippedInterval: false,
    });
  });

  it('扫描异常被捕获返回 null，不抛出', async () => {
    const { service } = createService({
      createImpl: async () => {
        throw new Error('db down');
      },
    });

    await expect(
      service.runScheduledSeason(new Date('2026-12-21T06:30:00+08:00')),
    ).resolves.toBeNull();
  });

  it('重入保护：上一轮未结束时跳过本轮', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { service, outreachTaskService } = createService({
      createImpl: async () => {
        await pending;
        return {
          campaign: { id: 'camp_1' },
          created: 1,
          skippedNoAssignee: 0,
          skippedExisting: false,
        };
      },
    });

    const first = service.runScheduledSeason(new Date('2026-12-21T06:30:00+08:00'));
    const second = await service.runScheduledSeason(new Date('2026-12-21T06:30:00+08:00'));
    expect(second).toBeNull();
    expect(outreachTaskService.createSeasonCampaign).toHaveBeenCalledTimes(1);
    release();
    await first;
  });

  it('@Cron 固定每日 06:30 且显式设置 Asia/Shanghai 时区', () => {
    const options = Reflect.getMetadata(
      'SCHEDULE_CRON_OPTIONS',
      SeasonSchedulerService.prototype.runScheduledSeason,
    );
    expect(options).toMatchObject({
      cronTime: RETAIL_SEASON_CRON_EXPRESSION,
      timeZone: RETAIL_SEASON_TIMEZONE,
    });
    expect(RETAIL_SEASON_CRON_EXPRESSION).toBe('30 6 * * *');
    expect(RETAIL_SEASON_TIMEZONE).toBe('Asia/Shanghai');
    expect(RETAIL_SEASON_RUN_LABEL).toBe('每日 06:30');
  });
});

describe('seasonLabelFor / seasonScheduleKeyFor（Asia/Shanghai）', () => {
  it('季节边界：1–2 月归上一年秋冬，3–8 月春夏，9–12 月秋冬', () => {
    expect(seasonLabelFor(new Date('2026-01-15T10:00:00+08:00'))).toBe('2025秋冬');
    expect(seasonLabelFor(new Date('2026-02-28T23:30:00+08:00'))).toBe('2025秋冬');
    expect(seasonLabelFor(new Date('2026-03-01T00:00:00+08:00'))).toBe('2026春夏');
    expect(seasonLabelFor(new Date('2026-08-31T23:59:59+08:00'))).toBe('2026春夏');
    expect(seasonLabelFor(new Date('2026-09-01T00:00:00+08:00'))).toBe('2026秋冬');
    expect(seasonLabelFor(new Date('2026-12-21T06:30:00+08:00'))).toBe('2026秋冬');
  });

  it('UTC 跨日按上海时区计算：2026-02-28T17:00Z 在上海已是 3 月 1 日', () => {
    const utc = new Date('2026-02-28T17:00:00Z');
    expect(seasonLabelFor(utc)).toBe('2026春夏');
    expect(seasonScheduleKeyFor(utc, '2026春夏')).toBe('SEASON:2026春夏:2026-03-01');
  });

  it('幂等键按上海日期生成', () => {
    expect(seasonScheduleKeyFor(new Date('2026-12-21T06:30:00+08:00'), '2026秋冬')).toBe(
      'SEASON:2026秋冬:2026-12-21',
    );
    // UTC 仍为 12-20，但上海已是 12-21
    expect(seasonScheduleKeyFor(new Date('2026-12-20T17:00:00Z'), '2026秋冬')).toBe(
      'SEASON:2026秋冬:2026-12-21',
    );
  });
});
