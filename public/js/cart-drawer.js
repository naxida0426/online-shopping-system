(() => {
  const drawer = document.getElementById("cart-drawer");
  if (!drawer || typeof drawer.showModal !== "function") return;
  const content = drawer.querySelector("[data-drawer-content]");
  const checkout = drawer.querySelector("[data-drawer-summary]");
  let busy = false;
  let opener;
  let dirtyOnCartPage = false;

  const getCsrf = () => drawer.dataset.csrf || document.querySelector('input[name="_csrf"]')?.value || "";

  const updateBadges = count => {
    const text = String(count);
    document.querySelectorAll(".site-header .cart-count,[data-drawer-count]").forEach(node => {
      node.textContent = text;
    });
    document.querySelectorAll(".site-header .cart-link").forEach(link => {
      link.setAttribute("aria-label", `购物袋，${text} 件商品`);
    });
  };

  const makeEl = (tag, attrs = {}, ...children) => {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "className") el.className = value;
      else if (key === "textContent") el.textContent = value;
      else if (key === "disabled") el.disabled = Boolean(value);
      else if (key === "required") el.required = Boolean(value);
      else if (key === "dataset") Object.assign(el.dataset, value);
      else el.setAttribute(key, String(value));
    }
    for (const child of children) {
      if (child !== undefined && child !== null && child !== false) el.append(child);
    }
    return el;
  };

  const renderLoginPrompt = loginUrl => {
    const nextUrl = loginUrl || `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
    const section = makeEl(
      "section",
      { className: "empty-state" },
      makeEl("h3", { textContent: "登录，装下你的灵感" }),
      makeEl("p", { textContent: "登录后可查看和同步购物袋。" }),
      makeEl("a", { href: nextUrl, className: "btn btn-brand", textContent: "登录 / 注册 ↗" })
    );
    content.replaceChildren(section);
    checkout.replaceChildren();
    checkout.hidden = true;
  };

  const renderCart = ({ cart, notice = "", message = "", csrfToken = "" }) => {
    if (csrfToken) drawer.dataset.csrf = csrfToken;
    const token = getCsrf();
    const fragment = document.createDocumentFragment();
    checkout.replaceChildren();
    checkout.hidden = true;

    if (notice) fragment.append(makeEl("div", { className: "alert alert-success", role: "status", textContent: notice }));
    if (message) {
      fragment.append(
        makeEl(
          "div",
          { className: "alert alert-danger", role: "alert" },
          makeEl("strong", { textContent: "操作未完成：" }),
          document.createTextNode(message)
        )
      );
    }

    if (!cart || !cart.items.length) {
      fragment.append(
        makeEl(
          "section",
          { className: "empty-state cart-empty" },
          makeEl("h3", { textContent: "购物车还是空的" }),
          makeEl("p", { textContent: "在商品列表或详情页选择数量，就能把喜欢的好物放进来。" }),
          makeEl("a", { href: "/products", className: "btn btn-brand", textContent: "去发现好物" })
        )
      );
    } else {
      const list = makeEl("section", { className: "cart-items drawer-items", "aria-label": "购物车商品" });
      for (const item of cart.items) {
        const headingId = `drawer-cart-name-${item.id}`;
        const qtyInputId = `drawer-quantity-${item.id}`;
        const copyNodes = [
          makeEl("h3", { id: headingId }, makeEl("a", { href: `/products/${item.productId}`, textContent: item.name }))
        ];
        if (item.isFlashSale) {
          const badgeText =
            item.regularQuantity > 0
              ? `闪购 8 折 × ${item.flashQuantity} 件（¥${item.flashPrice}），其余 ${item.regularQuantity} 件原价`
              : `闪购 8 折 · 原价 ¥${item.originalPrice}`;
          copyNodes.push(makeEl("span", { className: "cart-flash-badge", textContent: badgeText }));
        }
        if (item.flashExpired) {
          copyNodes.push(makeEl("p", { className: "cart-warning", textContent: "闪购已结束，当前为原价。" }));
        }
        copyNodes.push(
          makeEl("p", { className: "cart-sku", textContent: `编号：${item.sku}` }),
          makeEl("p", { className: "cart-unit" }, document.createTextNode("单价 "), makeEl("strong", { textContent: `¥${item.price}` }))
        );

        const mainRow = makeEl(
          "div",
          { className: "cart-item-main" },
          makeEl(
            "a",
            { className: "cart-image", href: `/products/${item.productId}` },
            makeEl("img", {
              src: item.image,
              alt: item.name,
              width: "112",
              height: "112",
              dataset: { productImage: "" }
            })
          ),
          makeEl("div", { className: "cart-item-copy" }, ...copyNodes)
        );

        const maxQty = Math.max(1, Number(item.maxQuantity) || 1);
        const qtyInput = makeEl("input", {
          id: qtyInputId,
          name: "quantity",
          className: "form-control",
          type: "number",
          min: "1",
          max: String(maxQty),
          step: "1",
          value: String(item.quantity),
          required: true,
          disabled: !item.canUpdate
        });
        const minusBtn = makeEl("button", {
          type: "button",
          textContent: "−",
          "aria-label": "减少数量",
          dataset: { cartStep: "-1" },
          disabled: !item.canUpdate || item.quantity <= 1
        });
        const plusBtn = makeEl("button", {
          type: "button",
          textContent: "+",
          "aria-label": "增加数量",
          dataset: { cartStep: "1" },
          disabled: !item.canUpdate || item.quantity >= maxQty
        });

        const qtyForm = makeEl(
          "form",
          { action: `/cart/items/${item.id}/quantity`, method: "post", className: "cart-quantity-form" },
          makeEl("div", { className: "drawer-stepper" }, minusBtn, qtyInput, plusBtn),
          makeEl("input", { type: "hidden", name: "_csrf", value: token }),
          makeEl("label", { for: qtyInputId, className: "visually-hidden", textContent: "数量" }),
          makeEl("button", { type: "submit", className: "btn btn-outline-brand btn-sm", disabled: !item.canUpdate, textContent: "更新" })
        );

        const lineTotal = makeEl(
          "div",
          { className: "cart-line-total" },
          makeEl("span", { textContent: "小计" }),
          makeEl("strong", { textContent: item.available ? `¥${item.subtotal}` : "暂不计入" })
        );

        const deleteForm = makeEl(
          "form",
          { action: `/cart/items/${item.id}/delete`, method: "post", className: "cart-delete-form" },
          makeEl("input", { type: "hidden", name: "_csrf", value: token }),
          makeEl("button", { type: "submit", className: "cart-delete", "aria-label": `删除${item.name}`, textContent: "删除" })
        );

        const article = makeEl(
          "article",
          { className: `cart-item${item.available ? "" : " cart-item-unavailable"}`, "aria-labelledby": headingId },
          mainRow,
          !item.available
            ? makeEl("p", {
                className: "cart-warning",
                textContent: `${item.reason}，暂不计入合计。${item.canUpdate ? "请减少数量后更新。" : "可删除这件商品。"}`
              })
            : null,
          makeEl("div", { className: "cart-item-actions" }, qtyForm, lineTotal, deleteForm)
        );
        list.append(article);
      }
      fragment.append(list);

      const summary = makeEl(
        "aside",
        { className: "cart-summary drawer-summary", "aria-label": "购物袋合计" },
        cart.unavailableCount
          ? makeEl("p", { className: "cart-warning", textContent: `${cart.unavailableCount} 种商品需调整，未计入合计。` })
          : null,
        makeEl(
          "div",
          { className: "cart-total" },
          makeEl("span", { textContent: "商品合计" }),
          makeEl("strong", { textContent: `¥${cart.total}` })
        ),
        cart.unavailableCount
          ? makeEl("button", { type: "button", className: "btn btn-brand w-100", disabled: true, textContent: "请先调整失效商品" })
          : makeEl("a", { className: "btn btn-brand w-100", href: "/checkout", textContent: "填写收货信息" })
      );
      checkout.append(summary);
      checkout.hidden = false;
    }

    const activeId = document.activeElement?.id || "";
    const wasInsideDrawer = drawer.contains(document.activeElement);
    content.replaceChildren(fragment);
    if (typeof window.prepareProductImages === "function") window.prepareProductImages(content);
    updateBadges(cart ? cart.quantity : 0);
    if (wasInsideDrawer && drawer.open) {
      const nextTarget =
        (activeId && document.getElementById(activeId)) ||
        drawer.querySelector(".drawer-close") ||
        drawer.querySelector("a,button,input");
      if (nextTarget instanceof HTMLElement) nextTarget.focus();
    }
  };

  const show = () => {
    if (drawer.open) return;
    opener = document.activeElement;
    drawer.showModal();
    document.body.classList.add("cart-drawer-open");
  };

  const showError = message => {
    content.querySelectorAll(".alert-danger, .drawer-loading").forEach(node => node.remove());
    const alert = makeEl("p", { className: "alert alert-danger", role: "alert", textContent: message });
    content.prepend(alert);
  };

  async function request(form) {
    if (busy) return;
    busy = true;
    content.setAttribute("aria-busy", "true");
    const submit = form?.querySelector('button[type="submit"]');
    const wasDisabled = submit?.disabled;
    if (submit) submit.disabled = true;
    try {
      const response = await fetch(
        form ? form.getAttribute("action") : "/cart",
        form
          ? { method: "POST", headers: { Accept: "application/json" }, body: new URLSearchParams(new FormData(form)) }
          : { headers: { Accept: "application/json" }, cache: "no-store" }
      );
      const isJson = response.headers.get("content-type")?.includes("application/json");
      if (response.status === 401 && isJson) {
        await response.json().catch(() => null);
        renderLoginPrompt(
          `/login?next=${encodeURIComponent(location.pathname + location.search)}`
        );
        return;
      }
      if (response.redirected && new URL(response.url).pathname === "/login") {
        renderLoginPrompt(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
        return;
      }
      if (!isJson) throw new Error("购物袋暂不可用，请打开完整购物车重试。");
      const data = await response.json();
      if (data.cart) {
        renderCart(data);
        if (form && (location.pathname === "/cart" || location.pathname === "/checkout")) dirtyOnCartPage = true;
      } else if (!response.ok) {
        throw new Error(data.message || "操作未完成，请重试。");
      }
      if ((response.ok || response.status === 409) && form?.elements.flashOfferId?.value) {
        document.dispatchEvent(new CustomEvent("flash:refresh", { detail: { fromCart: true } }));
      }
    } catch (error) {
      const msg = error instanceof TypeError ? "网络连接失败，请重试或打开完整购物车。" : (error.message || "网络连接失败，请重试或打开完整购物车。");
      showError(msg);
    } finally {
      busy = false;
      content.setAttribute("aria-busy", "false");
      if (submit?.isConnected) submit.disabled = wasDisabled;
    }
  }

  document.addEventListener("click", event => {
    const link = event.target.closest(".site-header .cart-link");
    if (link && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      show();
      request();
      return;
    }
    if (event.target.closest("[data-close-cart]")) {
      drawer.close();
      return;
    }
    const step = event.target.closest("[data-cart-step]");
    if (step && !busy) {
      const form = step.closest("form");
      const input = form?.elements.quantity;
      if (!form || !input) return;
      const current = Number.parseInt(input.value, 10);
      const safeCurrent = Number.isFinite(current) ? current : 1;
      const max = Math.max(1, Number.parseInt(input.max, 10) || 999);
      const delta = Number.parseInt(step.dataset.cartStep || "0", 10) || 0;
      input.value = String(Math.min(max, Math.max(1, safeCurrent + delta)));
      form.requestSubmit();
    }
  });

  document.addEventListener("submit", event => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const rawAction = form.getAttribute("action");
    const method = (form.getAttribute("method") || "get").toLowerCase();
    const add = Boolean(rawAction) && new URL(rawAction, location.href).pathname === "/cart/items" && method === "post";
    if (!add && !drawer.contains(form)) return;
    event.preventDefault();
    if (busy) return;
    show();
    request(form);
  });

  drawer.addEventListener("click", event => {
    if (event.target !== drawer) return;
    const box = drawer.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) {
      drawer.close();
    }
  });

  drawer.addEventListener("close", () => {
    document.body.classList.remove("cart-drawer-open");
    if (dirtyOnCartPage && (location.pathname === "/cart" || location.pathname === "/checkout")) {
      dirtyOnCartPage = false;
      location.reload();
      return;
    }
    const target = opener?.isConnected ? opener : document.querySelector(".site-header .cart-link");
    if (target instanceof HTMLElement) target.focus();
  });

  drawer.addEventListener("keydown", event => {
    if (event.key !== "Tab") return;
    const controls = [...drawer.querySelectorAll('a,button,input,select,textarea,[tabindex="0"]')].filter(
      el => !el.disabled && el.getClientRects().length
    );
    const first = controls[0];
    const last = controls.at(-1);
    if (!first) return;
    if (!drawer.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
})();
