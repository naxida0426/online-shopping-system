const express = require("express");
const { randomUUID } = require("node:crypto");
const { getCart } = require("../services/cartService");
const { createOrder, getOrders, getOwnOrder, confirmReceipt, MAX_ORDER_CENTS } = require("../services/orderService");
const { OrderError } = require("../utils/order-error");
const { simulatePayment, cancelOrder } = require("../services/paymentService");
const { deliverOrderEmail, deliverShipmentEmail } = require("../services/mailService");
const { applyCode } = require("../services/promotionService");
const { readOrderOptions, orderFilters, orderListUrl, orderUrl, reviewUrl } = require("../utils/orders");
const { createReview, reviewInput, ReviewError } = require("../services/reviewService");
const { shippingInput, cartFingerprint } = require("../utils/checkout");
const { toCents } = require("../utils/money");
const { pageTitle } = require("../utils/http");
const { requireCustomer } = require("../middleware/auth");
const { verifyCsrf, sessionAction } = require("../utils/auth");
const { listAddresses, getAddress } = require("../services/addressService");

const router = express.Router();

router.use(["/checkout", "/orders"], requireCustomer);

const orderLabels = { pending: "待确认", confirmed: "未发货", shipped: "已发货", completed: "已完成", cancelled: "已取消" };
const paymentLabels = { unpaid: "未支付", paid: "已支付", cancelled: "已取消", refunded: "已退款" };
router.use((req, res, next) => {
  Object.assign(res.locals, {
    orderLabels,
    paymentLabels,
    orderFilters,
    orderListUrl,
    orderUrl,
    recordLabels: { pending: "处理中", succeeded: "模拟支付成功", cancelled: "已取消", failed: "未成功", refunded: "已退款" },
    emailLabels: {
      pending: "等待发送",
      sending: "正在发送",
      sent: "SMTP 已接受，实际送达以收件箱为准",
      skipped: "SMTP 未配置，尚未验证发送",
      failed: "发送失败，可稍后重试"
    }
  });
  next();
});

async function renderCheckout(req, res, { status = 200, errors = [], values = {} } = {}) {
  const [cart, addresses] = await Promise.all([getCart(req.user.id), listAddresses(req.user.id)]);
  res.locals.cartQuantity = cart.quantity;
  const blocked = !cart.items.length || cart.unavailableCount > 0 || toCents(cart.total) > MAX_ORDER_CENTS;
  let token = "";
  if (!blocked) {
    const fingerprint = cartFingerprint(cart.items);
    if (req.session.checkoutDraft?.fingerprint !== fingerprint) {
      req.session.checkoutDraft = { token: randomUUID(), fingerprint };
    }
    token = req.session.checkoutDraft.token;
    await sessionAction(req, "save");
  }
  if (req.method === "GET") {
    if (req.query.address !== undefined) {
      try {
        values = await getAddress(req.user.id, req.query.address);
      } catch (error) {
        if (error.status === 404) throw new OrderError(error.message, 404);
        throw error;
      }
    } else {
      values = addresses.find(address => address.isDefault) || {};
    }
  }
  res.status(status).render("orders/checkout", {
    title: pageTitle("确认订单"),
    activePage: "orders",
    query: "",
    cart,
    token,
    blocked,
    errors,
    values,
    addresses
  });
}

router.get("/checkout", async (req, res, next) => {
  try {
    await renderCheckout(req, res);
  } catch (error) {
    if (!(error instanceof OrderError)) return next(error);
    res.status(error.status).render("message", {
      title: pageTitle("地址不可用"),
      icon: "info",
      message: "地址不可用",
      description: error.message,
      activePage: "orders",
      query: "",
      actionUrl: "/checkout",
      actionLabel: "返回结算"
    });
  }
});

async function renderHistory(req, res, { status = 200, reviewFeedback = null } = {}) {
  const history = await getOrders(req.user.id, req.query);
  const reviewedItem = req.session.reviewedItem || null;
  const receiptNotice = req.session.receiptNotice || "";
  if (receiptNotice || reviewedItem) {
    delete req.session.receiptNotice;
    delete req.session.reviewedItem;
    await sessionAction(req, "save");
  }
  res.status(status).render("orders/index", {
    title: pageTitle("我的订单"),
    activePage: "orders",
    query: "",
    orders: history.orders,
    pagination: history.pagination,
    browse: history,
    reviewFeedback,
    reviewedItem,
    reviewUrl,
    receiptNotice
  });
}

router.get("/orders", (req, res) => renderHistory(req, res));

router.post("/orders/:id/items/:itemId/review", verifyCsrf, async (req, res, next) => {
  try {
    await createReview(req.user.id, req.params.id, req.params.itemId, req.body);
    req.session.reviewedItem = Number(req.params.itemId);
    await sessionAction(req, "save");
    res.redirect(303, orderListUrl(readOrderOptions(req.query)));
  } catch (error) {
    if (!(error instanceof ReviewError)) return next(error);
    if (error.status === 404) {
      return res.status(404).render("message", {
        title: pageTitle("订单商品不存在"),
        icon: "info",
        message: "订单商品不存在",
        description: error.message,
        activePage: "orders",
        query: "",
        actionUrl: "/orders?status=completed",
        actionLabel: "返回已完成订单"
      });
    }
    return renderHistory(req, res, {
      status: error.status,
      reviewFeedback: {
        orderId: Number(req.params.id),
        itemId: Number(req.params.itemId),
        values: reviewInput(req.body).values,
        error: error.message
      }
    });
  }
});

async function renderOrder(req, res, { status = 200, errorMessage = "", view = "show" } = {}) {
  const order = await getOwnOrder(req.user.id, req.params.id);
  if (!order) {
    return res.status(404).render("message", {
      title: pageTitle("订单未找到"),
      icon: "info",
      message: "无法查看这笔订单",
      description: "订单不存在或不属于当前账号。",
      activePage: "orders",
      query: "",
      actionUrl: "/orders",
      actionLabel: "返回我的订单"
    });
  }
  const browse = readOrderOptions(req.query);
  if (view !== "show" && !(view === "receive" ? order.canReceive : order.canPay)) {
    if (errorMessage) {
      req.session.orderNotice = { id: order.id, text: errorMessage };
      await sessionAction(req, "save");
    }
    return res.redirect(303, orderUrl(order.id, browse));
  }
  const notice = req.session.orderNotice?.id === order.id ? req.session.orderNotice.text : "";
  if (notice) {
    delete req.session.orderNotice;
    await sessionAction(req, "save");
  }
  const viewTitle = view === "pay" ? "模拟支付" : view === "cancel" ? "取消订单" : view === "receive" ? "确认收货" : "订单详情";
  res.status(status).render(`orders/${view}`, {
    title: pageTitle(viewTitle),
    activePage: "orders",
    query: "",
    order,
    browse,
    notice,
    errorMessage
  });
}

router.get("/orders/:id", (req, res) => renderOrder(req, res));
router.get("/orders/:id/pay", (req, res) => renderOrder(req, res, { view: "pay" }));
router.get("/orders/:id/cancel", (req, res) => renderOrder(req, res, { view: "cancel" }));
router.get("/orders/:id/receive", (req, res) => renderOrder(req, res, { view: "receive" }));

router.post("/orders/:id/receive", verifyCsrf, async (req, res, next) => {
  try {
    if (req.body.confirmReceipt !== "yes") throw new OrderError("请先确认已收到全部商品。", 422);
    const result = await confirmReceipt(req.user.id, req.params.id);
    req.session.receiptNotice = result.already ? "该订单已完成，可以评价。" : "收货已确认，可在下方评价商品。";
    await sessionAction(req, "save");
    res.redirect(303, orderListUrl({ status: "completed", query: result.orderNo }));
  } catch (error) {
    if (error instanceof OrderError) return renderOrder(req, res, { status: error.status, errorMessage: error.message });
    next(error);
  }
});

const notices = {
  coupon_applied: "兑换码已应用，支付金额已更新。",
  order_expired: "订单已超时自动关闭，库存已恢复，请重新下单。",
  paid: "模拟支付成功，未发生真实扣款。请等待管理员发货。",
  already_paid: "此前已完成模拟支付，未重复处理。",
  payment_cancelled: "已取消本次支付，订单仍待支付；取消订单才会恢复库存。",
  order_cancelled: "订单已取消，库存已恢复。",
  already_cancelled: "此前已取消，未重复恢复库存。"
};

function orderAction(work, sendEmail = false) {
  return async (req, res, next) => {
    try {
      const result = await work(req);
      let text = notices[result] || "操作已完成。";
      if (sendEmail && ["paid", "already_paid"].includes(result)) {
        if (process.env.MAIL_ENABLED === "true") {
          // 启用真实 SMTP 时采用非阻塞异步投递，避免外网抖动拖慢支付响应。
          void deliverOrderEmail(req.user.id, Number(req.params.id)).catch(() => {});
          text += " 确认邮件正在后台发送，可稍后刷新查看状态。";
        } else {
          const email = await deliverOrderEmail(req.user.id, Number(req.params.id)).catch(() => "failed");
          if (email !== "sent") text += " 邮件尚未确认发送，请查看下方邮件状态。";
        }
      }
      req.session.orderNotice = { id: Number(req.params.id), text };
      await sessionAction(req, "save");
      res.redirect(303, orderUrl(req.params.id, readOrderOptions(req.query)));
    } catch (error) {
      if (error instanceof OrderError) return renderOrder(req, res, { status: error.status, errorMessage: error.message });
      next(error);
    }
  };
}

router.post("/orders/:id/pay", verifyCsrf, orderAction(req => simulatePayment(req.user.id, req.params.id, req.body.outcome), true));

router.post("/orders/:id/coupon", verifyCsrf, async (req, res, next) => {
  const view = req.body.returnView === "show" ? "show" : "pay";
  try {
    const result = await applyCode(req.user.id, req.params.id, req.body.couponCode);
    req.session.orderNotice = {
      id: Number(req.params.id),
      text: result === "order_expired" ? "订单已超时关闭。" : "兑换码已应用，支付金额已更新。"
    };
    await sessionAction(req, "save");
    res.redirect(303, orderUrl(req.params.id, readOrderOptions(req.query), result === "order_expired" || view === "show" ? "" : "pay"));
  } catch (error) {
    if (error instanceof OrderError) return renderOrder(req, res, { status: error.status, errorMessage: error.message, view });
    next(error);
  }
});

router.post(
  "/orders/:id/cancel",
  verifyCsrf,
  orderAction(req => {
    if (req.body.confirmCancel !== "yes") throw new OrderError("请先查看说明，再确认取消订单。", 422);
    return cancelOrder(req.user.id, req.params.id);
  })
);

router.post("/orders/:id/email", verifyCsrf, async (req, res) => {
  const order = await getOwnOrder(req.user.id, req.params.id);
  if (!order || order.paymentStatus !== "paid") {
    return renderOrder(req, res, { status: order ? 409 : 404, errorMessage: "只能重试本人已支付订单的确认邮件。" });
  }
  const result = await deliverOrderEmail(req.user.id, order.id).catch(() => "failed");
  req.session.orderNotice = {
    id: order.id,
    text:
      result === "sent"
        ? "SMTP 已接受此邮件，实际送达请检查收件箱。"
        : "邮件未确认发送。请检查 SMTP 配置，重试间隔 60 秒，最多 5 次。"
  };
  await sessionAction(req, "save");
  res.redirect(303, orderUrl(order.id, readOrderOptions(req.query)));
});

router.post("/orders/:id/shipment-email", verifyCsrf, async (req, res) => {
  const order = await getOwnOrder(req.user.id, req.params.id);
  if (!order || order.paymentStatus !== "paid" || !["shipped", "completed"].includes(order.orderStatus)) {
    return renderOrder(req, res, { status: order ? 409 : 404, errorMessage: "只能重试本人已发货订单的发货确认邮件。" });
  }
  const result = await deliverShipmentEmail(req.user.id, order.id).catch(() => "failed");
  req.session.orderNotice = {
    id: order.id,
    text:
      result === "sent"
        ? "SMTP 已接受发货确认邮件，实际送达请检查收件箱。"
        : "发货确认邮件未确认发送。请检查 SMTP 配置，重试间隔 60 秒，最多 5 次。"
  };
  await sessionAction(req, "save");
  res.redirect(303, orderUrl(order.id, readOrderOptions(req.query)));
});

router.post("/orders", verifyCsrf, async (req, res, next) => {
  const { values, errors } = shippingInput(req.body);
  if (errors.length) return renderCheckout(req, res, { status: 422, errors, values });
  try {
    const id = await createOrder(req.user.id, req.body.checkoutToken, req.session.checkoutDraft, values);
    if (req.session.checkoutDraft?.token === req.body.checkoutToken) {
      delete req.session.checkoutDraft;
      await sessionAction(req, "save");
    }
    res.redirect(303, `/orders/${id}`);
  } catch (error) {
    if (error instanceof OrderError) return renderCheckout(req, res, { status: error.status, errors: [error.message], values });
    next(error);
  }
});

module.exports = router;
