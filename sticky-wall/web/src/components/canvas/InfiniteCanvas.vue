<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useCanvasStore } from '../../stores/canvas'
import { Quadtree, intersects, type Bounds } from '../../lib/quadtree'
import StickyNote from './StickyNote.vue'
import type { StickyNoteDTO } from '@xqf/shared'

const store = useCanvasStore()
const viewport = ref<HTMLDivElement>()
const size = reactive({ w: 0, h: 0 })

const worldTransform = computed(
  () => `translate(${-store.camera.x * store.camera.scale}px, ${-store.camera.y * store.camera.scale}px) scale(${store.camera.scale})`,
)

const screenToWorld = (sx: number, sy: number) => ({
  x: sx / store.camera.scale + store.camera.x,
  y: sy / store.camera.scale + store.camera.y,
})

const visibleNotes = ref<StickyNoteDTO[]>([])
let tree = new Quadtree({ x: -1e6, y: -1e6, w: 2e6, h: 2e6 })

function noteBounds(n: StickyNoteDTO): Bounds {
  const r = Math.max(n.width, n.height) * 0.75
  const cx = n.x + n.width / 2
  const cy = n.y + n.height / 2
  return { x: cx - r, y: cy - r, w: r * 2, h: r * 2 }
}

function rebuild() {
  tree = new Quadtree({ x: -1e6, y: -1e6, w: 2e6, h: 2e6 })
  for (const n of store.notes) {
    // 坐标异常的便签不进索引，避免污染四叉树把别的便签也裁掉
    if (![n.x, n.y, n.width, n.height].every((v) => typeof v === 'number' && Number.isFinite(v))) continue
    tree.insert({ id: n.id, bounds: noteBounds(n) })
  }
}

let raf = 0
let treeDirty = true
/**
 * 只排一帧，不「取消再排」。以前是 cancel + request，相机动画每帧都会调 schedule，
 * 于是同一帧里刚排上的 cull 又被取消掉：新建/远端推来的便签要等镜头动画停下来
 * （320ms）才被裁进来，点「贴一张」会像卡了一下才出现。现在有帧在排队就直接复用。
 */
function schedule() {
  if (raf) return
  raf = requestAnimationFrame(() => {
    raf = 0
    cull()
  })
}

function cull() {
  if (!size.w || !size.h) return
  if (treeDirty) { rebuild(); treeDirty = false }
  const tl = screenToWorld(0, 0)
  const br = screenToWorld(size.w, size.h)
  const pad = 200 / store.camera.scale
  const view: Bounds = { x: tl.x - pad, y: tl.y - pad, w: br.x - tl.x + pad * 2, h: br.y - tl.y + pad * 2 }
  const hit = tree.query(view)
  const set = new Set(hit.map((i) => i.id))
  visibleNotes.value = store.notes.filter((n) => set.has(n.id))

}

watch(() => store.notes, () => { treeDirty = true; schedule() }, { deep: true })
watch(() => [store.camera.x, store.camera.y, store.camera.scale], schedule)
watch(size, schedule)

const pointers = new Map<number, { x: number; y: number; onNote: boolean }>()
let panStart: { sx: number; sy: number; cx: number; cy: number } | null = null
let pinch: { startDist: number; startScale: number; wx: number; wy: number } | null = null

function localPoint(clientX: number, clientY: number) {
  const r = viewport.value!.getBoundingClientRect()
  return { x: clientX - r.left, y: clientY - r.top }
}

function onPointerDown(e: PointerEvent) {
  const target = e.target as HTMLElement
  // 工具栏有自己的按钮，不参与画布手势
  if (target.closest('.canvas-toolbar')) return

  const onNote = !!target.closest('.note')
  if (!onNote) store.selectNote(null)

  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, onNote })

  if (pointers.size === 2) {
    // 双指缩放不认手指落在哪：便签上的两指也要能缩放，并且两个 pointer 都捕获到画布，
    // 手指滑出画布也能继续跟手（便签的拖动会在第二根手指按下时取消）。
    for (const id of pointers.keys()) viewport.value?.setPointerCapture?.(id)
    const [a, b] = [...pointers.values()]
    // 双指：以两指中点为锚点缩放，同时跟随中点平移
    const mid = localPoint((a.x + b.x) / 2, (a.y + b.y) / 2)
    pinch = {
      startDist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      startScale: store.camera.scale,
      wx: store.camera.x + mid.x / store.camera.scale,
      wy: store.camera.y + mid.y / store.camera.scale,
    }
    panStart = null
  } else if (pointers.size === 1) {
    // 单指从便签上开始：交给便签自己拖，画布不平移；从空白处开始才平移
    if (onNote) {
      panStart = null
    } else {
      viewport.value?.setPointerCapture?.(e.pointerId)
      panStart = { sx: e.clientX, sy: e.clientY, cx: store.camera.x, cy: store.camera.y }
    }
  }
}

function onPointerMove(e: PointerEvent) {
  const tracked = pointers.get(e.pointerId)
  if (tracked) {
    tracked.x = e.clientX
    tracked.y = e.clientY
  }

  if (pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()]
    const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
    const mid = localPoint((a.x + b.x) / 2, (a.y + b.y) / 2)
    const next = Math.min(4, Math.max(0.2, (pinch.startScale * dist) / pinch.startDist))
    store.camera.x = pinch.wx - mid.x / next
    store.camera.y = pinch.wy - mid.y / next
    store.camera.scale = next
    return
  }

  if (panStart && pointers.size === 1) {
    store.camera.x = panStart.cx - (e.clientX - panStart.sx) / store.camera.scale
    store.camera.y = panStart.cy - (e.clientY - panStart.sy) / store.camera.scale
  }

  if (store.canvasId) {
    const p = screenToWorld(e.clientX, e.clientY)
    store.sendCursor(p.x, p.y)
  }
}

function onPointerUp(e: PointerEvent) {
  pointers.delete(e.pointerId)
  if (pointers.size === 1) {
    // 松开一根手指后退回单指平移，避免画面跳变；
    // 剩下的手指如果还在便签上，就不要再平移画布
    const [pt] = [...pointers.values()]
    pinch = null
    panStart = pt.onNote
      ? null
      : { sx: pt.x, sy: pt.y, cx: store.camera.x, cy: store.camera.y }
  } else if (pointers.size === 0) {
    panStart = null
    pinch = null
  }
}

function onWheel(e: WheelEvent) {
  e.preventDefault()
  const factor = Math.exp(-e.deltaY * 0.0012)
  const next = Math.min(4, Math.max(0.2, store.camera.scale * factor))
  const pt = screenToWorld(e.clientX, e.clientY)
  store.camera.x = pt.x - e.clientX / next
  store.camera.y = pt.y - e.clientY / next
  store.camera.scale = next
}

function syncSize() {
  size.w = viewport.value!.clientWidth
  size.h = viewport.value!.clientHeight
  store.setViewport(size.w, size.h)
}

onMounted(() => {
  syncSize()
  window.addEventListener('resize', syncSize)
  schedule()
})
onBeforeUnmount(() => cancelAnimationFrame(raf))
</script>

<template>
  <div
    ref="viewport"
    class="viewport"
    @wheel="onWheel"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
  >
    <div class="world" :style="{ transform: worldTransform }">
      <template v-if="store.camera.scale < 0.45">
        <div
          v-for="n in visibleNotes"
          :key="n.id"
          class="note-lod"
          :style="{ left: n.x + 'px', top: n.y + 'px', width: n.width + 'px', height: n.height + 'px', background: n.color }"
        />
      </template>
      <template v-else>
        <StickyNote v-for="n in visibleNotes" :key="n.id" :note="n" />
      </template>
    </div>
  </div>
</template>

<style scoped>
.viewport {
  position: absolute;
  inset: 0;
  overflow: hidden;
  cursor: grab;
  background: var(--paper);
  touch-action: none;
}
.world {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  will-change: transform;
}
.note-lod {
  position: absolute;
  border: 2px solid var(--line);
  border-radius: var(--sketch-sm);
  opacity: 0.9;
}
</style>



