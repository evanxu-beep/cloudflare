# Keen Analytics Worker

Cloudflare Worker 项目，用于在 AI 生成的站点中自动注入 Keen.io 打点，支持 pageView 和 event 追踪。

## 核心功能

| 功能 | 说明 |
|------|------|
| **HTMLRewriter 注入** | 在 HTML 响应的 `</head>` 前自动注入 keen 初始化脚本，**零侵入源站代码** |
| **`/keen-loader.js`** | 提供客户端 SDK，自动捕获 pageView、SPA 路由切换、data-track-event 点击 |
| **`/__keen/track`** | 代理端点，隐藏 keen write key，支持 CORS |
| **Keen Addons** | 自动附加 `keen:ip_to_geo` 和 `keen:ua_parser` |

## 项目结构

```
keen-analytics-worker/
├── src/
│   └── index.js          # Worker 入口（HTMLRewriter + keen 代理）
├── wrangler.toml         # 本地调试配置
├── wrangler.jsonc        # 生产部署配置模板
├── package.json          # wrangler 依赖
├── .dev.vars             # 本地 keen 密钥（.gitignore）
└── README.md             # 本文件
```

## 本地调试

```bash
# 1. 安装依赖
npm install

# 2. 配置 keen 密钥
# 编辑 .dev.vars，填入真实的 KEEN_PROJECT_ID 和 KEEN_WRITE_KEY

# 3. 启动本地开发服务器
npm run dev

# 4. 测试
# 访问 http://localhost:8787/keen-loader.js 确认 SDK 正常提供
curl http://localhost:8787/keen-loader.js | head -5

# 测试 track 代理
curl -X POST http://localhost:8787/__keen/track \
  -H "Content-Type: application/json" \
  -d '{"event":"page_view","page_path":"/test"}'
```

## 部署到 Cloudflare

```bash
# 1. 登录 Cloudflare
npx wrangler login

# 2. 修改 wrangler.jsonc 中的 vars 为你的真实配置
#    或直接通过命令行传入：
#    wrangler deploy --var KEEN_PROJECT_ID:xxx --var KEEN_WRITE_KEY:yyy

# 3. 部署
npm run deploy
```

## 配置说明（Vars）

所有配置通过 `wrangler.jsonc` 的 `vars` 传入：

| 变量名 | 必填 | 说明 |
|--------|------|------|
| `KEEN_PROJECT_ID` | ✅ | Keen.io Project ID |
| `KEEN_WRITE_KEY` | ✅ | Keen.io Write Key |
| `KEEN_IS_MULTIPAGE` | ❌ | 是否多页站点（默认 `false`） |
| `KEEN_PAGE_UID` | ❌ | 页面唯一 ID |
| `KEEN_PAGE_ID` | ❌ | 页面数字 ID |
| `KEEN_USER_ID` | ❌ | 站点用户 ID |
| `KEEN_PERMALINK` | ❌ | 站点 permalink |
| `KEEN_MEMBERSHIP` | ❌ | 会员等级 |
| `KEEN_CREATED_AT` | ❌ | 站点创建时间 |
| `KEEN_BRANDING` | ❌ | 是否显示 branding（默认 `false`） |

## 架构说明

### 方式一：Workers + Assets（推荐）

配置 `wrangler.jsonc` 中的 `assets`：

```json
{
  "assets": {
    "directory": "./public",
    "not_found_handling": "single-page-application"
  }
}
```

- 静态资源由 Workers Assets 提供
- Worker 通过 `env.ASSETS.fetch(request)` 获取 HTML
- `HTMLRewriter` 在 `</head>` 前注入 keen 脚本
- **AI 生成的代码完全不动**

### 方式二：纯 Worker 反向代理

如果站点部署在其他平台（Vercel、S3 等）：

```javascript
// 修改 src/index.js，将 env.ASSETS.fetch(request) 替换为：
const response = await fetch('https://your-origin.com' + url.pathname);
```

## 客户端使用

### pageView（全自动）

无需任何代码，keen-loader.js 自动捕获：
- 初始页面加载
- React Router / Vue Router 路由切换
- 浏览器前进/后退

### Event 打点（手动）

```javascript
// 简单方式：加 data-track-event 属性
<button data-track-event="add_to_cart" data-track-product-id="123">
  加入购物车
</button>

// 复杂方式：JS 手动调用
window.KeenLoader.track('purchase_success', {
  order_id: 'ORD-001',
  total: 299.00,
  currency: 'CNY'
});
```

## Payload 字段说明

每次 track 自动发送的字段：

| 字段 | 来源 | 说明 |
|------|------|------|
| `event` | 自动 | 事件名（page_view / add_to_cart 等） |
| `keen.addons` | 硬编码 | `ip_to_geo` + `ua_parser` |
| `ip_address` | Keen 服务端 | `${keen.ip}` 占位符 |
| `user_agent` | Keen 服务端 | `${keen.user_agent}` 占位符 |
| `raw_user_agent` | 浏览器 | `navigator.userAgent` 实际值 |
| `host` | 浏览器 | `location.host` |
| `referrer` | 浏览器 | `document.referrer` |
| `utm_params` | 浏览器 | URL 参数解析 |
| `visitorId` | localStorage | 跨会话唯一标识 |
| `sessionId` | sessionStorage | 单会话标识 |
| `isReturnVisit` | localStorage | 是否回访用户 |
| `page_uid` | Vars 配置 | 页面唯一 ID |
| `pageId` | Vars 配置 | 页面数字 ID |
| `userId` | Vars 配置 | 站点用户 ID |
| `permalink` | Vars 配置 | 站点 permalink |
| `membership` | Vars 配置 | 会员等级 |
| `createdAt` | Vars 配置 | 站点创建时间 |
| `strikinglyBranding` | Vars 配置 | 是否显示 branding |
| `visitorGeoInfo` | 占位 | 空对象， Keen addon 填充 |
| `sharding` | 硬编码 | `true` |
| `timestamp` | 自动 | ISO 8601 |
