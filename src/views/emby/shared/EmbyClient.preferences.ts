import {
  EMBY_IMAGE_STYLE_STORAGE_KEY,
  EMBY_SORT_STORAGE_KEY,
} from './EmbyClient.constants';
import type { EmbyImageStyle, EmbySortPreference } from './EmbyClient.types';

// 排序与图片样式的本地存取集中处理，页面只负责校验选项并更新响应式状态。
export const readEmbySortPreference = (): EmbySortPreference | null => {
  try {
    const savedSort = window.localStorage.getItem(EMBY_SORT_STORAGE_KEY);
    return savedSort ? JSON.parse(savedSort) as EmbySortPreference : null;
  } catch {
    window.localStorage.removeItem(EMBY_SORT_STORAGE_KEY);
    return null;
  }
};

export const writeEmbySortPreference = (preference: EmbySortPreference) => {
  try {
    window.localStorage.setItem(EMBY_SORT_STORAGE_KEY, JSON.stringify(preference));
    return true;
  } catch {
    return false;
  }
};

export const readEmbyImageStylePreference = (): string | null => {
  try {
    return window.localStorage.getItem(EMBY_IMAGE_STYLE_STORAGE_KEY);
  } catch {
    window.localStorage.removeItem(EMBY_IMAGE_STYLE_STORAGE_KEY);
    return null;
  }
};

export const writeEmbyImageStylePreference = (style: EmbyImageStyle) => {
  try {
    window.localStorage.setItem(EMBY_IMAGE_STYLE_STORAGE_KEY, style);
    return true;
  } catch {
    return false;
  }
};
