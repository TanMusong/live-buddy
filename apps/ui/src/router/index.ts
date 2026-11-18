import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'home',
      component: () => import('../views/HomeView.vue'),
      meta: { title: '直播实例' }
    },
    {
      path: '/instances/new',
      name: 'instance-new',
      component: () => import('../views/CreateInstanceView.vue'),
      meta: { title: '创建实例' }
    },
    {
      path: '/instances/:id',
      name: 'instance-settings',
      component: () => import('../views/InstanceSettingsView.vue'),
      meta: { title: '实例设置' }
    },
    {
      path: '/settings',
      name: 'settings',
      component: () => import('../views/SettingsView.vue'),
      meta: { title: '设置' }
    }
  ]
})
