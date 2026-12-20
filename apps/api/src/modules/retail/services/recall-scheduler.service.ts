import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SettingsService } from '../../settings/settings.service';
import {
  OutreachTaskService,
  RECALL_DEFAULT_COOLDOWN_DAYS,
  RECALL_DEFAULT_CYCLE_DAYS,
  RECALL_DEFAULT_MULTIPLIER,
} from './outreach-task.service';

/** 每日 06:00（Asia/Shanghai）定时扫描沉默召回，只建待员工确认的草稿任务 */
export const RETAIL_RECALL_CRON_EXPRESSION = '0 6 * * *';
export const RETAIL_RECALL_TIMEZONE = 'Asia/Shanghai';
export const RETAIL_RECALL_RUN_LABEL = '每日 06:00';

export interface RecallScheduleConfig {
  enabled: boolean;
  defaultCycleDays: number;
  multiplier: number;
  cooldownDays: number;
  schedule: {
    expression: string;
    runTime: string;
    timeZone: string;
  };
}

/**
 * 服装线 M5 沉默召回定时调度：
 * - 固定每日 06:00（Asia/Shanghai）触发，口径与看板/平台参数一致；
 * - 调用 OutreachTaskService.generateRecallTasks 同一 service，只生成草稿任务，
 *   不调用任何消息发送通道，员工本人确认后才算完成；
 * - 重入保护 + dedupeKey/冷却频控保证幂等低打扰；
 * - 带 @Cron 的服务只在 RetailModule providers 声明一次。
 */
@Injectable()
export class RecallSchedulerService {
  private readonly logger = new Logger(RecallSchedulerService.name);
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

  /** 当前调度配置（平台参数 → 沉默召回调度；非法值回退默认并告警） */
  recallConfig(): RecallScheduleConfig {
    return {
      enabled: this.settings.get('RETAIL_RECALL_CRON_ENABLED') !== 'false',
      defaultCycleDays: this.readNumber(
        'RETAIL_RECALL_DEFAULT_CYCLE_DAYS',
        RECALL_DEFAULT_CYCLE_DAYS,
        { min: 1, max: 365, integer: true },
      ),
      multiplier: this.readNumber('RETAIL_RECALL_MULTIPLIER', RECALL_DEFAULT_MULTIPLIER, {
        min: 1,
        max: 5,
      }),
      cooldownDays: this.readNumber('RETAIL_RECALL_COOLDOWN_DAYS', RECALL_DEFAULT_COOLDOWN_DAYS, {
        min: 0,
        max: 365,
        integer: true,
      }),
      schedule: {
        expression: RETAIL_RECALL_CRON_EXPRESSION,
        runTime: RETAIL_RECALL_RUN_LABEL,
        timeZone: RETAIL_RECALL_TIMEZONE,
      },
    };
  }

  @Cron(RETAIL_RECALL_CRON_EXPRESSION, { timeZone: RETAIL_RECALL_TIMEZONE })
  async runScheduledRecall() {
    if (this.running) {
      this.logger.warn('上一轮沉默召回扫描仍在执行，本轮跳过');
      return null;
    }
    const config = this.recallConfig();
    if (!config.enabled) return null;

    this.running = true;
    try {
      const result = await this.outreachTaskService.generateRecallTasks({
        defaultCycleDays: config.defaultCycleDays,
        multiplier: config.multiplier,
        cooldownDays: config.cooldownDays,
        trigger: 'SCHEDULER',
      });
      this.logger.log(
        `[retail-recall] 定时扫描完成 customers=${result.scannedCustomers} created=${result.created} active=${result.skippedActiveRecall} cooldown=${result.skippedCooldown} notDue=${result.skippedNotDue} noAssignee=${result.skippedNoAssignee}`,
      );
      return result;
    } catch (err) {
      this.logger.error(
        `[retail-recall] 定时扫描失败: ${err instanceof Error ? err.message : err}`,
      );
      return null;
    } finally {
      this.running = false;
    }
  }
}
