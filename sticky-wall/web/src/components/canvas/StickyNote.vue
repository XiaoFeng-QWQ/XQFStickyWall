<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useCanvasStore } from '../../stores/canvas'
import DrawSurface from './DrawSurface.vue'
import type { StickyNoteDTO } from '@xqf/shared'

const props = defineProps<{ note: StickyNoteDTO }>()
const store = useCanvasStore()
const canEdit = computed(() => store.canEditNote(props.note))

const AVATAR_COLORS = ['#9fb6c4', '#d9a6a6', '#e8cf8f', '#a9c0a0', '#b9aec8']
const authorColor = computed(() => {
  const key = props.note.authorId ?? props.note.authorName ?? ''
  let h = 0
  for (const ch of String(key)) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return AVATAR_COLORS[h % AVATAR_COLORS.length]
})

/** 显示名优先按 authorId 查（成员/在线列表），查不到才用便签里的快照 */
const authorName = computed(() => store.names[props.note.authorId ?? ''] ?? props.note.authorName ?? '匿名')

const style = computed(() => ({
  left: props.note.x + 'px',
  top: props.note.y + 'px',
  width: props.note.width + 'px',
  height: props.note.height + 'px',
  transform: `rotate(${props.note.rotation}deg)`,
  zIndex: props.note.zIndex,
  background: props.note.color,
}))

const editing = ref(false)
const drawMode = ref(props.note.kind === 'DRAWING' || props.note.kind === 'BOTH')
const draft = ref(props.note.content)
const showColors = ref(false)
const palette = ['#fff6c8', '#e9f2e4', '#e3eef5', '#f6e2e2', '#efe7f4', '#fffdf7']

function pickColor(color: string) {
  store.updateNote(props.note.id, { color })
  showColors.value = false
}

watch(
  () => props.note.content,
  (v) => { if (!editing.value) draft.value = v },
)

/**
 * 跟踪一根手指/鼠标指针。第二根手指按下就取消当前手势，
 * 交给画布去双指缩放，避免一边缩放一边拖便签导致来回抽搐。
 */
function trackPointer(e: PointerEvent, onMove: (ev: PointerEvent) => void) {
  if (!e.isPrimary) return
  const pointerId = e.pointerId
  const move = (ev: PointerEvent) => { if (ev.pointerId === pointerId) onMove(ev) }
  const finish = (ev: PointerEvent) => { if (ev.pointerId === pointerId) cleanup() }
  const otherPointer = (ev: PointerEvent) => { if (ev.pointerId !== pointerId) cleanup() }
  function cleanup() {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', finish)
    window.removeEventListener('pointercancel', finish)
    window.removeEventListener('pointerdown', otherPointer, true)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', finish)
  window.addEventListener('pointercancel', finish)
  window.addEventListener('pointerdown', otherPointer, true)
}

function onDragStart(e: PointerEvent) {
  if (!canEdit.value || editing.value) return
  const start = { sx: e.clientX, sy: e.clientY, x: props.note.x, y: props.note.y }
  trackPointer(e, (ev) => {
    // 屏幕位移要除以画布缩放，否则放大后便签会「跑得比手指快」
    const scale = store.camera.scale || 1
    store.moveNote(props.note.id, {
      x: start.x + (ev.clientX - start.sx) / scale,
      y: start.y + (ev.clientY - start.sy) / scale,
    })
  })
}

const bodyEl = ref<HTMLElement | null>(null)
const textEl = ref<HTMLElement | null>(null)

/** 缩到多小算小：至少装得下文本，也装得下已经画过的笔迹 */
function minSize() {
  // 只量文字块本身：body 里还有绝对定位的笔迹层，量 body 会把 svg 的尺寸算进去
  const el = textEl.value ?? bodyEl.value
  const textH = el ? Math.ceil(el.scrollHeight) : 0
  let strokeX = 0
  let strokeY = 0
  for (const st of props.note.strokes ?? []) {
    for (const p of st.points ?? []) {
      if (p[0] > strokeX) strokeX = p[0]
      if (p[1] > strokeY) strokeY = p[1]
    }
  }
  return {
    // 宽度留个下限就行（文字会换行），高度必须够放文字和笔迹
    w: Math.max(140, strokeX + 24),
    h: Math.max(96, textH + 64, strokeY + 24),
  }
}

function onResizeStart(e: PointerEvent) {
  if (!canEdit.value) return
  const start = { sx: e.clientX, sy: e.clientY, w: props.note.width, h: props.note.height }
  trackPointer(e, (ev) => {
    const scale = store.camera.scale || 1
    const min = minSize()
    store.updateNote(props.note.id, {
      width: Math.max(min.w, start.w + (ev.clientX - start.sx) / scale),
      height: Math.max(min.h, start.h + (ev.clientY - start.sy) / scale),
    })
  })
}

function onRotateStart(e: PointerEvent) {
  if (!canEdit.value) return
  e.preventDefault()
  // 便签中心换算到屏幕坐标，缩放/平移后也能正确跟随
  const center = {
    x: (props.note.x + props.note.width / 2 - store.camera.x) * store.camera.scale,
    y: (props.note.y + props.note.height / 2 - store.camera.y) * store.camera.scale,
  }
  const startAngle = Math.atan2(e.clientY - center.y, e.clientX - center.x)
  const startRotation = props.note.rotation
  trackPointer(e, (ev) => {
    const angle = Math.atan2(ev.clientY - center.y, ev.clientX - center.x)
    store.moveNote(props.note.id, { rotation: startRotation + ((angle - startAngle) * 180) / Math.PI })
  })
}

function commitText() {
  editing.value = false
  if (draft.value !== props.note.content) store.updateNote(props.note.id, { content: draft.value })
}

/** 双击便签任意位置都进入编辑；画笔模式下不抢指针 */
function startEditing() {
  if (!canEdit.value || drawMode.value) return
  editing.value = true
}
</script>

<template>
  <div
    class="note"
    :data-note-id="note.id"
    :class="{
      'note--selected': store.selectedNoteId === note.id,
      'note--flash': store.flashNoteId === note.id,
      'note--drawing': drawMode,
      // 入场/退场只认 store 里的标记：画布会按可视区裁剪，挂在 mount 上会让平移时满屏弹
      'note--in': store.justCreated.has(note.id) && !store.deletingIds.has(note.id),
      'note--out': store.deletingIds.has(note.id),
    }"
    :style="style"
    @pointerdown="store.selectNote(note.id)"
  >
    <div v-if="canEdit && !editing" class="note__drag" @pointerdown="onDragStart" @dblclick.stop="startEditing" />
    <span v-if="canEdit" class="note__resize" @pointerdown.stop="onResizeStart" aria-label="缩放" />

    <div class="note__head">
      <span class="note__avatar" :style="{ background: authorColor }" aria-hidden="true">{{ (authorName ?? '?')[0] }}</span>
      <span class="note__author-name">{{ authorName }}</span>
    </div>

    <div ref="bodyEl" class="note__body" :class="{ 'note__body--draw': drawMode }">
      <!-- 笔迹一直在，画笔模式才接管指针；文字也一直在，两者叠着看 -->
      <DrawSurface :note="note" :readonly="!canEdit" :active="drawMode" />
      <textarea
        v-if="editing"
        v-model="draft"
        class="note__edit"
        autofocus
        maxlength="20000"
        @blur="commitText"
        @keydown.esc="commitText"
      ></textarea>
      <div v-else ref="textEl" class="note__text" @dblclick="startEditing">{{ note.content }}</div>
    </div>

    <div
      v-if="canEdit && store.selectedNoteId === note.id"
      class="note__ops"
      :style="{ transform: `rotate(${-note.rotation}deg)` }"
    >
      <button class="note__op" title="按住拖动旋转" aria-label="旋转" @pointerdown.stop="onRotateStart">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M20 4.5V9h-4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <button class="note__op" title="换颜色" @click="showColors = !showColors" aria-label="换颜色">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4c0-4.4-4-8-9-8Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="7.5" cy="11" r="1.1" fill="currentColor"/><circle cx="10" cy="7.5" r="1.1" fill="currentColor"/><circle cx="14.5" cy="7.5" r="1.1" fill="currentColor"/></svg>
      </button>
      <button class="note__op" :class="{ on: drawMode }" @click="drawMode = !drawMode" :title="drawMode ? '退出画笔，回到文字' : '进入画笔模式'" :aria-label="drawMode ? '退出画笔' : '进入画笔'">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.6 19.4 7 13.2 15.4 4.8a1.8 1.8 0 0 1 2.5 0l1.3 1.3a1.8 1.8 0 0 1 0 2.5L10.8 17l-6.2 2.4Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M14 6.2l3.8 3.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
      </button>
      <button class="note__op note__op--danger" @click="store.deleteNote(note.id)" aria-label="删除">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 7h12M9.5 7V5h5v2M8 7l.8 12h6.4L16 7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
    </div>

    <div v-if="showColors" class="note__colors" role="group" aria-label="便签颜色">
      <button
        v-for="c in palette"
        :key="c"
        class="note__swatch"
        :class="{ 'note__swatch--on': note.color === c }"
        :style="{ background: c }"
        :aria-label="'颜色 ' + c"
        @click="pickColor(c)"
      ></button>
    </div>

    <span v-if="store.selectedNoteId === note.id && !canEdit" class="note__lock">只读</span>
  </div>
</template>

<style scoped>
.note {
  position: absolute;
  padding: 8px 12px;
  border: 2.5px solid var(--line);
  border-radius: var(--sketch);
  box-shadow: var(--shadow);
  user-select: none;
}
/* 拖动层盖在便签内容上：从便签任意位置都能拖；文字编辑/画笔模式下让开指针 */
.note__drag { position: absolute; inset: 0; cursor: move; z-index: 3; border-radius: inherit; }
.note__body { position: relative; z-index: 2; min-height: 40px; height: calc(100% - 24px); }
.note__text { position: relative; z-index: 2; min-height: 40px; white-space: pre-wrap; font-family: var(--font-hand); font-size: 16px; word-break: break-word; }
/* 画笔模式：文字只负责显示，不抢指针 */
.note__body--draw .note__text { pointer-events: none; }
.note--drawing .note__drag { pointer-events: none; }
/* 不在画笔模式时，笔迹容器只是背景层，不抢文字编辑的点击 */
.note__body .draw { position: absolute; inset: 0; pointer-events: none; }
.note__body--draw .draw { pointer-events: auto; }
.note__body .draw__svg { position: absolute; inset: 0; z-index: 1; }
.note__edit { width: 100%; min-height: 120px; background: transparent; border: 0; outline: none; resize: none; font-family: var(--font-hand); font-size: 16px; line-height: 1.5; user-select: text; }
.note__resize { position: absolute; right: -8px; bottom: -8px; width: 16px; height: 16px; background: var(--accent-blue); border: 2px solid var(--line); cursor: nwse-resize; z-index: 3; }
.note--selected { box-shadow: var(--shadow-lg); outline: 2px dashed rgba(63, 58, 51, 0.45); outline-offset: 3px; }
.note--flash { animation: noteFlash 1.4s ease-out; }
@keyframes noteFlash {
  0% { box-shadow: 0 0 0 0 rgba(232, 207, 143, 0.85); }
  60% { box-shadow: 0 0 0 16px rgba(232, 207, 143, 0); }
  100% { box-shadow: var(--shadow); }
}

/* 入场：纸贴上墙。只动 scale / opacity，且用独立的 scale 属性 ——
   根元素的 rotate 是 inline 的 transform，动画里写 transform 会把它覆盖掉。 */
.note--in { animation: noteIn 0.18s var(--bounce) backwards; }
/* 刚贴的便签同时会被 focusNote 打上 flash，两个动画得并排写，否则 animation 简写互相覆盖 */
.note--in.note--flash { animation: noteIn 0.18s var(--bounce) backwards, noteFlash 1.4s ease-out; }
@keyframes noteIn {
  from { opacity: 0; scale: 0.86; }
  to { opacity: 1; scale: 1; }
}

/* 退场：删掉时揉一下。store 等这 140ms 跑完才把便签从数组里摘掉 */
.note--out { pointer-events: none; animation: noteOut 0.14s ease-out forwards; }
@keyframes noteOut {
  from { opacity: 1; scale: 1; }
  to { opacity: 0; scale: 0.9; }
}
.note__ops {
  position: absolute;
  right: -2px;
  bottom: calc(100% + 10px);
  transform-origin: bottom right;
  display: flex;
  gap: 4px;
  padding: 3px 4px;
  background: #fffdf7;
  border: 2px solid var(--line);
  border-radius: 10px;
  box-shadow: var(--shadow);
  z-index: 4;
}
.note__op {
  width: 26px; height: 26px; padding: 0; display: flex; align-items: center; justify-content: center;
  line-height: 0; background: #fffdf7; border: 2px solid var(--line); border-radius: 6px;
  cursor: pointer; color: var(--ink);
}
.note__op.on { background: var(--accent-yellow); }
.note__op--danger:hover { background: var(--danger); color: #fff; }
.note__op svg { width: 15px; height: 15px; display: block; }
@media (pointer: coarse) {
  .note__op { width: 32px; height: 32px; }
  .note__op svg { width: 18px; height: 18px; }
  .note__ops { bottom: calc(100% + 12px); }
}
.note__colors { position: absolute; top: 34px; right: 6px; display: flex; gap: 5px; padding: 5px 7px; background: #fffdf7; border: 2px solid var(--line); border-radius: 10px; box-shadow: var(--shadow); z-index: 6; }
.note__swatch { width: 18px; height: 18px; border: 2px solid var(--line); border-radius: 50%; cursor: pointer; padding: 0; }
.note__swatch--on { outline: 2px dashed var(--line); outline-offset: 2px; }
.note__head { position: relative; z-index: 2; display: flex; align-items: center; gap: 5px; margin-bottom: 4px; min-width: 0; pointer-events: none; }
.note__avatar {
  width: 18px; height: 18px; flex: none; display: grid; place-items: center;
  border: 1.5px solid var(--line); border-radius: 50%;
  font-family: var(--font-hand); font-size: 10px; line-height: 1; color: #35312b;
}
.note__author-name { font-size: 11px; color: var(--ink-light); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.note__lock { position: absolute; bottom: 3px; left: 8px; font-size: 10.5px; padding: 0 6px; color: var(--ink-light); border: 1.5px dashed rgba(63, 58, 51, 0.45); border-radius: 6px; z-index: 2; }
</style>
