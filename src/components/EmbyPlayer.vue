<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import Artplayer from 'artplayer';
import { ElMessage } from 'element-plus';
import Hls from 'hls.js';
import { normalizeEmbyServerUrl, readSavedEmbySession, type EmbyAuthSession } from '../utils/embyAuth';

interface EmbyMediaSource {
  Id?: string;
  RunTimeTicks?: number;
}

interface EmbyPlaybackItem {
  Id: string;
  Name?: string;
  RunTimeTicks?: number;
  MediaSources?: EmbyMediaSource[];
  ImageTags?: {
    Primary?: string;
  };
  BackdropImageTags?: string[];
  UserData?: {
    PlaybackPositionTicks?: number;
    Played?: boolean;
  };
}

interface BifPreviewFrame {
  timestampMs: number;
  offset: number;
  nextOffset: number;
}

interface BifPreviewData {
  buffer: ArrayBuffer;
  frames: BifPreviewFrame[];
}

interface ArtplayerStyleDocument extends Document {
  __artplayerStyleSheet?: CSSStyleSheet;
}

const emit = defineEmits<{
  (event: 'progress-update', payload: { itemId: string; positionTicks: number; played?: boolean }): void;
}>();

const TICKS_PER_SECOND = 10000000;
const PROGRESS_REPORT_INTERVAL_TICKS = TICKS_PER_SECOND * 10;

const playerVisible = ref(false);
const playerContainerRef = ref<HTMLDivElement | null>(null);
const playbackItem = ref<EmbyPlaybackItem | null>(null);
const authSession = ref<EmbyAuthSession | null>(null);
const posterUrl = ref('');

let playLoadVersion = 0;
let artPlayer: Artplayer | null = null;
let hlsPlayer: Hls | null = null;
let playbackErrorShown = false;
let progressPreviewAbortController: AbortController | null = null;
let progressPreviewCleanup: (() => void) | null = null;
let playSessionId = '';
let resumePositionTicks = 0;
let resumePositionApplied = false;
let playbackStarted = false;
let playbackStopped = false;
let playbackPaused = false;
let lastReportedPositionTicks = 0;

const normalizedServerUrl = () => {
  const serverUrl = authSession.value?.serverUrl || '';
  return normalizeEmbyServerUrl(serverUrl).replace(/\/emby$/i, '');
};

const activeMediaSource = () => playbackItem.value?.MediaSources?.[0];

const ensureArtplayerStyles = () => {
  const styleDocument = document as ArtplayerStyleDocument;
  if (styleDocument.__artplayerStyleSheet) return;

  // 生产包的 CSP 会拦截 Artplayer 动态创建的 style 标签，改用 WebView 支持的构造样式表加载完整播放器样式。
  const styleSheet = new CSSStyleSheet();
  styleSheet.replaceSync(Artplayer.STYLE);
  styleDocument.adoptedStyleSheets = [...styleDocument.adoptedStyleSheets, styleSheet];
  styleDocument.__artplayerStyleSheet = styleSheet;
};

const createPlaySessionId = () =>
  typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

const getCurrentPositionTicks = (player = artPlayer) => {
  const seconds = player?.currentTime || 0;
  return Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * TICKS_PER_SECOND)) : 0;
};

const buildPlaybackState = (player = artPlayer) => {
  const item = playbackItem.value;
  if (!item) return null;

  return {
    ItemId: item.Id,
    MediaSourceId: activeMediaSource()?.Id,
    PlaySessionId: playSessionId,
    PositionTicks: getCurrentPositionTicks(player),
  };
};

const postPlaybackReport = async (path: string, body: Record<string, unknown>) => {
  const session = authSession.value;
  if (!session) return;

  try {
    const response = await fetch(`${normalizedServerUrl()}/emby${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Emby-Token': session.accessToken,
      },
      body: JSON.stringify(body),
      keepalive: path.endsWith('/Stopped'),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
  } catch (error) {
    // 进度上报失败不能中断本地播放，保留日志供排查服务端或网络问题。
    console.warn(`Emby 播放进度上报失败（${path}）`, error);
  }
};

const markItemUnplayed = async (itemId: string, serverUrl: string, session: EmbyAuthSession) => {
  // 已看完的条目在重新播放前先重置服务端状态，后续进度才会重新进入 Resume 列表。
  const response = await fetch(
    `${serverUrl}/emby/Users/${encodeURIComponent(session.userId)}/PlayedItems/${encodeURIComponent(itemId)}`,
    {
      method: 'DELETE',
      headers: {
        'X-Emby-Token': session.accessToken,
      },
    },
  );
  if (!response.ok) {
    throw new Error(`重置观看状态失败：HTTP ${response.status}`);
  }
  return (await response.json()) as NonNullable<EmbyPlaybackItem['UserData']>;
};

const emitPlaybackPosition = (positionTicks: number, played = false) => {
  const itemId = playbackItem.value?.Id;
  if (itemId) {
    emit('progress-update', { itemId, positionTicks, played });
  }
};

const startPlaybackReporting = (player: Artplayer) => {
  if (playbackStarted || playbackStopped) return;

  const state = buildPlaybackState(player);
  if (!state) return;

  playbackStarted = true;
  lastReportedPositionTicks = state.PositionTicks;
  emitPlaybackPosition(state.PositionTicks);
  void postPlaybackReport('/Sessions/Playing', {
    ...state,
    CanSeek: true,
    IsPaused: false,
    IsMuted: player.muted,
    VolumeLevel: Math.round(player.volume * 100),
    RunTimeTicks: playbackItem.value?.RunTimeTicks || activeMediaSource()?.RunTimeTicks,
    PlayMethod: 'Transcode',
    EventName: 'TimeUpdate',
  });
};

const reportPlaybackProgress = (eventName: 'TimeUpdate' | 'Pause' | 'Unpause', force = false) => {
  if (!playbackStarted || playbackStopped || !artPlayer) return;

  const state = buildPlaybackState(artPlayer);
  if (!state || (!force && Math.abs(state.PositionTicks - lastReportedPositionTicks) < PROGRESS_REPORT_INTERVAL_TICKS)) {
    return;
  }

  lastReportedPositionTicks = state.PositionTicks;
  emitPlaybackPosition(state.PositionTicks);
  void postPlaybackReport('/Sessions/Playing/Progress', {
    ...state,
    CanSeek: true,
    IsPaused: !artPlayer.playing,
    IsMuted: artPlayer.muted,
    VolumeLevel: Math.round(artPlayer.volume * 100),
    PlayMethod: 'Transcode',
    PlaybackRate: artPlayer.playbackRate,
    EventName: eventName,
  });
};

const stopPlaybackReporting = (played = false) => {
  if (!playbackStarted || playbackStopped) return;

  const state = buildPlaybackState();
  playbackStopped = true;
  if (!state) return;

  emitPlaybackPosition(state.PositionTicks, played);
  void postPlaybackReport('/Sessions/Playing/Stopped', {
    ...state,
    Failed: false,
  });
};

const resetPlaybackTracking = (item: EmbyPlaybackItem, startPositionTicks?: number) => {
  playSessionId = createPlaySessionId();
  // 章节点击传入的位置优先于服务端续播记录；普通播放仍保持原有续播行为。
  const savedPositionTicks = item.UserData?.Played ? 0 : Math.max(0, item.UserData?.PlaybackPositionTicks || 0);
  resumePositionTicks = startPositionTicks === undefined ? savedPositionTicks : Math.max(0, startPositionTicks);
  resumePositionApplied = false;
  playbackStarted = false;
  playbackStopped = false;
  playbackPaused = false;
  lastReportedPositionTicks = resumePositionTicks;
};

const loadPosterUrl = async (item: EmbyPlaybackItem, session: EmbyAuthSession, version: number) => {
  const imageType = item.BackdropImageTags?.length ? 'Backdrop' : item.ImageTags?.Primary ? 'Primary' : '';
  if (!imageType) return;

  try {
    // 通过 Tauri asset 协议加载缓存图片，避免远程 Emby 图片被应用 CSP 拦截。
    const imagePath = await invoke<string>('cache_emby_image', {
      serverUrl: normalizedServerUrl(),
      itemId: item.Id,
      accessToken: session.accessToken,
      imageType,
      imageIndex: 0,
      maxWidth: 1280,
    });
    if (version === playLoadVersion) {
      posterUrl.value = convertFileSrc(imagePath);
    }
  } catch {
    // 海报加载失败不影响视频播放。
  }
};

const buildBifPreviewUrl = () => {
  const item = playbackItem.value;
  const session = authSession.value;
  if (!item || !session) return '';

  // Emby 开启视频预览图生成后会暴露 Roku BIF 文件，Width 控制预览图宽度以减少传输和解码压力。
  const url = new URL(`${normalizedServerUrl()}/emby/Videos/${encodeURIComponent(item.Id)}/index.bif`);
  url.searchParams.set('api_key', session.accessToken);
  url.searchParams.set('Width', '320');
  return url.toString();
};

const parseBifPreview = (buffer: ArrayBuffer): BifPreviewData => {
  const headerLength = 64;
  const indexEntryLength = 8;
  if (buffer.byteLength < headerLength + indexEntryLength * 2) {
    throw new Error('BIF 预览文件过小');
  }

  const bytes = new Uint8Array(buffer);
  if (bytes[1] !== 0x42 || bytes[2] !== 0x49 || bytes[3] !== 0x46) {
    throw new Error('BIF 预览文件头不正确');
  }

  const view = new DataView(buffer);
  const declaredFrameCount = view.getUint32(12, true);
  const timestampMultiplier = view.getUint32(16, true) || 1000;
  const maxFrameCount = Math.max(0, Math.floor((buffer.byteLength - headerLength) / indexEntryLength) - 1);
  const frameCount = Math.min(declaredFrameCount, maxFrameCount);
  const frames: BifPreviewFrame[] = [];

  for (let index = 0; index < frameCount; index += 1) {
    const entryOffset = headerLength + index * indexEntryLength;
    const nextEntryOffset = entryOffset + indexEntryLength;
    const timestamp = view.getUint32(entryOffset, true);
    const offset = view.getUint32(entryOffset + 4, true);
    const nextOffset = view.getUint32(nextEntryOffset + 4, true);

    if (timestamp === 0xffffffff || offset >= nextOffset || nextOffset > buffer.byteLength) {
      continue;
    }
    frames.push({
      timestampMs: timestamp * timestampMultiplier,
      offset,
      nextOffset,
    });
  }

  if (frames.length === 0) {
    throw new Error('BIF 预览文件没有可用帧');
  }

  return { buffer, frames };
};

const loadBifPreview = async (signal: AbortSignal) => {
  const previewUrl = buildBifPreviewUrl();
  const accessToken = authSession.value?.accessToken;
  if (!previewUrl || !accessToken) return null;

  const response = await fetch(previewUrl, {
    signal,
    headers: {
      // 部分 Emby 部署更依赖请求头 token，query token 之外额外携带一次以提高兼容性。
      'X-Emby-Token': accessToken,
    },
  });
  if (!response.ok) {
    throw new Error(`BIF 预览加载失败：${response.status}`);
  }
  return parseBifPreview(await response.arrayBuffer());
};

const findBifFrameIndex = (frames: BifPreviewFrame[], targetMs: number) => {
  let low = 0;
  let high = frames.length - 1;
  let result = 0;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (frames[middle].timestampMs <= targetMs) {
      result = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return result;
};

const createBifFrameUrl = (previewData: BifPreviewData, frameIndex: number) => {
  const frame = previewData.frames[frameIndex];
  if (!frame) return '';

  const imageBuffer = previewData.buffer.slice(frame.offset, frame.nextOffset);
  return URL.createObjectURL(new Blob([imageBuffer], { type: 'image/jpeg' }));
};

const clearProgressPreview = () => {
  progressPreviewAbortController?.abort();
  progressPreviewAbortController = null;
  progressPreviewCleanup?.();
  progressPreviewCleanup = null;
};

const destroyPlayer = () => {
  clearProgressPreview();
  hlsPlayer?.destroy();
  hlsPlayer = null;
  artPlayer?.destroy();
  artPlayer = null;
};

const showPlaybackError = () => {
  if (playbackErrorShown) return;

  playbackErrorShown = true;
  ElMessage.error('视频播放失败，请检查 Emby 转码设置或网络连接');
};

const buildPlaybackUrl = () => {
  const item = playbackItem.value;
  const session = authSession.value;
  if (!item || !session) return '';

  // 使用 Emby HLS 转码统一输出 H.264/AAC，兼容 WebView2 无法直接播放的 MKV、HEVC 等媒体。
  const url = new URL(`${normalizedServerUrl()}/emby/Videos/${encodeURIComponent(item.Id)}/master.m3u8`);
  url.searchParams.set('api_key', session.accessToken);
  url.searchParams.set('DeviceId', 'sandwich-littletool-tauri');
  url.searchParams.set('UserId', session.userId);
  url.searchParams.set('PlaySessionId', playSessionId);
  url.searchParams.set('VideoCodec', 'h264');
  url.searchParams.set('AudioCodec', 'aac');
  url.searchParams.set('SegmentContainer', 'ts');
  url.searchParams.set('TranscodingMaxAudioChannels', '2');
  if (activeMediaSource()?.Id) {
    url.searchParams.set('MediaSourceId', activeMediaSource()?.Id || '');
  }
  return url.toString();
};

const initializePlayer = () => {
  const container = playerContainerRef.value;
  const playbackUrl = buildPlaybackUrl();
  if (!container || !playbackUrl) return;

  ensureArtplayerStyles();
  destroyPlayer();
  playbackErrorShown = false;
  artPlayer = new Artplayer({
    container,
    url: playbackUrl,
    type: 'm3u8',
    poster: posterUrl.value,
    theme: '#e50914',
    autoplay: true,
    pip: true,
    playbackRate: true,
    setting: true,
    fullscreen: true,
    fullscreenWeb: true,
    hotkey: true,
    mutex: true,
    moreVideoAttr: {
      playsInline: true,
    },
    customType: {
      m3u8(video, url) {
        if (Hls.isSupported()) {
          hlsPlayer = new Hls({ enableWorker: false });
          hlsPlayer.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal) showPlaybackError();
          });
          hlsPlayer.loadSource(url);
          hlsPlayer.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = url;
        } else {
          showPlaybackError();
        }
      },
    },
  });
  artPlayer.on('video:error', showPlaybackError);
  artPlayer.once('video:loadedmetadata', () => {
    if (resumePositionApplied || !artPlayer) return;

    // 元数据就绪后再设置 currentTime，确保 HLS 能准确跳到服务器保存的断点。
    const resumeSeconds = resumePositionTicks / TICKS_PER_SECOND;
    const maxPosition = artPlayer.duration > 1 ? artPlayer.duration - 1 : resumeSeconds;
    artPlayer.currentTime = Math.min(resumeSeconds, maxPosition);
    resumePositionApplied = true;
  });
  artPlayer.on('video:playing', () => {
    if (!artPlayer) return;
    if (!playbackStarted) {
      startPlaybackReporting(artPlayer);
    } else if (playbackPaused) {
      playbackPaused = false;
      reportPlaybackProgress('Unpause', true);
    }
  });
  artPlayer.on('video:timeupdate', () => reportPlaybackProgress('TimeUpdate'));
  artPlayer.on('video:pause', () => {
    if (!playbackStarted || playbackStopped) return;
    playbackPaused = true;
    reportPlaybackProgress('Pause', true);
  });
  artPlayer.on('video:seeked', () => reportPlaybackProgress('TimeUpdate', true));
  artPlayer.on('video:ended', () => stopPlaybackReporting(true));
  installProgressPreview(artPlayer);
};

const formatPreviewTime = (seconds: number) => {
  // 进度条预览使用播放器常见的 HH:mm:ss / mm:ss 格式，和 Artplayer 默认时间提示保持接近。
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainSeconds = safeSeconds % 60;
  const segments = hours > 0 ? [hours, minutes, remainSeconds] : [minutes, remainSeconds];
  return segments.map((segment) => String(segment).padStart(2, '0')).join(':');
};

const installProgressPreview = (player: Artplayer, retryCount = 0) => {
  const playerElement = playerContainerRef.value?.querySelector<HTMLElement>('.art-video-player');
  const progressElement = playerElement?.querySelector<HTMLElement>('.art-progress');
  if (!playerElement || !progressElement) {
    // Artplayer 控件 DOM 如果稍晚生成，短暂重试挂载，避免初始化时机导致预览功能失效。
    if (retryCount < 6 && artPlayer === player) {
      window.setTimeout(() => installProgressPreview(player, retryCount + 1), 50);
    }
    return;
  }

  const abortController = new AbortController();
  const frameUrlMap = new Map<number, string>();
  let disposed = false;
  let previewData: BifPreviewData | null = null;
  let activeFrameIndex = -1;

  const previewElement = document.createElement('div');
  previewElement.className = 'emby-progress-preview';
  previewElement.setAttribute('aria-hidden', 'true');

  const previewImage = document.createElement('img');
  previewImage.alt = '';
  previewElement.appendChild(previewImage);

  const previewTime = document.createElement('span');
  previewElement.appendChild(previewTime);
  playerElement.appendChild(previewElement);

  progressPreviewAbortController = abortController;

  // BIF 下载失败时静默降级，只是不显示预览，不影响播放器本身。
  void loadBifPreview(abortController.signal)
    .then((data) => {
      if (!disposed) {
        previewData = data;
      }
    })
    .catch(() => {
      if (!disposed) {
        previewData = null;
      }
    });

  const hidePreview = () => {
    previewElement.classList.remove('visible');
  };

  const getPreviewDurationSeconds = () => {
    if (Number.isFinite(player.duration) && player.duration > 0) return player.duration;
    const ticks = playbackItem.value?.RunTimeTicks || activeMediaSource()?.RunTimeTicks || 0;
    return ticks > 0 ? ticks / 10000000 : 0;
  };

  const movePreview = (event: MouseEvent) => {
    if (!previewData) return;

    const duration = getPreviewDurationSeconds();
    if (!duration) return;

    const progressRect = progressElement.getBoundingClientRect();
    if (!progressRect.width) return;

    const playerRect = playerElement.getBoundingClientRect();
    const percentage = Math.min(Math.max((event.clientX - progressRect.left) / progressRect.width, 0), 1);
    const targetSeconds = duration * percentage;
    const frameIndex = findBifFrameIndex(previewData.frames, targetSeconds * 1000);

    if (frameIndex !== activeFrameIndex) {
      activeFrameIndex = frameIndex;
      if (!frameUrlMap.has(frameIndex)) {
        frameUrlMap.set(frameIndex, createBifFrameUrl(previewData, frameIndex));
      }
      previewImage.src = frameUrlMap.get(frameIndex) || '';
    }

    // 兜底宽度和桌面端 CSS 宽度保持一致，避免首次定位时贴边计算偏小。
    const previewWidth = previewElement.offsetWidth || 300;
    const maxLeft = Math.max(8, playerRect.width - previewWidth - 8);
    const left = Math.min(Math.max(event.clientX - playerRect.left - previewWidth / 2, 8), maxLeft);
    previewTime.textContent = formatPreviewTime(targetSeconds);
    previewElement.style.left = `${left}px`;
    previewElement.classList.add('visible');
  };

  progressElement.addEventListener('mousemove', movePreview);
  progressElement.addEventListener('mouseleave', hidePreview);

  progressPreviewCleanup = () => {
    disposed = true;
    progressElement.removeEventListener('mousemove', movePreview);
    progressElement.removeEventListener('mouseleave', hidePreview);
    frameUrlMap.forEach((url) => URL.revokeObjectURL(url));
    frameUrlMap.clear();
    previewElement.remove();
  };
};

const getErrorText = (error: unknown) => {
  if (error instanceof Error) return error.message;
  return String(error || '未知错误');
};

// 对外暴露媒体 ID 和可选起播位置；鉴权和播放元数据仍由播放器内部恢复和查询。
const play = async (itemId: string, startPositionTicks?: number) => {
  const targetItemId = itemId.trim();
  if (!targetItemId) {
    ElMessage.warning('缺少要播放的媒体 ID');
    return;
  }

  const savedSession = readSavedEmbySession();
  if (!savedSession) {
    ElMessage.warning('Emby 登录状态已失效，请重新登录');
    return;
  }

  const currentVersion = playLoadVersion + 1;
  playLoadVersion = currentVersion;
  const serverUrl = normalizeEmbyServerUrl(savedSession.serverUrl).replace(/\/emby$/i, '');
  // 防止异常章节数据把播放器定位到无效的负数或非有限值。
  const requestedStartTicks = Number.isFinite(startPositionTicks)
    ? Math.max(0, Math.round(startPositionTicks || 0))
    : undefined;
  posterUrl.value = '';

  try {
    const item = await invoke<EmbyPlaybackItem>('emby_get_item_detail', {
      serverUrl,
      userId: savedSession.userId,
      itemId: targetItemId,
      accessToken: savedSession.accessToken,
    });
    if (currentVersion !== playLoadVersion) return;

    if (!item.MediaSources?.length) {
      ElMessage.warning('当前条目没有可播放的媒体源');
      return;
    }

    if (item.UserData?.Played) {
      const userData = await markItemUnplayed(item.Id, serverUrl, savedSession);
      if (currentVersion !== playLoadVersion) return;
      item.UserData = { ...item.UserData, ...userData };
    }

    stopPlaybackReporting();
    destroyPlayer();
    authSession.value = savedSession;
    playbackItem.value = item;
    resetPlaybackTracking(item, requestedStartTicks);
    await loadPosterUrl(item, savedSession, currentVersion);
    if (currentVersion !== playLoadVersion) return;

    if (playerVisible.value) {
      await nextTick();
      initializePlayer();
      return;
    }
    playerVisible.value = true;
    await nextTick();
  } catch (error) {
    if (currentVersion === playLoadVersion) {
      ElMessage.error(`播放器加载失败：${getErrorText(error)}`);
    }
  }
};

const close = () => {
  playLoadVersion += 1;
  const wasVisible = playerVisible.value;
  stopPlaybackReporting();
  playerVisible.value = false;
  if (!wasVisible) {
    destroyPlayer();
    playbackItem.value = null;
    authSession.value = null;
    posterUrl.value = '';
  }
};

const handleClosed = () => {
  playLoadVersion += 1;
  stopPlaybackReporting();
  destroyPlayer();
  playbackItem.value = null;
  authSession.value = null;
  posterUrl.value = '';
};

defineExpose({ play, close });

onBeforeUnmount(() => {
  playLoadVersion += 1;
  stopPlaybackReporting();
  destroyPlayer();
});
</script>

<template>
  <el-dialog
    v-model="playerVisible"
    class="emby-player-dialog"
    :title="playbackItem?.Name || '视频播放'"
    width="min(1120px, calc(100vw - 32px))"
    align-center
    destroy-on-close
    @opened="initializePlayer"
    @closed="handleClosed"
  >
    <div ref="playerContainerRef" class="emby-player" role="region" aria-label="视频播放器"></div>
  </el-dialog>
</template>

<style scoped>
:global(.emby-player-dialog) {
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: #0c0d0f;
}

:global(.emby-player-dialog .el-dialog__header) {
  margin: 0;
  padding: 14px 52px 14px 18px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

:global(.emby-player-dialog .el-dialog__title),
:global(.emby-player-dialog .el-dialog__close) {
  color: #f5f7fa;
}

:global(.emby-player-dialog .el-dialog__body) {
  padding: 0;
}

.emby-player {
  width: 100%;
  aspect-ratio: 16 / 9;
  max-height: calc(100vh - 126px);
  background: #000;
}

/* 播放器预览层由脚本动态插入 Artplayer 根节点，因此使用全局选择器覆盖 scoped 样式。 */
:global(.art-video-player .emby-progress-preview) {
  position: absolute;
  /* 预览图上移，给底部进度时间提示留出可读空间。 */
  bottom: 96px;
  z-index: 95;
  width: 300px;
  overflow: hidden;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(0, 0, 0, 0.88);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.46);
  opacity: 0;
  pointer-events: none;
  transform: translateY(8px);
  transition: opacity 0.16s ease, transform 0.16s ease;
}

:global(.art-video-player .emby-progress-preview.visible) {
  opacity: 1;
  transform: translateY(0);
}

:global(.art-video-player .emby-progress-preview img) {
  width: 100%;
  aspect-ratio: 16 / 9;
  display: block;
  object-fit: cover;
  background: #111;
}

:global(.art-video-player .emby-progress-preview span) {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  min-height: 48px;
  padding: 0 8px 10px;
  color: #fff;
  font-size: 16px;
  line-height: 1.2;
  font-weight: 500;
  text-align: center;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
  background: linear-gradient(180deg, transparent 0%, rgba(0, 0, 0, 0.58) 100%);
}

@media (max-width: 720px) {
  :global(.art-video-player .emby-progress-preview) {
    /* 小屏幕同步上移并略放大，避免遮挡底部时间文字。 */
    bottom: 82px;
    width: 260px;
  }
}
</style>
