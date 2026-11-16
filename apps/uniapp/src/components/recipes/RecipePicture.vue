<script setup lang="ts">
defineProps<{url?: string; category?: string; large?: boolean}>();
</script>
<template><view class="rc-picture" :class="{'rc-picture-large':large}"><image v-if="url" :src="url" mode="aspectFill"/><view v-else class="rc-no-photo"><text>{{category==='汤羹'?'汤':category==='主食'?'饭':'菜'}}</text></view></view></template>
