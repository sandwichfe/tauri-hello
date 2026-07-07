<script setup lang="ts">
import { computed } from 'vue';
import type { Component } from 'vue';
import { RouterLink, RouterView, useRoute } from 'vue-router';
import {
  Connection,
  FolderOpened,
  Monitor,
  Setting,
  VideoCamera
} from '@element-plus/icons-vue';

const route = useRoute();

const navItems: Array<{ path: string; label: string; icon: Component }> = [
  { path: '/git-proxy', label: 'Git 代理', icon: Connection },
  { path: '/resources', label: '资源管理', icon: FolderOpened },
  { path: '/video-converter', label: '视频转换', icon: VideoCamera },
  { path: '/emby', label: 'Emby', icon: Monitor },
  { path: '/settings', label: '设置', icon: Setting }
];

// Keep the title driven by route meta so the shell stays decoupled from feature pages.
const currentTitle = computed(() => String(route.meta.title || '工具箱'));
</script>

<template>
  <el-container class="app-shell">
    <el-header class="app-header">
      <div class="app-brand">Tauri 工具箱</div>
      <div class="app-title">{{ currentTitle }}</div>
    </el-header>

    <el-container class="app-body">
      <el-aside class="app-sidebar" width="56px">
        <nav class="app-nav" aria-label="Main modules">
          <el-tooltip
            v-for="item in navItems"
            :key="item.path"
            :content="item.label"
            placement="right"
            :show-after="200"
            :hide-after="0"
          >
            <RouterLink
              :to="item.path"
              class="app-nav-item"
              :class="{ 'is-active': route.path === item.path }"
              :aria-label="item.label"
            >
              <el-icon>
                <component :is="item.icon" />
              </el-icon>
            </RouterLink>
          </el-tooltip>
        </nav>
      </el-aside>

      <el-main class="app-main">
        <RouterView />
      </el-main>
    </el-container>
  </el-container>
</template>

<style scoped>
.app-shell {
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  color: #1f2937;
  background: #f3f4f6;
  user-select: none;
  -webkit-user-select: none;
  -moz-user-select: none;
  -ms-user-select: none;
}

.app-header {
  display: flex;
  align-items: center;
  gap: 24px;
  height: 48px;
  flex: 0 0 48px;
  padding: 0 18px;
  border-bottom: 1px solid #d9dee8;
  background: #ffffff;
  box-sizing: border-box;
}

.app-brand {
  width: 172px;
  font-size: 15px;
  font-weight: 700;
  color: #111827;
}

.app-title {
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
  color: #4b5563;
}

.app-body {
  overflow: hidden;
  min-height: 0;
  flex: 1;
}

.app-sidebar {
  width: 56px;
  flex: 0 0 56px;
  overflow: hidden;
  border-right: 1px solid #d9dee8;
  background: #ffffff;
  box-sizing: border-box;
}

.app-nav {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  width: 56px;
  height: 100%;
  padding: 8px 0;
  box-sizing: border-box;
}

.app-nav-item {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 6px;
  box-sizing: border-box;
  color: #4b5563;
  text-decoration: none;
  transition: background-color 0.18s ease, color 0.18s ease;
}

.app-nav-item:hover {
  background: #f3f6fb;
  color: #2563eb;
}

.app-nav-item.is-active {
  background: #e8f0ff;
  color: #2563eb;
}

.app-nav-item :deep(.el-icon) {
  font-size: 19px;
}

.app-main {
  min-width: 0;
  min-height: 0;
  padding: 0;
  overflow: hidden;
  background: #f8fafc;
}

</style>
