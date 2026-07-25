<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { ElMessage } from 'element-plus';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CaretRight,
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
import EmbyPlayer from '../../../components/EmbyPlayer.vue';
import ImagePreview from '../../../components/ImagePreview.vue';
import {
  buildDetailImageRefs,
  formatDateTime,
  formatEndTime,
  formatFileSize,
  formatItemType,
  formatPersonType,
  formatPlaybackTime,
  formatRating,
  formatRuntime,
  getErrorText,
  getMediaStreamRows,
  hasPrimaryImage,
} from './EmbyMediaDetail.utils';
import type {
  DetailImageRef,
  EmbyChapter,
  EmbyItem,
  EmbyItemDetail,
  EmbyListResponse,
  EmbyPerson,
  EmbyUserData,
} from './EmbyMediaDetail.types';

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
  (event: 'favorite-change', isFavorite: boolean): void;
}>();

const activePosterUrl = ref('');
const detailItem = ref<EmbyItemDetail | null>(null);
const similarItems = ref<EmbyItem[]>([]);
const detailImageRefs = ref<DetailImageRef[]>([]);
const detailImageMap = ref<Record<string, string>>({});
const chapterImageMap = ref<Record<string, string>>({});
const personImageMap = ref<Record<string, string>>({});
const similarPosterMap = ref<Record<string, string>>({});
// 艺术图预览复用全局图片查看器，并记录用户点击图片在已加载列表中的位置。
const showArtworkPreview = ref(false);
const artworkPreviewIndex = ref(0);
const detailScrollRef = ref<HTMLElement | null>(null);
const embyPlayerRef = ref<{ play: (itemId: string, startPositionTicks?: number) => Promise<void>; close: () => void } | null>(null);
// 收藏请求进行中时锁定按钮，避免连续点击产生相互覆盖的状态更新。
const favoriteUpdating = ref(false);

const detailLoading = ref(false);
const detailImageLoading = ref(false);
const chapterImageLoading = ref(false);
const detailErrorMessage = ref('');
let detailLoadVersion = 0;
let preventHorizontalItemClick = false;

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
// 影片图片与艺术图列表只展示 Emby 返回的艺术图片，海报仍保留给详情顶部使用。
const artworkImageRefs = computed(() => detailImageRefs.value.filter((image) => image.type !== 'Primary'));
// 预览列表排除尚未加载或加载失败的图片，切换时不会出现空白页。
const loadedArtworkImages = computed(() =>
  artworkImageRefs.value.filter((image) => Boolean(detailImageMap.value[image.key])),
);
const artworkPreviewUrls = computed(() =>
  loadedArtworkImages.value.map((image) => detailImageMap.value[image.key]),
);
const artworkPreviewNames = computed(() => loadedArtworkImages.value.map((image) => image.label));
// 只把普通章节展示为可点击入口，避免将片头、片尾标记误当成章节。
const chapters = computed(() =>
  (detailItem.value?.Chapters || []).filter(
    (chapter) => (!chapter.MarkerType || chapter.MarkerType === 'Chapter') && Number.isFinite(chapter.StartPositionTicks),
  ),
);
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

// 章节卡片复用播放器，并用 Swagger 返回的 StartPositionTicks 覆盖默认续播位置。
const openChapter = (chapter: EmbyChapter) => {
  if (preventHorizontalItemClick) return;
  if (!canPlayDetail.value) {
    ElMessage.warning('当前条目没有可播放的媒体源');
    return;
  }
  void embyPlayerRef.value?.play(detailItem.value?.Id || '', Math.max(0, chapter.StartPositionTicks || 0));
};

// 章节图片键同时包含索引和标签，避免服务端更新章节图后复用旧页面状态。
const getChapterImageKey = (chapter: EmbyChapter, index: number) =>
  `${chapter.ChapterIndex ?? index}-${chapter.ImageTag || 'no-image'}`;
// 旧版服务端可能不返回章节名称，统一提供稳定的中文回退文案。
const getChapterName = (chapter: EmbyChapter, index: number) => chapter.Name || `章节 ${index + 1}`;

// 点击艺术图时从对应位置打开预览；拖拽横向列表结束时不误触发查看。
const openArtworkPreview = (image: DetailImageRef) => {
  if (preventHorizontalItemClick || !detailImageMap.value[image.key]) return;

  const imageIndex = loadedArtworkImages.value.findIndex((loadedImage) => loadedImage.key === image.key);
  if (imageIndex < 0) return;

  artworkPreviewIndex.value = imageIndex;
  showArtworkPreview.value = true;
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
    const isFavorite = userData.IsFavorite ?? nextFavorite;
    item.UserData = {
      ...item.UserData,
      IsFavorite: isFavorite,
    };
    // 详情页将服务端最终收藏状态上报，供外层侧边栏同步收藏总数。
    emit('favorite-change', isFavorite);
  } catch (error) {
    ElMessage.error(`收藏状态更新失败：${getErrorText(error)}`);
  } finally {
    favoriteUpdating.value = false;
  }
};

const resetDetailState = () => {
  detailItem.value = null;
  similarItems.value = [];
  detailImageRefs.value = [];
  detailImageMap.value = {};
  chapterImageMap.value = {};
  personImageMap.value = {};
  similarPosterMap.value = {};
  detailLoading.value = false;
  detailImageLoading.value = false;
  chapterImageLoading.value = false;
  detailErrorMessage.value = '';
  favoriteUpdating.value = false;
  // 切换媒体时同步关闭旧图片的预览，避免继续显示上一条目的艺术图。
  showArtworkPreview.value = false;
  artworkPreviewIndex.value = 0;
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

const loadChapterImages = async (item: EmbyItemDetail, version: number) => {
  // ChapterIndex 对应 Emby 图片接口中的 Index；没有图片标签的章节保留占位图。
  const chaptersWithImages = (item.Chapters || [])
    .filter(
      (chapter) =>
        (!chapter.MarkerType || chapter.MarkerType === 'Chapter') &&
        Number.isFinite(chapter.StartPositionTicks),
    )
    .map((chapter, index) => ({ chapter, index }))
    .filter(({ chapter }) => chapter.ImageTag);
  if (chaptersWithImages.length === 0) return;

  chapterImageLoading.value = true;
  await Promise.all(
    chaptersWithImages.map(async ({ chapter, index }) => {
      try {
        const imageIndex = chapter.ChapterIndex ?? index;
        const imageUrl = await cacheEmbyImage(item.Id, 'Chapter', imageIndex, 640);
        if (version === detailLoadVersion) {
          chapterImageMap.value[getChapterImageKey(chapter, index)] = imageUrl;
        }
      } catch {
        // 单张章节图失败时保留占位图，不阻断其它章节及详情内容。
      }
    }),
  );
  if (version === detailLoadVersion) {
    chapterImageLoading.value = false;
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
    void loadChapterImages(detailResult, currentVersion);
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
  if (preventHorizontalItemClick) return;
  openSimilarDetail(item);
};

const handlePersonClick = (person: EmbyPerson) => {
  // 横向拖拽结束触发 click 时不进入人物详情，和类似影片列表保持一致。
  if (preventHorizontalItemClick || !person.Id) return;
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
    preventHorizontalItemClick = true;
    window.setTimeout(() => {
      preventHorizontalItemClick = false;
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
      <!-- 章节使用服务端生成的 Chapter 图片，点击后从该章节时间直接开始播放。 -->
      <section v-if="chapters.length > 0" class="detail-section">
        <div class="section-title">
          <el-icon><VideoPlay /></el-icon>
          <h3>章节</h3>
          <span v-if="chapterImageLoading">加载中...</span>
        </div>
        <div class="horizontal-list-wrap">
          <el-button
            :icon="ArrowLeft"
            class="horizontal-nav horizontal-nav-left"
            circle
            aria-label="向左滚动章节"
            @click.stop="scrollHorizontalList($event, -1)"
          />
          <div
            class="horizontal-list chapter-list"
            @mousedown="startHorizontalDrag"
            @mousemove="moveHorizontalDrag"
            @mouseup="stopHorizontalDrag"
            @mouseleave="stopHorizontalDrag"
          >
            <button
              v-for="(chapter, index) in chapters"
              :key="getChapterImageKey(chapter, index)"
              class="chapter-card"
              type="button"
              :disabled="!canPlayDetail"
              :title="`播放${getChapterName(chapter, index)}，从 ${formatPlaybackTime(chapter.StartPositionTicks || 0)} 开始`"
              @click="openChapter(chapter)"
            >
              <span class="chapter-thumbnail">
                <img
                  v-if="chapterImageMap[getChapterImageKey(chapter, index)]"
                  :src="chapterImageMap[getChapterImageKey(chapter, index)]"
                  :alt="getChapterName(chapter, index)"
                  loading="lazy"
                />
                <span v-else class="poster-placeholder"><el-icon><Picture /></el-icon></span>
                <!-- 纯三角图标避免与圆形浮层叠成双圆圈。 -->
                <span class="chapter-play" aria-hidden="true"><el-icon><CaretRight /></el-icon></span>
              </span>
              <strong>{{ getChapterName(chapter, index) }}</strong>
              <span class="chapter-time">{{ formatPlaybackTime(chapter.StartPositionTicks || 0) }}</span>
            </button>
          </div>
          <el-button
            :icon="ArrowRight"
            class="horizontal-nav horizontal-nav-right"
            circle
            aria-label="向右滚动章节"
            @click.stop="scrollHorizontalList($event, 1)"
          />
        </div>
      </section>

      <section v-if="artworkImageRefs.length > 0" class="detail-section">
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
            <button
              v-for="image in artworkImageRefs"
              :key="image.key"
              class="artwork-card"
              type="button"
              :disabled="!detailImageMap[image.key]"
              :aria-label="`查看大图：${image.label}`"
              @click="openArtworkPreview(image)"
            >
              <img v-if="detailImageMap[image.key]" :src="detailImageMap[image.key]" :alt="image.label" loading="lazy" />
              <div v-else class="poster-placeholder"><el-icon><Picture /></el-icon></div>
              <span>{{ image.label }}</span>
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
    <!-- 图片查看器内置缩放、上一张/下一张、键盘切换和关闭交互。 -->
    <ImagePreview
      v-model:visible="showArtworkPreview"
      :image-urls="artworkPreviewUrls"
      :image-names="artworkPreviewNames"
      :initial-index="artworkPreviewIndex"
    />
  </div>
</template>

<style scoped src="./EmbyMediaDetail.css"></style>
