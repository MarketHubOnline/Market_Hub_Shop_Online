// =========================================================
// SHOPPING CART, GROUPED CHECKOUT, DELIVERY ZONES, WEIGHT & VOUCHERS
// =========================================================
import {
  supabaseClient,
  state,
  PLACEHOLDER_IMG,
  WEIGHT_FREE_LIMIT_KG,
  WEIGHT_EXTRA_FEE_PER_KG,
  BULKY_SURCHARGES,
  ROXAS_BARANGAYS,
  getDeliveryZoneById,
  getZoneIdForBarangay
} from './config.js';
import { escapeHtml, formatPeso, getProductImages, parseProductVariantsFromDesc, showToast } from './utils.js';
import { renderCheckoutQrSellers } from './checkout.js';
import { getSelectedPdpVariantPayload } from './productDetail.js';
import {
  getUserSavedAddresses,
  getDefaultUserAddress,
  persistUserAddresses,
  getAddressLabelIcon
} from './orders.js';

let cartActiveVouchers = [];
let selectedCheckoutAddressId = null;

function getCartStorageKey() {
  return state.currentUser?.id
    ? `markethub_cart_${state.currentUser.id}`
    : 'markethub_cart_guest';
}

export function ensureShopReadyForBuyer(requireFullAddress = false) {
  if (!state.currentUser) {
    showToast('Please log in first before adding to cart or buying.', 'warning');
    if (typeof window.openAuthModal === 'function') {
      window.openAuthModal('signin');
    }
    return false;
  }

  const profile = state.currentProfile || {};
  const fullName = String(
    profile.full_name ||
    document.getElementById('checkout-name')?.value ||
    profile.username ||
    ''
  ).trim();
  const phone = String(
    profile.phone ||
    document.getElementById('checkout-phone')?.value ||
    ''
  ).trim();

  if (!fullName || !phone) {
    showToast('Complete your Full Name and Mobile Number in My Profile before shopping.', 'warning');
    if (typeof window.switchView === 'function') {
      window.switchView('orders', 'profile');
    }
    return false;
  }

  if (requireFullAddress) {
    const defAddr = getDefaultUserAddress();
    const barangay = String(
      defAddr?.barangay ||
      profile.default_barangay ||
      document.getElementById('checkout-barangay')?.value ||
      ''
    ).trim();
    const address = String(
      defAddr?.address ||
      profile.default_address ||
      document.getElementById('checkout-address')?.value ||
      ''
    ).trim();

    if (!barangay || !address) {
      showToast('Please add a Delivery Address (Home or Office) in My Addresses before checking out.', 'warning');
      if (typeof window.switchView === 'function') {
        window.switchView('orders', 'address');
      }
      return false;
    }
  }

  return true;
}

export function loadCartForCurrentUser() {
  try {
    if (state.currentUser?.id) {
      const userKey = `markethub_cart_${state.currentUser.id}`;

      const legacyRaw = localStorage.getItem('markethub_cart');
      if (legacyRaw) {
        localStorage.setItem(userKey, legacyRaw);
        localStorage.removeItem('markethub_cart');
      }

      const savedUserCart = JSON.parse(localStorage.getItem(userKey) || '[]');
      const guestCart = JSON.parse(localStorage.getItem('markethub_cart_guest') || '[]');

      if (guestCart.length > 0) {
        guestCart.forEach(gItem => {
          if (gItem.seller_id === state.currentUser.id) return;
          const gKey = gItem.cart_key || String(gItem.product_id);
          const existing = savedUserCart.find(u => (u.cart_key || String(u.product_id)) === gKey);
          if (existing) {
            existing.qty += Number(gItem.qty || 1);
          } else {
            savedUserCart.push(gItem);
          }
        });
        localStorage.removeItem('markethub_cart_guest');
        localStorage.setItem(userKey, JSON.stringify(savedUserCart));
      }

      state.cart = savedUserCart;
    } else {
      localStorage.removeItem('markethub_cart');
      state.cart = JSON.parse(localStorage.getItem('markethub_cart_guest') || '[]');
    }
  } catch {
    state.cart = [];
  }
  updateCartBadge();
}

export function saveCartToStorage() {
  localStorage.setItem(getCartStorageKey(), JSON.stringify(state.cart));
  updateCartBadge();
}

export function updateCartBadge() {
  const totalQty = state.cart.reduce((sum, item) => sum + Number(item.qty || 1), 0);
  const badge = document.getElementById('cart-count');
  if (badge) badge.textContent = totalQty;

  ['mobile-cart-count', 'me-header-cart-count'].forEach(id => {
    const b = document.getElementById(id);
    if (b) {
      b.textContent = totalQty;
      b.classList.toggle('hidden', totalQty <= 0);
    }
  });
}

export function addToCartById(productId, qty = 1, variantOverride = null) {
  const prod = state.allProducts.find(p => String(p.id) === String(productId));
  if (!prod) return false;
  if (state.currentUser && prod.seller_id === state.currentUser.id) {
    showToast('You cannot buy your own listing.', 'warning');
    return false;
  }

  const parsedMeta = parseProductVariantsFromDesc(prod.description || '');
  const hasRequiredChoices = parsedMeta.colors.length > 0 || parsedMeta.variants.length > 0;
  if (!variantOverride && hasRequiredChoices) {
    showToast('Please select a Color or Size option first.', 'warning');
    if (typeof window.openExpandedProduct === 'function') {
      window.openExpandedProduct(productId);
    }
    return false;
  }

  const vName = variantOverride?.variant_name ? String(variantOverride.variant_name).trim() : '';
  const unitPrice = variantOverride ? Number(variantOverride.price) : Number(prod.price);
  const unitCost = variantOverride ? Number(variantOverride.cost_price ?? prod.cost_price ?? 0) : Number(prod.cost_price || 0);
  const unitWeightKg = Math.max(0.1, Number(variantOverride?.weight_kg ?? parsedMeta.weight_kg ?? 0.5));
  const bulkyTier = variantOverride?.bulky_tier || parsedMeta.bulky_tier || 'standard';
  const stock = variantOverride ? Number(variantOverride.stock ?? prod.stock ?? 99) : Number(prod.stock ?? 99);
  if (stock <= 0) {
    showToast('This item is out of stock.', 'error');
    return false;
  }

  const displayTitle = vName ? `${prod.title} (${vName})` : prod.title;
  const cartKey = vName ? `${prod.id}::${vName}` : String(prod.id);

  const isFreeShip = prod.is_free_shipping === true;
  const liveShopName = state.allSellers.find(s => s.user_id === prod.seller_id)?.shop_name || prod.shop_name || 'Verified Shop';
  const existing = state.cart.find(c => (c.cart_key || String(c.product_id)) === cartKey);
  if (existing) {
    existing.qty = Math.min(stock, existing.qty + qty);
    existing.shop_name = liveShopName;
    existing.title = displayTitle;
    existing.variant_name = vName;
    existing.price = unitPrice;
    existing.cost_price = unitCost;
    existing.weight_kg = unitWeightKg;
    existing.bulky_tier = bulkyTier;
    existing.is_free_shipping = isFreeShip;
    existing.shipping_fee = isFreeShip ? 0 : Number(prod.shipping_fee || 0);
  } else {
    state.cart.push({
      cart_key: cartKey,
      product_id: prod.id,
      variant_name: vName,
      seller_id: prod.seller_id,
      shop_name: liveShopName,
      title: displayTitle,
      price: unitPrice,
      cost_price: unitCost,
      weight_kg: unitWeightKg,
      bulky_tier: bulkyTier,
      is_free_shipping: isFreeShip,
      shipping_fee: isFreeShip ? 0 : Number(prod.shipping_fee || 0),
      image_url: getProductImages(prod)[0],
      qty: Math.min(stock, qty)
    });
  }
  saveCartToStorage();
  showToast(`Added "${displayTitle}" to cart!`);
  return true;
}

export function addFromPdpToCart() {
  if (!state.activePdpProduct) return;
  const qty = parseInt(document.getElementById('pdp-qty').value, 10) || 1;
  const v = getSelectedPdpVariantPayload();
  if (v?.error) return;
  addToCartById(state.activePdpProduct.id, qty, v);
}

export function quickBuyNowById(productId) {
  const added = addToCartById(productId, 1);
  if (!added) return;
  if (!ensureShopReadyForBuyer(true)) return;
  openCartModal();
}

export function buyNowFromPdp() {
  if (!state.activePdpProduct) return;
  const qty = parseInt(document.getElementById('pdp-qty').value, 10) || 1;
  const v = getSelectedPdpVariantPayload();
  if (v?.error) return;
  const added = addToCartById(state.activePdpProduct.id, qty, v);
  if (!added) return;
  if (!ensureShopReadyForBuyer(true)) return;
  openCartModal();
}

export async function openCartModal() {
  populateBarangaySuggestions();
  syncCheckoutAddressFromProfile();
  document.getElementById('cart-modal').classList.remove('hidden');
  await fetchActiveVouchersForCartSellers();
  renderCartModal();
}

export function closeCartModal() {
  document.getElementById('cart-modal').classList.add('hidden');
}

export function populateBarangaySuggestions() {
  const datalist = document.getElementById('barangay-suggestions');
  if (!datalist) return;
  const seen = new Set(ROXAS_BARANGAYS.map(b => b.name));
  state.allSellers.forEach(s => {
    if (Array.isArray(s.barangay_rates)) {
      s.barangay_rates.forEach(r => {
        if (!r?.is_weight_config && r?.name) seen.add(r.name);
      });
    }
  });
  datalist.innerHTML = Array.from(seen).map(name => `<option value="${escapeHtml(name)}">`).join('');
}

export function autoSelectCheckoutZoneFromBarangay() {
  const brgyVal = document.getElementById('checkout-barangay')?.value || '';
  const detectedZone = getZoneIdForBarangay(brgyVal);
  const zEl = document.getElementById('checkout-zone');
  if (detectedZone && zEl && zEl.value !== detectedZone) {
    zEl.value = detectedZone;
  }
  recalculateCartCheckoutTotals();
  renderCartModal();
}

export function syncCheckoutAddressFromProfile() {
  const nEl = document.getElementById('checkout-name');
  const pEl = document.getElementById('checkout-phone');
  const bEl = document.getElementById('checkout-barangay');
  const aEl = document.getElementById('checkout-address');
  const lEl = document.getElementById('checkout-address-label');
  const zEl = document.getElementById('checkout-zone');

  const savedList = getUserSavedAddresses();
  const chosen = savedList.find(a => String(a.id) === String(selectedCheckoutAddressId))
    || getDefaultUserAddress();

  if (chosen) {
    selectedCheckoutAddressId = chosen.id;
    if (nEl) nEl.value = chosen.recipient_name || state.currentProfile?.full_name || '';
    if (pEl) pEl.value = chosen.phone || state.currentProfile?.phone || '';
    if (bEl) bEl.value = chosen.barangay || '';
    if (aEl) aEl.value = chosen.address || '';
    if (lEl) lEl.value = chosen.label || 'Home';
    if (zEl) zEl.value = chosen.zone_id || 'zone1';
  } else if (state.currentProfile) {
    if (nEl && !nEl.value && state.currentProfile.full_name) nEl.value = state.currentProfile.full_name;
    if (pEl && !pEl.value && state.currentProfile.phone) pEl.value = state.currentProfile.phone;
    if (bEl && !bEl.value && state.currentProfile.default_barangay) bEl.value = state.currentProfile.default_barangay;
    if (aEl && !aEl.value && state.currentProfile.default_address) aEl.value = state.currentProfile.default_address;
    if (lEl && !lEl.value) lEl.value = 'Home';
    if (zEl && !zEl.value) zEl.value = 'zone1';
  }

  renderCheckoutSavedAddressesPicker();
  refreshCheckoutAddressCard();
}

export function renderCheckoutSavedAddressesPicker() {
  const box = document.getElementById('checkout-saved-addresses-picker');
  if (!box) return;
  const list = getUserSavedAddresses();

  if (!list.length) {
    box.innerHTML = '';
    return;
  }

  box.innerHTML = `
    <div style="font-size:0.76rem;font-weight:700;color:var(--text-secondary);margin-bottom:0.4rem;">
      Select Saved Address (Home / Office):
    </div>
    <div style="display:flex;flex-direction:column;gap:0.4rem;margin-bottom:0.75rem;">
      ${list.map(a => {
        const isSelected = String(selectedCheckoutAddressId) === String(a.id);
        const zone = getDeliveryZoneById(a.zone_id || 'zone1');
        return `
          <div
            onclick="selectCheckoutSavedAddress('${escapeHtml(a.id)}')"
            style="display:flex;justify-content:space-between;align-items:center;gap:0.6rem;padding:0.5rem 0.7rem;border-radius:6px;cursor:pointer;border:1.5px solid ${isSelected ? 'var(--primary)' : 'var(--border)'};background:${isSelected ? '#f0fdf4' : '#ffffff'};"
          >
            <div style="font-size:0.78rem;line-height:1.35;">
              <span class="badge ${a.label === 'Office' ? 'ship-paid' : 'seller'}" style="font-size:0.65rem;">${getAddressLabelIcon(a.label)} ${escapeHtml(a.label || 'Home')}</span>
              <strong>${escapeHtml(a.recipient_name)}</strong> (${escapeHtml(a.phone)})
              <div style="color:var(--text-secondary);margin-top:0.15rem;">📍 ${escapeHtml(a.barangay)} — ${escapeHtml(a.address)}</div>
              <div style="font-size:0.7rem;color:var(--primary-dark);">${escapeHtml(zone.label)}</div>
            </div>
            <span style="font-size:0.74rem;font-weight:700;color:${isSelected ? 'var(--primary-dark)' : 'var(--muted)'};flex-shrink:0;">
              ${isSelected ? '✓ Selected' : 'Use'}
            </span>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

export function selectCheckoutSavedAddress(addrId) {
  const list = getUserSavedAddresses();
  const chosen = list.find(a => String(a.id) === String(addrId));
  if (!chosen) return;

  selectedCheckoutAddressId = chosen.id;
  const nEl = document.getElementById('checkout-name');
  const pEl = document.getElementById('checkout-phone');
  const bEl = document.getElementById('checkout-barangay');
  const aEl = document.getElementById('checkout-address');
  const lEl = document.getElementById('checkout-address-label');
  const zEl = document.getElementById('checkout-zone');

  if (nEl) nEl.value = chosen.recipient_name || '';
  if (pEl) pEl.value = chosen.phone || '';
  if (bEl) bEl.value = chosen.barangay || '';
  if (aEl) aEl.value = chosen.address || '';
  if (lEl) lEl.value = chosen.label || 'Home';
  if (zEl) zEl.value = chosen.zone_id || 'zone1';

  renderCheckoutSavedAddressesPicker();
  refreshCheckoutAddressCard();
  renderCartModal();
  showToast(`Delivering to ${chosen.label || 'Home'} (${chosen.barangay})!`);
}

export function refreshCheckoutAddressCard() {
  const nameVal = document.getElementById('checkout-name')?.value.trim() || '';
  const phoneVal = document.getElementById('checkout-phone')?.value.trim() || '';
  const brgyVal = document.getElementById('checkout-barangay')?.value.trim() || '';
  const addrVal = document.getElementById('checkout-address')?.value.trim() || '';
  const labelVal = document.getElementById('checkout-address-label')?.value || 'Home';
  const zoneId = document.getElementById('checkout-zone')?.value || 'zone1';
  const zone = getDeliveryZoneById(zoneId);

  const dispRow = document.getElementById('checkout-address-display');
  const editBox = document.getElementById('checkout-address-edit-box');
  const namePhoneEl = document.getElementById('disp-checkout-name-phone');
  const fullAddrEl = document.getElementById('disp-checkout-full-address');
  const labelBadgeEl = document.getElementById('disp-checkout-label-badge');

  const isComplete = Boolean(nameVal && phoneVal && brgyVal && addrVal);

  if (isComplete) {
    if (namePhoneEl) namePhoneEl.textContent = `${nameVal} (${phoneVal})`;
    if (fullAddrEl) fullAddrEl.textContent = `${brgyVal}, ${addrVal} • ${zone.label}`;
    if (labelBadgeEl) {
      labelBadgeEl.textContent = `${getAddressLabelIcon(labelVal)} ${labelVal}`;
      labelBadgeEl.className = `badge ${labelVal === 'Office' ? 'ship-paid' : 'seller'}`;
    }
    dispRow?.classList.remove('hidden');
    editBox?.classList.add('hidden');
  } else {
    dispRow?.classList.add('hidden');
    editBox?.classList.remove('hidden');
  }
}

export function toggleCheckoutAddressEdit(showEdit) {
  const dispRow = document.getElementById('checkout-address-display');
  const editBox = document.getElementById('checkout-address-edit-box');
  if (showEdit) {
    renderCheckoutSavedAddressesPicker();
    dispRow?.classList.add('hidden');
    editBox?.classList.remove('hidden');
  } else {
    refreshCheckoutAddressCard();
    recalculateCartCheckoutTotals();
  }
}

export async function saveCheckoutAddressToProfile() {
  if (!ensureShopReadyForBuyer(false)) return;

  const labelVal = document.getElementById('checkout-address-label')?.value || 'Home';
  const nameVal = document.getElementById('checkout-name')?.value.trim() || '';
  const phoneVal = document.getElementById('checkout-phone')?.value.trim() || '';
  const brgyVal = document.getElementById('checkout-barangay')?.value.trim() || '';
  const addrVal = document.getElementById('checkout-address')?.value.trim() || '';
  const zoneVal = document.getElementById('checkout-zone')?.value || 'zone1';

  if (!nameVal || !phoneVal || !brgyVal || !addrVal) {
    return showToast('Please fill in Name, Phone, Barangay, and Address.', 'warning');
  }

  let list = getUserSavedAddresses();
  const existingIdx = list.findIndex(
    a => String(a.label || '').toLowerCase() === labelVal.toLowerCase()
      && String(a.barangay || '').toLowerCase() === brgyVal.toLowerCase()
      && String(a.address || '').toLowerCase() === addrVal.toLowerCase()
  );

  if (existingIdx >= 0) {
    list[existingIdx] = {
      ...list[existingIdx],
      recipient_name: nameVal,
      phone: phoneVal,
      barangay: brgyVal,
      address: addrVal,
      zone_id: zoneVal
    };
    selectedCheckoutAddressId = list[existingIdx].id;
  } else {
    const newId = `addr_${Date.now()}`;
    list.push({
      id: newId,
      label: labelVal,
      recipient_name: nameVal,
      phone: phoneVal,
      barangay: brgyVal,
      address: addrVal,
      zone_id: zoneVal,
      is_default: list.length === 0
    });
    selectedCheckoutAddressId = newId;
  }

  await persistUserAddresses(list);
  renderCheckoutSavedAddressesPicker();
  refreshCheckoutAddressCard();
  renderCartModal();
  showToast(`${labelVal} address saved & selected!`);
}

async function fetchActiveVouchersForCartSellers() {
  if (!supabaseClient || !state.cart.length) {
    cartActiveVouchers = [];
    return;
  }
  const sellerIds = [...new Set(state.cart.map(i => i.seller_id).filter(Boolean))];
  if (!sellerIds.length) {
    cartActiveVouchers = [];
    return;
  }

  try {
    const { data, error } = await supabaseClient
      .from('vouchers')
      .select('*')
      .in('seller_id', sellerIds)
      .eq('is_active', true);

    if (error) {
      cartActiveVouchers = [];
      return;
    }

    const now = new Date();
    cartActiveVouchers = (data || []).filter(v => {
      const notExpired = !v.expires_at || new Date(v.expires_at) >= now;
      const hasStock = Number(v.used_count || 0) < Number(v.usage_limit || 999999);
      return notExpired && hasStock;
    });
  } catch (err) {
    cartActiveVouchers = [];
  }
}

function getSellerSubtotalsMap() {
  const map = {};
  state.cart.forEach(item => {
    const sid = item.seller_id;
    map[sid] = (map[sid] || 0) + (Number(item.price) * Number(item.qty));
  });
  return map;
}

function formatVoucherBadgeLabel(v) {
  if (v.discount_type === 'free_shipping') {
    return Number(v.discount_value || 0) > 0
      ? `🚚 FREE SHIPPING (up to ${formatPeso(v.discount_value)})`
      : '🚚 100% FREE SHIPPING';
  }
  if (v.discount_type === 'percent') {
    return `🏷️ ${Number(v.discount_value)}% OFF`;
  }
  return `💵 ${formatPeso(v.discount_value)} OFF`;
}

function getVoucherSlot(v) {
  return v?.discount_type === 'free_shipping' ? 'free_shipping' : 'discount';
}

function getAppliedVoucherMap() {
  if (!state.appliedCheckoutVouchers || typeof state.appliedCheckoutVouchers !== 'object') {
    state.appliedCheckoutVouchers = {};
  }
  return state.appliedCheckoutVouchers;
}

function isVoucherApplied(v) {
  if (!v) return false;
  const map = getAppliedVoucherMap();
  const slot = getVoucherSlot(v);
  const current = map[v.seller_id]?.[slot];
  return Boolean(current && String(current.id) === String(v.id));
}

function computeShopVoucherSavings(sid, shopSub, shopShip) {
  const map = getAppliedVoucherMap();
  const entry = map[sid];
  if (!entry) return { itemDiscount: 0, shipDiscount: 0, appliedCodes: [] };

  let itemDiscount = 0;
  let shipDiscount = 0;
  const appliedCodes = [];

  if (entry.discount) {
    const dv = entry.discount;
    if (shopSub >= Number(dv.min_spend || 0) && shopSub > 0) {
      if (dv.discount_type === 'percent') {
        itemDiscount = Math.min(shopSub, Number((shopSub * (Number(dv.discount_value || 0) / 100)).toFixed(2)));
      } else {
        itemDiscount = Math.min(shopSub, Number(dv.discount_value || 0));
      }
      appliedCodes.push(dv.code);
    } else {
      entry.discount = null;
    }
  }

  if (entry.free_shipping) {
    const fv = entry.free_shipping;
    if (shopSub >= Number(fv.min_spend || 0) && shopSub > 0) {
      const cap = Number(fv.discount_value || 0);
      shipDiscount = cap > 0 ? Math.min(shopShip, cap) : shopShip;
      appliedCodes.push(fv.code);
    } else {
      entry.free_shipping = null;
    }
  }

  return { itemDiscount, shipDiscount, appliedCodes };
}

function refreshAppliedVouchersMsg() {
  const msgEl = document.getElementById('checkout-voucher-msg');
  if (!msgEl) return;
  const map = getAppliedVoucherMap();
  const codes = [];
  Object.values(map).forEach(entry => {
    if (entry?.discount?.code) codes.push(entry.discount.code);
    if (entry?.free_shipping?.code) codes.push(`🚚 ${entry.free_shipping.code}`);
  });
  if (codes.length) {
    msgEl.style.color = '#15803d';
    msgEl.textContent = `✓ Applied (${codes.length}): ${codes.join(' • ')}`;
  } else {
    msgEl.textContent = '';
  }
}

export function renderAutoDetectedVouchers() {
  const box = document.getElementById('auto-detected-vouchers-box');
  if (!box) return;

  if (!cartActiveVouchers.length) {
    box.innerHTML = '';
    return;
  }

  const sellerSubtotals = getSellerSubtotalsMap();

  box.innerHTML = cartActiveVouchers.map(v => {
    const shopSub = sellerSubtotals[v.seller_id] || 0;
    const minSpend = Number(v.min_spend || 0);
    const isEligible = shopSub >= minSpend;
    const isApplied = isVoucherApplied(v);
    const shopName = state.allSellers.find(s => s.user_id === v.seller_id)?.shop_name || v.shop_name || 'Shop';
    const discLabel = formatVoucherBadgeLabel(v);
    const missingAmt = Math.max(0, minSpend - shopSub);
    const isFreeShip = v.discount_type === 'free_shipping';
    const isPercent = v.discount_type === 'percent';
    const stubClass = isFreeShip ? 'type-freeship' : (isPercent ? 'type-percent' : 'type-fixed');
    const stubIcon = isFreeShip ? '🚚' : (isPercent ? '🏷️' : '💵');
    const stubText = isFreeShip ? 'FREE\nSHIP' : (isPercent ? `${Number(v.discount_value)}%\nOFF` : `${formatPeso(v.discount_value)}\nOFF`);

    if (isEligible) {
      return `
        <div class="voucher-ticket ${isApplied ? 'is-applied' : ''}" onclick="selectAutoVoucher('${escapeHtml(v.id)}')" style="cursor:pointer;margin-bottom:0.45rem;">
          <div class="voucher-stub ${stubClass}">
            <div class="voucher-stub-icon">${stubIcon}</div>
            <div class="voucher-stub-label" style="white-space:pre-line;">${stubText}</div>
          </div>
          <div class="voucher-body">
            <div style="min-width:0;">
              <div style="font-size:0.79rem;font-weight:800;color:var(--text);">
                ${escapeHtml(v.code)} — <span>${discLabel}</span>
              </div>
              <div style="font-size:0.7rem;color:var(--text-secondary);margin-top:0.12rem;">
                🏪 ${escapeHtml(shopName)} • Min. spend ${formatPeso(minSpend)}
              </div>
            </div>
            <button type="button" class="sm ${isApplied ? 'success-btn' : 'shop-cta'}" style="flex-shrink:0;">
              ${isApplied ? '✓ Applied' : 'Apply'}
            </button>
          </div>
        </div>
      `;
    } else {
      return `
        <div class="voucher-ticket is-locked" style="margin-bottom:0.45rem;">
          <div class="voucher-stub ${stubClass}" style="filter:grayscale(0.45);">
            <div class="voucher-stub-icon">🔒</div>
            <div class="voucher-stub-label" style="white-space:pre-line;">${stubText}</div>
          </div>
          <div class="voucher-body">
            <div style="min-width:0;">
              <div style="font-size:0.76rem;font-weight:700;color:#475569;">
                ${escapeHtml(v.code)} (${escapeHtml(shopName)})
              </div>
              <div style="font-size:0.69rem;color:#b45309;font-weight:600;margin-top:0.12rem;">
                Add ${formatPeso(missingAmt)} more to unlock (Min. ${formatPeso(minSpend)})
              </div>
            </div>
            <span class="badge" style="font-size:0.65rem;flex-shrink:0;">Locked</span>
          </div>
        </div>
      `;
    }
  }).join('');
}

export function selectAutoVoucher(voucherId) {
  const v = cartActiveVouchers.find(item => String(item.id) === String(voucherId));
  if (!v) return;

  const sellerSubtotals = getSellerSubtotalsMap();
  const shopSub = sellerSubtotals[v.seller_id] || 0;
  if (shopSub < Number(v.min_spend || 0)) {
    return showToast(`Minimum spend of ${formatPeso(v.min_spend)} required for this shop.`, 'warning');
  }

  const map = getAppliedVoucherMap();
  const slot = getVoucherSlot(v);
  if (!map[v.seller_id]) map[v.seller_id] = { discount: null, free_shipping: null };

  if (map[v.seller_id][slot] && String(map[v.seller_id][slot].id) === String(v.id)) {
    map[v.seller_id][slot] = null;
    showToast(`Voucher "${v.code}" removed.`);
  } else {
    map[v.seller_id][slot] = v;
    showToast(`Voucher "${v.code}" applied for this shop!`);
  }

  refreshAppliedVouchersMsg();
  renderCartModal();
}

export async function applyCheckoutVoucher() {
  const rawCode = (document.getElementById('checkout-voucher-code')?.value || '').trim().toUpperCase();
  const msgEl = document.getElementById('checkout-voucher-msg');
  if (!rawCode) {
    state.appliedCheckoutVouchers = {};
    if (msgEl) msgEl.textContent = '';
    renderCartModal();
    return;
  }

  const now = new Date();
  let found = cartActiveVouchers.find(v => v.code.toUpperCase() === rawCode);
  if (!found && supabaseClient) {
    const { data } = await supabaseClient
      .from('vouchers')
      .select('*')
      .eq('code', rawCode)
      .eq('is_active', true)
      .maybeSingle();
    if (data) found = data;
  }

  const isExpired = found?.expires_at && new Date(found.expires_at) < now;
  const isExhausted = found && Number(found.used_count || 0) >= Number(found.usage_limit || 999999);

  if (!found || found.is_active === false || isExpired || isExhausted) {
    if (msgEl) {
      msgEl.style.color = 'var(--danger)';
      msgEl.textContent = isExpired
        ? 'This voucher has already expired.'
        : isExhausted
          ? 'This voucher has reached its usage limit.'
          : 'Invalid or inactive voucher code.';
    }
    return;
  }

  const sellerSubtotals = getSellerSubtotalsMap();
  const shopSub = sellerSubtotals[found.seller_id] || 0;
  if (shopSub <= 0) {
    if (msgEl) {
      msgEl.style.color = 'var(--danger)';
      msgEl.textContent = 'This voucher is only valid for items from its issuing shop.';
    }
    return;
  }

  if (shopSub < Number(found.min_spend || 0)) {
    if (msgEl) {
      msgEl.style.color = '#b45309';
      msgEl.textContent = `Minimum shop spend of ${formatPeso(found.min_spend)} required.`;
    }
    return;
  }

  const map = getAppliedVoucherMap();
  const slot = getVoucherSlot(found);
  if (!map[found.seller_id]) map[found.seller_id] = { discount: null, free_shipping: null };
  map[found.seller_id][slot] = found;

  refreshAppliedVouchersMsg();
  renderCartModal();
  showToast(`Voucher "${found.code}" applied!`);
}

export function renderCartModal() {
  const container = document.getElementById('cart-items-container');
  const checkoutSec = document.getElementById('checkout-section');
  const emptyBox = document.getElementById('cart-empty-box');

  if (!state.cart.length) {
    state.appliedCheckoutVoucher = null;
    state.appliedCheckoutVouchers = {};
    emptyBox?.classList.remove('hidden');
    checkoutSec?.classList.add('hidden');
    if (container) container.innerHTML = '';
    return;
  }

  emptyBox?.classList.add('hidden');
  checkoutSec?.classList.remove('hidden');

  const brgy = document.getElementById('checkout-barangay')?.value || '';
  const zoneId = document.getElementById('checkout-zone')?.value || 'zone1';
  const grouped = {};
  state.cart.forEach((item, globalIdx) => {
    (grouped[item.seller_id] ||= []).push({ ...item, globalIdx });
  });

  container.innerHTML = Object.entries(grouped).map(([sid, items]) => {
    const seller = state.allSellers.find(s => s.user_id === sid);
    const shopName = seller?.shop_name || items[0]?.shop_name || 'Verified Shop';
    const shipInfo = computeShippingBreakdownForSellerGroup(sid, items, brgy, zoneId);
    const shopShipFee = shipInfo.buyerShipping;
    const shopItemsSub = items.reduce((s, i) => s + Number(i.price) * Number(i.qty), 0);
    const { itemDiscount, shipDiscount, appliedCodes } = computeShopVoucherSavings(sid, shopItemsSub, shopShipFee);
    const netShopShip = Math.max(0, shopShipFee - shipDiscount);
    const shopOrderTotal = Math.max(0, shopItemsSub - itemDiscount) + netShopShip;
    const totalShopQty = items.reduce((s, i) => s + Number(i.qty), 0);

    const rowsHtml = items.map(it => {
      const isFree = it.is_free_shipping === true;
      const lineSub = Number(it.price) * Number(it.qty);
      const itemWt = Number(it.weight_kg || 0.5) * Number(it.qty || 1);
      return `
        <div style="display:flex;align-items:center;gap:0.75rem;padding:0.75rem 0;border-bottom:1px solid #f1f5f9;">
          <img src="${escapeHtml(it.image_url || PLACEHOLDER_IMG)}" alt="" style="width:54px;height:54px;object-fit:cover;border-radius:6px;border:1px solid var(--border);flex-shrink:0;" />
          <div style="flex:1;min-width:0;">
            <div style="font-weight:700;font-size:0.85rem;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(it.title)}</div>
            <div style="font-size:0.74rem;color:var(--muted);margin-top:0.15rem;">
              Unit Price: <strong>${formatPeso(it.price)}</strong> • Est. ${itemWt.toFixed(1)}kg
              ${isFree ? '<span class="badge ship-free" style="margin-left:0.35rem;font-size:0.65rem;">🚚 Free Shipping</span>' : ''}
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:0.3rem;">
            <button type="button" class="secondary sm" style="padding:0.18rem 0.45rem;" onclick="updateCartItemQty(${it.globalIdx}, -1)">−</button>
            <span style="font-weight:700;font-size:0.84rem;min-width:20px;text-align:center;">${it.qty}</span>
            <button type="button" class="secondary sm" style="padding:0.18rem 0.45rem;" onclick="updateCartItemQty(${it.globalIdx}, 1)">+</button>
          </div>

          <div style="text-align:right;min-width:85px;">
            <div style="font-weight:800;font-size:0.88rem;color:var(--text);">${formatPeso(lineSub)}</div>
            <button type="button" class="text-link-btn" style="font-size:0.7rem;color:var(--danger);text-decoration:none;" onclick="removeCartItem(${it.globalIdx})">Remove</button>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div style="background:#ffffff;border-radius:8px;padding:0.95rem 1.15rem;margin-bottom:0.75rem;box-shadow:0 1px 3px rgba(0,0,0,0.04);">
        <div style="display:flex;align-items:center;justify-content:space-between;padding-bottom:0.55rem;border-bottom:1px solid var(--border);">
          <div style="display:flex;align-items:center;gap:0.5rem;">
            <span class="pdp-mall-pill" style="font-size:0.65rem;">VERIFIED</span>
            <strong style="font-size:0.88rem;color:var(--text);">🏪 ${escapeHtml(shopName)}</strong>
          </div>
          <button type="button" class="text-link-btn" style="font-size:0.76rem;text-decoration:none;" onclick="openDirectChat('${escapeHtml(sid)}', '${escapeHtml(shopName)}')">💬 Chat Now</button>
        </div>

        <div>${rowsHtml}</div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.85rem;padding:0.75rem 0;border-bottom:1px dashed var(--border);align-items:center;">
          <div style="display:flex;align-items:center;gap:0.45rem;">
            <span style="font-size:0.78rem;color:var(--text-secondary);white-space:nowrap;">Message:</span>
            <input type="text" class="shop-order-note-input" data-seller-id="${escapeHtml(sid)}" placeholder="Please leave a message..." style="font-size:0.78rem;padding:0.36rem 0.55rem;" />
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.8rem;">
            <div>
              <span style="color:var(--primary-dark);font-weight:700;">🚚 Zone &amp; Weight Delivery</span>
              <div style="font-size:0.7rem;color:var(--muted);">
                ${shipInfo.totalWeightKg.toFixed(1)}kg total${shipInfo.excessWeightFee > 0 ? ` (+${formatPeso(shipInfo.excessWeightFee)} heavy)` : ''}${shipInfo.bulkySurcharge > 0 ? ` (+${formatPeso(shipInfo.bulkySurcharge)} bulky)` : ''}
              </div>
            </div>
            <strong style="color:var(--text);">${netShopShip === 0 ? '₱0.00 (FREE)' : formatPeso(netShopShip)}</strong>
          </div>
        </div>

        ${appliedCodes.length ? `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:0.45rem 0;border-bottom:1px dashed var(--border);font-size:0.76rem;color:var(--primary-dark);">
            <span>🎟️ Shop Voucher (${escapeHtml(appliedCodes.join(', '))})</span>
            <strong>-${formatPeso(itemDiscount + shipDiscount)}</strong>
          </div>
        ` : ''}

        <div style="display:flex;justify-content:flex-end;align-items:center;gap:0.65rem;padding-top:0.65rem;font-size:0.84rem;">
          <span style="color:var(--muted);">Order Total (${totalShopQty} item${totalShopQty > 1 ? 's' : ''}):</span>
          <strong style="font-size:1rem;color:var(--primary-dark);">${formatPeso(shopOrderTotal)}</strong>
        </div>
      </div>
    `;
  }).join('');

  renderCheckoutQrSellers();
  renderAutoDetectedVouchers();
  recalculateCartCheckoutTotals();
}

export async function updateCartItemQty(idx, delta) {
  if (!state.cart[idx]) return;
  state.cart[idx].qty += delta;
  if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
  saveCartToStorage();
  await fetchActiveVouchersForCartSellers();
  renderCartModal();
}

export async function removeCartItem(idx) {
  state.cart.splice(idx, 1);
  saveCartToStorage();
  await fetchActiveVouchersForCartSellers();
  renderCartModal();
}

export function computeShippingBreakdownForSellerGroup(sellerId, items, barangayInput, zoneId = 'zone1') {
  const seller = state.allSellers.find(s => s.user_id === sellerId);
  const zone = getDeliveryZoneById(zoneId);
  const cleanBrgy = (barangayInput || '').trim().toLowerCase();

  let totalWeightKg = 0;
  let bulkySurcharge = 0;
  items.forEach(it => {
    const qty = Math.max(1, Number(it.qty || 1));
    totalWeightKg += Math.max(0.1, Number(it.weight_kg || 0.5)) * qty;
    const tierFee = BULKY_SURCHARGES[it.bulky_tier || 'standard'] || 0;
    if (tierFee > bulkySurcharge) bulkySurcharge = tierFee;
  });

  const weightCfg = Array.isArray(seller?.barangay_rates)
    ? seller.barangay_rates.find(r => r?.is_weight_config === true)
    : null;
  const weightLimitKg = Number(weightCfg?.weight_limit_kg ?? WEIGHT_FREE_LIMIT_KG);
  const extraFeePerKg = Number(weightCfg?.extra_fee_per_kg ?? WEIGHT_EXTRA_FEE_PER_KG);

  const excessKg = Math.max(0, totalWeightKg - weightLimitKg);
  const excessWeightFee = excessKg > 0 ? Math.ceil(excessKg) * extraFeePerKg : 0;

  let sellerRate = 0;
  if (cleanBrgy && Array.isArray(seller?.barangay_rates)) {
    const match = seller.barangay_rates.find(r => (r.name || '').trim().toLowerCase() === cleanBrgy);
    if (match) sellerRate = Number(match.fee || 0);
  }
  if (sellerRate <= 0) {
    const itemMaxShip = Math.max(0, ...items.map(i => Number(i.shipping_fee || 0)));
    sellerRate = itemMaxShip > 0 ? itemMaxShip : Number(seller?.default_shipping_fee || 0);
  }

  const zoneBase = Math.max(Number(zone.baseFee || 40), sellerRate);
  const riderFairFare = zoneBase + excessWeightFee + bulkySurcharge;

  const chargeableItems = items.filter(i => i.is_free_shipping !== true);
  const buyerShipping = chargeableItems.length === 0 ? 0 : riderFairFare;

  return {
    buyerShipping,
    riderFairFare,
    totalWeightKg: Number(totalWeightKg.toFixed(2)),
    excessWeightFee,
    bulkySurcharge,
    zoneLabel: zone.label
  };
}

export function computeShippingForSellerGroup(sellerId, items, barangayInput, zoneId = 'zone1') {
  return computeShippingBreakdownForSellerGroup(sellerId, items, barangayInput, zoneId).buyerShipping;
}

export function recalculateCartCheckoutTotals() {
  const brgy = document.getElementById('checkout-barangay')?.value || '';
  const zoneId = document.getElementById('checkout-zone')?.value || 'zone1';
  const subtotal = state.cart.reduce((sum, i) => sum + (Number(i.price) * Number(i.qty)), 0);

  const grouped = {};
  state.cart.forEach(item => {
    if (!grouped[item.seller_id]) grouped[item.seller_id] = [];
    grouped[item.seller_id].push(item);
  });

  let shippingTotal = 0;
  let itemDiscountTotal = 0;
  let shippingDiscountTotal = 0;

  Object.entries(grouped).forEach(([sid, items]) => {
    const shopSub = items.reduce((s, i) => s + Number(i.price) * Number(i.qty), 0);
    const fee = computeShippingForSellerGroup(sid, items, brgy, zoneId);
    shippingTotal += fee;

    const { itemDiscount, shipDiscount } = computeShopVoucherSavings(sid, shopSub, fee);
    itemDiscountTotal += itemDiscount;
    shippingDiscountTotal += shipDiscount;
  });

  const map = getAppliedVoucherMap();
  Object.keys(map).forEach(sid => {
    if (!grouped[sid]) delete map[sid];
  });

  refreshAppliedVouchersMsg();

  const netShipping = Math.max(0, shippingTotal - shippingDiscountTotal);
  const totalSaved = itemDiscountTotal + shippingDiscountTotal;

  const discountRow = document.getElementById('checkout-discount-row');
  const discountValEl = document.getElementById('checkout-discount-val');
  if (discountRow && discountValEl) {
    if (totalSaved > 0) {
      discountRow.classList.remove('hidden');
      discountValEl.textContent = shippingDiscountTotal > 0 && itemDiscountTotal === 0
        ? `-${formatPeso(shippingDiscountTotal)} (Free Shipping)`
        : `-${formatPeso(totalSaved)}`;
    } else {
      discountRow.classList.add('hidden');
      discountValEl.textContent = '-₱0.00';
    }
  }

  const grandTotal = Math.max(0, subtotal - itemDiscountTotal + netShipping);
  document.getElementById('checkout-subtotal').textContent = formatPeso(subtotal);
  document.getElementById('checkout-shipping').textContent = netShipping === 0 && shippingTotal > 0
    ? '₱0.00 (FREE)'
    : formatPeso(netShipping);
  document.getElementById('checkout-grand-total').textContent = formatPeso(grandTotal);
}

Object.assign(window, {
  ensureShopReadyForBuyer,
  loadCartForCurrentUser,
  addToCartById,
  addFromPdpToCart,
  quickBuyNowById,
  buyNowFromPdp,
  openCartModal,
  closeCartModal,
  selectCheckoutSavedAddress,
  toggleCheckoutAddressEdit,
  saveCheckoutAddressToProfile,
  updateCartItemQty,
  removeCartItem,
  selectAutoVoucher,
  applyCheckoutVoucher,
  autoSelectCheckoutZoneFromBarangay,
  recalculateCartCheckoutTotals,
  renderCartModal
});
