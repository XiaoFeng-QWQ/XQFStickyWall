<script setup lang="ts">
/**
 * 异步提交按钮：提交中自动禁用、转圈、换文案。
 *
 * 用法：
 *   <AsyncButton class="auth__submit" type="submit" :busy="busy" loading-text="正在进来…">进来</AsyncButton>
 *
 * 注意：`class` 会合并到根 `<button>` 上（所以 `btn--accent`、`auth__submit` 这些照常写）。
 */
withDefaults(
  defineProps<{
    busy?: boolean
    /** 提交中的文案，默认「处理中…」 */
    loadingText?: string
    disabled?: boolean
    type?: 'button' | 'submit' | 'reset'
  }>(),
  { busy: false, loadingText: '处理中…', disabled: false, type: 'button' },
)
</script>

<template>
  <button
    :type="type"
    class="btn"
    :class="{ 'is-busy': busy }"
    :disabled="busy || disabled"
    :aria-busy="busy ? 'true' : 'false'"
  >
    <span v-if="busy" class="spinner" aria-hidden="true" />
    <span v-if="busy">{{ loadingText }}</span>
    <slot v-else />
  </button>
</template>
