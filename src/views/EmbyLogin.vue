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
} from '../utils/embyAuth';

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
  <div class="emby-login-page">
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
</template>

<style scoped>
.emby-login-page {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  box-sizing: border-box;
  color: #1f2937;
  background: #fff;
}

.login-panel {
  width: min(420px, 100%);
  padding: 22px;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 4px 18px rgba(31, 41, 55, 0.08);
}

.login-panel h2 {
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
</style>
