import { Redirect } from 'expo-router'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { useAuth } from '@/auth/AuthProvider'
import { c } from '@/theme/tokens'

/** 启动路由：登录了进工作台，没登录去登录页 */
export default function Index() {
  const { ready, user } = useAuth()
  if (!ready) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={c.primary} />
      </View>
    )
  }
  return <Redirect href={user ? '/(app)/workbench' : '/login'} />
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: c.bg },
})
