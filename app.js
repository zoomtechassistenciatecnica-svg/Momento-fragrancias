const STORAGE_KEY = "essenza-store-v1";
const categories = ["Perfumes", "Maquiagem", "Sabonetes", "Cuidados", "Acessórios", "Outros"];
const demoData = {
  products: [],
  kits: [],
  sales: []
};
let state;
try {
  const saved = localStorage.getItem(STORAGE_KEY);
  state = { products: [], kits: [], sales: [] };
  localStorage.removeItem(STORAGE_KEY);
} catch (error) {
  console.error("Não foi possível carregar os dados da loja:", error);
  state = structuredClone(demoData);
}
let cart = [];
let currentCategory = "Todos";
let editingProductId = null;
let editingKitId = null;
let selectedSaleId = null;
let toastTimer;
let productPreviewUrl = null;
const money = value => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
const titleCase = value => String(value)
  .trim()
  .toLocaleLowerCase("pt-BR")
  .replace(/\b\p{L}/gu, letter => letter.toLocaleUpperCase("pt-BR"));
const formatMoneyInput = value => {
  const cents = Math.round((Number(value) || 0) * 100);
  return new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100);
};
const parseMoneyInput = value => {
  const normalized = String(value).replace(/[^\d,-]/g, "").replace(/\./g, "").replace(",", ".");
  return Number(normalized);
};
const setupTextAndMoneyFormatting = form => {
  form.querySelectorAll('input[name="name"], input[name="customer"], #kit-name, #field-name, #custom-name').forEach(input => {
    input.addEventListener("blur", () => { input.value = titleCase(input.value); });
  });
  form.querySelectorAll('input[name="price"], input[name="discount"], #field-price, #custom-price').forEach(input => {
    input.type = "text";
    input.inputMode = "decimal";
    input.placeholder = "0,00";
    input.addEventListener("input", () => {
      const digits = input.value.replace(/\D/g, "");
      if (!digits) {
        input.value = "";
        return;
      }
      input.value = formatMoneyInput(Number(digits) / 100);
    });
  });
};
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const dateLabel = value => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value)).replace(".", "");
const todayKey = date => new Date(date).toLocaleDateString("sv-SE");
const save = () => {
  void syncDatabaseState();
};
const codeFromItem = item => {
  const match = String(item.sku || "").match(/(\d+)/);
  return match ? String(Number(match[1])).padStart(3, "0") : "";
};
const getNextCode = () => {
  const used = new Set([...state.products, ...state.kits].map(codeFromItem).filter(Boolean));
  let number = 1;
  while (used.has(String(number).padStart(3, "0"))) number++;
  return String(number).padStart(3, "0");
};
let codesMigrated = false;
const usedCodes = new Set();
for (const item of [...state.products, ...state.kits]) {
  let code = codeFromItem(item);
  if (!code || usedCodes.has(code)) {
    let number = 1;
    while (usedCodes.has(String(number).padStart(3, "0"))) number++;
    code = String(number).padStart(3, "0");
  }
  usedCodes.add(code);
  if (code !== item.sku) {
    item.sku = code;
    codesMigrated = true;
  }
}
if (codesMigrated) save();
const productById = id => state.products.find(product => product.id === id);
const kitById = id => state.kits.find(kit => kit.id === id);
const kitItems = kit => (kit.items || []).map(item => item.kitId
  ? { ...item, kit: kitById(item.kitId) }
  : { ...item, product: productById(item.productId) })
  .filter(item => item.kit || item.product);
function kitContains(kit, targetKitId, visited = new Set()) {
  if (!kit || visited.has(kit.id)) return false;
  if (kit.id === targetKitId) return true;
  visited.add(kit.id);
  return (kit.items || []).some(item => item.kitId && kitContains(kitById(item.kitId), targetKitId, visited));
}
function kitCompositionPriceCents(kit, path = new Set()) {
  if (!kit || path.has(kit.id)) return null;
  const nextPath = new Set(path);
  nextPath.add(kit.id);
  let total = 0;
  for (const item of kit.items || []) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1) return null;
    if (item.kitId) {
      const nestedPrice = kitCompositionPriceCents(kitById(item.kitId), nextPath);
      if (nestedPrice === null) return null;
      total += nestedPrice * item.quantity;
    } else {
      const product = productById(item.productId);
      if (!product) return null;
      total += Math.round(product.price * 100) * item.quantity;
    }
  }
  return total;
}
function addKitRequirements(kit, quantity, required, path = new Set()) {
  if (!kit) return "um kit removido";
  if (path.has(kit.id)) return "uma composição circular de kits";
  const nextPath = new Set(path);
  nextPath.add(kit.id);
  for (const item of kit.items || []) {
    if (!Number.isInteger(item.quantity) || item.quantity < 1) return "uma composição inválida de kit";
    if (item.kitId) {
      const issue = addKitRequirements(kitById(item.kitId), quantity * item.quantity, required, nextPath);
      if (issue) return issue;
    } else if (item.productId) {
      required.set(item.productId, (required.get(item.productId) || 0) + item.quantity * quantity);
    } else {
      return "uma composição incompleta de kit";
    }
  }
  return null;
}
const iconFor = category => ({ Perfumes: "♧", Maquiagem: "◉", Sabonetes: "✿", Cuidados: "❋", Acessórios: "✧", Outros: "◇" })[category] || "◇";
const $ = selector => document.querySelector(selector);

function showToast(message) {
  const toast = $("#toast"); toast.textContent = message; toast.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}
function setView(name) {
  document.querySelectorAll(".view").forEach(view => view.classList.toggle("active", view.id === `view-${name}`));
  const activeView = name === "sale-detail" ? "sales" : name;
  document.querySelectorAll(".nav-link").forEach(link => link.classList.toggle("active", link.dataset.view === activeView));
  $("#breadcrumb-current").textContent = ({ dashboard: "Visão geral", products: "Produtos", kits: "Kits", sales: "Vendas", "sale-detail": "Detalhes da venda", pos: "Ponto de venda" })[name];
  if (name === "pos") renderPos();
  if (name === "sales") renderSales();
  if (name === "sale-detail") renderSaleDetails(selectedSaleId);
}
function renderDashboard() {
  const now = new Date(), today = todayKey(now), monthPrefix = today.slice(0, 7);
  $("#dashboard-date").textContent = new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" }).format(now).toLocaleUpperCase("pt-BR");
  const todaysSales = state.sales.filter(sale => todayKey(sale.date) === today);
  const monthlySales = state.sales.filter(sale => todayKey(sale.date).slice(0, 7) === monthPrefix);
  $("#today-sales").textContent = money(todaysSales.reduce((sum, sale) => sum + sale.total, 0));
  $("#month-sales").textContent = money(monthlySales.reduce((sum, sale) => sum + sale.total, 0));
  $("#month-order-count").textContent = `${monthlySales.length} ${monthlySales.length === 1 ? "venda" : "vendas"}`;
  $("#total-products").textContent = state.products.length;
  const low = state.products.filter(product => product.stock <= 3);
  $("#low-stock-count").textContent = low.length;
  $("#total-kits").textContent = state.kits.length;
  $("#product-count").textContent = state.products.length;
  $("#kit-count").textContent = state.kits.length;
  $("#today-label").textContent = new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "numeric", month: "short" }).format(now).replace(".", "");
  const recent = [...state.sales].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 5);
  $("#recent-sales").innerHTML = recent.length ? recent.map(sale => `<button class="sale-row" type="button" data-sale-detail="${escapeHtml(sale.id)}"><span class="sale-avatar">${escapeHtml((sale.customer || "V").slice(0, 1).toUpperCase())}</span><span><span class="sale-name">${escapeHtml(sale.customer || "Venda balcão")}</span><span class="sale-meta">${escapeHtml(dateLabel(sale.date))} · ${(sale.items || []).length} ${(sale.items || []).length === 1 ? "item" : "itens"}</span></span><strong class="sale-amount">${money(sale.total)}</strong><span class="sale-status">Concluída</span></button>`).join("") : '<div class="recent-empty">Suas vendas finalizadas vão aparecer aqui.</div>';
  $("#stock-badge").textContent = `${low.length} ${low.length === 1 ? "item" : "itens"}`;
  $("#low-stock-list").innerHTML = low.length ? low.slice(0, 5).map(product => `<div class="stock-row"><i class="stock-dot"></i><div><div class="stock-name">${escapeHtml(product.name)}</div><div class="stock-category">${escapeHtml(product.category)}</div></div><strong class="stock-qty">${product.stock} un.</strong></div>`).join("") : '<div class="stock-empty">Tudo certo! Nenhum produto com estoque baixo.</div>';
}
function salesInPeriod(from, to) {
  return state.sales
    .filter(sale => {
      const date = todayKey(sale.date);
      return (!from || date >= from) && (!to || date <= to);
    })
    .sort((a, b) => new Date(b.date) - new Date(a.date));
}
function csvCell(value) {
  const text = String(value ?? "");
  const safeText = /^[\t\r ]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}
function salesReportCsv(sales) {
  const rows = [[
    "ID da venda", "Data e hora", "Cliente", "Forma de pagamento", "Item",
    "Quantidade", "Valor unitário", "Subtotal do item", "Subtotal da venda", "Desconto", "Total da venda"
  ]];
  for (const sale of sales) {
    const items = sale.items || [];
    const subtotal = sale.subtotal ?? sale.total;
    const discount = sale.discount ?? 0;
    if (!items.length) {
      rows.push([sale.id, new Date(sale.date).toLocaleString("pt-BR"), sale.customer, sale.payment, "", "", "", formatMoneyInput(subtotal), formatMoneyInput(discount), formatMoneyInput(sale.total)]);
      continue;
    }
    items.forEach((item, index) => rows.push([
      sale.id,
      new Date(sale.date).toLocaleString("pt-BR"),
      sale.customer,
      sale.payment,
      item.name,
      item.quantity,
      formatMoneyInput(item.price),
      formatMoneyInput(item.price * item.quantity),
      index === 0 ? formatMoneyInput(subtotal) : "",
      index === 0 ? formatMoneyInput(discount) : "",
      index === 0 ? formatMoneyInput(sale.total) : ""
    ]));
  }
  return `\uFEFF${rows.map(row => row.map(csvCell).join(";")).join("\r\n")}`;
}
function renderSales() {
  const from = $("#sales-date-from").value, to = $("#sales-date-to").value;
  const invalidRange = Boolean(from && to && from > to);
  const sales = invalidRange ? [] : salesInPeriod(from, to);
  const total = sales.reduce((sum, sale) => sum + sale.total, 0);
  $("#sales-range-error").classList.toggle("hidden", !invalidRange);
  $("#sales-count").textContent = `${sales.length} ${sales.length === 1 ? "venda" : "vendas"}`;
  $("#sales-total").textContent = money(total);
  $("#download-sales-report").disabled = invalidRange || sales.length === 0;
  $("#sales-list-empty").classList.toggle("hidden", sales.length > 0);
  $("#sales-table").classList.toggle("hidden", sales.length === 0);
  $("#sales-table-body").innerHTML = sales.map(sale => `<tr><td><button class="sale-link" type="button" data-sale-detail="${escapeHtml(sale.id)}">${escapeHtml(sale.customer || "Venda balcão")}</button></td><td>${escapeHtml(new Date(sale.date).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }))}</td><td>${escapeHtml(sale.payment || "—")}</td><td>${(sale.items || []).length} ${(sale.items || []).length === 1 ? "item" : "itens"}</td><td>${money(sale.discount ?? 0)}</td><td class="price-cell">${money(sale.total)}</td></tr>`).join("");
}
function renderSaleDetails(saleId) {
  const sale = state.sales.find(item => item.id === saleId);
  if (!sale) {
    $("#sale-details-content").innerHTML = '<div class="empty-state"><strong>Venda não encontrada</strong><p>Ela pode ter sido removida ou ainda não foi carregada.</p><button class="button button-dark" data-back-sales>Voltar às vendas</button></div>';
    return;
  }
  const items = sale.items || [];
  const subtotal = sale.subtotal ?? sale.total;
  const discount = sale.discount ?? 0;
  $("#sale-detail-heading").textContent = `Venda #${String(sale.id).slice(-8)}`;
  $("#sale-details-content").innerHTML = `<div class="sale-detail-meta"><div><span>Cliente</span><strong>${escapeHtml(sale.customer || "Venda balcão")}</strong></div><div><span>Data e hora</span><strong>${escapeHtml(new Date(sale.date).toLocaleString("pt-BR"))}</strong></div><div><span>Pagamento</span><strong>${escapeHtml(sale.payment || "—")}</strong></div><div><span>Status</span><strong>Concluída</strong></div></div><div class="table-scroll"><table class="sale-detail-table"><thead><tr><th>ITEM</th><th>QUANTIDADE</th><th>VALOR UNITÁRIO</th><th>TOTAL</th></tr></thead><tbody>${items.map(item => `<tr><td>${escapeHtml(item.name || "Item")}</td><td>${item.quantity}</td><td>${money(item.price)}</td><td class="price-cell">${money(item.price * item.quantity)}</td></tr>`).join("") || '<tr><td colspan="4">Esta venda não possui itens detalhados.</td></tr>'}</tbody></table></div><div class="sale-detail-totals"><div><span>Subtotal</span><strong>${money(subtotal)}</strong></div><div><span>Desconto</span><strong>− ${money(discount)}</strong></div><div class="sale-detail-total"><span>Total da venda</span><strong>${money(sale.total)}</strong></div></div>`;
}
function openSaleDetails(saleId) {
  if (!state.sales.some(sale => sale.id === saleId)) return showToast("Não foi possível localizar esta venda.");
  selectedSaleId = saleId;
  setView("sale-detail");
}
function downloadSalesReport() {
  const from = $("#sales-date-from").value, to = $("#sales-date-to").value;
  if (from && to && from > to) return showToast("A data inicial deve ser anterior à data final.");
  const sales = salesInPeriod(from, to);
  if (!sales.length) return showToast("Não há vendas neste período para baixar.");
  const range = from || to ? `${from || "inicio"}_a_${to || "hoje"}` : "todas";
  const url = URL.createObjectURL(new Blob([salesReportCsv(sales)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `relatorio-vendas-${range}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function renderProducts() {
  const search = $("#product-search").value.trim().toLocaleLowerCase("pt-BR"), category = $("#category-filter").value;
  const products = state.products.filter(product => (!category || product.category === category) && `${product.name} ${product.category} ${product.sku}`.toLocaleLowerCase("pt-BR").includes(search));
  $("#catalog-total").textContent = `${products.length} ${products.length === 1 ? "produto" : "produtos"}`;
  $("#products-table").innerHTML = products.map((product, index) => `<tr><td><div class="product-cell"><span class="product-thumb" data-tone="${index % 4}">${product.image ? `<img src="${escapeHtml(product.image)}" alt="">` : escapeHtml(product.emoji || iconFor(product.category))}</span>${escapeHtml(product.name)}</div></td><td><span class="category-pill">${escapeHtml(product.category)}</span></td><td class="price-cell">${money(product.price)}</td><td><span class="stock-pill ${product.stock <= 3 ? "low" : "ok"}">${product.stock} un.</span></td><td><div class="row-actions"><button class="icon-button" data-edit-product="${escapeHtml(product.id)}" title="Editar produto">✎</button><button class="icon-button danger" data-delete-product="${escapeHtml(product.id)}" title="Excluir produto">×</button></div></td></tr>`).join("");
  $("#products-empty").classList.toggle("hidden", products.length > 0);
  $("#products-table").closest("table").classList.toggle("hidden", products.length === 0);
  const filter = $("#category-filter"), current = filter.value;
  const availableCategories = [...new Set(state.products.map(product => product.category))];
  filter.innerHTML = '<option value="">Todas as categorias</option>' + availableCategories.map(item => `<option value="${escapeHtml(item)}">${escapeHtml(item)}</option>`).join("");
  filter.value = availableCategories.includes(current) ? current : "";
}
function renderKits() {
  $("#kit-count").textContent = state.kits.length;
  $("#kits-empty").classList.toggle("hidden", state.kits.length > 0);
  $("#kits-grid").classList.toggle("hidden", state.kits.length === 0);
  $("#kits-grid").innerHTML = state.kits.map((kit, index) => {
    const items = kitItems(kit), emojis = items.slice(0, 3).map(item => `<span class="kit-art-emoji">${item.product ? item.product.image ? `<img src="${escapeHtml(item.product.image)}" alt="">` : escapeHtml(item.product.emoji || iconFor(item.product.category)) : "▧"}</span>`).join("");
    const itemText = items.map(item => `${item.quantity}× ${escapeHtml(item.product ? item.product.name : `Kit ${item.kit.name}`)}`).join("<br>");
    return `<article class="kit-card"><div class="kit-art kit-art-${index % 3}">${emojis || '<span class="kit-art-emoji">▧</span>'}</div><div class="kit-body"><div class="kit-title-row"><h3>${escapeHtml(kit.name)}</h3><span class="kit-price">${money(kit.price)}</span></div><p>${items.length} ${items.length === 1 ? "item" : "itens"} · Código: ${escapeHtml(kit.sku || "—")}</p><div class="kit-items-list">${itemText || "Produtos não disponíveis"}</div><div class="kit-footer"><span>Total dos produtos</span><div class="kit-actions"><button class="icon-button" data-edit-kit="${escapeHtml(kit.id)}" title="Editar kit">✎</button><button class="icon-button danger" data-delete-kit="${escapeHtml(kit.id)}" title="Excluir kit">×</button></div></div></div></article>`;
  }).join("");
}
function renderPos() {
  const categoriesForPos = ["Todos", ...new Set(state.products.map(product => product.category))];
  if (!categoriesForPos.includes(currentCategory)) currentCategory = "Todos";
  $("#pos-categories").innerHTML = categoriesForPos.map(category => `<button class="chip ${category === currentCategory ? "active" : ""}" data-category="${escapeHtml(category)}">${escapeHtml(category)}</button>`).join("");
  const search = $("#pos-search").value.trim().toLocaleLowerCase("pt-BR");
  const products = state.products.filter(product => (currentCategory === "Todos" || product.category === currentCategory) && `${product.name} ${product.category} ${product.sku}`.toLocaleLowerCase("pt-BR").includes(search));
  const kits = state.kits.filter(kit => currentCategory === "Todos" && `${kit.name} ${kit.sku || ""}`.toLocaleLowerCase("pt-BR").includes(search));
  const items = [
    ...products.map(product => ({ id: product.id, name: product.name, category: product.category, sku: product.sku, price: product.price, emoji: product.emoji || iconFor(product.category), image: product.image, stock: product.stock, kind: "product" })),
    ...kits.map(kit => ({ id: kit.id, name: kit.name, category: "Kit especial", sku: kit.sku, price: kit.price, emoji: "▧", stock: Infinity, kind: "kit" }))
  ];
  $("#pos-items").innerHTML = items.length ? items.map((item, index) => `<article class="pos-item" data-add-cart="${item.kind}:${escapeHtml(item.id)}"><div class="pos-item-art" data-tone="${index % 4}">${item.image ? `<img src="${escapeHtml(item.image)}" alt="">` : escapeHtml(item.emoji)}${item.kind === "product" ? `<span class="item-stock">${item.stock} un.</span>` : ""}</div><h3>${escapeHtml(item.name)}</h3><p>${escapeHtml(item.category)}${item.sku ? ` · ${escapeHtml(item.sku)}` : ""}</p><strong class="pos-item-price">${money(item.price)}</strong></article>`).join("") : '<div class="pos-empty">Nenhum item encontrado. Cadastre um produto ou adicione um item avulso.</div>';
  renderCart();
}
function renderCart() {
  const count = cart.reduce((sum, item) => sum + item.quantity, 0), total = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  $("#cart-item-count").textContent = `${count} ${count === 1 ? "item" : "itens"}`;
  $("#cart-subtotal").textContent = money(total);
  $("#cart-total").textContent = money(total);
  $("#finish-sale").disabled = cart.length === 0;
  $("#cart-empty").classList.toggle("hidden", cart.length > 0);
  $("#cart-items").innerHTML = cart.map(item => `<div class="cart-line"><span class="cart-line-icon">${item.image ? `<img src="${escapeHtml(item.image)}" alt="">` : escapeHtml(item.emoji)}</span><div><div class="cart-line-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div><div class="cart-line-sub">${money(item.price)} cada</div></div><div class="cart-line-right"><div class="cart-line-price">${money(item.price * item.quantity)}</div><div class="qty-control"><button data-cart-qty="${escapeHtml(item.key)}" data-delta="-1" aria-label="Diminuir quantidade">−</button><input class="qty-input" type="number" min="1" step="1" value="${item.quantity}" data-cart-input="${escapeHtml(item.key)}" aria-label="Quantidade de ${escapeHtml(item.name)}"><button data-cart-qty="${escapeHtml(item.key)}" data-delta="1" aria-label="Aumentar quantidade">+</button></div></div></div>`).join("");
}
function openModal({ eyebrow, title, content, onSubmit, submitText = "Salvar" }) {
  $("#modal-eyebrow").textContent = eyebrow;
  $("#modal-title").textContent = title;
  $("#modal-content").innerHTML = `<form id="modal-form">${content}<div class="modal-actions"><button type="button" class="button button-light" id="cancel-modal">Cancelar</button><button type="submit" class="button button-dark">${submitText}</button></div></form>`;
  $("#modal-backdrop").classList.remove("hidden");
  setupTextAndMoneyFormatting($("#modal-form"));
  $("#cancel-modal").addEventListener("click", closeModal);
  $("#modal-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget, submitButton = form.querySelector('[type="submit"]');
    submitButton.disabled = true;
    try { await onSubmit(new FormData(form)); }
    catch (error) {
      console.error("Não foi possível concluir o formulário:", error);
      showToast(error instanceof Error ? error.message : "Não foi possível concluir esta operação.");
    } finally {
      if (form.isConnected) submitButton.disabled = false;
    }
  });
  $("#modal-content input:not([type=checkbox])")?.focus();
}
function closeModal() {
  $("#modal-backdrop").classList.add("hidden");
  if (productPreviewUrl) URL.revokeObjectURL(productPreviewUrl);
  productPreviewUrl = null;
}
function compressProductImage(file) {
  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!allowedTypes.includes(file.type)) throw new Error("Escolha uma imagem JPG, PNG ou WEBP.");
  if (file.size > 8 * 1024 * 1024) throw new Error("A imagem deve ter no máximo 8 MB.");
  const objectUrl = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      try {
        const maxDimension = 900, scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(image.naturalWidth * scale);
        canvas.height = Math.round(image.naturalHeight * scale);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Não foi possível processar a imagem.");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.82));
      } catch (error) {
        reject(error);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Não foi possível abrir esta imagem."));
    };
    image.src = objectUrl;
  });
}
function productForm(product = {}) {
  editingProductId = product.id || null;
  const code = product.id ? product.sku : getNextCode();
  openModal({
    eyebrow: product.id ? "ATUALIZE SEU CATÁLOGO" : "NOVO CADASTRO",
    title: product.id ? "Editar produto" : "Cadastrar produto",
    content: `<div class="form-grid"><div class="form-field full"><label for="field-name">Nome do produto *</label><input id="field-name" name="name" required maxlength="70" placeholder="Ex.: Perfume Floral" value="${escapeHtml(product.name || "")}"></div><div class="form-field full"><label for="field-image">Foto do produto</label><div class="product-photo-field"><div class="product-photo-preview" id="product-photo-preview">${product.image ? `<img src="${escapeHtml(product.image)}" alt="Foto atual do produto">` : '<span>◇</span>'}</div><div class="product-photo-controls"><input id="field-image" name="image" type="file" accept="image/jpeg,image/png,image/webp"><small>JPG, PNG ou WEBP · até 8 MB</small>${product.image ? '<label class="remove-photo"><input name="remove-image" type="checkbox"> Remover foto atual</label>' : ""}</div></div></div><div class="form-field"><label for="field-category">Categoria *</label><select id="field-category" name="category" required>${categories.map(category => `<option ${product.category === category ? "selected" : ""}>${category}</option>`).join("")}</select></div><div class="form-field"><label for="field-sku">Código / SKU</label><input id="field-sku" name="sku" maxlength="3" readonly value="${escapeHtml(code)}"></div><div class="form-field"><label for="field-price">Preço de venda (R$) *</label><input id="field-price" name="price" type="text" inputmode="decimal" required placeholder="0,00" value="${product.price != null ? formatMoneyInput(product.price) : ""}"></div><div class="form-field"><label for="field-stock">Quantidade em estoque *</label><input id="field-stock" name="stock" type="number" min="0" step="1" required placeholder="0" value="${product.stock ?? ""}"></div></div>`,
    onSubmit: async form => {
      const name = titleCase(form.get("name")), price = parseMoneyInput(form.get("price")), stock = Number(form.get("stock"));
      if (!name || !Number.isFinite(price) || price <= 0 || !Number.isInteger(stock) || stock < 0) return showToast("Confira o nome, o preço e a quantidade informados.");
      const selectedImage = form.get("image");
      const image = selectedImage instanceof File && selectedImage.size > 0
        ? await compressProductImage(selectedImage)
        : form.get("remove-image") === "on" ? "" : product.image || "";
      const productData = { name, category: String(form.get("category")), sku: code, price, stock, image, emoji: product.emoji || iconFor(String(form.get("category"))) };
      if (editingProductId) Object.assign(productById(editingProductId), productData);
      else state.products.unshift({ ...productData, id: crypto.randomUUID() });
      save(); closeModal(); refresh(); showToast(editingProductId ? "Produto atualizado!" : "Produto cadastrado!");
    }
  });
  const imageInput = $("#field-image");
  imageInput.addEventListener("change", () => {
    const file = imageInput.files[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
      imageInput.value = "";
      if (productPreviewUrl) URL.revokeObjectURL(productPreviewUrl);
      productPreviewUrl = null;
      $("#product-photo-preview").innerHTML = product.image ? `<img src="${escapeHtml(product.image)}" alt="Foto atual do produto">` : "<span>◇</span>";
      return showToast(file.size > 8 * 1024 * 1024 ? "A imagem deve ter no máximo 8 MB." : "Escolha uma imagem JPG, PNG ou WEBP.");
    }
    if (productPreviewUrl) URL.revokeObjectURL(productPreviewUrl);
    productPreviewUrl = URL.createObjectURL(file);
    $("#product-photo-preview").innerHTML = `<img src="${productPreviewUrl}" alt="Prévia da foto do produto">`;
  });
}
function kitForm(kit = {}) {
  editingKitId = kit.id || null;
  const code = kit.id ? kit.sku : getNextCode();
  const existing = new Map((kit.items || []).map(item => [`${item.kitId ? "kit" : "product"}:${item.kitId || item.productId}`, item.quantity]));
  const options = [
    ...state.products.map(product => ({ type: "product", id: product.id, name: product.name, price: product.price })),
    ...state.kits.filter(candidate => candidate.id !== editingKitId && !kitContains(candidate, editingKitId)).map(candidate => ({ type: "kit", id: candidate.id, name: `Kit ${candidate.name}`, price: candidate.price }))
  ];
  const optionMarkup = options.map(option => {
    const key = `${option.type}:${option.id}`, quantity = existing.get(key) || 1;
    return `<div class="kit-option"><input id="kit-item-${escapeHtml(key)}" type="checkbox" name="kit-item" value="${escapeHtml(key)}" ${existing.has(key) ? "checked" : ""}><label for="kit-item-${escapeHtml(key)}"><strong>${escapeHtml(option.name)}</strong></label><span>${money(option.price)} &nbsp;<input type="number" min="1" step="1" name="qty-${escapeHtml(key)}" value="${quantity}" aria-label="Quantidade de ${escapeHtml(option.name)}"></span></div>`;
  }).join("");
  const optionsMarkup = optionMarkup || '<p class="form-help">Cadastre ao menos um produto ou kit antes de criar uma combinação.</p>';
  openModal({
    eyebrow: kit.id ? "EDITE SUA COMBINAÇÃO" : "NOVA COMBINAÇÃO",
    title: kit.id ? "Editar kit" : "Criar kit",
    submitText: kit.id ? "Salvar alterações" : "Criar kit",
    content: `<div class="form-grid"><div class="form-field full"><label for="kit-name">Nome do kit *</label><input id="kit-name" name="name" required maxlength="70" placeholder="Ex.: Kit Presente Especial" value="${escapeHtml(kit.name || "")}"></div><div class="form-field full"><label for="kit-sku">Código exclusivo do kit</label><input id="kit-sku" name="sku" maxlength="3" readonly value="${escapeHtml(code)}"></div><div class="form-field full"><span class="form-label">Valor total dos produtos selecionados</span><div class="kit-total-preview" id="kit-total-price">R$ 0,00</div><small class="form-help">O valor é atualizado automaticamente conforme os itens e quantidades selecionados.</small></div><div class="form-field full"><label>Produtos e kits da composição *</label><div class="kit-options">${optionsMarkup}</div></div></div>`,
    onSubmit: form => {
      const name = titleCase(form.get("name")), sku = code;
      const selected = form.getAll("kit-item").map(value => {
        const [type, id] = String(value).split(":");
        const item = type === "kit" ? { kitId: id } : { productId: id };
        return { ...item, quantity: Number(form.get(`qty-${value}`)) };
      });
      if (!name || !sku || !selected.length || selected.some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || (item.productId && !productById(item.productId)) || (item.kitId && (!kitById(item.kitId) || kitContains(kitById(item.kitId), editingKitId))))) {
        return showToast("Informe o nome e ao menos um produto ou kit com quantidade válida, sem incluir uma combinação circular.");
      }
      const priceCents = kitCompositionPriceCents({ id: editingKitId || "new-kit", items: selected });
      if (priceCents === null) return showToast("Confira os itens e as quantidades da composição.");
      const price = priceCents / 100;
      const data = { name, sku, price, items: selected };
      if (editingKitId) Object.assign(state.kits.find(item => item.id === editingKitId), data);
      else state.kits.unshift({ ...data, id: crypto.randomUUID() });
      save(); closeModal(); refresh(); showToast(editingKitId ? "Kit atualizado!" : "Kit criado com sucesso!");
    }
  });
  const form = $("#modal-form");
  const updateKitTotal = () => {
    const selected = [...form.querySelectorAll('input[name="kit-item"]:checked')].map(input => {
      const [type, id] = input.value.split(":");
      const item = type === "kit" ? { kitId: id } : { productId: id };
      return { ...item, quantity: Number(form.elements.namedItem(`qty-${input.value}`).value) };
    });
    const totalCents = kitCompositionPriceCents({ id: editingKitId || "new-kit", items: selected });
    $("#kit-total-price").textContent = totalCents === null ? "Confira os itens e quantidades" : money(totalCents / 100);
  };
  form.addEventListener("input", updateKitTotal);
  form.addEventListener("change", updateKitTotal);
  updateKitTotal();
}
function addToCart(kind, id, quantity = 1) {
  const source = kind === "product" ? productById(id) : state.kits.find(kit => kit.id === id);
  if (!source) return;
  const key = `${kind}:${id}`, inCart = cart.find(item => item.key === key);
  const nextCart = cart.map(item => item.key === key ? { ...item, quantity: item.quantity + quantity } : item);
  if (!inCart) nextCart.push({ key, kind, id, name: source.name, price: source.price, emoji: source.emoji || (kind === "kit" ? "▧" : iconFor(source.category)), quantity });
  const shortage = inventoryShortage(nextCart);
  if (shortage) return showToast(`Estoque insuficiente para ${shortage}.`);
  cart = nextCart;
  renderCart();
}
function inventoryShortage(items) {
  const required = new Map();
  for (const item of items) {
    if (item.kind === "product") required.set(item.id, (required.get(item.id) || 0) + item.quantity);
    if (item.kind === "kit") {
      const issue = addKitRequirements(kitById(item.id), item.quantity, required);
      if (issue) return issue;
    }
  }
  for (const [productId, quantity] of required) {
    const product = productById(productId);
    if (!product || product.stock < quantity) return product ? product.name : "um produto removido do catálogo";
  }
  return null;
}
function adjustCart(key, delta) {
  const item = cart.find(entry => entry.key === key);
  if (!item) return;
  if (delta < 0 && item.quantity === 1) cart = cart.filter(entry => entry.key !== key);
  else if (delta > 0) {
    const nextCart = cart.map(entry => entry.key === key ? { ...entry, quantity: entry.quantity + 1 } : entry);
    const shortage = inventoryShortage(nextCart);
    if (shortage) return showToast(`Estoque insuficiente para ${shortage}.`);
    cart = nextCart;
  } else item.quantity += delta;
  renderCart();
}
function setCartQuantity(key, quantity) {
  const item = cart.find(entry => entry.key === key);
  if (!item) return;
  if (!Number.isInteger(quantity) || quantity < 1) {
    cart = cart.filter(entry => entry.key !== key);
    renderCart();
    return;
  }
  const nextCart = cart.map(entry => entry.key === key ? { ...entry, quantity } : entry);
  const shortage = inventoryShortage(nextCart);
  if (shortage) {
    showToast(`Estoque insuficiente para ${shortage}.`);
    renderCart();
    return;
  }
  cart = nextCart;
  renderCart();
}
function finishSale() {
  if (!cart.length) return;
  const shortage = inventoryShortage(cart);
  if (shortage) return showToast(`Estoque insuficiente para ${shortage}.`);
  const subtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const paymentOptions = ["Dinheiro", "Pix", "Cartão de débito", "Cartão de crédito"];
  openModal({
    eyebrow: "CONFIRME O PEDIDO",
    title: "Finalizar venda",
    submitText: "Confirmar venda",
    content: `<div class="form-grid"><div class="form-field full"><label for="customer-name">Nome do cliente (opcional)</label><input id="customer-name" name="customer" maxlength="60" placeholder="Ex.: Maria Silva"></div><div class="form-field full"><label for="payment-method">Forma de pagamento *</label><select id="payment-method" name="payment" required>${paymentOptions.map(option => `<option>${option}</option>`).join("")}</select></div><div class="form-field"><label for="sale-discount">Desconto (R$)</label><input id="sale-discount" name="discount" type="text" inputmode="decimal" placeholder="0,00" value="0,00"></div><div class="form-field"><label>Total do pedido</label><strong id="final-sale-total" style="font:600 24px var(--display);padding:4px 0">${money(subtotal)}</strong></div><div class="form-field full"><small class="form-help">Subtotal: ${money(subtotal)} · Desconto não pode ser maior que o subtotal.</small></div></div>`,
    onSubmit: form => {
      const currentShortage = inventoryShortage(cart);
      if (currentShortage) return showToast(`Estoque insuficiente para ${currentShortage}.`);
      const customer = titleCase(form.get("customer")) || "Venda Balcão", payment = String(form.get("payment"));
      const discount = parseMoneyInput(form.get("discount"));
      if (!Number.isFinite(discount) || discount < 0) return showToast("Informe um desconto válido.");
      if (discount > subtotal) return showToast("O desconto não pode ser maior que o subtotal.");
      const total = Math.round((subtotal - discount) * 100) / 100;
      const items = cart.map(item => ({ name: item.name, quantity: item.quantity, price: item.price }));
      const required = new Map();
      cart.forEach(item => {
        if (item.kind === "product") required.set(item.id, (required.get(item.id) || 0) + item.quantity);
        else if (item.kind === "kit") addKitRequirements(kitById(item.id), item.quantity, required);
      });
      for (const [productId, quantity] of required) productById(productId).stock -= quantity;
      state.sales.unshift({ id: crypto.randomUUID(), date: new Date().toISOString(), customer, payment, subtotal, discount, total, items });
      save(); cart = []; closeModal(); refresh(); setView("pos"); renderPos();
      openSuccess(total, subtotal, discount, customer, payment, items.length);
    }
  });
  const discountInput = $("#sale-discount");
  discountInput.addEventListener("input", () => {
    const discount = parseMoneyInput(discountInput.value);
    const total = Number.isFinite(discount) ? Math.max(0, subtotal - discount) : subtotal;
    $("#final-sale-total").textContent = money(total);
  });
}
function openSuccess(total, subtotal, discount, customer, payment, itemCount) {
  $("#modal-eyebrow").textContent = "VENDA REGISTRADA";
  $("#modal-title").textContent = "";
  $("#modal-content").innerHTML = `<div class="sale-success"><div class="success-icon">✓</div><h3>Venda concluída!</h3><p>O pedido foi registrado e o estoque atualizado.</p><div class="success-total">${money(total)}</div><div class="success-details"><strong>Cliente:</strong> ${escapeHtml(customer)}<br><strong>Pagamento:</strong> ${escapeHtml(payment)}<br><strong>Itens:</strong> ${itemCount}<br><strong>Subtotal:</strong> ${money(subtotal)}<br><strong>Desconto:</strong> ${money(discount)}</div><div class="success-actions"><button class="button button-dark" id="success-done">Continuar vendendo</button></div></div>`;
  $("#modal-backdrop").classList.remove("hidden");
  $("#success-done").addEventListener("click", closeModal);
}
function addCustomItem() {
  openModal({
    eyebrow: "VENDA AVULSA",
    title: "Adicionar item avulso",
    content: `<div class="form-grid"><div class="form-field full"><label for="custom-name">Nome do item *</label><input id="custom-name" name="name" required maxlength="70" placeholder="Ex.: Produto especial"></div><div class="form-field full"><label for="custom-price">Preço (R$) *</label><input id="custom-price" name="price" type="text" inputmode="decimal" required placeholder="0,00"></div><div class="form-field full"><label for="custom-quantity">Quantidade *</label><input id="custom-quantity" name="quantity" type="number" min="1" step="1" required value="1"></div></div>`,
    onSubmit: form => {
      const name = titleCase(form.get("name")), price = parseMoneyInput(form.get("price")), quantity = Number(form.get("quantity"));
      if (!name || !Number.isFinite(price) || price <= 0 || !Number.isInteger(quantity) || quantity < 1) return showToast("Confira o nome, o preço e a quantidade informados.");
      const key = `custom:${crypto.randomUUID()}`;
      cart.push({ key, kind: "custom", id: key, name, price, emoji: "◇", quantity });
      closeModal(); renderCart(); showToast("Item avulso adicionado ao pedido.");
    }
  });
}
function refresh() { renderDashboard(); renderProducts(); renderKits(); renderPos(); renderSales(); }

document.querySelectorAll(".nav-link").forEach(link => link.addEventListener("click", () => setView(link.dataset.view)));
document.querySelectorAll("[data-go]").forEach(button => button.addEventListener("click", () => setView(button.dataset.go)));
$("#recent-sales").addEventListener("click", event => {
  const sale = event.target.closest("[data-sale-detail]");
  if (sale) openSaleDetails(sale.dataset.saleDetail);
});
$("#sales-table-body").addEventListener("click", event => {
  const sale = event.target.closest("[data-sale-detail]");
  if (sale) openSaleDetails(sale.dataset.saleDetail);
});
document.addEventListener("click", event => {
  if (event.target.closest("[data-back-sales]")) setView("sales");
});
$("#sales-date-from").addEventListener("change", renderSales);
$("#sales-date-to").addEventListener("change", renderSales);
$("#clear-sales-dates").addEventListener("click", () => {
  $("#sales-date-from").value = "";
  $("#sales-date-to").value = "";
  renderSales();
});
$("#download-sales-report").addEventListener("click", downloadSalesReport);
$("#add-product-button").addEventListener("click", () => productForm());
$("#empty-add-product").addEventListener("click", () => productForm());
$("#add-kit-button").addEventListener("click", () => kitForm());
$("#empty-add-kit").addEventListener("click", () => kitForm());
$("#add-custom-button").addEventListener("click", addCustomItem);
$("#finish-sale").addEventListener("click", finishSale);
$("#clear-cart").addEventListener("click", () => { cart = []; renderCart(); });
$("#modal-close").addEventListener("click", closeModal);
$("#modal-backdrop").addEventListener("click", event => { if (event.target === $("#modal-backdrop")) closeModal(); });
document.addEventListener("keydown", event => { if (event.key === "Escape") closeModal(); });
$("#product-search").addEventListener("input", renderProducts);
$("#category-filter").addEventListener("change", renderProducts);
$("#pos-search").addEventListener("input", renderPos);
$("#products-table").addEventListener("click", event => {
  const edit = event.target.closest("[data-edit-product]"), remove = event.target.closest("[data-delete-product]");
  if (edit) productForm(productById(edit.dataset.editProduct));
  if (remove) {
    const product = productById(remove.dataset.deleteProduct);
    const usedInKit = state.kits.some(kit => kit.items.some(item => item.productId === product.id));
    const inCart = cart.some(item => item.kind === "product" && item.id === product.id);
    if (usedInKit || inCart) return showToast("Remova este produto dos kits e do pedido atual antes de excluí-lo.");
    if (!window.confirm(`Excluir "${product.name}" do catálogo?`)) return;
    state.products = state.products.filter(item => item.id !== product.id);
    save(); refresh(); showToast("Produto removido do catálogo e dos kits.");
  }
});
$("#kits-grid").addEventListener("click", event => {
  const edit = event.target.closest("[data-edit-kit]"), remove = event.target.closest("[data-delete-kit]");
  if (edit) kitForm(state.kits.find(kit => kit.id === edit.dataset.editKit));
  if (remove) {
    const kit = state.kits.find(item => item.id === remove.dataset.deleteKit);
    const usedInKit = state.kits.some(parent => parent.id !== kit.id && parent.items.some(item => item.kitId === kit.id));
    const inCart = cart.some(item => item.kind === "kit" && item.id === kit.id);
    if (usedInKit || inCart) return showToast("Remova este kit das combinações e do pedido atual antes de excluí-lo.");
    if (!window.confirm(`Excluir o kit "${kit.name}"?`)) return;
    state.kits = state.kits.filter(item => item.id !== kit.id);
    save(); refresh(); showToast("Kit removido.");
  }
});
$("#pos-categories").addEventListener("click", event => {
  const button = event.target.closest("[data-category]");
  if (button) { currentCategory = button.dataset.category; renderPos(); }
});
$("#pos-items").addEventListener("click", event => {
  const card = event.target.closest("[data-add-cart]");
  if (card) { const [kind, ...id] = card.dataset.addCart.split(":"); addToCart(kind, id.join(":")); }
});
$("#cart-items").addEventListener("click", event => {
  const button = event.target.closest("[data-cart-qty]");
  if (button) adjustCart(button.dataset.cartQty, Number(button.dataset.delta));
});
$("#cart-items").addEventListener("change", event => {
  const input = event.target.closest("[data-cart-input]");
  if (input) setCartQuantity(input.dataset.cartInput, Number(input.value));
});

document.querySelectorAll("#category-filter").forEach(filter => {
  filter.innerHTML = '<option value="">Todas as categorias</option>' + categories.map(category => `<option value="${category}">${category}</option>`).join("");
});
refresh();

let supabaseAuthClient = null;
const AUTHENTICATION_DISABLED = false;
const DEFAULT_SUPABASE_CONFIG = {
  supabaseUrl: "https://lzntgformxrfvcysmhdl.supabase.co",
  supabaseAnonKey: "sb_publishable_kxoQRKnx2BXXQh8wuH0B3A_gRqfwAob"
};
let databaseReady = false;
function showLoginScreen(message = "") {
  $("#app-shell").classList.add("hidden");
  $("#login-screen").classList.remove("hidden");
  $("#login-error").textContent = message;
  $("#login-error").classList.toggle("hidden", !message);
  $("#login-submit").disabled = !supabaseAuthClient;
}
async function showAuthenticatedApp(session) {
  $("#login-screen").classList.add("hidden");
  $("#app-shell").classList.remove("hidden");
  if (AUTHENTICATION_DISABLED) $("#logout-button").classList.add("hidden");
  const user = session.user || {}, email = user.email || "";
  const displayName = user.user_metadata && user.user_metadata.full_name ? user.user_metadata.full_name : email || "Minha conta";
  $("#user-name").textContent = user.user_metadata && user.user_metadata.full_name ? titleCase(displayName) : displayName;
  $("#user-avatar").textContent = (displayName.trim().charAt(0) || "M").toLocaleUpperCase("pt-BR");
  await loadDatabaseState();
}
function authErrorMessage(error) {
  const message = error && error.message ? error.message : "";
  if (/invalid login credentials/i.test(message)) return "E-mail ou senha inválidos.";
  if (/email not confirmed/i.test(message)) return "Confirme seu e-mail antes de entrar.";
  if (/failed to fetch|networkerror/i.test(message)) return "Não foi possível conectar ao Supabase. Verifique sua conexão e tente novamente.";
  return message || "Não foi possível entrar. Tente novamente.";
}
async function getDatabaseUser() {
  if (!supabaseAuthClient) throw new Error("O Supabase não está conectado.");
  const { data, error } = await supabaseAuthClient.auth.getUser();
  if (error) throw error;
  if (!data.user) throw new Error("Sua sessão expirou. Entre novamente.");
  return data.user;
}
async function loadDatabaseState() {
  if (!supabaseAuthClient) return;
  try {
    const user = await getDatabaseUser();
    const [productsResult, kitsResult, kitItemsResult, salesResult] = await Promise.all([
      supabaseAuthClient.from("products").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
      supabaseAuthClient.from("kits").select("*").eq("user_id", user.id).order("created_at", { ascending: false }),
      supabaseAuthClient.from("kit_items").select("kit_id,product_id,child_kit_id,quantity"),
      supabaseAuthClient.from("sales").select("*").eq("user_id", user.id).order("sale_date", { ascending: false })
    ]);
    for (const result of [productsResult, kitsResult, kitItemsResult, salesResult]) {
      if (result.error) throw result.error;
    }
    state.products = (productsResult.data || []).map(row => ({
      id: row.id,
      name: titleCase(row.name),
      category: row.category,
      sku: row.sku || "",
      price: Number(row.price),
      stock: Number(row.stock),
      image: row.image || "",
      emoji: row.emoji || ""
    }));
    const kitItemsByKit = new Map();
    for (const row of kitItemsResult.data || []) {
      if (!kitItemsByKit.has(row.kit_id)) kitItemsByKit.set(row.kit_id, []);
      kitItemsByKit.get(row.kit_id).push(row.child_kit_id
        ? { kitId: row.child_kit_id, quantity: Number(row.quantity) }
        : { productId: row.product_id, quantity: Number(row.quantity) });
    }
    state.kits = (kitsResult.data || []).map(row => ({
      id: row.id,
      name: titleCase(row.name),
      sku: row.sku,
      price: Number(row.price),
      items: kitItemsByKit.get(row.id) || []
    }));
    state.sales = (salesResult.data || []).map(row => ({
      id: row.id,
      date: row.sale_date,
      customer: titleCase(row.customer),
      payment: row.payment,
      subtotal: row.subtotal == null ? Number(row.total) : Number(row.subtotal),
      discount: row.discount == null ? 0 : Number(row.discount),
      total: Number(row.total),
      items: (row.items || []).map(item => ({ ...item, name: titleCase(item.name) }))
    }));
    const databaseCodes = new Set();
    for (const item of [...state.products, ...state.kits]) {
      let code = codeFromItem(item);
      if (!code || databaseCodes.has(code)) {
        let number = 1;
        while (databaseCodes.has(String(number).padStart(3, "0"))) number++;
        code = String(number).padStart(3, "0");
      }
      databaseCodes.add(code);
      item.sku = code;
    }
    databaseReady = true;
    refresh();
  } catch (error) {
    databaseReady = false;
    console.error("Não foi possível carregar os dados do Supabase:", error);
    showToast("Banco de dados ainda não disponível. Execute a migração no Supabase.");
  }
}
async function syncDatabaseState() {
  if (!supabaseAuthClient) return;
  try {
    const user = await getDatabaseUser();
    const kitIdsResult = await supabaseAuthClient.from("kits").select("id").eq("user_id", user.id);
    if (kitIdsResult.error) throw kitIdsResult.error;
    const kitIds = (kitIdsResult.data || []).map(row => row.id);
    if (kitIds.length) {
      const deleteKitItems = await supabaseAuthClient.from("kit_items").delete().in("kit_id", kitIds);
      if (deleteKitItems.error) throw deleteKitItems.error;
    }
    for (const table of ["sales", "kits", "products"]) {
      const result = await supabaseAuthClient.from(table).delete().eq("user_id", user.id);
      if (result.error) throw result.error;
    }
    if (state.products.length) {
      const result = await supabaseAuthClient.from("products").insert(state.products.map(product => ({
        id: product.id,
        user_id: user.id,
        name: product.name,
        category: product.category,
        sku: product.sku || "",
        price: product.price,
        stock: product.stock,
        image: product.image || "",
        emoji: product.emoji || ""
      })));
      if (result.error) throw result.error;
    }
    if (state.kits.length) {
      const result = await supabaseAuthClient.from("kits").insert(state.kits.map(kit => ({
        id: kit.id,
        user_id: user.id,
        name: kit.name,
        sku: kit.sku,
        price: kit.price
      })));
      if (result.error) throw result.error;
      const kitItems = state.kits.flatMap(kit => kit.items.map(item => ({
        kit_id: kit.id,
        product_id: item.productId || null,
        child_kit_id: item.kitId || null,
        quantity: item.quantity
      })));
      if (kitItems.length) {
        const kitItemsResult = await supabaseAuthClient.from("kit_items").insert(kitItems);
        if (kitItemsResult.error) throw kitItemsResult.error;
      }
    }
    if (state.sales.length) {
      const result = await supabaseAuthClient.from("sales").insert(state.sales.map(sale => ({
        id: sale.id,
        user_id: user.id,
        sale_date: sale.date,
        customer: sale.customer,
        payment: sale.payment,
        subtotal: sale.subtotal ?? sale.total,
        discount: sale.discount ?? 0,
        total: sale.total,
        items: sale.items
      })));
      if (result.error) throw result.error;
    }
    databaseReady = true;
  } catch (error) {
    databaseReady = false;
    console.error("Não foi possível salvar no Supabase:", error);
    showToast("Não foi possível salvar no banco de dados.");
  }
}
async function initializeAuthentication() {
  if (AUTHENTICATION_DISABLED) {
    showAuthenticatedApp({ user: {} });
    return;
  }
  try {
    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      throw new Error("Não foi possível carregar o cliente de autenticação. Verifique sua conexão e tente recarregar a página.");
    }
    let config;
    try {
      const response = await fetch("/api/supabase-config", { cache: "no-store" });
      let endpointConfig = null;
      try { endpointConfig = await response.json(); } catch {}
      if (response.ok && endpointConfig && endpointConfig.supabaseUrl && endpointConfig.supabaseAnonKey) {
        config = endpointConfig;
      }
    } catch {}
    if (!config) config = DEFAULT_SUPABASE_CONFIG;
    supabaseAuthClient = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
    const { data, error } = await supabaseAuthClient.auth.getSession();
    if (error) throw error;
    supabaseAuthClient.auth.onAuthStateChange((event, session) => {
      if (session) void showAuthenticatedApp(session);
      else if (event === "SIGNED_OUT" || event === "INITIAL_SESSION") showLoginScreen();
    });
    if (data.session) await showAuthenticatedApp(data.session);
    else showLoginScreen();
    $("#login-submit").disabled = false;
  } catch (error) {
    console.error("Não foi possível inicializar a autenticação:", error);
    showLoginScreen(authErrorMessage(error));
  }
}
$("#login-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!supabaseAuthClient) return;
  const submitButton = $("#login-submit");
  submitButton.disabled = true;
  submitButton.innerHTML = "Entrando...";
  $("#login-error").classList.add("hidden");
  try {
    const form = new FormData(event.currentTarget);
    const { data, error } = await supabaseAuthClient.auth.signInWithPassword({
      email: String(form.get("email")).trim(),
      password: String(form.get("password"))
    });
    if (error) throw error;
    if (!data.session) throw new Error("O Supabase não retornou uma sessão válida.");
    showAuthenticatedApp(data.session);
    event.currentTarget.reset();
  } catch (error) {
    $("#login-error").textContent = authErrorMessage(error);
    $("#login-error").classList.remove("hidden");
  } finally {
    submitButton.innerHTML = 'Entrar na minha conta <span>→</span>';
    submitButton.disabled = !supabaseAuthClient;
  }
});
$("#logout-button").addEventListener("click", async () => {
  if (!supabaseAuthClient) return;
  const { error } = await supabaseAuthClient.auth.signOut();
  if (error) {
    console.error("Não foi possível encerrar a sessão:", error);
    showToast("Não foi possível sair da conta. Tente novamente.");
  }
});
initializeAuthentication();
