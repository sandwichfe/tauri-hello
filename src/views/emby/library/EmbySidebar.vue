<script setup lang="ts">
import { Folder, User, VideoCamera } from '@element-plus/icons-vue';
import type { EmbyItem } from '../shared/EmbyClient.types';

type SidebarCount = number | null | undefined;

const props = defineProps<{
  libraries: EmbyItem[];
  libraryCounts: Record<string, number | null>;
  favoriteMovieCount?: number | null;
  favoritePeopleCount?: number | null;
  activeLibraryId: string;
  favoriteMoviesActive: boolean;
  favoritePeopleActive: boolean;
  loading: boolean;
}>();

const emit = defineEmits<{
  (event: 'select-library', libraryId: string): void;
  (event: 'select-favorite-movies'): void;
  (event: 'select-favorite-people'): void;
}>();

// 数量尚未返回和请求失败使用不同占位，避免用户把失败状态误认为仍在加载。
const formatCount = (count: SidebarCount) => {
  if (count === undefined) return '...';
  if (count === null) return '--';
  return String(count);
};

// Views 接口若已携带 ChildCount 则先展示，独立统计返回后再替换为递归媒体总数。
const getLibraryCount = (library: EmbyItem) => {
  const count = props.libraryCounts[library.Id];
  if (count === undefined && typeof library.ChildCount === 'number') {
    return library.ChildCount;
  }
  return count;
};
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
        <span class="library-count">{{ formatCount(getLibraryCount(library)) }}</span>
      </button>
    </template>

    <!-- “我喜欢的”使用独立分组，与上方媒体库导航保持清晰层级。 -->
    <div class="favorites-section">
      <div class="favorites-title">我喜欢的</div>
      <button
        :class="['library-button', { active: favoriteMoviesActive }]"
        type="button"
        :disabled="loading"
        @click="emit('select-favorite-movies')"
      >
        <el-icon><VideoCamera /></el-icon>
        <span class="library-name">影片</span>
        <span class="library-count">{{ formatCount(favoriteMovieCount) }}</span>
      </button>
      <button
        :class="['library-button', { active: favoritePeopleActive }]"
        type="button"
        :disabled="loading"
        @click="emit('select-favorite-people')"
      >
        <el-icon><User /></el-icon>
        <span class="library-name">演员</span>
        <span class="library-count">{{ formatCount(favoritePeopleCount) }}</span>
      </button>
    </div>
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

.favorites-section {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid #dcdfe6;
}

.favorites-title {
  padding: 0 10px 8px;
  color: #606266;
  font-size: 13px;
  font-weight: 600;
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
