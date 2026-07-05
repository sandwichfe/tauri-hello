export const defaultEmbyServerUrl = 'http://192.168.31.27:8096';

export const savedEmbyLoginKey = 'emby-client-login';
export const savedEmbySessionKey = 'emby-client-session';

export interface EmbySavedLogin {
  serverUrl?: string;
  username?: string;
  password?: string;
  rememberPassword?: boolean;
}

export interface EmbyAuthSession {
  serverUrl: string;
  userId: string;
  accessToken: string;
  currentUserName: string;
}

// 前端和 Rust 命令都使用去掉末尾斜杠后的地址，避免拼接接口路径时出现重复斜杠。
export const normalizeEmbyServerUrl = (serverUrl: string) => serverUrl.trim().replace(/\/+$/, '');

// 读取本机保存的账号回填信息；异常时清理损坏数据，避免登录页反复解析失败。
export const readSavedEmbyLogin = (): EmbySavedLogin | null => {
  try {
    const savedLogin = window.localStorage.getItem(savedEmbyLoginKey);
    if (!savedLogin) return null;

    return JSON.parse(savedLogin) as EmbySavedLogin;
  } catch {
    window.localStorage.removeItem(savedEmbyLoginKey);
    return null;
  }
};

// 只有用户勾选记住密码时才保存密码，未勾选时保留 token 会话但不保留明文密码。
export const saveEmbyLoginPreference = (login: Required<EmbySavedLogin>) => {
  if (!login.rememberPassword) {
    window.localStorage.removeItem(savedEmbyLoginKey);
    return;
  }

  window.localStorage.setItem(savedEmbyLoginKey, JSON.stringify(login));
};

export const clearSavedEmbyLogin = () => {
  window.localStorage.removeItem(savedEmbyLoginKey);
};

// token 是 Emby 后续接口需要的访问凭证，登录成功后独立保存，供媒体页刷新后直接恢复会话。
export const readSavedEmbySession = (): EmbyAuthSession | null => {
  try {
    const savedSession = window.localStorage.getItem(savedEmbySessionKey);
    if (!savedSession) return null;

    const parsedSession = JSON.parse(savedSession) as Partial<EmbyAuthSession>;
    if (!parsedSession.serverUrl || !parsedSession.userId || !parsedSession.accessToken) {
      window.localStorage.removeItem(savedEmbySessionKey);
      return null;
    }

    return {
      serverUrl: parsedSession.serverUrl,
      userId: parsedSession.userId,
      accessToken: parsedSession.accessToken,
      currentUserName: parsedSession.currentUserName || '',
    };
  } catch {
    window.localStorage.removeItem(savedEmbySessionKey);
    return null;
  }
};

export const saveEmbySession = (session: EmbyAuthSession) => {
  window.localStorage.setItem(savedEmbySessionKey, JSON.stringify(session));
};

export const clearSavedEmbySession = () => {
  window.localStorage.removeItem(savedEmbySessionKey);
};
