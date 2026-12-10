const express = require("express");
const { requireCustomer } = require("../middleware/auth");
const { verifyCsrf } = require("../utils/auth");
const { wantsJson } = require("../utils/http");
const { issueCode, getFlashOffer } = require("../services/promotionService");
const { getRandomProduct } = require("../services/catalogService");

const router = express.Router();

router.get("/flash", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.render("partials/flash-card", { flashOffer: await getFlashOffer() });
});

router.get("/featured", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.render("partials/featured-product", {
    featured: await getRandomProduct(req.query.exclude),
    query: "",
    category: "all",
    sort: "default",
    pagination: { page: 1 }
  });
});

router.post("/codes", requireCustomer, verifyCsrf, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const coupon = await issueCode(req.user.id);
  if (wantsJson(req)) return res.json(coupon);
  res.redirect(303, "/");
});

module.exports = router;
