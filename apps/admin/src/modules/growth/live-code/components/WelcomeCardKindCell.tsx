import { Tag } from 'antd';
import { WELCOME_CARD_KIND_META } from '@myself/shared';

/**
 * 活码列表「欢迎卡型」列单元格：
 * 显式 welcomeCard（含 NONE）→ 按 META 显示卡型标签；
 * 未配置 → 沿用行为注记（绑了券策略 = 「券卡·沿用」，否则「纯文本·沿用」）。
 */
export function WelcomeCardKindCell({
  card,
  strategy,
}: {
  card?: { kind: string; productId?: string | null; title?: string | null } | null;
  strategy?: {
    name: string;
    couponTemplate?: { name: string; product?: { name: string } | null } | null;
  } | null;
}) {
  const kind = card?.kind;
  if (kind === 'COUPON' || kind === 'PRODUCT' || kind === 'NONE') {
    return (
      <Tag color={kind === 'COUPON' ? 'gold' : kind === 'PRODUCT' ? 'blue' : 'default'}>
        {WELCOME_CARD_KIND_META[kind].label}
      </Tag>
    );
  }
  return strategy ? (
    <Tag color="gold" title={strategy.name}>
      券卡·沿用
    </Tag>
  ) : (
    <Tag>纯文本·沿用</Tag>
  );
}
