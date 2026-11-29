<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api } from '../lib/api'

const items = ref<any[]>([])
const total = ref(0)
const action = ref('')
const loading = ref(true)

const TARGET: Record<string, string> = { user: '用户', canvas: '画布', note: '便签', report: '举报', setting: '配置' }

function fmt(iso: string) {
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return [`${d.getMonth() + 1}/${d.getDate()}`, `${p(d.getHours())}:${p(d.getMinutes())}`]
}

async function load() {
  loading.value = true
  try {
    const data = await api(`/admin/audit?action=${encodeURIComponent(action.value)}`)
    items.value = data.items
    total.value = data.total
  } finally {
    loading.value = false
  }
}
onMounted(load)
</script>

<template>
  <main class="wrap">
    <h1 class="page-title">审计日志</h1>
    <div class="toolbar">
      <input v-model="action" class="field" style="max-width: 260px;" placeholder="action，如 canvas.create" @keydown.enter="load" />
      <button class="btn" :class="{ 'is-busy': loading }" :disabled="loading" @click="load">
        <span v-if="loading" class="spinner" aria-hidden="true" />
        {{ loading ? '筛选中…' : '筛选' }}
      </button>
      <span class="muted">共 {{ total }} 条</span>
    </div>

    <div class="table-wrap">
      <table class="table table--fixed audit">
        <colgroup>
          <col style="width: 17%" /><col style="width: 12%" /><col style="width: 20%" />
          <col style="width: 29%" /><col style="width: 22%" />
        </colgroup>
        <thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>目标</th><th>IP</th></tr></thead>
        <tbody class="stagger">
          <tr v-for="l in items" :key="l.id">
            <td class="cell-time">
              <span>{{ fmt(l.createdAt)[0] }}</span>
              <span class="cell-time__hms">{{ fmt(l.createdAt)[1] }}</span>
            </td>
            <td>{{ l.actor?.name ?? '-' }}</td>
            <td class="cell-action">{{ l.action }}</td>
            <td :title="`${l.targetType}:${l.targetId ?? ''}`">
              <span class="tag">{{ TARGET[l.targetType] ?? l.targetType }}</span>
              <span class="cell-id">{{ l.targetId ?? '-' }}</span>
            </td>
            <td class="cell-id" :title="l.ip">{{ l.ip }}</td>
          </tr>
          <tr v-if="!items.length && !loading">
            <td colspan="5" class="muted empty">没有日志</td>
          </tr>
        </tbody>
      </table>
    </div>
  </main>
</template>

<style scoped>
.audit { min-width: 660px; }
.empty { text-align: center; padding: 26px 12px; }
.cell-id { margin-left: 6px; }
.cell-action { font-family: ui-monospace, 'SF Mono', Menlo, monospace; font-size: 12.5px; }
.cell-time__hms { color: var(--ink-light); margin-left: 6px; }

@media (max-width: 620px) {
  .cell-time span { display: block; }
  .cell-time__hms { margin-left: 0; }
}
</style>
