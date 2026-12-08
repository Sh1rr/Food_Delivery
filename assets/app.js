"use strict";

const $ = (selector) => document.querySelector(selector);
const home = $("#home");
const subpage = $("#subpage");
const dialog = $("#dish-dialog");
const menuResults = $("#menu-results");
const menuSearch = $("#menu-search");
const sortSelect = $("#sort");
const storageKey = `georgian-menu:v1:${new URL("./", location.href).pathname}`;
const maxQuantity = 20;
const shippingPrice = 149;
const freeDelivery = 1800;
const currency = new Intl.NumberFormat("ru-RU", {
  style: "currency", currency: "RUB", maximumFractionDigits: 0,
});
const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeStyle: "short" });
const emptyState = () => ({ cart: {}, favorites: [], orders: [] });
const categories = ["Все блюда", "Супы", "Горячее", "Салаты", "Десерты"];

let state = readState();
let dishes = new Map();
let menuState = "loading";
let selectedCategory = categories[0];
let justOrdered = null;
let toastTimer;
let detailsTrigger;

const money = (value) => currency.format(value);
const normalize = (text) => text.trim().toLocaleLowerCase("ru").replaceAll("ё", "е");

function escapeHtml(text) {
  const values = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(text).replace(/[&<>"']/g, (char) => values[char]);
}

function readState() {
  const empty = emptyState();
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (!saved) return empty;
    return {
      cart: Object.fromEntries(Object.entries(saved.cart ?? {}).filter(([id, quantity]) =>
        /^\d+$/.test(id) && Number.isInteger(quantity) && quantity > 0 && quantity <= maxQuantity)),
      favorites: Array.isArray(saved.favorites) ? saved.favorites.filter(Number.isInteger) : [],
      orders: Array.isArray(saved.orders) ? saved.orders.filter((order) =>
        order && /^\d{1,8}$/.test(order.id) && Number.isFinite(Date.parse(order.date)) &&
        Array.isArray(order.lines) && order.lines.every((line) =>
          line && Number.isInteger(line.id) && typeof line.name === "string" &&
          Number.isInteger(line.quantity) && Number.isFinite(line.price)) &&
        Number.isFinite(order.subtotal) && Number.isFinite(order.shipping)) : [],
    };
  } catch {
    return empty;
  }
}

function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

function notify(text) {
  const toast = $("#toast");
  window.clearTimeout(toastTimer);
  toast.textContent = text;
  toastTimer = window.setTimeout(() => { toast.textContent = ""; }, 4200);
}

function cartLines() {
  return Object.entries(state.cart)
    .map(([id, quantity]) => ({ dish: dishes.get(Number(id)), quantity }))
    .filter((line) => line.dish);
}

function updateHeader(route = routeName()) {
  const count = Object.values(state.cart).reduce((sum, quantity) => sum + quantity, 0);
  $("#cart-count").textContent = count;
  $("#cart-link").setAttribute("aria-label", `Корзина, порций: ${count}`);
  const active = ["home", "menu"].includes(route) ? "menu"
    : route === "checkout" ? "cart"
      : route.startsWith("order/") ? "orders" : route;
  for (const link of document.querySelectorAll("[data-nav]")) {
    if (link.dataset.nav === active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

function routeName() {
  const value = location.hash.slice(1);
  if (value === "catalog") return "menu";
  if (["home", "menu", "favorites", "cart", "checkout", "orders", "about"].includes(value)) return value;
  return /^order\/\d{1,8}$/.test(value) ? value : "home";
}

function pageHeading(title, back = "menu", backLabel = "К меню") {
  return `<header class="page-heading"><a href="#${back}" class="back-link">← ${backLabel}</a>
    <h1 class="page-title" tabindex="-1">${title}</h1></header>`;
}

function buttonLink(href, label, style = "button-dark") {
  return `<a class="button ${style}" href="#${href}">${label}</a>`;
}

function emptyPanel(title, text, action = buttonLink("menu", "Открыть меню")) {
  return `<section class="panel empty"><h2>${title}</h2><p class="secondary">${text}</p>${action}</section>`;
}

function heart(dish, extraClass = "") {
  const pressed = state.favorites.includes(dish.id);
  return `<button class="heart ${extraClass}" type="button" data-action="favorite" data-id="${dish.id}"
    aria-pressed="${pressed}" aria-label="Избранное: ${escapeHtml(dish.name)}">
    <span aria-hidden="true">${pressed ? "♥" : "♡"}</span>
  </button>`;
}

function dishCard(dish) {
  const name = escapeHtml(dish.name);
  return `<article class="dish">
    <div class="dish-media"><img src="./assets/${escapeHtml(dish.image)}" alt="${escapeHtml(dish.alt)}" width="600" height="400" loading="lazy">${heart(dish)}</div>
    <div class="dish-body">
      <p class="dish-meta">${escapeHtml(dish.category)} · ${escapeHtml(dish.portion)}</p>
      <h3><button class="dish-title" type="button" data-action="details" data-id="${dish.id}">${name}</button></h3>
      <p class="dish-description">${escapeHtml(dish.description)}</p>
      <div class="dish-action"><strong class="price">${money(dish.price)}</strong>
        <button class="button button-outline" type="button" data-action="add" data-id="${dish.id}" aria-label="Добавить в корзину: ${name}">Добавить <span aria-hidden="true">+</span></button>
      </div>
    </div>
  </article>`;
}

function cards(items) {
  return `<div class="dish-grid">${items.map(dishCard).join("")}</div>`;
}

function menuNotice() {
  if (menuState === "loading") return '<p class="notice" role="status">Загружаем меню…</p>';
  const hint = location.protocol === "file:"
    ? "Откройте проект через GitHub Pages или через Live Server в VS Code."
    : "Проверьте соединение и повторите попытку.";
  return `<div class="notice" role="status"><p>Не удалось загрузить меню. ${hint}</p>
    <button class="button button-outline" type="button" data-action="retry">Повторить</button></div>`;
}

function renderFilters() {
  $("#filters").innerHTML = categories.map((name) =>
    `<button class="button button-outline filter" data-action="filter" data-category="${name}"
      type="button" aria-pressed="${name === selectedCategory}">${name}</button>`
  ).join("");
}

function renderCatalog() {
  if (menuState !== "ready") {
    menuResults.setAttribute("aria-busy", String(menuState === "loading"));
    menuResults.innerHTML = menuNotice();
    $("#menu-count").textContent = "";
    return;
  }
  menuResults.setAttribute("aria-busy", "false");
  const query = normalize(menuSearch.value);
  const items = [...dishes.values()].filter((dish) => {
    const categoryMatches = selectedCategory === categories[0] || dish.category === selectedCategory;
    return categoryMatches && normalize(`${dish.name} ${dish.description} ${dish.ingredients}`).includes(query);
  });
  if (sortSelect.value === "asc") items.sort((a, b) => a.price - b.price);
  if (sortSelect.value === "desc") items.sort((a, b) => b.price - a.price);
  $("#menu-count").textContent = `Найдено блюд: ${items.length}`;
  menuResults.innerHTML = items.length ? cards(items) : emptyPanel(
    "Блюда не найдены", "Измените запрос или выберите другую категорию.",
    '<button class="button button-outline" type="button" data-action="reset">Сбросить фильтры</button>',
  );
}

async function loadMenu() {
  menuState = "loading";
  renderCatalog();
  if (routeName() !== "home" && routeName() !== "menu") renderRoute(false);
  try {
    const response = await fetch("./assets/menu.json", { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data)) throw new TypeError("Ожидался список блюд");
    dishes = new Map(data.map((dish) => [dish.id, dish]));
    menuState = "ready";
  } catch {
    menuState = "error";
  }
  renderCatalog();
  if (routeName() !== "home" && routeName() !== "menu") renderRoute(false);
}

function favoritesPage() {
  const heading = pageHeading("Избранное");
  if (menuState !== "ready") return heading + menuNotice();
  const items = [...dishes.values()].filter((dish) => state.favorites.includes(dish.id));
  return heading + (items.length ? cards(items) : emptyPanel("Здесь пока пусто", "Нажмите на сердечко в меню, чтобы сохранить блюдо."));
}

function totals(method, lines) {
  const subtotal = lines.reduce((sum, line) => sum + line.quantity * line.price, 0);
  const shipping = method === "delivery" && subtotal > 0 && subtotal < freeDelivery ? shippingPrice : 0;
  return { subtotal, shipping };
}

function snapshot(lines) {
  return lines.map(({ dish, quantity }) => ({ id: dish.id, name: dish.name, price: dish.price, quantity }));
}

function summary(title, { lines, subtotal, shipping }, action = "") {
  return `<aside class="panel summary" aria-label="${title}">
    <h2>${title}</h2>
    <ul class="order-lines">${lines.map((line) =>
      `<li class="money-line"><span>${escapeHtml(line.name)} × ${line.quantity}</span><strong>${money(line.quantity * line.price)}</strong></li>`
    ).join("")}</ul>
    ${shipping === undefined ? "" : `<div class="money-line"><span>Получение</span><strong>${shipping ? money(shipping) : "Бесплатно"}</strong></div>`}
    <div class="money-line total"><span>Итого</span><strong>${money(subtotal + (shipping ?? 0))}</strong></div>
    ${action}</aside>`;
}

function cartRow({ dish, quantity }) {
  const name = escapeHtml(dish.name);
  return `<li class="cart-row">
    <img src="./assets/${escapeHtml(dish.image)}" alt="" width="58" height="58">
    <div><h3>${name}</h3><p class="secondary">${money(dish.price)} за порцию</p></div>
    <strong>${money(quantity * dish.price)}</strong>
    <div class="qty-actions">
      <button class="button button-outline stepper" type="button" data-action="minus" data-id="${dish.id}"
        aria-label="Уменьшить количество: ${name}" ${quantity === 1 ? "disabled" : ""}>−</button>
      <span class="quantity">${quantity}</span>
      <button class="button button-outline stepper" type="button" data-action="plus" data-id="${dish.id}"
        aria-label="Увеличить количество: ${name}" ${quantity >= maxQuantity ? "disabled" : ""}>+</button>
      <button class="button button-outline remove" type="button" data-action="remove" data-id="${dish.id}" aria-label="Удалить: ${name}">Удалить</button>
    </div>
  </li>`;
}

function cartPage() {
  const heading = pageHeading("Корзина");
  if (menuState !== "ready") return heading + menuNotice();
  const lines = cartLines();
  if (!lines.length) return heading + emptyPanel("Корзина пуста", "Выберите то, что хочется попробовать.");
  const items = snapshot(lines);
  return `${heading}<div class="content-grid">
    <section class="panel"><div class="panel-header"><h2>Выбранные блюда</h2></div>
      <ul class="order-lines">${lines.map(cartRow).join("")}</ul></section>
    ${summary("Ваш заказ", { lines: items, subtotal: totals(null, items).subtotal },
      '<small class="secondary">Стоимость доставки появится при оформлении.</small>' +
      buttonLink("checkout", "Перейти к оформлению", "button-dark button-full"))}
  </div>`;
}

function field(name, label, attributes) {
  return `<div class="field"><label for="${name}">${label}</label>
    <input id="${name}" name="${name}" aria-describedby="${name}-error" required ${attributes}>
    <p id="${name}-error" class="field-error"></p></div>`;
}

function updateCheckoutSummary(form) {
  const method = form.elements.method.value;
  const items = snapshot(cartLines());
  const amounts = totals(method, items);
  $("#checkout-summary").innerHTML = summary("Ваш заказ", { lines: items, ...amounts }, method === "delivery"
    ? `<small class="secondary">Бесплатная доставка от ${money(freeDelivery)}.</small>` : "");
  $("#checkout-total").textContent = money(amounts.subtotal + amounts.shipping);
}

function checkoutPage() {
  const heading = pageHeading("Оформление", "cart", "К корзине");
  if (menuState !== "ready") return heading + menuNotice();
  if (!cartLines().length) return heading + emptyPanel("Корзина пуста", "Добавьте блюдо перед оформлением.");
  return `${heading}
    <div class="content-grid">
      <section class="panel">
        <h2>Как получить заказ</h2>
        <form class="form" id="checkout-form" novalidate>
          <fieldset class="method">
            <legend>Способ получения</legend>
            <div class="method-options">
              <label><input type="radio" name="method" value="delivery" checked> Доставка</label>
              <label><input type="radio" name="method" value="pickup"> Самовывоз</label>
            </div>
          </fieldset>
          ${field("contact", "Имя", 'type="text" maxlength="80" placeholder="Например, Алексей"')}
          ${field("phone", "Телефон", 'type="tel" inputmode="tel" maxlength="24" placeholder="+7 900 000-00-00"')}
          <div id="address-block">${field("address", "Адрес доставки", 'type="text" maxlength="180" placeholder="Город, улица, дом"')}</div>
          <p class="notice">Это учебный заказ. Введите вымышленные контакты. Они не сохраняются.</p>
          <p class="form-error" id="checkout-error" role="alert"></p>
          <div class="checkout-actions">
            <button class="button button-dark" type="submit">Подтвердить заказ</button>
            <p class="checkout-total">Итого <strong id="checkout-total" aria-live="polite"></strong></p>
          </div>
        </form>
      </section>
      <div id="checkout-summary"></div>
    </div>`;
}

const methodLabel = (method) => method === "delivery" ? "Доставка" : "Самовывоз";

function historyPage() {
  const heading = pageHeading("Мои заказы");
  if (!state.orders.length) return heading + emptyPanel("История пока пуста", "Здесь появятся заказы, оформленные в этом браузере.");
  return `${heading}<div class="order-list">${state.orders.map((order) => `<article class="panel history-row">
    <div><h2>Заказ №${order.id}</h2><p class="secondary">${dateFormat.format(new Date(order.date))} · ${methodLabel(order.method)}</p></div>
    <div class="history-actions"><strong>${money(order.subtotal + order.shipping)}</strong>
      ${buttonLink(`order/${order.id}`, "Подробнее", "button-outline")}</div>
    </article>`).join("")}</div>`;
}

function orderPage(id) {
  const order = state.orders.find((entry) => entry.id === id);
  const heading = pageHeading(justOrdered === id ? "Заказ оформлен" : `Заказ №${id}`, "orders", "К заказам");
  if (!order) return heading + emptyPanel("Заказ не найден", "История заказов доступна в браузере, в котором они оформлены.", buttonLink("orders", "Мои заказы"));
  return `${heading}<div class="content-grid">
    <section class="panel summary">
      <h2>${justOrdered === id ? `Заказ №${id}` : "Сведения о заказе"}</h2>
      <p class="secondary">${dateFormat.format(new Date(order.date))} · ${methodLabel(order.method)}</p>
      <p>Демонстрационный заказ сохранён в этом браузере.</p>
      <div class="history-actions">
        <button class="button button-dark" data-action="repeat" data-id="${id}" type="button" ${menuState !== "ready" ? "disabled" : ""}>Повторить заказ</button>
        ${buttonLink("menu", "Вернуться к меню", "button-outline")}
      </div>
    </section>
    ${summary("Состав заказа", order)}
  </div>`;
}

function aboutPage() {
  return pageHeading("О сервисе") + `<div class="content-grid"><section class="panel summary">
    <h2>Как оформить заказ</h2>
    <ol><li>Выберите блюда в меню.</li><li>Укажите способ получения и проверьте сумму.</li><li>Подтвердите учебный заказ.</li></ol>
    ${buttonLink("menu", "Открыть меню")}
  </section><section class="panel summary">
    <h2>Условия доставки</h2>
    <p>${money(shippingPrice)} для заказов до ${money(freeDelivery)}. При заказе от ${money(freeDelivery)} доставка бесплатная. Самовывоз бесплатный.</p>
    <p class="secondary">Корзина, избранное и история хранятся в текущем браузере.</p>
  </section></div>`;
}

function renderRoute(focus = true) {
  if (location.hash === "#content") return;
  const route = routeName();
  const isHome = route === "home" || route === "menu";
  home.hidden = !isHome;
  subpage.hidden = isHome;
  updateHeader(route);
  if (isHome) {
    if (route === "menu") {
      $("#catalog-title").focus({ preventScroll: true });
      $("#menu").scrollIntoView();
    } else if (focus) {
      $("#hero-title").focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
    return;
  }
  const pages = { favorites: favoritesPage, cart: cartPage, checkout: checkoutPage, orders: historyPage, about: aboutPage };
  subpage.innerHTML = Object.hasOwn(pages, route) ? pages[route]() : orderPage(Number(route.split("/")[1]));
  const form = $("#checkout-form");
  if (form) updateCheckoutSummary(form);
  if (focus) {
    if (form) $("#toast").textContent = "";
    subpage.querySelector("h1").focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

function showDetails(dish, source) {
  detailsTrigger = source;
  dialog.className = "details";
  dialog.innerHTML = `<div class="details-inner">
    <img src="./assets/${escapeHtml(dish.image)}" alt="${escapeHtml(dish.alt)}" width="600" height="400">
    <div class="details-copy">
      <p class="dish-meta">${escapeHtml(dish.category)} · ${escapeHtml(dish.portion)}</p>
      <h2 id="dish-dialog-title">${escapeHtml(dish.name)}</h2>
      <p class="secondary">${escapeHtml(dish.description)}</p>
      <p><strong>Состав.</strong> ${escapeHtml(dish.ingredients)}</p>
      <div class="details-actions"><strong class="price">${money(dish.price)}</strong>${heart(dish)}
        <button class="button button-dark" type="button" data-action="add" data-id="${dish.id}">В корзину</button></div>
    </div>
    <button class="heart details-close" type="button" data-action="close" aria-label="Закрыть" autofocus>×</button>
  </div>`;
  dialog.showModal();
}

function toggleFavorite(dish, source) {
  const added = !state.favorites.includes(dish.id);
  state.favorites = added ? [...state.favorites, dish.id] : state.favorites.filter((id) => id !== dish.id);
  const saved = persist();
  renderCatalog();
  if (routeName() === "favorites") renderRoute(false);
  if (dialog.open) {
    const button = dialog.querySelector("[data-action='favorite']");
    button.setAttribute("aria-pressed", String(added));
    button.querySelector("span").textContent = added ? "♥" : "♡";
  } else {
    const area = routeName() === "favorites" ? subpage : home;
    const next = area.querySelector(`[data-action="favorite"][data-id="${dish.id}"]`)
      ?? area.querySelector("[data-action='favorite'], .empty a, h1");
    if (source !== next) next?.focus({ preventScroll: true });
  }
  notify((added ? "Блюдо добавлено в избранное." : "Блюдо удалено из избранного.") +
    (saved ? "" : " Сохранение в браузере недоступно."));
}

function changeCart(dish, action) {
  const current = state.cart[dish.id] ?? 0;
  if ((action === "add" || action === "plus") && current >= maxQuantity) {
    notify(`До ${maxQuantity} порций одного блюда.`);
    return;
  }
  const next = action === "remove" ? 0 : current + (action === "minus" ? -1 : 1);
  if (next > 0) state.cart[dish.id] = next;
  else delete state.cart[dish.id];
  const saved = persist();
  updateHeader();
  if (routeName() === "cart") {
    renderRoute(false);
    const focusTarget = subpage.querySelector(`[data-action="${action}"][data-id="${dish.id}"]:not(:disabled)`)
      ?? subpage.querySelector(`[data-id="${dish.id}"]:not(:disabled), .qty-actions button:not(:disabled), .empty a`);
    focusTarget?.focus({ preventScroll: true });
  }
  const message = {
    add: `${dish.name} · добавлено в корзину.`,
    remove: `${dish.name} · удалено из корзины.`,
    plus: `${dish.name} · ${next} порц.`,
    minus: `${dish.name} · ${next} порц.`,
  };
  notify(message[action] + (saved ? "" : " Сохранение в браузере недоступно."));
}

function repeatOrder(id) {
  const order = state.orders.find((entry) => entry.id === id);
  if (!order) return;
  let added = 0;
  for (const line of order.lines) {
    if (!dishes.has(line.id)) continue;
    const current = state.cart[line.id] ?? 0;
    const count = Math.min(line.quantity, maxQuantity - current);
    if (count <= 0) continue;
    state.cart[line.id] = current + count;
    added += count;
  }
  if (!added) {
    notify("Не удалось добавить блюда. Проверьте наличие и количество порций.");
    return;
  }
  const saved = persist();
  location.hash = "cart";
  notify(`В корзину добавлено порций: ${added}. Цены обновлены по меню.` +
    (saved ? "" : " Сохранение в браузере недоступно."));
}

function markField(input, text) {
  if (text) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
  document.getElementById(input.id + "-error").textContent = text;
}

function checkout(event) {
  if (event.target.id !== "checkout-form") return;
  event.preventDefault();
  const form = event.target;
  const fields = form.elements;
  const method = fields.method.value;
  const phone = fields.phone.value.trim();
  const errors = {
    contact: fields.contact.value.trim().length < 2 ? "Введите имя длиной от двух символов." : "",
    phone: !/^\+?[0-9() .\-]+$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, ""))
      ? "Укажите телефон с 7–15 цифрами." : "",
    address: method === "delivery" && fields.address.value.trim().length < 8 ? "Укажите город, улицу и дом." : "",
  };
  for (const [name, message] of Object.entries(errors)) markField(fields[name], message);
  const invalid = Object.keys(errors).find((key) => errors[key]);
  if (invalid) {
    $("#checkout-error").textContent = "Проверьте выделенные поля.";
    fields[invalid].focus();
    return;
  }
  const lines = snapshot(cartLines());
  if (!lines.length) {
    renderRoute();
    return;
  }
  const order = {
    id: (state.orders[0]?.id ?? 0) + 1,
    date: new Date().toISOString(),
    method, lines, ...totals(method, lines),
  };
  state.orders.unshift(order);
  state.cart = {};
  justOrdered = order.id;
  const saved = persist();
  form.querySelector("button[type='submit']").disabled = true;
  location.hash = `order/${order.id}`;
  if (!saved) notify("Сохранение недоступно. Заказ виден до закрытия страницы.");
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  const id = Number(button.dataset.id);
  const dish = dishes.get(id);
  if (action === "filter") {
    selectedCategory = button.dataset.category;
    for (const element of $("#filters").children) element.setAttribute("aria-pressed", String(element === button));
    renderCatalog();
  } else if (action === "reset") {
    selectedCategory = categories[0];
    menuSearch.value = "";
    sortSelect.value = "menu";
    renderFilters();
    renderCatalog();
    menuSearch.focus();
  } else if (action === "retry") {
    void loadMenu();
  } else if (action === "close") {
    dialog.close();
  } else if (action === "repeat") {
    repeatOrder(id);
  } else if (dish && action === "details") {
    showDetails(dish, button);
  } else if (dish && action === "favorite") {
    toggleFavorite(dish, button);
  } else if (dish && ["add", "plus", "minus", "remove"].includes(action)) {
    changeCart(dish, action);
    if (dialog.open && action === "add") dialog.close();
  }
});

dialog.addEventListener("close", () => {
  if (detailsTrigger?.isConnected) detailsTrigger.focus({ preventScroll: true });
  else if (detailsTrigger) {
    const area = routeName() === "favorites" ? subpage : home;
    const id = detailsTrigger.dataset.id;
    (area.querySelector(`[data-action="details"][data-id="${id}"]`) ?? area.querySelector("h1"))
      ?.focus({ preventScroll: true });
  }
});
menuSearch.addEventListener("input", renderCatalog);
sortSelect.addEventListener("change", renderCatalog);
subpage.addEventListener("submit", checkout);
subpage.addEventListener("input", (event) => {
  const input = event.target;
  if (input.form?.id !== "checkout-form" || input.name === "method") return;
  markField(input, "");
  $("#checkout-error").textContent = "";
});
subpage.addEventListener("change", (event) => {
  const input = event.target;
  if (input.name !== "method") return;
  const pickup = input.value === "pickup";
  $("#address-block").hidden = pickup;
  input.form.elements.address.required = !pickup;
  if (pickup) markField(input.form.elements.address, "");
  updateCheckoutSummary(input.form);
});
window.addEventListener("hashchange", () => {
  if (dialog.open) dialog.close();
  renderRoute();
});
window.addEventListener("storage", (event) => {
  if (event.key !== storageKey && event.key !== null) return;
  state = readState();
  renderCatalog();
  const form = $("#checkout-form");
  if (form && cartLines().length) {
    updateHeader();
    updateCheckoutSummary(form);
  } else renderRoute(false);
});

renderFilters();
renderRoute(false);
void loadMenu();
