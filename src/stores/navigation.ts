import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { SETTINGS_NAV_PATH, defaultNavItems, type AppNavItem } from '../config/navItems';

interface NavPreference {
  path: string;
  visible: boolean;
}

const NAV_COOKIE_NAME = 'app_nav_preferences';
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

const getDefaultPreferences = (): NavPreference[] =>
  defaultNavItems.map((item) => ({
    path: item.path,
    visible: true
  }));

const getCookieValue = (name: string) => {
  if (typeof document === 'undefined') {
    return '';
  }

  const cookie = document.cookie
    .split('; ')
    .find((item) => item.startsWith(`${name}=`));

  return cookie ? cookie.slice(name.length + 1) : '';
};

const readCookiePreferences = (): NavPreference[] => {
  const cookieValue = getCookieValue(NAV_COOKIE_NAME);

  if (!cookieValue) {
    return getDefaultPreferences();
  }

  try {
    const parsedValue = JSON.parse(decodeURIComponent(cookieValue));

    if (!Array.isArray(parsedValue)) {
      return getDefaultPreferences();
    }

    return parsedValue
      .filter((item) => item && typeof item.path === 'string')
      .map((item) => ({
        path: item.path,
        visible: Boolean(item.visible)
      }));
  } catch (error) {
    console.warn('菜单配置 cookie 解析失败，已使用默认菜单配置。', error);
    return getDefaultPreferences();
  }
};

const normalizePreferences = (preferences: NavPreference[]) => {
  const defaultPathSet = new Set(defaultNavItems.map((item) => item.path));
  const savedPathSet = new Set<string>();
  const normalizedPreferences: NavPreference[] = [];

  // 合并 cookie 中的顺序，同时过滤已经不存在的菜单路径。
  preferences.forEach((item) => {
    if (!defaultPathSet.has(item.path) || savedPathSet.has(item.path)) {
      return;
    }

    savedPathSet.add(item.path);
    normalizedPreferences.push({
      path: item.path,
      visible: item.path === SETTINGS_NAV_PATH ? true : item.visible
    });
  });

  // 新增菜单默认追加到末尾，避免旧 cookie 导致新入口不可见。
  defaultNavItems.forEach((item) => {
    if (savedPathSet.has(item.path)) {
      return;
    }

    normalizedPreferences.push({
      path: item.path,
      visible: true
    });
  });

  return normalizedPreferences;
};

const isNavItem = (item: AppNavItem | undefined): item is AppNavItem => Boolean(item);

export const useNavigationStore = defineStore('navigation', () => {
  const preferences = ref<NavPreference[]>(normalizePreferences(readCookiePreferences()));

  const writeCookiePreferences = () => {
    if (typeof document === 'undefined') {
      return;
    }

    const value = encodeURIComponent(JSON.stringify(preferences.value));

    document.cookie = `${NAV_COOKIE_NAME}=${value}; max-age=${COOKIE_MAX_AGE_SECONDS}; path=/; SameSite=Lax`;
  };

  const orderedNavItems = computed(() =>
    preferences.value
      .map((preference) => defaultNavItems.find((item) => item.path === preference.path))
      .filter(isNavItem)
  );

  const isVisible = (path: string) => {
    const preference = preferences.value.find((item) => item.path === path);

    return path === SETTINGS_NAV_PATH || Boolean(preference?.visible);
  };

  const visibleNavItems = computed(() =>
    orderedNavItems.value.filter((item) => isVisible(item.path))
  );

  const setVisible = (path: string, visible: boolean) => {
    // 设置菜单是进入配置页的入口，所以只允许排序，不允许隐藏。
    if (path === SETTINGS_NAV_PATH) {
      return;
    }

    const preference = preferences.value.find((item) => item.path === path);

    if (!preference) {
      return;
    }

    preference.visible = visible;
    writeCookiePreferences();
  };

  const moveItem = (path: string, offset: number) => {
    const currentIndex = preferences.value.findIndex((item) => item.path === path);
    const targetIndex = currentIndex + offset;

    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= preferences.value.length) {
      return;
    }

    const nextPreferences = [...preferences.value];
    const [currentItem] = nextPreferences.splice(currentIndex, 1);
    nextPreferences.splice(targetIndex, 0, currentItem);
    preferences.value = nextPreferences;
    writeCookiePreferences();
  };

  const resetPreferences = () => {
    preferences.value = getDefaultPreferences();
    writeCookiePreferences();
  };

  return {
    orderedNavItems,
    visibleNavItems,
    isVisible,
    setVisible,
    moveItem,
    resetPreferences
  };
});
