// 媒体详情页使用的 Emby 接口类型，字段名保持与服务端响应一致。
export interface EmbyImageTags {
  Primary?: string;
  Art?: string;
  Banner?: string;
  Logo?: string;
  Thumb?: string;
  Disc?: string;
}

export interface EmbyItem {
  Id: string;
  Name: string;
  Type?: string;
  ProductionYear?: number;
  CommunityRating?: number;
  RunTimeTicks?: number;
  OfficialRating?: string;
  PrimaryImageTag?: string;
  ImageTags?: EmbyImageTags;
  BackdropImageTags?: string[];
  ScreenshotImageTags?: string[];
}

export interface EmbyListResponse {
  Items?: EmbyItem[];
  TotalRecordCount?: number;
}

export interface EmbyPerson {
  Id?: string;
  Name?: string;
  Role?: string;
  Type?: string;
  PrimaryImageTag?: string;
  ImageTags?: Pick<EmbyImageTags, 'Primary'>;
}

export interface EmbyStudio {
  Id?: string;
  Name?: string;
}

export interface EmbyMediaStream {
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

export interface EmbyMediaSource {
  Id?: string;
  Path?: string;
  Container?: string;
  Size?: number;
  Bitrate?: number;
  RunTimeTicks?: number;
  MediaStreams?: EmbyMediaStream[];
}

export interface EmbyUserData {
  PlaybackPositionTicks?: number;
  PlayedPercentage?: number;
  Played?: boolean;
  IsFavorite?: boolean;
}

// 章节字段与 Swagger 的 ChapterInfo 保持一致，章节索引用于请求对应缩略图。
export interface EmbyChapter {
  StartPositionTicks?: number;
  Name?: string;
  ImageTag?: string;
  MarkerType?: string;
  ChapterIndex?: number;
}

export interface EmbyItemDetail extends EmbyItem {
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
  Chapters?: EmbyChapter[];
}

// 详情图片引用同时描述缓存键和 Emby 图片接口参数。
export interface DetailImageRef {
  key: string;
  type: string;
  index?: number;
  label: string;
}
