<script setup lang="ts">
import { ArrowDown, ArrowUp, Folder } from '@element-plus/icons-vue';
import type { EmbyItem } from '../shared/EmbyClient.types';

const props = defineProps<{
  visible: boolean;
  libraries: EmbyItem[];
  saving: boolean;
}>();

const emit = defineEmits<{
  (event: 'cancel'): void;
  (event: 'reorder', libraryId: string, targetId: string, placeAfter: boolean): void;
  (event: 'save'): void;
}>();

// 上下移动只计算相邻目标，实际数组顺序仍由父页面统一维护。
const moveLibrary = (libraryId: string, currentIndex: number, direction: 'up' | 'down') => {
  const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
  // 边界项按钮会被禁用，处理函数仍校验目标，避免无效排序。
  if (props.saving || targetIndex < 0 || targetIndex >= props.libraries.length) return;

  const targetLibrary = props.libraries[targetIndex];
  if (!targetLibrary) return;
  // 单次点击只移动一个位置，保持顺序变化与按钮方向一致。
  emit('reorder', libraryId, targetLibrary.Id, direction === 'down');
};

const handleCancel = () => {
  emit('cancel');
};

// 通过遮罩、关闭按钮或 Escape 关闭弹窗时，统一按取消处理排序草稿。
const handleVisibleChange = (visible: boolean) => {
  if (!visible && !props.saving) {
    handleCancel();
  }
};
</script>

<template>
  <el-dialog
    class="emby-library-order-dialog"
    :model-value="visible"
    title="调整媒体库顺序"
    width="min(480px, calc(100vw - 32px))"
    :close-on-click-modal="!saving"
    :close-on-press-escape="!saving"
    :show-close="!saving"
    @update:model-value="handleVisibleChange"
  >
    <!-- 排序项使用独立上下按钮，避免依赖 WebView 对原生拖拽事件的支持。 -->
    <div class="library-order-list" role="list" aria-label="媒体库排序列表">
      <div
        v-for="(library, index) in libraries"
        :key="library.Id"
        class="library-order-row"
        role="listitem"
        :aria-label="`${library.Name}，当前第 ${index + 1} 项`"
      >
        <el-icon class="library-icon" aria-hidden="true"><Folder /></el-icon>
        <span class="library-name">{{ library.Name }}</span>
        <span v-if="typeof library.ChildCount === 'number'" class="library-count">{{ library.ChildCount }}</span>
        <div class="library-order-actions">
          <button
            class="library-order-button"
            type="button"
            title="上移"
            :aria-label="`上移 ${library.Name}`"
            :disabled="saving || index === 0"
            @click="moveLibrary(library.Id, index, 'up')"
          >
            <el-icon><ArrowUp /></el-icon>
          </button>
          <button
            class="library-order-button"
            type="button"
            title="下移"
            :aria-label="`下移 ${library.Name}`"
            :disabled="saving || index === libraries.length - 1"
            @click="moveLibrary(library.Id, index, 'down')"
          >
            <el-icon><ArrowDown /></el-icon>
          </button>
        </div>
      </div>
    </div>

    <template #footer>
      <span class="dialog-footer">
        <el-button :disabled="saving" @click="handleCancel">取消</el-button>
        <el-button type="primary" :loading="saving" @click="emit('save')">保存</el-button>
      </span>
    </template>
  </el-dialog>
</template>

<style scoped>
:global(.emby-library-order-dialog) {
  max-width: calc(100vw - 32px);
}

.library-order-list {
  max-height: min(480px, calc(100vh - 220px));
  overflow-y: auto;
}

.library-order-row {
  position: relative;
  min-width: 0;
  height: 44px;
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 4px;
  padding: 0 6px 0 12px;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  color: #303133;
  background: #fff;
  transition: border-color 0.15s ease;
}

.library-icon {
  flex-shrink: 0;
  font-size: 18px;
}

.library-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.library-count {
  flex-shrink: 0;
  font-size: 12px;
  color: #909399;
}

.library-order-actions {
  display: flex;
  flex-shrink: 0;
  gap: 2px;
}

/* 上下移动按钮使用固定尺寸，避免排序项的内容宽度在操作时变化。 */
.library-order-button {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  border-radius: 4px;
  color: #606266;
  background: transparent;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.library-order-button:hover:not(:disabled) {
  color: #409eff;
  background: #e8f2ff;
}

.library-order-button:focus-visible {
  outline: 2px solid #409eff;
  outline-offset: 1px;
}

.library-order-button:disabled {
  color: #c0c4cc;
  cursor: not-allowed;
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
