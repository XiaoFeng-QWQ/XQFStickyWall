<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api } from '../lib/api'
import { useAuthStore } from '../stores/auth'

const auth = useAuthStore()
const items = ref<any[]>([])
const total = ref(0)
const q = ref('')
const loading = ref(true)
const error = ref('')
/** 正在操作的用户 id：同一行按钮一起禁用，防止连点 */
const acting = ref('')

const isSelf = (u: any) => u.id === auth.user?.id

async function load() {
  loading.value = true
  try {
    const data = await api(`/admin/users?q=${encodeURIComponent(q.value)}`)
    items.value = data.items
    total.value = data.total
    error.value = ''
  } finally {
    loading.value = false
  }
}

function fail(e: any) {
  error.value = e?.body?.message ?? '操作失败，刷新后重试'
}

async function toggleBan(u: any) {
  if (acting.value) return
  acting.value = u.id
  error.value = ''
  try {
    await api(`/admin/users/${u.id}/ban`, { method: 'PATCH', body: { ban: u.status !== 'BANNED' } })
    await load()
  } catch (e) {
    fail(e)
  } finally {
    acting.value = ''
  }
}

async function setRole(u: any, role: string) {
  if (acting.value) return
  acting.value = u.id
  error.value = ''
  try {
    await api(`/admin/users/${u.id}/role`, { method: 'PATCH', body: { role } })
    await load()
  } catch (e) {
    fail(e)
  } finally {
    acting.value = ''
  }
}
onMounted(load)
</script>

<template>
  <main class="wrap">
    <h1 class="page-title">用户管理</h1>
    <div class="toolbar">
      <input v-model="q" class="field" style="max-width: 260px;" placeholder="搜邮箱/昵称" @keydown.enter="load" />
      <button class="btn" :class="{ 'is-busy': loading }" :disabled="loading" @click="load">
        <span v-if="loading" class="spinner" aria-hidden="true" />
        {{ loading ? '搜索中…' : '搜索' }}
      </button>
      <span class="muted">共 {{ total }} 人</span>
    </div>
    <p v-if="error" class="err anim-shake">{{ error }}</p>

    <div class="table-wrap">
      <table class="table">
        <thead><tr><th>昵称</th><th>邮箱</th><th>角色</th><th>状态</th><th>便签/画布</th><th>操作</th></tr></thead>
        <tbody class="stagger">
          <tr v-for="u in items" :key="u.id">
            <td :title="u.name">
              {{ u.name }}<span v-if="isSelf(u)" class="me">（我）</span>
            </td>
            <td :title="u.email">{{ u.email }}</td>
            <td>{{ u.role }}</td>
            <td>{{ u.status }}</td>
            <td>{{ u._count.notes }} / {{ u._count.ownedCanvases }}</td>
            <td class="actions">
              <button
                class="btn"
                :class="[u.role === 'ADMIN' && !isSelf(u) ? 'btn--danger' : '', { 'is-busy': acting === u.id }]"
                :disabled="isSelf(u) || !!acting"
                :title="isSelf(u) ? '不能修改自己的角色' : ''"
                @click="setRole(u, u.role === 'ADMIN' ? 'USER' : 'ADMIN')"
              >
                <span v-if="acting === u.id" class="spinner spinner--sm" aria-hidden="true" />
                {{ u.role === 'ADMIN' ? '降为用户' : '升管理员' }}
              </button>
              <button
                class="btn"
                :class="[u.status === 'BANNED' || isSelf(u) ? '' : 'btn--danger', { 'is-busy': acting === u.id }]"
                :disabled="isSelf(u) || !!acting"
                :title="isSelf(u) ? '不能封禁自己的账号' : ''"
                @click="toggleBan(u)"
              >
                {{ u.status === 'BANNED' ? '解封' : '封禁' }}
              </button>
            </td>
          </tr>
          <tr v-if="!items.length && !loading">
            <td colspan="6" class="muted empty">没有匹配的用户</td>
          </tr>
        </tbody>
      </table>
    </div>
  </main>
</template>

<style scoped>
.empty { text-align: center; padding: 26px 12px; }
.err { color: var(--danger); font-size: 13px; margin: -8px 0 12px; }
.me { margin-left: 2px; font-size: 12.5px; color: var(--ink-light); }
</style>
