const { randomBytes, timingSafeEqual } = require("node:crypto");
const { wantsJson, pageTitle } = require("./http");

function safeReturnTo(value) {
  if (typeof value !== "string" || value.length > 1000 || !value.startsWith("/") || /[\\\r\n]|%5c|%0[ad]/i.test(value)) return "/account";
  try {
    const url = new URL(value, "http://local.invalid");
    if (
      url.origin !== "http://local.invalid" ||
      !/^\/(?:account(?:\/(?:favorites|delete|addresses(?:\/(?:new|[1-9]\d*\/(?:edit|delete)))?))?|cart|checkout|orders(?:\/[1-9]\d*(?:\/(?:pay|cancel|receive))?)?|products(?:\/[1-9]\d*)?|admin(?:\/[a-z0-9/-]*)?)?$/.test(url.pathname)
    ) {
      return "/account";
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/account";
  }
}

function csrfToken(req) {
  if (!req.session.csrfToken) req.session.csrfToken = randomBytes(32).toString("hex");
  return req.session.csrfToken;
}

function csrfRetryUrl(req) {
  const base = req.baseUrl.toLowerCase();
  if (base === "/cart") return "/cart";
  if (base === "/admin") return "/admin";
  if (base === "/account/addresses") return "/account/addresses";
  if (base === "/account/favorites") return "/account/favorites";
  if (base === "/promotions") return "/";
  if (/^\/account\/delete\/?$/i.test(req.path)) return "/account/delete";
  if (/^\/orders\//i.test(req.path)) return "/orders";
  if (/^\/orders\/?$/i.test(req.path)) return "/checkout";
  if (req.path === "/register") return "/register";
  return req.user ? "/account" : "/login";
}

function verifyCsrf(req, res, next) {
  const supplied = typeof req.body?._csrf === "string" ? req.body._csrf : req.get("X-CSRF-Token");
  const stored = req.session?.csrfToken;
  if (
    typeof supplied !== "string" ||
    typeof stored !== "string" ||
    !/^[a-f0-9]{64}$/.test(supplied) ||
    supplied.length !== stored.length ||
    !timingSafeEqual(Buffer.from(supplied), Buffer.from(stored))
  ) {
    if (wantsJson(req)) {
      return res.status(403).json({
        code: "CSRF_INVALID",
        message: "表单已失效，请刷新页面后重试。"
      });
    }
    return res.status(403).render("message", {
      title: pageTitle("请重新打开表单"),
      icon: "info",
      message: "表单已失效，请刷新后重试",
      description: "为保护你的账户，这次操作没有执行。请重新打开页面再提交。",
      activePage: "",
      query: "",
      actionUrl: csrfRetryUrl(req),
      actionLabel: "重新打开表单"
    });
  }
  next();
}

function sessionAction(req, action) {
  return new Promise((resolve, reject) => req.session[action](error => (error ? reject(error) : resolve())));
}

module.exports = { safeReturnTo, csrfToken, verifyCsrf, sessionAction };
