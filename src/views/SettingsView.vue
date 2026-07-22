<script setup lang="ts">
import { Bottom, RefreshLeft, Top } from '@element-plus/icons-vue';
import { useNavigationStore } from '../stores/navigation';

const navigationStore = useNavigationStore();
</script>

<template>
  <section class="settings-view">
    <!-- Settings has its own route so future global preferences can live outside feature pages. -->
    <div class="settings-header">
      <div>
        <h2>设置</h2>
        <p>调整左侧菜单的显示顺序和显示状态。</p>
      </div>

      <el-button size="small" @click="navigationStore.resetPreferences">
        <el-icon>
          <RefreshLeft />
        </el-icon>
        恢复默认
      </el-button>
    </div>

    <div class="settings-panel">
      <div class="settings-panel-header">
        <h3>菜单管理</h3>
        <span>设置菜单固定显示，不能隐藏。</span>
      </div>

      <div class="menu-list" role="list" aria-label="菜单显示设置">
        <div
          v-for="(item, index) in navigationStore.orderedNavItems"
          :key="item.path"
          class="menu-row"
          role="listitem"
        >
          <div class="menu-meta">
            <el-icon class="menu-icon">
              <component :is="item.icon" />
            </el-icon>
            <span class="menu-label">{{ item.label }}</span>
            <span v-if="!item.canHide" class="menu-fixed">固定</span>
          </div>

          <div class="menu-actions">
            <el-button
              circle
              size="small"
              :icon="Top"
              :disabled="index === 0"
              :aria-label="`${item.label} 上移`"
              @click="navigationStore.moveItem(item.path, -1)"
            />
            <el-button
              circle
              size="small"
              :icon="Bottom"
              :disabled="index === navigationStore.orderedNavItems.length - 1"
              :aria-label="`${item.label} 下移`"
              @click="navigationStore.moveItem(item.path, 1)"
            />
            <el-switch
              :model-value="navigationStore.isVisible(item.path)"
              :disabled="!item.canHide"
              inline-prompt
              active-text="显示"
              inactive-text="隐藏"
              :aria-label="`${item.label} 显示状态`"
              @change="(value) => navigationStore.setVisible(item.path, Boolean(value))"
            />
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.settings-view {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  padding: 20px;
  box-sizing: border-box;
  color: #1f2937;
}

.settings-view h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
}

.settings-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.settings-header p {
  margin: 0;
  color: #6b7280;
  font-size: 15px;
}

.settings-header :deep(.el-button) {
  flex: 0 0 auto;
}

.settings-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  background: #fff;
  overflow: hidden;
}

.settings-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid #e5e7eb;
  background: #f9fafb;
}

.settings-panel-header h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.settings-panel-header span {
  color: #6b7280;
  font-size: 13px;
}

.menu-list {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.menu-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 56px;
  padding: 8px 16px;
  border-bottom: 1px solid #f0f2f5;
  box-sizing: border-box;
}

.menu-row:last-child {
  border-bottom: 0;
}

.menu-meta,
.menu-actions {
  display: flex;
  align-items: center;
  min-width: 0;
}

.menu-meta {
  gap: 10px;
}

.menu-actions {
  gap: 8px;
  flex: 0 0 auto;
}

.menu-icon {
  flex: 0 0 auto;
  color: #4b5563;
  font-size: 18px;
}

.menu-label {
  min-width: 0;
  color: #111827;
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.menu-fixed {
  flex: 0 0 auto;
  padding: 2px 6px;
  border-radius: 4px;
  color: #2563eb;
  background: #e8f0ff;
  font-size: 12px;
}

@media (max-width: 640px) {
  .settings-header,
  .settings-panel-header,
  .menu-row {
    align-items: stretch;
    flex-direction: column;
  }

  .menu-actions {
    justify-content: space-between;
  }
}
</style>
