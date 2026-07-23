<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { ElMessage } from 'element-plus';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Clock,
  CollectionTag,
  Document,
  Film,
  Headset,
  OfficeBuilding,
  Picture,
  PriceTag,
  Star,
  User,
  VideoCamera,
  VideoPlay,
} from '@element-plus/icons-vue';
import EmbyPlayer from '../components/EmbyPlayer.vue';

// 详情页只接收列表页已有的登录上下文，不再把详情逻辑写在 EmbyClient.vue。
const props = defineProps<{
  serverUrl: string;
  userId: string;
  accessToken: string;
  itemId: string;
  posterUrl?: string;
}>();

const emit = defineEmits<{
  (event: 'back'): void;
  (event: 'person-click', person: EmbyPerson, posterUrl?: string): void;
  (event: 'media-click', item: EmbyItem, posterUrl?: string): void;
}>();

interface EmbyItem {
  Id: string;
  Name: string;
  Type?: string;
  ProductionYear?: number;
  CommunityRating?: number;
  RunTimeTicks?: number;
  OfficialRating?: string;
  PrimaryImageTag?: string;
  ImageTags?: {
    Primary?: string;
    Art?: string;
    Banner?: string;
    Logo?: string;
    Thumb?: string;
    Disc?: string;
  };
  BackdropImageTags?: string[];
  ScreenshotImageTags?: string[];
}

interface EmbyListResponse {
  Items?: EmbyItem[];
  TotalRecordCount?: number;
}

interface EmbyPerson {
  Id?: string;
  Name?: string;
  Role?: string;
  Type?: string;
  PrimaryImageTag?: string;
  ImageTags?: {
    Primary?: string;
  };
}

interface EmbyStudio {
  Id?: string;
  Name?: string;
}

interface EmbyMediaStream {
  Type?: string;
  Title?: string;
  DisplayTitle?: string;
  Codec?: string;
  CodecTag?: string;
  Profile?: string;
  Level?: number;
  Width?: number;
  Height?: number;
  AspectRatio?: string;
  IsInterlaced?: boolean;
  AverageFrameRate?: number;
  RealFrameRate?: number;
  BitRate?: number;
  BitDepth?: number;
  PixelFormat?: string;
  RefFrames?: number;
  ColorPrimaries?: string;
  ColorSpace?: string;
  ColorTransfer?: string;
  Language?: string;
  ChannelLayout?: string;
  Channels?: number;
  SampleRate?: number;
  IsDefault?: boolean;
}

interface EmbyMediaSource {
  Id?: string;
  Path?: string;
  Container?: string;
  Size?: number;
  Bitrate?: number;
  RunTimeTicks?: number;
  MediaStreams?: EmbyMediaStream[];
}

interface EmbyItemDetail extends EmbyItem {
  Overview?: string;
  Genres?: string[];
  Tags?: string[];
  Studios?: EmbyStudio[];
  People?: EmbyPerson[];
  MediaSources?: EmbyMediaSource[];
  Path?: string;
  DateCreated?: string;
  PremiereDate?: string;
  UserData?: EmbyUserData;
}

interface EmbyUserData {
  PlaybackPositionTicks?: number;
  PlayedPercentage?: number;
  Played?: boolean;
  IsFavorite?: boolean;
}

interface DetailImageRef {
  key: string;
  type: string;
  index?: number;
  label: string;
}

const activePosterUrl = ref('');
const detailItem = ref<EmbyItemDetail | null>(null);
const similarItems = ref<EmbyItem[]>([]);
const detailImageRefs = ref<DetailImageRef[]>([]);
const detailImageMap = ref<Record<string, string>>({});
const personImageMap = ref<Record<string, string>>({});
const similarPosterMap = ref<Record<string, string>>({});
const detailScrollRef = ref<HTMLElement | null>(null);
const embyPlayerRef = ref<{ play: (itemId: string) => Promise<void> } | null>(null);
// 收藏请求进行中时锁定按钮，避免连续点击产生相互覆盖的状态更新。
const favoriteUpdating = ref(false);

const detailLoading = ref(false);
const detailImageLoading = ref(false);
const detailErrorMessage = ref('');
let detailLoadVersion = 0;
let preventSimilarClick = false;

const horizontalDragState = {
  target: null as HTMLElement | null,
  startX: 0,
  scrollLeft: 0,
  moved: false,
};

const activeMediaSource = computed(() => detailItem.value?.MediaSources?.[0]);
const videoStreams = computed(() => activeMediaSource.value?.MediaStreams?.filter((stream) => stream.Type === 'Video') || []);
const audioStreams = computed(() => activeMediaSource.value?.MediaStreams?.filter((stream) => stream.Type === 'Audio') || []);
const mainVideoStream = computed(() => videoStreams.value[0]);
const mainAudioStream = computed(() => audioStreams.value.find((stream) => stream.IsDefault) || audioStreams.value[0]);
const canPlayDetail = computed(() => Boolean(detailItem.value?.Id && activeMediaSource.value));
const playbackResume = computed(() => {
  const item = detailItem.value;
  const positionTicks = Math.max(0, item?.UserData?.PlaybackPositionTicks || 0);
  if (!item || item.UserData?.Played || positionTicks <= 0) return null;

  const durationTicks = item.RunTimeTicks || activeMediaSource.value?.RunTimeTicks || 0;
  const calculatedPercentage = durationTicks > 0 ? (positionTicks / durationTicks) * 100 : item.UserData?.PlayedPercentage || 0;
  return {
    positionTicks,
    percentage: Math.min(Math.max(calculatedPercentage, 0), 100),
    label: `上次播放至 ${formatPlaybackTime(positionTicks)}${durationTicks > 0 ? ` / ${formatPlaybackTime(durationTicks)}` : ''}`,
  };
});
// 播放按钮和进度条使用同一份续播状态，避免文案与实际播放记录不一致。
const playButtonLabel = computed(() => (playbackResume.value ? '继续播放' : '播放'));
const detailBackgroundImage = computed(() => {
  const backdrop = detailImageRefs.value.find((image) => image.type === 'Backdrop');
  if (backdrop && detailImageMap.value[backdrop.key]) return detailImageMap.value[backdrop.key];
  if (detailItem.value?.Id && detailImageMap.value[`${detailItem.value.Id}-Primary-0`]) {
    return detailImageMap.value[`${detailItem.value.Id}-Primary-0`];
  }
  return '';
});
const detailPrimaryPoster = computed(() => {
  if (!detailItem.value?.Id) return '';
  return detailImageMap.value[`${detailItem.value.Id}-Primary-0`] || activePosterUrl.value || '';
});
const creditPeople = computed(() => {
  const people = detailItem.value?.People || [];
  // 详情页演职人员只展示当前需求关心的演员和导演，避免其它幕后类型挤占横向列表。
  return people.filter((person) => person.Type === 'Actor' || person.Type === 'Director');
});
const itemInfoRows = computed(() => {
  const item = detailItem.value;
  if (!item) return [];

  // 详情顶部把接口可用的常用字段集中展示，空值在模板里会被过滤掉。
  return [
    { label: '评分', value: formatRating(item.CommunityRating) },
    { label: '年份', value: item.ProductionYear ? String(item.ProductionYear) : '' },
    { label: '类型', value: item.Genres?.[0] || formatItemType(item.Type) },
    { label: '分级', value: item.OfficialRating || '' },
    { label: '时长', value: formatRuntime(item.RunTimeTicks) },
    { label: '结束时间', value: formatEndTime(item.RunTimeTicks) },
    { label: '视频', value: mainVideoStream.value?.DisplayTitle || mainVideoStream.value?.Title || '' },
    { label: '音频', value: mainAudioStream.value?.DisplayTitle || mainAudioStream.value?.Title || '' },
  ].filter((row) => row.value);
});

// 去掉末尾斜杠和可选的 /emby，和后端命令保持一致，避免重复拼接路径。
const normalizedServerUrl = () => props.serverUrl.trim().replace(/\/+$/, '').replace(/\/emby$/i, '');

const openPlayer = () => {
  if (!canPlayDetail.value) {
    ElMessage.warning('当前条目没有可播放的媒体源');
    return;
  }
  void embyPlayerRef.value?.play(detailItem.value?.Id || '');
};

// 详情页收藏操作复用 Emby 用户偏好接口，并立即同步当前页面的状态。
const toggleFavorite = async () => {
  const item = detailItem.value;
  if (!item?.Id || favoriteUpdating.value) return;

  const nextFavorite = !item.UserData?.IsFavorite;
  favoriteUpdating.value = true;
  try {
    const userData = await invoke<EmbyUserData>('emby_set_item_favorite', {
      serverUrl: normalizedServerUrl(),
      userId: props.userId,
      itemId: item.Id,
      accessToken: props.accessToken,
      isFavorite: nextFavorite,
    });
    item.UserData = {
      ...item.UserData,
      IsFavorite: userData.IsFavorite ?? nextFavorite,
    };
  } catch (error) {
    ElMessage.error(`收藏状态更新失败：${getErrorText(error)}`);
  } finally {
    favoriteUpdating.value = false;
  }
};

const hasPrimaryImage = (item: EmbyItem) => Boolean(item.ImageTags?.Primary || item.PrimaryImageTag);

const getErrorText = (error: unknown) => {
  if (error instanceof Error) return error.message;
  return String(error || '未知错误');
};

const formatItemType = (type?: string) => {
  const typeMap: Record<string, string> = {
    Movie: '电影',
    Series: '剧集',
    Video: '视频',
    Episode: '单集',
  };
  return type ? typeMap[type] || type : '';
};

const formatPersonType = (person: EmbyPerson) => {
  if (person.Type === 'Director') return '导演';
  if (person.Type === 'Actor') return person.Role || '演员';
  return person.Role || person.Type || '演职人员';
};

const formatRating = (rating?: number) => {
  if (typeof rating !== 'number') return '';
  return rating.toFixed(1).replace(/\.0$/, '');
};

const formatRuntime = (ticks?: number) => {
  if (!ticks) return '';
  const totalMinutes = Math.round(ticks / 600000000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h`;
  return `${minutes}m`;
};

function formatPlaybackTime(ticks: number) {
  const totalSeconds = Math.max(0, Math.floor(ticks / 10000000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const segments = hours > 0 ? [hours, minutes, seconds] : [minutes, seconds];
  return segments.map((segment) => String(segment).padStart(2, '0')).join(':');
}

const formatEndTime = (ticks?: number) => {
  if (!ticks) return '';
  const endDate = new Date(Date.now() + ticks / 10000);
  return `结束于 ${endDate.toLocaleTimeString('zh-CN', { hour: 'numeric', minute: '2-digit', hour12: false })}`;
};

const formatDateTime = (value?: string) => {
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

const formatFileSize = (size?: number) => {
  if (!size) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = size;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const fixed = value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1);
  return `${fixed.replace(/\.0$/, '')} ${units[unitIndex]}`;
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

const getMediaStreamRows = (stream: EmbyMediaStream) => {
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

const resetDetailState = () => {
  detailItem.value = null;
  similarItems.value = [];
  detailImageRefs.value = [];
  detailImageMap.value = {};
  personImageMap.value = {};
  similarPosterMap.value = {};
  detailLoading.value = false;
  detailImageLoading.value = false;
  detailErrorMessage.value = '';
  favoriteUpdating.value = false;
};

const buildDetailImageRefs = (item: EmbyItemDetail) => {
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
  const extraImageTypes: Array<{ type: string; label: string; tag?: string }> = [
    { type: 'Art', label: '艺术图', tag: item.ImageTags?.Art },
    { type: 'Thumb', label: '缩略图', tag: item.ImageTags?.Thumb },
    { type: 'Banner', label: '横幅', tag: item.ImageTags?.Banner },
    { type: 'Logo', label: 'Logo', tag: item.ImageTags?.Logo },
    { type: 'Disc', label: '碟片', tag: item.ImageTags?.Disc },
  ];

  extraImageTypes.forEach((image) => {
    if (image.tag) {
      refs.push({ key: `${item.Id}-${image.type}-0`, type: image.type, index: 0, label: image.label });
    }
  });

  return refs;
};

const cacheEmbyImage = async (itemId: string, imageType = 'Primary', imageIndex = 0, maxWidth = 520) => {
  const imagePath = await invoke<string>('cache_emby_image', {
    serverUrl: normalizedServerUrl(),
    itemId,
    accessToken: props.accessToken,
    imageType,
    imageIndex,
    maxWidth,
  });
  return convertFileSrc(imagePath);
};

const loadDetailImages = async (item: EmbyItemDetail, version: number) => {
  const refs = buildDetailImageRefs(item);
  detailImageRefs.value = refs;
  if (refs.length === 0) return;

  detailImageLoading.value = true;
  await Promise.all(
    refs.map(async (image) => {
      try {
        const imageUrl = await cacheEmbyImage(item.Id, image.type, image.index || 0, image.type === 'Primary' ? 520 : 1280);
        if (version === detailLoadVersion) {
          detailImageMap.value[image.key] = imageUrl;
        }
      } catch {
        // 单张详情图片失败不影响详情主体信息展示。
      }
    }),
  );
  if (version === detailLoadVersion) {
    detailImageLoading.value = false;
  }
};

const loadPersonImages = async (people: EmbyPerson[], version: number) => {
  const peopleWithImage = people.filter((person) => person.Id && (person.ImageTags?.Primary || person.PrimaryImageTag));
  await Promise.all(
    peopleWithImage.slice(0, 30).map(async (person) => {
      try {
        const imageUrl = await cacheEmbyImage(person.Id || '', 'Primary', 0, 260);
        if (version === detailLoadVersion && person.Id) {
          personImageMap.value[person.Id] = imageUrl;
        }
      } catch {
        // 单个人物头像失败时保留占位图。
      }
    }),
  );
};

const loadSimilarPosters = async (items: EmbyItem[], version: number) => {
  await Promise.all(
    items.filter(hasPrimaryImage).map(async (item) => {
      try {
        const imageUrl = await cacheEmbyImage(item.Id, 'Primary', 0, 360);
        if (version === detailLoadVersion) {
          similarPosterMap.value[item.Id] = imageUrl;
        }
      } catch {
        // 单张类似内容海报失败不影响横向列表。
      }
    }),
  );
};

const loadMediaDetail = async (itemId: string) => {
  if (!itemId || detailLoading.value) return;

  const currentVersion = detailLoadVersion + 1;
  detailLoadVersion = currentVersion;
  resetDetailState();
  detailLoading.value = true;

  try {
    const [detailResult, similarResult] = await Promise.all([
      invoke<EmbyItemDetail>('emby_get_item_detail', {
        serverUrl: normalizedServerUrl(),
        userId: props.userId,
        itemId,
        accessToken: props.accessToken,
      }),
      invoke<EmbyListResponse>('emby_get_similar_items', {
        serverUrl: normalizedServerUrl(),
        userId: props.userId,
        itemId,
        accessToken: props.accessToken,
        limit: 20,
      }),
    ]);

    if (currentVersion !== detailLoadVersion) return;
    detailItem.value = detailResult;
    similarItems.value = similarResult.Items || [];
    await nextTick();
    if (detailScrollRef.value) {
      detailScrollRef.value.scrollTop = 0;
    }
    void loadDetailImages(detailResult, currentVersion);
    void loadPersonImages(detailResult.People || [], currentVersion);
    void loadSimilarPosters(similarItems.value, currentVersion);
  } catch (error) {
    if (currentVersion === detailLoadVersion) {
      detailErrorMessage.value = getErrorText(error);
      ElMessage.error(detailErrorMessage.value);
    }
  } finally {
    if (currentVersion === detailLoadVersion) {
      detailLoading.value = false;
    }
  }
};

const openSimilarDetail = (item: EmbyItem) => {
  if (!item.Id || detailLoading.value) return;

  // 类似内容交给父组件写入路由历史，保证回退能回到上一部影片。
  emit('media-click', item, similarPosterMap.value[item.Id] || '');
};

const updatePlaybackPosition = (payload: { itemId: string; positionTicks: number; played?: boolean }) => {
  const item = detailItem.value;
  if (!item || item.Id !== payload.itemId) return;

  const durationTicks = item.RunTimeTicks || item.MediaSources?.[0]?.RunTimeTicks || 0;
  // 播放器回传后立即刷新详情页，避免等待下一次从服务器加载详情。
  item.UserData = {
    ...item.UserData,
    PlaybackPositionTicks: payload.played ? 0 : payload.positionTicks,
    PlayedPercentage:
      durationTicks > 0 ? Math.min((payload.positionTicks / durationTicks) * 100, 100) : item.UserData?.PlayedPercentage,
    Played: Boolean(payload.played),
  };
};

const handleSimilarClick = (item: EmbyItem) => {
  // Avoid opening a similar item when mouse drag ends with a click event.
  if (preventSimilarClick) return;
  openSimilarDetail(item);
};

const handlePersonClick = (person: EmbyPerson) => {
  // 横向拖拽结束触发 click 时不进入人物详情，和类似影片列表保持一致。
  if (preventSimilarClick || !person.Id) return;
  emit('person-click', person, personImageMap.value[person.Id] || '');
};

watch(
  () => props.itemId,
  (itemId) => {
    embyPlayerRef.value?.close();
    activePosterUrl.value = props.posterUrl || '';
    void loadMediaDetail(itemId);
  },
  { immediate: true },
);

// 横向列表鼠标拖拽滚动
// Horizontal lists render after async detail data, so template events keep drag ready.
const startHorizontalDrag = (event: MouseEvent) => {
  if (event.button !== 0) return;
  const target = event.currentTarget as HTMLElement;
  horizontalDragState.target = target;
  horizontalDragState.startX = event.pageX;
  horizontalDragState.scrollLeft = target.scrollLeft;
  horizontalDragState.moved = false;
  target.classList.add('dragging');
};

const moveHorizontalDrag = (event: MouseEvent) => {
  const target = horizontalDragState.target;
  if (!target || event.currentTarget !== target) return;

  const walk = event.pageX - horizontalDragState.startX;
  if (Math.abs(walk) > 3) {
    horizontalDragState.moved = true;
    event.preventDefault();
  }
  target.scrollLeft = horizontalDragState.scrollLeft - walk;
};

const stopHorizontalDrag = () => {
  const target = horizontalDragState.target;
  if (!target) return;

  target.classList.remove('dragging');
  if (horizontalDragState.moved) {
    preventSimilarClick = true;
    window.setTimeout(() => {
      preventSimilarClick = false;
    });
  }

  horizontalDragState.target = null;
  horizontalDragState.startX = 0;
  horizontalDragState.scrollLeft = 0;
  horizontalDragState.moved = false;
};

const scrollHorizontalList = (event: MouseEvent, direction: -1 | 1) => {
  const button = event.currentTarget as HTMLElement;
  const wrap = button.closest('.horizontal-list-wrap');
  const list = wrap?.querySelector<HTMLElement>('.horizontal-list');
  if (!list) return;

  // Keep button scrolling predictable across artwork and poster sized lists.
  const distance = Math.max(280, Math.floor(list.clientWidth * 0.72));
  list.scrollBy({ left: direction * distance, behavior: 'smooth' });
  button.blur();
};

// 组件卸载时让未完成的异步图片加载失效，避免返回列表后继续写入旧状态。
onUnmounted(() => {
  detailLoadVersion += 1;
});
</script>

<template>
  <div ref="detailScrollRef" class="detail-view">
    <!-- 独立吸顶头部避免返回入口随详情内容滚出可视区域。 -->
    <header class="detail-header">
      <el-button
        :icon="ArrowLeft"
        class="detail-back"
        circle
        aria-label="返回媒体列表"
        @click="emit('back')"
      />
      <span class="detail-header-title" :title="detailItem?.Name || '媒体详情'">
        {{ detailItem?.Name || '媒体详情' }}
      </span>
    </header>

    <div
      class="detail-hero"
      :style="detailBackgroundImage ? { backgroundImage: `url(${detailBackgroundImage})` } : undefined"
    >
      <div class="detail-hero-shade">
        <div v-if="detailLoading" class="detail-loading">媒体详情加载中...</div>
        <div v-else-if="detailErrorMessage" class="detail-loading detail-error">{{ detailErrorMessage }}</div>
        <template v-else-if="detailItem">
          <div class="detail-poster">
            <img v-if="detailPrimaryPoster" :src="detailPrimaryPoster" :alt="detailItem.Name" />
            <div v-else class="poster-placeholder">
              <el-icon><VideoCamera /></el-icon>
            </div>
          </div>

          <section class="detail-summary">
            <!-- 长标题最多展示两行，悬浮时通过 title 查看完整内容。 -->
            <h1 :title="detailItem.Name">{{ detailItem.Name }}</h1>
            <div class="detail-facts">
              <span v-for="row in itemInfoRows" :key="row.label">
                <el-icon v-if="row.label === '评分'"><Star /></el-icon>
                {{ row.value }}
              </span>
            </div>
            <div v-if="playbackResume" class="resume-progress">
              <div class="resume-progress-label">
                <span>{{ playbackResume.label }}</span>
                <span>{{ Math.round(playbackResume.percentage) }}%</span>
              </div>
              <div
                class="resume-progress-track"
                role="progressbar"
                aria-label="上次播放进度"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-valuenow="Math.round(playbackResume.percentage)"
                :aria-valuetext="playbackResume.label"
              >
                <span :style="{ width: `${playbackResume.percentage}%` }"></span>
              </div>
            </div>
            <div class="detail-actions">
              <el-button
                :icon="VideoPlay"
                class="play-button"
                type="primary"
                size="large"
                :disabled="!canPlayDetail"
                :title="canPlayDetail ? `${playButtonLabel} ${detailItem.Name}` : '暂无可播放媒体源'"
                @click="openPlayer"
              >
                {{ playButtonLabel }}
              </el-button>
              <button
                :class="['favorite-button', { active: detailItem.UserData?.IsFavorite }]"
                type="button"
                :disabled="favoriteUpdating"
                :aria-label="detailItem.UserData?.IsFavorite ? `取消收藏 ${detailItem.Name}` : `收藏 ${detailItem.Name}`"
                :aria-pressed="Boolean(detailItem.UserData?.IsFavorite)"
                :title="detailItem.UserData?.IsFavorite ? '取消收藏' : '收藏'"
                @click="toggleFavorite"
              >
                <!-- 使用与列表页一致的描边心形图标，收藏后填充主题色。 -->
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78Z" />
                </svg>
              </button>
            </div>
          </section>
          <!-- 简介独占下一行，避免被右侧摘要宽度限制；悬浮可查看完整内容。 -->
          <p v-if="detailItem.Overview" class="detail-overview" :title="detailItem.Overview">{{ detailItem.Overview }}</p>
        </template>
      </div>
    </div>

    <div v-if="detailItem" class="detail-scroll">
      <section v-if="detailImageRefs.length > 0" class="detail-section">
        <div class="section-title">
          <el-icon><Picture /></el-icon>
          <h3>影片图片与艺术图</h3>
          <span v-if="detailImageLoading">加载中...</span>
        </div>
        <div class="horizontal-list-wrap">
          <el-button
            :icon="ArrowLeft"
            class="horizontal-nav horizontal-nav-left"
            circle
            aria-label="Scroll left"
            @click.stop="scrollHorizontalList($event, -1)"
          />
          <div
            class="horizontal-list artwork-list"
            @mousedown="startHorizontalDrag"
            @mousemove="moveHorizontalDrag"
            @mouseup="stopHorizontalDrag"
            @mouseleave="stopHorizontalDrag"
          >
            <div v-for="image in detailImageRefs" :key="image.key" class="artwork-card">
              <img v-if="detailImageMap[image.key]" :src="detailImageMap[image.key]" :alt="image.label" loading="lazy" />
              <div v-else class="poster-placeholder"><el-icon><Picture /></el-icon></div>
              <span>{{ image.label }}</span>
            </div>
          </div>
          <el-button
            :icon="ArrowRight"
            class="horizontal-nav horizontal-nav-right"
            circle
            aria-label="Scroll right"
            @click.stop="scrollHorizontalList($event, 1)"
          />
        </div>
      </section>

      <section v-if="creditPeople.length > 0" class="detail-section">
        <div class="section-title">
          <el-icon><User /></el-icon>
          <h3>演员与导演</h3>
        </div>
        <div
          class="horizontal-list cast-list"
          @mousedown="startHorizontalDrag"
          @mousemove="moveHorizontalDrag"
          @mouseup="stopHorizontalDrag"
          @mouseleave="stopHorizontalDrag"
        >
          <button
            v-for="person in creditPeople"
            :key="person.Id || `${person.Type}-${person.Name}`"
            class="cast-card"
            type="button"
            :disabled="!person.Id"
            @click="handlePersonClick(person)"
          >
            <div class="cast-avatar">
              <img v-if="person.Id && personImageMap[person.Id]" :src="personImageMap[person.Id]" :alt="person.Name" loading="lazy" />
              <el-icon v-else><User /></el-icon>
            </div>
            <strong :title="person.Name">{{ person.Name }}</strong>
            <span>{{ formatPersonType(person) }}</span>
          </button>
        </div>
      </section>

      <section v-if="similarItems.length > 0" class="detail-section">
        <div class="section-title">
          <el-icon><CollectionTag /></el-icon>
          <h3>更多类似</h3>
        </div>
        <div class="horizontal-list-wrap">
          <el-button
            :icon="ArrowLeft"
            class="horizontal-nav horizontal-nav-left"
            circle
            aria-label="Scroll left"
            @click.stop="scrollHorizontalList($event, -1)"
          />
          <div
            class="horizontal-list similar-list"
            @mousedown="startHorizontalDrag"
            @mousemove="moveHorizontalDrag"
            @mouseup="stopHorizontalDrag"
            @mouseleave="stopHorizontalDrag"
          >
            <button
              v-for="item in similarItems"
              :key="item.Id"
              class="similar-card"
              type="button"
              @click="handleSimilarClick(item)"
            >
              <div class="similar-poster">
                <img v-if="similarPosterMap[item.Id]" :src="similarPosterMap[item.Id]" :alt="item.Name" loading="lazy" />
                <div v-else class="poster-placeholder"><el-icon><VideoCamera /></el-icon></div>
              </div>
              <strong :title="item.Name">{{ item.Name }}</strong>
              <span>{{ item.ProductionYear || '-' }}</span>
            </button>
          </div>
          <el-button
            :icon="ArrowRight"
            class="horizontal-nav horizontal-nav-right"
            circle
            aria-label="Scroll right"
            @click.stop="scrollHorizontalList($event, 1)"
          />
        </div>
      </section>

      <section class="detail-section info-section">
        <div class="section-title">
          <el-icon><Document /></el-icon>
          <h3>其它信息</h3>
        </div>
        <div class="info-grid">
          <div v-if="detailItem.Genres?.length" class="info-block">
            <h4><el-icon><Film /></el-icon>流派</h4>
            <p>{{ detailItem.Genres.join('，') }}</p>
          </div>
          <div v-if="detailItem.Tags?.length" class="info-block">
            <h4><el-icon><PriceTag /></el-icon>标签</h4>
            <p>{{ detailItem.Tags.join('，') }}</p>
          </div>
          <div v-if="detailItem.Studios?.length" class="info-block">
            <h4><el-icon><OfficeBuilding /></el-icon>工作室</h4>
            <p>{{ detailItem.Studios.map((studio) => studio.Name).filter(Boolean).join('，') }}</p>
          </div>
          <div class="info-block">
            <h4><el-icon><Calendar /></el-icon>媒体信息</h4>
            <p v-if="activeMediaSource?.Path || detailItem.Path">{{ activeMediaSource?.Path || detailItem.Path }}</p>
            <p>
              <template v-if="activeMediaSource?.Container">{{ activeMediaSource.Container.toUpperCase() }}</template>
              <template v-if="activeMediaSource?.Size">　{{ formatFileSize(activeMediaSource.Size) }}</template>
            </p>
            <p v-if="detailItem.DateCreated">添加于 {{ formatDateTime(detailItem.DateCreated) }}</p>
          </div>
        </div>
      </section>

      <section v-if="videoStreams.length || audioStreams.length" class="detail-section stream-section">
        <div class="section-title">
          <el-icon><Clock /></el-icon>
          <h3>视频信息</h3>
        </div>
        <div class="stream-grid">
          <div v-for="(stream, index) in videoStreams" :key="`video-${index}-${stream.Title || stream.Codec}`" class="stream-card">
            <h4><el-icon><VideoCamera /></el-icon>视频</h4>
            <dl>
              <template v-for="row in getMediaStreamRows(stream)" :key="row.label">
                <dt>{{ row.label }}</dt>
                <dd>{{ row.value }}</dd>
              </template>
            </dl>
          </div>
          <div v-for="(stream, index) in audioStreams" :key="`audio-${index}-${stream.Title || stream.Codec}`" class="stream-card">
            <h4><el-icon><Headset /></el-icon>音频</h4>
            <dl>
              <template v-for="row in getMediaStreamRows(stream)" :key="row.label">
                <dt>{{ row.label }}</dt>
                <dd>{{ row.value }}</dd>
              </template>
            </dl>
          </div>
        </div>
      </section>
    </div>

    <EmbyPlayer ref="embyPlayerRef" @progress-update="updatePlaybackPosition" />
  </div>
</template>

<style scoped>
.detail-view {
  flex: 1;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-x: hidden;
  overflow-y: auto; /* 父级主区域隐藏溢出时，让详情页整体包含顶部区域一起纵向滚动。 */
  color: #1f2937;
  background: #fff;
}

.detail-header {
  position: sticky;
  top: 0;
  z-index: 10;
  flex-shrink: 0;
  min-height: 56px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 22px;
  box-sizing: border-box;
  border-bottom: 1px solid #ebeef5;
  background: rgba(255, 255, 255, 0.96);
}

.detail-header-title {
  min-width: 0;
  overflow: hidden;
  color: #111827;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-hero {
  flex-shrink: 0;
  min-height: 360px;
  background-position: center;
  background-size: cover;
  background-color: #eef2f7;
}

.detail-hero-shade {
  min-height: 360px;
  position: relative;
  display: grid;
  grid-template-columns: 190px minmax(0, 1fr);
  /* 海报和详情内容顶部对齐，避免简介高度变化时海报向下移动。 */
  align-items: start;
  column-gap: 26px;
  row-gap: 18px;
  padding: 28px 34px;
  box-sizing: border-box;
  /* 浅色遮罩保留背景图层次，同时保证标题和简介在复杂图片上清晰可读。 */
  background:
    linear-gradient(90deg, rgba(255, 255, 255, 0.97) 0%, rgba(255, 255, 255, 0.9) 48%, rgba(255, 255, 255, 0.72) 100%),
    linear-gradient(180deg, rgba(255, 255, 255, 0.18) 0%, #fff 100%);
}

.detail-back {
  flex: 0 0 auto;
  box-shadow: 0 6px 18px rgba(31, 41, 55, 0.12);
}

.detail-loading {
  grid-column: 1 / -1;
  align-self: center;
  padding: 26px;
  color: #606266;
  text-align: center;
}

.detail-error {
  color: #f56c6c;
}

.detail-poster {
  width: 190px;
  aspect-ratio: 2 / 3;
  border-radius: 8px;
  overflow: hidden;
  background: #f5f7fa;
  box-shadow: 0 14px 34px rgba(31, 41, 55, 0.14);
}

.detail-poster img,
.artwork-card img,
.cast-avatar img,
.similar-poster img {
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

.detail-summary {
  min-width: 0;
}

.detail-summary h1 {
  margin: 0;
  max-width: 980px;
  overflow: hidden;
  display: -webkit-box;
  font-size: 34px;
  line-height: 1.18;
  font-weight: 700;
  letter-spacing: 0;
  color: #111827;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.detail-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 14px;
  margin-top: 15px;
  color: #606266;
  font-size: 14px;
}

.detail-facts span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
}

.detail-facts .el-icon {
  color: #e6a23c;
}

.resume-progress {
  width: min(520px, 100%);
  margin-top: 18px;
}

.resume-progress-label {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 7px;
  color: #4b5563;
  font-size: 13px;
  line-height: 1.4;
}

.resume-progress-track {
  width: 100%;
  height: 5px;
  overflow: hidden;
  border-radius: 3px;
  background: #d8dee8;
}

.resume-progress-track span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: #409eff;
  transition: width 0.2s ease;
}

@media (prefers-reduced-motion: reduce) {
  .resume-progress-track span {
    transition: none;
  }

  .play-button,
  .favorite-button {
    transition: none;
  }
}

.detail-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 18px;
}

.play-button {
  min-width: 124px;
  height: 44px;
  padding: 0 22px;
  border-color: #337ecc;
  border-radius: 8px;
  background: #337ecc;
  box-shadow: 0 6px 16px rgba(51, 126, 204, 0.22);
  font-weight: 600;
  letter-spacing: 0;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
}

.play-button:not(.is-disabled):hover,
.play-button:not(.is-disabled):focus-visible {
  border-color: #409eff;
  background: #409eff;
  box-shadow: 0 8px 20px rgba(64, 158, 255, 0.28);
}

.play-button:not(.is-disabled):focus-visible {
  box-shadow: 0 0 0 3px rgba(64, 158, 255, 0.24);
}

.play-button.is-disabled {
  cursor: not-allowed;
  box-shadow: none;
}

/* 收藏按钮与播放按钮统一尺寸、圆角和轻阴影，并沿用列表页的心形状态反馈。 */
.favorite-button {
  width: 44px;
  height: 44px;
  flex: 0 0 44px;
  padding: 0;
  border: 1px solid rgba(144, 147, 153, 0.28);
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.88);
  box-shadow: 0 6px 16px rgba(31, 41, 55, 0.1);
  color: #4b5563;
  cursor: pointer;
  transition: border-color 0.2s ease, color 0.2s ease, background-color 0.2s ease, box-shadow 0.2s ease, opacity 0.2s ease;
}

.favorite-button svg {
  width: 21px;
  height: 21px;
  fill: transparent;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.favorite-button:not(:disabled):hover,
.favorite-button:not(:disabled):focus-visible,
.favorite-button.active {
  border-color: #f56c6c;
  color: #f04444;
}

.favorite-button:not(:disabled):hover {
  background: #fff7f7;
  box-shadow: 0 8px 20px rgba(245, 108, 108, 0.16);
}

.favorite-button:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px rgba(229, 9, 20, 0.18);
}

.favorite-button.active svg {
  fill: currentColor;
}

.favorite-button:disabled {
  cursor: wait;
  opacity: 0.58;
  box-shadow: none;
}

.detail-overview {
  grid-column: 1 / -1;
  max-width: none;
  margin: 0;
  overflow: hidden;
  display: -webkit-box;
  color: #303133;
  line-height: 1.65;
  font-size: 14px;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.detail-scroll {
  flex-shrink: 0;
  padding: 0 34px 34px;
  box-sizing: border-box;
}

.detail-section {
  margin-top: 26px;
}

.section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.section-title h3 {
  margin: 0;
  color: #111827;
  font-size: 18px;
  line-height: 1.3;
}

.section-title span {
  margin-left: 4px;
  color: #909399;
  font-size: 12px;
}

.horizontal-list-wrap {
  position: relative;
}

.horizontal-list {
  display: flex;
  gap: 16px;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 2px 0 10px;
  scrollbar-width: none; /* Firefox */
  cursor: grab;
  user-select: none;
}

.horizontal-list::-webkit-scrollbar {
  display: none; /* Chrome, Safari, Edge */
}

.horizontal-list:active {
  cursor: grabbing;
}

.horizontal-list.dragging {
  cursor: grabbing;
}

.horizontal-list img {
  pointer-events: none; /* Keep image drag from interrupting horizontal list scrolling. */
}

.horizontal-nav {
  position: absolute;
  top: 50%;
  z-index: 2;
  width: 44px;
  height: 44px;
  border: 1px solid #dcdfe6;
  color: #1f2937;
  background: rgba(255, 255, 255, 0.96);
  box-shadow: 0 8px 22px rgba(31, 41, 55, 0.16);
  opacity: 0;
  pointer-events: none;
  transform: translateY(-50%);
  transition: opacity 0.18s ease, background-color 0.18s ease;
}

.horizontal-nav:hover,
.horizontal-nav:focus-visible {
  color: #1677ff;
  background: #ecf5ff;
}

.horizontal-list-wrap:hover .horizontal-nav,
.horizontal-nav:focus-visible {
  opacity: 1;
  pointer-events: auto;
}

.horizontal-nav-left {
  left: 10px;
}

.horizontal-nav-right {
  right: 10px;
}

.artwork-card,
.cast-card,
.similar-card,
.info-block,
.stream-card {
  border-radius: 8px;
  background: #fff;
  border: 1px solid #ebeef5;
}

.artwork-card {
  flex: 0 0 min(330px, 78vw);
  overflow: hidden;
}

.artwork-card img,
.artwork-card .poster-placeholder {
  width: 100%;
  aspect-ratio: 16 / 9;
}

.artwork-card span {
  display: block;
  padding: 9px 10px;
  color: #606266;
  font-size: 13px;
}

.cast-card {
  flex: 0 0 138px;
  padding: 10px;
  box-sizing: border-box;
  cursor: pointer;
  text-align: left;
  font: inherit;
  color: inherit;
}

.cast-card:disabled {
  cursor: default;
}

.cast-card:focus-visible {
  outline: 2px solid #409eff;
  outline-offset: 3px;
}

.cast-avatar {
  width: 100%;
  aspect-ratio: 3 / 4;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 6px;
  color: #a8abb2;
  background: #f5f7fa;
}

.cast-avatar .el-icon {
  font-size: 34px;
}

.cast-card strong,
.similar-card strong {
  display: block;
  margin-top: 9px;
  color: #303133;
  font-size: 13px;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cast-card span,
.similar-card span {
  display: block;
  margin-top: 3px;
  color: #909399;
  font-size: 12px;
}

.similar-card {
  flex: 0 0 148px;
  width: 148px;
  height: 262px;
  padding: 0;
  border: none;
  cursor: pointer;
  text-align: left;
  font: inherit;
  background: transparent;
  overflow: hidden;
}

.similar-card:focus-visible {
  outline: 2px solid #409eff;
  outline-offset: 3px;
}

.similar-poster {
  width: 148px;
  height: 222px;
  overflow: hidden;
  border-radius: 8px;
  background: #eef2f7;
  box-shadow: 0 2px 8px rgba(31, 41, 55, 0.12);
  flex-shrink: 0;
}

.similar-poster img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.info-grid,
.stream-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 14px;
}

.info-block,
.stream-card {
  min-width: 0;
  padding: 16px;
  box-sizing: border-box;
}

.info-block h4,
.stream-card h4 {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0 0 10px;
  color: #303133;
  font-size: 15px;
}

.info-block p {
  margin: 6px 0 0;
  color: #606266;
  font-size: 13px;
  line-height: 1.55;
  word-break: break-all;
}

.stream-card dl {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr);
  gap: 7px 12px;
  margin: 0;
}

.stream-card dt,
.stream-card dd {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
}

.stream-card dt {
  color: #909399;
}

.stream-card dd {
  color: #303133;
  word-break: break-word;
}

@media (max-width: 720px) {
  .detail-header {
    padding: 0 16px;
  }

  .detail-hero,
  .detail-hero-shade {
    min-height: auto;
  }

  .detail-hero-shade {
    grid-template-columns: 120px minmax(0, 1fr);
    gap: 16px;
    padding: 22px 16px;
  }

  .detail-poster {
    width: 120px;
  }

  .detail-summary h1 {
    font-size: 22px;
  }

  .detail-scroll {
    padding: 0 16px 24px;
  }

  .stream-card dl {
    grid-template-columns: 88px minmax(0, 1fr);
  }
}
</style>
