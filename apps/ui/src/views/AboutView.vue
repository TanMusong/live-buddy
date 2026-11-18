<script setup lang="ts"></script>

<template>
  <div>
    <div class="page-head">
      <div>
        <h1 class="title">关于 LiveBuddy</h1>
        <div class="subtitle">多平台直播间自动化助手 · 播伴</div>
      </div>
    </div>

    <div class="panel">
      <p>通过无头浏览器持续监测直播间，提供欢迎、感谢礼物、轮播消息与 AI 自动回复等能力。</p>
      <p>支持桌面端（Electron）与 Docker 端部署，多直播间独立监控、独立登录会话。</p>
      <p class="muted">当前为骨架与配置阶段，直播监控业务仍在开发中。</p>
    </div>
  </div>
</template>

<style scoped>
.page-head {
  margin-bottom: 24px;
}

.title {
  margin: 0;
  font-size: 23px;
  font-weight: 650;
  letter-spacing: -0.4px;
}

.subtitle {
  margin-top: 7px;
  font-size: 12px;
  color: var(--lb-muted);
}

.panel {
  border: 1px solid var(--lb-border);
  background: var(--lb-panel);
  border-radius: var(--lb-radius);
  padding: 18px 20px;
  font-size: 12px;
  line-height: 1.9;
  color: #c5c9d2;
  max-width: 720px;
}

.panel p {
  margin: 0 0 6px;
}

.muted {
  color: var(--lb-muted);
}
</style>
