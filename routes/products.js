const express = require("express");
const { getProductList, getProductById } = require("../services/catalogService");
const { markFavorites } = require("../services/favoriteService");
const { getProductReviews } = require("../services/reviewService");
const { readBrowseOptions, readSortOption, catalogUrl, productUrl } = require("../utils/catalog");
const { pageTitle } = require("../utils/http");

const router = express.Router();

function reviewPageUrl(productId, options, sort, reviewPage) {
  const params = new URLSearchParams();
  if (options.query) params.set("q", options.query);
  if (options.category !== "all") params.set("category", options.category);
  if (sort === "asc" || sort === "desc") params.set("sort", sort);
  if (options.page > 1) params.set("page", String(options.page));
  if (reviewPage > 1) params.set("reviewPage", String(reviewPage));
  return `/products/${encodeURIComponent(productId)}${params.size ? `?${params}` : ""}`;
}

router.get("/partial", async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const options = readBrowseOptions(req.query);
  const sort = readSortOption(req.query);
  const activePage = req.query.base === "/" ? "home" : "products";
  try {
    const catalog = await getProductList({ ...options, sort });
    await markFavorites(req.user?.role === "admin" ? null : req.user?.id, catalog.products);
    const browseUrl = catalogUrl(options.query, catalog.category, catalog.pagination.page, catalog.sort);
    const currentUrl = activePage === "home" ? browseUrl.replace(/^\/products/, "/") : browseUrl;
    res.render("partials/product-grid", {
      activePage,
      currentUrl,
      query: options.query,
      ...catalog
    });
  } catch (error) {
    next(error);
  }
});

router.get("/", async (req, res, next) => {
  const options = readBrowseOptions(req.query);
  const sort = readSortOption(req.query);
  try {
    const catalog = await getProductList({ ...options, sort });
    await markFavorites(req.user?.role === "admin" ? null : req.user?.id, catalog.products);
    res.render("products/index", {
      title: options.query ? pageTitle(`${options.query} · 商品搜索`) : pageTitle("发现好物"),
      activePage: "products",
      query: options.query,
      ...catalog
    });
  } catch (error) {
    next(error);
  }
});

router.get("/:id", async (req, res, next) => {
  const options = readBrowseOptions(req.query);
  const sort = readSortOption(req.query);
  try {
    const product = await getProductById(req.params.id);
    if (!product) {
      return res.status(404).render("message", {
        title: pageTitle("商品未找到"),
        icon: "search",
        message: "这件好物暂时无法查看",
        description: "商品可能已下架、所在分类已停用，或链接地址有误。请返回列表看看其他好物。",
        activePage: "products",
        query: options.query,
        actionUrl: catalogUrl(options.query, options.category, options.page, sort),
        actionLabel: "返回商品列表"
      });
    }
    const [, feedback] = await Promise.all([
      markFavorites(req.user?.role === "admin" ? null : req.user?.id, [product]),
      getProductReviews(product.id, req.query.reviewPage)
    ]);
    res.render("products/show", {
      feedback,
      reviewPageUrl: page => reviewPageUrl(product.id, options, sort, page),
      title: pageTitle(product.name),
      activePage: "products",
      product,
      query: options.query,
      category: options.category,
      sort,
      loginUrl: `/login?next=${encodeURIComponent(productUrl(product.id, options.query, options.category, options.page, sort))}`,
      backUrl: catalogUrl(options.query, options.category, options.page, sort)
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
