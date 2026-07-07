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
      {
        path: 'settings',
        name: 'settings',
        component: SettingsView,
        meta: { title: '设置' }
      }
    ]
  },
  {
    path: '/emby',
    name: 'emby',
    component: MainView
  },
  // Emby 登录页独立路由，仍显示在主页面的 Emby Tab 容器内。
  {
    path: '/emby/login',
    name: 'emby-login',
    component: MainView
  },
  {
    path: '/emby/media/:itemId',
    name: 'emby-media',
    component: MainView
  },
  {
    path: '/emby/person/:personId',
    name: 'emby-person',
    component: MainView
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
