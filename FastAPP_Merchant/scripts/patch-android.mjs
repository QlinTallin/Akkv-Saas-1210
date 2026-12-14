// 安卓打包前补丁：镜像源、超时、ABI、SDK 路径
// 在 FastAPP_Merchant 目录（或构建副本）下运行：node scripts/patch-android.mjs
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const android = path.join(root, 'android')
if (!fs.existsSync(android)) {
  console.error('找不到 android 目录，先运行 npx expo prebuild -p android --clean')
  process.exit(1)
}
const read = (p) => fs.readFileSync(p, 'utf8')
const write = (p, t) => fs.writeFileSync(p, t)

// 1) Gradle wrapper 走腾讯镜像
const wrapper = path.join(android, 'gradle/wrapper/gradle-wrapper.properties')
write(wrapper, read(wrapper).replace(/https\\?:\/\/services\.gradle\.org\/distributions\//g, 'https\\://mirrors.cloud.tencent.com/gradle/'))

// 2) Maven 走阿里云镜像
const aliyun = `    maven { url 'https://maven.aliyun.com/repository/google' }
    maven { url 'https://maven.aliyun.com/repository/central' }
    maven { url 'https://maven.aliyun.com/repository/public' }`
const buildGradle = path.join(android, 'build.gradle')
let bg = read(buildGradle)
bg = bg.replace(/(repositories \{\n)(?!\s*maven \{ url 'https:\/\/maven\.aliyun)/g, `$1${aliyun}\n`)
write(buildGradle, bg)
const settingsGradle = path.join(android, 'settings.gradle')
let sg = read(settingsGradle)
if (!sg.includes('maven.aliyun.com/repository/google')) {
  sg = sg.replace(/pluginManagement \{\n/, `pluginManagement {\n  repositories {\n    maven { url 'https://maven.aliyun.com/repository/gradle-plugin' }\n    maven { url 'https://maven.aliyun.com/repository/google' }\n    maven { url 'https://maven.aliyun.com/repository/central' }\n  }\n`)
  write(settingsGradle, sg)
}

// 3) gradle.properties 超时与架构（默认 arm64-v8a，可用 APK_ARCHS 改，如 arm64-v8a,armeabi-v7a）
const gp = path.join(android, 'gradle.properties')
let props = read(gp)
const arch = process.env.APK_ARCHS || 'arm64-v8a'
if (/^reactNativeArchitectures=.*$/m.test(props)) props = props.replace(/^reactNativeArchitectures=.*$/m, `reactNativeArchitectures=${arch}`)
else props += `\nreactNativeArchitectures=${arch}\n`
if (!props.includes('org.gradle.internal.http.connectionTimeout')) {
  props += '\nsystemProp.org.gradle.internal.http.socketTimeout=180000\nsystemProp.org.gradle.internal.http.connectionTimeout=120000\n'
}
write(gp, props)

// 4) local.properties SDK 路径
const sdk = process.env.ANDROID_HOME || 'D:\\Android\\Sdk'
write(path.join(android, 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '\\\\')}\n`)
console.log('[patch] android 配置已补丁（镜像 / 超时 / ABI / SDK）')
