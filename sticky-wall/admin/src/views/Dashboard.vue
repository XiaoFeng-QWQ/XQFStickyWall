<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api } from '../lib/api'
import NotesChart from '../components/NotesChart.vue'

const stats = ref<any>(null)
const loading = ref(true)
const error = ref('')

onMounted(async () => {
  try {
    stats.value = await api('/admin/stats')
  } catch {
    error.value = '统计数据加载失败，刷新页面再试'
  } finally {
    loading.value = false
  }
})

const cards = [
  { key: 'users', label: '用户数', color: 'var(--accent-blue)' },
  { key: 'canvases', label: '画布数', color: 'var(--accent-pink)' },
  { key: 'notes', label: '便签数', color: 'var(--accent-yellow)' },
  { key: 'online', label: '在线协作', color: 'var(--accent-green)' },
  { key: 'reports', label: '待处理举报', color: 'var(--accent-violet)' },
]
</script>

<template>
  <main class="wrap">
    <h1 class="page-title">仪表盘</h1>

    <div class="grid stagger">
      <div v-for="c in cards" :key="c.key" class="card stat" :style="{ '--c': c.color }">
        <span class="stat__label">{{ c.label }}</span>
        <strong class="stat__num">
          <span v-if="loading" class="spinner stat__spinner" aria-hidden="true" />
          {{ loading ? '' : (stats?.[c.key] ?? '—') }}
        </strong>
      </div>
    </div>

    <div class="card chart-card">
      <div class="chart-card__head">
        <h2>近 7 天新增便签</h2>
        <span class="muted">按天统计，今天的数据实时累计</span>
      </div>
      <p v-if="error" class="chart-card__err anim-shake">{{ error }}</p>
      <p v-else-if="loading" class="muted chart-card__loading">
        <span class="spinner spinner--sm" aria-hidden="true" />正在加载…
      </p>
      <NotesChart v-else :data="stats?.notesByDay ?? []" />
    </div>
  </main>
</template>

<style scoped>
.chart-card { margin-top: 20px; display: grid; gap: 14px; }
.chart-card__head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.chart-card__head h2 { font-size: 22px; }
.chart-card__err { color: var(--danger); font-size: 13.5px; }
.chart-card__loading { display: flex; align-items: center; gap: 8px; }
.stat__num { display: flex; align-items: center; min-height: 1.2em; }
.stat__spinner { width: 18px; height: 18px; border-width: 2.5px; color: var(--ink-light); }
</style>
