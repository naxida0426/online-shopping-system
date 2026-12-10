const nodemailer = require("nodemailer");
const { getPool } = require("../config/db");
const { isValidEmail } = require("../utils/email");

function smtpOptions(env = process.env) {
  if (env.MAIL_ENABLED !== "true") return null;
  const port = Number(env.SMTP_PORT);
  const secure = env.SMTP_SECURE === "true";
  if (
    !/^[a-zA-Z0-9.-]+$/.test(env.SMTP_HOST || "") ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !env.SMTP_USER ||
    !env.SMTP_PASSWORD ||
    !isValidEmail(env.SMTP_FROM) ||
    /[\r\n]/.test(env.SMTP_USER)
  ) {
    throw new Error("SMTP_CONFIG_INVALID");
  }
  return {
    host: env.SMTP_HOST,
    port,
    secure,
    requireTLS: !secure,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD },
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 8000,
    disableFileAccess: true,
    disableUrlAccess: true
  };
}

function confirmationMessage(order, items, from) {
  return {
    from: { name: "VIBE LAB 灵感实验室", address: from },
    to: order.email,
    subject: `VIBE LAB 灵感实验室 · 订单 ${order.order_no} 模拟支付确认`,
    messageId: `<vibelab-order-${order.id}@${from.split("@")[1]}>`,
    text: [
      "你好，感谢你在 VIBE LAB 灵感实验室选购。",
      "你的订单已完成模拟支付。未发生真实资金扣款。",
      "",
      `订单编号：${order.order_no}`,
      `模拟支付金额：¥${order.total_amount}`,
      "",
      "商品明细：",
      ...items.map(item => `${item.product_name} × ${item.quantity}：¥${item.subtotal}`),
      ...(Number(order.flash_discount) > 0 ? [`闪购已优惠：¥${order.flash_discount}`] : []),
      ...(Number(order.coupon_discount) > 0 ? [`兑换码抵扣：¥${order.coupon_discount}`] : []),
      "",
      "登录 VIBE LAB 灵感实验室，在「订单管理」中查看订单详情。",
      "请勿向任何人提供密码或验证码。",
      "",
      "VIBE LAB 灵感实验室",
      "此邮件由系统自动发送，请勿回复。"
    ].join("\n"),
    disableFileAccess: true,
    disableUrlAccess: true
  };
}

function shipmentMessage(order, items, from) {
  return {
    from: { name: "VIBE LAB 灵感实验室", address: from },
    to: order.email,
    subject: `VIBE LAB 灵感实验室 · 订单 ${order.order_no} 已确认发货`,
    messageId: `<vibelab-shipment-${order.id}@${from.split("@")[1]}>`,
    text: [
      "你好，感谢你在 VIBE LAB 灵感实验室选购。",
      "你的订单已由商家确认发货，请注意查收商品。",
      "",
      `订单编号：${order.order_no}`,
      ...(order.shipped_at ? [`发货时间：${order.shipped_at}`] : []),
      ...(order.shipping_carrier ? [`物流承运商：${order.shipping_carrier}`] : []),
      ...(order.tracking_no ? [`运单编号：${order.tracking_no}`] : []),
      `订单金额：¥${order.total_amount}`,
      "",
      "发货商品明细：",
      ...items.map(item => `${item.product_name} × ${item.quantity}：¥${item.subtotal}`),
      ...(Number(order.flash_discount) > 0 ? [`闪购已优惠：¥${order.flash_discount}`] : []),
      ...(Number(order.coupon_discount) > 0 ? [`兑换码抵扣：¥${order.coupon_discount}`] : []),
      "",
      "收到商品后，可登录 VIBE LAB 灵感实验室，在「订单管理」中确认收货并发表评价。",
      "请勿向任何人提供密码或验证码。",
      "",
      "VIBE LAB 灵感实验室",
      "此邮件由系统自动发送，请勿回复。"
    ].join("\n"),
    disableFileAccess: true,
    disableUrlAccess: true
  };
}

const allowedEmailTables = new Set(["order_emails", "order_shipment_emails"]);
const pendingDeliveries = new Set();

function trackDelivery(promise) {
  pendingDeliveries.add(promise);
  promise.finally(() => pendingDeliveries.delete(promise));
  return promise;
}

async function flushPendingMail(timeoutMs = 5000) {
  if (!pendingDeliveries.size) return;
  let timer;
  try {
    await Promise.race([
      Promise.allSettled([...pendingDeliveries]),
      new Promise(resolve => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function deliverEmailRecord({ table, order, buildMessage, transport, env = process.env }) {
  if (!allowedEmailTables.has(table)) throw new Error("Invalid email table");
  const pool = getPool();
  const orderId = order.id;
  if (order.status === "sent") return "sent";
  // 兼容旧数据：历史账号可能在收紧校验前保存了非普通地址，禁止发信。
  if (!isValidEmail(order.email)) {
    await pool.execute(`UPDATE ${table} SET status = 'failed', last_error = 'RECIPIENT_INVALID' WHERE order_id = ? AND status NOT IN ('sent','sending')`, [orderId]);
    return "failed";
  }
  let options;
  try {
    options = smtpOptions(env);
  } catch {
    await pool.execute(`UPDATE ${table} SET status = 'failed', last_error = 'SMTP_CONFIG_INVALID' WHERE order_id = ? AND status <> 'sent' AND status <> 'sending'`, [orderId]);
    return "failed";
  }
  if (!options && !transport) {
    await pool.execute(`UPDATE ${table} SET status = 'skipped', last_error = 'SMTP_NOT_CONFIGURED' WHERE order_id = ? AND status IN ('pending','failed','skipped')`, [orderId]);
    return "skipped";
  }
  const [claim] = await pool.execute(
    `UPDATE ${table} SET status = 'sending', attempts = attempts + 1, last_error = NULL
     WHERE order_id = ? AND attempts < 5 AND (status = 'pending' OR
       (status IN ('failed','skipped') AND updated_at < DATE_SUB(NOW(), INTERVAL 60 SECOND)) OR
       (status = 'sending' AND updated_at < DATE_SUB(NOW(), INTERVAL 5 MINUTE)))`,
    [orderId]
  );
  if (!claim.affectedRows) return "deferred";
  const sender = transport || nodemailer.createTransport(options);
  try {
    const [items] = await pool.execute("SELECT product_name, quantity, subtotal FROM order_items WHERE order_id = ? ORDER BY id", [orderId]);
    const info = await sender.sendMail(buildMessage(order, items, env.SMTP_FROM || "course@example.invalid"));
    if (!Array.isArray(info.accepted) || !info.accepted.some(address => String(address).toLowerCase() === order.email.toLowerCase())) {
      throw new Error("SMTP_NOT_ACCEPTED");
    }
    await pool.execute(`UPDATE ${table} SET status = 'sent', sent_at = CURRENT_TIMESTAMP, last_error = NULL WHERE order_id = ? AND status = 'sending'`, [orderId]);
    return "sent";
  } catch {
    console.error("[mail] 订单邮件未发送，订单及状态已保留。");
    await pool.execute(`UPDATE ${table} SET status = 'failed', last_error = 'SMTP_SEND_FAILED' WHERE order_id = ? AND status = 'sending'`, [orderId]).catch(() => {});
    return "failed";
  } finally {
    if (!transport) sender.close();
  }
}

async function deliverOrderEmail(userId, orderId, { transport, env = process.env } = {}) {
  const [[order]] = await getPool().execute(
    `SELECT o.id, o.order_no, o.total_amount, u.email, e.status, d.flash_discount, d.coupon_discount
     FROM orders o
     JOIN users u ON u.id = o.user_id
     JOIN order_emails e ON e.order_id = o.id
     LEFT JOIN order_promotions d ON d.order_id = o.id
     WHERE o.id = ? AND o.user_id = ? AND o.payment_status = 'paid' AND o.order_status <> 'cancelled' AND u.status = 'active'`,
    [orderId, userId]
  );
  if (!order) return "unavailable";
  return trackDelivery(deliverEmailRecord({ table: "order_emails", order, buildMessage: confirmationMessage, transport, env }));
}

async function deliverShipmentEmail(userId, orderId, { transport, env = process.env } = {}) {
  const pool = getPool();
  const [[order]] = await pool.execute(
    `SELECT o.id, o.order_no, o.total_amount, o.shipped_at, o.shipping_carrier, o.tracking_no, u.email, e.status, d.flash_discount, d.coupon_discount
     FROM orders o
     JOIN users u ON u.id = o.user_id
     LEFT JOIN order_shipment_emails e ON e.order_id = o.id
     LEFT JOIN order_promotions d ON d.order_id = o.id
     WHERE o.id = ? AND o.user_id = ? AND o.payment_status = 'paid' AND o.order_status IN ('shipped', 'completed') AND u.status = 'active'`,
    [orderId, userId]
  );
  if (!order) return "unavailable";
  if (!order.status) {
    await pool.execute("INSERT INTO order_shipment_emails (order_id) VALUES (?) ON DUPLICATE KEY UPDATE order_id = order_shipment_emails.order_id", [order.id]);
    order.status = "pending";
  }
  return trackDelivery(deliverEmailRecord({ table: "order_shipment_emails", order, buildMessage: shipmentMessage, transport, env }));
}

module.exports = { smtpOptions, confirmationMessage, shipmentMessage, deliverOrderEmail, deliverShipmentEmail, flushPendingMail };
