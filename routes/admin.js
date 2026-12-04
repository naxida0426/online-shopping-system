const express = require("express");
const admin = require("../services/adminService");
const { OrderError } = require("../utils/order-error");
const { productInput } = require("../utils/admin");
const { wantsJson, pageTitle } = require("../utils/http");
const { requireAdmin } = require("../middleware/auth");
const { verifyCsrf } = require("../utils/auth");
const { parseProductImage, validateProductImage, saveProductImage, discardProductImage } = require("../middleware/productImage");

const router = express.Router();
router.use(requireAdmin);
router.use((req, res, next) => {
  res.locals.activePage = "admin";
  res.locals.query = "";
  res.locals.adminPage = req.path.startsWith("/products") ? "products" : req.path.startsWith("/orders") ? "orders" : "stats";
  res.locals.orderLabels = { pending: "待确认", confirmed: "未发货", shipped: "已发货", completed: "已完成", cancelled: "已取消" };
  res.locals.paymentLabels = { unpaid: "未支付", paid: "已支付", cancelled: "已取消", refunded: "已退款" };
  res.locals.adminPageUrl = (base, options, page) => {
    const p = new URLSearchParams();
    if (options.query) p.set("q", options.query);
    if (options.status !== "all") p.set("status", options.status);
    if (page > 1) p.set("page", page);
    return `${base}${p.size ? `?${p}` : ""}`;
  };
  next();
});

router.get("/", (req, res) => res.redirect(303, "/admin/stats"));
router.get("/products", async (req, res) =>
  res.render("admin/products", {
    title: pageTitle("商品管理"),
    ...(await admin.listProducts(req.user.id, req.query))
  })
);

async function productForm(req, res, id, { status = 200, errorMessage = "", values } = {}) {
  const stored = id
    ? await admin.getProduct(req.user.id, id)
    : {
        sku: "",
        name: "",
        categoryId: "",
        description: "",
        price: "0.00",
        stock: 0,
        imagePath: "/images/product-placeholder.svg",
        status: "inactive",
        tag: "精选好物",
        color: "sand",
        isDemo: false,
        version: ""
      };
  if (stored.status === "deleted") throw new OrderError("商品已软删除，不能直接编辑。", 404);
  res.status(status).render("admin/product-form", {
    title: pageTitle(`${id ? "编辑" : "新增"}商品`),
    id,
    values: values || stored,
    version: status === 422 && id ? req.body.version : stored.version,
    categories: await admin.categories(req.user.id),
    errorMessage
  });
}

router.get("/products/new", (req, res) => productForm(req, res, null));
router.get("/products/:id/edit", (req, res) => productForm(req, res, req.params.id));

function save(idFromReq) {
  return async (req, res, next) => {
    const id = idFromReq ? req.params.id : null;
    let uploadedImage;
    let previousImage;
    try {
      if (req.is("multipart/form-data")) {
        previousImage = id ? (await admin.getProduct(req.user.id, id)).imagePath : "/images/product-placeholder.svg";
        req.body.imagePath = previousImage;
        if (req.imageUploadError) throw req.imageUploadError;
        if (!req.file && !id) throw new OrderError("请选择商品图片。", 422);
        // 先校验图片内存字节与表单字段，再落盘写入，减少无效提交导致的磁盘读写。
        if (req.file) validateProductImage(req.file);
        const checked = productInput(req.body);
        if (checked.errors.length) throw new OrderError(checked.errors.join(" "), 422);
        if (req.file) {
          uploadedImage = await saveProductImage(req.file);
          req.body.imagePath = uploadedImage;
        }
      }
      await admin.saveProduct(req.user.id, id, req.body, req.body.version);
      res.redirect(303, "/admin/products");
    } catch (error) {
      if (uploadedImage) {
        await discardProductImage(uploadedImage).catch(() => console.error("[admin] 未能清理未保存的商品图片。"));
        req.body.imagePath = previousImage;
      }
      if (error instanceof OrderError && [422, 409].includes(error.status)) {
        return productForm(req, res, id, {
          status: error.status,
          errorMessage: error.message + (req.file ? " 新图片尚未保存，请重新选择。" : ""),
          values: error.status === 409 && id ? undefined : productInput(req.body).values
        });
      }
      next(error);
    }
  };
}

router.post("/products", parseProductImage, verifyCsrf, save(false));
router.post("/products/:id", parseProductImage, verifyCsrf, save(true));

router.get("/products/:id/delete", async (req, res) =>
  res.render("admin/product-delete", {
    title: pageTitle("确认软删除"),
    product: await admin.getProduct(req.user.id, req.params.id)
  })
);
router.post("/products/:id/delete", verifyCsrf, async (req, res) => {
  if (req.body.confirmDelete !== "yes") throw new OrderError("请在确认页面提交软删除。", 422);
  await admin.deleteProduct(req.user.id, req.params.id, req.body.version);
  res.redirect(303, "/admin/products");
});

router.get("/orders", async (req, res) =>
  res.render("admin/orders", {
    title: pageTitle("订单管理"),
    ...(await admin.listOrders(req.user.id, req.query))
  })
);
router.get("/orders/:id", async (req, res) =>
  res.render("admin/order", {
    title: pageTitle("后台订单详情"),
    order: await admin.adminOrder(req.user.id, req.params.id)
  })
);
router.post("/orders/:id/status", verifyCsrf, async (req, res) => {
  await admin.advanceOrder(req.user.id, req.params.id, req.body.nextStatus, req.body.expectedStatus);
  res.redirect(303, `/admin/orders/${encodeURIComponent(req.params.id)}`);
});

router.get("/stats", async (req, res) =>
  res.render("admin/stats", {
    title: pageTitle("销售统计"),
    stats: await admin.salesStats(req.user.id, req.query)
  })
);
router.get("/stats/data", async (req, res) => res.json(await admin.salesStats(req.user.id, req.query)));

router.use((error, req, res, next) => {
  if (!(error instanceof OrderError)) return next(error);
  if (wantsJson(req) || req.path === "/stats/data") {
    return res.status(error.status).json({ message: error.message });
  }
  res.status(error.status).render("message", {
    title: pageTitle("管理操作未完成"),
    icon: "info",
    message: "管理操作未完成",
    description: error.message,
    activePage: "admin",
    query: "",
    actionUrl: "/admin",
    actionLabel: "返回管理后台"
  });
});

module.exports = router;
