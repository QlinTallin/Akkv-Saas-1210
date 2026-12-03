import AsyncStorage from '@react-native-async-storage/async-storage'

const KEY_TOKEN = 'fastapp.token'
const KEY_USER = 'fastapp.user'
const KEY_API = 'fastapp.apiBase'

export const DEFAULT_API_BASE = process.env.EXPO_PUBLIC_API_BASE ?? 'http://192.168.100.249:3000'

let apiBase = DEFAULT_API_BASE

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

export async function getToken(): Promise<string | null> {
  return AsyncStorage.getItem(KEY_TOKEN)
}

export async function setSession(token: string, user: unknown): Promise<void> {
  await AsyncStorage.multiSet([
    [KEY_TOKEN, token],
    [KEY_USER, JSON.stringify(user)],
  ])
}

export async function clearSession(): Promise<void> {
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
