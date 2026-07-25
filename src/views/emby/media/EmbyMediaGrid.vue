<script setup lang="ts">
import { ref } from 'vue';
import { MoreFilled, Picture, VideoCamera } from '@element-plus/icons-vue';
import { getMediaQualityLabel, hasBackdropImage, hasPrimaryImage } from '../shared/EmbyClient.utils';
import type { EmbyImageStyle, EmbyItem, EmbyMediaScrollMetrics } from '../shared/EmbyClient.types';

const props = defineProps<{
  items: EmbyItem[];
  posterMap: Record<string, string>;
  imageStyle: EmbyImageStyle;
  itemLoading: boolean;
  pageLoading: boolean;
  errorMessage: string;
  hasMoreMedia: boolean;
  favoriteUpdatingIds: Set<string>;
}>();

const emit = defineEmits<{
  (event: 'scroll', metrics: EmbyMediaScrollMetrics): void;
  (event: 'open-detail', item: EmbyItem): void;
  (event: 'play', item: EmbyItem): void;
  (event: 'toggle-favorite', item: EmbyItem): void;
}>();

const mediaScrollRef = ref<HTMLElement | null>(null);

// 图片占位符跟随当前列表布局判断对应的 Emby 图片资源是否存在。
const hasCurrentListImage = (item: EmbyItem) => (
  props.imageStyle === 'backdrop' ? hasBackdropImage(item) : hasPrimaryImage(item)
);

const handleScroll = () => {
  const element = mediaScrollRef.value;
  if (!element) return;
  emit('scroll', {
    scrollTop: element.scrollTop,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  });
};

// 父组件只通过稳定接口保存和恢复滚动位置，不直接依赖子组件内部 DOM。
defineExpose({
  getScrollTop: () => mediaScrollRef.value?.scrollTop || 0,
  setScrollTop: (scrollTop: number) => {
    if (mediaScrollRef.value) mediaScrollRef.value.scrollTop = scrollTop;
  },
  isViewportFilled: () => {
    const element = mediaScrollRef.value;
    return !element || element.scrollHeight > element.clientHeight + 20;
  },
});
</script>

<template>
  <div v-if="itemLoading" class="state-box">媒体列表加载中...</div>
  <div v-else-if="errorMessage && items.length === 0" class="state-box error-state">{{ errorMessage }}</div>
  <el-empty v-else-if="items.length === 0" description="暂无媒体" />
  <div v-else ref="mediaScrollRef" class="poster-scroll" @scroll="handleScroll">
    <div :class="['poster-grid', { 'backdrop-grid': imageStyle === 'backdrop' }]">
      <article v-for="item in items" :key="item.Id" class="media-card">
        <div :class="['poster-box', { 'backdrop-box': imageStyle === 'backdrop' }]">
          <img v-if="posterMap[item.Id]" :src="posterMap[item.Id]" :alt="item.Name" loading="lazy" />
          <div v-else class="poster-placeholder">
            <el-icon><Picture v-if="hasCurrentListImage(item)" /><VideoCamera v-else /></el-icon>
          </div>
          <span v-if="getMediaQualityLabel(item)" class="quality-badge">{{ getMediaQualityLabel(item) }}</span>
          <button class="poster-detail-trigger" type="button" :aria-label="'查看 ' + item.Name + ' 详情'" @click="emit('open-detail', item)" />
          <div class="poster-action-layer">
            <button class="poster-action-button play-action" type="button" :aria-label="'播放 ' + item.Name" :title="'播放 ' + item.Name" @click.stop="emit('play', item)">
              <span class="play-icon" aria-hidden="true"></span>
            </button>
            <div class="poster-secondary-actions">
              <button
                :class="['poster-action-button', 'favorite-action', { active: item.UserData?.IsFavorite }]"
                type="button"
                :disabled="favoriteUpdatingIds.has(item.Id)"
                :aria-label="item.UserData?.IsFavorite ? '取消收藏 ' + item.Name : '收藏 ' + item.Name"
                :aria-pressed="Boolean(item.UserData?.IsFavorite)"
                :title="item.UserData?.IsFavorite ? '取消收藏' : '收藏'"
                @click.stop="emit('toggle-favorite', item)"
              >
                <!-- Element Plus 暂无心形图标，这里保留统一的 24px 描边图标规格。 -->
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78Z" /></svg>
              </button>
              <button class="poster-action-button" type="button" :aria-label="item.Name + ' 的更多操作'" title="更多操作" @click.stop>
                <el-icon><MoreFilled /></el-icon>
              </button>
            </div>
          </div>
        </div>
        <button class="media-info" type="button" @click="emit('open-detail', item)">
          <span class="media-name" :title="item.Name">{{ item.Name }}</span>
          <span class="media-year">{{ item.ProductionYear || '-' }}</span>
        </button>
      </article>
    </div>
    <div v-if="pageLoading" class="page-status">正在加载更多...</div>
    <div v-else-if="errorMessage" class="page-status error-page-status">{{ errorMessage }}</div>
    <div v-else-if="!hasMoreMedia && items.length > 0" class="page-status">已加载全部</div>
  </div>
</template>

<style scoped>
.state-box {
  margin: 18px;
  padding: 18px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fafafa;
  color: #909399;
  font-size: 14px;
}

.error-state {
  color: #f56c6c;
  background: #fff7f7;
  border-color: #fde2e2;
}

.poster-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.poster-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(138px, 1fr));
  gap: 18px 16px;
  padding: 18px;
  box-sizing: border-box;
}

.backdrop-grid {
  /* 给居中播放按钮和右下角操作组保留稳定间距，避免 16:9 卡片内控件重叠。 */
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
}

.media-card {
  min-width: 0;
  text-align: left;
  font: inherit;
}

.poster-box {
  position: relative;
  width: 100%;
  aspect-ratio: 2 / 3;
  border-radius: 8px;
  overflow: hidden;
  background: #eef2f7;
  box-shadow: 0 2px 8px rgba(31, 41, 55, 0.12);
}

.poster-detail-trigger {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}

.poster-action-layer {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 10px;
  box-sizing: border-box;
  background: rgba(17, 24, 39, 0.48);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.2s ease;
}

.poster-box:hover .poster-action-layer,
.poster-box:focus-within .poster-action-layer {
  opacity: 1;
}

.poster-action-button {
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.72);
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.9);
  color: #303133;
  cursor: pointer;
  pointer-events: auto;
  transition: background-color 0.2s ease, color 0.2s ease, opacity 0.2s ease;
}

.poster-action-button:hover,
.poster-action-button:focus-visible {
  background: #ffffff;
  color: #e50914;
}

.poster-action-button:focus-visible {
  outline: 3px solid rgba(64, 158, 255, 0.72);
  outline-offset: 2px;
}

.poster-action-button:disabled {
  cursor: wait;
  opacity: 0.58;
}

.play-action {
  width: 46px;
  height: 46px;
}

.play-icon {
  width: 0;
  height: 0;
  margin-left: 3px;
  border-top: 9px solid transparent;
  border-bottom: 9px solid transparent;
  border-left: 14px solid currentColor;
}

.poster-secondary-actions {
  position: absolute;
  right: 8px;
  bottom: 8px;
  display: flex;
  gap: 6px;
}

.poster-action-button .el-icon {
  font-size: 18px;
}

.favorite-action svg {
  width: 19px;
  height: 19px;
  fill: transparent;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.favorite-action.active {
  color: #e50914;
}

.favorite-action.active svg {
  fill: currentColor;
}

.backdrop-box {
  aspect-ratio: 16 / 9;
}

.poster-box img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}

.poster-placeholder {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #a8abb2;
}

.poster-placeholder .el-icon {
  font-size: 32px;
}

.quality-badge {
  position: absolute;
  right: 7px;
  bottom: 7px;
  min-width: 34px;
  height: 22px;
  padding: 0 6px;
  border: 1px solid rgba(255, 255, 255, 0.62);
  border-radius: 5px;
  box-sizing: border-box;
  background: rgba(17, 24, 39, 0.72);
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
  text-align: center;
  pointer-events: none;
  transition: opacity 0.2s ease;
}

.poster-box:hover .quality-badge,
.poster-box:focus-within .quality-badge {
  opacity: 0;
}

.media-info {
  width: 100%;
  padding: 0;
  border: none;
  display: block;
  background: transparent;
  text-align: left;
  font: inherit;
  cursor: pointer;
}

.media-info:focus-visible {
  outline: 2px solid #409eff;
  outline-offset: 3px;
}

.media-name {
  display: block;
  margin-top: 9px;
  font-size: 14px;
  color: #1f2937;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.media-year {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  color: #909399;
  text-align: center;
}

.page-status {
  padding: 0 18px 18px;
  font-size: 13px;
  color: #909399;
  text-align: center;
}

.error-page-status {
  color: #f56c6c;
}

@media (prefers-reduced-motion: reduce) {
  .poster-action-layer,
  .poster-action-button,
  .quality-badge {
    transition: none;
  }
}

@media (max-width: 720px) {
  .poster-grid {
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
    gap: 14px 12px;
    padding: 14px;
  }

  .backdrop-grid {
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  }
}
</style>
