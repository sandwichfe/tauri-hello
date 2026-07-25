<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { ElMessage } from 'element-plus';
import {
  ArrowLeft,
  Calendar,
  Link,
  Picture,
  PriceTag,
  User,
  VideoCamera,
} from '@element-plus/icons-vue';

// 人物详情复用 Emby 登录上下文，负责展示人物资料、关联影片和当前用户的收藏状态。
const props = defineProps<{
  serverUrl: string;
  userId: string;
  accessToken: string;
  personId: string;
  personName?: string;
  personPosterUrl?: string;
}>();

const emit = defineEmits<{
  (event: 'back'): void;
  (event: 'open-media', item: EmbyItem, posterUrl?: string): void;
  (event: 'favorite-change', isFavorite: boolean): void;
}>();

interface EmbyItem {
  Id: string;
  Name: string;
  Type?: string;
  ProductionYear?: number;
  CommunityRating?: number;
  PrimaryImageTag?: string;
  ImageTags?: {
    Primary?: string;
  };
}

interface EmbyListResponse {
  Items?: EmbyItem[];
  TotalRecordCount?: number;
}

interface EmbyExternalUrl {
  Name?: string;
  Url?: string;
}

interface EmbyStudio {
  Id?: string;
  Name?: string;
}

// 人物详情只读取用户数据中的收藏状态。
interface EmbyUserData {
  IsFavorite?: boolean;
}

interface EmbyPersonDetail {
  Id: string;
  Name?: string;
  Type?: string;
  Overview?: string;
  SortName?: string;
  PremiereDate?: string;
  DateCreated?: string;
  Genres?: string[];
  Tags?: string[];
  Studios?: EmbyStudio[];
  ProductionLocations?: string[];
  ProviderIds?: Record<string, string>;
  ExternalUrls?: EmbyExternalUrl[];
  PrimaryImageTag?: string;
  ImageTags?: {
    Primary?: string;
  };
  UserData?: EmbyUserData;
}

const personDetail = ref<EmbyPersonDetail | null>(null);
const personItems = ref<EmbyItem[]>([]);
const personImageUrl = ref('');
const posterMap = ref<Record<string, string>>({});
const detailScrollRef = ref<HTMLElement | null>(null);

const detailLoading = ref(false);
const itemsLoading = ref(false);
const posterLoading = ref(false);
// 收藏请求进行中时锁定按钮，避免连续点击产生相互覆盖的状态更新。
const favoriteUpdating = ref(false);
const errorMessage = ref('');
let personLoadVersion = 0;

const normalizedServerUrl = () => props.serverUrl.trim().replace(/\/+$/, '');

const hasPrimaryImage = (item: { ImageTags?: { Primary?: string }; PrimaryImageTag?: string }) =>
  Boolean(item.ImageTags?.Primary || item.PrimaryImageTag);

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
    Person: '人物',
  };
  return type ? typeMap[type] || type : '';
};

const formatDate = (value?: string) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
};

const providerRows = computed(() => {
  const ids = personDetail.value?.ProviderIds || {};
  return Object.entries(ids).filter(([, value]) => value);
});

const externalRows = computed(() => {
  // 外部链接必须有 URL 才能点击，名称为空时用 URL 自身兜底显示。
  return (personDetail.value?.ExternalUrls || []).filter(
    (external): external is EmbyExternalUrl & { Url: string } => Boolean(external.Url),
  );
});

const infoRows = computed(() => {
  const person = personDetail.value;
  if (!person) return [];

  // 这里集中展示人物接口常见字段，空字段会在计算阶段过滤。
  return [
    { label: '类型', value: formatItemType(person.Type) },
    { label: '排序名', value: person.SortName || '' },
    { label: '首映日期', value: formatDate(person.PremiereDate) },
    { label: '添加日期', value: formatDate(person.DateCreated) },
    { label: '地区', value: person.ProductionLocations?.join('，') || '' },
  ].filter((row) => row.value);
});

const displayName = computed(() => personDetail.value?.Name || props.personName || '人物详情');

const cacheEmbyImage = async (itemId: string, maxWidth = 420) => {
  const imagePath = await invoke<string>('cache_emby_image', {
    serverUrl: normalizedServerUrl(),
    itemId,
    accessToken: props.accessToken,
    imageType: 'Primary',
    imageIndex: 0,
    maxWidth,
  });
  return convertFileSrc(imagePath);
};

const resetPersonState = () => {
  personDetail.value = null;
  personItems.value = [];
  personImageUrl.value = props.personPosterUrl || '';
  posterMap.value = {};
  detailLoading.value = false;
  itemsLoading.value = false;
  posterLoading.value = false;
  favoriteUpdating.value = false;
  errorMessage.value = '';
};

const loadPersonImage = async (person: EmbyPersonDetail, version: number) => {
  if (!person.Id || !hasPrimaryImage(person)) return;

  try {
    const imageUrl = await cacheEmbyImage(person.Id, 520);
    if (version === personLoadVersion) {
      personImageUrl.value = imageUrl;
    }
  } catch {
    // 人物头像加载失败时继续展示传入头像或占位图。
  }
};

const loadPosters = async (items: EmbyItem[], version: number) => {
  const imageItems = items.filter(hasPrimaryImage);
  if (imageItems.length === 0) return;

  posterLoading.value = true;
  const workers = Array.from({ length: Math.min(6, imageItems.length) }, async (_, workerIndex) => {
    for (let index = workerIndex; index < imageItems.length; index += 6) {
      if (version !== personLoadVersion) return;
      const item = imageItems[index];
      try {
        const imageUrl = await cacheEmbyImage(item.Id, 360);
        if (version === personLoadVersion) {
          posterMap.value[item.Id] = imageUrl;
        }
      } catch {
        // 单张作品海报失败不影响人物作品列表展示。
      }
    }
  });

  await Promise.all(workers);
  if (version === personLoadVersion) {
    posterLoading.value = false;
  }
};

const loadAllPersonItems = async (version: number) => {
  const pageSize = 100;
  let startIndex = 0;
  let totalCount = 0;
  const nextItems: EmbyItem[] = [];

  itemsLoading.value = true;
  try {
    do {
      const result = await invoke<EmbyListResponse>('emby_get_person_items', {
        serverUrl: normalizedServerUrl(),
        userId: props.userId,
        personId: props.personId,
        accessToken: props.accessToken,
        startIndex,
        limit: pageSize,
      });
      if (version !== personLoadVersion) return;

      const pageItems = result.Items || [];
      totalCount = result.TotalRecordCount ?? (startIndex + pageItems.length);
      nextItems.push(...pageItems);
      startIndex += pageItems.length;
    } while (startIndex < totalCount && startIndex > 0);

    personItems.value = nextItems;
    void loadPosters(nextItems, version);
  } catch (error) {
    if (version === personLoadVersion) {
      errorMessage.value = getErrorText(error);
      ElMessage.error(errorMessage.value);
    }
  } finally {
    if (version === personLoadVersion) {
      itemsLoading.value = false;
    }
  }
};

const loadPersonDetail = async () => {
  if (!props.personId || detailLoading.value) return;

  const currentVersion = personLoadVersion + 1;
  personLoadVersion = currentVersion;
  resetPersonState();
  detailLoading.value = true;

  try {
    const detailResult = await invoke<EmbyPersonDetail>('emby_get_person_detail', {
      serverUrl: normalizedServerUrl(),
      userId: props.userId,
      personId: props.personId,
      accessToken: props.accessToken,
    });

    if (currentVersion !== personLoadVersion) return;
    personDetail.value = detailResult;
    await nextTick();
    if (detailScrollRef.value) {
      detailScrollRef.value.scrollTop = 0;
    }
    void loadPersonImage(detailResult, currentVersion);
    void loadAllPersonItems(currentVersion);
  } catch (error) {
    if (currentVersion === personLoadVersion) {
      errorMessage.value = getErrorText(error);
      ElMessage.error(errorMessage.value);
    }
  } finally {
    if (currentVersion === personLoadVersion) {
      detailLoading.value = false;
    }
  }
};

const openMedia = (item: EmbyItem) => {
  if (!item.Id) return;

  // 作品详情仍交给 EmbyMediaDetail 处理，人物页只传递已缓存的海报。
  emit('open-media', item, posterMap.value[item.Id] || '');
};

// 人物收藏复用媒体详情的 Emby 用户偏好命令，并立即同步当前页面状态。
const toggleFavorite = async () => {
  const person = personDetail.value;
  if (!person?.Id || favoriteUpdating.value) return;

  const nextFavorite = !person.UserData?.IsFavorite;
  favoriteUpdating.value = true;
  try {
    const userData = await invoke<EmbyUserData>('emby_set_item_favorite', {
      serverUrl: normalizedServerUrl(),
      userId: props.userId,
      itemId: person.Id,
      accessToken: props.accessToken,
      isFavorite: nextFavorite,
    });
    const isFavorite = userData.IsFavorite ?? nextFavorite;
    person.UserData = {
      ...person.UserData,
      IsFavorite: isFavorite,
    };
    // 人物详情将服务端最终收藏状态上报，供外层侧边栏同步收藏总数。
    emit('favorite-change', isFavorite);
  } catch (error) {
    ElMessage.error(`收藏状态更新失败：${getErrorText(error)}`);
  } finally {
    favoriteUpdating.value = false;
  }
};

watch(
  () => props.personId,
  () => {
    void loadPersonDetail();
  },
  { immediate: true },
);

// 组件卸载时让未完成的人物详情和海报加载失效。
onUnmounted(() => {
  personLoadVersion += 1;
});
</script>

<template>
  <div ref="detailScrollRef" class="person-view">
    <!-- 独立吸顶头部避免返回入口随人物详情内容滚出可视区域。 -->
    <header class="person-header">
      <el-button
        :icon="ArrowLeft"
        class="person-back"
        circle
        aria-label="返回媒体列表"
        @click="emit('back')"
      />
      <span class="person-header-title" :title="displayName">{{ displayName }}</span>
    </header>

    <div v-if="detailLoading" class="person-state">人物详情加载中...</div>
    <div v-else-if="errorMessage" class="person-state person-error">{{ errorMessage }}</div>
    <template v-else>
      <section class="person-hero">
        <div class="person-photo">
          <img v-if="personImageUrl" :src="personImageUrl" :alt="displayName" />
          <el-icon v-else><User /></el-icon>
        </div>

        <div class="person-summary">
          <h1>{{ displayName }}</h1>
          <div v-if="infoRows.length" class="person-facts">
            <span v-for="row in infoRows" :key="row.label">{{ row.label }}：{{ row.value }}</span>
          </div>
          <div v-if="personDetail" class="person-actions">
            <button
              :class="['favorite-button', { active: personDetail.UserData?.IsFavorite }]"
              type="button"
              :disabled="favoriteUpdating"
              :aria-label="personDetail.UserData?.IsFavorite ? `取消收藏 ${displayName}` : `收藏 ${displayName}`"
              :aria-pressed="Boolean(personDetail.UserData?.IsFavorite)"
              :title="personDetail.UserData?.IsFavorite ? '取消收藏' : '收藏'"
              @click="toggleFavorite"
            >
              <!-- 使用与影片详情一致的描边心形图标，收藏后填充主题色。 -->
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78Z" />
              </svg>
            </button>
          </div>
          <p v-if="personDetail?.Overview" class="person-overview">{{ personDetail.Overview }}</p>
        </div>
      </section>

      <section v-if="personDetail" class="person-section">
        <div class="section-title">
          <el-icon><User /></el-icon>
          <h3>人物信息</h3>
        </div>
        <div class="info-grid">
          <div v-if="personDetail.Genres?.length" class="info-block">
            <h4><el-icon><Picture /></el-icon>流派</h4>
            <p>{{ personDetail.Genres.join('，') }}</p>
          </div>
          <div v-if="personDetail.Tags?.length" class="info-block">
            <h4><el-icon><PriceTag /></el-icon>标签</h4>
            <p>{{ personDetail.Tags.join('，') }}</p>
          </div>
          <div v-if="personDetail.Studios?.length" class="info-block">
            <h4><el-icon><VideoCamera /></el-icon>工作室</h4>
            <p>{{ personDetail.Studios.map((studio) => studio.Name).filter(Boolean).join('，') }}</p>
          </div>
          <div v-if="providerRows.length" class="info-block">
            <h4><el-icon><Calendar /></el-icon>外部编号</h4>
            <p v-for="[name, value] in providerRows" :key="name">{{ name }}：{{ value }}</p>
          </div>
          <div v-if="externalRows.length" class="info-block external-block">
            <h4><el-icon><Link /></el-icon>外部链接</h4>
            <a
              v-for="external in externalRows"
              :key="external.Url"
              :href="external.Url"
              target="_blank"
              rel="noreferrer"
            >
              {{ external.Name || external.Url }}
            </a>
          </div>
        </div>
      </section>

      <section class="person-section">
        <div class="section-title">
          <el-icon><VideoCamera /></el-icon>
          <h3>相关影片</h3>
          <span v-if="itemsLoading || posterLoading">加载中...</span>
        </div>
        <div v-if="itemsLoading && personItems.length === 0" class="person-state inline-state">影片加载中...</div>
        <el-empty v-else-if="personItems.length === 0" description="暂无相关影片" />
        <div v-else class="poster-grid">
          <button
            v-for="item in personItems"
            :key="item.Id"
            class="media-card"
            type="button"
            @click="openMedia(item)"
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
      </section>
    </template>
  </div>
</template>

<style scoped>
.person-view {
  flex: 1;
  height: 100%;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto; /* 人物详情页独立滚动，避免影响媒体库侧栏布局。 */
  padding: 0 34px 34px;
  box-sizing: border-box;
  color: #1f2937;
  background: #fff;
}

.person-header {
  position: sticky;
  top: 0;
  z-index: 10;
  min-height: 56px;
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 -34px 24px;
  padding: 0 34px;
  box-sizing: border-box;
  border-bottom: 1px solid #ebeef5;
  background: rgba(255, 255, 255, 0.96);
}

.person-header-title {
  min-width: 0;
  overflow: hidden;
  color: #111827;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.person-back {
  flex: 0 0 auto;
  box-shadow: 0 6px 18px rgba(31, 41, 55, 0.12);
}

.person-state {
  padding: 28px;
  color: #606266;
  text-align: center;
}

.inline-state {
  padding: 18px;
}

.person-error {
  color: #f56c6c;
}

.person-hero {
  display: grid;
  grid-template-columns: 268px minmax(0, 1fr);
  align-items: start;
  gap: 30px;
}

.person-photo {
  width: 268px;
  aspect-ratio: 2 / 3;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 8px;
  color: #909399;
  background: #f5f7fa;
  box-shadow: 0 14px 34px rgba(31, 41, 55, 0.12);
}

.person-photo img,
.poster-box img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}

.person-photo .el-icon {
  font-size: 54px;
}

.person-summary {
  min-width: 0;
  padding-top: 4px;
}

.person-summary h1 {
  margin: 0;
  color: #111827;
  font-size: 38px;
  line-height: 1.18;
  font-weight: 700;
  letter-spacing: 0;
}

.person-facts {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 14px;
  margin-top: 14px;
  color: #606266;
  font-size: 14px;
}

.person-facts span {
  min-height: 22px;
}

.person-actions {
  display: flex;
  align-items: center;
  margin-top: 20px;
}

/* 收藏按钮沿用影片详情的尺寸、状态色和键盘焦点反馈。 */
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

.person-overview {
  max-width: 900px;
  margin: 22px 0 0;
  color: #303133;
  font-size: 15px;
  line-height: 1.72;
}

.person-section {
  margin-top: 30px;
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
  color: #909399;
  font-size: 12px;
}

.info-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 14px;
}

.info-block {
  min-width: 0;
  padding: 14px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fff;
}

.info-block h4 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 8px;
  color: #303133;
  font-size: 14px;
  line-height: 1.3;
}

.info-block p,
.external-block a {
  display: block;
  margin: 6px 0 0;
  color: #606266;
  font-size: 13px;
  line-height: 1.5;
  word-break: break-word;
}

.external-block a {
  color: #409eff;
  text-decoration: none;
}

.external-block a:hover,
.external-block a:focus-visible {
  text-decoration: underline;
}

.poster-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(142px, 1fr));
  gap: 18px 16px;
}

.media-card {
  min-width: 0;
  padding: 0;
  border: none;
  cursor: pointer;
  text-align: left;
  font: inherit;
  color: inherit;
  background: transparent;
}

.media-card:focus-visible {
  outline: 2px solid #409eff;
  outline-offset: 3px;
  border-radius: 8px;
}

.poster-box {
  width: 100%;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: 8px;
  background: #f5f7fa;
  box-shadow: 0 8px 18px rgba(31, 41, 55, 0.12);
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
  margin-top: 8px;
  color: #303133;
  font-size: 13px;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.media-year {
  margin-top: 3px;
  color: #909399;
  font-size: 12px;
}

@media (max-width: 720px) {
  .person-view {
    padding: 0 18px 24px;
  }

  .person-header {
    margin: 0 -18px 20px;
    padding: 0 18px;
  }

  .person-hero {
    grid-template-columns: 116px minmax(0, 1fr);
    gap: 16px;
  }

  .person-photo {
    width: 116px;
  }

  .person-summary h1 {
    font-size: 26px;
  }

  .person-overview {
    grid-column: 1 / -1;
    font-size: 14px;
  }

  .poster-grid {
    grid-template-columns: repeat(auto-fill, minmax(118px, 1fr));
    gap: 16px 12px;
  }
}
</style>
