const { randomBytes } = require("node:crypto");
const { normalizePage, paginationItems } = require("./catalog");
const { promotionDay } = require("./promotions");
const { OrderError } = require("./order-error");

const orderFilters = { all: "全部订单", unpaid: "待支付", confirmed: "未发货", paid: "已支付", shipped: "待收货", completed: "已完成", cancelled: "已取消" };
const shippingCarriers = ["VIBE 实验室专送", "顺丰速运", "京东物流", "中通快递", "圆通速递"];

function readOrderOptions(input = {}) {
  const valid = typeof input.status === "string" && Object.hasOwn(orderFilters, input.status);
  return {
    status: valid ? input.status : "all",
    invalidStatus: input.status !== undefined && !valid,
    query: typeof input.q === "string" ? input.q.trim().slice(0, 50) : "",
    page: Array.isArray(input.page) ? 1 : normalizePage(input.page)
  };
}

function orderParams(options = {}) {
  const p = new URLSearchParams();
  if (options.query) p.set("q", options.query);
  if (options.status && options.status !== "all" && Object.hasOwn(orderFilters, options.status)) p.set("status", options.status);
  if (normalizePage(options.page) > 1) p.set("page", normalizePage(options.page));
  return p.size ? `?${p}` : "";
}

const orderListUrl = (options = {}) => `/orders${orderParams(options)}`;
const reviewUrl = (orderId, itemId, options = {}) => `/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/review${orderParams(options)}`;

function orderUrl(id, options = {}, action = "") {
  if (!["", "pay", "cancel", "email", "shipment-email", "receive", "coupon"].includes(action)) throw new TypeError("无效的订单操作。");
  return `/orders/${encodeURIComponent(id)}${action ? `/${action}` : ""}${orderParams(options)}`;
}

function orderPagination(total, requested, pageSize = 10) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(normalizePage(requested), totalPages);
  return { total, page, pageSize, totalPages, wasAdjusted: normalizePage(requested) !== page, items: paginationItems(page, totalPages) };
}

function generateTrackingNo(date = new Date()) {
  const day = promotionDay(date).replaceAll("-", "");
  return `VL${day}${randomBytes(4).toString("hex").toUpperCase()}`;
}

function shippingLogisticsInput(body = {}) {
  if (body.shippingCarrier !== undefined && typeof body.shippingCarrier !== "string") {
    throw new OrderError("物流承运商格式无效。", 422);
  }
  if (body.trackingNo !== undefined && typeof body.trackingNo !== "string") {
    throw new OrderError("运单号格式无效。", 422);
  }
  const rawCarrier = typeof body.shippingCarrier === "string" ? body.shippingCarrier.trim() : "";
  const carrier = rawCarrier || shippingCarriers[0];
  if (carrier.length > 60 || /[\p{Cc}<>]/u.test(carrier)) {
    throw new OrderError("物流承运商不能超过 60 个字符，且不能包含控制字符或尖括号。", 422);
  }
  const rawTracking = typeof body.trackingNo === "string" ? body.trackingNo.trim().toUpperCase() : "";
  if (rawTracking && !/^[A-Z0-9-]{4,64}$/.test(rawTracking)) {
    throw new OrderError("运单号须为 4–64 位字母、数字或连字符，也可留空自动生成。", 422);
  }
  return {
    shippingCarrier: carrier,
    trackingNo: rawTracking || generateTrackingNo()
  };
}

function buildOrderTimeline(order) {
  const cancelled = order.orderStatus === "cancelled";
  const isPaid = order.paymentStatus === "paid";
  const isShipped = ["shipped", "completed"].includes(order.orderStatus);
  const isCompleted = order.orderStatus === "completed";

  const steps = cancelled
    ? [
        { code: "01", label: "已下单", time: order.createdAt || "", hint: "已创建订单", state: "done" },
        {
          code: "×",
          label: "已取消",
          time: order.cancelledAt || "",
          hint: order.cancelReason === "timeout" ? "超时自动关闭" : "已关闭订单",
          state: "cancelled"
        }
      ]
    : [
        { code: "01", label: "已下单", time: order.createdAt || "", hint: "已锁库存", state: "done" },
        {
          code: "02",
          label: "已支付",
          time: isPaid ? order.paidAt || "" : "",
          hint: isPaid ? "模拟支付成功" : "待模拟支付",
          state: isPaid ? "done" : "current"
        },
        {
          code: "03",
          label: "已发货",
          time: isShipped ? order.shippedAt || "" : "",
          hint: isShipped ? order.shippingCarrier || "商家已出库" : isPaid ? "待商家发货" : "等待支付",
          state: isShipped ? "done" : isPaid ? "current" : "upcoming"
        },
        {
          code: "04",
          label: "已完成",
          time: isCompleted ? order.completedAt || "" : "",
          hint: isCompleted ? "已收货可评价" : isShipped ? "运输中·待收货" : "等待收货",
          state: isCompleted ? "done" : isShipped ? "current" : "upcoming"
        }
      ];

  // 最新动态排在最上方，符合电商物流追踪阅读习惯。
  const events = [];
  if (isCompleted) {
    events.push({
      title: "已确认收货 · 订单完成",
      time: order.completedAt || "",
      detail: "订单已完成交易闭环，可在订单列表中为商品提交评分与评价。",
      tone: "done"
    });
  }
  if (isShipped) {
    if (!isCompleted) {
      events.push({
        title: "包裹运输派送中（课程演示物流）",
        time: order.shippedAt || "",
        detail: "商品已由承运商揽收发出，收到后可点击上方“确认收货并评价”。",
        tone: "current"
      });
    }
    const carrierText = order.shippingCarrier || shippingCarriers[0];
    const trackingText = order.trackingNo ? `运单号 ${order.trackingNo}` : "暂未登记运单号";
    const emailNote = order.shipmentEmailStatus === "sent" ? " · 发货确认邮件已提交 SMTP" : "";
    events.push({
      title: "商家已确认发货",
      time: order.shippedAt || "",
      detail: `${carrierText} · ${trackingText}${emailNote}`,
      tone: "done"
    });
  }
  if (isPaid) {
    const payNo = order.payment?.paymentNo ? `支付单号 ${order.payment.paymentNo} · ` : "";
    events.push({
      title: order.orderStatus === "confirmed" ? "已完成模拟支付 · 等待商家发货" : "已完成模拟支付",
      time: order.paidAt || "",
      detail: `${payNo}模拟实付 ¥${order.total}（课程模拟，不涉及真实扣款）。`,
      tone: order.orderStatus === "confirmed" ? "current" : "done"
    });
  }
  if (cancelled) {
    events.push({
      title: order.cancelReason === "timeout" ? "订单超时未支付，系统自动关闭" : "顾客主动取消订单",
      time: order.cancelledAt || "",
      detail: "下单时扣减的商品库存已自动回补，未核销兑换码已释放。",
      tone: "cancelled"
    });
  }
  events.push({
    title: "订单已创建",
    time: order.createdAt || "",
    detail: `订单编号 ${order.orderNo}，已保存商品价格与收货快照并锁定库存。`,
    tone: order.orderStatus === "pending" ? "current" : "done"
  });

  return { steps, events, cancelled };
}

module.exports = {
  orderFilters,
  shippingCarriers,
  readOrderOptions,
  orderListUrl,
  orderUrl,
  reviewUrl,
  orderPagination,
  generateTrackingNo,
  shippingLogisticsInput,
  buildOrderTimeline
};
