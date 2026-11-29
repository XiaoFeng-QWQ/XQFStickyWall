<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api } from '../lib/api'

const items = ref<any[]>([])
const loading = ref(true)
const error = ref('')
/** 正在操作的画布 id */
const acting = ref('')
async function load() {
  loading.value = true
  try {
    const data = await api('/admin/canvases')
    items.value = data.items
    error.value = ''
  } catch {
    error.value = '画布列表加载失败'
  } finally {
    loading.value = false
  }
}
async function toggleVisibility(c: any) {
  if (acting.value) return
  acting.value = c.id
  error.value = ''
  try {
    await api(`/admin/canvases/${c.id}/visibility`, { method: 'PATCH', body: { visibility: c.visibility === 'PUBLIC' ? 'PRIVATE' : 'PUBLIC' } })
    await load()
  } catch {
    error.value = '改可见性失败，稍后再试'
  } finally {
    acting.value = ''
  }
}
async function remove(c: any) {
  if (acting.value) return
  if (!confirm(`删除画布「${c.name}」？`)) return
  acting.value = c.id
  error.value = ''
  try {
    await api(`/admin/canvases/${c.id}`, { method: 'DELETE' })
    await load()
  } catch {
    error.value = '删除失败，稍后再试'
  } finally {
    acting.value = ''
  }
}
onMounted(load)
</script>

<template>
  <main class="wrap">
    <h1 class="page-title">画布管理</h1>
    <p v-if="error" class="err anim-shake">{{ error }}</p>
    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>名字</th><th>所有者</th><th>可见性</th><th>便签/成员</th><th>操作</th></tr></thead>
        <tbody class="stagger">
          <tr v-for="c in items" :key="c.id">
            <td :title="c.name">{{ c.name }}</td>
            <td :title="`${c.owner.name} · ${c.owner.email}`">{{ c.owner.name }}</td>
            <td>{{ c.visibility === 'PUBLIC' ? '公开' : '私有' }}</td>
            <td>{{ c._count.notes }} / {{ c._count.members }}</td>
            <td class="actions">
              <button class="btn" :class="{ 'is-busy': acting === c.id }" :disabled="!!acting" @click="toggleVisibility(c)">
                <span v-if="acting === c.id" class="spinner spinner--sm" aria-hidden="true" />
                {{ c.visibility === 'PUBLIC' ? '设为私有' : '设为公开' }}
              </button>
              <button class="btn btn--danger" :class="{ 'is-busy': acting === c.id }" :disabled="!!acting" @click="remove(c)">删除</button>
            </td>
          </tr>
          <tr v-if="!items.length && !loading">
            <td colspan="5" class="muted empty">{{ loading ? '正在加载…' : '还没有画布' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </main>
</template>

<style scoped>
.empty { text-align: center; padding: 26px 12px; }
.err { color: var(--danger); font-size: 13px; margin: -8px 0 12px; }
</style>
