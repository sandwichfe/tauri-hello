<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { ElMessage } from 'element-plus';
import {
  ArrowDown,
  Check,
  Folder,
  MoreFilled,
  Picture,
  Search,
  Star,
  User,
  VideoCamera,
} from '@element-plus/icons-vue';
import EmbyLogin from './EmbyLogin.vue';
import EmbyMediaDetail from './EmbyMediaDetail.vue';
import EmbyPersonDetail from './EmbyPersonDetail.vue';
import EmbyPlayer from '../components/EmbyPlayer.vue';
import { useRoute, useRouter } from 'vue-router';
import {
  clearSavedEmbySession,
  defaultEmbyServerUrl,
  normalizeEmbyServerUrl,
  readSavedEmbySession,
} from '../utils/embyAuth';

// Emby 媒体库与媒体项结构，只保留列表展示需要的字段。
interface EmbyItem {
  Id: string;
  Name: string;
  Type?: string;
  ProductionYear?: number;
  CommunityRating?: number;
  RunTimeTicks?: number;
  OfficialRating?: string;
  ChildCount?: number;
  Width?: number;
  Height?: number;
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
  UserData?: EmbyUserData;
}

interface EmbyUserData {
  IsFavorite?: boolean;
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
}

const serverUrl = ref(defaultEmbyServerUrl);
const accessToken = ref('');
const userId = ref('');
const currentUserName = ref('');

const libraries = ref<EmbyItem[]>([]);
const activeLibraryId = ref('');
// Use a local sentinel so the favorites view can share the existing list and paging state.
const favoritesLibraryId = '__favorites__';
const mediaItems = ref<EmbyItem[]>([]);
const posterMap = ref<Record<string, string>>({});
const routePosterMap = ref<Record<string, string>>({});
const routePersonMap = ref<Record<string, { name: string; posterUrl: string }>>({});
const mediaScrollRef = ref<HTMLElement | null>(null);
// 显式保存列表滚动位置，避免列表隐藏和重新参与布局时由浏览器产生位置偏移。
let savedMediaScrollTop = 0;
const embyPlayerRef = ref<{ play: (itemId: string) => Promise<void> } | null>(null);
const favoriteUpdatingIds = ref(new Set<string>());
const route = useRoute();
const router = useRouter();

const libraryLoading = ref(false);
const itemLoading = ref(false);
const pageLoading = ref(false);
const posterLoading = ref(false);
const errorMessage = ref('');
let posterLoadVersion = 0;
const pageSize = 100;
const mediaTotalCount = ref(0);
const savedSortKey = 'emby-client-sort';
const savedImageStyleKey = 'emby-client-image-style';

const mediaTypeFilter = ref('');
const mediaStatusFilter = ref('');
const mediaMarkFilter = ref('');
const videoTypeFilter = ref('');
const searchKeyword = ref('');
const searchExpanded = ref(false);
const toolbarSearchInputRef = ref<{ focus: () => void } | null>(null);
const toolbarSearchRef = ref<HTMLElement | null>(null);
const productionYearFilter = ref<number>();
const sortBy = ref('SortName');
const sortOrder = ref('Ascending');
const imageStyle = ref<'poster' | 'backdrop'>('poster');
const filterPopoverVisible = ref(false);
const sortPopoverVisible = ref(false);
const layoutPopoverVisible = ref(false);

const mediaTypeOptions = [
  { label: '全部类型', value: '' },
  { label: '电影', value: 'Movie' },
  { label: '剧集', value: 'Series' },
  { label: '视频', value: 'Video' },
];

// 筛选项只使用 Emby Items 接口文档中明确支持的白名单值，避免前端生成无效查询。
const mediaStatusOptions = [
  { label: '全部状态', value: '' },
  { label: '未观看', value: 'IsUnplayed' },
  { label: '已观看', value: 'IsPlayed' },
  { label: '继续观看', value: 'IsResumable' },
];

const mediaMarkOptions = [
  { label: '全部偏好', value: '' },
  { label: '收藏', value: 'IsFavorite' },
  { label: '喜欢', value: 'Likes' },
  { label: '不喜欢', value: 'Dislikes' },
];

const videoTypeOptions = [
  { label: '全部视频', value: '' },
  { label: '视频文件', value: 'videofile' },
  { label: 'DVD', value: 'dvd' },
  { label: '蓝光', value: 'bluray' },
  { label: 'ISO', value: 'iso' },
];

// 排序文案对齐 Emby Web 常用名称，减少同义字段造成的选择成本。
const sortByOptions = [
  { label: 'IMDb评分', value: 'CommunityRating' },
  { label: '分辨率', value: 'Height' },
  { label: '加入日期', value: 'DateCreated' },
  { label: '发行日期', value: 'PremiereDate' },
  { label: '播放日期', value: 'DatePlayed' },
  { label: '播放时长', value: 'Runtime' },
  { label: '文件名', value: 'SortName' },
];

const sortOrderOptions = [
  { label: '升序', value: 'Ascending' },
  { label: '降序', value: 'Descending' },
];

const imageStyleOptions = [
  { label: '海报', value: 'poster' },
  { label: '背景图', value: 'backdrop' },
];

const isLoggedIn = computed(() => Boolean(accessToken.value && userId.value));
const isEmbyRoute = computed(() => route.path.startsWith('/emby'));
const isEmbyLoginRoute = computed(() => route.name === 'emby-login');
const isFavoritesView = computed(() => activeLibraryId.value === favoritesLibraryId);
const activeLibrary = computed(() => libraries.value.find((item) => item.Id === activeLibraryId.value));
const activeListTitle = computed(() => (isFavoritesView.value ? '我喜欢的' : activeLibrary.value?.Name || '媒体列表'));
const hasMoreMedia = computed(() => mediaItems.value.length < mediaTotalCount.value);
const mediaQueryDisabled = computed(() => itemLoading.value || pageLoading.value || !activeLibraryId.value);
const mediaTotalText = computed(() => {
  if (itemLoading.value) return '加载中';
  if (mediaTotalCount.value > 0) return `已加载 ${mediaItems.value.length} / ${mediaTotalCount.value} 项`;
  return `共 ${mediaItems.value.length} 项`;
});
const activeItemFilters = computed(() => [mediaStatusFilter.value, mediaMarkFilter.value].filter(Boolean).join(','));
const filterButtonText = computed(() => {
  const selectedFilters = [
    mediaTypeOptions.find((option) => option.value === mediaTypeFilter.value && option.value)?.label,
    mediaStatusOptions.find((option) => option.value === mediaStatusFilter.value && option.value)?.label,
    mediaMarkOptions.find((option) => option.value === mediaMarkFilter.value && option.value)?.label,
    videoTypeOptions.find((option) => option.value === videoTypeFilter.value && option.value)?.label,
    productionYearFilter.value ? `${productionYearFilter.value}` : '',
  ].filter(Boolean);
  return selectedFilters.length > 0 ? selectedFilters.join(' / ') : '全部筛选';
});
const getRouteParam = (value: string | string[] | undefined) => {
  if (Array.isArray(value)) return value[0] || '';
  return value || '';
};
const routeItemId = computed(() => (route.name === 'emby-media' ? getRouteParam(route.params.itemId) : ''));
const routePersonId = computed(() => (route.name === 'emby-person' ? getRouteParam(route.params.personId) : ''));
const routePersonInfo = computed(() => routePersonMap.value[routePersonId.value]);
const routePosterUrl = computed(() => {
  if (!routeItemId.value) return '';
  return routePosterMap.value[routeItemId.value] || posterMap.value[routeItemId.value] || '';
});
const isEmbyDetailRoute = computed(() => route.name === 'emby-media' || route.name === 'emby-person');

// 详情页的返回交给路由历史处理；直接打开详情页时退回 Emby 列表。
const backToPreviousRoute = () => {
  if (window.history.state?.back) {
    router.back();
    return;
  }

  void router.push({ name: 'emby' });
};

// 去掉末尾斜杠，和后端命令保持一致，避免重复拼接路径。
const normalizedServerUrl = () => normalizeEmbyServerUrl(serverUrl.value);

const hasPrimaryImage = (item: EmbyItem) => Boolean(item.ImageTags?.Primary || item.PrimaryImageTag);
const hasBackdropImage = (item: EmbyItem) => Boolean(item.BackdropImageTags?.length);
// 列表图片样式决定当前卡片加载哪一种 Emby 图片资源。
const currentListImageType = computed(() => (imageStyle.value === 'backdrop' ? 'Backdrop' : 'Primary'));
const hasCurrentListImage = (item: EmbyItem) => (
  imageStyle.value === 'backdrop' ? hasBackdropImage(item) : hasPrimaryImage(item)
);

// 画质角标只展示常见的 4K、1080、720，其他分辨率保持列表干净不显示。
const getMediaQualityLabel = (item: EmbyItem) => {
  const width = item.Width || 0;
  const height = item.Height || 0;
  if (!width && !height) return '';

  // 宽银幕视频常会裁掉上下黑边，优先用宽度兜底识别常见来源规格。
  if (width >= 3800 || height >= 2000) return '4K';
  if ((height >= 1000 && height < 1400) || (width >= 1900 && width < 3800 && height < 1400)) return '1080';
  if ((height >= 700 && height < 1000) || (width >= 1200 && width < 1900 && height < 1000)) return '720';
  return '';
};

const getErrorText = (error: unknown) => {
  if (error instanceof Error) return error.message;
  return String(error || '未知错误');
};

// 从本机恢复 Emby token 会话；没有 token 时交给独立登录页处理。
const restoreSavedSession = () => {
  const savedSession = readSavedEmbySession();
  if (!savedSession) return false;

  serverUrl.value = savedSession.serverUrl;
  accessToken.value = savedSession.accessToken;
  userId.value = savedSession.userId;
  currentUserName.value = savedSession.currentUserName;
  return true;
};

// 排序条件单独保存到本机，下次打开页面时继续沿用上次选择。
const restoreSavedSort = () => {
  try {
    const savedSort = window.localStorage.getItem(savedSortKey);
    if (!savedSort) return;

    const parsedSort = JSON.parse(savedSort) as {
      sortBy?: string;
      sortOrder?: string;
    };
    if (sortByOptions.some((option) => option.value === parsedSort.sortBy)) {
      sortBy.value = parsedSort.sortBy || sortBy.value;
    }
    if (sortOrderOptions.some((option) => option.value === parsedSort.sortOrder)) {
      sortOrder.value = parsedSort.sortOrder || sortOrder.value;
    }
  } catch {
    window.localStorage.removeItem(savedSortKey);
  }
};

// 媒体图片展示样式单独保存，避免和搜索、年份等临时查询条件混在一起。
const restoreSavedImageStyle = () => {
  try {
    const savedImageStyle = window.localStorage.getItem(savedImageStyleKey);
    if (imageStyleOptions.some((option) => option.value === savedImageStyle)) {
      imageStyle.value = savedImageStyle as 'poster' | 'backdrop';
    }
  } catch {
    window.localStorage.removeItem(savedImageStyleKey);
  }
};

// 只持久化图片展示样式，列表内容仍由当前查询条件决定。
const saveImageStylePreference = () => {
  try {
    window.localStorage.setItem(savedImageStyleKey, imageStyle.value);
  } catch {
    ElMessage.warning('图片样式保存失败，请检查本机存储权限');
  }
};

// 只持久化排序字段，避免搜索词、年份等临时筛选条件影响下次进入页面。
const saveSortPreference = () => {
  try {
    window.localStorage.setItem(
      savedSortKey,
      JSON.stringify({
        sortBy: sortBy.value,
        sortOrder: sortOrder.value,
      }),
    );
  } catch {
    ElMessage.warning('排序条件保存失败，请检查本机存储权限');
  }
};

const redirectToLogin = () => {
  if (!isEmbyRoute.value || isEmbyLoginRoute.value) return;

  // 保留原 Emby 地址，登录成功后可以回到用户原本要打开的列表或详情页。
  void router.replace({
    name: 'emby-login',
    query: { redirect: route.fullPath },
  });
};

// 退出登录时清空当前页面数据，避免展示上一个账号的内容。
const handleLogout = () => {
  posterLoadVersion += 1;
  clearSavedEmbySession();
  accessToken.value = '';
  userId.value = '';
  currentUserName.value = '';
  libraries.value = [];
  activeLibraryId.value = '';
  resetMediaState();
  resetDetailState();
  errorMessage.value = '';
  void router.replace({ name: 'emby-login' });
};

// 重置媒体分页数据，切换媒体库和刷新时都从第一页重新加载。
const resetMediaState = () => {
  mediaItems.value = [];
  mediaTotalCount.value = 0;
  posterMap.value = {};
  posterLoading.value = false;
  pageLoading.value = false;
};

// 切换媒体库或返回列表时清理详情页状态，避免旧媒体信息短暂残留。
const resetDetailState = () => {
  routePosterMap.value = {};
  routePersonMap.value = {};
};

const loadLibraries = async () => {
  if (!isLoggedIn.value) return;

  libraryLoading.value = true;
  errorMessage.value = '';
  try {
    const result = await invoke<EmbyListResponse>('emby_get_libraries', {
      serverUrl: normalizedServerUrl(),
      userId: userId.value,
      accessToken: accessToken.value,
    });
    libraries.value = result.Items || [];

    if (libraries.value.length > 0) {
      await selectLibrary(libraries.value[0].Id, false);
    } else {
      activeLibraryId.value = '';
      resetMediaState();
    }
  } catch (error) {
    errorMessage.value = getErrorText(error);
    ElMessage.error(errorMessage.value);
    if (errorMessage.value.includes('HTTP 401') || errorMessage.value.includes('HTTP 403')) {
      // token 失效或无权限时清理本机会话，让用户重新登录获取新的 AccessToken。
      handleLogout();
    }
  } finally {
    libraryLoading.value = false;
  }
};

const selectLibrary = async (libraryId: string, navigateToList = true) => {
  if (!libraryId || (activeLibraryId.value === libraryId && mediaItems.value.length > 0)) {
    if (libraryId && navigateToList && isEmbyDetailRoute.value) {
      await router.push({ name: 'emby' });
    }
    return;
  }

  if (navigateToList && isEmbyDetailRoute.value) {
    await router.push({ name: 'emby' });
  }

  activeLibraryId.value = libraryId;
  resetMediaState();
  resetDetailState();
  errorMessage.value = '';
  posterLoadVersion += 1;
  await nextTick();
  if (mediaScrollRef.value) {
    mediaScrollRef.value.scrollTop = 0;
  }
  await loadMediaPage(true);
};

// Load the cross-library favorites view through the same list pipeline used by a normal media library.
const selectFavorites = async (navigateToList = true) => {
  if (activeLibraryId.value === favoritesLibraryId && mediaItems.value.length > 0) {
    if (navigateToList && isEmbyDetailRoute.value) {
      await router.push({ name: 'emby' });
    }
    return;
  }

  if (navigateToList && isEmbyDetailRoute.value) {
    await router.push({ name: 'emby' });
  }

  activeLibraryId.value = favoritesLibraryId;
  // The favorites source already applies IsFavorite server-side, so clear the duplicate UI filter.
  mediaMarkFilter.value = '';
  resetMediaState();
  resetDetailState();
  errorMessage.value = '';
  posterLoadVersion += 1;
  await nextTick();
  if (mediaScrollRef.value) {
    mediaScrollRef.value.scrollTop = 0;
  }
  await loadMediaPage(true);
};

const loadMediaPage = async (reset = false) => {
  if (!activeLibraryId.value || pageLoading.value || (!reset && !hasMoreMedia.value)) {
    return;
  }

  const currentVersion = posterLoadVersion;
  const startIndex = reset ? 0 : mediaItems.value.length;
  itemLoading.value = reset;
  pageLoading.value = !reset;
  errorMessage.value = '';

  try {
    const result = await invoke<EmbyListResponse>('emby_get_library_items', {
      serverUrl: normalizedServerUrl(),
      userId: userId.value,
      libraryId: isFavoritesView.value ? '' : activeLibraryId.value,
      accessToken: accessToken.value,
      favoriteOnly: isFavoritesView.value,
      startIndex,
      limit: pageSize,
      itemType: mediaTypeFilter.value,
      itemFilters: activeItemFilters.value,
      videoType: videoTypeFilter.value,
      searchTerm: searchKeyword.value.trim(),
      productionYear: productionYearFilter.value,
      sortBy: sortBy.value,
      sortOrder: sortOrder.value,
    });
    if (currentVersion !== posterLoadVersion) {
      return;
    }

    const nextItems = result.Items || [];
    mediaTotalCount.value = result.TotalRecordCount ?? (startIndex + nextItems.length);
    mediaItems.value = reset ? nextItems : [...mediaItems.value, ...nextItems];
    void loadPosters(nextItems, currentVersion);
  } catch (error) {
    if (currentVersion === posterLoadVersion) {
      errorMessage.value = getErrorText(error);
      ElMessage.error(errorMessage.value);
    }
  } finally {
    if (currentVersion === posterLoadVersion) {
      itemLoading.value = false;
      pageLoading.value = false;
      await nextTick();
      loadNextPageIfViewportNotFilled();
    }
  }
};

// 筛选、排序或图片样式变化时重置分页和列表图片状态，从第一页重新拉取。
const reloadMediaByQuery = async () => {
  saveSortPreference();

  if (!activeLibraryId.value || itemLoading.value || pageLoading.value) {
    return;
  }

  resetMediaState();
  errorMessage.value = '';
  posterLoadVersion += 1;
  await nextTick();
  if (mediaScrollRef.value) {
    mediaScrollRef.value.scrollTop = 0;
  }
  await loadMediaPage(true);
};

const handleImageStyleChange = async () => {
  saveImageStylePreference();

  if (!activeLibraryId.value || itemLoading.value || pageLoading.value) {
    return;
  }

  // 图片样式变更后重新拉取第一页，确保列表图片标签和缓存类型一致。
  await reloadMediaByQuery();
};

// 搜索仍通过确认动作刷新；筛选和排序在条件变化后立即刷新列表。
const applySearchQuery = async () => {
  await reloadMediaByQuery();
};

const resetSearchQuery = async () => {
  searchKeyword.value = '';
  await reloadMediaByQuery();
};

// 搜索默认收起为图标，点击后展开并聚焦到输入框，保持右上角工具区简洁。
const expandToolbarSearch = async () => {
  searchExpanded.value = true;
  await nextTick();
  toolbarSearchInputRef.value?.focus();
};

// 点击工具栏搜索区域外的空白处时自动收回，避免展开态长期占位。
const handleDocumentPointerDown = (event: PointerEvent) => {
  if (!searchExpanded.value) return;

  const target = event.target as Node | null;
  if (target && toolbarSearchRef.value?.contains(target)) return;

  searchExpanded.value = false;
};

onMounted(() => {
  document.addEventListener('pointerdown', handleDocumentPointerDown, true);
});

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
});

const updateMediaTypeFilter = async (value: string) => {
  if (mediaTypeFilter.value === value) return;

  mediaTypeFilter.value = value;
  await reloadMediaByQuery();
};

const updateMediaStatusFilter = async (value: string) => {
  if (mediaStatusFilter.value === value) return;

  mediaStatusFilter.value = value;
  await reloadMediaByQuery();
};

const updateMediaMarkFilter = async (value: string) => {
  if (mediaMarkFilter.value === value) return;

  mediaMarkFilter.value = value;
  await reloadMediaByQuery();
};

const updateVideoTypeFilter = async (value: string) => {
  if (videoTypeFilter.value === value) return;

  videoTypeFilter.value = value;
  await reloadMediaByQuery();
};

const handleProductionYearChange = async () => {
  await reloadMediaByQuery();
};

const updateSortBy = async (value: string) => {
  if (sortBy.value === value) return;

  sortBy.value = value;
  await reloadMediaByQuery();
};

const updateSortOrder = async (value: string) => {
  if (sortOrder.value === value) return;

  sortOrder.value = value;
  await reloadMediaByQuery();
};

const applyImageStyle = async (value: string) => {
  if (value !== 'poster' && value !== 'backdrop') return;

  imageStyle.value = value;
  layoutPopoverVisible.value = false;
  await handleImageStyleChange();
};

const resetMediaQuery = async () => {
  mediaTypeFilter.value = '';
  mediaStatusFilter.value = '';
  mediaMarkFilter.value = '';
  videoTypeFilter.value = '';
  searchKeyword.value = '';
  productionYearFilter.value = undefined;
  sortBy.value = 'SortName';
  sortOrder.value = 'Ascending';
  saveSortPreference();
  await reloadMediaByQuery();
};

const saveMediaScrollPosition = () => {
  if (mediaScrollRef.value) {
    savedMediaScrollTop = mediaScrollRef.value.scrollTop;
  }
};

// 这里只负责切换到独立详情组件，进入详情前同步记录当前列表滚动位置。
const openMediaDetail = (item: EmbyItem) => {
  if (!item.Id) return;

  saveMediaScrollPosition();
  routePosterMap.value[item.Id] = posterMap.value[item.Id] || '';
  void router.push({ name: 'emby-media', params: { itemId: item.Id } });
};

// 列表播放直接复用全局 Emby 播放器，播放器内部负责获取媒体源和处理不可播放提示。
const playMedia = (item: EmbyItem) => {
  if (!item.Id) return;
  void embyPlayerRef.value?.play(item.Id);
};

const isFavoriteUpdating = (itemId: string) => favoriteUpdatingIds.value.has(itemId);

const toggleFavorite = async (item: EmbyItem) => {
  if (!item.Id || isFavoriteUpdating(item.Id)) return;

  const nextFavorite = !item.UserData?.IsFavorite;
  favoriteUpdatingIds.value = new Set(favoriteUpdatingIds.value).add(item.Id);
  try {
    const userData = await invoke<EmbyUserData>('emby_set_item_favorite', {
      serverUrl: normalizedServerUrl(),
      userId: userId.value,
      itemId: item.Id,
      accessToken: accessToken.value,
      isFavorite: nextFavorite,
    });
    item.UserData = {
      ...item.UserData,
      IsFavorite: userData.IsFavorite ?? nextFavorite,
    };
    if (!nextFavorite && isFavoritesView.value) {
      // Keep the favorites list truthful immediately after the user removes an item.
      mediaItems.value = mediaItems.value.filter((mediaItem) => mediaItem.Id !== item.Id);
      mediaTotalCount.value = Math.max(0, mediaTotalCount.value - 1);
      delete posterMap.value[item.Id];
    }
  } catch (error) {
    ElMessage.error(`收藏状态更新失败：${getErrorText(error)}`);
  } finally {
    const updatingIds = new Set(favoriteUpdatingIds.value);
    updatingIds.delete(item.Id);
    favoriteUpdatingIds.value = updatingIds;
  }
};

const closeMediaDetail = () => {
  backToPreviousRoute();
};

const openPersonDetail = (person: EmbyPerson, posterUrl?: string) => {
  if (!person.Id) return;

  // 人物详情保持在 Emby 客户端内部，复用当前登录态和当前影片上下文。
  routePersonMap.value[person.Id] = {
    name: person.Name || '',
    posterUrl: posterUrl || '',
  };
  void router.push({ name: 'emby-person', params: { personId: person.Id } });
};

const closePersonDetail = () => {
  backToPreviousRoute();
};

const openMediaFromPerson = (item: EmbyItem, posterUrl?: string) => {
  if (!item.Id) return;

  // 从人物页进入作品详情时写入新的路由历史，浏览器回退可回到人物页。
  routePosterMap.value[item.Id] = posterUrl || '';
  void router.push({ name: 'emby-media', params: { itemId: item.Id } });
};

const openMediaFromDetail = (item: EmbyItem, posterUrl?: string) => {
  if (!item.Id) return;

  // 详情页内继续打开影片时也写入路由历史，保证回退能回到上一部影片。
  routePosterMap.value[item.Id] = posterUrl || '';
  void router.push({ name: 'emby-media', params: { itemId: item.Id } });
};

const handleMediaScroll = () => {
  const el = mediaScrollRef.value;
  if (!el) return;

  // 每次滚动都更新快照，详情返回时恢复到用户离开列表前的准确位置。
  savedMediaScrollTop = el.scrollTop;
  if (errorMessage.value || itemLoading.value || pageLoading.value || !hasMoreMedia.value) {
    return;
  }

  // 距离底部较近时提前加载下一页，让滚动体验更顺滑。
  const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
  if (distanceToBottom < 260) {
    void loadMediaPage(false);
  }
};

const loadNextPageIfViewportNotFilled = () => {
  const el = mediaScrollRef.value;
  if (!el || errorMessage.value || itemLoading.value || pageLoading.value || !hasMoreMedia.value) {
    return;
  }
  if (el.scrollHeight <= el.clientHeight + 20) {
    void loadMediaPage(false);
  }
};

// 列表图片通过 Rust 下载到缓存目录，再用 asset 协议转成本地可访问地址。
const loadPosters = async (sourceItems: EmbyItem[], version: number) => {
  const imageType = currentListImageType.value;
  const items = sourceItems.filter(hasCurrentListImage);
  if (items.length === 0) return;

  posterLoading.value = true;
  const workers = Array.from({ length: Math.min(6, items.length) }, async (_, workerIndex) => {
    for (let index = workerIndex; index < items.length; index += 6) {
      if (version !== posterLoadVersion) return;
      const item = items[index];
      try {
        const imagePath = await invoke<string>('cache_emby_image', {
          serverUrl: normalizedServerUrl(),
          itemId: item.Id,
          accessToken: accessToken.value,
          imageType,
          imageIndex: 0,
          maxWidth: imageType === 'Backdrop' ? 720 : 360,
        });
        if (version === posterLoadVersion) {
          posterMap.value[item.Id] = convertFileSrc(imagePath);
        }
      } catch {
        // 单张列表图片失败不影响整个媒体库列表展示。
      }
    }
  });

  await Promise.all(workers);
  if (version === posterLoadVersion) {
    posterLoading.value = false;
  }
};

restoreSavedSession();
restoreSavedSort();
restoreSavedImageStyle();

watch(isEmbyDetailRoute, async (isDetailRoute, previousIsDetailRoute) => {
  if (!isDetailRoute && previousIsDetailRoute && route.name === 'emby') {
    // 等列表重新显示并完成布局后再恢复，避免 flex 布局重算造成滚动位置漂移。
    const scrollTop = savedMediaScrollTop;
    await nextTick();
    window.requestAnimationFrame(() => {
      if (route.name === 'emby' && mediaScrollRef.value) {
        mediaScrollRef.value.scrollTop = scrollTop;
      }
    });
  }
});

watch(
  () => route.fullPath,
  async () => {
    if (!isEmbyRoute.value) return;

    if (!isLoggedIn.value) {
      restoreSavedSession();
    }

    if (isEmbyLoginRoute.value) {
      if (isLoggedIn.value) {
        await router.replace({ name: 'emby' });
      }
      return;
    }

    if (!isLoggedIn.value) {
      redirectToLogin();
      return;
    }

    // 首次进入 Emby 页面或刷新后，使用已保存 token 直接加载媒体库。
    if (libraries.value.length === 0 && !libraryLoading.value) {
      await loadLibraries();
    }
  },
  { immediate: true },
);
</script>

<template>
  <div class="emby-client">
    <EmbyLogin v-if="isEmbyLoginRoute" />

    <div v-else-if="isLoggedIn" class="emby-layout">
      <aside class="emby-sidebar">
        <div class="sidebar-head">
          <div class="sidebar-title">媒体库</div>
        </div>

        <div v-if="libraryLoading" class="sidebar-status">媒体库加载中...</div>
        <div v-else-if="libraries.length === 0" class="sidebar-status">暂无媒体库</div>
        <template v-else>
          <button
            v-for="library in libraries"
            :key="library.Id"
            :class="['library-button', { active: activeLibraryId === library.Id }]"
            @click="selectLibrary(library.Id)"
          >
            <el-icon><Folder /></el-icon>
            <span class="library-name">{{ library.Name }}</span>
            <span v-if="typeof library.ChildCount === 'number'" class="library-count">{{ library.ChildCount }}</span>
          </button>
        </template>
        <!-- Favorites stays at the bottom of the media-library navigation and queries all visible libraries. -->
        <button
          :class="['library-button', { active: isFavoritesView }]"
          type="button"
          :disabled="libraryLoading"
          @click="selectFavorites()"
        >
          <el-icon><Star /></el-icon>
          <span class="library-name">我喜欢的</span>
        </button>
      </aside>

      <main class="emby-main">
        <!-- 列表进入详情时只隐藏不销毁，保留已加载数据、海报节点和滚动位置。 -->
        <section v-show="!routeItemId && !routePersonId" class="media-list-pane">
          <div class="media-toolbar">
            <h2>{{ activeListTitle }}</h2>
            <!-- 顶部右侧只保留搜索和当前用户两个主要入口。 -->
            <div class="toolbar-actions">
              <div ref="toolbarSearchRef" class="toolbar-search">
                <!-- 直接使用按钮作为搜索触发节点，避免提示层影响图标盒尺寸。 -->
                <el-button
                  v-if="!searchExpanded"
                  :class="['toolbar-search-trigger', { active: searchKeyword.trim() }]"
                  :icon="Search"
                  :disabled="mediaQueryDisabled"
                  circle
                  title="搜索媒体"
                  aria-label="展开搜索"
                  @click="expandToolbarSearch"
                />
                <!-- 搜索框从图标向左展开，保持右上操作入口集中。 -->
                <div v-else class="toolbar-search-field">
                  <el-input
                    ref="toolbarSearchInputRef"
                    v-model="searchKeyword"
                    aria-label="搜索媒体标题"
                    placeholder="搜索标题、文件名"
                    clearable
                    :disabled="mediaQueryDisabled"
                    :prefix-icon="Search"
                    @clear="resetSearchQuery"
                    @keyup.enter="applySearchQuery"
                  >
                    <template #append>
                      <el-button
                        class="toolbar-search-button"
                        :icon="Search"
                        :disabled="mediaQueryDisabled"
                        @click="applySearchQuery"
                      >
                        搜索
                      </el-button>
                    </template>
                  </el-input>
                </div>
              </div>

              <!-- 用户入口集中展示登录信息，并保留退出登录操作。 -->
              <el-dropdown
                trigger="click"
                placement="bottom-end"
                :teleported="false"
                :popper-options="{ strategy: 'fixed' }"
              >
                <!-- 用户按钮作为下拉菜单的直接锚点，确保点击和定位都落在同一节点。 -->
                <el-button
                  class="toolbar-user-trigger"
                  :icon="User"
                  circle
                  :title="`当前用户：${currentUserName}`"
                  :aria-label="`当前用户：${currentUserName}`"
                />
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item disabled>{{ currentUserName }}</el-dropdown-item>
                    <el-dropdown-item divided @click="handleLogout">退出登录</el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </div>
          </div>

          <div class="media-query-bar">
            <!-- 筛选类入口继续收敛为下拉按钮，避免低频条件占用主工具栏空间。 -->
            <div class="query-control-row">
              <div class="query-filter-group">
                <el-popover
                  v-model:visible="filterPopoverVisible"
                  trigger="click"
                  placement="bottom-start"
                  width="420"
                  popper-class="emby-query-popper"
                  :teleported="false"
                  :popper-options="{ strategy: 'fixed' }"
                  :disabled="mediaQueryDisabled"
                >
                  <template #reference>
                    <el-button class="query-pill" :disabled="mediaQueryDisabled">
                      <span class="query-pill-label">筛选</span>
                      <span class="query-pill-text">{{ filterButtonText }}</span>
                      <el-icon><ArrowDown /></el-icon>
                    </el-button>
                  </template>
                  <div class="query-popover-panel">
                    <div class="query-group">
                      <div class="query-group-title">类型</div>
                      <div class="query-option-grid">
                        <button
                          v-for="option in mediaTypeOptions"
                          :key="option.value"
                          :class="['query-option', { active: mediaTypeFilter === option.value }]"
                          :disabled="mediaQueryDisabled"
                          type="button"
                          @click="updateMediaTypeFilter(option.value)"
                        >
                          <span>{{ option.label }}</span>
                          <el-icon v-if="mediaTypeFilter === option.value"><Check /></el-icon>
                        </button>
                      </div>
                    </div>
                    <div class="query-group">
                      <div class="query-group-title">播放状态</div>
                      <div class="query-option-grid">
                        <button
                          v-for="option in mediaStatusOptions"
                          :key="option.value"
                          :class="['query-option', { active: mediaStatusFilter === option.value }]"
                          :disabled="mediaQueryDisabled"
                          type="button"
                          @click="updateMediaStatusFilter(option.value)"
                        >
                          <span>{{ option.label }}</span>
                          <el-icon v-if="mediaStatusFilter === option.value"><Check /></el-icon>
                        </button>
                      </div>
                    </div>
                    <div class="query-group">
                      <div class="query-group-title">收藏偏好</div>
                      <div class="query-option-grid">
                        <button
                          v-for="option in mediaMarkOptions"
                          :key="option.value"
                          :class="['query-option', { active: mediaMarkFilter === option.value }]"
                          :disabled="mediaQueryDisabled"
                          type="button"
                          @click="updateMediaMarkFilter(option.value)"
                        >
                          <span>{{ option.label }}</span>
                          <el-icon v-if="mediaMarkFilter === option.value"><Check /></el-icon>
                        </button>
                      </div>
                    </div>
                    <div class="query-group">
                      <div class="query-group-title">视频类型</div>
                      <div class="query-option-grid">
                        <button
                          v-for="option in videoTypeOptions"
                          :key="option.value"
                          :class="['query-option', { active: videoTypeFilter === option.value }]"
                          :disabled="mediaQueryDisabled"
                          type="button"
                          @click="updateVideoTypeFilter(option.value)"
                        >
                          <span>{{ option.label }}</span>
                          <el-icon v-if="videoTypeFilter === option.value"><Check /></el-icon>
                        </button>
                      </div>
                    </div>
                    <div class="query-group">
                      <div class="query-group-title">发行年份</div>
                      <el-input-number
                        v-model="productionYearFilter"
                        class="query-panel-number"
                        placeholder="年份"
                        controls-position="right"
                        :min="1900"
                        :max="2100"
                        :disabled="mediaQueryDisabled"
                        @change="handleProductionYearChange"
                      />
                    </div>
                  </div>
                </el-popover>

                <el-popover
                  v-model:visible="sortPopoverVisible"
                  trigger="click"
                  placement="bottom-start"
                  width="460"
                  popper-class="emby-query-popper"
                  :teleported="false"
                  :popper-options="{ strategy: 'fixed' }"
                  :disabled="mediaQueryDisabled"
                >
                  <template #reference>
                    <el-button class="query-pill" :disabled="mediaQueryDisabled">
                      <span class="query-pill-label">排序</span>
                      <el-icon><ArrowDown /></el-icon>
                    </el-button>
                  </template>
                  <div class="query-popover-panel">
                    <div class="query-group">
                      <div class="query-group-title">排序字段</div>
                      <div class="query-option-grid sort-option-grid">
                        <button
                          v-for="option in sortByOptions"
                          :key="option.value"
                          :class="['query-option', { active: sortBy === option.value }]"
                          :disabled="mediaQueryDisabled"
                          type="button"
                          @click="updateSortBy(option.value)"
                        >
                          <span>{{ option.label }}</span>
                          <el-icon v-if="sortBy === option.value"><Check /></el-icon>
                        </button>
                      </div>
                    </div>
                    <div class="query-group">
                      <div class="query-group-title">顺序</div>
                      <div class="query-option-grid compact-option-grid">
                        <button
                          v-for="option in sortOrderOptions"
                          :key="option.value"
                          :class="['query-option', { active: sortOrder === option.value }]"
                          :disabled="mediaQueryDisabled"
                          type="button"
                          @click="updateSortOrder(option.value)"
                        >
                          <span>{{ option.label }}</span>
                          <el-icon v-if="sortOrder === option.value"><Check /></el-icon>
                        </button>
                      </div>
                    </div>
                  </div>
                </el-popover>

                <el-popover
                  v-model:visible="layoutPopoverVisible"
                  trigger="click"
                  placement="bottom-start"
                  width="260"
                  popper-class="emby-query-popper"
                  :teleported="false"
                  :popper-options="{ strategy: 'fixed' }"
                  :disabled="mediaQueryDisabled"
                >
                  <template #reference>
                    <el-button class="query-pill" :disabled="mediaQueryDisabled">
                      <span class="query-pill-label">布局</span>
                      <el-icon><ArrowDown /></el-icon>
                    </el-button>
                  </template>
                  <div class="query-popover-panel">
                    <div class="query-option-grid compact-option-grid">
                      <button
                        v-for="option in imageStyleOptions"
                        :key="option.value"
                        :class="['query-option', { active: imageStyle === option.value }]"
                        :disabled="mediaQueryDisabled"
                        type="button"
                        @click="applyImageStyle(option.value)"
                      >
                        <span>{{ option.label }}</span>
                        <el-icon v-if="imageStyle === option.value"><Check /></el-icon>
                      </button>
                    </div>
                  </div>
                </el-popover>

                <el-button class="query-reset-button" :disabled="mediaQueryDisabled" @click="resetMediaQuery">
                  重置
                </el-button>
              </div>
              <!-- 媒体总数跟随筛选栏显示，并始终靠右对齐。 -->
              <span class="media-total">
                {{ mediaTotalText }}<template v-if="posterLoading">，海报加载中...</template>
              </span>
            </div>
          </div>

          <div v-if="itemLoading" class="state-box">媒体列表加载中...</div>
          <div v-else-if="errorMessage && mediaItems.length === 0" class="state-box error-state">{{ errorMessage }}</div>
          <el-empty v-else-if="mediaItems.length === 0" description="暂无媒体" />
          <div v-else ref="mediaScrollRef" class="poster-scroll" @scroll="handleMediaScroll">
            <div :class="['poster-grid', { 'backdrop-grid': imageStyle === 'backdrop' }]">
              <article
                v-for="item in mediaItems"
                :key="item.Id"
                class="media-card"
              >
                <div :class="['poster-box', { 'backdrop-box': imageStyle === 'backdrop' }]">
                  <img v-if="posterMap[item.Id]" :src="posterMap[item.Id]" :alt="item.Name" loading="lazy" />
                  <div v-else class="poster-placeholder">
                    <el-icon>
                      <Picture v-if="hasCurrentListImage(item)" />
                      <VideoCamera v-else />
                    </el-icon>
                  </div>
                  <span v-if="getMediaQualityLabel(item)" class="quality-badge">{{ getMediaQualityLabel(item) }}</span>
                  <button
                    class="poster-detail-trigger"
                    type="button"
                    :aria-label="`查看 ${item.Name} 详情`"
                    @click="openMediaDetail(item)"
                  />
                  <div class="poster-action-layer">
                    <button
                      class="poster-action-button play-action"
                      type="button"
                      :aria-label="`播放 ${item.Name}`"
                      :title="`播放 ${item.Name}`"
                      @click.stop="playMedia(item)"
                    >
                      <span class="play-icon" aria-hidden="true"></span>
                    </button>
                    <div class="poster-secondary-actions">
                      <button
                        :class="['poster-action-button', 'favorite-action', { active: item.UserData?.IsFavorite }]"
                        type="button"
                        :disabled="isFavoriteUpdating(item.Id)"
                        :aria-label="item.UserData?.IsFavorite ? `取消收藏 ${item.Name}` : `收藏 ${item.Name}`"
                        :aria-pressed="Boolean(item.UserData?.IsFavorite)"
                        :title="item.UserData?.IsFavorite ? '取消收藏' : '收藏'"
                        @click.stop="toggleFavorite(item)"
                      >
                        <!-- Element Plus 暂无心形图标，这里保留统一的 24px 描边图标规格。 -->
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78Z" />
                        </svg>
                      </button>
                      <button
                        class="poster-action-button"
                        type="button"
                        :aria-label="`${item.Name} 的更多操作`"
                        title="更多操作"
                        @click.stop
                      >
                        <el-icon><MoreFilled /></el-icon>
                      </button>
                    </div>
                  </div>
                </div>
                <button class="media-info" type="button" @click="openMediaDetail(item)">
                  <span class="media-name" :title="item.Name">{{ item.Name }}</span>
                  <span class="media-year">{{ item.ProductionYear || '-' }}</span>
                </button>
              </article>
            </div>
            <div v-if="pageLoading" class="page-status">正在加载更多...</div>
            <div v-else-if="errorMessage" class="page-status error-page-status">{{ errorMessage }}</div>
            <div v-else-if="!hasMoreMedia && mediaItems.length > 0" class="page-status">已加载全部</div>
          </div>
        </section>

        <EmbyPersonDetail
          v-if="routePersonId"
          :server-url="normalizedServerUrl()"
          :user-id="userId"
          :access-token="accessToken"
          :person-id="routePersonId"
          :person-name="routePersonInfo?.name || ''"
          :person-poster-url="routePersonInfo?.posterUrl || ''"
          @back="closePersonDetail"
          @open-media="openMediaFromPerson"
        />

        <EmbyMediaDetail
          v-else-if="routeItemId"
          :server-url="normalizedServerUrl()"
          :user-id="userId"
          :access-token="accessToken"
          :item-id="routeItemId"
          :poster-url="routePosterUrl"
          @back="closeMediaDetail"
          @person-click="openPersonDetail"
          @media-click="openMediaFromDetail"
        />
      </main>
    </div>

    <div v-else class="state-box">正在检查 Emby 登录状态...</div>
    <EmbyPlayer ref="embyPlayerRef" />
  </div>
</template>

<style scoped>
.emby-client {
  height: 100%;
  min-height: 0;
  overflow: hidden; /* 页面根容器不参与滚动，只让内部列表区域滚动。 */
  color: #1f2937;
  background: #fff;
}

.media-toolbar h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
  color: #303133;
}

.emby-layout {
  height: 100%;
  display: grid;
  grid-template-columns: clamp(185px, 22%, 260px) minmax(0, 1fr); /* 桌面端侧栏保持紧凑的响应式宽度，并限制上下限避免挤压两侧内容。 */
  box-sizing: border-box; /* 避免顶部边框叠加到 100% 高度外触发页面级滚动条。 */
  overflow: hidden;
  border-top: 1px solid #ebeef5;
}

.emby-sidebar {
  min-width: 0;
  padding: 14px 10px;
  box-sizing: border-box;
  border-right: 1px solid #ebeef5;
  background: #f7f8fa;
  overflow-y: auto;
}

.sidebar-head {
  display: flex;
  align-items: center;
  padding: 0 6px 12px;
}

.sidebar-title {
  font-size: 15px;
  font-weight: 600;
  color: #303133;
}

.sidebar-status {
  padding: 12px 8px;
  font-size: 13px;
  color: #909399;
}

.library-button {
  width: 100%;
  height: 38px;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 0 10px;
  margin-bottom: 4px;
  border: none;
  border-radius: 6px;
  color: #303133;
  background: transparent;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.library-button:hover {
  background: #edf4ff;
  color: #409eff;
}

.library-button.active {
  background: #e8f2ff;
  color: #1677ff;
}

.library-button:disabled {
  color: #c0c4cc;
  cursor: not-allowed;
  background: transparent;
}

.library-button .el-icon {
  flex-shrink: 0;
  font-size: 18px;
}

.library-name {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.library-count {
  flex-shrink: 0;
  font-size: 12px;
  color: #909399;
}

.emby-main {
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
}

.media-list-pane {
  /* 列表作为独立伸缩区保留在 DOM 内，详情页返回时不重新创建滚动容器。 */
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.media-toolbar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 10px;
}

.media-toolbar h2 {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

/* 标题行右侧只承载搜索和用户入口，并在搜索展开时保持稳定对齐。 */
.toolbar-actions {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}

.toolbar-search {
  flex-shrink: 0;
  display: flex;
  justify-content: flex-end;
}

.toolbar-search-trigger,
.toolbar-user-trigger {
  flex: 0 0 44px;
  width: 44px;
  height: 44px;
  padding: 0;
  box-sizing: border-box;
  transition: border-color 0.18s ease, color 0.18s ease, background-color 0.18s ease;
}

/* 固定图标盒尺寸，避免 Element Plus 默认行高或按钮内边距裁切 SVG。 */
.toolbar-search-trigger :deep(.el-icon),
.toolbar-user-trigger :deep(.el-icon) {
  width: 18px;
  height: 18px;
  font-size: 18px;
}

.toolbar-search-trigger :deep(.el-icon svg),
.toolbar-user-trigger :deep(.el-icon svg) {
  width: 100%;
  height: 100%;
}

.toolbar-search-trigger:hover,
.toolbar-search-trigger:focus,
.toolbar-user-trigger:hover,
.toolbar-user-trigger:focus {
  border-color: #409eff;
  color: #1677d2;
  background: #f5f9ff;
}

.toolbar-search-trigger.active {
  border-color: #1677ff;
  color: #1677ff;
  background: #eef5ff;
}

/* 展开后的搜索框占用原工具按钮位置向左延展，避免挤压左侧标题信息。 */
.toolbar-search-field {
  width: clamp(320px, 36vw, 520px);
  max-width: 100%;
}

.toolbar-search-field :deep(.el-input__wrapper) {
  min-height: 40px;
  border-radius: 999px 0 0 999px;
  box-shadow: 0 0 0 1px #dcdfe6 inset;
  transition: box-shadow 0.18s ease, background-color 0.18s ease;
}

.toolbar-search-field :deep(.el-input__wrapper:hover) {
  box-shadow: 0 0 0 1px #409eff inset;
}

.toolbar-search-field :deep(.el-input__wrapper.is-focus) {
  box-shadow: 0 0 0 1px #1677ff inset, 0 0 0 3px rgba(64, 158, 255, 0.14);
}

.toolbar-search-field :deep(.el-input-group__append) {
  overflow: hidden;
  border-radius: 0 999px 999px 0;
  background: #1677ff;
  box-shadow: 0 0 0 1px #1677ff inset;
}

.toolbar-search-field :deep(.el-input-group__append .el-button) {
  min-width: 86px;
  height: 40px;
  border: none;
  color: #ffffff;
  background: transparent;
}

.toolbar-search-field :deep(.el-input-group__append .el-button:hover),
.toolbar-search-field :deep(.el-input-group__append .el-button:focus) {
  color: #ffffff;
  background: #0f66d0;
}

.toolbar-search-field :deep(.el-input.is-disabled .el-input-group__append) {
  background: #e5e7eb;
  box-shadow: 0 0 0 1px #dcdfe6 inset;
}

.toolbar-search-field :deep(.el-input.is-disabled .el-input-group__append .el-button) {
  color: #909399;
  cursor: not-allowed;
}

.media-query-bar {
  flex-shrink: 0;
  padding: 0 18px 14px;
  border-bottom: 1px solid #ebeef5;
  background: #ffffff;
}

.query-control-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

/* 总数固定在筛选栏右侧，避免筛选项宽度变化时跟随移动。 */
.media-total {
  flex-shrink: 0;
  margin-left: auto;
  font-size: 13px;
  color: #909399;
  white-space: nowrap;
}

.query-filter-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  min-width: 0;
}

.query-pill {
  min-width: 112px;
  height: 38px;
  padding: 0 14px;
  border-radius: 999px;
  color: #1f2937;
  background: #ffffff;
  transition: border-color 0.18s ease, color 0.18s ease, background-color 0.18s ease;
}

.query-pill:hover,
.query-pill:focus {
  border-color: #409eff;
  color: #1677d2;
  background: #f5f9ff;
}

.query-pill-label {
  margin-right: 6px;
  color: #606266;
  font-weight: 500;
}

.query-pill-text {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.query-reset-button {
  height: 38px;
  border-radius: 999px;
}

:global(.emby-query-popper) {
  max-width: calc(100vw - 24px);
  padding: 14px;
  border-radius: 12px;
  box-sizing: border-box;
}

.query-popover-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-height: min(68vh, 620px);
  overflow-y: auto;
  padding-right: 2px;
}

.query-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.query-group-title {
  font-size: 13px;
  font-weight: 600;
  color: #606266;
}

.query-option-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.sort-option-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.compact-option-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.query-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-width: 0;
  min-height: 34px;
  padding: 7px 10px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #ffffff;
  color: #303133;
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  line-height: 1.3;
  text-align: left;
}

.query-option span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.query-option:hover,
.query-option.active {
  border-color: #409eff;
  color: #1677d2;
  background: #ecf5ff;
}

.query-option:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.query-option .el-icon {
  flex-shrink: 0;
  margin-left: 8px;
}

.query-panel-number {
  width: 160px;
}

.state-box {
  margin: 18px;
  padding: 18px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fafafa;
  color: #909399;
  font-size: 14px;
}

.error-state {
  color: #f56c6c;
  background: #fff7f7;
  border-color: #fde2e2;
}

.poster-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.poster-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(138px, 1fr));
  gap: 18px 16px;
  padding: 18px;
  box-sizing: border-box;
}

.backdrop-grid {
  /* 给居中播放按钮和右下角操作组保留稳定间距，避免 16:9 卡片内控件重叠。 */
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
}

.media-card {
  min-width: 0;
  text-align: left;
  font: inherit;
}

.poster-box {
  position: relative;
  width: 100%;
  aspect-ratio: 2 / 3;
  border-radius: 8px;
  overflow: hidden;
  background: #eef2f7;
  box-shadow: 0 2px 8px rgba(31, 41, 55, 0.12);
}

.poster-detail-trigger {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}

.poster-action-layer {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 10px;
  box-sizing: border-box;
  background: rgba(17, 24, 39, 0.48);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.2s ease;
}

.poster-box:hover .poster-action-layer,
.poster-box:focus-within .poster-action-layer {
  opacity: 1;
}

.poster-action-button {
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.72);
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.9);
  color: #303133;
  cursor: pointer;
  pointer-events: auto;
  transition: background-color 0.2s ease, color 0.2s ease, opacity 0.2s ease;
}

.poster-action-button:hover,
.poster-action-button:focus-visible {
  background: #ffffff;
  color: #e50914;
}

.poster-action-button:focus-visible {
  outline: 3px solid rgba(64, 158, 255, 0.72);
  outline-offset: 2px;
}

.poster-action-button:disabled {
  cursor: wait;
  opacity: 0.58;
}

.play-action {
  width: 46px;
  height: 46px;
}

.play-icon {
  width: 0;
  height: 0;
  margin-left: 3px;
  border-top: 9px solid transparent;
  border-bottom: 9px solid transparent;
  border-left: 14px solid currentColor;
}

.poster-secondary-actions {
  position: absolute;
  right: 8px;
  bottom: 8px;
  display: flex;
  gap: 6px;
}

.poster-action-button .el-icon {
  font-size: 18px;
}

.favorite-action svg {
  width: 19px;
  height: 19px;
  fill: transparent;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.favorite-action.active {
  color: #e50914;
}

.favorite-action.active svg {
  fill: currentColor;
}

.backdrop-box {
  aspect-ratio: 16 / 9;
}

.poster-box img {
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

.quality-badge {
  position: absolute;
  right: 7px;
  bottom: 7px;
  min-width: 34px;
  height: 22px;
  padding: 0 6px;
  border: 1px solid rgba(255, 255, 255, 0.62);
  border-radius: 5px;
  box-sizing: border-box;
  background: rgba(17, 24, 39, 0.72);
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  line-height: 20px;
  text-align: center;
  pointer-events: none;
  transition: opacity 0.2s ease;
}

.poster-box:hover .quality-badge,
.poster-box:focus-within .quality-badge {
  opacity: 0;
}

.media-info {
  width: 100%;
  padding: 0;
  border: none;
  display: block;
  background: transparent;
  text-align: left;
  font: inherit;
  cursor: pointer;
}

.media-info:focus-visible {
  outline: 2px solid #409eff;
  outline-offset: 3px;
}

.media-name {
  display: block;
  margin-top: 9px;
  font-size: 14px;
  color: #1f2937;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.media-year {
  display: block;
  margin-top: 4px;
  font-size: 12px;
  color: #909399;
  text-align: center;
}

@media (prefers-reduced-motion: reduce) {
  .poster-action-layer,
  .poster-action-button,
  .quality-badge {
    transition: none;
  }
}

.page-status {
  padding: 0 18px 18px;
  font-size: 13px;
  color: #909399;
  text-align: center;
}

.error-page-status {
  color: #f56c6c;
}

@media (max-width: 720px) {
  .emby-layout {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr);
  }

  .emby-sidebar {
    border-right: none;
    border-bottom: 1px solid #ebeef5;
    max-height: 190px;
  }

  .poster-grid {
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
    gap: 14px 12px;
    padding: 14px;
  }

  .backdrop-grid {
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  }

  .media-toolbar {
    align-items: flex-start;
    flex-wrap: wrap;
  }

  /* 搜索展开时操作区在窄屏独占一行，避免与标题和用户按钮重叠。 */
  .toolbar-actions {
    width: 100%;
  }

  .toolbar-search {
    flex: 1;
    min-width: 0;
  }

  .toolbar-search-field {
    width: 100%;
  }

  .media-query-bar {
    padding: 12px 14px;
  }

  .query-control-row {
    align-items: stretch;
    flex-wrap: wrap;
  }

  .query-filter-group {
    width: 100%;
  }

  .media-total {
    width: 100%;
    text-align: right;
  }

  .query-pill {
    flex: 1 1 calc(50% - 5px);
    min-width: 0;
  }

  .query-pill-text {
    max-width: 118px;
  }

  .query-reset-button {
    flex: 1 1 calc(50% - 5px);
    min-width: 0;
  }

  :global(.emby-query-popper) {
    width: calc(100vw - 24px) !important;
  }

}
</style>
