<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { connectWs, disconnectWs, onLiveEvent } from '@/api/ws'
import { useAppStore } from '@/stores/app'
import { useLoginStore } from '@/stores/login'

const route = useRoute()
const appStore = useAppStore()
const loginStore = useLoginStore()

let unsubscribe: (() => void) | undefined

const pageTitle = computed(() => {
  switch (route.path) {
    case '/settings':
      return '设置'
    case '/about':
      return '关于'
    default:
      return '直播实例'
  }
})
const healthy = computed(() => Boolean(appStore.health) && !appStore.error)
const instanceCount = computed(() => appStore.instances.length)

onMounted(() => {
  void appStore.refresh()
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
  <div class="app">
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-mark">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="white"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M8 5.5 18 12 8 18.5z" />
            <path d="M4.5 3.5v17" opacity=".45" />
          </svg>
        </div>
        <div class="brand-name">Live<span>Buddy</span></div>
      </div>

      <div class="nav-label">工作区</div>
      <nav class="nav">
        <router-link to="/" class="nav-item" :class="{ active: route.path === '/' }">
          <svg viewBox="0 0 24 24">
            <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
            <path d="M8 8h8M8 12h5M8 16h3" />
          </svg>
          直播实例
          <span class="nav-count">{{ instanceCount }}</span>
        </router-link>
      </nav>

      <div class="nav-label nav-label-gap">系统</div>
      <nav class="nav">
        <router-link
          to="/settings"
          class="nav-item"
          :class="{ active: route.path === '/settings' }"
        >
          <svg viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="3" />
            <path
              d="M19.2 14.4a1.6 1.6 0 0 0 .3 1.8l.1.1-1.6 1.6-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.4v.2h-2.2v-.2a1.6 1.6 0 0 0-1-1.4 1.6 1.6 0 0 0-1.8.3l-.1.1-1.6-1.6.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.4-1H7v-2.2h.2a1.6 1.6 0 0 0 1.4-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1 1.6-1.6.1.1a1.6 1.6 0 0 0 1.8.3 1.6 1.6 0 0 0 1-1.4V6h2.2v.2a1.6 1.6 0 0 0 1 1.4 1.6 1.6 0 0 0 1.8-.3l.1-.1 1.6 1.6-.1.1a1.6 1.6 0 0 0-.3 1.8 1.6 1.6 0 0 0 1.4 1h.2v2.2H21a1.6 1.6 0 0 0-1.4 1z"
            />
          </svg>
          设置
        </router-link>
        <router-link to="/about" class="nav-item" :class="{ active: route.path === '/about' }">
          <svg viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5M12 7.8v.1" />
          </svg>
          关于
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
  background: linear-gradient(145deg, #9789ff, #6556d9);
  box-shadow: 0 5px 20px rgba(112, 94, 220, 0.25);
}

.brand-mark svg {
  width: 19px;
  height: 19px;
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
  padding: 30px 34px 36px;
}
</style>
