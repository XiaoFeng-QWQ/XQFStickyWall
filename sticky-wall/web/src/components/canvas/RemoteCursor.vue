<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useCanvasStore } from '../../stores/canvas'

const store = useCanvasStore()

const list = computed(() =>
  Object.entries(store.cursors).map(([id, c]) => ({ id, name: c.name, color: c.color })),
)

const nodes = new Map<string, HTMLElement>()
const smooth = new Map<string, { x: number; y: number }>()
let raf = 0

function setEl(id: string, el: unknown) {
  if (el) nodes.set(id, el as HTMLElement)
  else nodes.delete(id)
}

/**
 * 远端指针按世界坐标做缓动，再乘当前相机换算屏幕位置：
 * 平移/缩放画布时指针和便签一起动，不会有 CSS transition 造成的那种“跟不上”。
 */
function tick() {
  const cam = store.camera
  const ids = new Set(Object.keys(store.cursors))
  for (const id of [...smooth.keys()]) if (!ids.has(id)) smooth.delete(id)

  for (const [id, target] of Object.entries(store.cursors)) {
    let s = smooth.get(id)
    if (!s) {
      s = { x: target.x, y: target.y }
      smooth.set(id, s)
    } else {
      s.x += (target.x - s.x) * 0.35
      s.y += (target.y - s.y) * 0.35
      if (Math.abs(target.x - s.x) < 0.2) s.x = target.x
      if (Math.abs(target.y - s.y) < 0.2) s.y = target.y
    }
    const el = nodes.get(id)
    if (el) el.style.transform = `translate(${(s.x - cam.x) * cam.scale}px, ${(s.y - cam.y) * cam.scale}px)`
  }
  raf = requestAnimationFrame(tick)
}

onMounted(() => { raf = requestAnimationFrame(tick) })
onBeforeUnmount(() => cancelAnimationFrame(raf))
</script>

<template>
  <div
    v-for="c in list"
    :key="c.id"
    :ref="(el) => setEl(c.id, el)"
    class="cursor"
    :style="{ '--c': c.color }"
  >
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path d="M5 3l14 8-6 1-3 6-5-15z" fill="var(--c)" stroke="var(--line)" stroke-width="1.2" stroke-linejoin="round" />
    </svg>
    <span class="cursor__name">{{ c.name }}</span>
  </div>
</template>

<style scoped>
.cursor {
  position: absolute;
  left: 0;
  top: 0;
  pointer-events: none;
  z-index: 999;
  will-change: transform;
}
.cursor__name {
  font-size: 11px;
  background: var(--c);
  color: #2f2c28;
  padding: 1px 6px;
  border: 1.5px solid rgba(63, 58, 51, 0.45);
  border-radius: 3px;
  margin-left: 2px;
  white-space: nowrap;
}
</style>
