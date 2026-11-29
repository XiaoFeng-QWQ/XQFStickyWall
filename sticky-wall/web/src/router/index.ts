import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', component: () => import('../views/Login.vue') },
    { path: '/register', component: () => import('../views/Register.vue') },
    { path: '/oauth', component: () => import('../views/OAuth.vue') },
    { path: '/reset', component: () => import('../views/ResetPassword.vue') },
    { path: '/verify', component: () => import('../views/VerifyEmail.vue') },
    { path: '/settings', component: () => import('../views/Settings.vue'), meta: { auth: true } },
    { path: '/', component: () => import('../views/Dashboard.vue'), meta: { auth: true } },
    // 公共墙：不登录也能看，进墙后由服务端判断角色（游客只读）
    { path: '/canvas/:id', component: () => import('../views/CanvasView.vue') },
    {
      path: '/public',
      // 便捷分享入口：解析出内置公共墙后跳过去
      component: () => import('../views/PublicEntry.vue'),
    },
    { path: '/invite/:token', component: () => import('../views/InviteAccept.vue'), meta: { auth: true } },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  if (!auth.loaded) await auth.fetchMe()
  if (to.meta.auth && !auth.isLoggedIn) return { path: '/login', query: { redirect: to.fullPath } }
  if ((to.path === '/login' || to.path === '/register') && auth.isLoggedIn) return { path: '/' }
})

export default router
