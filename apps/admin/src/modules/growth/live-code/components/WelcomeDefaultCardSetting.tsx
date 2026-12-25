import { useEffect, useState } from 'react';
import { Alert, App as AntApp, Button, Card } from 'antd';
import type { WelcomeCardConfig } from '@myself/shared';
import { getTrpcClient } from '../../../../shared/trpc/trpcClient';
import { WelcomeCardValueInput } from './WelcomeCardValueInput';

/**
 * 全局默认欢迎语设置卡（挂在活码列表页顶部）：
 * 直加（无活码归因的加好友，如扫企微个人名片）时的卡型兜底。
 * 未配置 = 沿用现状（直加不发卡）；显式配置（含 NONE）才覆盖。
 * 落点 SystemSetting WELCOME_DEFAULT_CARD（代码私有 key，不走平台参数页）。
 * 券卡注意：券发放策略唯一来源是活码绑定的欢迎福利策略，
 * 直加显式 COUPON 无券源 → 发放侧降级纯文本（组件内提示运营）。
 */
export function WelcomeDefaultCardSetting() {
  const { message } = AntApp.useApp();
  const [card, setCard] = useState<WelcomeCardConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // 挂载读取一次；读写走代码私有端点，与活码 CRUD 解耦
  useEffect(() => {
    getTrpcClient()
      .liveCode.getWelcomeDefault.query()
      .then((res: { card: WelcomeCardConfig | null }) => setCard(res.card ?? null))
      .catch(() => message.error('全局默认欢迎语读取失败'))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSave() {
    if (card?.kind === 'PRODUCT' && !card.productId) {
      message.error('商品卡必须选择商品');
      return;
    }
    setSaving(true);
    try {
      await getTrpcClient().liveCode.saveWelcomeDefault.mutate({ card });
      message.success('已保存，新加好友实时生效');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ padding: '24px 24px 0' }}>
      <Card title="全局默认欢迎语" size="small" loading={loading}>
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="适用于无活码归因的直加客户（如扫企微个人名片）。未配置时不发卡；显式选择（含「纯文本」）即全局兜底。"
        />
        {card?.kind === 'COUPON' && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 12 }}
            message="券发放依赖活码绑定的福利策略，直加暂无券源：直加场景券卡将降级纯文本"
          />
        )}
        <WelcomeCardValueInput
          value={card}
          onChange={setCard}
          unsetPlaceholder="未配置（直加不发卡）"
          disabled={loading}
        />
        <Button type="primary" style={{ marginTop: 12 }} loading={saving} onClick={handleSave}>
          保存
        </Button>
      </Card>
    </div>
  );
}
