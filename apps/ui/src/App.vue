<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { connectWs, disconnectWs, onLiveEvent } from '@/api/ws'
import { useAppStore } from '@/stores/app'
import { useLoginStore } from '@/stores/login'

const route = useRoute()
const appStore = useAppStore()
const loginStore = useLoginStore()

let unsubscribe: (() => void) | undefined

onMounted(() => {
  connectWs()
  unsubscribe = onLiveEvent((event) => {
    loginStore.handleEvent(event)
    if (event.kind === 'login.succeeded' || event.kind === 'instance.status_changed') {
      void appStore.refresh()
    }
  })
})

onUnmounted(() => {
  unsubscribe?.()
  disconnectWs()
})
</script>

<template>
  <el-container class="app-layout">
    <el-aside width="200px">
      <div class="brand">
        <span class="brand-name">LiveBuddy</span>
        <span class="brand-sub">播伴</span>
      </div>
      <el-menu router :default-active="route.path" class="side-menu">
        <el-menu-item index="/">总览</el-menu-item>
        <el-menu-item index="/about">关于</el-menu-item>
      </el-menu>
    </el-aside>
    <el-container>
      <el-header class="app-header">多平台直播间自动化助手</el-header>
      <el-main>
        <router-view />
      </el-main>
    </el-container>
  </el-container>
</template>

<style scoped>
.app-layout {
  height: 100%;
}

.brand {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 20px 16px 12px;
}

.brand-name {
  font-size: 18px;
  font-weight: 600;
}

.brand-sub {
  font-size: 12px;
  color: #909399;
}

.side-menu {
  border-right: none;
}

.app-header {
  display: flex;
  align-items: center;
  background: #fff;
  border-bottom: 1px solid #e4e7ed;
  font-size: 14px;
  color: #606266;
}
</style>
