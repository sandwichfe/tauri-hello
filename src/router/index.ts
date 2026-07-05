import { createRouter, createWebHashHistory } from 'vue-router';
import MainView from '../views/MainView.vue';
import FileClassifierView from '../views/FileClassifierView.vue';

const routes = [
  {
    path: '/',
    name: 'main',
    component: MainView
  },
  {
    path: '/emby',
    name: 'emby',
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
