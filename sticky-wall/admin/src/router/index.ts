import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/login', component: () => import('../views/Login.vue') },
    { path: '/', component: () => import('../views/Dashboard.vue'), meta: { admin: true } },
    { path: '/users', component: () => import('../views/Users.vue'), meta: { admin: true } },
    { path: '/canvases', component: () => import('../views/Canvases.vue'), meta: { admin: true } },
    { path: '/reports', component: () => import('../views/Reports.vue'), meta: { admin: true } },
    { path: '/settings', component: () => import('../views/Settings.vue'), meta: { admin: true } },
    { path: '/audit', component: () => import('../views/AuditLog.vue'), meta: { admin: true } },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  if (!auth.loaded) await auth.fetchMe()
  if (to.meta.admin && !auth.isAdmin) return { path: '/login' }
  if (to.path === '/login' && auth.isAdmin) return { path: '/' }
})

export default router
