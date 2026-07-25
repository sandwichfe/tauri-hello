<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { convertFileSrc } from '@tauri-apps/api/core';
import { ElMessage } from 'element-plus';
import EmbyLogin from './auth/EmbyLogin.vue';
import EmbyFavoritePeople from './people/EmbyFavoritePeople.vue';
import EmbyMediaDetail from './media/EmbyMediaDetail.vue';
import EmbyMediaGrid from './media/EmbyMediaGrid.vue';
import EmbyMediaToolbar from './media/EmbyMediaToolbar.vue';
import EmbyPersonDetail from './people/EmbyPersonDetail.vue';
import EmbySidebar from './library/EmbySidebar.vue';
import EmbyPlayer from '../../components/EmbyPlayer.vue';
import { useRoute, useRouter } from 'vue-router';
import {
  clearSavedEmbySession,
  defaultEmbyServerUrl,
  normalizeEmbyServerUrl,
  readSavedEmbySession,
} from '../../utils/embyAuth';
import {
  DEFAULT_SORT_BY,
  DEFAULT_SORT_ORDER,
  DEFAULT_IMAGE_STYLE,
  EMBY_PAGE_SIZE as pageSize,
  FAVORITES_LIBRARY_ID as favoritesLibraryId,
  IMAGE_STYLE_OPTIONS as imageStyleOptions,
  SORT_BY_OPTIONS as sortByOptions,
  SORT_ORDER_OPTIONS as sortOrderOptions,
} from './shared/EmbyClient.constants';
import {
  cacheEmbyImage,
  getEmbyLibraries,
  getEmbyLibraryItems,
  setEmbyItemFavorite,
} from './shared/EmbyClient.api';
import {
  readEmbyImageStylePreference,
  readEmbySortPreference,
  writeEmbyImageStylePreference,
  writeEmbySortPreference,
} from './shared/EmbyClient.preferences';
import {
  getErrorText,
  getRouteParam,
  hasBackdropImage,
  hasPrimaryImage,
} from './shared/EmbyClient.utils';
import type {
  EmbyImageStyle,
  EmbyItem,
  EmbyMediaGridExpose,
  EmbyMediaScrollMetrics,
  EmbyPerson,
  EmbyPlayerExpose,
  EmbyRoutePersonInfo,
} from './shared/EmbyClient.types';

const serverUrl = ref(defaultEmbyServerUrl);
const accessToken = ref('');
const userId = ref('');
const currentUserName = ref('');

const libraries = ref<EmbyItem[]>([]);
const activeLibraryId = ref('');
const mediaItems = ref<EmbyItem[]>([]);
const posterMap = ref<Record<string, string>>({});
const routePosterMap = ref<Record<string, string>>({});
const routePersonMap = ref<Record<string, EmbyRoutePersonInfo>>({});
const mediaGridRef = ref<EmbyMediaGridExpose | null>(null);
// 显式保存列表滚动位置，避免列表隐藏和重新参与布局时由浏览器产生位置偏移。
let savedMediaScrollTop = 0;
const embyPlayerRef = ref<EmbyPlayerExpose | null>(null);
const favoriteUpdatingIds = ref(new Set<string>());
const route = useRoute();
const router = useRouter();

const libraryLoading = ref(false);
const itemLoading = ref(false);
const pageLoading = ref(false);
const posterLoading = ref(false);
const errorMessage = ref('');
let posterLoadVersion = 0;
const mediaTotalCount = ref(0);
const sidebarLibraryCounts = ref<Record<string, number | null>>({});
const favoriteMovieCount = ref<number | null>();
const favoritePeopleCount = ref<number | null>();
let sidebarLibraryCountVersion = 0;
let favoriteMovieCountVersion = 0;
let favoritePeopleCountVersion = 0;

const mediaTypeFilter = ref('');
const mediaStatusFilter = ref('');
const mediaMarkFilter = ref('');
const videoTypeFilter = ref('');
const searchKeyword = ref('');
const productionYearFilter = ref<number>();
const sortBy = ref(DEFAULT_SORT_BY);
const sortOrder = ref(DEFAULT_SORT_ORDER);
// 无本地布局偏好时，媒体列表默认使用背景图展示。
const imageStyle = ref<EmbyImageStyle>(DEFAULT_IMAGE_STYLE);

const isLoggedIn = computed(() => Boolean(accessToken.value && userId.value));
const isEmbyRoute = computed(() => route.path.startsWith('/emby'));
const isEmbyLoginRoute = computed(() => route.name === 'emby-login');
const isFavoritePeopleView = computed(() => route.name === 'emby-favorite-people');
const isFavoritePeopleContext = computed(() => (
  isFavoritePeopleView.value
  || (route.name === 'emby-person' && route.query.from === 'favorite-people')
));
const isFavoritesView = computed(() => activeLibraryId.value === favoritesLibraryId);
const activeLibrary = computed(() => libraries.value.find((item) => item.Id === activeLibraryId.value));
const activeListTitle = computed(() => (isFavoritesView.value ? '喜欢的影片' : activeLibrary.value?.Name || '媒体列表'));
const hasMoreMedia = computed(() => mediaItems.value.length < mediaTotalCount.value);
const mediaQueryDisabled = computed(() => itemLoading.value || pageLoading.value || !activeLibraryId.value);
const mediaTotalText = computed(() => {
  if (itemLoading.value) return '加载中';
  if (mediaTotalCount.value > 0) return `已加载 ${mediaItems.value.length} / ${mediaTotalCount.value} 项`;
  return `共 ${mediaItems.value.length} 项`;
});
const activeItemFilters = computed(() => [mediaStatusFilter.value, mediaMarkFilter.value].filter(Boolean).join(','));
const routeItemId = computed(() => (route.name === 'emby-media' ? getRouteParam(route.params.itemId) : ''));
const routePersonId = computed(() => (route.name === 'emby-person' ? getRouteParam(route.params.personId) : ''));
const routePersonInfo = computed(() => routePersonMap.value[routePersonId.value]);
const routePosterUrl = computed(() => {
  if (!routeItemId.value) return '';
  return routePosterMap.value[routeItemId.value] || posterMap.value[routeItemId.value] || '';
});
const isEmbyDetailRoute = computed(() => route.name === 'emby-media' || route.name === 'emby-person');
const isEmbyListSubpage = computed(() => isEmbyDetailRoute.value || isFavoritePeopleView.value);

// 详情页的返回交给路由历史处理；直接打开详情页时退回 Emby 列表。
const backToPreviousRoute = () => {
  if (window.history.state?.back) {
    router.back();
    return;
  }

  // 直接刷新收藏演员详情时没有历史记录，使用来源参数回到对应列表。
  if (route.name === 'emby-person' && route.query.from === 'favorite-people') {
    void router.push({ name: 'emby-favorite-people' });
    return;
  }

  void router.push({ name: 'emby' });
};

// 去掉末尾斜杠，和后端命令保持一致，避免重复拼接路径。
const normalizedServerUrl = () => normalizeEmbyServerUrl(serverUrl.value);

// 列表图片样式决定当前卡片加载哪一种 Emby 图片资源。
const currentListImageType = computed(() => (imageStyle.value === 'backdrop' ? 'Backdrop' : 'Primary'));
const hasCurrentListImage = (item: EmbyItem) => (
  imageStyle.value === 'backdrop' ? hasBackdropImage(item) : hasPrimaryImage(item)
);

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
  const parsedSort = readEmbySortPreference();
  if (!parsedSort) return;

  if (sortByOptions.some((option) => option.value === parsedSort.sortBy)) {
    sortBy.value = parsedSort.sortBy || sortBy.value;
  }
  if (sortOrderOptions.some((option) => option.value === parsedSort.sortOrder)) {
    sortOrder.value = parsedSort.sortOrder || sortOrder.value;
  }
};

// 媒体图片展示样式单独保存，避免和搜索、年份等临时查询条件混在一起。
const restoreSavedImageStyle = () => {
  const savedImageStyle = readEmbyImageStylePreference();
  if (imageStyleOptions.some((option) => option.value === savedImageStyle)) {
    imageStyle.value = savedImageStyle as EmbyImageStyle;
  }
};

// 只持久化图片展示样式，列表内容仍由当前查询条件决定。
const saveImageStylePreference = () => {
  if (!writeEmbyImageStylePreference(imageStyle.value)) {
    ElMessage.warning('图片样式保存失败，请检查本机存储权限');
  }
};

// 只持久化排序字段，避免搜索词、年份等临时筛选条件影响下次进入页面。
const saveSortPreference = () => {
  if (!writeEmbySortPreference({ sortBy: sortBy.value, sortOrder: sortOrder.value })) {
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
  sidebarLibraryCountVersion += 1;
  favoriteMovieCountVersion += 1;
  favoritePeopleCountVersion += 1;
  sidebarLibraryCounts.value = {};
  favoriteMovieCount.value = undefined;
  favoritePeopleCount.value = undefined;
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

// 侧边栏只需要总数，限制返回一条数据以减少每次统计请求的响应体积。
const getSidebarMediaCount = async (libraryId: string, favoriteOnly: boolean, itemType: string) => {
  const result = await getEmbyLibraryItems({
    serverUrl: normalizedServerUrl(),
    userId: userId.value,
    libraryId,
    accessToken: accessToken.value,
    favoriteOnly,
    startIndex: 0,
    limit: 1,
    itemType,
    itemFilters: '',
    videoType: '',
    searchTerm: '',
    productionYear: undefined,
    sortBy: DEFAULT_SORT_BY,
    sortOrder: DEFAULT_SORT_ORDER,
  });
  return result.TotalRecordCount ?? result.Items?.length ?? 0;
};

// 各项数量并行加载；单项失败仅显示不可用占位，不阻塞媒体库和其它数量。
const loadSidebarCounts = (sourceLibraries: EmbyItem[]) => {
  const libraryVersion = ++sidebarLibraryCountVersion;
  const movieVersion = ++favoriteMovieCountVersion;
  const peopleVersion = ++favoritePeopleCountVersion;
  sidebarLibraryCounts.value = {};
  favoriteMovieCount.value = undefined;
  favoritePeopleCount.value = undefined;

  sourceLibraries.forEach((library) => {
    void getSidebarMediaCount(library.Id, false, '')
      .then((count) => {
        if (libraryVersion !== sidebarLibraryCountVersion) return;
        sidebarLibraryCounts.value = {
          ...sidebarLibraryCounts.value,
          [library.Id]: count,
        };
      })
      .catch(() => {
        if (libraryVersion !== sidebarLibraryCountVersion) return;
        sidebarLibraryCounts.value = {
          ...sidebarLibraryCounts.value,
          [library.Id]: null,
        };
      });
  });

  void getSidebarMediaCount('', true, '')
    .then((count) => {
      if (movieVersion === favoriteMovieCountVersion) favoriteMovieCount.value = count;
    })
    .catch(() => {
      if (movieVersion === favoriteMovieCountVersion) favoriteMovieCount.value = null;
    });

  void getSidebarMediaCount('', true, 'Person')
    .then((count) => {
      if (peopleVersion === favoritePeopleCountVersion) favoritePeopleCount.value = count;
    })
    .catch(() => {
      if (peopleVersion === favoritePeopleCountVersion) favoritePeopleCount.value = null;
    });
};

// 收藏演员页返回更即时的总数，并使进行中的旧统计请求失效。
const updateFavoritePeopleCount = (count: number) => {
  favoritePeopleCountVersion += 1;
  favoritePeopleCount.value = count;
};

// 详情页只上报收藏后的状态，父页面据此维护侧边栏的全局收藏数量。
const updateFavoriteMovieState = (isFavorite: boolean) => {
  if (typeof favoriteMovieCount.value !== 'number') return;
  favoriteMovieCountVersion += 1;
  favoriteMovieCount.value = Math.max(0, favoriteMovieCount.value + (isFavorite ? 1 : -1));
};

const updateFavoritePeopleState = (isFavorite: boolean) => {
  if (typeof favoritePeopleCount.value !== 'number') return;
  favoritePeopleCountVersion += 1;
  favoritePeopleCount.value = Math.max(0, favoritePeopleCount.value + (isFavorite ? 1 : -1));
};

const loadLibraries = async () => {
  if (!isLoggedIn.value) return;

  libraryLoading.value = true;
  errorMessage.value = '';
  try {
    const result = await getEmbyLibraries({
      serverUrl: normalizedServerUrl(),
      userId: userId.value,
      accessToken: accessToken.value,
    });
    libraries.value = result.Items || [];
    loadSidebarCounts(libraries.value);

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
    if (libraryId && navigateToList && isEmbyListSubpage.value) {
      await router.push({ name: 'emby' });
    }
    return;
  }

  if (navigateToList && isEmbyListSubpage.value) {
    await router.push({ name: 'emby' });
  }

  activeLibraryId.value = libraryId;
  resetMediaState();
  resetDetailState();
  errorMessage.value = '';
  posterLoadVersion += 1;
  await nextTick();
  mediaGridRef.value?.setScrollTop(0);
  await loadMediaPage(true);
};

// 喜欢的影片跨媒体库查询，并复用普通媒体库的列表与分页流程。
const selectFavorites = async (navigateToList = true) => {
  if (activeLibraryId.value === favoritesLibraryId && mediaItems.value.length > 0) {
    if (navigateToList && isEmbyListSubpage.value) {
      await router.push({ name: 'emby' });
    }
    return;
  }

  if (navigateToList && isEmbyListSubpage.value) {
    await router.push({ name: 'emby' });
  }

  activeLibraryId.value = favoritesLibraryId;
  // 收藏数据源已在服务端应用 IsFavorite，清空重复的界面筛选条件。
  mediaMarkFilter.value = '';
  resetMediaState();
  resetDetailState();
  errorMessage.value = '';
  posterLoadVersion += 1;
  await nextTick();
  mediaGridRef.value?.setScrollTop(0);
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
    const result = await getEmbyLibraryItems({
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
  mediaGridRef.value?.setScrollTop(0);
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

// 排序字段与方向一次更新，避免切换字段时重复发起媒体列表请求。
const updateSort = async (value: string, order: string) => {
  if (sortBy.value === value && sortOrder.value === order) return;

  sortBy.value = value;
  sortOrder.value = order;
  await reloadMediaByQuery();
};

const applyImageStyle = async (value: string) => {
  if (value !== 'poster' && value !== 'backdrop') return;

  imageStyle.value = value;
  await handleImageStyleChange();
};

const resetMediaQuery = async () => {
  mediaTypeFilter.value = '';
  mediaStatusFilter.value = '';
  mediaMarkFilter.value = '';
  videoTypeFilter.value = '';
  searchKeyword.value = '';
  productionYearFilter.value = undefined;
  sortBy.value = DEFAULT_SORT_BY;
  sortOrder.value = DEFAULT_SORT_ORDER;
  saveSortPreference();
  await reloadMediaByQuery();
};

const saveMediaScrollPosition = () => {
  savedMediaScrollTop = mediaGridRef.value?.getScrollTop() || 0;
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
    const userData = await setEmbyItemFavorite({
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
    // 收藏影片总数不受当前媒体库和筛选条件影响，操作成功后按实际状态即时修正。
    updateFavoriteMovieState(item.UserData.IsFavorite ?? nextFavorite);
    if (!nextFavorite && isFavoritesView.value) {
      // 取消收藏后立即移除影片，让当前列表与服务端状态保持一致。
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

// 收藏演员详情携带列表来源，详情页和侧栏都能保持正确的返回上下文。
const openFavoritePersonDetail = (person: EmbyPerson, posterUrl?: string) => {
  if (!person.Id) return;

  routePersonMap.value[person.Id] = {
    name: person.Name || '',
    posterUrl: posterUrl || '',
  };
  void router.push({
    name: 'emby-person',
    params: { personId: person.Id },
    query: { from: 'favorite-people' },
  });
};

const closePersonDetail = () => {
  backToPreviousRoute();
};

// 收藏演员使用独立子路由，刷新页面后仍能恢复到演员列表。
const selectFavoritePeople = async () => {
  if (isFavoritePeopleView.value) return;
  await router.push({ name: 'emby-favorite-people' });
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

const handleMediaScroll = (metrics: EmbyMediaScrollMetrics) => {
  // 每次滚动都更新快照，详情返回时恢复到用户离开列表前的准确位置。
  savedMediaScrollTop = metrics.scrollTop;
  if (errorMessage.value || itemLoading.value || pageLoading.value || !hasMoreMedia.value) {
    return;
  }

  // 距离底部较近时提前加载下一页，让滚动体验更顺滑。
  const distanceToBottom = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  if (distanceToBottom < 260) {
    void loadMediaPage(false);
  }
};

const loadNextPageIfViewportNotFilled = () => {
  if (!mediaGridRef.value || errorMessage.value || itemLoading.value || pageLoading.value || !hasMoreMedia.value) {
    return;
  }
  if (!mediaGridRef.value.isViewportFilled()) {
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
        const imagePath = await cacheEmbyImage({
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
      if (route.name === 'emby' && mediaGridRef.value) {
        mediaGridRef.value.setScrollTop(scrollTop);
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
      <EmbySidebar
        :libraries="libraries"
        :library-counts="sidebarLibraryCounts"
        :favorite-movie-count="favoriteMovieCount"
        :favorite-people-count="favoritePeopleCount"
        :active-library-id="isFavoritePeopleContext ? '' : activeLibraryId"
        :favorite-movies-active="isFavoritesView && !isFavoritePeopleContext"
        :favorite-people-active="isFavoritePeopleContext"
        :loading="libraryLoading"
        @select-library="selectLibrary"
        @select-favorite-movies="selectFavorites"
        @select-favorite-people="selectFavoritePeople"
      />

      <main class="emby-main">
        <!-- 列表进入详情时只隐藏不销毁，保留已加载数据、海报节点和滚动位置。 -->
        <section v-show="!routeItemId && !routePersonId && !isFavoritePeopleView" class="media-list-pane">
          <EmbyMediaToolbar
            :title="activeListTitle"
            :current-user-name="currentUserName"
            :disabled="mediaQueryDisabled"
            :media-total-text="mediaTotalText"
            :poster-loading="posterLoading"
            :media-type-filter="mediaTypeFilter"
            :media-status-filter="mediaStatusFilter"
            :media-mark-filter="mediaMarkFilter"
            :video-type-filter="videoTypeFilter"
            :search-keyword="searchKeyword"
            :production-year-filter="productionYearFilter"
            :sort-by="sortBy"
            :sort-order="sortOrder"
            :image-style="imageStyle"
            @update:search-keyword="searchKeyword = $event"
            @update:production-year-filter="productionYearFilter = $event"
            @search="applySearchQuery"
            @reset-search="resetSearchQuery"
            @logout="handleLogout"
            @update-media-type="updateMediaTypeFilter"
            @update-media-status="updateMediaStatusFilter"
            @update-media-mark="updateMediaMarkFilter"
            @update-video-type="updateVideoTypeFilter"
            @update-production-year="handleProductionYearChange"
            @update-sort="updateSort"
            @update-image-style="applyImageStyle"
            @reset-query="resetMediaQuery"
          />
          <EmbyMediaGrid
            ref="mediaGridRef"
            :items="mediaItems"
            :poster-map="posterMap"
            :image-style="imageStyle"
            :item-loading="itemLoading"
            :page-loading="pageLoading"
            :error-message="errorMessage"
            :has-more-media="hasMoreMedia"
            :favorite-updating-ids="favoriteUpdatingIds"
            @scroll="handleMediaScroll"
            @open-detail="openMediaDetail"
            @play="playMedia"
            @toggle-favorite="toggleFavorite"
          />
        </section>

        <EmbyFavoritePeople
          v-if="isFavoritePeopleView"
          :server-url="normalizedServerUrl()"
          :user-id="userId"
          :access-token="accessToken"
          @open-person="openFavoritePersonDetail"
          @total-count-change="updateFavoritePeopleCount"
        />

        <EmbyPersonDetail
          v-else-if="routePersonId"
          :server-url="normalizedServerUrl()"
          :user-id="userId"
          :access-token="accessToken"
          :person-id="routePersonId"
          :person-name="routePersonInfo?.name || ''"
          :person-poster-url="routePersonInfo?.posterUrl || ''"
          @back="closePersonDetail"
          @open-media="openMediaFromPerson"
          @favorite-change="updateFavoritePeopleState"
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
          @favorite-change="updateFavoriteMovieState"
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

.emby-layout {
  height: 100%;
  display: grid;
  grid-template-columns: clamp(185px, 22%, 260px) minmax(0, 1fr); /* 桌面端侧栏保持紧凑的响应式宽度，并限制上下限避免挤压两侧内容。 */
  box-sizing: border-box; /* 避免顶部边框叠加到 100% 高度外触发页面级滚动条。 */
  overflow: hidden;
  border-top: 1px solid #ebeef5;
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

.state-box {
  margin: 18px;
  padding: 18px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fafafa;
  color: #909399;
  font-size: 14px;
}

@media (max-width: 720px) {
  .emby-layout {
    grid-template-columns: 1fr;
    grid-template-rows: auto minmax(0, 1fr);
  }
}
</style>
