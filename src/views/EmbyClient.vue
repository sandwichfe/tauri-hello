<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { ElMessage } from 'element-plus';
import {
  Folder,
  Picture,
  Refresh,
  VideoCamera,
} from '@element-plus/icons-vue';
import EmbyMediaDetail from './EmbyMediaDetail.vue';
import EmbyPersonDetail from './EmbyPersonDetail.vue';
import { useRoute, useRouter } from 'vue-router';

// Emby 登录接口返回结构，只声明页面当前需要使用的字段。
interface EmbyAuthResponse {
  AccessToken?: string;
  User?: {
    Id?: string;
    Name?: string;
  };
}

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
}

const serverUrl = ref('http://192.168.31.27:8096');
const username = ref('');
const password = ref('');
const rememberPassword = ref(false);

const accessToken = ref('');
const userId = ref('');
const currentUserName = ref('');

const libraries = ref<EmbyItem[]>([]);
const activeLibraryId = ref('');
const mediaItems = ref<EmbyItem[]>([]);
const posterMap = ref<Record<string, string>>({});
const routePosterMap = ref<Record<string, string>>({});
const routePersonMap = ref<Record<string, { name: string; posterUrl: string }>>({});
const mediaScrollRef = ref<HTMLElement | null>(null);
const route = useRoute();
const router = useRouter();

const loginLoading = ref(false);
const libraryLoading = ref(false);
const itemLoading = ref(false);
const pageLoading = ref(false);
const posterLoading = ref(false);
const errorMessage = ref('');
let posterLoadVersion = 0;
const pageSize = 50;
const mediaTotalCount = ref(0);
const savedLoginKey = 'emby-client-login';
const savedSortKey = 'emby-client-sort';
const savedImageStyleKey = 'emby-client-image-style';

const mediaTypeFilter = ref('');
const searchKeyword = ref('');
const productionYearFilter = ref<number>();
const sortBy = ref('SortName');
const sortOrder = ref('Ascending');
const imageStyle = ref<'poster' | 'backdrop'>('poster');

const mediaTypeOptions = [
  { label: '全部类型', value: '' },
  { label: '电影', value: 'Movie' },
  { label: '剧集', value: 'Series' },
  { label: '视频', value: 'Video' },
];

// 排序文案对齐 Emby Web 常用名称，减少同义字段造成的选择成本。
const sortByOptions = [
  { label: 'IMDb评分', value: 'CommunityRating' },
  { label: '分辨率', value: 'Height' },
  { label: '加入日期', value: 'DateCreated' },
  { label: '发行日期', value: 'PremiereDate' },
  { label: '媒体容器', value: 'Container' },
  { label: '播放日期', value: 'DatePlayed' },
  { label: '播放时长', value: 'Runtime' },
  { label: '播放次数', value: 'PlayCount' },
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
const activeLibrary = computed(() => libraries.value.find((item) => item.Id === activeLibraryId.value));
const hasMoreMedia = computed(() => mediaItems.value.length < mediaTotalCount.value);
const mediaTotalText = computed(() => {
  if (itemLoading.value) return '加载中';
  if (mediaTotalCount.value > 0) return `已加载 ${mediaItems.value.length} / ${mediaTotalCount.value} 项`;
  return `共 ${mediaItems.value.length} 项`;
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
const normalizedServerUrl = () => serverUrl.value.trim().replace(/\/+$/, '');

const hasPrimaryImage = (item: EmbyItem) => Boolean(item.ImageTags?.Primary || item.PrimaryImageTag);
const hasBackdropImage = (item: EmbyItem) => Boolean(item.BackdropImageTags?.length);
// 列表图片样式决定当前卡片加载哪一种 Emby 图片资源。
const currentListImageType = computed(() => (imageStyle.value === 'backdrop' ? 'Backdrop' : 'Primary'));
const hasCurrentListImage = (item: EmbyItem) => (
  imageStyle.value === 'backdrop' ? hasBackdropImage(item) : hasPrimaryImage(item)
);

const getErrorText = (error: unknown) => {
  if (error instanceof Error) return error.message;
  return String(error || '未知错误');
};

// 记住密码只保存在本机 localStorage，方便下次打开页面时自动回填。
const restoreSavedLogin = () => {
  try {
    const savedLogin = window.localStorage.getItem(savedLoginKey);
    if (!savedLogin) return;

    const parsedLogin = JSON.parse(savedLogin) as {
      serverUrl?: string;
      username?: string;
      password?: string;
      rememberPassword?: boolean;
    };
    serverUrl.value = parsedLogin.serverUrl || serverUrl.value;
    username.value = parsedLogin.username || '';
    password.value = parsedLogin.password || '';
    rememberPassword.value = Boolean(parsedLogin.rememberPassword);
  } catch {
    window.localStorage.removeItem(savedLoginKey);
  }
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

// 登录成功后再写入密码，避免把输错的密码持久化到本机。
const saveLoginPreference = () => {
  try {
    if (!rememberPassword.value) {
      window.localStorage.removeItem(savedLoginKey);
      return;
    }

    window.localStorage.setItem(
      savedLoginKey,
      JSON.stringify({
        serverUrl: normalizedServerUrl(),
        username: username.value.trim(),
        password: password.value,
        rememberPassword: true,
      }),
    );
  } catch {
    ElMessage.warning('记住密码保存失败，请检查本机存储权限');
  }
};

const handleRememberPasswordChange = (checked: string | number | boolean) => {
  if (!checked) {
    window.localStorage.removeItem(savedLoginKey);
  }
};

// 登录成功后立即加载媒体库，并默认进入第一个媒体库。
const handleLogin = async () => {
  if (!serverUrl.value.trim() || !username.value.trim() || !password.value) {
    ElMessage.warning('请填写 Emby 地址、用户名和密码');
    return;
  }

  loginLoading.value = true;
  errorMessage.value = '';
  try {
    const result = await invoke<EmbyAuthResponse>('emby_authenticate', {
      serverUrl: normalizedServerUrl(),
      username: username.value.trim(),
      password: password.value,
    });

    if (!result.AccessToken || !result.User?.Id) {
      throw new Error('Emby 登录响应缺少用户或 Token 信息');
    }

    accessToken.value = result.AccessToken;
    userId.value = result.User.Id;
    currentUserName.value = result.User.Name || username.value.trim();
    saveLoginPreference();
    if (!rememberPassword.value) {
      password.value = '';
    }
    ElMessage.success('Emby 登录成功');
    await loadLibraries();
  } catch (error) {
    errorMessage.value = getErrorText(error);
    ElMessage.error(errorMessage.value);
  } finally {
    loginLoading.value = false;
  }
};

// 重新进入登录态时清空当前页面数据，避免展示上一个账号的内容。
const handleLogout = () => {
  posterLoadVersion += 1;
  accessToken.value = '';
  userId.value = '';
  currentUserName.value = '';
  libraries.value = [];
  activeLibraryId.value = '';
  resetMediaState();
  resetDetailState();
  errorMessage.value = '';
  if (isEmbyDetailRoute.value) {
    void router.replace({ name: 'emby' });
  }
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
      libraryId: activeLibraryId.value,
      accessToken: accessToken.value,
      startIndex,
      limit: pageSize,
      itemType: mediaTypeFilter.value,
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

const resetMediaQuery = async () => {
  mediaTypeFilter.value = '';
  searchKeyword.value = '';
  productionYearFilter.value = undefined;
  sortBy.value = 'SortName';
  sortOrder.value = 'Ascending';
  saveSortPreference();
  await reloadMediaByQuery();
};

const refreshCurrentLibrary = async () => {
  if (activeLibraryId.value) {
    const libraryId = activeLibraryId.value;
    activeLibraryId.value = '';
    await selectLibrary(libraryId);
  }
};

// 这里只负责切换到独立详情组件，详情数据加载逻辑放在 EmbyMediaDetail.vue。
const openMediaDetail = (item: EmbyItem) => {
  if (!item.Id) return;

  routePosterMap.value[item.Id] = posterMap.value[item.Id] || '';
  void router.push({ name: 'emby-media', params: { itemId: item.Id } });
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
  if (!el || errorMessage.value || itemLoading.value || pageLoading.value || !hasMoreMedia.value) {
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

restoreSavedLogin();
restoreSavedSort();
restoreSavedImageStyle();
</script>

<template>
  <div class="emby-client">
    <div v-if="!isLoggedIn" class="login-wrap">
      <div class="login-panel">
        <h2>Emby 登录</h2>
        <div class="login-form">
          <el-input v-model="serverUrl" placeholder="Emby 服务器地址" :disabled="loginLoading" />
          <el-input v-model="username" placeholder="用户名" :disabled="loginLoading" />
          <el-input
            v-model="password"
            placeholder="密码"
            type="password"
            show-password
            :disabled="loginLoading"
            @keyup.enter="handleLogin"
          />
          <el-checkbox
            v-model="rememberPassword"
            :disabled="loginLoading"
            @change="handleRememberPasswordChange"
          >
            记住密码
          </el-checkbox>
          <el-button type="primary" :loading="loginLoading" :disabled="loginLoading" @click="handleLogin">
            登录 Emby
          </el-button>
        </div>
        <p v-if="errorMessage" class="error-text">{{ errorMessage }}</p>
      </div>
    </div>

    <div v-else class="emby-layout">
      <aside class="emby-sidebar">
        <div class="sidebar-head">
          <div>
            <div class="sidebar-title">媒体库</div>
            <div class="sidebar-user">{{ currentUserName }}</div>
          </div>
          <el-button link type="primary" @click="handleLogout">退出</el-button>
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
      </aside>

      <main class="emby-main">
        <template v-if="!routeItemId && !routePersonId">
          <div class="media-toolbar">
            <div>
              <h2>{{ activeLibrary?.Name || '媒体列表' }}</h2>
              <span>{{ mediaTotalText }}<template v-if="posterLoading">，海报加载中...</template></span>
            </div>
            <el-tooltip content="刷新当前媒体库" placement="top">
              <el-button
                :icon="Refresh"
                :disabled="itemLoading || pageLoading || !activeLibraryId"
                :loading="itemLoading"
                circle
                @click="refreshCurrentLibrary"
              />
            </el-tooltip>
          </div>

          <div class="media-query-bar">
            <el-input
              v-model="searchKeyword"
              class="query-keyword"
              placeholder="搜索标题"
              clearable
              :disabled="itemLoading || pageLoading || !activeLibraryId"
              @keyup.enter="reloadMediaByQuery"
              @clear="reloadMediaByQuery"
            />
            <el-select
              v-model="mediaTypeFilter"
              class="query-select"
              placeholder="类型"
              :disabled="itemLoading || pageLoading || !activeLibraryId"
              @change="reloadMediaByQuery"
            >
              <el-option
                v-for="option in mediaTypeOptions"
                :key="option.value"
                :label="option.label"
                :value="option.value"
              />
            </el-select>
            <el-input-number
              v-model="productionYearFilter"
              class="query-year"
              placeholder="年份"
              controls-position="right"
              :min="1900"
              :max="2100"
              :disabled="itemLoading || pageLoading || !activeLibraryId"
              @change="reloadMediaByQuery"
            />
            <el-select
              v-model="sortBy"
              class="query-select"
              placeholder="排序"
              :disabled="itemLoading || pageLoading || !activeLibraryId"
              @change="reloadMediaByQuery"
            >
              <el-option
                v-for="option in sortByOptions"
                :key="option.value"
                :label="option.label"
                :value="option.value"
              />
            </el-select>
            <el-select
              v-model="sortOrder"
              class="query-order"
              placeholder="顺序"
              :disabled="itemLoading || pageLoading || !activeLibraryId"
              @change="reloadMediaByQuery"
            >
              <el-option
                v-for="option in sortOrderOptions"
                :key="option.value"
                :label="option.label"
                :value="option.value"
              />
            </el-select>
            <el-select
              v-model="imageStyle"
              class="query-order"
              placeholder="样式"
              :disabled="itemLoading || pageLoading || !activeLibraryId"
              @change="handleImageStyleChange"
            >
              <el-option
                v-for="option in imageStyleOptions"
                :key="option.value"
                :label="option.label"
                :value="option.value"
              />
            </el-select>
            <el-button :disabled="itemLoading || pageLoading || !activeLibraryId" @click="reloadMediaByQuery">
              筛选
            </el-button>
            <el-button :disabled="itemLoading || pageLoading || !activeLibraryId" @click="resetMediaQuery">
              重置
            </el-button>
          </div>

          <div v-if="itemLoading" class="state-box">媒体列表加载中...</div>
          <div v-else-if="errorMessage && mediaItems.length === 0" class="state-box error-state">{{ errorMessage }}</div>
          <el-empty v-else-if="mediaItems.length === 0" description="暂无媒体" />
          <div v-else ref="mediaScrollRef" class="poster-scroll" @scroll="handleMediaScroll">
            <div :class="['poster-grid', { 'backdrop-grid': imageStyle === 'backdrop' }]">
              <button
                v-for="item in mediaItems"
                :key="item.Id"
                class="media-card"
                type="button"
                @click="openMediaDetail(item)"
              >
                <div :class="['poster-box', { 'backdrop-box': imageStyle === 'backdrop' }]">
                  <img v-if="posterMap[item.Id]" :src="posterMap[item.Id]" :alt="item.Name" loading="lazy" />
                  <div v-else class="poster-placeholder">
                    <el-icon>
                      <Picture v-if="hasCurrentListImage(item)" />
                      <VideoCamera v-else />
                    </el-icon>
                  </div>
                </div>
                <div class="media-name" :title="item.Name">{{ item.Name }}</div>
                <div class="media-year">{{ item.ProductionYear || '-' }}</div>
              </button>
            </div>
            <div v-if="pageLoading" class="page-status">正在加载更多...</div>
            <div v-else-if="errorMessage" class="page-status error-page-status">{{ errorMessage }}</div>
            <div v-else-if="!hasMoreMedia && mediaItems.length > 0" class="page-status">已加载全部</div>
          </div>
        </template>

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
        />

        <EmbyMediaDetail
          v-else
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

.login-wrap {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  box-sizing: border-box;
}

.login-panel {
  width: min(420px, 100%);
  padding: 22px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 4px 18px rgba(31, 41, 55, 0.08);
}

.login-panel h2,
.media-toolbar h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
  color: #303133;
}

.login-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-top: 18px;
}

.error-text {
  margin: 12px 0 0;
  font-size: 13px;
  color: #f56c6c;
  line-height: 1.5;
}

.emby-layout {
  height: 100%;
  display: grid;
  grid-template-columns: 236px minmax(0, 1fr);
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
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 0 6px 12px;
}

.sidebar-title {
  font-size: 15px;
  font-weight: 600;
  color: #303133;
}

.sidebar-user {
  margin-top: 4px;
  max-width: 130px;
  font-size: 12px;
  color: #909399;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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

.media-toolbar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 16px 18px 12px;
  border-bottom: 1px solid #ebeef5;
}

.media-toolbar span {
  display: inline-block;
  margin-top: 5px;
  font-size: 13px;
  color: #909399;
}

.media-query-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  padding: 12px 18px;
  border-bottom: 1px solid #ebeef5;
  background: #fafbfc;
}

.query-keyword {
  width: 210px;
}

.query-select {
  width: 128px;
}

.query-year {
  width: 132px;
}

.query-order {
  width: 104px;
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
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
}

.media-card {
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  text-align: left;
  font: inherit;
}

.media-card:focus-visible {
  outline: 2px solid #409eff;
  outline-offset: 3px;
}

.poster-box {
  width: 100%;
  aspect-ratio: 2 / 3;
  border-radius: 8px;
  overflow: hidden;
  background: #eef2f7;
  box-shadow: 0 2px 8px rgba(31, 41, 55, 0.12);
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

.media-name {
  margin-top: 9px;
  font-size: 14px;
  color: #1f2937;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.media-year {
  margin-top: 4px;
  font-size: 12px;
  color: #909399;
  text-align: center;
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
    grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  }

  .media-query-bar {
    padding: 12px 14px;
  }

  .query-keyword,
  .query-select,
  .query-year,
  .query-order {
    width: 100%;
  }

}
</style>
