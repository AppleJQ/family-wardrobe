<script setup lang="ts">
import { useNativeBack } from '../platform/use-native-back';
import { isWechat } from '../platform/runtime';
const props = defineProps<{ active: boolean; back: () => unknown | Promise<unknown> }>();
const { shown, beforeLeave, afterLeave, release } = useNativeBack(() => isWechat && props.active, () => props.back());
defineExpose({ release });
</script>
<template>
  <!-- #ifdef MP-WEIXIN -->
  <page-container :show="shown" :overlay="false" :duration="0" :z-index="0"
    custom-style="height:0;min-height:0;padding:0;background:transparent;pointer-events:none;"
    @beforeleave="beforeLeave" @afterleave="afterLeave" />
  <!-- #endif -->
</template>
