// =========================================================
// EXPANDED PRODUCT DETAIL PAGE (PDP) & SHOPEE-STYLE COLOR/SIZE OPTIONS
// =========================================================
import { state } from './config.js';
import { escapeHtml, formatPeso, getProductImages, parseProductVariantsFromDesc, showToast } from './utils.js';
import { switchView } from './navigation.js';
import { selectCategory, updateShopSelectionUI, renderVerifiedShops, renderProducts } from './marketplace.js';
import { openDirectChat } from './chat.js';
import { ensureShopReadyForBuyer } from './cart.js';

let pdpActiveVariants = [];
let pdpSelectedVariantIdx = -1;
let pdpActiveColors = [];
let pdpSelectedColorIdx = -1;
let pdpShippingMeta = { weight_kg: 0.5, bulky_tier: 'standard' };

function syncUrlParam(key, value) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('product');
    url.searchParams.delete('shop');
    if (key && value) url.searchParams.set(key, String(value));
    window.history.replaceState({}, '', url.toString());
  } catch (_) {}
}

export async function shareProductLink(productId) {
  const prod = state.allProducts.find(p => String(p.id) === String(productId));
  if (!prod) return;

  const urlObj = new URL(window.location.origin + window.location.pathname);
  urlObj.searchParams.set('product', String(prod.id));
  const shareUrl = urlObj.toString();

  const seller = state.allSellers.find(s => s.user_id === prod.seller_id);
  const shopName = seller?.shop_name || prod.shop_name || 'MarketHub Verified Shop';
  const shopLoc = seller?.location || prod.delivery_area || 'Local Verified Store';
  const shipLabel = prod.is_free_shipping ? '🚚 Free Delivery' : '📦 Fast Local Delivery';
  const shareTitle = `${prod.title} (${formatPeso(prod.price)}) — ${shopName}`;
  const shareIntro = `🌿 ${shopName} | MarketHub Verified Store\n📍 ${shopLoc}\n\n✨ ${prod.title} — ${formatPeso(prod.price)} (${shipLabel})\nSafe checkout via Cash on Delivery (COD):`;

  if (navigator.share) {
    try {
      await navigator.share({ title: shareTitle, text: shareIntro, url: shareUrl });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }

  const fullCopyText = `${shareIntro}\n${shareUrl}`;
  try {
    await navigator.clipboard.writeText(fullCopyText);
    showToast('Product invite & link copied! Ready to share on Messenger or Facebook.');
  } catch (_) {
    window.prompt('Copy this product invite & link to share:', fullCopyText);
  }
}

export function sharePdpProduct() {
  if (!state.activePdpProduct) return;
  shareProductLink(state.activePdpProduct.id);
}

export function selectPdpColor(idx) {
  if (!Array.isArray(pdpActiveColors) || !pdpActiveColors[idx]) return;
  pdpSelectedColorIdx = idx;

  document.querySelectorAll('#pdp-variants-box .pdp-color-chip').forEach((btn, i) => {
    const active = i === idx;
    btn.style.borderColor = active ? '#ea580c' : 'var(--border)';
    btn.style.background = active ? '#fff7ed' : '#ffffff';
    btn.style.color = active ? '#c2410c' : 'var(--text)';
    btn.style.fontWeight = active ? '700' : '600';
  });
}

export function selectPdpVariant(idx) {
  if (!state.activePdpProduct || !Array.isArray(pdpActiveVariants) || !pdpActiveVariants[idx]) return;
  const v = pdpActiveVariants[idx];
  pdpSelectedVariantIdx = idx;

  const vPrice = Number(v.price || state.activePdpProduct.price || 0);
  const vStock = Math.max(0, Number(v.stock ?? state.activePdpProduct.stock ?? 0));
  const outOfStock = vStock <= 0;

  document.getElementById('pdp-price').textContent = formatPeso(vPrice);
  const qtyInput = document.getElementById('pdp-qty');
  qtyInput.value = outOfStock ? 0 : 1;
  qtyInput.max = Math.max(1, vStock);
  document.getElementById('pdp-stock-label').textContent = outOfStock
    ? 'Out of stock for this option'
    : `${vStock} pieces available`;
  document.getElementById('pdp-spec-stock').textContent = `${vStock} available`;
  document.getElementById('pdp-add-cart-btn').disabled = outOfStock;
  document.getElementById('pdp-buy-now-btn').disabled = outOfStock;

  document.querySelectorAll('#pdp-variants-box .pdp-var-chip').forEach((btn, i) => {
    const active = i === idx;
    btn.style.borderColor = active ? '#ea580c' : 'var(--border)';
    btn.style.background = active ? '#fff7ed' : '#ffffff';
    btn.style.color = active ? '#c2410c' : 'var(--text)';
    btn.style.fontWeight = active ? '700' : '600';
  });
}

function renderPdpVariantsSection(prod) {
  const box = document.getElementById('pdp-variants-box');
  if (!box) return '';
  const parsed = parseProductVariantsFromDesc(prod?.description || '');
  pdpActiveVariants = parsed.variants || [];
  pdpSelectedVariantIdx = -1;
  pdpActiveColors = parsed.colors || [];
  pdpSelectedColorIdx = -1;
  pdpShippingMeta = {
    weight_kg: parsed.weight_kg || 0.5,
    bulky_tier: parsed.bulky_tier || 'standard'
  };

  if (!pdpActiveColors.length && !pdpActiveVariants.length) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return parsed.cleanDesc;
  }

  const groupLabel = parsed.groupLabel || 'Size / Option';
  box.classList.remove('hidden');

  const colorHtml = pdpActiveColors.length ? `
    <div style="margin-bottom:0.75rem;">
      <div style="font-size:0.78rem;font-weight:700;color:var(--text-secondary);margin-bottom:0.4rem;">Color</div>
      <div style="display:flex;flex-wrap:wrap;gap:0.45rem;">
        ${pdpActiveColors.map((c, i) => `
          <button type="button" class="pdp-color-chip secondary sm" onclick="selectPdpColor(${i})" style="display:inline-flex;align-items:center;gap:0.35rem;border:1.5px solid var(--border);background:#fff;padding:0.38rem 0.78rem;border-radius:6px;">
            <span>${escapeHtml(c)}</span>
          </button>
        `).join('')}
      </div>
    </div>
  ` : '';

  const variantsHtml = pdpActiveVariants.length ? `
    <div>
      <div style="font-size:0.78rem;font-weight:700;color:var(--text-secondary);margin-bottom:0.4rem;">${escapeHtml(groupLabel)}</div>
      <div style="display:flex;flex-wrap:wrap;gap:0.45rem;">
        ${pdpActiveVariants.map((v, i) => `
          <button type="button" class="pdp-var-chip secondary sm" onclick="selectPdpVariant(${i})" style="display:inline-flex;align-items:center;gap:0.35rem;border:1.5px solid var(--border);background:#fff;padding:0.38rem 0.78rem;border-radius:6px;">
            <span>${escapeHtml(v.name)}</span>
            <span style="color:var(--primary-dark);font-weight:700;">${formatPeso(v.price)}</span>
            ${Number(v.stock ?? 0) <= 0 ? '<span style="color:var(--danger);font-size:0.7rem;">(Out)</span>' : ''}
          </button>
        `).join('')}
      </div>
    </div>
  ` : '';

  box.innerHTML = colorHtml + variantsHtml;
  return parsed.cleanDesc;
}

export function getSelectedPdpShippingMeta() {
  return { ...pdpShippingMeta };
}

export function getSelectedPdpVariantPayload() {
  const hasColors = pdpActiveColors.length > 0;
  const hasVariants = pdpActiveVariants.length > 0;

  if (hasColors && pdpSelectedColorIdx < 0) {
    showToast('Please select a Color option first.', 'warning');
    return { error: true };
  }
  if (hasVariants && pdpSelectedVariantIdx < 0) {
    showToast('Please select a Size / Option first.', 'warning');
    return { error: true };
  }

  if (!hasColors && !hasVariants) return null;

  const chosenColor = hasColors ? pdpActiveColors[pdpSelectedColorIdx] : '';
  const v = hasVariants ? pdpActiveVariants[pdpSelectedVariantIdx] : null;
  const parts = [];
  if (chosenColor) parts.push(chosenColor);
  if (v?.name) parts.push(v.name);

  return {
    variant_name: parts.join(' • '),
    price: v ? Number(v.price) : Number(state.activePdpProduct?.price || 0),
    cost_price: v ? Number(v.cost_price ?? state.activePdpProduct?.cost_price ?? 0) : Number(state.activePdpProduct?.cost_price ?? 0),
    stock: v ? Math.max(0, Number(v.stock ?? 0)) : Math.max(0, Number(state.activePdpProduct?.stock ?? 99)),
    weight_kg: v?.weight_kg ? Number(v.weight_kg) : pdpShippingMeta.weight_kg,
    bulky_tier: pdpShippingMeta.bulky_tier
  };
}

export function openExpandedProduct(productId) {
  const prod = state.allProducts.find(p => String(p.id) === String(productId));
  if (!prod) return;
  state.activePdpProduct = prod;
  state.reviewStarFilter = 'all';
  syncUrlParam('product', prod.id);

  const seller = state.allSellers.find(s => s.user_id === prod.seller_id);
  const shopName = seller?.shop_name || prod.shop_name || 'Verified Seller';
  const imgs = getProductImages(prod);
  const stockNum = Number(prod.stock ?? 99);
  const outOfStock = stockNum <= 0;

  document.getElementById('pdp-crumb-category').textContent = prod.category || 'General';
  document.getElementById('pdp-crumb-shop').textContent = shopName;
  document.getElementById('pdp-crumb-title').textContent = prod.title;

  document.getElementById('pdp-main-image').src = imgs[0];
  document.getElementById('pdp-thumbs').innerHTML = imgs.map((src, idx) => `
    <div class="pdp-thumb ${idx === 0 ? 'active' : ''}" onclick="selectPdpThumb(this, '${escapeHtml(src)}')">
      <img src="${escapeHtml(src)}" alt="Thumb ${idx + 1}" />
    </div>
  `).join('');

  document.getElementById('pdp-title').textContent = prod.title;
  document.getElementById('pdp-price').textContent = formatPeso(prod.price);
  document.getElementById('pdp-sold-count').textContent = Number(prod.sold_count || 0);

  const isFree = prod.is_free_shipping === true;
  const shipFee = isFree ? 0 : Number(prod.shipping_fee || 0);
  const shipPill = document.getElementById('pdp-ship-pill');
  shipPill.textContent = isFree ? 'Free Delivery' : (shipFee > 0 ? `Shipping: ${formatPeso(shipFee)}` : 'Zone & Weight Delivery Rate');
  shipPill.className = `badge ${isFree ? 'ship-free' : 'ship-paid'}`;

  document.getElementById('pdp-shipping-detail').textContent = isFree
    ? '₱0.00 (Free Standard Delivery)'
    : (shipFee > 0 ? `${formatPeso(shipFee)} Base Item Shipping` : 'Calculated by Delivery Zone & Weight');
  document.getElementById('pdp-area-detail').textContent = `Coverage: ${prod.delivery_area || seller?.location || 'All Areas'}`;

  const brgyRates = (Array.isArray(seller?.barangay_rates) ? seller.barangay_rates : []).filter(r => !r?.is_weight_config && r?.name);
  document.getElementById('pdp-brgy-rates-preview').textContent = !isFree && brgyRates.length
    ? 'Barangay Rates: ' + brgyRates.map(r => `${r.name} (${Number(r.fee) === 0 ? 'Free' : formatPeso(r.fee)})`).join(' • ')
    : '';

  const qtyInput = document.getElementById('pdp-qty');
  qtyInput.value = outOfStock ? 0 : 1;
  qtyInput.max = Math.max(1, stockNum);
  document.getElementById('pdp-stock-label').textContent = outOfStock
    ? 'Out of stock'
    : `${stockNum} pieces available`;

  document.getElementById('pdp-add-cart-btn').disabled = outOfStock;
  document.getElementById('pdp-buy-now-btn').disabled = outOfStock;

  const shopProducts = state.allProducts.filter(p => p.seller_id === prod.seller_id);
  const shopSoldTotal = shopProducts.reduce((sum, item) => sum + Number(item.sold_count || 0), 0);
  const shopReviews = state.allReviews.filter(r => shopProducts.some(sp => String(sp.id) === String(r.product_id)));
  const shopAvg = shopReviews.length
    ? (shopReviews.reduce((s, r) => s + Number(r.rating || 5), 0) / shopReviews.length).toFixed(1)
    : '5.0';

  const pdpShopAvatarEl = document.getElementById('pdp-shop-avatar');
  pdpShopAvatarEl.style.overflow = 'hidden';
  if (seller?.shop_logo) {
    pdpShopAvatarEl.innerHTML = `<img src="${escapeHtml(seller.shop_logo)}" alt="${escapeHtml(shopName)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" />`;
  } else {
    pdpShopAvatarEl.textContent = shopName.charAt(0).toUpperCase();
  }

  document.getElementById('pdp-shop-name').textContent = shopName;
  const shopLocEl = document.getElementById('pdp-shop-location');
  if (shopLocEl) {
    shopLocEl.textContent = seller?.location ? `• 📍 ${seller.location}` : '';
  }
  const shopAboutEl = document.getElementById('pdp-shop-about');
  if (shopAboutEl) {
    shopAboutEl.textContent = (seller?.description && seller.description.trim())
      ? seller.description.trim()
      : `${shopName} is a verified local store on MarketHub offering quality products with Cash on Delivery (COD) and fast local delivery.`;
  }
  document.getElementById('pdp-shop-rating-stat').textContent = `${shopAvg} ★`;
  document.getElementById('pdp-shop-products-stat').textContent = shopProducts.length;
  document.getElementById('pdp-shop-sold-stat').textContent = shopSoldTotal;

  document.getElementById('pdp-spec-category').textContent = prod.category || 'General';
  document.getElementById('pdp-spec-stock').textContent = `${stockNum} available`;
  document.getElementById('pdp-spec-area').textContent = prod.delivery_area || seller?.location || 'All Areas';
  document.getElementById('pdp-spec-shipping').textContent = isFree ? 'Free Delivery' : (shipFee > 0 ? formatPeso(shipFee) : 'Zone & Weight Rate');

  const descEl = document.getElementById('pdp-description');
  descEl.style.whiteSpace = 'pre-line';
  descEl.style.wordBreak = 'break-word';
  const cleanDescription = renderPdpVariantsSection(prod);
  descEl.textContent = cleanDescription || 'Fresh quality item from a verified MarketHub seller.';

  const otherShopItems = shopProducts.filter(p => String(p.id) !== String(prod.id)).slice(0, 4);
  const topPicksEl = document.getElementById('pdp-top-picks-list');
  topPicksEl.innerHTML = otherShopItems.length
    ? otherShopItems.map(item => `
        <div class="top-pick-item" onclick="openExpandedProduct('${escapeHtml(item.id)}')">
          <img src="${escapeHtml(getProductImages(item)[0])}" alt="${escapeHtml(item.title)}" />
          <div class="top-pick-name">${escapeHtml(item.title)}</div>
          <div class="top-pick-price">${formatPeso(item.price)}</div>
        </div>
      `).join('')
    : `<div style="font-size:0.78rem;color:var(--muted);">No other items in this shop yet.</div>`;

  renderPdpReviews();
  switchView('product-detail');
}

export function closeExpandedProduct() {
  state.activePdpProduct = null;
  syncUrlParam(state.selectedShopId !== 'all' ? 'shop' : null, state.selectedShopId !== 'all' ? state.selectedShopId : null);
  switchView('marketplace');
}

export function selectPdpThumb(el, src) {
  document.getElementById('pdp-main-image').src = src;
  document.querySelectorAll('.pdp-thumb').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
}

export function adjustPdpQty(delta) {
  if (!state.activePdpProduct) return;
  const input = document.getElementById('pdp-qty');
  const activeVar = pdpSelectedVariantIdx >= 0 ? pdpActiveVariants[pdpSelectedVariantIdx] : null;
  const maxStock = Math.max(1, Number(activeVar ? activeVar.stock : (state.activePdpProduct.stock ?? 99)));
  let next = (parseInt(input.value, 10) || 1) + delta;
  if (next < 1) next = 1;
  if (next > maxStock) next = maxStock;
  input.value = next;
}

export function clampPdpQty() {
  if (!state.activePdpProduct) return;
  const input = document.getElementById('pdp-qty');
  const activeVar = pdpSelectedVariantIdx >= 0 ? pdpActiveVariants[pdpSelectedVariantIdx] : null;
  const maxStock = Math.max(1, Number(activeVar ? activeVar.stock : (state.activePdpProduct.stock ?? 99)));
  let val = parseInt(input.value, 10) || 1;
  if (val < 1) val = 1;
  if (val > maxStock) val = maxStock;
  input.value = val;
}

export function filterByPdpCategory() {
  if (!state.activePdpProduct) return;
  syncUrlParam(null, null);
  selectCategory(state.activePdpProduct.category || 'All Categories');
}

export function filterByPdpShop() {
  if (!state.activePdpProduct) return;
  state.selectedShopId = state.activePdpProduct.seller_id;
  syncUrlParam('shop', state.selectedShopId);
  updateShopSelectionUI();
  renderVerifiedShops();
  switchView('marketplace');
  renderProducts();
}

export function openChatFromPdp() {
  if (!state.activePdpProduct) return;
  if (!ensureShopReadyForBuyer(false)) return;
  const seller = state.allSellers.find(s => s.user_id === state.activePdpProduct.seller_id);
  openDirectChat(
    state.activePdpProduct.seller_id,
    seller?.shop_name || state.activePdpProduct.shop_name || 'Seller',
    state.activePdpProduct.title
  );
}

export function setReviewStarFilter(val) {
  state.reviewStarFilter = val;
  ['all', 5, 4, 3, 2, 1].forEach(k => {
    document.getElementById(`rev-filter-${k}`)?.classList.toggle('active', String(k) === String(val));
  });
  renderPdpReviews();
}

function maskReviewerName(name) {
  const clean = String(name || '').trim();
  if (!clean || clean.toLowerCase() === 'verified buyer') return 'Verified Buyer';
  return clean
    .split(/\s+/)
    .map(word => {
      const chars = Array.from(word);
      if (chars.length <= 1) return `${chars[0]}**`;
      if (chars.length === 2) return `${chars[0]}*`;
      return `${chars[0]}${'*'.repeat(Math.min(4, chars.length - 2))}${chars[chars.length - 1]}`;
    })
    .join(' ');
}

export function renderPdpReviews() {
  if (!state.activePdpProduct) return;
  const prodRevs = state.allReviews.filter(r => String(r.product_id) === String(state.activePdpProduct.id));
  const count = prodRevs.length;
  const avg = count ? (prodRevs.reduce((s, r) => s + Number(r.rating || 5), 0) / count) : 0;
  const starsStr = count ? '★'.repeat(Math.round(avg)) + '☆'.repeat(5 - Math.round(avg)) : '☆☆☆☆☆';

  document.getElementById('pdp-rating-score').textContent = avg.toFixed(1);
  document.getElementById('pdp-rating-stars').textContent = starsStr;
  document.getElementById('pdp-rating-count').textContent = count;
  document.getElementById('pdp-review-big-num').textContent = avg.toFixed(1);
  document.getElementById('pdp-review-big-stars').textContent = starsStr;

  const filtered = state.reviewStarFilter === 'all'
    ? prodRevs
    : prodRevs.filter(r => Number(r.rating) === Number(state.reviewStarFilter));

  const list = document.getElementById('pdp-reviews-list');
  if (!filtered.length) {
    list.innerHTML = `<div style="text-align:center;color:var(--muted);padding:1.25rem;font-size:0.84rem;">No buyer reviews yet for this filter.</div>`;
    return;
  }

  list.innerHTML = filtered.map(r => `
    <div class="review-card">
      <div class="row-between">
        <strong style="font-size:0.84rem;">${escapeHtml(maskReviewerName(r.buyer_name))}</strong>
        <span style="font-size:0.74rem;color:var(--muted);">${new Date(r.created_at).toLocaleDateString()}</span>
      </div>
      <div style="color:#f59e0b;font-size:0.85rem;margin:0.15rem 0;">${'★'.repeat(Number(r.rating || 5))}${'☆'.repeat(5 - Number(r.rating || 5))}</div>
      <div style="font-size:0.84rem;color:var(--text-secondary);white-space:pre-line;">${escapeHtml(r.comment || 'Great item!')}</div>
    </div>
  `).join('');
}

Object.assign(window, {
  openExpandedProduct,
  closeExpandedProduct,
  shareProductLink,
  sharePdpProduct,
  selectPdpThumb,
  adjustPdpQty,
  clampPdpQty,
  filterByPdpCategory,
  filterByPdpShop,
  openChatFromPdp,
  selectPdpColor,
  selectPdpVariant,
  setReviewStarFilter
});
