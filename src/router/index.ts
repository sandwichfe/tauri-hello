import { createRouter, createWebHashHistory } from 'vue-router';
import MainView from '../views/MainView.vue';
import FileClassifierView from '../views/FileClassifierView.vue';
import GitProxyManager from '../views/GitProxyManager.vue';
import ResourceManager from '../views/ResourceManager.vue';
import VideoConverter from '../views/VideoConverter.vue';
import EmbyClient from '../views/EmbyClient.vue';
import SettingsView from '../views/SettingsView.vue';

const routes = [
  {
    path: '/',
    name: 'main',
    component: MainView,
    redirect: '/git-proxy',
    children: [
      {
        path: 'git-proxy',
        name: 'git-proxy',
        component: GitProxyManager,
        meta: { title: 'Git 代理' }
      },
      {
        path: 'resources',
        name: 'resources',
        component: ResourceManager,
        meta: { title: '资源管理' }
      },
      {
        path: 'video-converter',
        name: 'video-converter',
        component: VideoConverter,
        meta: { title: '视频转换' }
      },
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
      {
        path: 'settings',
        name: 'settings',
        component: SettingsView,
        meta: { title: '设置' }
      }
    ]
  },
  {
    path: '/file-classifier',
    name: 'file-classifier',
    component: FileClassifierView
  }
];

const router = createRouter({
  history: createWebHashHistory(),
  routes
});

export default router;
