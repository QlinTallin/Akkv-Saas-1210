import { Tabs } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { c } from '@/theme/tokens'

function Dot({ color }: { color: string }) {
  return <View style={[styles.dot, { backgroundColor: color }]} />
}

export default function AppTabs() {
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: c.bg },
        headerShadowVisible: false,
        headerTitleStyle: { fontSize: 16, fontWeight: '700', color: c.ink },
        tabBarStyle: { backgroundColor: '#f2f4f8', borderTopColor: c.border, height: 58 },
        tabBarActiveTintColor: c.primary,
        tabBarInactiveTintColor: c.muted,
        tabBarLabelStyle: { fontSize: 11, marginBottom: 6 },
      }}
    >
      <Tabs.Screen
        name="workbench"
        options={{
          title: '工作台',
          tabBarIcon: ({ focused }) => <Dot color={focused ? c.primary : 'transparent'} />,
        }}
      />
      <Tabs.Screen
        name="orders"
        options={{
          title: '订单',
          tabBarIcon: ({ focused }) => <Dot color={focused ? c.primary : 'transparent'} />,
        }}
      />
      <Tabs.Screen
        name="schedule"
        options={{
          title: '排期',
          tabBarIcon: ({ focused }) => <Dot color={focused ? c.primary : 'transparent'} />,
        }}
      />
      <Tabs.Screen
        name="photos"
        options={{
          title: '客片',
          tabBarIcon: ({ focused }) => <Dot color={focused ? c.primary : 'transparent'} />,
        }}
      />
      <Tabs.Screen name="trip" options={{ href: null, title: '今日出行' }} />
      <Tabs.Screen
        name="me"
        options={{
          title: '我的',
          tabBarIcon: ({ focused }) => <Dot color={focused ? c.primary : 'transparent'} />,
        }}
      />
    </Tabs>
  )
}

const styles = StyleSheet.create({
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 4 },
})
