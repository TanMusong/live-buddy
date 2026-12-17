<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { connectWs, disconnectWs, onLiveEvent } from '@/api/ws'
import EnvironmentOverlay from '@/components/EnvironmentOverlay.vue'
import { useAppStore } from '@/stores/app'
import { useLoginStore } from '@/stores/login'

const route = useRoute()
const appStore = useAppStore()
const loginStore = useLoginStore()

let unsubscribe: (() => void) | undefined

const pageTitle = computed(() => (route.meta.title as string | undefined) ?? '直播实例')
const healthy = computed(() => Boolean(appStore.health) && !appStore.error)
const instanceCount = computed(() => appStore.instances.length)

onMounted(() => {
  void appStore.refresh()
  connectWs()
  unsubscribe = onLiveEvent((event) => {
    loginStore.handleEvent(event)
    if (
      event.kind === 'login.succeeded' ||
      event.kind === 'instance.status_changed' ||
      event.kind === 'live.status_changed'
    ) {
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
  <div class="app">
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-mark">
          <img class="brand-icon" src="/icon.svg" alt="LiveBuddy" />
        </div>
        <div class="brand-name">Live<span>Buddy</span></div>
      </div>

      <div class="nav-label">工作区</div>
      <nav class="nav">
        <router-link to="/" class="nav-item" :class="{ active: route.path === '/' }">
          <i class="fa-solid fa-video"></i>
          直播实例
          <span class="nav-count">{{ instanceCount }}</span>
        </router-link>
      </nav>

      <div class="nav-label nav-label-gap">系统</div>
      <nav class="nav">
        <router-link to="/status" class="nav-item" :class="{ active: route.path === '/status' }">
          <i class="fa-solid fa-chart-line"></i>
          状态
        </router-link>
        <router-link to="/logs" class="nav-item" :class="{ active: route.path === '/logs' }">
          <i class="fa-solid fa-file-lines"></i>
          日志
        </router-link>
        <router-link
          to="/settings"
          class="nav-item"
          :class="{ active: route.path === '/settings' }"
        >
          <i class="fa-solid fa-gear"></i>
          设置
        </router-link>
      </nav>

      <div class="sidebar-spacer"></div>
    </aside>

    <main class="main">
      <header class="topbar">
        <div class="crumb">
          工作区 <span class="crumb-sep">/</span> <b>{{ pageTitle }}</b>
        </div>
        <div class="system-pill" :class="{ bad: !healthy }">
          <span class="dot"></span>
          {{ healthy ? '服务运行正常' : '服务未连接' }}
        </div>
      </header>

      <section class="content">
        <router-view />
      </section>
    </main>

    <!-- 环境组件（Chromium）未就绪时全界面模糊遮罩（D7/D31） -->
    <EnvironmentOverlay />
  </div>
</template>

<style scoped>
.app {
  display: flex;
  height: 100vh;
  overflow: hidden;
  background: var(--lb-bg);
}

.sidebar {
  width: 238px;
  flex: 0 0 238px;
  background: var(--lb-sidebar);
  border-right: 1px solid var(--lb-border-soft);
  display: flex;
  flex-direction: column;
  padding: 22px 14px 14px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 2px 10px 26px;
}

.brand-mark {
  width: 34px;
  height: 34px;
  border-radius: 11px;
  display: grid;
  place-items: center;
  box-shadow: 0 5px 20px rgba(112, 94, 220, 0.25);
}

/* 图标自带背景且为矩形画布：不设背景色，圆角切在图标上 */
.brand-mark .brand-icon {
  width: 34px;
  height: 34px;
  border-radius: 11px;
  display: block;
}

.brand-name {
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.2px;
}

.brand-name span {
  color: #9a91ff;
  font-weight: 500;
}

.nav-label {
  color: #69707d;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 1.2px;
  padding: 8px 12px 9px;
  text-transform: uppercase;
}

.nav-label-gap {
  margin-top: 22px;
}

.nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nav-item {
  height: 42px;
  padding: 0 12px;
  display: flex;
  align-items: center;
  gap: 12px;
  color: #a1a6b1;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
}

.nav-item svg {
  width: 17px;
  height: 17px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.7;
}

.nav-item i {
  width: 17px;
  font-size: 15px;
  text-align: center;
}

.nav-item:hover {
  background: var(--lb-panel-hover);
  color: var(--lb-text);
}

.nav-item.active {
  color: #e6e3ff;
  background: var(--lb-accent-soft);
  box-shadow: inset 2px 0 0 var(--lb-accent);
}

.nav-item.active svg {
  color: #a49aff;
}

.nav-count {
  margin-left: auto;
  font-size: 11px;
  color: #858b99;
  background: #252932;
  padding: 2px 7px;
  border-radius: 20px;
}

.sidebar-spacer {
  flex: 1;
}

.main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.topbar {
  height: 58px;
  border-bottom: 1px solid var(--lb-border-soft);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 30px;
  flex-shrink: 0;
}

.crumb {
  font-size: 12px;
  color: var(--lb-muted);
  display: flex;
  gap: 9px;
  align-items: center;
}

.crumb b {
  color: #d6d8df;
  font-weight: 500;
}

.crumb-sep {
  color: #535965;
}

.system-pill {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 11px;
  color: #9ba2ae;
  border: 1px solid #292e37;
  background: #171a20;
  border-radius: 20px;
  padding: 6px 10px;
}

.system-pill .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--lb-green);
  box-shadow: 0 0 7px rgba(78, 203, 145, 0.35);
}

.system-pill.bad .dot {
  background: var(--lb-red);
  box-shadow: 0 0 7px rgba(237, 119, 126, 0.35);
}

.content {
  flex: 1;
  overflow: auto;
  padding: 30px 34px 30px;
}
</style>
