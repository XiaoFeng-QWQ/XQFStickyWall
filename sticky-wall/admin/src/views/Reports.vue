<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api } from '../lib/api'

const items = ref<any[]>([])
const loading = ref(true)
const error = ref('')
/** 正在处理的举报 id：同一行两个按钮一起禁用 */
const acting = ref('')

const STATUS: Record<string, string> = { PENDING: '待处理', RESOLVED: '已处理', DISMISSED: '已驳回' }
const TARGET: Record<string, string> = { NOTE: '便签', USER: '用户', CANVAS: '画布' }

async function load() {
  loading.value = true
  try {
    const data = await api('/admin/reports')
    items.value = data.items
    error.value = ''
  } catch {
    error.value = '举报列表加载失败'
  } finally {
    loading.value = false
  }
}
async function handle(r: any, status: string) {
  if (acting.value) return
  acting.value = r.id
  error.value = ''
  try {
    await api(`/admin/reports/${r.id}`, { method: 'PATCH', body: { status } })
    await load()
  } catch {
    error.value = '处理失败，稍后再试'
  } finally {
    acting.value = ''
  }
}
onMounted(load)
</script>

<template>
  <main class="wrap">
    <h1 class="page-title">举报处理</h1>
    <p v-if="error" class="err anim-shake">{{ error }}</p>
    <div class="table-wrap">
      <table class="table table--fixed">
        <colgroup>
          <col style="width: 30%" /><col style="width: 24%" /><col style="width: 14%" />
          <col style="width: 10%" /><col style="width: 22%" />
        </colgroup>
        <thead><tr><th>目标</th><th>原因</th><th>举报人</th><th>状态</th><th>操作</th></tr></thead>
        <tbody class="stagger">
          <tr v-for="r in items" :key="r.id">
            <td :title="r.targetId">
              <span class="tag">{{ TARGET[r.targetType] ?? r.targetType }}</span>
              <span class="cell-id">{{ r.targetId }}</span>
            </td>
            <td :title="r.reason">{{ r.reason }}</td>
            <td>{{ r.reporter.name }}</td>
            <td>{{ STATUS[r.status] ?? r.status }}</td>
            <td class="actions">
              <button class="btn" :class="{ 'is-busy': acting === r.id }" :disabled="!!acting" @click="handle(r, 'RESOLVED')">
                <span v-if="acting === r.id" class="spinner spinner--sm" aria-hidden="true" />
                已处理
              </button>
              <button class="btn" :disabled="!!acting" @click="handle(r, 'DISMISSED')">驳回</button>
            </td>
          </tr>
          <tr v-if="!items.length && !loading">
            <td colspan="5" class="muted empty">没有举报，挺好</td>
          </tr>
        </tbody>
      </table>
    </div>
  </main>
</template>

<style scoped>
.empty { text-align: center; padding: 26px 12px; }
.cell-id { margin-left: 6px; }
.err { color: var(--danger); font-size: 13px; margin: -8px 0 12px; }
</style>
