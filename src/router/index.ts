import { createRouter, createWebHashHistory } from 'vue-router';
import EmbyClient from '../views/emby/EmbyClient.vue';

// 当前应用仅保留 Emby，各页面直接由 App.vue 的 RouterView 渲染。
const routes = [
  {
    path: '/',
    name: 'main',
    redirect: '/emby',
  },
  {
    path: '/emby',
    name: 'emby',
    component: EmbyClient
  },
  // Emby 子页面直接复用 EmbyClient，由组件根据当前路由切换内容。
  {
    path: '/emby/login',
    name: 'emby-login',
    component: EmbyClient
  },
  {
    path: '/emby/media/:itemId',
    name: 'emby-media',
    component: EmbyClient
  },
  {
    path: '/emby/person/:personId',
    name: 'emby-person',
    component: EmbyClient
  },
  {
    path: '/emby/favorites/people',
    name: 'emby-favorite-people',
    component: EmbyClient
  },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes
});

export default router;
