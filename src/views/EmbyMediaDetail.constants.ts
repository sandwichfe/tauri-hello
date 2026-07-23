import type { EmbyImageTags } from './EmbyMediaDetail.types';

// 媒体类型文案集中维护，未收录的类型仍由页面展示服务端原值。
export const EMBY_ITEM_TYPE_LABELS: Readonly<Record<string, string>> = {
  Movie: '电影',
  Series: '剧集',
  Video: '视频',
  Episode: '单集',
};

// 文件大小格式化按 1024 逐级选择单位。
export const FILE_SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

// 附加图片配置使用标签字段名关联 Emby 返回的 ImageTags。
export const DETAIL_EXTRA_IMAGE_TYPES: ReadonlyArray<{
  type: string;
  label: string;
  tagKey: keyof EmbyImageTags;
}> = [
  { type: 'Art', label: '艺术图', tagKey: 'Art' },
  { type: 'Thumb', label: '缩略图', tagKey: 'Thumb' },
  { type: 'Banner', label: '横幅', tagKey: 'Banner' },
  { type: 'Logo', label: 'Logo', tagKey: 'Logo' },
  { type: 'Disc', label: '碟片', tagKey: 'Disc' },
];
