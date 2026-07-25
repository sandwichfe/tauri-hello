<script setup lang="ts">
import { ref } from 'vue';
import { invoke } from '@tauri-apps/api/core';
import { ElMessage } from 'element-plus';
import { useRoute, useRouter } from 'vue-router';
import {
  clearSavedEmbyLogin,
  defaultEmbyServerUrl,
  normalizeEmbyServerUrl,
  readSavedEmbyLogin,
  saveEmbyLoginPreference,
  saveEmbySession,
} from '../../../utils/embyAuth';

// Emby 登录接口返回结构，只声明登录页当前需要使用的字段。
interface EmbyAuthResponse {
  AccessToken?: string;
  User?: {
    Id?: string;
    Name?: string;
  };
}

const route = useRoute();
const router = useRouter();

const serverUrl = ref(defaultEmbyServerUrl);
const username = ref('');
const password = ref('');
const rememberPassword = ref(false);
const loginLoading = ref(false);
const errorMessage = ref('');

// 登录页只负责读取账号回填信息，token 会话由媒体页单独判断是否存在。
const restoreSavedLogin = () => {
  const savedLogin = readSavedEmbyLogin();
  if (!savedLogin) return;

  serverUrl.value = savedLogin.serverUrl || serverUrl.value;
  username.value = savedLogin.username || '';
  password.value = savedLogin.password || '';
  rememberPassword.value = Boolean(savedLogin.rememberPassword);
};

const getErrorText = (error: unknown) => {
  if (error instanceof Error) return error.message;
  return String(error || '未知错误');
};

const getRedirectPath = () => {
  const redirect = route.query.redirect;
  const redirectPath = Array.isArray(redirect) ? redirect[0] : redirect;

  // 只允许回到 Emby 内部页面，避免登录完成后跳到无关路由。
  if (redirectPath && redirectPath.startsWith('/emby') && !redirectPath.startsWith('/emby/login')) {
    return redirectPath;
  }

  return '/emby';
};

const handleRememberPasswordChange = (checked: string | number | boolean) => {
  if (!checked) {
    clearSavedEmbyLogin();
  }
};

const handleLogin = async () => {
  if (!serverUrl.value.trim() || !username.value.trim() || !password.value) {
    ElMessage.warning('请填写 Emby 地址、用户名和密码');
    return;
  }

  loginLoading.value = true;
  errorMessage.value = '';
  try {
    const normalizedServerUrl = normalizeEmbyServerUrl(serverUrl.value);
    const result = await invoke<EmbyAuthResponse>('emby_authenticate', {
      serverUrl: normalizedServerUrl,
      username: username.value.trim(),
      password: password.value,
    });

    if (!result.AccessToken || !result.User?.Id) {
      throw new Error('Emby 登录响应缺少用户或 Token 信息');
    }

    try {
      // Emby 登录成功会返回 AccessToken，保存后媒体页刷新也能直接恢复会话。
      saveEmbySession({
        serverUrl: normalizedServerUrl,
        userId: result.User.Id,
        accessToken: result.AccessToken,
        currentUserName: result.User.Name || username.value.trim(),
      });
    } catch {
      throw new Error('Emby Token 保存失败，请检查本机存储权限');
    }

    try {
      // 记住密码只是下次登录回填；保存失败不影响当前 token 会话进入媒体页。
      saveEmbyLoginPreference({
        serverUrl: normalizedServerUrl,
        username: username.value.trim(),
        password: password.value,
        rememberPassword: rememberPassword.value,
      });
    } catch {
      ElMessage.warning('记住密码保存失败，请检查本机存储权限');
    }

    if (!rememberPassword.value) {
      password.value = '';
    }

    ElMessage.success('Emby 登录成功');
    await router.replace(getRedirectPath());
  } catch (error) {
    errorMessage.value = getErrorText(error);
    ElMessage.error(errorMessage.value);
  } finally {
    loginLoading.value = false;
  }
};

restoreSavedLogin();
</script>

<template>
  <main class="emby-login-page">
    <!-- 背景光束仅用于强化页面层次，不承载交互内容。 -->
    <div class="login-backdrop" aria-hidden="true"></div>
    <section class="login-panel" aria-label="Emby 登录">
      <div class="login-form">
        <div class="field-group">
          <label class="field-label" for="emby-server-url">服务器地址</label>
          <el-input
            id="emby-server-url"
            v-model="serverUrl"
            class="login-input"
            placeholder="http://localhost:8096"
            :disabled="loginLoading"
          />
        </div>
        <div class="field-group">
          <label class="field-label" for="emby-username">用户名</label>
          <el-input
            id="emby-username"
            v-model="username"
            class="login-input"
            placeholder="输入用户名"
            :disabled="loginLoading"
          />
        </div>
        <div class="field-group">
          <label class="field-label" for="emby-password">密码</label>
          <el-input
            id="emby-password"
            v-model="password"
            class="login-input"
            placeholder="输入密码"
            type="password"
            show-password
            :disabled="loginLoading"
            @keyup.enter="handleLogin"
          />
        </div>
        <el-checkbox
          v-model="rememberPassword"
          class="remember-password"
          :disabled="loginLoading"
          @change="handleRememberPasswordChange"
        >
          记住密码
        </el-checkbox>
        <el-button
          class="login-button"
          type="primary"
          :loading="loginLoading"
          :disabled="loginLoading"
          @click="handleLogin"
        >
          登录
        </el-button>
      </div>
      <p v-if="errorMessage" class="error-text" role="alert" aria-live="assertive">{{ errorMessage }}</p>
    </section>
  </main>
</template>

<style scoped>
.emby-login-page {
  position: relative;
  min-height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  padding: 32px 24px;
  box-sizing: border-box;
  color: #24342a;
  background:
    linear-gradient(135deg, rgba(160, 216, 119, 0.28), transparent 42%),
    linear-gradient(315deg, rgba(236, 204, 132, 0.16), transparent 46%),
    #f4f8f5;
}

/* 使用网格与定向光束营造媒体空间感，避免背景元素干扰登录操作。 */
.emby-login-page::before,
.emby-login-page::after {
  position: absolute;
  content: '';
  pointer-events: none;
}

.emby-login-page::before {
  inset: 0;
  opacity: 0.62;
  background-image:
    linear-gradient(rgba(68, 98, 75, 0.055) 1px, transparent 1px),
    linear-gradient(90deg, rgba(68, 98, 75, 0.055) 1px, transparent 1px);
  background-size: 36px 36px;
  mask-image: linear-gradient(to bottom, black, transparent 85%);
}

.emby-login-page::after {
  width: min(66vw, 780px);
  height: 150%;
  top: -48%;
  right: -12%;
  opacity: 0.42;
  background: linear-gradient(90deg, transparent, #c5eaa6, transparent);
  filter: blur(18px);
  transform: rotate(28deg);
  animation: backdrop-sweep 14s ease-in-out infinite alternate;
}

.login-backdrop {
  position: absolute;
  width: min(72vw, 860px);
  height: min(72vw, 860px);
  top: 50%;
  left: 50%;
  border: 1px solid rgba(111, 166, 75, 0.16);
  transform: translate(-50%, -50%) rotate(45deg);
  box-shadow: inset 0 0 100px rgba(121, 191, 77, 0.09);
  animation: backdrop-breathe 8s ease-in-out infinite alternate;
}

.login-panel {
  position: relative;
  z-index: 1;
  width: min(420px, 100%);
  padding: 34px;
  border: 1px solid rgba(111, 142, 119, 0.22);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.92);
  box-shadow:
    0 28px 70px rgba(48, 78, 57, 0.14),
    inset 0 1px 0 rgba(255, 255, 255, 0.9);
  backdrop-filter: blur(16px);
  animation: panel-arrive 480ms cubic-bezier(0.2, 0.75, 0.3, 1) both;
}

.login-panel::before {
  position: absolute;
  top: -1px;
  left: 28px;
  width: 88px;
  height: 2px;
  content: '';
  background: #8acb55;
  box-shadow: 0 0 16px rgba(138, 203, 85, 0.55);
}

.brand-row {
  display: flex;
  align-items: center;
  gap: 9px;
  color: #203128;
}

.brand-mark {
  position: relative;
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  overflow: hidden;
  border: 1px solid #6ca63f;
  border-radius: 50%;
  background: #78b949;
  box-shadow: 0 8px 18px rgba(120, 185, 73, 0.24);
}

.brand-mark span {
  width: 0;
  height: 0;
  margin-left: 3px;
  border-top: 6px solid transparent;
  border-bottom: 6px solid transparent;
  border-left: 9px solid #ffffff;
}

.brand-name {
  font-size: 16px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0;
}

.login-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-top: 0;
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.field-label {
  color: #34483a;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
}

.login-input :deep(.el-input__wrapper) {
  min-height: 44px;
  padding: 1px 13px;
  border: 1px solid #d8e3da;
  border-radius: 6px;
  background: #f9fbf9;
  box-shadow: none;
  transition: border-color 200ms ease, background-color 200ms ease, box-shadow 200ms ease;
}

.login-input :deep(.el-input__wrapper:hover) {
  border-color: #aacb91;
  background: #ffffff;
}

.login-input :deep(.el-input__wrapper.is-focus) {
  border-color: #8acb55;
  background: #ffffff;
  box-shadow: 0 0 0 3px rgba(138, 203, 85, 0.16);
}

.login-input :deep(.el-input__inner) {
  color: #223128;
  font-size: 14px;
}

.login-input :deep(.el-input__inner::placeholder) {
  color: #7b897f;
}

.remember-password {
  margin-top: 2px;
}

.remember-password :deep(.el-checkbox__label) {
  color: #526158;
  font-size: 13px;
}

.remember-password :deep(.el-checkbox__input.is-checked .el-checkbox__inner) {
  border-color: #7fbe4e;
  background-color: #7fbe4e;
}

.remember-password :deep(.el-checkbox__input.is-focus .el-checkbox__inner) {
  border-color: #9bd66d;
  box-shadow: 0 0 0 3px rgba(138, 203, 85, 0.16);
}

.login-button {
  width: 100%;
  min-height: 46px;
  margin-top: 4px;
  border: 1px solid #8acb55;
  border-radius: 6px;
  background: #7fbe4e;
  box-shadow: 0 10px 20px rgba(91, 151, 52, 0.22);
  color: #112014;
  font-size: 14px;
  font-weight: 700;
  transition: background-color 200ms ease, border-color 200ms ease, box-shadow 200ms ease, transform 200ms ease;
}

.login-button:hover:not(.is-disabled),
.login-button:focus-visible:not(.is-disabled) {
  border-color: #a3d676;
  background: #98cf67;
  box-shadow: 0 12px 24px rgba(91, 151, 52, 0.3);
  transform: translateY(-1px);
}

.login-button:focus-visible {
  outline: 2px solid #d6f0bd;
  outline-offset: 3px;
}

.login-button.is-disabled {
  opacity: 0.62;
}

.error-text {
  margin: 18px 0 0;
  padding: 9px 11px;
  border: 1px solid rgba(255, 139, 139, 0.35);
  border-radius: 5px;
  background: #fff5f5;
  font-size: 13px;
  color: #b42323;
  line-height: 1.5;
}

@keyframes panel-arrive {
  from {
    opacity: 0;
    transform: translateY(12px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes backdrop-sweep {
  from {
    transform: rotate(28deg) translateX(-7%);
  }

  to {
    transform: rotate(28deg) translateX(9%);
  }
}

@keyframes backdrop-breathe {
  from {
    opacity: 0.52;
  }

  to {
    opacity: 0.88;
  }
}

@media (max-width: 480px) {
  .emby-login-page {
    align-items: flex-start;
    padding: 24px 16px;
  }

  .login-panel {
    padding: 28px 22px;
  }

}

/* 用户选择减少动态效果时，保留界面层次但停止非必要动画。 */
@media (prefers-reduced-motion: reduce) {
  .emby-login-page::after,
  .login-backdrop,
  .login-panel {
    animation: none;
  }

  .login-input :deep(.el-input__wrapper),
  .login-button {
    transition: none;
  }
}
</style>
