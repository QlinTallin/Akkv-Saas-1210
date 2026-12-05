# 后端镜像：pnpm 装依赖 → tsc 编译 → 运行时跑 dist
#
# 为什么把 devDependencies 也留在镜像里：
#   db:migrate / db:seed 用的是 tsx 直接跑 TypeScript 脚本，
#   而迁移脚本必须能在容器内自己执行（sql/003 里有存储过程，mysql 客户端跑不了）。
#   用"编译成 JS 再删依赖"能省 ~200MB，但会多一条容易踩的构建链，先不换。
FROM node:22-bookworm-slim

WORKDIR /app

# 时区必须是 +08:00：MySQL 与 Node 两边不一致会出现"订单日期差一天"
ENV TZ=Asia/Shanghai \
    NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0

# 不走 corepack：它为了解析 pnpm 版本会去 registry.npmjs.org 查 latest，
# 国内这条请求经常 ECONNRESET 直接把 build 打断。改为从 npmmirror 装固定版本，
# 版本与本机一致（11.28.5），lockfile 也是这个版本生成的。
RUN npm config set registry https://registry.npmmirror.com \
    && npm i -g pnpm@11.28.5 \
    && pnpm --version

# 国内网络可传 --build-arg NPM_REGISTRY=https://registry.npmmirror.com
ARG NPM_REGISTRY=https://registry.npmjs.org

# 先只拷清单，依赖层能复用缓存（改代码不用重装依赖）
# pnpm-workspace.yaml 必须一起拷：里面的 strictDepBuilds/onlyBuiltDependencies
# 决定 install 会不会因为 esbuild 的构建脚本而报 ERR_PNPM_IGNORED_BUILDS
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm config set registry "$NPM_REGISTRY" && pnpm install --frozen-lockfile

COPY tsconfig.json tsconfig.scripts.json ./
COPY src ./src
COPY scripts ./scripts
COPY sql ./sql
COPY deploy ./deploy
COPY docker ./docker
# 静态资源：/static/preview 是 Taro H5 预览（后台右栏那个手机框用）
COPY public ./public

RUN pnpm run build

# 上传目录：本地盘驱动时落在这里，compose 里挂成 volume
RUN mkdir -p /app/uploads && chmod +x /app/docker/entrypoint.sh

EXPOSE 3000

# entrypoint 会先跑迁移（幂等），可选跑种子，再 exec 主进程
ENTRYPOINT ["/app/docker/entrypoint.sh"]
CMD ["node", "dist/index.js"]
