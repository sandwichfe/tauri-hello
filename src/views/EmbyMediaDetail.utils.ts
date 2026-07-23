import { DETAIL_EXTRA_IMAGE_TYPES, EMBY_ITEM_TYPE_LABELS, FILE_SIZE_UNITS } from './EmbyMediaDetail.constants';
import type { DetailImageRef, EmbyItem, EmbyItemDetail, EmbyMediaStream, EmbyPerson } from './EmbyMediaDetail.types';

// 详情页纯展示函数集中在此处，不读取组件状态，也不触发接口请求。
export const hasPrimaryImage = (item: EmbyItem) => Boolean(item.ImageTags?.Primary || item.PrimaryImageTag);

export const getErrorText = (error: unknown) => {
  if (error instanceof Error) return error.message;
  return String(error || '未知错误');
};

export const formatItemType = (type?: string) => {
  return type ? EMBY_ITEM_TYPE_LABELS[type] || type : '';
};

export const formatPersonType = (person: EmbyPerson) => {
  if (person.Type === 'Director') return '导演';
  if (person.Type === 'Actor') return person.Role || '演员';
  return person.Role || person.Type || '演职人员';
};

export const formatRating = (rating?: number) => {
  if (typeof rating !== 'number') return '';
  return rating.toFixed(1).replace(/\.0$/, '');
};

export const formatRuntime = (ticks?: number) => {
  if (!ticks) return '';
  const totalMinutes = Math.round(ticks / 600000000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h`;
  return `${minutes}m`;
};

export const formatPlaybackTime = (ticks: number) => {
  const totalSeconds = Math.max(0, Math.floor(ticks / 10000000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const segments = hours > 0 ? [hours, minutes, seconds] : [minutes, seconds];
  return segments.map((segment) => String(segment).padStart(2, '0')).join(':');
};

export const formatEndTime = (ticks?: number) => {
  if (!ticks) return '';
  const endDate = new Date(Date.now() + ticks / 10000);
  return `结束于 ${endDate.toLocaleTimeString('zh-CN', { hour: 'numeric', minute: '2-digit', hour12: false })}`;
};

export const formatDateTime = (value?: string) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
};

export const formatFileSize = (size?: number) => {
  if (!size) return '';
  let value = size;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < FILE_SIZE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const fixed = value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1);
  return `${fixed.replace(/\.0$/, '')} ${FILE_SIZE_UNITS[unitIndex]}`;
};

const formatBitrate = (bitrate?: number) => {
  if (!bitrate) return '';
  if (bitrate >= 1000000) return `${Math.round(bitrate / 1000000)} mbps`;
  if (bitrate >= 1000) return `${Math.round(bitrate / 1000)} kbps`;
  return `${bitrate} bps`;
};

const formatSampleRate = (sampleRate?: number) => {
  if (!sampleRate) return '';
  return `${sampleRate.toLocaleString('en-US')} Hz`;
};

const formatBoolean = (value?: boolean) => {
  if (typeof value !== 'boolean') return '';
  return value ? '是' : '否';
};

// 根据流类型生成模板直接渲染的标签和值，空字段在这里统一过滤。
export const getMediaStreamRows = (stream: EmbyMediaStream) => {
  if (stream.Type === 'Video') {
    return [
      { label: '标题', value: stream.DisplayTitle || stream.Title || '' },
      { label: '编解码器', value: stream.Codec || '' },
      { label: '编解码器标签', value: stream.CodecTag || '' },
      { label: '用户配置', value: stream.Profile || '' },
      { label: '等级', value: stream.Level ? String(stream.Level) : '' },
      { label: '分辨率', value: stream.Width && stream.Height ? `${stream.Width}x${stream.Height}` : '' },
      { label: '长宽比', value: stream.AspectRatio || '' },
      { label: '交错', value: formatBoolean(stream.IsInterlaced) },
      { label: '帧率', value: stream.AverageFrameRate || stream.RealFrameRate || '' },
      { label: '比特率', value: formatBitrate(stream.BitRate) },
      { label: '基色', value: stream.ColorPrimaries || '' },
      { label: '色域', value: stream.ColorSpace || '' },
      { label: '色彩转换', value: stream.ColorTransfer || '' },
      { label: '位深度', value: stream.BitDepth ? `${stream.BitDepth} bit` : '' },
      { label: '像素格式', value: stream.PixelFormat || '' },
      { label: '参考帧', value: stream.RefFrames ? String(stream.RefFrames) : '' },
    ].filter((row) => row.value !== '');
  }

  return [
    { label: '标题', value: stream.DisplayTitle || stream.Title || '' },
    { label: '语言', value: stream.Language || '' },
    { label: '编解码器', value: stream.Codec || '' },
    { label: '编解码器标签', value: stream.CodecTag || '' },
    { label: '用户配置', value: stream.Profile || '' },
    { label: '布局', value: stream.ChannelLayout || '' },
    { label: '频道', value: stream.Channels ? `${stream.Channels} ch` : '' },
    { label: '比特率', value: formatBitrate(stream.BitRate) },
    { label: '采样率', value: formatSampleRate(stream.SampleRate) },
    { label: '默认', value: formatBoolean(stream.IsDefault) },
  ].filter((row) => row.value !== '');
};

// 将服务端图片标签转换为缓存任务和模板共同使用的图片引用。
export const buildDetailImageRefs = (item: EmbyItemDetail) => {
  const refs: DetailImageRef[] = [];
  if (hasPrimaryImage(item)) {
    refs.push({ key: `${item.Id}-Primary-0`, type: 'Primary', index: 0, label: '海报' });
  }
  item.BackdropImageTags?.forEach((_, index) => {
    refs.push({ key: `${item.Id}-Backdrop-${index}`, type: 'Backdrop', index, label: `影片图片 ${index + 1}` });
  });
  item.ScreenshotImageTags?.forEach((_, index) => {
    refs.push({ key: `${item.Id}-Screenshot-${index}`, type: 'Screenshot', index, label: `艺术图 ${index + 1}` });
  });
  DETAIL_EXTRA_IMAGE_TYPES.forEach((image) => {
    if (item.ImageTags?.[image.tagKey]) {
      refs.push({ key: `${item.Id}-${image.type}-0`, type: image.type, index: 0, label: image.label });
    }
  });

  return refs;
};
