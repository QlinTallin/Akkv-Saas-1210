import AsyncStorage from '@react-native-async-storage/async-storage'
import * as SecureStore from 'expo-secure-store'

const KEY_TOKEN = 'fastapp.token'
const KEY_USER = 'fastapp.user'
const KEY_API = 'fastapp.apiBase'

export const DEFAULT_API_BASE = process.env.EXPO_PUBLIC_API_BASE ?? 'http://192.168.100.249:3000'

let apiBase = DEFAULT_API_BASE
let warnedSecure = false

/**
 * SecureStore 底层是 Android Keystore / iOS Keychain。
 * 极少数设备（系统密钥库损坏、非安全硬件模拟器等）会不可用或读写抛错，
 * 这时降级到 AsyncStorage 并在日志里留一条警告，保证 App 还能用。
 */
async function secureStoreReady(): Promise<boolean> {
  try {
    return await SecureStore.isAvailableAsync()
  } catch {
    return false
  }
}

function warnOnce(message: string, error?: unknown): void {
  if (warnedSecure) return
  warnedSecure = true
  console.warn(`[storage] ${message}`, error)
}

export function getApiBase(): string {
  return apiBase
}

export async function loadApiBase(): Promise<string> {
  const saved = await AsyncStorage.getItem(KEY_API)
  if (saved) apiBase = saved
  return apiBase
}

export async function saveApiBase(url: string): Promise<void> {
  apiBase = url.replace(/\/+$/, '')
  await AsyncStorage.setItem(KEY_API, apiBase)
}

/**
 * 读取登录 token：优先 SecureStore，读不到再看旧版 AsyncStorage 明文（升级用户）。
 * 永远不抛错——读不出来按「未登录」处理，由 AuthProvider 正常走到登录页。
 */
export async function getToken(): Promise<string | null> {
  if (await secureStoreReady()) {
    try {
      const token = await SecureStore.getItemAsync(KEY_TOKEN)
      if (token) return token
    } catch (error) {
      warnOnce('SecureStore 读取 token 失败，尝试回退 AsyncStorage', error)
    }
  }
  try {
    return await AsyncStorage.getItem(KEY_TOKEN)
  } catch (error) {
    warnOnce('读取本地登录态失败，按未登录处理', error)
    return null
  }
}

/**
 * 把升级前明文存进 AsyncStorage 的 token 迁移到 SecureStore 并删除明文。
 * 在 App 启动时、refresh 之前调用一次即可。
 */
export async function migrateLegacyToken(): Promise<void> {
  if (!(await secureStoreReady())) return
  try {
    const legacy = await AsyncStorage.getItem(KEY_TOKEN)
    if (!legacy) return
    await SecureStore.setItemAsync(KEY_TOKEN, legacy)
    await AsyncStorage.removeItem(KEY_TOKEN)
  } catch (error) {
    // 迁移失败不影响本次登录：getToken 仍能从 AsyncStorage 兜底读到
    warnOnce('迁移旧版明文 token 到 SecureStore 失败', error)
  }
}

export async function setSession(token: string, user: unknown): Promise<void> {
  await AsyncStorage.setItem(KEY_USER, JSON.stringify(user))
  if (await secureStoreReady()) {
    try {
      await SecureStore.setItemAsync(KEY_TOKEN, token)
      // 不再保留明文 token
      await AsyncStorage.removeItem(KEY_TOKEN)
      return
    } catch (error) {
      warnOnce('SecureStore 保存 token 失败，回退 AsyncStorage', error)
    }
  }
  await AsyncStorage.setItem(KEY_TOKEN, token)
}

export async function clearSession(): Promise<void> {
  if (await secureStoreReady()) {
    try {
      await SecureStore.deleteItemAsync(KEY_TOKEN)
    } catch (error) {
      warnOnce('SecureStore 清除 token 失败', error)
    }
  }
  await AsyncStorage.multiRemove([KEY_TOKEN, KEY_USER])
}

export async function getCachedUser<T>(): Promise<T | null> {
  const raw = await AsyncStorage.getItem(KEY_USER)
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}
