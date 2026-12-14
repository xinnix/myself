<script setup lang="ts">
import type { MallProduct } from '@/api/mall'
import { onLoad } from '@dcloudio/uni-app'
import { computed, ref } from 'vue'
import { cartApi } from '@/api/cart'
import { formatPrice, productApi } from '@/api/mall'
import { serviceDeskApi } from '@/api/serviceDesk'

definePage({
  style: {
    navigationStyle: 'custom',
    backgroundColor: '#FBF7F4',
  },
})

const product = ref<MallProduct | null>(null)
const loading = ref(true)
// 失败终态：区分「不存在或已下架」（后端明确 404）与「加载失败，点击重试」（网络/其他错误）
const errorMsg = ref('商品不存在或已下架')
const retryable = ref(false)
const currentSlug = ref('')
const selectedColor = ref('')
const selectedSize = ref('')

const skus = computed(() => product.value?.skus ?? [])
const hasSkus = computed(() => skus.value.length > 0)
const colors = computed(() => [...new Set(skus.value.map((s) => s.color))])
const sizes = computed(() => {
  const pool = selectedColor.value
    ? skus.value.filter((s) => s.color === selectedColor.value)
    : skus.value
  return [...new Set(pool.map((s) => s.size))]
})
const selectedSku = computed(
  () =>
    skus.value.find((s) => s.color === selectedColor.value && s.size === selectedSize.value) ??
    null,
)
const effectivePrice = computed(() => selectedSku.value?.priceFen ?? product.value?.priceFen ?? 0)
const canBuy = computed(
  () => !hasSkus.value || (!!selectedSku.value && selectedSku.value.available),
)
const specHint = computed(() => {
  if (!hasSkus.value) return ''
  if (!selectedColor.value) return '请选择颜色'
  if (!selectedSize.value) return '请选择尺码'
  if (!selectedSku.value?.available) return '该规格暂时售罄'
  return ''
})

function pickColor(color: string) {
  selectedColor.value = color
  const pool = skus.value.filter((s) => s.color === color)
  if (!pool.some((s) => s.size === selectedSize.value)) selectedSize.value = ''
}

function pickSize(size: string) {
  selectedSize.value = size
}

function isSizeAvailable(color: string, size: string) {
  return skus.value.find((s) => s.color === color && s.size === size)?.available ?? false
}

async function loadProduct(slug: string) {
  loading.value = true
  try {
    const res = await productApi.getBySlug(slug)
    product.value = res.data
    // 单 SKU 商品自动带入，多规格需用户选择
    if (res.data.skus?.length === 1) {
      selectedColor.value = res.data.skus[0].color
      selectedSize.value = res.data.skus[0].size
    }
    // 行为埋点（best-effort，匿名可上报）：意图流「小程序抓意图」入口
    serviceDeskApi.track('behavior.product_viewed', { slug }).catch(() => undefined)
  } catch (error: any) {
    console.error('加载商品失败:', error)
    if (error?.statusCode === 401 || String(error?.message || '').includes('Unauthorized')) {
      errorMsg.value = '登录后即可查看商品'
      retryable.value = false
    } else if (error?.statusCode === 404) {
      errorMsg.value = '商品不存在或已下架'
      retryable.value = false
    } else {
      errorMsg.value = '商品加载失败，点击重试'
      retryable.value = true
    }
    uni.showToast({ title: '加载失败', icon: 'none' })
  } finally {
    loading.value = false
  }
}

function retryLoad() {
  if (retryable.value && currentSlug.value) loadProduct(currentSlug.value)
}

function goHome() {
  uni.reLaunch({ url: '/pages/index' })
}

onLoad((options: any) => {
  if (!options?.slug) {
    uni.showToast({ title: '参数缺失', icon: 'none' })
    return
  }
  currentSlug.value = options.slug
  loadProduct(options.slug)
})

/** 登录守卫：未登录跳登录页（登录后返回本页） */
function requireLogin(): boolean {
  if (!uni.getStorageSync('token')) {
    uni.navigateTo({ url: '/pages/login' })
    return false
  }
  return true
}

function buyNow() {
  if (!product.value || !requireLogin()) return
  if (!canBuy.value) {
    uni.showToast({ title: specHint.value || '该规格暂时售罄', icon: 'none' })
    return
  }
  const skuQuery = selectedSku.value ? `&skuId=${selectedSku.value.id}` : ''
  uni.navigateTo({
    url: `/pages/order/confirm/index?slug=${product.value.slug}${skuQuery}`,
  })
}

async function addToCart() {
  if (!product.value || !requireLogin()) return
  if (!canBuy.value) {
    uni.showToast({ title: specHint.value || '该规格暂时售罄', icon: 'none' })
    return
  }
  try {
    await cartApi.add({
      productId: product.value.id,
      skuId: selectedSku.value?.id,
    })
    uni.showToast({ title: '已加入购物车', icon: 'success' })
  } catch (error: any) {
    uni.showToast({ title: error?.message || '加入购物车失败', icon: 'none' })
  }
}
</script>

<template>
  <view class="page-root">
    <AppNavBar title="商品详情" />
    <view v-if="loading" class="py-20 text-center">
      <text class="text-sm text-on-surface-variant"> 加载中... </text>
    </view>

    <template v-else-if="product">
      <image
        class="h-560rpx w-full"
        :src="product.coverImage || '/static/logo-mark.png'"
        mode="aspectFill"
      />

      <view class="px-4 py-4">
        <view class="flex items-baseline gap-3">
          <text class="text-lg text-primary font-bold"> ¥{{ formatPrice(effectivePrice) }} </text>
          <text
            v-if="product.originalPriceFen"
            class="text-sm text-on-surface-variant line-through"
          >
            ¥{{ formatPrice(product.originalPriceFen) }}
          </text>
        </view>

        <text class="mt-2 block text-lg text-on-surface font-semibold">
          {{ product.name }}
        </text>
        <text v-if="product.shortDescription" class="mt-2 block text-sm text-on-surface-variant">
          {{ product.shortDescription }}
        </text>

        <view v-if="product.description" class="desc-card mt-4 rounded-xl p-4">
          <text class="block whitespace-pre-wrap text-sm text-on-surface leading-6">
            {{ product.description }}
          </text>
        </view>

        <!-- 服装款选色选码：未选齐/售罄时禁用购买 -->
        <view v-if="hasSkus" class="spec-card mt-4 rounded-xl p-4">
          <view class="spec-row">
            <text class="spec-label">颜色</text>
            <view class="spec-options">
              <view
                v-for="color in colors"
                :key="color"
                class="spec-chip"
                :class="{ active: selectedColor === color }"
                @tap="pickColor(color)"
              >
                <text class="spec-chip-text">{{ color }}</text>
              </view>
            </view>
          </view>
          <view v-if="selectedColor" class="spec-row mt-3">
            <text class="spec-label">尺码</text>
            <view class="spec-options">
              <view
                v-for="size in sizes"
                :key="size"
                class="spec-chip"
                :class="{
                  active: selectedSize === size,
                  disabled: !isSizeAvailable(selectedColor, size),
                }"
                @tap="isSizeAvailable(selectedColor, size) && pickSize(size)"
              >
                <text class="spec-chip-text">
                  {{ size }}{{ isSizeAvailable(selectedColor, size) ? '' : '（售罄）' }}
                </text>
              </view>
            </view>
          </view>
          <text v-if="specHint" class="mt-3 block text-xs text-on-surface-variant">
            {{ specHint }}
          </text>
        </view>
      </view>

      <!-- 底部购买栏：加购 + 立即购买（问AI 由常驻悬浮球承接，自动携带本页商品上下文） -->
      <view class="bottom-bar">
        <view class="cart-btn" :class="{ disabled: !canBuy }" @tap="addToCart">
          <text class="cart-btn-text"> 加入购物车 </text>
        </view>
        <view class="buy-btn" :class="{ disabled: !canBuy }" @tap="buyNow">
          <text class="buy-btn-text"> 立即购买 </text>
        </view>
      </view>
    </template>

    <view v-else class="py-20 text-center">
      <text class="block text-sm text-on-surface-variant" @tap="retryLoad">{{ errorMsg }}</text>
      <view class="home-cta" @tap="goHome">
        <text class="home-cta-text"> 回到首页 › </text>
      </view>
    </view>
  </view>
</template>

<style lang="scss" scoped>
.page-root {
  min-height: 100vh;
  padding-bottom: 140rpx;
  background-color: #fbf7f4;
}

.desc-card {
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(43, 34, 38, 0.08);
}

.spec-card {
  background: rgba(255, 255, 255, 0.95);
  border: 1rpx solid rgba(43, 34, 38, 0.08);
}

.spec-row {
  display: flex;
  align-items: flex-start;
  gap: 20rpx;
}

.spec-label {
  width: 72rpx;
  flex-shrink: 0;
  padding-top: 10rpx;
  font-size: 26rpx;
  font-weight: 600;
  color: #2b2226;
}

.spec-options {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
}

.spec-chip {
  padding: 10rpx 28rpx;
  border: 2rpx solid rgba(43, 34, 38, 0.14);
  border-radius: 999rpx;
  background: #ffffff;

  &.active {
    border-color: #c4737e;
    background: rgba(196, 115, 126, 0.1);
  }

  &.disabled {
    opacity: 0.4;
  }
}

.spec-chip-text {
  font-size: 26rpx;
  color: #2b2226;
}

.cart-btn.disabled,
.buy-btn.disabled {
  opacity: 0.45;
}

.bottom-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  display: flex;
  gap: 20rpx;
  padding: 20rpx 32rpx calc(20rpx + env(safe-area-inset-bottom));
  background: rgba(255, 255, 255, 0.98);
  border-top: 1rpx solid rgba(43, 34, 38, 0.08);
}

.cart-btn {
  height: 88rpx;
  flex: 1;
  background: transparent;
  border: 2rpx solid #c4737e;
  border-radius: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;

  &:active {
    transform: scale(0.98);
    opacity: 0.85;
  }
}

.cart-btn-text {
  font-size: 32rpx;
  font-weight: 700;
  color: #c4737e;
}

.buy-btn {
  height: 88rpx;
  flex: 1;
  background: #c4737e;
  border-radius: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 8rpx 32rpx rgba(196, 115, 126, 0.25);

  &:active {
    transform: scale(0.98);
  }
}

.buy-btn-text {
  font-size: 32rpx;
  font-weight: 700;
  color: #ffffff;
}

/* 失败终态：回到首页轻动作 */
.home-cta {
  display: inline-flex;
  align-items: center;
  margin-top: 32rpx;
  padding: 20rpx 56rpx;
  background: rgba(196, 115, 126, 0.1);
  border-radius: 999rpx;

  &:active {
    opacity: 0.6;
  }
}

.home-cta-text {
  font-size: 28rpx;
  font-weight: 600;
  color: #8e4553;
}
</style>
