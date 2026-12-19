import { useState } from 'react';
import { App as AntApp, Button, Card, Input, Segmented, Space, Typography } from 'antd';
import { useNavigate } from 'react-router-dom';
import { setStaffToken, staffRequest } from '../api';

/**
 * 员工端登录（D2 兜底）：
 * - 首次：管理员给的邀请码 + 本人微信绑定标识 → redeem 后获得员工令牌
 * - 已绑定：微信标识直接登录
 * 当前尚未有独立小程序 appId，本地/走查阶段以「微信标识（devOpenid）」代替 wx.login code；
 * 配置 WX_APP_ID/WX_APP_SECRET 后由后端走 code2Session，前端需在小程序容器中取 code。
 */
export function StaffLoginPage() {
  const { message } = AntApp.useApp();
  const navigate = useNavigate();
  const [mode, setMode] = useState<'bind' | 'login'>('bind');
  const [code, setCode] = useState('');
  const [devOpenid, setDevOpenid] = useState(localStorage.getItem('staffDevOpenid') ?? '');
  const [loading, setLoading] = useState(false);

  async function submit() {
    if (!devOpenid.trim()) return message.warning('请输入微信绑定标识（devOpenid）');
    if (mode === 'bind' && !code.trim()) return message.warning('请输入邀请码');
    setLoading(true);
    try {
      const res =
        mode === 'bind'
          ? await staffRequest<{ token: string }>('/invite/redeem', {
              method: 'POST',
              body: { code: code.trim(), devOpenid: devOpenid.trim() },
            })
          : await staffRequest<{ token: string }>('/login', {
              method: 'POST',
              body: { devOpenid: devOpenid.trim() },
            });
      setStaffToken(res.token);
      localStorage.setItem('staffDevOpenid', devOpenid.trim());
      message.success(mode === 'bind' ? '绑定成功' : '登录成功');
      navigate('/staff', { replace: true });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '登录失败');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#f5f5f5',
        padding: 16,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Card style={{ width: '100%', maxWidth: 420 }}>
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Typography.Title level={4} style={{ margin: 0, textAlign: 'center' }}>
            门店员工端
          </Typography.Title>
          <Segmented
            block
            value={mode}
            onChange={(v) => setMode(v as 'bind' | 'login')}
            options={[
              { label: '首次绑定（邀请码）', value: 'bind' },
              { label: '已绑定登录', value: 'login' },
            ]}
          />
          {mode === 'bind' && (
            <Input
              size="large"
              placeholder="邀请码（管理员生成）"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              maxLength={16}
            />
          )}
          <Input
            size="large"
            placeholder="微信绑定标识（本地开发 devOpenid）"
            value={devOpenid}
            onChange={(e) => setDevOpenid(e.target.value)}
          />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            正式环境配置小程序 AppID/Secret 后，员工在微信内打开员工端将自动用本人微信身份绑定；
            当前未配置时仅本地开发可用 devOpenid 作为绑定标识。每个微信只能绑定一名员工。
          </Typography.Text>
          <Button type="primary" size="large" block loading={loading} onClick={() => void submit()}>
            {mode === 'bind' ? '绑定并登录' : '登录'}
          </Button>
          <Typography.Text type="secondary" style={{ fontSize: 12, textAlign: 'center' }}>
            管理后台入口：<a href="/login">/login</a>
          </Typography.Text>
        </Space>
      </Card>
    </div>
  );
}
