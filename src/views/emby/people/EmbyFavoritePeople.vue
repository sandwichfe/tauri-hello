<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue';
import { convertFileSrc } from '@tauri-apps/api/core';
import { ElMessage } from 'element-plus';
import { Picture, User } from '@element-plus/icons-vue';
import { cacheEmbyImage, getEmbyLibraryItems, setEmbyItemFavorite } from '../shared/EmbyClient.api';
import { EMBY_PAGE_SIZE } from '../shared/EmbyClient.constants';
import { getErrorText, hasPrimaryImage } from '../shared/EmbyClient.utils';
import type { EmbyItem, EmbyPerson } from '../shared/EmbyClient.types';

// 收藏演员页复用 Emby 登录上下文，列表和人物详情仍处于同一个客户端布局中。
const props = defineProps<{
  serverUrl: string;
  userId: string;
  accessToken: string;
}>();

const emit = defineEmits<{
  (event: 'open-person', person: EmbyPerson, posterUrl?: string): void;
  (event: 'total-count-change', count: number): void;
}>();

const people = ref<EmbyItem[]>([]);
const portraitMap = ref<Record<string, string>>({});
const favoriteUpdatingIds = ref(new Set<string>());
const listScrollRef = ref<HTMLElement | null>(null);
const itemLoading = ref(false);
const pageLoading = ref(false);
const errorMessage = ref('');
const totalCount = ref(0);
let loadVersion = 0;

const normalizedServerUrl = () => props.serverUrl.trim().replace(/\/+$/, '');
const hasMorePeople = computed(() => people.value.length < totalCount.value);
const totalText = computed(() => {
  if (itemLoading.value) return '加载中';
  if (totalCount.value > 0) return `已加载 ${people.value.length} / ${totalCount.value} 位`;
  return `共 ${people.value.length} 位`;
});

// 单张头像失败只保留占位图，不中断其它演员卡片的展示。
const loadPortraits = async (sourcePeople: EmbyItem[], version: number) => {
  const imagePeople = sourcePeople.filter(hasPrimaryImage);
  const workers = Array.from({ length: Math.min(6, imagePeople.length) }, async (_, workerIndex) => {
    for (let index = workerIndex; index < imagePeople.length; index += 6) {
      if (version !== loadVersion) return;
      const person = imagePeople[index];
      try {
        const imagePath = await cacheEmbyImage({
          serverUrl: normalizedServerUrl(),
          itemId: person.Id,
          accessToken: props.accessToken,
          imageType: 'Primary',
          imageIndex: 0,
          maxWidth: 360,
        });
        if (version === loadVersion) {
          portraitMap.value[person.Id] = convertFileSrc(imagePath);
        }
      } catch {
        // 头像缓存失败时继续展示人物占位图。
      }
    }
  });

  await Promise.all(workers);
};

const loadPeoplePage = async (reset = false) => {
  if (pageLoading.value || (!reset && !hasMorePeople.value)) return;

  const version = loadVersion;
  const startIndex = reset ? 0 : people.value.length;
  itemLoading.value = reset;
  pageLoading.value = !reset;
  errorMessage.value = '';
  try {
    const result = await getEmbyLibraryItems({
      serverUrl: normalizedServerUrl(),
      userId: props.userId,
      libraryId: '',
      accessToken: props.accessToken,
      favoriteOnly: true,
      startIndex,
      limit: EMBY_PAGE_SIZE,
      itemType: 'Person',
      itemFilters: '',
      videoType: '',
      searchTerm: '',
      sortBy: 'SortName',
      sortOrder: 'Ascending',
    });
    if (version !== loadVersion) return;

    const nextPeople = result.Items || [];
    // 服务端返回空页时以当前偏移结束分页，避免异常总数触发重复空请求。
    totalCount.value = nextPeople.length === 0
      ? startIndex
      : result.TotalRecordCount ?? (startIndex + nextPeople.length);
    people.value = reset ? nextPeople : [...people.value, ...nextPeople];
    // 首次加载和服务端修正总数时同步侧边栏，保持两个位置展示一致。
    emit('total-count-change', totalCount.value);
    void loadPortraits(nextPeople, version);
  } catch (error) {
    if (version === loadVersion) {
      errorMessage.value = getErrorText(error);
      ElMessage.error(`喜欢的演员加载失败：${errorMessage.value}`);
    }
  } finally {
    if (version === loadVersion) {
      itemLoading.value = false;
      pageLoading.value = false;
      await nextTick();
      loadNextPageIfNeeded();
    }
  }
};

// 首屏内容不足以产生滚动条时继续分页，避免用户无法触发下一页。
const loadNextPageIfNeeded = () => {
  const element = listScrollRef.value;
  if (!element || errorMessage.value || itemLoading.value || pageLoading.value || !hasMorePeople.value) return;
  if (element.scrollHeight <= element.clientHeight + 20) {
    void loadPeoplePage(false);
  }
};

const handleScroll = () => {
  const element = listScrollRef.value;
  if (!element || errorMessage.value || itemLoading.value || pageLoading.value || !hasMorePeople.value) return;
  if (element.scrollHeight - element.scrollTop - element.clientHeight < 260) {
    void loadPeoplePage(false);
  }
};

const openPerson = (person: EmbyItem) => {
  if (!person.Id) return;
  emit('open-person', person, portraitMap.value[person.Id] || '');
};

// 取消收藏后立即移除当前卡片，使列表状态和服务端收藏状态保持一致。
const toggleFavorite = async (person: EmbyItem) => {
  if (!person.Id || favoriteUpdatingIds.value.has(person.Id)) return;

  const nextFavorite = !person.UserData?.IsFavorite;
  favoriteUpdatingIds.value = new Set(favoriteUpdatingIds.value).add(person.Id);
  try {
    const userData = await setEmbyItemFavorite({
      serverUrl: normalizedServerUrl(),
      userId: props.userId,
      itemId: person.Id,
      accessToken: props.accessToken,
      isFavorite: nextFavorite,
    });
    person.UserData = {
      ...person.UserData,
      IsFavorite: userData.IsFavorite ?? nextFavorite,
    };
    if (!nextFavorite) {
      people.value = people.value.filter((item) => item.Id !== person.Id);
      totalCount.value = Math.max(0, totalCount.value - 1);
      emit('total-count-change', totalCount.value);
      delete portraitMap.value[person.Id];
      await nextTick();
      loadNextPageIfNeeded();
    }
  } catch (error) {
    ElMessage.error(`收藏状态更新失败：${getErrorText(error)}`);
  } finally {
    const updatingIds = new Set(favoriteUpdatingIds.value);
    updatingIds.delete(person.Id);
    favoriteUpdatingIds.value = updatingIds;
  }
};

// 登录上下文变化时丢弃旧请求结果，并从第一页重新读取当前用户收藏。
watch(
  () => [props.serverUrl, props.userId, props.accessToken],
  () => {
    loadVersion += 1;
    people.value = [];
    portraitMap.value = {};
    totalCount.value = 0;
    errorMessage.value = '';
    void loadPeoplePage(true);
  },
  { immediate: true },
);

onUnmounted(() => {
  loadVersion += 1;
});
</script>

<template>
  <section class="favorite-people-view">
    <header class="people-header">
      <div>
        <h1>喜欢的演员</h1>
        <span>{{ totalText }}</span>
      </div>
    </header>

    <div v-if="itemLoading" class="state-box">演员列表加载中...</div>
    <div v-else-if="errorMessage && people.length === 0" class="state-box error-state">
      {{ errorMessage }}
    </div>
    <el-empty v-else-if="people.length === 0" description="暂无喜欢的演员" />
    <div v-else ref="listScrollRef" class="people-scroll" @scroll="handleScroll">
      <div class="people-grid">
        <article v-for="person in people" :key="person.Id" class="person-card">
          <div class="portrait-box">
            <img v-if="portraitMap[person.Id]" :src="portraitMap[person.Id]" :alt="person.Name" loading="lazy" />
            <div v-else class="portrait-placeholder">
              <el-icon><Picture v-if="hasPrimaryImage(person)" /><User v-else /></el-icon>
            </div>
            <button
              class="portrait-detail-trigger"
              type="button"
              :aria-label="`查看 ${person.Name} 详情`"
              @click="openPerson(person)"
            />
            <div class="portrait-action-layer">
              <button
                :class="['favorite-button', { active: person.UserData?.IsFavorite }]"
                type="button"
                :disabled="favoriteUpdatingIds.has(person.Id)"
                :aria-label="person.UserData?.IsFavorite ? `取消收藏 ${person.Name}` : `收藏 ${person.Name}`"
                :aria-pressed="Boolean(person.UserData?.IsFavorite)"
                :title="person.UserData?.IsFavorite ? '取消收藏' : '收藏'"
                @click.stop="toggleFavorite(person)"
              >
                <!-- Element Plus 暂无心形图标，沿用影片列表的 24px 描边图标。 -->
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78Z" />
                </svg>
              </button>
            </div>
          </div>
          <button class="person-name" type="button" :title="person.Name" @click="openPerson(person)">
            {{ person.Name }}
          </button>
        </article>
      </div>
      <div v-if="pageLoading" class="page-status">正在加载更多...</div>
      <div v-else-if="errorMessage" class="page-status error-page-status">{{ errorMessage }}</div>
      <div v-else-if="!hasMorePeople" class="page-status">已加载全部</div>
    </div>
  </section>
</template>

<style scoped>
.favorite-people-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: #1f2937;
  background: #fff;
}

.people-header {
  min-height: 64px;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  padding: 10px 20px;
  box-sizing: border-box;
  border-bottom: 1px solid #ebeef5;
}

.people-header > div {
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 12px;
}

.people-header h1 {
  margin: 0;
  color: #303133;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.4;
}

.people-header span {
  color: #909399;
  font-size: 13px;
  white-space: nowrap;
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

.error-state,
.error-page-status {
  color: #f56c6c;
}

.error-state {
  border-color: #fde2e2;
  background: #fff7f7;
}

.people-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.people-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 20px 16px;
  padding: 18px;
  box-sizing: border-box;
}

.person-card {
  min-width: 0;
}

.portrait-box {
  position: relative;
  width: 100%;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  border-radius: 8px;
  background: #eef2f7;
  box-shadow: 0 2px 8px rgba(31, 41, 55, 0.12);
}

.portrait-box img {
  width: 100%;
  height: 100%;
  display: block;
  object-fit: cover;
}

.portrait-placeholder {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #a8abb2;
}

.portrait-placeholder .el-icon {
  font-size: 36px;
}

.portrait-detail-trigger {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}

.portrait-action-layer {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  padding: 10px;
  box-sizing: border-box;
  background: rgba(17, 24, 39, 0.38);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.2s ease;
}

.portrait-box:hover .portrait-action-layer,
.portrait-box:focus-within .portrait-action-layer {
  opacity: 1;
}

.favorite-button {
  width: 44px;
  height: 44px;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.72);
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.92);
  color: #e50914;
  cursor: pointer;
  pointer-events: auto;
  transition: background-color 0.2s ease, color 0.2s ease, opacity 0.2s ease;
}

.favorite-button:hover,
.favorite-button:focus-visible {
  background: #fff;
  color: #c9000b;
}

.favorite-button:focus-visible {
  outline: 3px solid rgba(64, 158, 255, 0.72);
  outline-offset: 2px;
}

.favorite-button:disabled {
  cursor: wait;
  opacity: 0.58;
}

.favorite-button svg {
  width: 20px;
  height: 20px;
  fill: transparent;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.favorite-button.active svg {
  fill: currentColor;
}

.person-name {
  width: 100%;
  margin-top: 9px;
  padding: 0;
  overflow: hidden;
  border: none;
  background: transparent;
  color: #303133;
  cursor: pointer;
  font: inherit;
  font-size: 14px;
  line-height: 1.4;
  text-align: center;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.person-name:hover {
  color: #409eff;
}

.person-name:focus-visible {
  outline: 2px solid #409eff;
  outline-offset: 3px;
}

.page-status {
  padding: 0 18px 18px;
  color: #909399;
  font-size: 13px;
  text-align: center;
}

@media (hover: none) {
  .portrait-action-layer {
    background: transparent;
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .portrait-action-layer,
  .favorite-button {
    transition: none;
  }
}

@media (max-width: 720px) {
  .people-header {
    min-height: 58px;
    padding: 9px 14px;
  }

  .people-grid {
    grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
    gap: 16px 12px;
    padding: 14px;
  }
}
</style>
