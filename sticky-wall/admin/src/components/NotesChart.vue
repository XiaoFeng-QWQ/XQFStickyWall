<script setup lang="ts">
import { computed, ref } from 'vue'

const props = withDefaults(defineProps<{ data?: { d: string; c: number }[]; days?: number }>(), {
  data: () => [],
  days: 7,
})

const W = 760
const H = 260
const PAD = { top: 30, right: 14, bottom: 40, left: 52 }

const hover = ref<number | null>(null)

const series = computed(() => {
  const map = new Map(props.data.map((p) => [p.d, Number(p.c) || 0]))
  const out: { date: string; label: string; weekday: string; count: number }[] = []
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  for (let i = props.days - 1; i >= 0; i--) {
    const dt = new Date(today)
    dt.setDate(dt.getDate() - i)
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
    out.push({
      date: key,
      label: `${dt.getMonth() + 1}/${dt.getDate()}`,
      weekday: '日一二三四五六'[dt.getDay()],
      count: map.get(key) ?? 0,
    })
  }
  return out
})

const total = computed(() => series.value.reduce((sum, p) => sum + p.count, 0))
const peak = computed(() => Math.max(0, ...series.value.map((p) => p.count)))

const axisMax = computed(() => {
  const peakValue = Math.max(1, peak.value)
  const raw = peakValue / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  const mult = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => m * mag >= raw) ?? 10
  const step = Math.max(1, Math.ceil(mult * mag))
  return step * 4
})

const gridStep = computed(() => axisMax.value / 4)

const innerW = W - PAD.left - PAD.right
const innerH = H - PAD.top - PAD.bottom
const band = computed(() => innerW / series.value.length)

const bars = computed(() =>
  series.value.map((p, i) => {
    const h = p.count > 0 ? Math.max(4, (p.count / axisMax.value) * innerH) : 0
    const x = PAD.left + band.value * i + band.value * 0.24
    const w = band.value * 0.52
    return { ...p, x, w, h, y: PAD.top + innerH - h, cx: x + w / 2, base: PAD.top + innerH }
  }),
)

const grid = computed(() =>
  [0, 1, 2, 3, 4].map((i) => {
    const v = gridStep.value * i
    return { v, y: PAD.top + innerH - (v / axisMax.value) * innerH }
  }),
)

const active = computed(() => (hover.value === null ? null : bars.value[hover.value]))
const pct = (v: number, total: number) => `${(v / total) * 100}%`
const tipTop = computed(() => {
  if (!active.value) return '0%'
  const y = active.value.count > 0 ? active.value.y - 6 : active.value.base - 46
  return pct(Math.max(PAD.top + 4, Math.min(y, PAD.top + innerH - 30)), H)
})
const tipLeft = computed(() => {
  if (!active.value) return '0%'
  return `${Math.min(Math.max((active.value.cx / W) * 100, 10), 90)}%`
})
</script>

<template>
  <div class="chart">
    <div class="chart__head">
      <span class="muted">近 {{ days }} 天共 <strong class="chart__num">{{ total }}</strong> 张 · 单日峰值 <strong class="chart__num">{{ peak }}</strong></span>
    </div>

    <div class="chart__plot" @mouseleave="hover = null">
      <svg :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="`近 ${days} 天新增便签柱状图，共 ${total} 张`">
        <g class="chart__grid">
          <template v-for="g in grid" :key="g.v">
            <line :x1="PAD.left" :x2="W - PAD.right" :y1="g.y" :y2="g.y" />
            <text :x="PAD.left - 10" :y="g.y + 4" text-anchor="end">{{ g.v }}</text>
          </template>
        </g>

        <g class="chart__bars">
          <g v-for="(b, i) in bars" :key="b.date" class="bar" :class="{ 'bar--active': hover === i, 'bar--empty': b.count === 0 }"
             @mouseenter="hover = i">
            <rect :x="b.x - 6" :y="PAD.top - 12" :width="b.w + 12" :height="innerH + 12" class="bar__hit" />
            <rect v-if="b.count > 0" :x="b.x" :y="b.y" :width="b.w" :height="b.h" rx="3" class="bar__fill"
                  :style="{ animationDelay: `${i * 45}ms` }" />
            <line v-else :x1="b.x" :x2="b.x + b.w" :y1="b.base - 2" :y2="b.base - 2" class="bar__zero" />
            <text v-if="b.count > 0" :x="b.cx" :y="b.y - 8" text-anchor="middle" class="bar__value">{{ b.count }}</text>
            <text :x="b.cx" :y="b.base + 20" text-anchor="middle" class="bar__label">{{ b.label }}</text>
            <text :x="b.cx" :y="b.base + 35" text-anchor="middle" class="bar__weekday">周{{ b.weekday }}</text>
          </g>
        </g>

        <line :x1="PAD.left" :x2="W - PAD.right" :y1="PAD.top + innerH" :y2="PAD.top + innerH" class="chart__axis" />
      </svg>

      <div v-if="active" class="chart__tip" :style="{ left: tipLeft, top: tipTop }">
        <strong>{{ active.count }}</strong> 张 · {{ active.date }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.chart { display: grid; gap: 6px; }
.chart__head { font-size: 13px; }
.chart__num { font-family: var(--font-hand); font-size: 19px; font-weight: 400; color: var(--ink); }
.chart__plot { position: relative; }
svg { display: block; width: 100%; height: auto; }

.chart__grid line { stroke: #e2dbc9; stroke-width: 1.5; stroke-dasharray: 5 6; }
.chart__grid text { fill: #8f8a80; font-size: 11px; }
.chart__axis { stroke: var(--line); stroke-width: 2.5; }

.bar { cursor: default; }
.bar__hit { fill: transparent; }
.bar__fill {
  fill: var(--accent-yellow);
  stroke: var(--line);
  stroke-width: 2;
  transform-box: fill-box;
  transform-origin: bottom;
  animation: grow 0.45s var(--bounce) both;
  transition: fill 0.15s ease;
}
@keyframes grow {
  from { transform: scaleY(0); }
  to { transform: scaleY(1); }
}
.bar:last-of-type .bar__fill { fill: var(--accent-blue); }
.bar--active .bar__fill { fill: var(--accent-green); }
.bar__zero { stroke: #c9c2b1; stroke-width: 3; stroke-linecap: round; }
.bar__label { fill: var(--ink); font-size: 12px; }
.bar__weekday { fill: #a09a8e; font-size: 10.5px; }
.bar__value { fill: var(--ink); font-size: 12px; font-weight: 600; }

.chart__tip {
  position: absolute;
  top: 0;
  transform: translate(-50%, -100%);
  padding: 4px 10px;
  background: #fffdf7;
  border: 2px solid var(--line);
  border-radius: var(--sketch-sm);
  box-shadow: 3px 3px 0 rgba(0, 0, 0, 0.1);
  font-size: 12.5px;
  white-space: nowrap;
  pointer-events: none;
}
.chart__tip strong { font-family: var(--font-hand); font-size: 17px; font-weight: 400; }
</style>
