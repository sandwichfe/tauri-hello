import { createRouter, createWebHashHistory } from 'vue-router';
import MainView from '../views/layout/MainView.vue';
import EmbyClient from '../views/emby/EmbyClient.vue';

const routes = [
  {
    path: '/',
    name: 'main',
    component: MainView,
    redirect: '/emby',
    children: [
      {
        path: 'emby',
        name: 'emby',
        component: EmbyClient,
        meta: { title: 'Emby' }
      },
      // Emby 的子页面仍挂在主布局内，由 EmbyClient 根据当前路由切换内容。
      {
        path: 'emby/login',
        name: 'emby-login',
        component: EmbyClient,
        meta: { title: 'Emby' }
      },
      {
        path: 'emby/media/:itemId',
        name: 'emby-media',
        component: EmbyClient,
        meta: { title: 'Emby' }
      },
      {
        path: 'emby/person/:personId',
        name: 'emby-person',
        component: EmbyClient,
        meta: { title: 'Emby' }
      },
      {
        path: 'emby/favorites/people',
        name: 'emby-favorite-people',
        component: EmbyClient,
        meta: { title: 'Emby' }
      },
    ]
  },
];

const router = createRouter({
  history: createWebHashHistory(),
  routes
});

export default router;
