# VIBE LAB 灵感实验室 · 在线购物网站课程设计

> **课程**：网络应用架构设计与开发  
> **姓名**：吴柏辰  
> **学号**：202430451611  
> **在线访问地址（阿里云部署）**：[http://60.205.125.219](http://60.205.125.219)

## 线上验收测试账号

网站已部署在阿里云服务器，可直接通过 [http://60.205.125.219](http://60.205.125.219) 访问验收（支付为课程模拟，不接入真实支付平台）：

| 角色 | 用户名 | 密码 | 说明 |
| --- | --- | --- | --- |
| 管理员 | `admin` | `wbc1234567890` | 登录后可访问 `/admin` 管理商品目录、订单发货与销售统计报表 |
| 普通测试顾客 | `吴柏辰` | `wbc12345` | 可体验浏览搜索、购物车、八折闪购、兑换码、下单支付、物流时间线、收藏与评价（也支持自助注册新账号及注销账号） |

> **验收建议**：以上测试账号仅用于本课程在线验收演示。**测试顾客端流程（尤其是注册、支付/发货确认邮件查收、盲盒领券及账号注销功能）时，建议点击页面右上角「注册」创建新账号并填写真实可用邮箱进行测试**，以便实时收到系统发送的支付与发货确认邮件，同时避免多人共用演示账号产生数据干扰。

---

## 项目简介

基于 Node.js、Express 5、EJS 和 MySQL 8 构建的电子产品在线购物系统，采用新粗野主义视觉设计，包含 12 款电子商品、四个商品分类、侧拉 JSON 购物袋、每日八折闪购、盲盒兑换码抵扣、订单进度与物流时间线、支付与发货双确认邮件，以及完整的销售管理后台。页面以中文为主，适配桌面与移动设备。

## 核心功能

| 模块 | 功能 |
| --- | --- |
| 商品浏览 | 12 款电子商品、四分类、关键词防注入搜索、服务端 SQL 全量价格排序、局部无刷新分页、详情和快速预览 |
| 用户账户 | 注册、用户名或邮箱登录、退出登录、账户信息、MySQL 持久会话、账号自助注销（释放标识并撤销全端会话） |
| 购物车 | 侧拉 JSON 购物袋、添加、修改数量、删除、库存实时校验、整数分金额计算 |
| 闪购与兑换码 | 抢购后随机轮换八折商品（精确限定闪购件数防套利）、首页随机主推、领取 ¥50–100 兑换码、订单抵扣与过期释放 |
| 订单与物流 | 收货信息、订单快照、InnoDB 事务锁扣库存、幂等防重复提交、历史查询、4 步进度条与倒序物流时间线（承运商 + 自动/手动运单号） |
| 模拟支付 | 模拟付款、取消本次支付、取消未支付订单并恢复库存 |
| 超时关闭 | 默认 30 分钟支付期限、单调时钟倒计时、后台定时扫描自动关闭与库存回补 |
| 商品收藏 | 收藏与取消、独立收藏夹、下架商品提示 |
| 购买评价 | 已完成订单列表逐件评分评价、商品平均分与评价分页展示 |
| 地址簿 | 地址增删改、默认地址、结算自动填充 |
| 管理后台 | 商品新增、编辑（乐观锁校验）、本地上传 JPG/PNG/WebP 图片、上下架、软删除，订单发货（填写或自动生成运单号）与完成 |
| 销售统计 | 日期区间筛选、已支付订单与销售额、Chart.js 柱状图、Top 20 商品销量榜与每日明细 |
| 确认邮件 | **支付确认邮件**与**发货确认邮件**（含承运商与运单号）、SMTP 异步非阻塞发送、状态追踪与限次重试 |

## 技术栈

- 服务端：Node.js、Express 5、EJS
- 数据库：MySQL 8、mysql2、InnoDB 行锁事务
- 前端：原生 CSS（`vibe-lab.css` / `cart-drawer.css`）、Bootstrap 5 布局与弹窗、原生 JavaScript、Chart.js
- 账户与安全：express-session、MySQL 会话存储、bcryptjs、CSRF 校验、CSP 等 HTTP 安全响应头
- 邮件：Nodemailer

---

## 源代码文件说明

```text
online-shopping-system/
├── app.js                         应用主入口：Express 配置、安全响应头、会话与鉴权中间件、路由挂载、全局错误处理与定时关单启停
├── config/                        基础设施与运行时配置
│   ├── environment.js             加载本地 .env 环境变量
│   ├── database-config.js         校验并读取数据库连接配置（运行账号与初始化账号分离）
│   ├── db.js                      MySQL 连接池管理、16 张业务表与字段完整性检查、错误脱敏
│   ├── session.js                 MySQL 持久化 Session 存储与 Cookie 策略配置
│   ├── transaction.js             用户级 InnoDB 事务与行锁封装（withUserTransaction）
│   └── orders.js                  待支付订单超时秒数配置与校验
├── middleware/                    Express 中间件
│   ├── auth.js                    加载当前登录用户、登录态校验（requireAuth）与管理员权限校验（requireAdmin）
│   └── productImage.js            Multer 内存接收上传与 JPG/PNG/WebP 文件魔数内容校验、落盘与回滚清理
├── routes/                        HTTP 路由控制层（支持 HTML 表单与 JSON 内容协商）
│   ├── auth.js                    登录、注册、退出、账户中心与账号自助注销路由
│   ├── products.js                商品列表、商品详情及局部无刷新片段接口（/products/partial）
│   ├── cart.js                    购物车页面与增删改接口（同步支持表单 PRG 与抽屉 JSON）
│   ├── orders.js                  结算确认、下单、模拟支付、兑换码抵扣、取消、确认收货、评价与邮件重试
│   ├── promotions.js              闪购卡片刷新、随机主推切换与每日盲盒兑换码领取
│   ├── favorites.js               商品收藏夹列表与异步收藏/取消接口
│   ├── addresses.js               收货地址簿增删改与默认地址切换
│   └── admin.js                   管理后台商品 CRUD、订单查询/发货/完成、发货邮件重试与销售统计接口
├── services/                      核心业务逻辑与数据库事务层
│   ├── userService.js             注册输入校验、bcrypt 哈希、防计时攻击登录验证与注销标识兼容
│   ├── accountService.js          账号自助注销事务（清清单、撤销全部 MySQL 会话、保留历史订单与评价）
│   ├── catalogService.js          商品可见性查询、防注入搜索、SQL 价格排序、分页与随机主推
│   ├── cartService.js             购物车增删改、轻量角标计数、闪购件数限购核算与库存校验
│   ├── orderService.js            事务扣库存建单、幂等令牌与购物车指纹防改价、混合闪购拆单与收货确认
│   ├── orderLifecycle.js          订单/支付行锁、未支付关单库存回补与兑换码释放公共逻辑
│   ├── orderExpiryService.js      待支付超时订单批处理关闭与后台定时轮询任务
│   ├── paymentService.js          模拟支付与主动取消订单事务处理
│   ├── promotionService.js        每日八折闪购轮换、盲盒兑换码发行与核销/过期惰性释放
│   ├── mailService.js             SMTP 配置校验、支付/发货确认邮件模板与并发抢占限次重试投递
│   ├── favoriteService.js         商品收藏状态标记、收藏增删与分页查询
│   ├── reviewService.js           已完成订单商品评分评价校验、防重提交与商品评价聚合
│   ├── addressService.js          地址簿上限控制、唯一默认地址切换与归属隔离
│   └── adminService.js            后台商品乐观锁维护、订单发货（写运单号/发货邮件任务）与销售统计聚合
├── utils/                         纯函数工具与参数校验层
│   ├── http.js                    站点名称常量、JSON 内容协商判定（wantsJson）与安全响应头中间件
│   ├── auth.js                    站内安全回跳白名单（safeReturnTo）与 timingSafeEqual CSRF 校验
│   ├── catalog.js                 目录分页、筛选、价格排序参数归一化与 URL 拼装
│   ├── checkout.js                收货信息校验、购物车指纹摘要与幂等令牌校验
│   ├── money.js                   BigInt 整数分金额运算与格式化（消除浮点误差）
│   ├── orders.js                  订单筛选/分页、承运商与运单号生成校验、物流时间线组装（buildOrderTimeline）
│   ├── promotions.js              八折四舍五入、兑换码抵扣封顶与上海时区活动日期计算
│   ├── admin.js                   后台商品输入校验、乐观锁版本哈希与统计日期范围校验
│   ├── email.js                   普通邮箱格式严格校验
│   ├── account-identity.js        注销账号标识归档生成
│   └── order-error.js             业务状态码错误类（OrderError）
├── views/                         EJS 服务端渲染模板
│   ├── index.ejs                  首页（Bento 主推、八折闪购、盲盒领券与商品目录）
│   ├── message.ejs                统一状态与错误提示页
│   ├── partials/                  页头、页脚、侧拉购物袋抽屉、商品卡片/网格/预览弹窗/分页等共享组件
│   ├── auth/                      登录、注册、账户中心与注销确认页
│   ├── products/                  商品列表、详情与购买评价模板
│   ├── cart/                      完整购物车页
│   ├── orders/                    结算页、订单列表、热敏回执详情、物流时间线（timeline.ejs）、模拟支付、倒计时与评价
│   ├── favorites/                 我的收藏页
│   ├── addresses/                 收货地址簿列表与表单页
│   └── admin/                     后台导航、商品管理/上传表单、订单管理/发货详情与销售统计页
├── public/                        静态资源
│   ├── css/                       vibe-lab.css（新粗野主义全站样式与时间线）、cart-drawer.css（侧拉购物袋）
│   ├── js/                        vibe-lab.js、products.js、cart-drawer.js、favorites.js、order-countdown.js、checkout-addresses.js、admin-product.js、admin-stats.js
│   └── images/                    品牌几何 favicon.svg、SVG 图标精灵与 12 款电子商品图片
├── sql/init.sql                   16 张 InnoDB 业务表建表 DDL 与基础分类/示例数据
├── scripts/                       运维与数据库脚本（建表初始化、一键增量迁移 migrate-all.js、检查、建管理员、SMTP 检查、便携 MySQL 管理）
├── data/electronics-catalog.json  12 款电子商品目录种子数据
└── tests/                         165 项 Node.js 单元测试与真实 MySQL 集成测试（权限、事务、并发库存、促销、上传、邮件与物流）
```

---

## 本地安装与运行

运行环境：Node.js 20+、npm、MySQL 8.0.19+。

### Windows 便携环境

```powershell
npm install
npm run mysql:setup
node scripts/apply-electronics-catalog.js
npm start
```

访问 [http://localhost:3000](http://localhost:3000)。

`mysql:setup` 下载并配置 MySQL 8.4.13，创建运行库、测试库及示例商品，将数据库凭据和会话密钥写入 `.env`。默认数据库端口为 3307，端口冲突时自动选择空闲端口。

后续启动：

```powershell
npm run mysql:start
npm start
```

按 Ctrl+C 停止网站，使用 `npm run mysql:stop` 关闭数据库。数据库文件位于 `.local/mysql-data`。

### 已有 MySQL / 服务器部署

首次配置时将 `.env.example` 复制为 `.env`，填写数据库连接信息。运行账号需要项目库的读写权限；初始化使用单独账号时，设置 `DB_INIT_USER` 和 `DB_INIT_PASSWORD`。

```bash
npm install
npm run session:setup
npm run db:init
node scripts/apply-electronics-catalog.js
npm run db:check
npm start
```

初始化创建 16 张表、4 个分类和基础示例商品；上述目录脚本将示例商品转换并扩充为 12 款电子产品，不创建默认用户或管理员。

### 版本更新（服务器增量升级）

停止网站后执行：

```bash
git pull origin main
npm install
npm run db:migrate
npm run db:check
npm start
```

`npm run db:migrate` 会幂等补齐所有增量表结构、索引及字段（含 `cart_items.flash_quantity`、`orders.shipped_at`、`orders.completed_at`、`orders.shipping_carrier`、`orders.tracking_no`、`order_shipment_emails` 与支付日期索引），不覆盖已有商品、账号与订单数据。

## 环境变量

配置项见 [.env.example](.env.example)。`.env`、`.local`、`node_modules` 和数据库备份不纳入版本控制。

| 配置 | 说明 |
| --- | --- |
| `PORT` | 网站端口，默认 3000 |
| `DB_HOST`、`DB_PORT`、`DB_NAME`、`DB_USER`、`DB_PASSWORD` | 数据库连接 |
| `DB_INIT_USER`、`DB_INIT_PASSWORD` | 可选的数据库初始化账号 |
| `DB_TEST_NAME` | 独立测试库，名称以 `_test` 结尾，且与运行库不同 |
| `SESSION_SECRET` | 至少 32 字节的会话密钥，可用 `npm run session:setup` 生成 |
| `NODE_ENV` | 本地使用 `development`，生产环境使用 `production` |
| `SESSION_COOKIE_SECURE` | HTTP 部署使用 `false`（默认）；HTTPS 部署设置 `true` |
| `TRUST_PROXY` | 默认 0；部署在受信任的一层反向代理后时设为 1 |
| `BOOTSTRAP_ADMIN_*` | 首位管理员的用户名、邮箱和密码 |
| `ORDER_PAYMENT_TIMEOUT_SECONDS` | 新订单支付期限，默认 1800 秒，范围 1–86400 |
| `MAIL_ENABLED`、`SMTP_*` | 邮件开关和 SMTP 配置（阿里云建议使用 465 SSL 或 587 STARTTLS） |

会话 Cookie 的 Secure 属性由 `SESSION_COOKIE_SECURE` 独立控制。公网 IP 的 HTTP 部署可保持 `NODE_ENV=production`，使用 `SESSION_COOKIE_SECURE=false`；切换 HTTPS 后设置为 `true`。HttpOnly、SameSite=Lax、CSRF 校验与 CSP 安全响应头保持启用。

## 使用说明

### 顾客

1. 注册账户或使用测试顾客账号登录，浏览、筛选、排序或搜索商品。
2. 将商品加入侧拉购物袋或购物车，调整数量后进入结算。
3. 选择已保存地址或填写收货信息，提交订单。
4. 在支付期限内可应用每日盲盒兑换码抵扣并完成模拟支付，或取消未支付订单。
5. 在“我的账户 → 我的订单”查询订单状态、历史记录与 4 步进度/物流时间线。
6. 模拟支付成功后等待管理员在后台点击“发货”（系统同步触发发货确认邮件并记录运单号），收到商品后点击“确认收货”，再在已完成列表中提交 1–5 星与文字评价。
7. 从商品卡片或详情页收藏商品，在“我的账户 → 我的收藏”管理收藏。

待支付订单默认保留 30 分钟，后台每 15 秒扫描一批超时订单并回补库存。

### 管理后台

本地首次初始化管理员可在 `.env` 中设置 `BOOTSTRAP_ADMIN_*` 后执行 `npm run admin:create`（密码至少 12 位，不覆盖已有管理员）。

登录后通过账户页或 `/admin` 进入后台：

- `/admin/products`：管理商品（新增、编辑、本地上传 JPG/PNG/WebP 图片、上下架、软删除）。
- `/admin/orders`：查询订单、筛选未发货订单，在详情页选填承运商与运单号（留空自动生成）并点击“发货”，自动触发发货确认邮件。
- `/admin/stats`：按日期查看订单量、已支付销售额、柱状图、Top 20 商品销量及每日明细。

### 订单确认邮件

配置 `SMTP_*` 并设置 `MAIL_ENABLED=true` 后，系统将在**模拟支付成功**时发送支付确认邮件、在**管理员点击发货**时发送发货确认邮件（含承运商与运单号），均采用异步非阻塞方式发送，失败不影响订单状态，并可在订单详情按 60 秒间隔最多重试 5 次。可用 `npm run mail:check` 测试 SMTP 连接与认证。

## 测试

```powershell
npm run db:check
npm test
```

数据库集成测试使用 `DB_TEST_NAME` 指定的独立测试库；未配置时跳过相关用例。测试覆盖账户权限、购物车、订单事务、并发库存、重复支付、超时关闭、地址隔离、订单快照、后台管理、商品上传、销售统计、支付/发货邮件及物流时间线（共 165 项自动测试）。

## 当前限制

- 支付与物流轨迹均为课程模拟，暂不支持真实资金扣款、在线退款与第三方实时快递接口。
- 邮件不支持自动队列重试、退信处理和邮箱所有权验证。
- 暂不支持密码找回；公网 IP 当前使用 HTTP 演示，正式处理真实个人信息前应配置域名与 HTTPS。
