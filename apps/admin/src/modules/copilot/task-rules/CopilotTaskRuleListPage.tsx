import { useState } from 'react';
import {
  App as AntApp,
  Button,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useInvalidate } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { getTrpcClient } from '../../../shared/trpc/trpcClient';
import { COPILOT_TASK_TYPE_META } from '@myself/shared';

/**
 * 跟进任务规则登记表（反哺 item 25，2026-12）。
 * 范围红线：只做既有规则行的启停与参数编辑（enabled/delayMinutes/titleTemplate/assignTo），
 * 不做增删规则行、不做规则逻辑编辑器——事件白名单与处理逻辑恒在代码（shared 单源）。
 * 列可空 = 回落代码默认（保存时清空字段即恢复出厂）。
 */

interface CopilotTaskRuleRecord {
  id: string; // '' = 登记行缺失（shared 定义补齐展示；不可编辑）
  eventType: string;
  name: string;
  action: 'CREATE' | 'CLOSE';
  actionLabel: string;
  taskType: string | null;
  closeTaskTypes: string[] | null;
  assignTo: string;
  assignToLabel: string;
  enabled: boolean;
  delayMinutes: number | null;
  defaultDelayMinutes: number;
  titleTemplate: string | null;
  defaultTitleTemplate: string;
  description: string | null;
  updatedAt: string;
  [key: string]: unknown;
}

const ASSIGN_TO_OPTIONS = [{ value: 'CONTACT_OWNER', label: '客户归属销售' }];

const fmtDelay = (record: CopilotTaskRuleRecord) => {
  const minutes = record.delayMinutes ?? record.defaultDelayMinutes;
  if (minutes === 0) return '立即';
  if (minutes % 1440 === 0) return `${minutes / 1440} 天`;
  return `${minutes} 分钟`;
};

export function CopilotTaskRuleListPage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [editing, setEditing] = useState<CopilotTaskRuleRecord | null>(null);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);

  const refresh = () => invalidate({ resource: 'copilotTaskRule', invalidates: ['list'] });

  async function save(id: string, data: Record<string, unknown>, tip: string): Promise<boolean> {
    try {
      setSaving(true);
      await getTrpcClient().copilotTaskRule.update.mutate({ id, data });
      message.success(tip);
      refresh();
      return true;
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(record: CopilotTaskRuleRecord, enabled: boolean) {
    await save(record.id, { enabled }, enabled ? '规则已启用' : '规则已停用');
  }

  function openConfig(record: CopilotTaskRuleRecord) {
    setEditing(record);
    // Form 常驻连接（Modal forceRender，无 destroyOnClose）：先 reset 清掉上次编辑残留再回填；
    // 若在 Modal 内容挂载前 setFieldsValue（destroyOnClose 模式），值会静默丢失
    form.resetFields();
    form.setFieldsValue({
      delayMinutes: record.delayMinutes ?? undefined,
      titleTemplate: record.titleTemplate ?? undefined,
      assignTo: record.assignTo,
    });
  }

  async function handleConfigSave() {
    if (!editing) return;
    const values = await form.validateFields();
    // 空值落 null = 回落代码默认（清空字段即恢复出厂）
    const ok = await save(
      editing.id,
      {
        delayMinutes: values.delayMinutes ?? null,
        titleTemplate: values.titleTemplate?.trim() || null,
        assignTo: values.assignTo ?? null,
      },
      '规则配置已保存（下一条事件即时生效）',
    );
    // 保存失败（校验拒绝等）保留 Modal 让运营修正，不静默丢弃输入
    if (ok) setEditing(null);
  }

  const columns: ColumnType<CopilotTaskRuleRecord>[] = [
    {
      title: '规则',
      dataIndex: 'name',
      key: 'name',
      width: 220,
      ellipsis: true,
      render: (v: string, record) => (
        <Space size={4} direction="vertical">
          <Typography.Text strong>{v}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {record.description}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: '事件',
      dataIndex: 'eventType',
      key: 'eventType',
      width: 190,
      render: (v: string) => <Typography.Text code>{v}</Typography.Text>,
    },
    {
      title: '动作',
      key: 'action',
      width: 170,
      render: (_, record) => (
        <Space size={4}>
          <Tag color={record.action === 'CREATE' ? 'blue' : 'orange'}>{record.actionLabel}</Tag>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {record.action === 'CREATE'
              ? (COPILOT_TASK_TYPE_META[record.taskType ?? '']?.label ?? record.taskType)
              : (record.closeTaskTypes ?? [])
                  .map((t) => COPILOT_TASK_TYPE_META[t]?.label ?? t)
                  .join(' / ')}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: '延迟',
      key: 'delay',
      width: 90,
      render: (_, record) => {
        const overridden = record.delayMinutes != null;
        return (
          <Tag color={overridden ? 'geekblue' : 'default'}>
            {fmtDelay(record)}
            {overridden ? '（自定义）' : ''}
          </Tag>
        );
      },
    },
    {
      title: '标题模板',
      key: 'titleTemplate',
      width: 200,
      ellipsis: true,
      render: (_, record) => (
        <Typography.Text type={record.titleTemplate ? undefined : 'secondary'}>
          {record.titleTemplate ?? record.defaultTitleTemplate}
        </Typography.Text>
      ),
    },
    {
      title: '派给',
      dataIndex: 'assignToLabel',
      key: 'assignTo',
      width: 110,
    },
    {
      title: '启用',
      dataIndex: 'enabled',
      key: 'enabled',
      width: 80,
      render: (_: boolean, record) => (
        <PermissionGuard permission="copilottaskrule:update">
          <Switch
            checked={record.enabled}
            disabled={!record.id || saving}
            onChange={(checked) => handleToggle(record, checked)}
          />
        </PermissionGuard>
      ),
    },
  ];

  return (
    <>
      <StandardListPage<CopilotTaskRuleRecord>
        resource="copilotTaskRule"
        title="任务规则"
        columns={columns}
        meta={{ method: 'getMany' }}
        hideCreateButton
        permissions={{ create: 'copilottaskrule:update' }}
        renderRowActions={(record) => (
          <PermissionGuard permission="copilottaskrule:update">
            <Button
              type="link"
              size="small"
              disabled={!record.id}
              onClick={() => openConfig(record)}
            >
              配置
            </Button>
          </PermissionGuard>
        )}
      />
      <Modal
        title={`规则配置：${editing?.name ?? ''}`}
        open={editing !== null}
        onOk={handleConfigSave}
        onCancel={() => setEditing(null)}
        confirmLoading={saving}
        okText="保存"
        cancelText="取消"
        width={560}
        forceRender
      >
        <Descriptions
          size="small"
          column={1}
          style={{ marginBottom: 16 }}
          items={[
            {
              key: 'event',
              label: '事件键',
              children: <Typography.Text code>{editing?.eventType}</Typography.Text>,
            },
            {
              key: 'action',
              label: '动作',
              children: `${editing?.actionLabel ?? ''}（逻辑在代码，不可改）`,
            },
            {
              key: 'default',
              label: '代码默认',
              children: editing ? `延迟 ${fmtDelay(editing)}；${editing.defaultTitleTemplate}` : '',
            },
          ]}
        />
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item
            name="delayMinutes"
            label="延迟分钟（留空 = 回落代码默认）"
            extra="0 = 事件发生即建任务；上限 90 天（129600 分钟）"
          >
            <InputNumber
              min={0}
              max={129600}
              style={{ width: '100%' }}
              placeholder={`默认 ${editing?.defaultDelayMinutes ?? 0} 分钟`}
            />
          </Form.Item>
          <Form.Item
            name="titleTemplate"
            label="标题模板（留空 = 回落代码默认）"
            extra="支持 {'{{var}}'} 变量（如 {'{{productName}}'} {'{{customerName}}'} {'{{orderNo}}'}），空段自动清理"
          >
            <Input.TextArea rows={2} placeholder={editing?.defaultTitleTemplate} />
          </Form.Item>
          <Form.Item name="assignTo" label="派给谁">
            <Select options={ASSIGN_TO_OPTIONS} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
