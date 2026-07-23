import type { EmbyItem } from './EmbyClient.types';

// 路由参数可能被 Vue Router 解析成数组，这里统一转换为单个字符串。
export const getRouteParam = (value: string | string[] | undefined) => {
  if (Array.isArray(value)) return value[0] || '';
  return value || '';
};

// 图片存在性判断供列表占位图和缓存任务共同使用。
export const hasPrimaryImage = (item: EmbyItem) => Boolean(item.ImageTags?.Primary || item.PrimaryImageTag);
export const hasBackdropImage = (item: EmbyItem) => Boolean(item.BackdropImageTags?.length);

// 画质角标只展示常见的 4K、1080、720，其他分辨率保持列表干净不显示。
export const getMediaQualityLabel = (item: EmbyItem) => {
  const width = item.Width || 0;
  const height = item.Height || 0;
  if (!width && !height) return '';

  // 宽银幕视频常会裁掉上下黑边，优先用宽度兜底识别常见来源规格。
  if (width >= 3800 || height >= 2000) return '4K';
  if ((height >= 1000 && height < 1400) || (width >= 1900 && width < 3800 && height < 1400)) return '1080';
  if ((height >= 700 && height < 1000) || (width >= 1200 && width < 1900 && height < 1000)) return '720';
  return '';
};

// 接口异常统一转换为页面可展示的文本。
export const getErrorText = (error: unknown) => {
  if (error instanceof Error) return error.message;
  return String(error || '未知错误');
};
