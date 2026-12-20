<script setup lang="ts">
import type { AdvisorView } from '@/api/advisor'
import type { MallOrder } from '@/api/mall'
import { onLoad } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { advisorApi } from '@/api/advisor'
import { formatPrice, mallApi } from '@/api/mall'
import AdvisorCell from '@/components/AdvisorCell.vue'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#FBF7F4',
  },
})

const orderNo = ref('')
const payStatus = ref<'success' | 'pending'>('pending')
const order = ref<MallOrder | null>(null)

// 支付即连接：支付成功后展示专属顾问（后端已把归属指向本次开单/收款店员）
const advisorView = ref<AdvisorView | null>(null)
const advisor = computed(() => advisorView.value?.advisor ?? null)

async function loadAdvisor() {
  try {
    const res = await advisorApi.get('MALL')
    advisorView.value = res.data ?? null
  } catch {
    // 顾问解析失败不影响支付结果页
    advisorView.value = null
  }
}

onLoad(async (options: any) => {
  orderNo.value = options?.orderNo || ''
  payStatus.value = options?.status === 'success' ? 'success' : 'pending'
  if (payStatus.value === 'success') void loadAdvisor()

  // 支付回调为异步入账，稍等后拉一次真实订单状态
  if (orderNo.value) {
    setTimeout(fetchOrder, 1500)
  }
})

async function fetchOrder() {
  try {
    const res = await mallApi.getOrder(orderNo.value)
    order.value = res.data
    if (res.data.status !== 'PENDING') {
      payStatus.value = 'success'
      if (!advisorView.value) void loadAdvisor()
    }
  } catch {
    // 状态查询失败不影响结果页展示
  }
}

function goOrders() {
  // order/list 是 tabBar 页：redirectTo/redirectTo 类 API 跳 tabBar 页会静默失败（真机 F.1 实测），必须 switchTab
  uni.switchTab({ url: '/pages/order/list' })
}

function goDetail() {
  uni.navigateTo({ url: `/pages/order/detail?orderNo=${orderNo.value}` })
}

function goHome() {
  uni.reLaunch({ url: '/pages/index' })
}
</script>

<template>
  <view class="page-root">
    <AppNavBar title="支付结果" />
    <view class="result-wrap">
      <view class="icon-circle" :class="payStatus === 'success' ? 'success' : 'pending'">
        <text class="icon-text">{{ payStatus === 'success' ? '✓' : '…' }}</text>
      </view>

      <text class="title">
        {{ payStatus === 'success' ? '支付成功' : '支付处理中' }}
      </text>
      <text class="subtitle">
        {{
          payStatus === 'success'
            ? '感谢购买，商品将尽快为你安排发货'
            : '支付结果确认中，可在订单列表查看最新状态'
        }}
      </text>

      <view v-if="order" class="amount-card mt-6 rounded-xl p-4">
        <view class="flex items-center justify-between">
          <text class="text-sm text-on-surface-variant"> 订单金额 </text>
          <text class="text-lg text-primary font-bold">
            ¥{{ formatPrice(order.totalAmountFen) }}
          </text>
        </view>
        <view class="mt-2 flex items-center justify-between">
          <text class="text-sm text-on-surface-variant"> 订单号 </text>
          <text class="text-sm text-on-surface">{{ order.orderNo }}</text>
        </view>
        <view class="detail-link mt-3 flex justify-center" @tap="goDetail">
          <text class="detail-link-text">查看订单详情 ›</text>
        </view>
      </view>

      <view v-if="payStatus === 'success' && advisor" class="advisor-card mt-4 rounded-xl p-4">
        <text class="advisor-heading">您的专属顾问</text>
        <text class="advisor-sub">一对一服务，有任何问题随时联系 TA</text>
        <view class="advisor-row">
          <image
            class="advisor-avatar"
            :src="advisor.avatar || '/static/default-avatar.png'"
            mode="aspectFill"
          />
          <view class="advisor-info">
            <text class="advisor-name">{{ advisor.name }}</text>
            <text v-if="advisor.title" class="advisor-title">{{ advisor.title }}</text>
          </view>
        </view>
        <AdvisorCell
          v-if="advisorView?.delivery"
          :delivery="advisorView.delivery"
          :employee-id="advisor.id"
          @fallback="() => {}"
        />
      </view>
    </view>

    <view class="btn-group">
      <view class="btn primary" @tap="goOrders">
        <text class="btn-text"> 查看订单 </text>
      </view>
      <view class="btn plain" @tap="goHome">
        <text class="btn-plain-text"> 回到首页 </text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  background-color: #fbf7f4;
}

.result-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 120rpx 60rpx 0;
}

.icon-circle {
  width: 140rpx;
  height: 140rpx;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;

  &.success {
    background: rgba(196, 115, 126, 0.12);
  }

  &.pending {
    background: rgba(154, 143, 146, 0.12);
  }
}

.icon-text {
  font-size: 72rpx;
  font-weight: 700;
  color: #c4737e;
}

.title {
  margin-top: 40rpx;
  font-size: 36rpx;
  font-weight: 600;
  color: #2b2226;
}

.subtitle {
  margin-top: 16rpx;
  font-size: 26rpx;
  color: #9a8f92;
  text-align: center;
}

.amount-card {
  width: 100%;
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(43, 34, 38, 0.08);
}

.detail-link-text {
  font-size: 26rpx;
  color: #8e4553;
  font-weight: 600;
}

.advisor-card {
  width: 100%;
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(43, 34, 38, 0.08);
  display: flex;
  flex-direction: column;
  gap: 12rpx;
}

.advisor-heading {
  font-size: 28rpx;
  font-weight: 700;
  color: #2b2226;
}

.advisor-sub {
  font-size: 24rpx;
  color: #9a8f92;
}

.advisor-row {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 20rpx;
  background: rgba(233, 208, 203, 0.25);
  border-radius: 16rpx;
}

.advisor-avatar {
  width: 88rpx;
  height: 88rpx;
  border-radius: 50%;
  flex-shrink: 0;
  background: rgba(233, 208, 203, 0.4);
}

.advisor-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  overflow: hidden;
}

.advisor-name {
  font-size: 28rpx;
  font-weight: 700;
  color: #2b2226;
}

.advisor-title {
  font-size: 22rpx;
  color: #9a8f92;
}

.btn-group {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  display: flex;
  gap: 24rpx;
  padding: 20rpx 32rpx calc(20rpx + env(safe-area-inset-bottom));
  background: rgba(255, 255, 255, 0.98);
  border-top: 1rpx solid rgba(43, 34, 38, 0.08);
}

.btn {
  flex: 1;
  height: 88rpx;
  border-radius: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;

  &.primary {
    background: #c4737e;
    box-shadow: 0 8rpx 32rpx rgba(196, 115, 126, 0.25);
  }

  &.plain {
    border: 2rpx solid rgba(43, 34, 38, 0.14);
  }
}

.btn-text {
  font-size: 28rpx;
  font-weight: 700;
  color: #ffffff;
}

.btn-plain-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #9a8f92;
}
</style>
