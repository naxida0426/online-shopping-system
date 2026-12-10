function prepareProductImages(root = document) {
  root.querySelectorAll("img[data-product-image]").forEach(image => {
    if (image.dataset.fallbackReady) return;
    image.dataset.fallbackReady = "true";
    const fallback = () => {
      if (image.getAttribute("src") !== "/images/product-placeholder.svg") {
        image.src = "/images/product-placeholder.svg";
      }
    };
    image.addEventListener("error", fallback);
    if (image.complete && !image.naturalWidth) fallback();
  });
}

window.prepareProductImages = prepareProductImages;
prepareProductImages();

(() => {
  const toast = document.getElementById("lab-toast");
  let toastTimer;
  const tell = message => {
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 4000);
  };

  // 按当前登录用户隔离本地临时缓存的兑换码，避免同标签页切换账号串码。
  const userId = document.body?.dataset.userId || "";
  const couponStorageKey = userId ? `vibe-coupon:${userId}` : "";
  try {
    sessionStorage.removeItem("vibe-demo-coupon");
  } catch {}

  const saveCouponDraft = value => {
    if (!couponStorageKey) return;
    try {
      sessionStorage.setItem(couponStorageKey, value);
    } catch {}
  };
  const clearCouponDraft = () => {
    if (!couponStorageKey) return;
    try {
      sessionStorage.removeItem(couponStorageKey);
    } catch {}
  };

  async function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch {
        // 浏览器拒绝剪贴板 API 权限时平滑降级到 execCommand。
      }
    }
    const prevFocus = document.activeElement;
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.setAttribute("readonly", "");
    helper.style.position = "fixed";
    helper.style.top = "-9999px";
    document.body.append(helper);
    helper.focus();
    helper.select();
    helper.setSelectionRange(0, text.length);
    const ok = document.execCommand && document.execCommand("copy");
    helper.remove();
    if (prevFocus instanceof HTMLElement && prevFocus.isConnected) prevFocus.focus();
    if (!ok) throw new Error("copy failed");
  }

  const couponOutput = document.querySelector("[data-coupon-output]");
  let code = couponOutput?.dataset.couponCode || "";
  if (code) {
    if (couponOutput.dataset.couponRedeemed === "true") clearCouponDraft();
    else saveCouponDraft(code);
  }

  const appliedCoupon = document.querySelector("[data-applied-coupon]");
  if (appliedCoupon) clearCouponDraft();

  const drawForm = document.querySelector("[data-draw-coupon-form]");
  drawForm?.addEventListener("submit", async event => {
    event.preventDefault();
    const button = drawForm.querySelector("button");
    if (button.disabled) return;
    button.disabled = true;
    const feedback = document.querySelector("[data-draw-feedback]");
    if (feedback) feedback.textContent = "正在抽取…";
    try {
      const response = await fetch(drawForm.action, {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new URLSearchParams(new FormData(drawForm))
      });
      const isJson = response.headers.get("content-type")?.includes("application/json");
      if (response.status === 401 && isJson) {
        const data = await response.json();
        location.href = data.loginUrl || "/login?next=%2F";
        return;
      }
      if (response.redirected && new URL(response.url).pathname === "/login") {
        location.href = "/login?next=%2F";
        return;
      }
      if (!isJson) throw new Error("抽取失败，请刷新后重试。");
      const coupon = await response.json();
      if (!response.ok) throw new Error(coupon.message || "抽取失败，请刷新后重试。");
      code = coupon.code;
      if (couponOutput) {
        couponOutput.textContent = code;
        couponOutput.dataset.couponCode = code;
      }
      const copyButton = document.querySelector("[data-copy-coupon]");
      if (copyButton) copyButton.disabled = Boolean(coupon.redeemedAt);
      if (feedback) {
        feedback.textContent = coupon.redeemedAt ? "今日兑换码已使用。" : `已抽中 ¥${coupon.amount}，可在支付页抵扣。`;
      }
      button.textContent = "今日已领取";
      if (coupon.redeemedAt) clearCouponDraft();
      else saveCouponDraft(code);
    } catch (error) {
      const msg = error instanceof TypeError ? "网络连接失败，请稍后重试。" : (error.message || "抽取失败，请刷新后重试。");
      if (feedback) feedback.textContent = msg;
      button.disabled = false;
    }
  });

  document.querySelector("[data-copy-coupon]")?.addEventListener("click", async () => {
    if (!code) return;
    try {
      await copyText(code);
      tell("兑换码已复制。");
    } catch {
      tell("请选中兑换码手动复制。");
    }
  });

  const couponInput = document.getElementById("payment-coupon");
  if (couponInput && couponStorageKey) {
    try {
      const saved = sessionStorage.getItem(couponStorageKey);
      if (/^VIBE-[A-F0-9]{20}$/.test(saved || "")) couponInput.value = saved;
    } catch {}
  }

  let featuredRequest;
  function refreshFeatured() {
    if (featuredRequest) return featuredRequest;
    const current = document.querySelector(".hero-product");
    if (!current?.dataset.featuredId) return Promise.resolve();
    current.setAttribute("aria-busy", "true");
    featuredRequest = (async () => {
      try {
        const response = await fetch("/promotions/featured?exclude=" + encodeURIComponent(current.dataset.featuredId), {
          headers: { Accept: "text/html" },
          cache: "no-store"
        });
        if (!response.ok) throw new Error("featured refresh failed");
        const doc = new DOMParser().parseFromString(await response.text(), "text/html");
        const next = doc.querySelector(".hero-product");
        if (!next) throw new Error("invalid featured product");
        const node = document.importNode(next, true);
        current.replaceWith(node);
        prepareProductImages(node);
        try {
          if (node.dataset.featuredId) sessionStorage.setItem("vibe-featured-product", node.dataset.featuredId);
        } catch {}
      } finally {
        current.removeAttribute("aria-busy");
        featuredRequest = null;
      }
    })();
    return featuredRequest;
  }

  const initialFeatured = document.querySelector(".hero-product");
  if (initialFeatured?.dataset.featuredId) {
    let previous;
    try {
      previous = sessionStorage.getItem("vibe-featured-product");
    } catch {}
    if (previous === initialFeatured.dataset.featuredId) {
      refreshFeatured().catch(() => tell("主推商品更新失败，请刷新页面重试。"));
    } else {
      try {
        sessionStorage.setItem("vibe-featured-product", initialFeatured.dataset.featuredId);
      } catch {}
    }
  }

  // 闪购倒计时采用服务端剩余秒数锚定结束时间戳，兼顾防客户端静态时钟偏移与设备休眠唤醒自动校准。
  let flashTimer;
  let flashEndAt = 0;
  let rolloverScheduled = false;
  let rolloverRetries = 0;
  let flashRefreshInFlight = false;

  function renderFlashClock() {
    const clock = document.querySelector("[data-flash-countdown]");
    if (!clock) {
      clearInterval(flashTimer);
      flashTimer = undefined;
      return;
    }
    const seconds = Math.max(0, Math.ceil((flashEndAt - Date.now()) / 1000));
    clock.textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map(n => String(n).padStart(2, "0"))
      .join(":");
    if (seconds === 0) {
      clearInterval(flashTimer);
      flashTimer = undefined;
      document.querySelector("[data-flash-buy]")?.setAttribute("disabled", "");
      if (!rolloverScheduled && rolloverRetries < 2) {
        rolloverScheduled = true;
        rolloverRetries += 1;
        setTimeout(() => document.dispatchEvent(new CustomEvent("flash:refresh", { detail: { fromCart: false } })), 1500);
      }
    }
  }

  function startFlashClock() {
    clearInterval(flashTimer);
    flashTimer = undefined;
    rolloverScheduled = false;
    const clock = document.querySelector("[data-flash-countdown]");
    if (!clock) return;
    const remaining = Number(clock.dataset.remaining);
    if (Number.isFinite(remaining) && remaining >= 0) {
      flashEndAt = Date.now() + remaining * 1000;
      if (remaining > 0) rolloverRetries = 0;
    } else {
      const expiresAt = Number(clock.dataset.expiresAt);
      flashEndAt = Date.now() + Math.max(0, expiresAt - Date.now());
    }
    renderFlashClock();
    if (flashEndAt > Date.now()) {
      flashTimer = setInterval(renderFlashClock, 1000);
    }
  }

  if (document.querySelector(".flash-card")) {
    startFlashClock();
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) renderFlashClock();
    });
    document.addEventListener("flash:refresh", async event => {
      if (flashRefreshInFlight) return;
      flashRefreshInFlight = true;
      const fromCart = Boolean(event?.detail?.fromCart);
      const featuredRefresh = refreshFeatured().catch(() => tell("主推商品更新失败，请刷新页面重试。"));
      try {
        const response = await fetch("/promotions/flash", { headers: { Accept: "text/html" }, cache: "no-store" });
        if (!response.ok) throw new Error("refresh failed");
        const doc = new DOMParser().parseFromString(await response.text(), "text/html");
        const next = doc.querySelector(".flash-card");
        if (!next) throw new Error("invalid flash card");
        document.querySelector(".flash-card")?.replaceWith(document.importNode(next, true));
        document.querySelector("[data-flash-refresh-error]")?.setAttribute("hidden", "");
        startFlashClock();
      } catch {
        const note = document.querySelector("[data-flash-refresh-error]");
        if (note) {
          note.hidden = false;
          note.textContent = fromCart
            ? "商品已加入购物袋，闪购更新失败，请刷新查看下一件商品。"
            : "闪购更新失败，请刷新页面查看最新活动商品。";
        }
      } finally {
        await featuredRefresh;
        flashRefreshInFlight = false;
      }
    });
  }

  // 账户下拉菜单支持点击外部区域或按 Escape 关闭，提升键盘与桌面交互体验。
  document.addEventListener("click", event => {
    document.querySelectorAll("details.account-menu[open]").forEach(menu => {
      if (!menu.contains(event.target)) menu.removeAttribute("open");
    });
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    document.querySelectorAll("details.account-menu[open]").forEach(menu => {
      menu.removeAttribute("open");
      menu.querySelector("summary")?.focus();
    });
  });

  document.addEventListener("click", async event => {
    const copyTrigger = event.target.closest("[data-copy-text]");
    if (copyTrigger) {
      const value = copyTrigger.dataset.copyText || "";
      const label = copyTrigger.dataset.copyLabel || "内容";
      if (!value) return;
      try {
        await copyText(value);
        tell(`${label}已复制。`);
      } catch {
        tell(`请手动选中${label}复制。`);
      }
      return;
    }
    const jump = event.target.closest("[data-scroll-products]");
    if (jump && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) {
      event.preventDefault();
      document
        .getElementById("products")
        ?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      return;
    }
    const button = event.target.closest("[data-preview-color]");
    if (!button) return;
    const palette = button.closest(".preview-palette");
    const art = button.closest(".product-card,.modal-content,.detail-product")?.querySelector(".product-visual,.modal-product-image,.detail-art");
    if (!art || !palette) return;
    art.style.backgroundColor = button.dataset.previewColor;
    palette.querySelectorAll("button").forEach(control => {
      control.classList.toggle("selected", control === button);
      control.setAttribute("aria-pressed", String(control === button));
    });
    const label = palette.querySelector("[data-preview-label]");
    if (label) label.textContent = (button.getAttribute("aria-label") || "").replace("背景预览", "");
  });
})();
