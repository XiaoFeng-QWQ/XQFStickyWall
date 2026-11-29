<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useCanvasStore } from '../stores/canvas'
import { useAuthStore } from '../stores/auth'
import InfiniteCanvas from '../components/canvas/InfiniteCanvas.vue'
import RemoteCursor from '../components/canvas/RemoteCursor.vue'
import Toolbar from '../components/canvas/Toolbar.vue'
import WallPanel from '../components/canvas/WallPanel.vue'

const route = useRoute()
const router = useRouter()
const store = useCanvasStore()
const auth = useAuthStore()
const err = ref('')
const showWall = ref(false)
const isGuest = computed(() => !auth.isLoggedIn)
const loginHref = computed(() => ({ path: '/login', query: { redirect: route.fullPath } }))

/**
 * 进墙遮罩：join 是异步的（要等 socket 回快照），中间本来是一张空白纸。
 * 现在先盖一层「正在把这面墙摊开…」，快照到了再淡出，墙内容同时淡入。
 * 保底 240ms，避免本地快的时候闪一下就没。
 */
const joining = ref(true)
const MIN_COVER_MS = 240

onMounted(async () => {
  const started = performance.now()
  const r = await store.join(route.params.id as string)
  if (!r.ok) {
    err.value = r.code === 'FORBIDDEN' ? '没有权限进入这面墙' : r.code === 'NOT_FOUND' ? '墙不存在' : '进入失败'
  }
  // 先把错误卡片/便签画到遮罩下面，再让遮罩淡出
  const rest = MIN_COVER_MS - (performance.now() - started)
  if (rest > 0) await new Promise((res) => window.setTimeout(res, rest))
  await nextTick()
  joining.value = false
})

watch(
  () => store.dissolved,
  (v) => {
    if (!v) return
    store.leave()
    router.replace('/')
  },
)

watch(
  () => store.accessLost,
  (v) => {
    if (!v) return
    // 不要把用户直接踢去登录页/大厅：留在原地给一句话，说清楚为什么进不去
    err.value = store.accessLostReason === 'visibility'
      ? '这面墙已经改成私密了，你不在成员里'
      : '你已经被移出这面墙了'
    store.leave()
  },
)

onBeforeUnmount(() => store.leave())
</script>

<template>
  <div class="canvas-page" :class="{ 'canvas-page--in': !joining }">
    <div v-if="err" class="card err">
      <p>{{ err }}</p>
      <router-link v-if="isGuest" class="btn btn--accent" :to="loginHref">登录后再试</router-link>
      <button v-else class="btn" @click="router.push('/')">回到我的墙</button>
    </div>
    <template v-else>
      <Toolbar @open-wall="showWall = true" />
      <div v-if="!store.connected" class="reconnect" role="status">连接断开，正在重连…</div>
      <InfiniteCanvas />
      <RemoteCursor v-if="store.showCursors" />
      <WallPanel v-if="showWall" @close="showWall = false" />
    </template>
  </div>

  <Transition name="cover">
    <div v-if="joining" class="cover" role="status" aria-live="polite">
      <div class="cover__card">
        <div class="cover__row">
          <span class="spinner" aria-hidden="true"></span>
          <span>正在把这面墙摊开…</span>
        </div>
        <p v-if="!store.connected" class="cover__hint">连接断了，正在重连…</p>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.reconnect {
  position: absolute;
  top: 62px;
  left: 50%;
  transform: translateX(-50%) rotate(-0.5deg);
  z-index: 30;
  padding: 6px 16px;
  background: var(--accent-pink);
  border: 2.5px solid var(--line);
  border-radius: var(--sketch-sm);
  box-shadow: var(--shadow);
  font-size: 13px;
}
.err {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%) rotate(-1deg);
  display: grid;
  gap: 12px;
  text-align: center;
}

/* 墙内容淡入：只动 opacity / scale，别碰相机的 transform */
.canvas-page--in { animation: wallIn 0.22s ease-out backwards; }
@keyframes wallIn {
  from { opacity: 0; scale: 1.01; }
  to { opacity: 1; scale: 1; }
}

/* 遮罩：盖住 join 那段空白，快照到了再淡出 */
.cover {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: grid;
  place-items: center;
  background: var(--paper);
}
.cover__card {
  display: grid;
  gap: 6px;
  padding: 12px 20px;
  background: #fffdf7;
  border: 2.5px solid var(--line);
  border-radius: var(--sketch-sm);
  box-shadow: var(--shadow);
  font-family: var(--font-hand);
  font-size: 16px;
  transform: rotate(-0.6deg);
}
.cover__row { display: flex; align-items: center; gap: 10px; }
.cover__hint { font-family: var(--font-body); font-size: 12.5px; color: var(--ink-light); }
.cover-enter-active { transition: opacity 0.12s ease; }
.cover-leave-active { transition: opacity 0.22s ease; }
.cover-enter-from,
.cover-leave-to { opacity: 0; }
</style>
