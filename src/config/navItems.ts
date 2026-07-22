import type { Component } from 'vue';
import {
  Connection,
  FolderOpened,
  Monitor,
  Setting,
  VideoCamera
} from '@element-plus/icons-vue';

export interface AppNavItem {
  path: string;
  label: string;
  icon: Component;
  canHide: boolean;
}

export const SETTINGS_NAV_PATH = '/settings';

// 主菜单基础配置集中维护，设置页和主布局共用同一份菜单定义。
export const defaultNavItems: AppNavItem[] = [
  { path: '/git-proxy', label: 'Git 代理', icon: Connection, canHide: true },
  { path: '/resources', label: '资源管理', icon: FolderOpened, canHide: true },
  { path: '/video-converter', label: '视频转换', icon: VideoCamera, canHide: true },
  { path: '/emby', label: 'Emby', icon: Monitor, canHide: true },
  { path: SETTINGS_NAV_PATH, label: '设置', icon: Setting, canHide: false }
];
