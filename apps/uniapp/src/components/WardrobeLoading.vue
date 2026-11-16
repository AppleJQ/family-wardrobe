<script setup lang="ts">
defineProps<{ title: string; message?: string; skeleton?: boolean }>();
</script>
<template>
  <view class="wardrobe-loading" role="status" aria-live="polite">
    <view class="wardrobe-loading-status">
      <view class="wardrobe-loading-spinner" aria-hidden="true"></view>
      <view class="wardrobe-loading-copy">
        <text class="wardrobe-loading-title">{{ title }}</text>
        <text v-if="message" class="wardrobe-loading-message">{{ message }}</text>
      </view>
    </view>
    <view v-if="skeleton" class="wardrobe-skeleton" aria-hidden="true">
      <view v-for="item in 4" :key="item" class="wardrobe-skeleton-card">
        <view class="wardrobe-skeleton-photo"></view>
        <view class="wardrobe-skeleton-name"></view>
      </view>
    </view>
  </view>
</template>
<style scoped>
.wardrobe-loading { padding: 16rpx 0 24rpx; }
.wardrobe-loading-status { display: flex; align-items: center; gap: 18rpx; padding: 24rpx; border-radius: 18rpx; background: #edf1e7; }
.wardrobe-loading-spinner { flex: none; width: 34rpx; height: 34rpx; border: 4rpx solid #d5dfce; border-top-color: #456b53; border-radius: 50%; animation: wardrobe-spin .85s linear infinite; }
.wardrobe-loading-copy { display: flex; flex-direction: column; gap: 8rpx; }
.wardrobe-loading-title { color: #456b53; font-size: 26rpx; font-weight: 600; line-height: 1.5; }
.wardrobe-loading-message { color: #7b8178; font-size: 23rpx; line-height: 1.5; }
.wardrobe-skeleton { display: flex; flex-wrap: wrap; gap: 26rpx 24rpx; margin-top: 24rpx; }
.wardrobe-skeleton-card { width: calc((100% - 24rpx) / 2); min-width: 0; }
.wardrobe-skeleton-photo { height: 370rpx; border-radius: 24rpx; background: #ebece4; animation: wardrobe-pulse 1.4s ease-in-out infinite; }
.wardrobe-skeleton-name { width: 72%; height: 24rpx; margin-top: 16rpx; border-radius: 8rpx; background: #e4e8dd; }
@keyframes wardrobe-spin { to { transform: rotate(360deg); } }
@keyframes wardrobe-pulse { 50% { opacity: .45; } }
@media (prefers-reduced-motion: reduce) { .wardrobe-loading-spinner, .wardrobe-skeleton-photo { animation: none; } }
</style>
