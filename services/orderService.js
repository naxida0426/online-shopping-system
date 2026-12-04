const { randomUUID } = require("node:crypto");
const { getPool } = require("../config/db");
const { withUserTransaction } = require("../config/transaction");
const { unavailableReason } = require("./cartService");
const { attachOrderReviews } = require("./reviewService");
const { cartFingerprint, shippingInput, validCheckoutToken } = require("../utils/checkout");
const { toCents, formatCents } = require("../utils/money");
const { isValidProductId } = require("../utils/catalog");
const { readOrderOptions, orderPagination, buildOrderTimeline } = require("../utils/orders");
const { OrderError } = require("../utils/order-error");
const { paymentTimeoutSeconds } = require("../config/orders");
const { expireOrders } = require("./orderExpiryService");
const { flashPrice } = require("../utils/promotions");

const MAX_ORDER_CENTS = 999999999999n; // orders.total_amount DECIMAL(12,2)

async function createOrder(userId, token, draft, shipping) {
  if (!validCheckoutToken(token)) throw new OrderError("结算表单已失效，请重新核对购物车。");
  const { values, errors } = shippingInput(shipping);
  if (errors.length) throw new OrderError(errors.join(" "), 422);
  return withUserTransaction(userId, async connection => {
    // 先检查幂等结果，重试时即使购物车已经清空也返回原订单。
    const [[existing]] = await connection.execute("SELECT id FROM orders WHERE user_id = ? AND checkout_token = ?", [userId, token]);
    if (existing) return existing.id;
    if (!draft || draft.token !== token || typeof draft.fingerprint !== "string") {
      throw new OrderError("结算表单已失效，请重新核对购物车。");
    }
    const [cartRows] = await connection.execute(
      "SELECT id, product_id, quantity, flash_offer_id, flash_quantity FROM cart_items WHERE user_id = ? ORDER BY product_id",
      [userId]
    );
    if (!cartRows.length) throw new OrderError("购物车为空，请先选择商品。");

    // Lock all activity rows before products, matching flash add/rotation.
    const offerIds = [...new Set(cartRows.map(item => item.flash_offer_id).filter(Boolean))].sort((a, b) => a - b);
    const activeOffers = new Set();
    for (const offerId of offerIds) {
      const [[offer]] = await connection.execute("SELECT id, expires_at > NOW() AS active FROM flash_offers WHERE id = ? FOR SHARE", [offerId]);
      if (offer?.active) activeOffers.add(offerId);
    }

    const fingerprintItems = [];
    const orderLines = [];
    const stockDeductions = [];
    let total = 0n;
    let flashDiscount = 0n;

    // 商品按 ID 顺序锁定，分类使用共享锁，避免不同订单交叉等待商品锁。
    for (const item of cartRows) {
      const [[product]] = await connection.execute(
        `SELECT p.name, p.price, p.stock, p.status, p.deleted_at, c.is_active FROM products p
         JOIN categories c ON c.id = p.category_id WHERE p.id = ? FOR UPDATE OF p FOR SHARE OF c`,
        [item.product_id]
      );
      if (!product) throw new OrderError("商品已不存在，请返回购物车调整。");
      const reason = unavailableReason(product, item.quantity);
      if (reason) throw new OrderError(`${reason}，订单未创建，请返回购物车调整。`);

      const discountedPrice = flashPrice(product.price);
      const activeFlashQty =
        item.flash_offer_id && activeOffers.has(item.flash_offer_id)
          ? Math.min(item.quantity, Number(item.flash_quantity || 0))
          : 0;
      const regularQty = item.quantity - activeFlashQty;
      const flashSubtotal = toCents(discountedPrice) * BigInt(activeFlashQty);
      const regularSubtotal = toCents(product.price) * BigInt(regularQty);
      const lineSubtotal = flashSubtotal + regularSubtotal;

      flashDiscount += (toCents(product.price) - toCents(discountedPrice)) * BigInt(activeFlashQty);
      total += lineSubtotal;
      if (lineSubtotal > MAX_ORDER_CENTS || total > MAX_ORDER_CENTS) {
        throw new OrderError("订单金额超出系统范围，请减少商品数量。", 422);
      }

      const fullFlash = activeFlashQty > 0 && regularQty === 0;
      fingerprintItems.push({
        id: item.id,
        productId: item.product_id,
        name: product.name,
        price: fullFlash ? discountedPrice : product.price,
        quantity: item.quantity,
        flashQuantity: activeFlashQty
      });

      stockDeductions.push({ productId: item.product_id, quantity: item.quantity });
      if (activeFlashQty > 0) {
        orderLines.push({
          productId: item.product_id,
          name: product.name,
          price: discountedPrice,
          quantity: activeFlashQty,
          subtotal: formatCents(flashSubtotal)
        });
      }
      if (regularQty > 0) {
        orderLines.push({
          productId: item.product_id,
          name: product.name,
          price: product.price,
          quantity: regularQty,
          subtotal: formatCents(regularSubtotal)
        });
      }
    }

    if (cartFingerprint(fingerprintItems) !== draft.fingerprint) {
      throw new OrderError("商品价格或购物车已变化，请核对本页后再次提交。");
    }

    const orderNo = `SG${randomUUID().replaceAll("-", "").slice(0, 30)}`;
    const [order] = await connection.execute(
      `INSERT INTO orders (order_no, user_id, checkout_token, total_amount, recipient_name, recipient_phone, recipient_address, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ? SECOND))`,
      [orderNo, userId, token, formatCents(total), values.recipientName, values.recipientPhone, values.recipientAddress, paymentTimeoutSeconds()]
    );
    if (flashDiscount > 0n) {
      await connection.execute("INSERT INTO order_promotions(order_id, items_amount, flash_discount) VALUES(?, ?, ?)", [
        order.insertId,
        formatCents(total),
        formatCents(flashDiscount)
      ]);
    }
    for (const deduction of stockDeductions) {
      const [stock] = await connection.execute(
        "UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ? AND status = 'active' AND deleted_at IS NULL",
        [deduction.quantity, deduction.productId, deduction.quantity]
      );
      if (stock.affectedRows !== 1) throw new OrderError("库存发生变化，订单未创建，请重新确认。");
    }
    for (const line of orderLines) {
      await connection.execute(
        "INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, subtotal) VALUES (?, ?, ?, ?, ?, ?)",
        [order.insertId, line.productId, line.name, line.price, line.quantity, line.subtotal]
      );
    }
    await connection.execute("DELETE FROM cart_items WHERE user_id = ?", [userId]);
    return order.insertId;
  });
}

const orderColumns = `o.id, o.order_no AS orderNo, o.total_amount AS total, o.order_status AS orderStatus,
  o.payment_status AS paymentStatus, o.created_at AS createdAt, o.paid_at AS paidAt, o.shipped_at AS shippedAt,
  o.completed_at AS completedAt, o.shipping_carrier AS shippingCarrier, o.tracking_no AS trackingNo, o.cancelled_at AS cancelledAt,
  o.expires_at AS expiresAt, o.cancel_reason AS cancelReason,
  GREATEST(0, TIMESTAMPDIFF(SECOND, CURRENT_TIMESTAMP, o.expires_at)) AS remainingSeconds`;

async function getOrders(userId, input = {}) {
  await expireOrders({ userId });
  const options = readOrderOptions(input);
  const conditions = ["o.user_id = ?"];
  const params = [userId];
  const filters = {
    unpaid: "o.order_status = 'pending' AND o.payment_status = 'unpaid'",
    confirmed: "o.order_status = 'confirmed' AND o.payment_status = 'paid'",
    paid: "o.payment_status = 'paid' AND o.order_status <> 'cancelled'",
    shipped: "o.order_status = 'shipped' AND o.payment_status = 'paid'",
    completed: "o.order_status = 'completed' AND o.payment_status = 'paid'",
    cancelled: "o.order_status = 'cancelled'"
  };
  if (filters[options.status]) conditions.push(filters[options.status]);
  if (options.query) {
    conditions.push("o.order_no LIKE ? ESCAPE '!'");
    params.push(`%${options.query.replace(/[!%_]/g, "!$&")}%`);
  }
  const where = `FROM orders o WHERE ${conditions.join(" AND ")}`;
  const [[count]] = await getPool().execute(`SELECT COUNT(*) AS total ${where}`, params);
  const pagination = orderPagination(Number(count.total), options.page);
  const [orders] = await getPool().execute(
    `SELECT ${orderColumns} ${where} ORDER BY o.id DESC LIMIT ? OFFSET ?`,
    [...params, String(pagination.pageSize), String((pagination.page - 1) * pagination.pageSize)]
  );
  await attachOrderReviews(userId, orders);
  return { orders, pagination, ...options, page: pagination.page };
}

async function getOwnOrder(userId, id) {
  if (!["string", "number"].includes(typeof id) || !isValidProductId(id)) return null;
  await expireOrders({ userId, orderId: Number(id) });
  const [[order]] = await getPool().execute(
    `SELECT ${orderColumns}, COALESCE(d.items_amount, o.total_amount) AS itemsAmount,
     COALESCE(d.flash_discount, 0.00) AS flashDiscount, COALESCE(d.coupon_discount, 0.00) AS couponDiscount, d.coupon_code AS couponCode,
     o.recipient_name AS recipientName, o.recipient_phone AS recipientPhone,
     o.recipient_address AS recipientAddress, p.payment_no AS paymentNo, p.amount AS paymentAmount,
     p.status AS recordStatus, p.paid_at AS recordPaidAt, e.status AS emailStatus, e.attempts AS emailAttempts,
     se.status AS shipmentEmailStatus, se.attempts AS shipmentEmailAttempts
     FROM orders o
     LEFT JOIN payments p ON p.order_id = o.id
     LEFT JOIN order_emails e ON e.order_id = o.id
     LEFT JOIN order_shipment_emails se ON se.order_id = o.id
     LEFT JOIN order_promotions d ON d.order_id = o.id
     WHERE o.id = ? AND o.user_id = ?`,
    [Number(id), userId]
  );
  if (!order) return null;
  const [items] = await getPool().execute(
    `SELECT product_id AS productId, product_name AS name, unit_price AS price, quantity, subtotal
     FROM order_items WHERE order_id = ? ORDER BY id`,
    [order.id]
  );
  const { paymentNo, paymentAmount, recordStatus, recordPaidAt, ...details } = order;
  const result = {
    ...details,
    originalAmount: formatCents(toCents(order.itemsAmount) + toCents(order.flashDiscount)),
    items,
    canReceive: order.orderStatus === "shipped" && order.paymentStatus === "paid",
    canPay: order.orderStatus === "pending" && order.paymentStatus === "unpaid",
    payment: paymentNo ? { paymentNo, amount: paymentAmount, status: recordStatus, paidAt: recordPaidAt } : null
  };
  result.timeline = buildOrderTimeline(result);
  return result;
}

async function confirmReceipt(userId, id) {
  if (!["string", "number"].includes(typeof id) || !isValidProductId(id)) {
    throw new OrderError("订单不存在或不属于当前账号。", 404);
  }
  return withUserTransaction(userId, async connection => {
    const [[order]] = await connection.execute(
      "SELECT order_no, order_status, payment_status FROM orders WHERE id = ? AND user_id = ? FOR UPDATE",
      [Number(id), userId]
    );
    if (!order) throw new OrderError("订单不存在或不属于当前账号。", 404);
    if (order.order_status === "completed" && order.payment_status === "paid") return { orderNo: order.order_no, already: true };
    if (order.order_status !== "shipped" || order.payment_status !== "paid") {
      throw new OrderError("只能确认本人已支付、已发货订单的收货。");
    }
    await connection.execute("UPDATE orders SET order_status = 'completed', completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP) WHERE id = ? AND user_id = ?", [Number(id), userId]);
    return { orderNo: order.order_no, already: false };
  });
}

module.exports = { createOrder, getOrders, getOwnOrder, confirmReceipt, OrderError, MAX_ORDER_CENTS };
