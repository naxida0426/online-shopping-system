require("./config/environment");
const express = require("express");
const path = require("node:path");
const { getHomeCatalog, getRandomProduct } = require("./services/catalogService");
const { getCartQuantity } = require("./services/cartService");
const { markFavorites } = require("./services/favoriteService");
const { getFlashOffer, getTodayCode } = require("./services/promotionService");
const { checkDatabase, describeDatabaseError, closePool } = require("./config/db");
const { flushPendingMail } = require("./services/mailService");
const { readBrowseOptions, readSortOption, catalogUrl, productUrl } = require("./utils/catalog");
const { SITE_NAME, pageTitle, wantsJson, securityHeaders } = require("./utils/http");
const { paymentTimeoutSeconds } = require("./config/orders");
const { startOrderExpiryWorker } = require("./services/orderExpiryService");
const productRoutes = require("./routes/products");
const authRoutes = require("./routes/auth");
const favoriteRoutes = require("./routes/favorites");
const addressRoutes = require("./routes/addresses");
const cartRoutes = require("./routes/cart");
const promotionRoutes = require("./routes/promotions");
const orderRoutes = require("./routes/orders");
const adminRoutes = require("./routes/admin");
const { sessionMiddleware, closeSessionStore, validateSessionSecret } = require("./config/session");
const { loadCurrentUser } = require("./middleware/auth");

const app = express();

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.disable("x-powered-by");
if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);

app.use(securityHeaders);
app.use(express.urlencoded({ extended: false, limit: "10kb", parameterLimit: 20 }));
app.use((req, res, next) => {
  // Express 5 在非表单 POST 请求下不会初始化 req.body，统一兜底为空对象避免后续解构抛 500。
  if (!req.body || typeof req.body !== "object") req.body = {};
  res.locals.currentUser = null;
  res.locals.csrfToken = "";
  res.locals.sort = "default";
  next();
});
app.use(express.static(path.join(__dirname, "public")));
app.use("/vendor/bootstrap", express.static(path.join(__dirname, "node_modules/bootstrap/dist")));
app.use("/vendor/chart.js", express.static(path.join(__dirname, "node_modules/chart.js/dist")));

app.locals.siteName = SITE_NAME;
app.locals.shopUrl = catalogUrl;
app.locals.productUrl = productUrl;
app.locals.year = new Date().getFullYear();
app.locals.safeJson = value =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
app.locals.currentUrl = "/";
app.locals.currentUser = null;
app.locals.csrfToken = "";
app.locals.sort = "default";

app.get("/health/db", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    await checkDatabase();
    res.json({ status: "ok", database: "connected" });
  } catch (error) {
    res.status(503).json({ status: "unavailable", message: describeDatabaseError(error) });
  }
});

app.use(sessionMiddleware);
app.use(loadCurrentUser);

const skipCartBadgePaths = /^\/(?:admin\/stats\/data|promotions\/(?:flash|featured)|products\/partial)(?:\/|$)/i;

app.use(async (req, res, next) => {
  res.locals.currentUrl = req.originalUrl;
  res.locals.cartQuantity = 0;
  if (req.user) res.set("Cache-Control", "no-store");
  if (req.user && req.user.role !== "admin" && ["GET", "HEAD"].includes(req.method) && !wantsJson(req) && !skipCartBadgePaths.test(req.path)) {
    try {
      res.locals.cartQuantity = await getCartQuantity(req.user.id);
    } catch (error) {
      return next(error);
    }
  }
  next();
});

app.use(authRoutes);
app.use("/account/favorites", favoriteRoutes);
app.use("/account/addresses", addressRoutes);

app.get("/", async (req, res, next) => {
  const options = readBrowseOptions(req.query);
  const sort = readSortOption(req.query);
  try {
    const [catalog, flashOffer, featured, todayCoupon] = await Promise.all([
      getHomeCatalog({ ...options, sort }),
      getFlashOffer(),
      getRandomProduct(),
      req.user && req.user.role !== "admin" ? getTodayCode(req.user.id) : Promise.resolve(null)
    ]);
    await markFavorites(req.user?.role === "admin" ? null : req.user?.id, catalog.products);
    res.render("index", {
      title: pageTitle("把喜欢带回日常"),
      activePage: "home",
      query: options.query,
      ...catalog,
      flashOffer,
      featured,
      todayCoupon
    });
  } catch (error) {
    next(error);
  }
});

app.use("/products", productRoutes);
app.use("/cart", cartRoutes);
app.use("/promotions", promotionRoutes);
app.use(orderRoutes);
app.use("/admin", adminRoutes);

app.use((req, res) => {
  if (wantsJson(req)) return res.status(404).json({ code: "NOT_FOUND", message: "请求的资源不存在。" });
  res.status(404).render("message", {
    title: pageTitle("页面未找到"),
    icon: "search",
    message: "这页小美好，还没找到",
    description: "页面地址可能有误，返回首页继续逛逛吧。",
    activePage: "",
    query: ""
  });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const reply = (status, code, title, message, description, extra = {}) => {
    if (wantsJson(req)) return res.status(status).json({ code, message: description || message });
    return res.status(status).render("message", {
      title: pageTitle(title),
      icon: "info",
      message,
      description,
      activePage: "",
      query: "",
      ...extra
    });
  };
  if (error.code === "AUTH_USER_INACTIVE") {
    return reply(403, "AUTH_USER_INACTIVE", "账户不可用", "账户状态已变化", "请重新登录后再操作。", {
      actionUrl: "/login",
      actionLabel: "重新登录"
    });
  }
  if (error.type === "entity.too.large" || error.type === "parameters.too.many") {
    return reply(413, "PAYLOAD_TOO_LARGE", "表单内容过多", "表单内容过多", "请检查输入内容后重新提交。");
  }
  if (["charset.unsupported", "encoding.unsupported"].includes(error.type)) {
    return reply(415, "UNSUPPORTED_MEDIA_TYPE", "表单编码不支持", "表单编码不支持", "请使用网站表单重新提交，不要更改请求的字符编码或压缩方式。");
  }
  if (["entity.parse.failed", "request.aborted", "request.size.invalid"].includes(error.type)) {
    return reply(400, "BAD_REQUEST", "表单内容有误", "表单内容有误", "请求内容不完整或格式有误，请重新打开页面后提交。");
  }
  if (error.code === "SESSION_CONFIG_INVALID") {
    return reply(503, "SESSION_CONFIG_INVALID", "账户服务未配置", "账户服务暂不可用", error.message);
  }
  if (error instanceof URIError) {
    return reply(400, "INVALID_URI", "链接地址有误", "链接地址有误", "这个地址包含无效编码，请从商品列表重新打开。", {
      activePage: "products",
      actionUrl: "/products",
      actionLabel: "返回商品列表"
    });
  }
  // 不输出原始 SQL、连接配置或驱动错误详情，防止泄漏账号与凭据。
  const isDatabaseError = error.code === "DB_CONFIG_INVALID" || /^(DB_|ER_|ECONN|ETIMEDOUT|ENOTFOUND|EHOST|PROTOCOL_|POOL_)/.test(error.code || "");
  console.error(
    isDatabaseError
      ? "[database] 数据读取失败，请执行 npm run db:check。"
      : `[app] 请求处理失败 (${req.method} ${req.path} ${error.code || error.name || "ERROR"})。`
  );
  return reply(
    isDatabaseError ? 503 : 500,
    isDatabaseError ? "DB_UNAVAILABLE" : "INTERNAL_ERROR",
    "服务暂不可用",
    "服务暂时无法使用",
    isDatabaseError ? describeDatabaseError(error) : "页面暂时不可用，请稍后重试。",
    { activePage: req.path.startsWith("/products") ? "products" : "home" }
  );
});

if (require.main === module) {
  try {
    validateSessionSecret();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  paymentTimeoutSeconds();
  const stopExpiry = startOrderExpiryWorker();
  const port = process.env.PORT || 3000;
  const server = app.listen(port, () => {
    console.log(`商城运行在 http://localhost:${port}`);
    checkDatabase()
      .then(() => console.log("MySQL 连接与表结构检查通过。"))
      .catch(error => console.error(`数据库检查：${describeDatabaseError(error)}`));
  });
  const shutdown = () => {
    server.close(() => {
      Promise.resolve()
        .then(() => stopExpiry())
        .then(() => flushPendingMail(5000))
        .then(() => closeSessionStore())
        .then(() => closePool())
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    });
    if (typeof server.closeIdleConnections === "function") server.closeIdleConnections();
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

module.exports = app;
