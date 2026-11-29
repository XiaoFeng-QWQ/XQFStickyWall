<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    title?: string
    message?: string
    confirmText?: string
    cancelText?: string
    danger?: boolean
    /** 确认操作进行中：按钮禁用 + 转圈，遮罩 / Esc 不再关闭 */
    busy?: boolean
    busyText?: string
  }>(),
  { title: '确认操作', message: '', confirmText: '确定', cancelText: '取消', danger: false, busy: false, busyText: '' },
)

const emit = defineEmits<{ confirm: []; cancel: [] }>()
const confirmRef = ref<HTMLButtonElement | null>(null)

watch(
  () => props.open,
  (open) => {
    document.body.style.overflow = open ? 'hidden' : ''
    if (open) requestAnimationFrame(() => confirmRef.value?.focus())
  },
)

function onKey(e: KeyboardEvent) {
  if (!props.open) return
  if (e.key === 'Escape') {
    e.preventDefault()
    if (!props.busy) emit('cancel')
  } else if (e.key === 'Enter' && document.activeElement === confirmRef.value) {
    e.preventDefault()
    if (!props.busy) emit('confirm')
  }
}

function onMaskClick() {
  if (!props.busy) emit('cancel')
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.body.style.overflow = ''
})
</script>

<template>
  <Teleport to="body">
    <Transition name="pop">
      <div v-if="open" class="mask" @click.self="onMaskClick">
        <div class="dialog card" role="dialog" aria-modal="true" :aria-label="title">
          <h2 class="dialog__title">{{ title }}</h2>
          <p v-if="message" class="dialog__msg">{{ message }}</p>
          <div class="dialog__actions">
            <button class="btn" type="button" :disabled="busy" @click="emit('cancel')">{{ cancelText }}</button>
            <button
              ref="confirmRef"
              class="btn"
              :class="[danger ? 'btn--danger' : 'btn--accent', { 'is-busy': busy }]"
              type="button"
              :disabled="busy"
              :aria-busy="busy"
              @click="emit('confirm')"
            >
              <span v-if="busy" class="spinner spinner--sm" aria-hidden="true" />
              {{ busy ? (busyText || confirmText) : confirmText }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.mask {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgba(63, 58, 51, 0.34);
  backdrop-filter: blur(1.5px);
}
.dialog {
  width: min(420px, 100%);
  display: grid;
  gap: 12px;
  transform: rotate(-0.4deg);
}
.dialog__title { font-size: 24px; }
.dialog__msg { font-size: 14px; color: var(--ink-light); }
.dialog__actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 6px; }

.pop-enter-active { transition: opacity 0.16s ease; }
.pop-leave-active { transition: opacity 0.16s ease; }
.pop-enter-from, .pop-leave-to { opacity: 0; }
.pop-enter-active .dialog { transition: transform 0.24s var(--bounce); }
.pop-enter-from .dialog { transform: translateY(10px) rotate(-0.4deg) scale(0.97); }
.pop-leave-active .dialog { transition: transform 0.16s ease; }
.pop-leave-to .dialog { transform: translateY(8px) rotate(-0.4deg) scale(0.97); }
</style>
