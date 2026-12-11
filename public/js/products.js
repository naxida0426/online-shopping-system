// 服务端 SQL 筛选、排序与分页作为唯一真相来源，前端通过局部片段接口按需无刷新更新。
(() => {
  const results = document.getElementById("products");
  const grid = results?.querySelector("[data-product-grid]");
  if (!results || !grid) return;

  const controls = document.querySelector(".catalog-controls");
  const categories = controls?.querySelector(".category-list");
  const searchForm = controls?.querySelector('form[role="search"]');
  const searchInput = searchForm?.querySelector('[name="q"]') || document.getElementById("site-search");
  const sortSelect = document.getElementById("price-sort");
  const basePath = location.pathname === "/" ? "/" : "/products";

  let state = readStateFromUrl(new URL(location.href));
  let controller = null;
  let searchDelay;

  function readStateFromUrl(url) {
    const sortValue = url.searchParams.get("sort");
    const rawPage = Number.parseInt(url.searchParams.get("page") || "1", 10);
    return {
      query: (url.searchParams.get("q") || "").trim().slice(0, 100),
      category: url.searchParams.get("category") || "all",
      sort: sortValue === "asc" || sortValue === "desc" ? sortValue : "default",
      page: Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1
    };
  }

  function buildParams(nextState, { includeBase = false } = {}) {
    const params = new URLSearchParams();
    if (nextState.query) params.set("q", nextState.query);
    if (nextState.category && nextState.category !== "all") params.set("category", nextState.category);
    if (nextState.sort === "asc" || nextState.sort === "desc") params.set("sort", nextState.sort);
    if (nextState.page > 1) params.set("page", String(nextState.page));
    if (includeBase) params.set("base", basePath);
    return params;
  }

  function syncControls(nextState) {
    if (searchInput && document.activeElement !== searchInput) {
      searchInput.value = nextState.query;
    }
    if (sortSelect) sortSelect.value = nextState.sort;

    if (searchForm) {
      const updateHidden = (name, value, keep) => {
        let field = searchForm.querySelector(`input[type="hidden"][name="${name}"]`);
        if (keep) {
          if (!field) {
            field = document.createElement("input");
            field.type = "hidden";
            field.name = name;
            searchForm.append(field);
          }
          field.value = value;
        } else if (field) {
          field.remove();
        }
      };
      updateHidden("category", nextState.category, nextState.category !== "all");
      updateHidden("sort", nextState.sort, nextState.sort === "asc" || nextState.sort === "desc");
    }

    categories?.querySelectorAll("[data-category]").forEach(link => {
      const active = link.dataset.category === nextState.category;
      link.classList.toggle("is-active", active);
      if (active) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
      const params = buildParams({ ...nextState, category: link.dataset.category, page: 1 });
      link.href = `${basePath}${params.size ? `?${params}` : ""}`;
    });
  }

  function closeOpenModals() {
    results.querySelectorAll(".modal").forEach(modal => {
      const instance = window.bootstrap?.Modal?.getInstance(modal);
      if (instance) {
        instance.hide();
        instance.dispose();
      }
    });
    document.querySelectorAll(".modal-backdrop").forEach(el => el.remove());
    document.body.classList.remove("modal-open");
    document.body.style.removeProperty("overflow");
    document.body.style.removeProperty("padding-right");
  }

  function showLoadError(onRetry) {
    const status = results.querySelector("[data-catalog-status]");
    if (!status) return;
    status.hidden = false;
    status.replaceChildren(document.createTextNode("商品列表加载失败，请重试或直接刷新页面。 "));
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "text-action";
    retry.textContent = "重试加载";
    retry.addEventListener("click", onRetry);
    status.append(retry);
  }

  async function loadCatalog(nextState, { historyMode = "push", scrollToControls = false } = {}) {
    if (controller) controller.abort();
    controller = new AbortController();
    const signal = controller.signal;

    state = { ...nextState };
    syncControls(state);
    results.setAttribute("aria-busy", "true");

    try {
      const queryParams = buildParams(state, { includeBase: true });
      const response = await fetch(`/products/partial?${queryParams}`, {
        headers: { Accept: "text/html" },
        cache: "no-store",
        signal
      });
      if (!response.ok) throw new Error("目录加载失败");
      const html = await response.text();
      if (signal.aborted) return "aborted";

      const parsed = new DOMParser().parseFromString(`<section>${html}</section>`, "text/html");
      const fragmentRoot = parsed.body.firstElementChild;
      const nextGrid = fragmentRoot?.querySelector("[data-product-grid]");
      if (!fragmentRoot || !nextGrid) throw new Error("商品响应无效");

      closeOpenModals();
      const fragment = document.createDocumentFragment();
      for (const child of Array.from(fragmentRoot.childNodes)) {
        fragment.append(document.importNode(child, true));
      }
      results.replaceChildren(fragment);
      if (typeof window.prepareProductImages === "function") window.prepareProductImages(results);

      const resolvedPage = Number.parseInt(nextGrid.dataset.page || "1", 10);
      if (Number.isSafeInteger(resolvedPage) && resolvedPage > 0) state.page = resolvedPage;

      const archiveBadge = document.querySelector(".archive-number");
      if (archiveBadge && nextGrid.dataset.total) {
        archiveBadge.textContent = String(nextGrid.dataset.total).padStart(3, "0");
      }

      if (historyMode !== "none") {
        const pageParams = buildParams(state);
        const nextUrl = `${basePath}${pageParams.size ? `?${pageParams}` : ""}`;
        if (historyMode === "replace") history.replaceState(null, "", nextUrl);
        else history.pushState(null, "", nextUrl);
      }

      if (scrollToControls && controls) {
        controls.scrollIntoView({
          block: "start",
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
        });
      }
      return "ok";
    } catch (error) {
      if (error.name === "AbortError") return "aborted";
      showLoadError(() => loadCatalog(state, { historyMode: "none" }));
      return "error";
    } finally {
      if (controller?.signal === signal) {
        results.removeAttribute("aria-busy");
        controller = null;
      }
    }
  }

  document.addEventListener("click", async event => {
    const categoryLink = event.target.closest("[data-category]");
    if (categoryLink && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      const targetCategory = categoryLink.dataset.category || "all";
      await loadCatalog(
        { ...state, query: (searchInput?.value || "").trim().slice(0, 100), category: targetCategory, page: 1 },
        { historyMode: "push", scrollToControls: true }
      );
      return;
    }

    const pageLink = event.target.closest(".catalog-pagination a[data-page]");
    if (pageLink && results.contains(pageLink) && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      const targetPage = Number.parseInt(pageLink.dataset.page || "1", 10);
      await loadCatalog(
        { ...state, query: (searchInput?.value || "").trim().slice(0, 100), page: Number.isSafeInteger(targetPage) && targetPage > 0 ? targetPage : 1 },
        { historyMode: "push", scrollToControls: true }
      );
    }
  });

  if (searchForm && searchInput) {
    let composing = false;
    const scheduleSearch = () => {
      clearTimeout(searchDelay);
      searchDelay = setTimeout(() => {
        loadCatalog({ ...state, query: searchInput.value.trim().slice(0, 100), page: 1 }, { historyMode: "replace" });
      }, 220);
    };
    searchForm.addEventListener("submit", event => {
      event.preventDefault();
      clearTimeout(searchDelay);
      loadCatalog({ ...state, query: searchInput.value.trim().slice(0, 100), page: 1 }, { historyMode: "push" });
    });
    searchInput.addEventListener("compositionstart", () => { composing = true; });
    searchInput.addEventListener("compositionend", () => {
      composing = false;
      scheduleSearch();
    });
    searchInput.addEventListener("input", () => {
      if (composing) return;
      scheduleSearch();
    });
  }

  sortSelect?.addEventListener("change", () => {
    const nextSort = sortSelect.value === "asc" || sortSelect.value === "desc" ? sortSelect.value : "default";
    loadCatalog(
      { ...state, query: (searchInput?.value || "").trim().slice(0, 100), sort: nextSort, page: 1 },
      { historyMode: "push" }
    );
  });

  window.addEventListener("popstate", () => {
    const urlState = readStateFromUrl(new URL(location.href));
    loadCatalog(urlState, { historyMode: "none" });
  });

  syncControls(state);
})();
