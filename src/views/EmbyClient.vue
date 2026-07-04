<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { ElMessage } from 'element-plus';
import {
  ArrowLeft,
  Calendar,
  Clock,
  CollectionTag,
  Document,
  Film,
  Folder,
  Headset,
  OfficeBuilding,
  Picture,
  PriceTag,
  Refresh,
  Star,
  User,
  VideoCamera,
} from '@element-plus/icons-vue';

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
}

interface DetailImageRef {
  key: string;
  type: string;
  index?: number;
  label: string;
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
const selectedItemId = ref('');
const detailItem = ref<EmbyItemDetail | null>(null);
const similarItems = ref<EmbyItem[]>([]);
const detailImageRefs = ref<DetailImageRef[]>([]);
const detailImageMap = ref<Record<string, string>>({});
const personImageMap = ref<Record<string, string>>({});
const similarPosterMap = ref<Record<string, string>>({});
const mediaScrollRef = ref<HTMLElement | null>(null);

const loginLoading = ref(false);
const libraryLoading = ref(false);
const itemLoading = ref(false);
const pageLoading = ref(false);
const posterLoading = ref(false);
const detailLoading = ref(false);
const detailImageLoading = ref(false);
const detailErrorMessage = ref('');
const errorMessage = ref('');
let posterLoadVersion = 0;
let detailLoadVersion = 0;
const pageSize = 50;
const mediaTotalCount = ref(0);
const savedLoginKey = 'emby-client-login';
const savedSortKey = 'emby-client-sort';

const mediaTypeFilter = ref('');
const searchKeyword = ref('');
const productionYearFilter = ref<number>();
const sortBy = ref('SortName');
const sortOrder = ref('Ascending');

const mediaTypeOptions = [
  { label: '全部类型', value: '' },
  { label: '电影', value: 'Movie' },
  { label: '剧集', value: 'Series' },
  { label: '视频', value: 'Video' },
];

const sortByOptions = [
  { label: '标题', value: 'SortName' },
  { label: '添加日期', value: 'DateCreated' },
  { label: '发行日期', value: 'PremiereDate' },
  { label: '评分', value: 'CommunityRating' },
];

const sortOrderOptions = [
  { label: '升序', value: 'Ascending' },
  { label: '降序', value: 'Descending' },
];

const isLoggedIn = computed(() => Boolean(accessToken.value && userId.value));
const activeLibrary = computed(() => libraries.value.find((item) => item.Id === activeLibraryId.value));
const hasMoreMedia = computed(() => mediaItems.value.length < mediaTotalCount.value);
const mediaTotalText = computed(() => {
  if (itemLoading.value) return '加载中';
  if (mediaTotalCount.value > 0) return `已加载 ${mediaItems.value.length} / ${mediaTotalCount.value} 项`;
  return `共 ${mediaItems.value.length} 项`;
});
const activeMediaSource = computed(() => detailItem.value?.MediaSources?.[0]);
const videoStreams = computed(() => activeMediaSource.value?.MediaStreams?.filter((stream) => stream.Type === 'Video') || []);
const audioStreams = computed(() => activeMediaSource.value?.MediaStreams?.filter((stream) => stream.Type === 'Audio') || []);
const mainVideoStream = computed(() => videoStreams.value[0]);
const mainAudioStream = computed(() => audioStreams.value.find((stream) => stream.IsDefault) || audioStreams.value[0]);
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
  return detailImageMap.value[`${detailItem.value.Id}-Primary-0`] || posterMap.value[detailItem.value.Id] || '';
});
const castPeople = computed(() => detailItem.value?.People?.filter((person) => person.Type === 'Actor') || []);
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

// 去掉末尾斜杠，和后端命令保持一致，避免重复拼接路径。
const normalizedServerUrl = () => serverUrl.value.trim().replace(/\/+$/, '');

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
  detailLoadVersion += 1;
  accessToken.value = '';
  userId.value = '';
  currentUserName.value = '';
  libraries.value = [];
  activeLibraryId.value = '';
  resetMediaState();
  resetDetailState();
  errorMessage.value = '';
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
  selectedItemId.value = '';
  detailItem.value = null;
  similarItems.value = [];
  detailImageRefs.value = [];
  detailImageMap.value = {};
  personImageMap.value = {};
  similarPosterMap.value = {};
  detailLoading.value = false;
  detailImageLoading.value = false;
  detailErrorMessage.value = '';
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
      await selectLibrary(libraries.value[0].Id);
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

const selectLibrary = async (libraryId: string) => {
  if (!libraryId || (activeLibraryId.value === libraryId && mediaItems.value.length > 0)) {
    return;
  }

  activeLibraryId.value = libraryId;
  resetMediaState();
  resetDetailState();
  errorMessage.value = '';
  posterLoadVersion += 1;
  detailLoadVersion += 1;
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

// 筛选或排序变化时重置分页和海报状态，从第一页重新拉取。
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
    accessToken: accessToken.value,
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
        // 单个演员头像失败时保留占位图。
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

const openMediaDetail = async (item: EmbyItem) => {
  if (!item.Id || detailLoading.value) return;

  const currentVersion = detailLoadVersion + 1;
  detailLoadVersion = currentVersion;
  selectedItemId.value = item.Id;
  detailItem.value = null;
  similarItems.value = [];
  detailImageRefs.value = [];
  detailImageMap.value = {};
  personImageMap.value = {};
  similarPosterMap.value = {};
  detailLoading.value = true;
  detailImageLoading.value = false;
  detailErrorMessage.value = '';

  try {
    const [detailResult, similarResult] = await Promise.all([
      invoke<EmbyItemDetail>('emby_get_item_detail', {
        serverUrl: normalizedServerUrl(),
        userId: userId.value,
        itemId: item.Id,
        accessToken: accessToken.value,
      }),
      invoke<EmbyListResponse>('emby_get_similar_items', {
        serverUrl: normalizedServerUrl(),
        userId: userId.value,
        itemId: item.Id,
        accessToken: accessToken.value,
        limit: 20,
      }),
    ]);

    if (currentVersion !== detailLoadVersion) return;
    detailItem.value = detailResult;
    similarItems.value = similarResult.Items || [];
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

const closeMediaDetail = () => {
  detailLoadVersion += 1;
  resetDetailState();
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

// 海报通过 Rust 下载到缓存目录，再用 asset 协议转成本地可访问地址。
const loadPosters = async (sourceItems: EmbyItem[], version: number) => {
  const items = sourceItems.filter(hasPrimaryImage);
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
          imageType: 'Primary',
          imageIndex: 0,
          maxWidth: 360,
        });
        if (version === posterLoadVersion) {
          posterMap.value[item.Id] = convertFileSrc(imagePath);
        }
      } catch {
        // 单张海报失败不影响整个媒体库列表展示。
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
        <template v-if="!selectedItemId">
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
            <div class="poster-grid">
              <button
                v-for="item in mediaItems"
                :key="item.Id"
                class="media-card"
                type="button"
                @click="openMediaDetail(item)"
              >
                <div class="poster-box">
                  <img v-if="posterMap[item.Id]" :src="posterMap[item.Id]" :alt="item.Name" loading="lazy" />
                  <div v-else class="poster-placeholder">
                    <el-icon>
                      <Picture v-if="hasPrimaryImage(item)" />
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

        <div v-else class="detail-view">
          <div
            class="detail-hero"
            :style="detailBackgroundImage ? { backgroundImage: `url(${detailBackgroundImage})` } : undefined"
          >
            <div class="detail-hero-shade">
              <el-button :icon="ArrowLeft" class="detail-back" circle @click="closeMediaDetail" />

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
                  <h1>{{ detailItem.Name }}</h1>
                  <div class="detail-facts">
                    <span v-for="row in itemInfoRows" :key="row.label">
                      <el-icon v-if="row.label === '评分'"><Star /></el-icon>
                      {{ row.value }}
                    </span>
                  </div>
                  <p v-if="detailItem.Overview" class="detail-overview">{{ detailItem.Overview }}</p>
                </section>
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
              <div class="horizontal-list artwork-list">
                <div v-for="image in detailImageRefs" :key="image.key" class="artwork-card">
                  <img v-if="detailImageMap[image.key]" :src="detailImageMap[image.key]" :alt="image.label" loading="lazy" />
                  <div v-else class="poster-placeholder"><el-icon><Picture /></el-icon></div>
                  <span>{{ image.label }}</span>
                </div>
              </div>
            </section>

            <section v-if="castPeople.length > 0" class="detail-section">
              <div class="section-title">
                <el-icon><User /></el-icon>
                <h3>演职人员</h3>
              </div>
              <div class="horizontal-list cast-list">
                <div v-for="person in castPeople" :key="person.Id || person.Name" class="cast-card">
                  <div class="cast-avatar">
                    <img v-if="person.Id && personImageMap[person.Id]" :src="personImageMap[person.Id]" :alt="person.Name" loading="lazy" />
                    <el-icon v-else><User /></el-icon>
                  </div>
                  <strong :title="person.Name">{{ person.Name }}</strong>
                  <span>{{ person.Role || '演员' }}</span>
                </div>
              </div>
            </section>

            <section v-if="similarItems.length > 0" class="detail-section">
              <div class="section-title">
                <el-icon><CollectionTag /></el-icon>
                <h3>更多类似</h3>
              </div>
              <div class="horizontal-list similar-list">
                <button
                  v-for="item in similarItems"
                  :key="item.Id"
                  class="similar-card"
                  type="button"
                  @click="openMediaDetail(item)"
                >
                  <div class="similar-poster">
                    <img v-if="similarPosterMap[item.Id]" :src="similarPosterMap[item.Id]" :alt="item.Name" loading="lazy" />
                    <div v-else class="poster-placeholder"><el-icon><VideoCamera /></el-icon></div>
                  </div>
                  <strong :title="item.Name">{{ item.Name }}</strong>
                  <span>{{ item.ProductionYear || '-' }}</span>
                </button>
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
        </div>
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

.media-card {
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  text-align: left;
  font: inherit;
}

.media-card:focus-visible,
.similar-card:focus-visible {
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

.detail-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: #f5f7fa;
  background: #101114;
}

.detail-hero {
  flex-shrink: 0;
  min-height: 360px;
  background-position: center;
  background-size: cover;
  background-color: #17181c;
}

.detail-hero-shade {
  min-height: 360px;
  position: relative;
  display: grid;
  grid-template-columns: 190px minmax(0, 1fr);
  align-items: end;
  gap: 26px;
  padding: 56px 34px 28px;
  box-sizing: border-box;
  background:
    linear-gradient(90deg, rgba(16, 17, 20, 0.94) 0%, rgba(16, 17, 20, 0.78) 48%, rgba(16, 17, 20, 0.58) 100%),
    linear-gradient(180deg, rgba(16, 17, 20, 0.12) 0%, #101114 100%);
}

.detail-back {
  position: absolute;
  top: 18px;
  left: 22px;
  z-index: 1;
}

.detail-loading {
  grid-column: 1 / -1;
  align-self: center;
  padding: 26px;
  color: rgba(255, 255, 255, 0.78);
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
  background: rgba(255, 255, 255, 0.1);
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.42);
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

.detail-summary {
  min-width: 0;
}

.detail-summary h1 {
  margin: 0;
  max-width: 980px;
  font-size: 34px;
  line-height: 1.18;
  font-weight: 700;
  letter-spacing: 0;
  color: #fff;
}

.detail-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 14px;
  margin-top: 15px;
  color: rgba(255, 255, 255, 0.82);
  font-size: 14px;
}

.detail-facts span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 22px;
}

.detail-facts .el-icon {
  color: #f56c6c;
}

.detail-overview {
  max-width: 860px;
  margin: 16px 0 0;
  color: rgba(255, 255, 255, 0.76);
  line-height: 1.65;
  font-size: 14px;
}

.detail-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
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
  color: #fff;
  font-size: 18px;
  line-height: 1.3;
}

.section-title span {
  margin-left: 4px;
  color: rgba(255, 255, 255, 0.54);
  font-size: 12px;
}

.horizontal-list {
  display: flex;
  gap: 16px;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 2px 0 10px;
  scrollbar-width: thin;
}

.artwork-card,
.cast-card,
.similar-card,
.info-block,
.stream-card {
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.08);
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
  color: rgba(255, 255, 255, 0.75);
  font-size: 13px;
}

.cast-card {
  flex: 0 0 138px;
  padding: 10px;
  box-sizing: border-box;
}

.cast-avatar {
  width: 100%;
  aspect-ratio: 3 / 4;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 6px;
  color: rgba(255, 255, 255, 0.62);
  background: rgba(255, 255, 255, 0.08);
}

.cast-avatar .el-icon {
  font-size: 34px;
}

.cast-card strong,
.similar-card strong {
  display: block;
  margin-top: 9px;
  color: #fff;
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
  color: rgba(255, 255, 255, 0.58);
  font-size: 12px;
}

.similar-card {
  flex: 0 0 148px;
  padding: 0;
  border: none;
  cursor: pointer;
  text-align: left;
  font: inherit;
}

.similar-poster {
  width: 100%;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.08);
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
  color: #fff;
  font-size: 15px;
}

.info-block p {
  margin: 6px 0 0;
  color: rgba(255, 255, 255, 0.7);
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
  color: rgba(255, 255, 255, 0.56);
}

.stream-card dd {
  color: rgba(255, 255, 255, 0.82);
  word-break: break-word;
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

  .media-query-bar {
    padding: 12px 14px;
  }

  .query-keyword,
  .query-select,
  .query-year,
  .query-order {
    width: 100%;
  }

  .detail-hero,
  .detail-hero-shade {
    min-height: auto;
  }

  .detail-hero-shade {
    grid-template-columns: 120px minmax(0, 1fr);
    gap: 16px;
    padding: 62px 16px 22px;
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
