<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from './stores/auth'
import ConfirmDialog from './components/ConfirmDialog.vue'

const auth = useAuthStore()
const router = useRouter()
const askLogout = ref(false)

const links = [
  { to: '/', label: '仪表盘' },
  { to: '/users', label: '用户' },
  { to: '/canvases', label: '画布' },
  { to: '/reports', label: '举报' },
  { to: '/settings', label: '配置' },
  { to: '/audit', label: '审计' },
]

function confirmLogout() {
  askLogout.value = false
  auth.logout()
  router.replace('/login')
}
</script>

<template>
  <div class="shell">
    <nav v-if="auth.isAdmin" class="nav">
      <span class="nav__brand">XQFStickyWall · 管理台</span>
      <router-link v-for="l in links" :key="l.to" class="nav__link" :to="l.to">{{ l.label }}</router-link>
      <span class="spacer" />
      <span class="muted nav__user">{{ auth.user?.name }}</span>
      <button class="btn" @click="askLogout = true">退出</button>
    </nav>
    <router-view />

    <ConfirmDialog
      :open="askLogout"
      title="退出管理台？"
      message="退出后需要重新输入管理员账号和密码才能进来。"
      confirm-text="退出"
      cancel-text="再想想"
      danger
      @confirm="confirmLogout"
      @cancel="askLogout = false"
    />
  </div>
</template>

<style scoped>
.shell { min-height: 100vh; }
.nav {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  padding: 12px 20px;
  background: var(--paper-deep);
  border-bottom: 2.5px solid var(--line);
}
.nav__brand { font-family: var(--font-hand); font-size: 20px; margin-right: 12px; }
.nav__link { padding: 4px 10px; text-decoration: none; border-radius: var(--sketch-sm); }
.nav__link.router-link-exact-active { background: var(--accent-yellow); }
.nav__user { max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.spacer { flex: 1; }
</style>
