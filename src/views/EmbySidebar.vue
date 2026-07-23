<script setup lang="ts">
import { Folder, Star } from '@element-plus/icons-vue';
import type { EmbyItem } from './EmbyClient.types';

defineProps<{
  libraries: EmbyItem[];
  activeLibraryId: string;
  favoritesActive: boolean;
  loading: boolean;
}>();

const emit = defineEmits<{
  (event: 'select-library', libraryId: string): void;
  (event: 'select-favorites'): void;
}>();
</script>

<template>
  <aside class="emby-sidebar">
    <div class="sidebar-head">
      <div class="sidebar-title">媒体库</div>
    </div>

    <div v-if="loading" class="sidebar-status">媒体库加载中...</div>
    <div v-else-if="libraries.length === 0" class="sidebar-status">暂无媒体库</div>
    <template v-else>
      <button
        v-for="library in libraries"
        :key="library.Id"
        :class="['library-button', { active: activeLibraryId === library.Id }]"
        type="button"
        @click="emit('select-library', library.Id)"
      >
        <el-icon><Folder /></el-icon>
        <span class="library-name">{{ library.Name }}</span>
        <span v-if="typeof library.ChildCount === 'number'" class="library-count">{{ library.ChildCount }}</span>
      </button>
    </template>

    <!-- Favorites stays at the bottom of the media-library navigation and queries all visible libraries. -->
    <button
      :class="['library-button', { active: favoritesActive }]"
      type="button"
      :disabled="loading"
      @click="emit('select-favorites')"
    >
      <el-icon><Star /></el-icon>
      <span class="library-name">我喜欢的</span>
    </button>
  </aside>
</template>

<style scoped>
.emby-sidebar {
  min-width: 0;
  padding: 14px 10px;
  box-sizing: border-box;
  border-right: 1px solid #ebeef5;
  background: #f7f8fa;
  overflow-y: auto;
}

.sidebar-head {
  display: flex;
  align-items: center;
  padding: 0 6px 12px;
}

.sidebar-title {
  font-size: 15px;
  font-weight: 600;
  color: #303133;
}

.sidebar-status {
  padding: 12px 8px;
  font-size: 13px;
  color: #909399;
}

.library-button {
  width: 100%;
  height: 38px;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 0 10px;
  margin-bottom: 4px;
  border: none;
  border-radius: 6px;
  color: #303133;
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.library-button:hover {
  background: #edf4ff;
  color: #409eff;
}

.library-button.active {
  background: #e8f2ff;
  color: #1677ff;
}

.library-button:disabled {
  color: #c0c4cc;
  cursor: not-allowed;
  background: transparent;
}

.library-button .el-icon {
  flex-shrink: 0;
  font-size: 18px;
}

.library-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.library-count {
  flex-shrink: 0;
  font-size: 12px;
  color: #909399;
}

@media (max-width: 720px) {
  .emby-sidebar {
    border-right: none;
    border-bottom: 1px solid #ebeef5;
    max-height: 190px;
  }
}
</style>
