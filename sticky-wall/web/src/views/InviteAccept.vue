<script setup lang="ts">
import { useRouter } from 'vue-router'

const router = useRouter()
</script>

<template>
  <main class="auth">
    <div class="card auth__card" style="text-align: center;">
      <h1 class="auth__title">邀请链接已经停用</h1>
      <p class="muted">现在改成由墙主在「这面墙」面板里填你的注册邮箱，直接把你拉进来。</p>
      <p class="muted" style="font-size: 13px;">如果你有链接但进不来，找墙主要个成员位就行。</p>
      <button class="btn auth__submit" style="margin-top: 14px;" @click="router.push('/')">回到我的墙</button>
    </div>
  </main>
</template>
