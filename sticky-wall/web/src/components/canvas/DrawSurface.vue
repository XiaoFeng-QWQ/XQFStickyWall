<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useCanvasStore } from '../../stores/canvas'
import type { StickyNoteDTO, StrokeDTO } from '@xqf/shared'

const props = defineProps<{ note: StickyNoteDTO; readonly?: boolean; active?: boolean }>()
const store = useCanvasStore()

const tool = ref<'BRUSH' | 'ERASER'>('BRUSH')
const color = ref('#4a4a4a')
const width = ref(3)
const myHistory = ref<StrokeDTO[]>([])
const redoStack = ref<StrokeDTO[]>([])

const all = computed(() => props.note.strokes ?? [])

const drawing = reactive({ active: false, pts: [] as number[][] })
let activePointerId: number | null = null

function cleanupPointer() {
  if (activePointerId === null) return
  window.removeEventListener('pointerdown', cancelOnOtherPointer, true)
  activePointerId = null
}

/** 第二根手指按下：取消这一笔，交给画布双指缩放 */
function cancelOnOtherPointer(ev: PointerEvent) {
  if (ev.pointerId === activePointerId) return
  drawing.active = false
  drawing.pts = []
  cleanupPointer()
}

function coords(e: PointerEvent) {
  const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
  return { x: e.clientX - r.left, y: e.clientY - r.top }
}
function start(e: PointerEvent) {
  if (props.readonly || !store.editable || !e.isPrimary) return
  activePointerId = e.pointerId
  window.addEventListener('pointerdown', cancelOnOtherPointer, true)
  drawing.active = true
  drawing.pts = []
  const { x, y } = coords(e)
  drawing.pts.push([x, y])
}
function move(e: PointerEvent) {
  if (!drawing.active) return
  const { x, y } = coords(e)
  const last = drawing.pts[drawing.pts.length - 1]
  if (Math.hypot(x - last[0], y - last[1]) > 1.5) drawing.pts.push([x, y])
}
function end() {
  if (!drawing.active) { cleanupPointer(); return }
  drawing.active = false
  cleanupPointer()
  if (drawing.pts.length < 2) return
  const stroke: StrokeDTO = {
    id: `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    tool: tool.value,
    color: tool.value === 'ERASER' ? props.note.color : color.value,
    width: width.value,
    points: drawing.pts,
  }
  myHistory.value.push(stroke)
  redoStack.value = []
  store.addStroke(props.note.id, stroke)
}
function undo() {
  const s = myHistory.value.pop()
  if (!s) return
  redoStack.value.push(s)
  store.undoStroke(props.note.id, s.id)
}
function redo() {
  const s = redoStack.value.pop()
  if (!s) return
  myHistory.value.push(s)
  store.addStroke(props.note.id, s)
}
const d = (s: { points: number[][] }) => s.points.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join(' ')
</script>

<template>
  <div class="draw">
    <svg
      class="draw__svg"
      :width="note.width"
      :height="note.height"
      @pointerdown="start"
      @pointermove="move"
      @pointerup="end"
      @pointercancel="end"
      @pointerleave="end"
      :class="{ 'draw__svg--off': !active }"
    >
      <path
        v-for="(s, i) in all"
        :key="i"
        :d="d(s)"
        fill="none"
        :stroke="s.color"
        :stroke-width="s.width"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        v-if="drawing.active && drawing.pts.length > 1"
        :d="d({ points: drawing.pts })"
        fill="none"
        :stroke="tool === 'ERASER' ? note.color : color"
        :stroke-width="width"
        stroke-linecap="round"
      />
    </svg>
    <div v-if="!readonly && store.editable && active" class="draw__bar">
      <button class="tag" :class="{ 'tag--active': tool === 'BRUSH' }" @click="tool = 'BRUSH'">画笔</button>
      <button class="tag" :class="{ 'tag--active': tool === 'ERASER' }" @click="tool = 'ERASER'">橡皮</button>
      <input v-model.number="width" type="range" min="1" max="16" aria-label="粗细" />
      <input v-model="color" type="color" aria-label="颜色" />
      <button class="tag" :disabled="!myHistory.length" @click="undo">撤销</button>
      <button class="tag" :disabled="!redoStack.length" @click="redo">重做</button>
    </div>
  </div>
</template>

<style scoped>
.draw { position: relative; }
.draw__svg { display: block; touch-action: none; }
/* 不在画笔模式时，笔迹只是背景层，不吃鼠标事件 */
.draw__svg--off { pointer-events: none; }
.draw__bar {
  /* 挂在便签下沿外面，别压住文字（便签有 transform，fixed 会以它为包含块，所以用 absolute） */
  position: absolute;
  left: -2px;
  right: -2px;
  top: calc(100% + 8px);
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 6px 8px;
  background: #fffdf7;
  border: 2px solid var(--line);
  border-radius: var(--sketch-sm);
  box-shadow: var(--shadow);
  z-index: 60;
}
.draw__bar input[type='range'] { width: 60px; }
.draw__bar input[type='color'] { width: 26px; height: 22px; border: 2px solid var(--line); border-radius: 4px; padding: 0; background: none; }
</style>
