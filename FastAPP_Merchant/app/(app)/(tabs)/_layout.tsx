import type { ComponentType } from 'react'
import { Tabs } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { CalendarClock, Megaphone, User, Wrench } from 'lucide-react-native'
import { useAccent } from '@/theme/ThemeProvider'
import { c } from '@/theme/tokens'

/**
 * 与原版 4 个 Tab 一一对应：档期管理 / 营销管理 / 工作台 / 我的（默认进档期管理）。
 * 图标直接取 lucide-react-native，与原版 `归档/_extracted/.../(tabs)/_layout.tsx` 一致：
 *   schedule=CalendarClock / marketing=Megaphone / workbench=Wrench / profile=User
 */
type TabGlyph = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>

function tabIcon(Glyph: TabGlyph) {
  return ({ color }: { color: string }) => <Glyph size={22} color={color} strokeWidth={1.6} />
}

export default function TabsLayout() {
  const a = useAccent()
  const insets = useSafeAreaInsets()
  return (
    <Tabs
      initialRouteName="schedule"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: a.primary,
        tabBarInactiveTintColor: c.muted,
        tabBarStyle: {
          backgroundColor: c.card,
          borderTopColor: c.border,
          height: 58 + insets.bottom,
          paddingBottom: insets.bottom,
          paddingTop: 6,
        },
        tabBarLabelStyle: { fontSize: 11 },
        sceneStyle: { backgroundColor: c.bg },
      }}
    >
      <Tabs.Screen name="schedule" options={{ title: '档期管理', tabBarIcon: tabIcon(CalendarClock) }} />
      <Tabs.Screen name="marketing" options={{ title: '营销管理', tabBarIcon: tabIcon(Megaphone) }} />
      <Tabs.Screen name="workbench" options={{ title: '工作台', tabBarIcon: tabIcon(Wrench) }} />
      <Tabs.Screen name="profile" options={{ title: '我的', tabBarIcon: tabIcon(User) }} />
    </Tabs>
  )
}
