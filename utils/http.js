const SITE_NAME = "VIBE LAB 灵感实验室";

function pageTitle(prefix) {
  return prefix ? `${prefix} · ${SITE_NAME}` : SITE_NAME;
}

function wantsJson(req) {
  const accept = req.get("Accept") || "";
  return accept.includes("application/json") && !accept.includes("text/html");
}

function securityHeaders(req, res, next) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  );
  if (process.env.SESSION_COOKIE_SECURE === "true") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
}

module.exports = { SITE_NAME, pageTitle, wantsJson, securityHeaders };
