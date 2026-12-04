const test = require("node:test");
const assert = require("node:assert/strict");
const { safeReturnTo } = require("../utils/auth");
const { registrationInput } = require("../services/userService");
const { validateSessionSecret, cookieOptions } = require("../config/session");

test("production 的 HTTP 部署可使用会话，HTTPS 可显式启用 Secure", () => {
  const previous = { NODE_ENV: process.env.NODE_ENV, SESSION_COOKIE_SECURE: process.env.SESSION_COOKIE_SECURE };
  try {
    process.env.NODE_ENV = "production";
    delete process.env.SESSION_COOKIE_SECURE;
    for (const value of [undefined, "false", "true"]) {
      if (value === undefined) delete process.env.SESSION_COOKIE_SECURE;
      else process.env.SESSION_COOKIE_SECURE = value;
      assert.deepEqual(cookieOptions(), { httpOnly: true, sameSite: "lax", secure: value === "true", path: "/" });
      assert.equal(process.env.NODE_ENV, "production");
    }
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("登录返回地址只允许本站已有页面，管理员权限由路由单独验证", () => {
  for (const value of ["https://evil.invalid", "//evil.invalid", "/\\evil.invalid", "/%5cevil.invalid", "/products%0d%0aX-Test:1", "/admin.evil", ["/cart"]]) {
    assert.equal(safeReturnTo(value), "/account");
  }
  for (const value of ["/", "/cart", "/account", "/account/addresses", "/account/addresses/new", "/account/delete", "/products?q=%E6%9D%AF&page=2", "/products/1?category=home#details"]) assert.equal(safeReturnTo(value), value);
  assert.equal(safeReturnTo("/products?q=杯"), "/products?q=%E6%9D%AF");
  assert.equal(safeReturnTo("/admin/stats"), "/admin/stats");
});

test("注册校验按 UTF-8 字节限制密码，不截断多字节密码", () => {
  const valid = { username: "顾客_test", email: " TEST@example.invalid ", password: "password-123", confirmPassword: "password-123" };
  const input = registrationInput(valid);
  assert.deepEqual(input.errors, []);
  assert.equal(input.email, "test@example.invalid");
  for (const change of [{ username: "a" }, { username: "<script>" }, { email: "invalid" }, { password: "短密码" }, { password: "字".repeat(25), confirmPassword: "字".repeat(25) }, { confirmPassword: "different" }]) {
    assert.ok(registrationInput({ ...valid, ...change }).errors.length);
  }
  assert.ok(registrationInput({ username: ["array"], email: {}, password: [] }).errors.length);
});

test("拒绝空会话密钥、短密钥及示例占位值", () => {
  const previous = process.env.SESSION_SECRET;
  try {
    for (const secret of ["", "short", "replace_with_random_session_secret"]) {
      process.env.SESSION_SECRET = secret;
      assert.throws(validateSessionSecret, { code: "SESSION_CONFIG_INVALID" });
    }
    process.env.SESSION_SECRET = require("node:crypto").randomBytes(32).toString("hex");
    assert.equal(validateSessionSecret(), process.env.SESSION_SECRET);
  } finally {
    if (previous === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previous;
  }
});

test("注册邮箱必须是单个普通地址，拒绝显示名、控制字符和异常域名", () => {
  const values = { username: "顾客_test", password: "password-123", confirmPassword: "password-123" };
  for (const email of ["test+course@example.invalid", "first.last@sub.example.invalid"]) {
    assert.deepEqual(registrationInput({ ...values, email }).errors, []);
  }
  for (const email of ["显示名<test@example.invalid>", "test@example.invalid,", "a..b@example.invalid", ".test@example.invalid", "test@-example.invalid", "test@example..invalid", "test\u0000@example.invalid", ["test@example.invalid"]]) {
    assert.ok(registrationInput({ ...values, email }).errors.length, "拒绝异常邮箱格式");
  }
});
