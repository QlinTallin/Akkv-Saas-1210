import { Redirect } from 'expo-router'

/** 与原版一致：未匹配路径回首页（首页再按登录态分流） */
export default function NotFound() {
  return <Redirect href="/" />
}
