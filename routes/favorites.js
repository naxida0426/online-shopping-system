const express = require("express");
const { requireCustomer } = require("../middleware/auth");
const { verifyCsrf, safeReturnTo } = require("../utils/auth");
const { wantsJson, pageTitle } = require("../utils/http");
const { listFavorites, setFavorite, FavoriteError } = require("../services/favoriteService");

const router = express.Router();
router.use(requireCustomer);

router.get("/", async (req, res) => {
  const result = await listFavorites(req.user.id, req.query.page);
  if (wantsJson(req)) return res.json(result);
  res.render("favorites/index", {
    title: pageTitle("我的收藏"),
    activePage: "account",
    query: "",
    ...result
  });
});

router.post("/:productId", verifyCsrf, async (req, res, next) => {
  try {
    const isFavorite = await setFavorite(req.user.id, req.params.productId, req.body.action);
    if (wantsJson(req)) return res.json({ isFavorite, productId: Number(req.params.productId) });
    res.redirect(303, safeReturnTo(req.body.returnTo));
  } catch (error) {
    if (!(error instanceof FavoriteError)) return next(error);
    if (wantsJson(req)) return res.status(error.status).json({ message: error.message });
    res.status(error.status).render("message", {
      title: pageTitle("收藏操作未完成"),
      message: "收藏操作未完成",
      description: error.message,
      icon: "info",
      activePage: "account",
      query: "",
      actionUrl: "/account/favorites",
      actionLabel: "返回我的收藏"
    });
  }
});

module.exports = router;
