import type { EmbyClientOption } from './EmbyClient.types';

// 喜欢的影片使用本地哨兵值，以便复用现有媒体列表和分页状态。
export const FAVORITES_LIBRARY_ID = '__favorites__';
// 列表分页和本地偏好设置使用的固定键值集中维护，避免散落在页面逻辑中。
export const EMBY_PAGE_SIZE = 100;
export const EMBY_SORT_STORAGE_KEY = 'emby-client-sort';
export const EMBY_IMAGE_STYLE_STORAGE_KEY = 'emby-client-image-style';
// 媒体列表首次打开或重置查询时，默认按发行日期降序展示最新内容。
export const DEFAULT_SORT_BY = 'PremiereDate';
export const DEFAULT_SORT_ORDER = 'Descending';
// 媒体列表无本地布局偏好时，默认使用背景图布局。
export const DEFAULT_IMAGE_STYLE = 'backdrop';

// 筛选、排序和图片样式选项只描述前端可提交给 Emby 接口的值。
export const MEDIA_TYPE_OPTIONS: EmbyClientOption[] = [
  { label: '全部类型', value: '' },
  { label: '电影', value: 'Movie' },
  { label: '剧集', value: 'Series' },
  { label: '视频', value: 'Video' },
];

// 筛选项只使用 Emby Items 接口文档中明确支持的白名单值，避免前端生成无效查询。
export const MEDIA_STATUS_OPTIONS: EmbyClientOption[] = [
  { label: '全部状态', value: '' },
  { label: '未观看', value: 'IsUnplayed' },
  { label: '已观看', value: 'IsPlayed' },
  { label: '继续观看', value: 'IsResumable' },
];

export const MEDIA_MARK_OPTIONS: EmbyClientOption[] = [
  { label: '全部偏好', value: '' },
  { label: '收藏', value: 'IsFavorite' },
  { label: '喜欢', value: 'Likes' },
  { label: '不喜欢', value: 'Dislikes' },
];

export const VIDEO_TYPE_OPTIONS: EmbyClientOption[] = [
  { label: '全部视频', value: '' },
  { label: '视频文件', value: 'videofile' },
  { label: 'DVD', value: 'dvd' },
  { label: '蓝光', value: 'bluray' },
  { label: 'ISO', value: 'iso' },
];

// 排序文案对齐 Emby Web 常用名称，减少同义字段造成的选择成本。
export const SORT_BY_OPTIONS: EmbyClientOption[] = [
  { label: 'IMDb评分', value: 'CommunityRating' },
  { label: '分辨率', value: 'Height' },
  { label: '加入日期', value: 'DateCreated' },
  { label: '发行日期', value: 'PremiereDate' },
  { label: '播放日期', value: 'DatePlayed' },
  { label: '播放时长', value: 'Runtime' },
  { label: '文件名', value: 'SortName' },
];

export const SORT_ORDER_OPTIONS: EmbyClientOption[] = [
  { label: '升序', value: 'Ascending' },
  { label: '降序', value: 'Descending' },
];

export const IMAGE_STYLE_OPTIONS: EmbyClientOption[] = [
  { label: '海报', value: 'poster' },
  { label: '背景图', value: 'backdrop' },
];
