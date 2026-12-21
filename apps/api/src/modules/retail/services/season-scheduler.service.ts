import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SettingsService } from '../../settings/settings.service';
import { DEFAULT_SEASON_TEMPLATE, OutreachTaskService } from './outreach-task.service';

/** 每日 06:30（Asia/Shanghai）定时扫描换季草稿，错开 06:00 的沉默召回 */
export const RETAIL_SEASON_CRON_EXPRESSION = '30 6 * * *';
export const RETAIL_SEASON_TIMEZONE = 'Asia/Shanghai';
export const RETAIL_SEASON_RUN_LABEL = '每日 06:30';
export const RETAIL_SEASON_DEFAULT_INTERVAL_DAYS = 180;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SeasonScheduleConfig {
  enabled: boolean;
  intervalDays: number;
  category: string | null;
  size: string | null;
  messageTemplate: string;
  schedule: {
    expression: string;
    runTime: string;
    timeZone: string;
  };
}

export interface SeasonScheduleRunResult {
  asOf: string;
  season: string;
  scheduleKey: string;
  campaignId: string | null;
  created: number;
  skippedNoAssignee: number;
  skippedExisting: boolean;
  skippedInterval: boolean;
}

function shanghaiYearMonth(asOf: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: RETAIL_SEASON_TIMEZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(asOf);
  const pick = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: pick('year'), month: pick('month'), day: pick('day') };
}

/** 按上海时区当前月份推导季节标签：3–8 月为当年春夏，9–12 月为当年秋冬，1–2 月归上一年秋冬 */
export function seasonLabelFor(asOf: Date): string {
  const { year, month } = shanghaiYearMonth(asOf);
  if (month >= 3 && month <= 8) return `${year}春夏`;
  return `${month <= 2 ? year - 1 : year}秋冬`;
}

/** 调度幂等键：同一季节同一天只建一份草稿（SEASON:{季节}:{上海日期}） */
export function seasonScheduleKeyFor(asOf: Date, season: string): string {
  const { year, month, day } = shanghaiYearMonth(asOf);
  const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return `SEASON:${season}:${date}`;
}

/**
 * 服装线 M5 换季草稿定时调度：
 * - 固定每日 06:30（Asia/Shanghai）检查一次，距上次定时换季草稿不足 intervalDays 则跳过；
 * - 调用 OutreachTaskService.createSeasonCampaign 同一 service，只生成待员工本人确认的草稿任务，
 *   不调用任何消息发送通道；
 * - 季节标签按上海时区推导，scheduleKey 幂等键 + 重入保护保证重复执行不重复建草稿；
 * - 带 @Cron 的服务只在 RetailModule providers 声明一次。
 */
@Injectable()
export class SeasonSchedulerService {
  private readonly logger = new Logger(SeasonSchedulerService.name);
  private running = false;

  constructor(
    private readonly settings: SettingsService,
    private readonly outreachTaskService: OutreachTaskService,
  ) {}

  private readNumber(
    key: string,
    fallback: number,
    bounds: { min: number; max: number; integer?: boolean },
  ): number {
    const raw = this.settings.get(key);
    if (raw === undefined || raw.trim() === '') return fallback;
    const value = Number(raw);
    if (
      !Number.isFinite(value) ||
      (bounds.integer && !Number.isInteger(value)) ||
      value < bounds.min ||
      value > bounds.max
    ) {
      this.logger.warn(`${key} 配置非法（${raw}），已回退默认 ${fallback}`);
      return fallback;
    }
    return value;
  }

  private readText(key: string, fallback: string | null, maxLength: number): string | null {
    const raw = this.settings.get(key);
    if (raw === undefined) return fallback;
    const value = raw.trim();
    if (value === '') return fallback;
    if (value.length > maxLength) {
      this.logger.warn(
        `${key} 配置超长（${value.length} > ${maxLength}），已回退默认 ${fallback ?? '空'}`,
      );
      return fallback;
    }
    return value;
  }

  /** 当前调度配置（平台参数 → 换季草稿调度；非法值回退默认并告警） */
  seasonConfig(): SeasonScheduleConfig {
    return {
      enabled: this.settings.get('RETAIL_SEASON_CRON_ENABLED') !== 'false',
      intervalDays: this.readNumber(
        'RETAIL_SEASON_INTERVAL_DAYS',
        RETAIL_SEASON_DEFAULT_INTERVAL_DAYS,
        { min: 1, max: 365, integer: true },
      ),
      category: this.readText('RETAIL_SEASON_CATEGORY', null, 50),
      size: this.readText('RETAIL_SEASON_SIZE', null, 20),
      messageTemplate:
        this.readText('RETAIL_SEASON_MESSAGE_TEMPLATE', DEFAULT_SEASON_TEMPLATE, 500) ??
        DEFAULT_SEASON_TEMPLATE,
      schedule: {
        expression: RETAIL_SEASON_CRON_EXPRESSION,
        runTime: RETAIL_SEASON_RUN_LABEL,
        timeZone: RETAIL_SEASON_TIMEZONE,
      },
    };
  }

  @Cron(RETAIL_SEASON_CRON_EXPRESSION, { timeZone: RETAIL_SEASON_TIMEZONE })
  async runScheduledSeason(asOfInput?: Date): Promise<SeasonScheduleRunResult | null> {
    if (this.running) {
      this.logger.warn('上一轮换季草稿扫描仍在执行，本轮跳过');
      return null;
    }
    const config = this.seasonConfig();
    if (!config.enabled) return null;

    const asOf = asOfInput ?? new Date();
    if (Number.isNaN(asOf.getTime())) {
      this.logger.warn('换季草稿调度 asOf 时间非法，本轮跳过');
      return null;
    }
    const season = seasonLabelFor(asOf);
    const scheduleKey = seasonScheduleKeyFor(asOf, season);

    this.running = true;
    try {
      const last = await this.outreachTaskService.latestScheduledCampaign();
      if (last && asOf.getTime() - last.createdAt.getTime() < config.intervalDays * DAY_MS) {
        this.logger.log(
          `[retail-season] 距上次定时换季草稿不足 ${config.intervalDays} 天（上次 ${last.createdAt.toISOString()}），本轮跳过`,
        );
        return {
          asOf: asOf.toISOString(),
          season,
          scheduleKey,
          campaignId: null,
          created: 0,
          skippedNoAssignee: 0,
          skippedExisting: false,
          skippedInterval: true,
        };
      }

      const result = await this.outreachTaskService.createSeasonCampaign(
        null,
        {
          name: `${season}换季经营草稿`,
          season,
          category: config.category ?? undefined,
          size: config.size ?? undefined,
          messageTemplate: config.messageTemplate,
        },
        { trigger: 'SCHEDULER', scheduleKey },
      );
      this.logger.log(
        `[retail-season] 定时扫描完成 season=${season} campaign=${result.campaign?.id ?? 'none'} created=${result.created} existing=${result.skippedExisting} noAssignee=${result.skippedNoAssignee}`,
      );
      return {
        asOf: asOf.toISOString(),
        season,
        scheduleKey,
        campaignId: result.campaign?.id ?? null,
        created: result.created,
        skippedNoAssignee: result.skippedNoAssignee,
        skippedExisting: result.skippedExisting,
        skippedInterval: false,
      };
    } catch (err) {
      this.logger.error(
        `[retail-season] 定时扫描失败: ${err instanceof Error ? err.message : err}`,
      );
      return null;
    } finally {
      this.running = false;
    }
  }
}
