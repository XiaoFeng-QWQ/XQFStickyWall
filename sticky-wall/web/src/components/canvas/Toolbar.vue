<script setup lang="ts">
import { computed } from 'vue'
import { useCanvasStore } from '../../stores/canvas'
import { useAuthStore } from '../../stores/auth'

const store = useCanvasStore()
const auth = useAuthStore()
const emit = defineEmits(['open-members'])

/** 在当前视口左上角附近放一张新便签（世界坐标） */
function addNote() {
  const scale = store.camera.scale
  store.createNote(store.camera.x + 200 / scale, store.camera.y + 150 / scale)
}

/** 缩放按钮和滚轮/双指用同一套上下限 */
function zoomBy(delta: number) {
  store.camera.scale = Math.min(4, Math.max(0.2, store.camera.scale + delta))
}

const isGuest = computed(() => !auth.isLoggedIn)
const loginTo = computed(() => ({ path: '/login', query: { redirect: `/canvas/${store.canvasId}` } }))
</script>

<template>
  <div class="canvas-toolbar">
    <router-link v-if="isGuest" class="btn btn--accent" :to="loginTo">登录</router-link>
    <router-link v-else class="btn" to="/">← 返回</router-link>
    <span class="spacer" />

    <!-- 缩放：一个控件，不是三个按钮 -->
    <div class="tb-zoom" role="group" aria-label="缩放">
      <button class="tb-zoom__btn" aria-label="缩小" title="缩小" @click="zoomBy(-0.15)">−</button>
      <span class="tb-zoom__value">{{ Math.round(store.camera.scale * 100) }}%</span>
      <button class="tb-zoom__btn" aria-label="放大" title="放大" @click="zoomBy(0.15)">+</button>
    </div>
    <span class="touch-hint">双指缩放画布</span>

    <!-- 看：跳最新 + 协作指针开关（都用文字，别再一个图标一个有字） -->
    <div class="tb-group">
      <button class="btn" :disabled="!store.notes.length" title="跳到最新贴的那张便签" @click="store.focusLatest()">最新便签</button>
      <button
        class="btn"
        :class="{ 'tb-btn--on': store.showCursors }"
        :title="store.showCursors ? '隐藏别人的协作指针' : '显示别人的协作指针'"
        :aria-pressed="store.showCursors"
        @click="store.toggleCursors()"
      >协作指针</button>
    </div>

    <!-- 墙 + 主操作 -->
    <div class="tb-group">
      <button v-if="!isGuest" class="btn" @click="emit('open-wall')">这面墙</button>
      <button v-if="store.editable" class="btn btn--accent" @click="addNote">贴一张</button>
    </div>
  </div>
</template>

<style scoped>
.canvas-toolbar {
  position: absolute;
  top: 14px;
  left: 14px;
  right: 14px;
  z-index: 10;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  /* 列间距 = 组与组之间，行间距只在窄屏换行时用到 */
  gap: 8px 14px;
}
.spacer { flex: 1; }
.tb-group { display: inline-flex; align-items: center; gap: 6px; }

/* 工具栏里的按钮统一 34px 高：以前图标按钮 35px、文字按钮 42px，一排高低不齐 */
.canvas-toolbar .btn { height: 34px; padding: 0 13px; }
/* 开关型按钮：按下（协作指针开着）就是黄底，和 .tag--active 一套语言 */
.tb-btn--on,
.tb-btn--on:hover { background: var(--accent-yellow); }

/* 缩放合成一个控件：左右按钮 + 固定的百分比，宽度不再随数字跳动 */
.tb-zoom {
  display: inline-flex;
  align-items: stretch;
  height: 34px;
  background: #fffdf7;
  border: 2.5px solid var(--line);
  border-radius: var(--sketch-sm);
  box-shadow: var(--shadow);
  overflow: hidden;
}
.tb-zoom__btn {
  width: 32px;
  padding: 0;
  border: 0;
  background: transparent;
  display: grid;
  place-items: center;
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
}
.tb-zoom__btn:hover { background: var(--accent-yellow); }
.tb-zoom__value {
  display: grid;
  place-items: center;
  min-width: 54px;
  padding: 0 4px;
  border-inline: 1.5px dashed #cfc8b8;
  font-family: var(--font-hand);
  font-size: 14px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.touch-hint { display: none; font-size: 12.5px; color: var(--ink-light); }

/* 只在触屏上藏缩放（改提示双指）；窄的桌面窗口仍然给 ± 按钮，鼠标用得上 */
@media (pointer: coarse) {
  .tb-zoom { display: none; }
  .touch-hint { display: inline; }
}
</style>
