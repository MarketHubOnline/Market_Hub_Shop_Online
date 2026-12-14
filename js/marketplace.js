// =========================================================
// MARKETPLACE CATEGORIES, SHOPS MALL STRIP, SORTING & GRID
// =========================================================
import { supabaseClient, CATEGORIES, state } from './config.js';
import { escapeHtml, formatPeso, getProductImages, showToast } from './utils.js';
import { switchView } from './navigation.js';
import { openDirectChat } from './chat.js';

const ITEMS_PER_PAGE = 12;
let currentMarketplacePage = 1;

export function initCategoriesUI() {
  const sideList = document.getElementById('sidebar-cat-list');
  const mobileStrip = document.getElementById('mobile-cat-strip');
  const prodCatSelect = document.getElementById('prod-category');

  sideList.innerHTML = CATEGORIES.map(cat => `
    <button class="sidebar-cat-item ${state.selectedCategory === cat ? 'active' : ''}" onclick="selectCategory('${escapeHtml(cat)}')">
      ${escapeHtml(cat)}
    </button>
  `).join('');

  mobileStrip.innerHTML = CATEGORIES.map(cat => `
    <button class="mobile-cat-pill ${state.selectedCategory === cat ? 'active' : ''}" onclick="selectCategory('${escapeHtml(cat)}')">
      ${escapeHtml(cat)}
    </button>
  `).join('');

  if (prodCatSelect) {
    prodCatSelect.innerHTML = CATEGORIES.filter(c => c !== 'All Categories')
      .map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  }
}

export function selectCategory(cat) {
  currentMarketplacePage = 1;
  state.selectedCategory = cat;
  initCategoriesUI();
  if (!document.getElementById('view-product-detail').classList.contains('hidden')) {
    switchView('marketplace');
  }
  renderProducts();
}

export function quickTagCategory(cat) {
  currentMarketplacePage = 1;
  state.selectedShopId = 'all';
  updateShopSelectionUI();
  selectCategory(cat);
}

export function quickTagSearch(term) {
  currentMarketplacePage = 1;
  document.getElementById('search-input').value = term;
  state.selectedCategory = 'All Categories';
  state.selectedShopId = 'all';
  initCategoriesUI();
  updateShopSelectionUI();
  switchView('marketplace');
  renderProducts();
}

export function quickTagFreeShip() {
  currentMarketplacePage = 1;
  document.getElementById('filter-free-ship').checked = true;
  switchView('marketplace');
  renderProducts();
}

export function handleHeaderSearchInput() {
  currentMarketplacePage = 1;
  if (!document.getElementById('view-marketplace').classList.contains('hidden')) {
    renderProducts();
  }
}

export function triggerHeaderSearch() {
  currentMarketplacePage = 1;
  switchView('marketplace');
  renderProducts();
}

export function setSortMode(mode) {
  currentMarketplacePage = 1;
  state.sortMode = mode;
  state.priceSortMode = '';
  document.getElementById('price-sort-select').value = '';
  ['popular', 'latest', 'sales'].forEach(m => {
    document.getElementById(`sort-btn-${m}`)?.classList.toggle('active', m === mode);
  });
  renderProducts();
}

export function setPriceSort(val) {
  currentMarketplacePage = 1;
  state.priceSortMode = val;
  if (val) {
    ['popular', 'latest', 'sales'].forEach(m => document.getElementById(`sort-btn-${m}`)?.classList.remove('active'));
  }
  renderProducts();
}

export function resetAllMarketplaceFilters() {
  currentMarketplacePage = 1;
  document.getElementById('search-input').value = '';
  document.getElementById('filter-free-ship').checked = false;
  document.getElementById('filter-in-stock').checked = false;
  state.selectedCategory = 'All Categories';
  state.selectedShopId = 'all';
  state.sortMode = 'popular';
  state.priceSortMode = '';
  document.getElementById('price-sort-select').value = '';
  initCategoriesUI();
  updateShopSelectionUI();
  setSortMode('popular');
}

export async function loadMarketplaceData() {
  if (!supabaseClient) {
    loadDemoFallbackData();
    return;
  }
  try {
    const grid = document.getElementById('products-grid');
    if (grid && !state.allProducts.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">Loading products...</div>`;
    }
    const [
      { data: prods, error: prodErr },
      { data: sellers, error: sellErr },
      { data: revs, error: revErr }
    ] = await Promise.all([
      supabaseClient.from('products').select('*').order('created_at', { ascending: false }),
      supabaseClient.from('sellers').select('*').eq('status', 'approved'),
      supabaseClient.from('reviews').select('*').order('created_at', { ascending: false })
    ]);
    if (prodErr) console.error('Products fetch error:', prodErr);
    if (sellErr) console.error('Sellers fetch error:', sellErr);
    if (revErr) console.error('Reviews fetch error:', revErr);

    state.allProducts = prods || [];
    state.allSellers = sellers || [];
    state.allReviews = revs || [];
    renderVerifiedShops();
    renderProducts();
    handleDeepLinkFromUrl();
  } catch (err) {
    console.error(err);
  }
}

export function loadDemoFallbackData() {
  state.allSellers = [
    { id: 'demo-s1', user_id: 'u1', shop_name: 'Dangay Fresh Harvest', location: 'Brgy. Dangay, Roxas', phone: '0917-555-0101', status: 'approved', default_shipping_fee: 25, barangay_rates: [{ name: 'Brgy. Dangay', fee: 0 }, { name: 'Poblacion Roxas', fee: 20 }] },
    { id: 'demo-s2', user_id: 'u2', shop_name: 'Mindoro Gadget Hub', location: 'Roxas Town Center', phone: '0918-555-0202', status: 'approved', default_shipping_fee: 50, barangay_rates: [{ name: 'Roxas', fee: 30 }, { name: 'Bongabong', fee: 60 }] }
  ];
  state.allProducts = [
    { id: 'demo-p1', seller_id: 'u1', shop_name: 'Dangay Fresh Harvest', title: 'Fresh Bell Pepper Sultan F1 (1kg Pack)', category: 'Fresh Produce & Farm', cost_price: 95, price: 140, stock: 35, sold_count: 84, is_free_shipping: true, shipping_fee: 0, delivery_area: 'Roxas & Neighboring Towns', description: 'Crisp, thick-walled lowland bell peppers harvested fresh every morning in Brgy. Dangay.', image_url: '' },
    { id: 'demo-p2', seller_id: 'u2', shop_name: 'Mindoro Gadget Hub', title: '65W GaN Fast Charger + Braided Type-C Cable', category: 'Gadgets & Accessories', cost_price: 420, price: 650, stock: 18, sold_count: 42, is_free_shipping: true, shipping_fee: 0, delivery_area: 'All Areas', description: 'High-speed 65W dual-port GaN charger with thermal protection for smartphones and laptops.', image_url: '' },
    { id: 'demo-p3', seller_id: 'u1', shop_name: 'Dangay Fresh Harvest', title: 'Farm-Fresh Sili Panigang & Sitaw Bundle', category: 'Fresh Produce & Farm', cost_price: 40, price: 65, stock: 50, sold_count: 120, is_free_shipping: false, shipping_fee: 20, delivery_area: 'Roxas, Oriental Mindoro', description: 'Newly picked green chili and crisp string beans packed same day.', image_url: '' },
    { id: 'demo-p4', seller_id: 'u2', shop_name: 'Mindoro Gadget Hub', title: 'Gaming Phone Cooler Magnetic Radiator RGB', category: 'Smartphones & Tablets', cost_price: 380, price: 580, stock: 12, sold_count: 29, is_free_shipping: false, shipping_fee: 45, delivery_area: 'All Areas', description: 'Instant semiconductor cooling plate for lag-free mobile gaming sessions.', image_url: '' }
  ];
  renderVerifiedShops();
  renderProducts();
}

export function renderVerifiedShops() {
  const list = document.getElementById('mall-shops-list');
  const dropdown = document.getElementById('shop-filter');

  if (list) {
    if (!state.allSellers.length) {
      list.innerHTML = `<div style="font-size:0.82rem;color:var(--muted);padding:0.4rem;">No verified shops listed yet.</div>`;
    } else {
      list.innerHTML = state.allSellers.map(s => {
    const count = state.allProducts.filter(p => p.seller_id === s.user_id).length;
    const isActive = state.selectedShopId === s.user_id;
    const logoHtml = s.shop_logo
      ? `<img src="${escapeHtml(s.shop_logo)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" />`
      : escapeHtml((s.shop_name || 'S').charAt(0).toUpperCase());

        return `
          <div class="mall-shop-tile ${isActive ? 'active' : ''}" onclick="selectShopFilter('${escapeHtml(s.user_id)}')">
            <div class="mall-shop-logo" style="overflow:hidden;">${logoHtml}</div>
            <div class="mall-shop-name">${escapeHtml(s.shop_name)}</div>
            <div class="mall-shop-meta">${count} item${count === 1 ? '' : 's'}</div>
          </div>
        `;
      }).join('');
    }
  }

  if (dropdown) {
    dropdown.innerHTML = `<option value="all">All Verified Shops (${state.allSellers.length})</option>` +
      state.allSellers.map(s => `<option value="${escapeHtml(s.user_id)}" ${state.selectedShopId === s.user_id ? 'selected' : ''}>${escapeHtml(s.shop_name)}</option>`).join('');
  }
}

let deepLinkProcessed = false;

function syncShopUrlParam(shopId) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('product');
    if (shopId && shopId !== 'all') url.searchParams.set('shop', shopId);
    else url.searchParams.delete('shop');
    window.history.replaceState({}, '', url.toString());
  } catch (_) {}
}

function handleDeepLinkFromUrl() {
  if (deepLinkProcessed) return;
  try {
    const params = new URLSearchParams(window.location.search);
    const prodId = params.get('product');
    const shopId = params.get('shop');

    if (prodId) {
      const exists = state.allProducts.some(p => String(p.id) === String(prodId));
      if (exists && typeof window.openExpandedProduct === 'function') {
        deepLinkProcessed = true;
        window.openExpandedProduct(prodId);
        return;
      }
    }

    if (shopId) {
      const shopExists = state.allSellers.some(s => String(s.user_id) === String(shopId));
      if (shopExists) {
        deepLinkProcessed = true;
        state.selectedShopId = shopId;
        updateShopSelectionUI();
        renderVerifiedShops();
        renderProducts();
      }
    }
  } catch (_) {}
}

export async function shareShopLink(sellerUserId) {
  if (!sellerUserId || sellerUserId === 'all') return;
  const shop = state.allSellers.find(s => s.user_id === sellerUserId);
  const shopName = shop?.shop_name || 'MarketHub Verified Shop';
  const shopLoc = shop?.location ? `📍 ${shop.location}` : '📍 Verified Local Storefront';
  const shopBio = shop?.description?.trim()
    ? shop.description.trim().slice(0, 140)
    : 'Fresh local products & trusted deals with Cash on Delivery (COD) and fast doorstep delivery.';

  const urlObj = new URL(window.location.origin + window.location.pathname);
  urlObj.searchParams.set('shop', String(sellerUserId));
  const shareUrl = urlObj.toString();

  const shareIntro = `🌿 ${shopName} | MarketHub Verified Store\n${shopLoc}\n\n${shopBio}\n\n🛒 Order safely (COD & Local Delivery):`;

  if (navigator.share) {
    try {
      await navigator.share({
        title: `${shopName} — MarketHub Verified Store`,
        text: shareIntro,
        url: shareUrl
      });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }

  const fullCopyText = `${shareIntro}\n${shareUrl}`;
  try {
    await navigator.clipboard.writeText(fullCopyText);
    showToast(`Shop invite & link for "${shopName}" copied! Ready to share on Messenger or Facebook.`);
  } catch (_) {
    window.prompt('Copy this shop invite & link to share:', fullCopyText);
  }
}

export function shareSelectedShop() {
  if (state.selectedShopId && state.selectedShopId !== 'all') {
    shareShopLink(state.selectedShopId);
  }
}

export function selectShopFilter(sellerUserId) {
  currentMarketplacePage = 1;
  state.selectedShopId = (state.selectedShopId === sellerUserId) ? 'all' : sellerUserId;
  syncShopUrlParam(state.selectedShopId);
  updateShopSelectionUI();
  renderVerifiedShops();
  renderProducts();
}

export function handleShopDropdownChange() {
  currentMarketplacePage = 1;
  state.selectedShopId = document.getElementById('shop-filter').value;
  syncShopUrlParam(state.selectedShopId);
  updateShopSelectionUI();
  renderVerifiedShops();
  renderProducts();
}

export function clearShopFilter() {
  currentMarketplacePage = 1;
  state.selectedShopId = 'all';
  syncShopUrlParam('all');
  updateShopSelectionUI();
  renderVerifiedShops();
  renderProducts();
}

export function updateShopSelectionUI() {
  const banner = document.getElementById('selected-shop-banner');
  const hero = document.getElementById('hero-showcase-banner');
  const clearTop = document.getElementById('clear-shop-top-btn');
  const dropdown = document.getElementById('shop-filter');
  if (dropdown) dropdown.value = state.selectedShopId;

  if (state.selectedShopId === 'all') {
    banner.classList.add('hidden');
    hero.classList.remove('hidden');
    clearTop?.classList.add('hidden');
  } else {
    const shop = state.allSellers.find(s => s.user_id === state.selectedShopId);
    banner.classList.remove('hidden');
    hero.classList.add('hidden');
    clearTop?.classList.remove('hidden');
    document.getElementById('selected-shop-title').textContent = shop?.shop_name || 'Seller Shop';

    const locEl = document.getElementById('selected-shop-location');
    if (locEl) {
      locEl.textContent = shop?.location ? `📍 ${shop.location}` : '';
    }

    const subEl = document.getElementById('selected-shop-sub');
    subEl.style.whiteSpace = 'pre-line';
    subEl.textContent = (shop?.description && shop.description.trim())
      ? shop.description.trim()
      : 'Verified local storefront on MarketHub — quality items & fast local delivery.';

    const avatarEl = document.getElementById('selected-shop-avatar');
    avatarEl.style.overflow = 'hidden';
    if (shop?.shop_logo) {
      avatarEl.innerHTML = `<img src="${escapeHtml(shop.shop_logo)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" />`;
    } else {
      avatarEl.textContent = (shop?.shop_name || 'S').charAt(0).toUpperCase();
    }
  }
}

export function openSelectedShopChat() {
  if (state.selectedShopId === 'all') return;
  const shop = state.allSellers.find(s => s.user_id === state.selectedShopId);
  openDirectChat(state.selectedShopId, shop?.shop_name || 'Seller');
}

export function renderProducts() {
  const grid = document.getElementById('products-grid');
  const counter = document.getElementById('results-counter');
  const q = (document.getElementById('search-input')?.value || '').trim().toLowerCase();
  const freeShipOnly = document.getElementById('filter-free-ship')?.checked;
  const inStockOnly = document.getElementById('filter-in-stock')?.checked;

  // Tanging products ng mga APPROVED sellers lang ang makikita ng buyers (suspended/pending/rejected ay matic nakatago)
  const approvedSellerIds = new Set(state.allSellers.map(s => s.user_id));

  let filtered = state.allProducts.filter(p => {
    if (!approvedSellerIds.has(p.seller_id)) return false;

    const isFree = p.is_free_shipping === true;
    const liveShopName = state.allSellers.find(s => s.user_id === p.seller_id)?.shop_name || p.shop_name || '';
    if (state.selectedCategory !== 'All Categories' && p.category !== state.selectedCategory) return false;
    if (state.selectedShopId !== 'all' && p.seller_id !== state.selectedShopId) return false;
    if (freeShipOnly && !isFree) return false;
    if (inStockOnly && Number(p.stock || 0) <= 0) return false;
    if (q) {
      const hay = `${p.title || ''} ${p.category || ''} ${liveShopName} ${p.description || ''} ${p.delivery_area || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (state.priceSortMode === 'price-asc') {
    filtered.sort((a, b) => Number(a.price) - Number(b.price));
  } else if (state.priceSortMode === 'price-desc') {
    filtered.sort((a, b) => Number(b.price) - Number(a.price));
  } else if (state.sortMode === 'sales') {
    filtered.sort((a, b) => Number(b.sold_count || 0) - Number(a.sold_count || 0));
  } else if (state.sortMode === 'latest') {
    filtered.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
  } else {
    filtered.sort((a, b) => (Number(b.sold_count || 0) * 2 + Number(b.stock || 0)) - (Number(a.sold_count || 0) * 2 + Number(a.stock || 0)));
  }

  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / ITEMS_PER_PAGE));
  if (currentMarketplacePage > totalPages) currentMarketplacePage = totalPages;
  if (currentMarketplacePage < 1) currentMarketplacePage = 1;

  const startIdx = (currentMarketplacePage - 1) * ITEMS_PER_PAGE;
  const pageItems = filtered.slice(startIdx, startIdx + ITEMS_PER_PAGE);

  if (!totalItems) {
    counter.textContent = 'Showing 0 items';
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No products matched your filter. Try clearing search or selecting "All Categories".</div>`;
    renderMarketplacePagination(0, 1);
    return;
  }

  counter.textContent = totalPages > 1
    ? `Showing ${startIdx + 1}–${Math.min(startIdx + ITEMS_PER_PAGE, totalItems)} of ${totalItems} items (Page ${currentMarketplacePage}/${totalPages})`
    : `Showing ${totalItems} item${totalItems === 1 ? '' : 's'}`;

  grid.innerHTML = pageItems.map(p => {
    const imgs = getProductImages(p);
    const stockNum = Number(p.stock ?? 99);
    const outOfStock = stockNum <= 0;
    const freeShip = p.is_free_shipping === true;
    const liveShopName = state.allSellers.find(s => s.user_id === p.seller_id)?.shop_name;
    const shopName = liveShopName || p.shop_name || 'Verified Shop';

    return `
      <div class="card" onclick="openExpandedProduct('${escapeHtml(p.id)}')">
        <div class="card-img-wrap">
          <img src="${escapeHtml(imgs[0])}" alt="${escapeHtml(p.title)}" loading="lazy" />
          <span class="card-mall-tag">MALL</span>
          ${outOfStock
            ? `<span class="card-top-badge soldout">SOLD OUT</span>`
            : `<span class="card-top-badge">Stock: ${stockNum}</span>`}
          <div class="card-bottom-overlay">🏪 ${escapeHtml(shopName)}</div>
        </div>
        <div class="card-pure-body">
          <h3 class="card-pure-title">${escapeHtml(p.title)}</h3>
          <div class="card-pure-tags">
            ${freeShip ? `<span class="mini-tag-green">Free Delivery</span>` : `<span class="mini-tag-outline">${Number(p.shipping_fee || 0) > 0 ? `Ship ${formatPeso(p.shipping_fee)}` : 'Barangay Rate'}</span>`}
            <span class="mini-tag-outline">${escapeHtml(p.category || 'Local')}</span>
          </div>
          <div class="card-pure-footer">
            <span class="card-pure-price">${formatPeso(p.price)}</span>
            <span class="card-pure-sold">${Number(p.sold_count || 0)} sold</span>
          </div>
          <div class="card-quick-actions" onclick="event.stopPropagation()">
            <button type="button" class="add-cart-outline" ${outOfStock ? 'disabled' : ''} onclick="addToCartById('${escapeHtml(p.id)}', 1)">
              🛒 Add
            </button>
            <button type="button" class="shop-cta" ${outOfStock ? 'disabled' : ''} onclick="quickBuyNowById('${escapeHtml(p.id)}')">
              ⚡ Buy
            </button>
          </div>
        </div>
      </div>
    `;
  }).join('');

  renderMarketplacePagination(totalItems, totalPages);
}

function renderMarketplacePagination(totalItems, totalPages) {
  const pagEl = document.getElementById('marketplace-pagination');
  if (!pagEl) return;

  if (!totalItems || totalPages <= 1) {
    pagEl.classList.add('hidden');
    pagEl.innerHTML = '';
    return;
  }

  pagEl.classList.remove('hidden');

  const pages = [];
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || Math.abs(i - currentMarketplacePage) <= 1) {
      pages.push(i);
    } else if (pages[pages.length - 1] !== '...') {
      pages.push('...');
    }
  }

  const prevBtn = `<button type="button" class="page-btn" ${currentMarketplacePage <= 1 ? 'disabled' : ''} onclick="goToMarketplacePage(${currentMarketplacePage - 1})">‹ Prev</button>`;
  const pageBtns = pages.map(p =>
    p === '...'
      ? `<span class="page-dots">…</span>`
      : `<button type="button" class="page-btn ${p === currentMarketplacePage ? 'active' : ''}" onclick="goToMarketplacePage(${p})">${p}</button>`
  ).join('');
  const nextBtn = `<button type="button" class="page-btn" ${currentMarketplacePage >= totalPages ? 'disabled' : ''} onclick="goToMarketplacePage(${currentMarketplacePage + 1})">Next ›</button>`;

  pagEl.innerHTML = prevBtn + pageBtns + nextBtn;
}

export function goToMarketplacePage(page) {
  currentMarketplacePage = Math.max(1, Number(page) || 1);
  renderProducts();
  const anchor = document.querySelector('#view-marketplace .sort-bar') || document.getElementById('products-grid');
  if (anchor) {
    anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

Object.assign(window, {
  goToMarketplacePage,
  selectCategory,
  quickTagCategory,
  quickTagSearch,
  quickTagFreeShip,
  handleHeaderSearchInput,
  triggerHeaderSearch,
  setSortMode,
  setPriceSort,
  resetAllMarketplaceFilters,
  selectShopFilter,
  handleShopDropdownChange,
  clearShopFilter,
  shareShopLink,
  shareSelectedShop,
  openSelectedShopChat,
  renderProducts
});
