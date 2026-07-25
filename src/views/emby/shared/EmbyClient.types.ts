// Emby 媒体库、媒体和人物条目共用基础图片字段。
export interface EmbyImageTags {
  Primary?: string;
  Art?: string;
  Banner?: string;
  Logo?: string;
  Thumb?: string;
  Disc?: string;
}

// 媒体列表只读取当前用户的收藏状态。
export interface EmbyUserData {
  IsFavorite?: boolean;
}

// 通用列表条目保留媒体或人物展示、筛选和详情跳转所需字段。
export interface EmbyItem {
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
  ImageTags?: EmbyImageTags;
  BackdropImageTags?: string[];
  ScreenshotImageTags?: string[];
  UserData?: EmbyUserData;
}

// Emby 列表命令统一返回 Items 和总数。
export interface EmbyListResponse {
  Items?: EmbyItem[];
  TotalRecordCount?: number;
}

// Emby 列表接口共享的认证参数。
export interface EmbyAuthRequest extends Record<string, unknown> {
  serverUrl: string;
  userId: string;
  accessToken: string;
}

// 通用 Items 列表查询参数与 Rust 命令保持同名，避免调用层重复拼装参数。
export interface EmbyLibraryItemsRequest extends EmbyAuthRequest {
  libraryId: string;
  favoriteOnly: boolean;
  startIndex: number;
  limit: number;
  itemType: string;
  itemFilters: string;
  videoType: string;
  searchTerm: string;
  productionYear?: number;
  sortBy: string;
  sortOrder: string;
}

// 收藏命令在认证参数之外携带媒体和目标状态。
export interface EmbyFavoriteRequest extends EmbyAuthRequest {
  itemId: string;
  isFavorite: boolean;
}

// 图片缓存命令按图片类型、序号和目标宽度生成本地资源。
export interface EmbyImageCacheRequest extends Record<string, unknown> {
  serverUrl: string;
  itemId: string;
  accessToken: string;
  imageType: string;
  imageIndex: number;
  maxWidth: number;
}

// 人物详情跳转只依赖基础人物信息。
export interface EmbyPerson {
  Id?: string;
  Name?: string;
  Role?: string;
  Type?: string;
}

// 下拉选项保持统一结构，便于模板和本地偏好校验复用。
export interface EmbyClientOption {
  label: string;
  value: string;
}

// 图片样式值同时用于页面状态和本地偏好。
export type EmbyImageStyle = 'poster' | 'backdrop';

// 排序偏好字段保持可选，以兼容旧版或不完整的本地数据。
export interface EmbySortPreference {
  sortBy?: string;
  sortOrder?: string;
}

// 页面保存的详情路由信息只包含标题和已缓存的海报地址。
export interface EmbyRoutePersonInfo {
  name: string;
  posterUrl: string;
}

// 播放器允许详情页传入章节起播位置，列表页不传时仍按服务端进度续播。
export interface EmbyPlayerExpose {
  play: (itemId: string, startPositionTicks?: number) => Promise<void>;
}

// 媒体列表滚动事件只向父组件上报分页判断需要的尺寸信息。
export interface EmbyMediaScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

// 媒体列表组件向父组件暴露滚动位置保存、恢复和首屏填充检查入口。
export interface EmbyMediaGridExpose {
  getScrollTop: () => number;
  setScrollTop: (scrollTop: number) => void;
  isViewportFilled: () => boolean;
}
