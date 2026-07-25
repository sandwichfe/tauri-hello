<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { ArrowDown, Check, Search, User } from '@element-plus/icons-vue';
import {
  IMAGE_STYLE_OPTIONS as imageStyleOptions,
  MEDIA_MARK_OPTIONS as mediaMarkOptions,
  MEDIA_STATUS_OPTIONS as mediaStatusOptions,
  MEDIA_TYPE_OPTIONS as mediaTypeOptions,
  SORT_BY_OPTIONS as sortByOptions,
  SORT_ORDER_OPTIONS as sortOrderOptions,
  VIDEO_TYPE_OPTIONS as videoTypeOptions,
} from '../shared/EmbyClient.constants';
import type { EmbyImageStyle } from '../shared/EmbyClient.types';

const props = defineProps<{
  title: string;
  currentUserName: string;
  disabled: boolean;
  mediaTotalText: string;
  posterLoading: boolean;
  mediaTypeFilter: string;
  mediaStatusFilter: string;
  mediaMarkFilter: string;
  videoTypeFilter: string;
  searchKeyword: string;
  productionYearFilter?: number;
  sortBy: string;
  sortOrder: string;
  imageStyle: EmbyImageStyle;
}>();

const emit = defineEmits<{
  (event: 'update:searchKeyword', value: string): void;
  (event: 'update:productionYearFilter', value?: number): void;
  (event: 'search'): void;
  (event: 'reset-search'): void;
  (event: 'logout'): void;
  (event: 'update-media-type', value: string): void;
  (event: 'update-media-status', value: string): void;
  (event: 'update-media-mark', value: string): void;
  (event: 'update-video-type', value: string): void;
  (event: 'update-production-year'): void;
  (event: 'update-sort-by', value: string): void;
  (event: 'update-sort-order', value: string): void;
  (event: 'update-image-style', value: string): void;
  (event: 'reset-query'): void;
}>();

const searchExpanded = ref(false);
const toolbarSearchInputRef = ref<{ focus: () => void } | null>(null);
const toolbarSearchRef = ref<HTMLElement | null>(null);
const filterPopoverVisible = ref(false);
const sortPopoverVisible = ref(false);
const layoutPopoverVisible = ref(false);

// 查询值仍由父组件统一管理，工具栏只代理输入控件的双向绑定。
const searchKeywordModel = computed({
  get: () => props.searchKeyword,
  set: (value: string) => emit('update:searchKeyword', value),
});
const productionYearModel = computed({
  get: () => props.productionYearFilter,
  set: (value?: number) => emit('update:productionYearFilter', value),
});
const currentUserTitle = computed(() => '当前用户：' + props.currentUserName);

const filterButtonText = computed(() => {
  const selectedFilters = [
    mediaTypeOptions.find((option) => option.value === props.mediaTypeFilter && option.value)?.label,
    mediaStatusOptions.find((option) => option.value === props.mediaStatusFilter && option.value)?.label,
    mediaMarkOptions.find((option) => option.value === props.mediaMarkFilter && option.value)?.label,
    videoTypeOptions.find((option) => option.value === props.videoTypeFilter && option.value)?.label,
    props.productionYearFilter ? String(props.productionYearFilter) : '',
  ].filter(Boolean);
  return selectedFilters.length > 0 ? selectedFilters.join(' / ') : '全部筛选';
});

// 搜索默认收起为图标，点击后展开并聚焦到输入框，保持右上角工具区简洁。
const expandToolbarSearch = async () => {
  searchExpanded.value = true;
  await nextTick();
  toolbarSearchInputRef.value?.focus();
};

// 点击工具栏搜索区域外的空白处时自动收回，避免展开态长期占位。
const handleDocumentPointerDown = (event: PointerEvent) => {
  if (!searchExpanded.value) return;
  const target = event.target as Node | null;
  if (target && toolbarSearchRef.value?.contains(target)) return;
  searchExpanded.value = false;
};

const resetSearch = () => {
  emit('update:searchKeyword', '');
  emit('reset-search');
};

const selectImageStyle = (value: string) => {
  layoutPopoverVisible.value = false;
  emit('update-image-style', value);
};

onMounted(() => document.addEventListener('pointerdown', handleDocumentPointerDown, true));
onBeforeUnmount(() => document.removeEventListener('pointerdown', handleDocumentPointerDown, true));
</script>

<template>
  <div class="media-toolbar">
    <h2>{{ title }}</h2>
    <!-- 顶部右侧只保留搜索和当前用户两个主要入口。 -->
    <div class="toolbar-actions">
      <div ref="toolbarSearchRef" class="toolbar-search">
        <!-- 直接使用按钮作为搜索触发节点，避免提示层影响图标盒尺寸。 -->
        <el-button
          v-if="!searchExpanded"
          :class="['toolbar-search-trigger', { active: searchKeyword.trim() }]"
          :icon="Search"
          :disabled="disabled"
          circle
          title="搜索媒体"
          aria-label="展开搜索"
          @click="expandToolbarSearch"
        />
        <!-- 搜索框从图标向左展开，保持右上操作入口集中。 -->
        <div v-else class="toolbar-search-field">
          <el-input
            ref="toolbarSearchInputRef"
            v-model="searchKeywordModel"
            aria-label="搜索媒体标题"
            placeholder="搜索标题、文件名"
            clearable
            :disabled="disabled"
            :prefix-icon="Search"
            @clear="resetSearch"
            @keyup.enter="emit('search')"
          >
            <template #append>
              <el-button :icon="Search" :disabled="disabled" @click="emit('search')">搜索</el-button>
            </template>
          </el-input>
        </div>
      </div>

      <!-- 用户入口集中展示登录信息，并保留退出登录操作。 -->
      <el-dropdown trigger="click" placement="bottom-end" :teleported="false" :popper-options="{ strategy: 'fixed' }">
        <!-- 用户按钮作为下拉菜单的直接锚点，确保点击和定位都落在同一节点。 -->
        <el-button class="toolbar-user-trigger" :icon="User" circle :title="currentUserTitle" :aria-label="currentUserTitle" />
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item disabled>{{ currentUserName }}</el-dropdown-item>
            <el-dropdown-item divided @click="emit('logout')">退出登录</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
  </div>

  <div class="media-query-bar">
    <!-- 筛选类入口继续收敛为下拉按钮，避免低频条件占用主工具栏空间。 -->
    <div class="query-control-row">
      <div class="query-filter-group">
        <el-popover v-model:visible="filterPopoverVisible" trigger="click" placement="bottom-start" width="420" popper-class="emby-query-popper" :teleported="false" :popper-options="{ strategy: 'fixed' }" :disabled="disabled">
          <template #reference>
            <el-button class="query-pill" :disabled="disabled"><span class="query-pill-label">筛选</span><span class="query-pill-text">{{ filterButtonText }}</span><el-icon><ArrowDown /></el-icon></el-button>
          </template>
          <div class="query-popover-panel">
            <div class="query-group">
              <div class="query-group-title">类型</div>
              <div class="query-option-grid">
                <button v-for="option in mediaTypeOptions" :key="option.value" :class="['query-option', { active: mediaTypeFilter === option.value }]" :disabled="disabled" type="button" @click="emit('update-media-type', option.value)">
                  <span>{{ option.label }}</span><el-icon v-if="mediaTypeFilter === option.value"><Check /></el-icon>
                </button>
              </div>
            </div>
            <div class="query-group">
              <div class="query-group-title">播放状态</div>
              <div class="query-option-grid">
                <button v-for="option in mediaStatusOptions" :key="option.value" :class="['query-option', { active: mediaStatusFilter === option.value }]" :disabled="disabled" type="button" @click="emit('update-media-status', option.value)">
                  <span>{{ option.label }}</span><el-icon v-if="mediaStatusFilter === option.value"><Check /></el-icon>
                </button>
              </div>
            </div>
            <div class="query-group">
              <div class="query-group-title">收藏偏好</div>
              <div class="query-option-grid">
                <button v-for="option in mediaMarkOptions" :key="option.value" :class="['query-option', { active: mediaMarkFilter === option.value }]" :disabled="disabled" type="button" @click="emit('update-media-mark', option.value)">
                  <span>{{ option.label }}</span><el-icon v-if="mediaMarkFilter === option.value"><Check /></el-icon>
                </button>
              </div>
            </div>
            <div class="query-group">
              <div class="query-group-title">视频类型</div>
              <div class="query-option-grid">
                <button v-for="option in videoTypeOptions" :key="option.value" :class="['query-option', { active: videoTypeFilter === option.value }]" :disabled="disabled" type="button" @click="emit('update-video-type', option.value)">
                  <span>{{ option.label }}</span><el-icon v-if="videoTypeFilter === option.value"><Check /></el-icon>
                </button>
              </div>
            </div>
            <div class="query-group">
              <div class="query-group-title">发行年份</div>
              <el-input-number v-model="productionYearModel" class="query-panel-number" placeholder="年份" controls-position="right" :min="1900" :max="2100" :disabled="disabled" @change="emit('update-production-year')" />
            </div>
          </div>
        </el-popover>

        <el-popover v-model:visible="sortPopoverVisible" trigger="click" placement="bottom-start" width="460" popper-class="emby-query-popper" :teleported="false" :popper-options="{ strategy: 'fixed' }" :disabled="disabled">
          <template #reference>
            <el-button class="query-pill" :disabled="disabled"><span class="query-pill-label">排序</span><el-icon><ArrowDown /></el-icon></el-button>
          </template>
          <div class="query-popover-panel">
            <div class="query-group">
              <div class="query-group-title">排序字段</div>
              <div class="query-option-grid sort-option-grid">
                <button v-for="option in sortByOptions" :key="option.value" :class="['query-option', { active: sortBy === option.value }]" :disabled="disabled" type="button" @click="emit('update-sort-by', option.value)">
                  <span>{{ option.label }}</span><el-icon v-if="sortBy === option.value"><Check /></el-icon>
                </button>
              </div>
            </div>
            <div class="query-group">
              <div class="query-group-title">顺序</div>
              <div class="query-option-grid compact-option-grid">
                <button v-for="option in sortOrderOptions" :key="option.value" :class="['query-option', { active: sortOrder === option.value }]" :disabled="disabled" type="button" @click="emit('update-sort-order', option.value)">
                  <span>{{ option.label }}</span><el-icon v-if="sortOrder === option.value"><Check /></el-icon>
                </button>
              </div>
            </div>
          </div>
        </el-popover>

        <el-popover v-model:visible="layoutPopoverVisible" trigger="click" placement="bottom-start" width="260" popper-class="emby-query-popper" :teleported="false" :popper-options="{ strategy: 'fixed' }" :disabled="disabled">
          <template #reference>
            <el-button class="query-pill" :disabled="disabled"><span class="query-pill-label">布局</span><el-icon><ArrowDown /></el-icon></el-button>
          </template>
          <div class="query-popover-panel">
            <div class="query-option-grid compact-option-grid">
              <button v-for="option in imageStyleOptions" :key="option.value" :class="['query-option', { active: imageStyle === option.value }]" :disabled="disabled" type="button" @click="selectImageStyle(option.value)">
                <span>{{ option.label }}</span><el-icon v-if="imageStyle === option.value"><Check /></el-icon>
              </button>
            </div>
          </div>
        </el-popover>

        <el-button class="query-reset-button" :disabled="disabled" @click="emit('reset-query')">重置</el-button>
      </div>
      <!-- 媒体总数跟随筛选栏显示，并始终靠右对齐。 -->
      <span class="media-total">{{ mediaTotalText }}<template v-if="posterLoading">，海报加载中...</template></span>
    </div>
  </div>
</template>

<style scoped>
.media-toolbar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 10px;
}

.media-toolbar h2 {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  color: #303133;
  font-size: 20px;
  font-weight: 600;
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 标题行右侧只承载搜索和用户入口，并在搜索展开时保持稳定对齐。 */
.toolbar-actions {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}

.toolbar-search {
  flex-shrink: 0;
  display: flex;
  justify-content: flex-end;
}

.toolbar-search-trigger,
.toolbar-user-trigger {
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  padding: 0;
  box-sizing: border-box;
  transition: border-color 0.18s ease, color 0.18s ease, background-color 0.18s ease;
}

/* 固定图标盒尺寸，避免 Element Plus 默认行高或按钮内边距裁切 SVG。 */
.toolbar-search-trigger :deep(.el-icon),
.toolbar-user-trigger :deep(.el-icon) {
  width: 18px;
  height: 18px;
  font-size: 18px;
}

.toolbar-search-trigger :deep(.el-icon svg),
.toolbar-user-trigger :deep(.el-icon svg) {
  width: 100%;
  height: 100%;
}

.toolbar-search-trigger:hover,
.toolbar-search-trigger:focus,
.toolbar-user-trigger:hover,
.toolbar-user-trigger:focus {
  border-color: #409eff;
  color: #1677d2;
  background: #f5f9ff;
}

.toolbar-search-trigger.active {
  border-color: #1677ff;
  color: #1677ff;
  background: #eef5ff;
}

/* 展开后的搜索框占用原工具按钮位置向左延展，避免挤压左侧标题信息。 */
.toolbar-search-field {
  width: clamp(320px, 36vw, 520px);
  max-width: 100%;
}

.toolbar-search-field :deep(.el-input__wrapper) {
  min-height: 40px;
  border-radius: 999px 0 0 999px;
  box-shadow: 0 0 0 1px #dcdfe6 inset;
  transition: box-shadow 0.18s ease, background-color 0.18s ease;
}

.toolbar-search-field :deep(.el-input__wrapper:hover) {
  box-shadow: 0 0 0 1px #409eff inset;
}

.toolbar-search-field :deep(.el-input__wrapper.is-focus) {
  box-shadow: 0 0 0 1px #1677ff inset, 0 0 0 3px rgba(64, 158, 255, 0.14);
}

.toolbar-search-field :deep(.el-input-group__append) {
  overflow: hidden;
  border-radius: 0 999px 999px 0;
  background: #1677ff;
  box-shadow: 0 0 0 1px #1677ff inset;
}

.toolbar-search-field :deep(.el-input-group__append .el-button) {
  min-width: 86px;
  height: 40px;
  border: none;
  color: #ffffff;
  background: transparent;
}

.toolbar-search-field :deep(.el-input-group__append .el-button:hover),
.toolbar-search-field :deep(.el-input-group__append .el-button:focus) {
  color: #ffffff;
  background: #0f66d0;
}

.toolbar-search-field :deep(.el-input.is-disabled .el-input-group__append) {
  background: #e5e7eb;
  box-shadow: 0 0 0 1px #dcdfe6 inset;
}

.toolbar-search-field :deep(.el-input.is-disabled .el-input-group__append .el-button) {
  color: #909399;
  cursor: not-allowed;
}

.media-query-bar {
  flex-shrink: 0;
  padding: 0 18px 14px;
  border-bottom: 1px solid #ebeef5;
  background: #ffffff;
}

.query-control-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

/* 总数固定在筛选栏右侧，避免筛选项宽度变化时跟随移动。 */
.media-total {
  flex-shrink: 0;
  margin-left: auto;
  font-size: 13px;
  color: #909399;
  white-space: nowrap;
}

.query-filter-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  min-width: 0;
}

.query-pill {
  min-width: 112px;
  height: 38px;
  padding: 0 14px;
  border-radius: 999px;
  color: #1f2937;
  background: #ffffff;
  transition: border-color 0.18s ease, color 0.18s ease, background-color 0.18s ease;
}

.query-pill:hover,
.query-pill:focus {
  border-color: #409eff;
  color: #1677d2;
  background: #f5f9ff;
}

.query-pill-label {
  margin-right: 6px;
  color: #606266;
  font-weight: 500;
}

.query-pill-text {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.query-reset-button {
  height: 38px;
  border-radius: 999px;
}

:global(.emby-query-popper) {
  max-width: calc(100vw - 24px);
  padding: 14px;
  border-radius: 12px;
  box-sizing: border-box;
}

.query-popover-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-height: min(68vh, 620px);
  overflow-y: auto;
  padding-right: 2px;
}

.query-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.query-group-title {
  font-size: 13px;
  font-weight: 600;
  color: #606266;
}

.query-option-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.sort-option-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.compact-option-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.query-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-width: 0;
  min-height: 34px;
  padding: 7px 10px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #ffffff;
  color: #303133;
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  line-height: 1.3;
  text-align: left;
}

.query-option span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.query-option:hover,
.query-option.active {
  border-color: #409eff;
  color: #1677d2;
  background: #ecf5ff;
}

.query-option:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.query-option .el-icon {
  flex-shrink: 0;
  margin-left: 8px;
}

.query-panel-number {
  width: 160px;
}

@media (max-width: 720px) {
  .media-toolbar {
    align-items: flex-start;
    flex-wrap: wrap;
  }

  /* 搜索展开时操作区在窄屏独占一行，避免与标题和用户按钮重叠。 */
  .toolbar-actions {
    width: 100%;
  }

  .toolbar-search {
    flex: 1;
    min-width: 0;
  }

  .toolbar-search-field {
    width: 100%;
  }

  .media-query-bar {
    padding: 12px 14px;
  }

  .query-control-row {
    align-items: stretch;
    flex-wrap: wrap;
  }

  .query-filter-group {
    width: 100%;
  }

  .media-total {
    width: 100%;
    text-align: right;
  }

  .query-pill {
    flex: 1 1 calc(50% - 5px);
    min-width: 0;
  }

  .query-pill-text {
    max-width: 118px;
  }

  .query-reset-button {
    flex: 1 1 calc(50% - 5px);
    min-width: 0;
  }

  :global(.emby-query-popper) {
    width: calc(100vw - 24px) !important;
  }
}
</style>
