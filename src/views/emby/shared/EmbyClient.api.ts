import { invoke } from '@tauri-apps/api/core';
import type {
  EmbyAuthRequest,
  EmbyFavoriteRequest,
  EmbyImageCacheRequest,
  EmbyLibraryItemsRequest,
  EmbyListResponse,
  EmbyUserData,
} from './EmbyClient.types';

// 集中维护 Emby 页面使用的 Tauri 命令，页面逻辑只处理状态和错误展示。
export const getEmbyLibraries = (params: EmbyAuthRequest) => (
  invoke<EmbyListResponse>('emby_get_libraries', params)
);

// 通用 Items 查询同时供媒体库、喜欢的影片和喜欢的演员列表使用。
export const getEmbyLibraryItems = (params: EmbyLibraryItemsRequest) => (
  invoke<EmbyListResponse>('emby_get_library_items', params)
);

export const setEmbyItemFavorite = (params: EmbyFavoriteRequest) => (
  invoke<EmbyUserData>('emby_set_item_favorite', params)
);

export const cacheEmbyImage = (params: EmbyImageCacheRequest) => (
  invoke<string>('cache_emby_image', params)
);

