document.addEventListener("submit", async event => {
  const form = event.target.closest("form.favorite-form");
  if (!form || location.pathname.startsWith("/account/favorites")) return;
  event.preventDefault();
  const button = form.querySelector("button");
  if (button.disabled) return;
  button.disabled = true;
  const error = form.querySelector("[data-favorite-error]");
  if (error) error.textContent = "";
  let redirecting = false;
  try {
    const response = await fetch(form.getAttribute("action"), {
      method: "POST",
      headers: { Accept: "application/json" },
      body: new URLSearchParams(new FormData(form))
    });
    const isJson = response.headers.get("content-type")?.includes("application/json");
    if (response.status === 401 && isJson) {
      redirecting = true;
      const data = await response.json();
      location.href = data.loginUrl || `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
      return;
    }
    if (response.redirected && new URL(response.url).pathname === "/login") {
      redirecting = true;
      location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
      return;
    }
    if (!isJson) throw new Error("收藏未更新，请刷新页面后重试。");
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "收藏未更新，请刷新页面后重试。");
    document.querySelectorAll(`form[data-favorite-id="${form.dataset.favoriteId}"]`).forEach(target => {
      target.querySelector('input[name="action"]').value = result.isFavorite ? "remove" : "add";
      const control = target.querySelector("button");
      const productName = (control.getAttribute("aria-label") || "").replace(/^(取消收藏|收藏)/, "");
      control.setAttribute("aria-pressed", String(result.isFavorite));
      control.setAttribute("aria-label", `${result.isFavorite ? "取消收藏" : "收藏"}${productName}`);
      control.querySelector("[aria-hidden]").textContent = result.isFavorite ? "♥" : "♡";
      control.querySelector("[data-favorite-label]").textContent = result.isFavorite ? "已收藏" : "收藏";
    });
  } catch (failure) {
    if (error) {
      error.textContent = failure instanceof TypeError ? "网络连接失败，请稍后重试。" : (failure.message || "收藏未更新，请刷新页面后重试。");
    }
  } finally {
    if (!redirecting) button.disabled = false;
  }
});
