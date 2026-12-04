const { findActiveUser } = require("../services/userService");
const { csrfToken, safeReturnTo, sessionAction } = require("../utils/auth");
const { wantsJson, pageTitle } = require("../utils/http");
const { cookieName, cookieOptions } = require("../config/session");

async function loadCurrentUser(req, res, next) {
  try {
    if (req.session?.userId) {
      req.user = await findActiveUser(req.session.userId);
      if (!req.user) {
        await sessionAction(req, "regenerate");
        res.clearCookie(cookieName, cookieOptions());
      } else {
        res.locals.currentUser = req.user;
        res.locals.csrfToken = csrfToken(req);
      }
    }
    next();
  } catch (error) {
    next(error);
  }
}

function authReturnTo(req) {
  const base = req.baseUrl.toLowerCase();
  if (base === "/cart") return "/cart";
  if (base === "/promotions") return "/";
  if (base === "/account/favorites" && req.method !== "GET") {
    return safeReturnTo(req.body?.returnTo || "/account/favorites");
  }
  return safeReturnTo(req.originalUrl);
}

function requireAuth(req, res, next) {
  res.set("Cache-Control", "no-store");
  if (!req.user) {
    const loginUrl = `/login?next=${encodeURIComponent(authReturnTo(req))}`;
    if (wantsJson(req)) {
      return res.status(401).json({
        code: "AUTH_REQUIRED",
        message: "请先登录后再操作。",
        loginUrl
      });
    }
    return res.redirect(303, loginUrl);
  }
  next();
}

function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user.role === "admin") return next();
    if (wantsJson(req)) {
      return res.status(403).json({
        code: "FORBIDDEN",
        message: "此操作需要管理员权限。"
      });
    }
    res.status(403).render("message", {
      title: pageTitle("无访问权限"),
      icon: "info",
      message: "此页面需要管理员权限",
      description: "当前账号不能执行这项操作。",
      activePage: "",
      query: ""
    });
  });
}

module.exports = { loadCurrentUser, requireAuth, requireAdmin };
