<script setup lang="ts">
import type { RecipeEditor } from '../../services/recipe-state';
import { recipeCategories } from '../../services/recipe-state';
defineProps<{ value: RecipeEditor; busy: boolean; entry: string; generateText: string; importText: string }>();
const emit = defineEmits<{save: []; discard: []; photo: []; removePhoto: [id: string]; preview: [url: string]; entry: [value: 'manual' | 'generate' | 'import']; generateText: [text: string]; importText: [text: string]; generate: []; import: []}>();
function inputValue(event: Event) { return (event as unknown as {detail: {value: string}}).detail.value; }
</script>
<template>
  <view class="rc-mode"><button v-for="item in [{id:'manual',label:'手动填写'},{id:'generate',label:'AI 帮忙写'},{id:'import',label:'截图 / 文字'}]" :key="item.id" :class="{active:entry===item.id}" :disabled="busy" @tap="emit('entry',item.id as 'manual'|'generate'|'import')">{{item.label}}</button></view>
  <template v-if="entry==='generate'"><text class="rc-label">想记哪道菜</text><textarea class="rc-field" :value="generateText" maxlength="2000" :disabled="busy" placeholder="例如：酸甜口的鸡肉" @input="emit('generateText',inputValue($event))"/><button class="rc-secondary rc-wide" :disabled="busy" @tap="emit('generate')">帮我整理做法</button></template>
  <template v-if="entry==='import'"><text class="rc-label">菜谱截图</text><button class="rc-upload" :disabled="busy" @tap="emit('photo')">＋ 选择截图或拍照</button><text class="rc-label">或粘贴菜谱文字</text><textarea class="rc-field" :value="importText" maxlength="8000" :disabled="busy" placeholder="粘贴看到的食材、调料和做法" @input="emit('importText',inputValue($event))"/><button class="rc-secondary rc-wide" :disabled="busy" @tap="emit('import')">整理成菜谱草稿</button></template>
  <view class="rc-editor-form">
    <text class="rc-label">菜名 *</text><input v-model="value.name" class="rc-field" maxlength="120" :disabled="busy" placeholder="这道菜叫什么"/>
    <text class="rc-label">分类</text><picker :range="recipeCategories" :value="Math.max(0,recipeCategories.indexOf(value.category))" :disabled="busy" @change="value.category=recipeCategories[Number($event.detail.value)]"><view class="rc-field rc-row rc-between"><text>{{value.category}}</text><text>⌄</text></view></picker>
    <text class="rc-label">食材</text><textarea v-model="value.ingredientsText" class="rc-field" maxlength="10000" :disabled="busy" placeholder="填写名称，用顿号或换行分隔"/>
    <text class="rc-label">调料</text><textarea v-model="value.seasoningsText" class="rc-field" maxlength="10000" :disabled="busy" placeholder="填写名称即可"/>
    <text class="rc-label">做法</text><textarea v-model="value.stepsText" class="rc-field rc-steps-input" maxlength="20000" :disabled="busy" placeholder="每行写一个步骤"/>
    <text class="rc-label">{{entry==='import'?'参考截图':'菜品照片'}}（可选）</text>
    <view class="rc-images"><view v-for="image in value.images" :key="image.id" class="rc-image-tile"><image :src="image.url" mode="aspectFill" @tap="emit('preview',image.url)"/><button class="rc-remove-photo" :disabled="busy" aria-label="移除照片" @tap.stop="emit('removePhoto',image.id)">×</button></view><button v-if="value.images.length<9" class="rc-add-photo" :disabled="busy" @tap="emit('photo')">＋<text>添加图片</text></button></view>
    <button class="rc-primary rc-wide" :disabled="busy" @tap="emit('save')">{{busy?'正在处理…':'保存到我们家的菜谱'}}</button>
    <button class="rc-danger rc-wide" :disabled="busy" @tap="emit('discard')">放弃这份草稿</button>
  </view>
</template>
