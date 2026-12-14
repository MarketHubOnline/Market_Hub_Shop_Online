// =========================================================
// ACCOUNT CENTER (MY PROFILE, MULTI-ADDRESSES, VOUCHERS, PURCHASES & RECEIPTS)
// =========================================================
import { supabaseClient, state, getZoneIdForBarangay } from './config.js';
import { escapeHtml, formatPeso, getProductImages, uploadCompressedImageToBucket, adjustOrderStock, showToast } from './utils.js';
import { loadMarketplaceData } from './marketplace.js';
import { updateAuthUI } from './auth.js';
import { createNotification, requestMobileNotifPermission, isCurrentAccountPushRegistered } from './chat.js';

let tempProfileAvatarUrl = '';
const DELETABLE_ORDER_STATUSES = ['delivered', 'cancelled'];

function getAddressStorageKey() {
  return state.currentUser?.id
    ? `markethub_addresses_${state.currentUser.id}`
    : 'markethub_addresses_guest';
}

export function getAddressLabelIcon(label = 'Home') {
  const clean = String(label || 'Home').toLowerCase();
  if (clean === 'office' || clean === 'work') return '🏢';
  if (clean === 'home') return '🏠';
  return '📍';
}

export function getUserSavedAddresses() {
  if (!state.currentUser) return [];
  let list = [];
  if (Array.isArray(state.currentProfile?.saved_addresses) && state.currentProfile.saved_addresses.length) {
    list = [...state.currentProfile.saved_addresses];
  } else {
    try {
      const raw = localStorage.getItem(getAddressStorageKey());
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) list = parsed;
      }
    } catch (_) {}
  }

  const prof = state.currentProfile || {};
  if (!list.length && prof.default_barangay && prof.default_address) {
    list = [{
      id: 'addr_default',
      label: 'Home',
      recipient_name: prof.full_name || prof.username || '',
      phone: prof.phone || '',
      barangay: prof.default_barangay,
      address: prof.default_address,
      is_default: true
    }];
    localStorage.setItem(getAddressStorageKey(), JSON.stringify(list));
  }

  return list;
}

export function getDefaultUserAddress() {
  const list = getUserSavedAddresses();
  return list.find(a => a.is_default) || list[0] || null;
}

export async function persistUserAddresses(list) {
  const normalized = (list || []).map((a, idx) => ({
    id: a.id || `addr_${Date.now()}_${idx}`,
    label: a.label || 'Home',
    recipient_name: String(a.recipient_name || '').trim(),
    phone: String(a.phone || '').trim(),
    barangay: String(a.barangay || '').trim(),
    address: String(a.address || '').trim(),
    zone_id: String(a.zone_id || 'zone1').trim(),
    is_default: Boolean(a.is_default)
  }));

  if (normalized.length && !normalized.some(a => a.is_default)) {
    normalized[0].is_default = true;
  }

  localStorage.setItem(getAddressStorageKey(), JSON.stringify(normalized));
  if (state.currentProfile) {
    state.currentProfile.saved_addresses = normalized;
  }

  const def = normalized.find(a => a.is_default) || normalized[0] || null;
  if (supabaseClient && state.currentUser && def) {
    const baseUpdates = {
      default_barangay: def.barangay,
      default_address: def.address
    };
    if (def.phone) baseUpdates.phone = def.phone;
    if (def.recipient_name) baseUpdates.full_name = def.recipient_name;

    await supabaseClient
      .from('profiles')
      .update(baseUpdates)
      .eq('id', state.currentUser.id);

    await supabaseClient
      .from('profiles')
      .update({ saved_addresses: normalized })
      .eq('id', state.currentUser.id)
      .then(() => {})
      .catch(() => {});

    if (state.currentProfile) {
      Object.assign(state.currentProfile, baseUpdates);
    }
  }
  return normalized;
}

export function canDeleteOrderHistory(order) {
  const st = String(order?.status || '').toLowerCase().trim();
  return DELETABLE_ORDER_STATUSES.includes(st);
}

export async function restoreStockForOrder(order) {
  if (!supabaseClient || !order) return;
  if (order.stock_restored === true) return;

  const items = Array.isArray(order.items) ? order.items : [];
  await adjustOrderStock(items, 1, state.allProducts);
  order.stock_restored = true;

  await supabaseClient
    .from('orders')
    .update({ stock_restored: true })
    .eq('id', order.id);
}

let activePurchaseStage = 'all';

export function openAccountTab(tabName) {
  ['hub', 'profile', 'address', 'password', 'purchases', 'vouchers'].forEach(t => {
    document.getElementById(`acct-panel-${t}`)?.classList.toggle('hidden', t !== tabName);
    document.getElementById(`acct-nav-${t}`)?.classList.toggle('active', t === tabName);
  });

  populateAccountProfileForm();
  if (tabName === 'hub') {
    renderMeHubStats();
    renderMeRecommendedProducts();
  }
  if (tabName === 'address') renderSavedAddressesList();
  if (tabName === 'vouchers') loadAvailableVouchersWallet();
  if (tabName === 'purchases') {
    renderMeHubStats();
    renderBuyerOrders();
  }
}

export function populateAccountProfileForm() {
  if (!state.currentUser) return;
  const prof = state.currentProfile || {};
  const email = state.currentUser.email || '';
  const defaultUsername = prof.username || email.split('@')[0] || 'member';
  const fullName = prof.full_name || state.currentUser.user_metadata?.full_name || defaultUsername;

  document.getElementById('acct-sidebar-username').textContent = defaultUsername;
  document.getElementById('prof-username').value = defaultUsername;
  document.getElementById('prof-fullname').value = fullName;
  document.getElementById('prof-email').value = email;
  document.getElementById('prof-phone').value = prof.phone || '';
  document.getElementById('prof-birthday').value = prof.birthday || '';

  const genderVal = prof.gender || 'Male';
  document.querySelectorAll('input[name="prof-gender"]').forEach(r => {
    r.checked = r.value === genderVal;
  });

  tempProfileAvatarUrl = prof.avatar_url || '';
  refreshProfileAvatarUI(fullName);

  const addrNameEl = document.getElementById('addr-book-name');
  const addrPhoneEl = document.getElementById('addr-book-phone');
  if (addrNameEl && !addrNameEl.value) addrNameEl.value = fullName;
  if (addrPhoneEl && !addrPhoneEl.value) addrPhoneEl.value = prof.phone || '';
}

function refreshProfileAvatarUI(displayName) {
  const initial = (displayName || 'U').charAt(0).toUpperCase();
  const sideImg = document.getElementById('acct-sidebar-avatar-img');
  const sideInit = document.getElementById('acct-sidebar-avatar-initial');
  const mainImg = document.getElementById('prof-avatar-img');
  const mainInit = document.getElementById('prof-avatar-initial');

  if (tempProfileAvatarUrl) {
    if (sideImg) { sideImg.src = tempProfileAvatarUrl; sideImg.classList.remove('hidden'); }
    if (sideInit) sideInit.classList.add('hidden');
    if (mainImg) { mainImg.src = tempProfileAvatarUrl; mainImg.classList.remove('hidden'); }
    if (mainInit) mainInit.classList.add('hidden');
  } else {
    if (sideImg) sideImg.classList.add('hidden');
    if (sideInit) { sideInit.textContent = initial; sideInit.classList.remove('hidden'); }
    if (mainImg) mainImg.classList.add('hidden');
    if (mainInit) { mainInit.textContent = initial; mainInit.classList.remove('hidden'); }
  }
}

export async function handleProfileAvatarUpload(event) {
  const file = event.target.files?.[0];
  if (!file || !state.currentUser) return;
  try {
    showToast('Uploading profile photo...', 'success');
    const folder = `avatars/${state.currentUser.id}`;
    tempProfileAvatarUrl = await uploadCompressedImageToBucket(file, folder, 500, 0.82);
    refreshProfileAvatarUI(document.getElementById('prof-fullname').value);
    showToast('Photo ready! Click "Save Profile" to apply.');
  } catch (err) {
    showToast(err.message || 'Avatar upload failed.', 'error');
  }
}

export async function saveUserProfile(e) {
  e.preventDefault();
  if (!supabaseClient || !state.currentUser) return;

  const username = document.getElementById('prof-username').value.trim();
  const fullName = document.getElementById('prof-fullname').value.trim();
  const phone = document.getElementById('prof-phone').value.trim();
  const birthday = document.getElementById('prof-birthday').value || null;
  const gender = document.querySelector('input[name="prof-gender"]:checked')?.value || 'Male';

  const updates = {
    username,
    full_name: fullName,
    phone,
    gender,
    birthday,
    avatar_url: tempProfileAvatarUrl || null
  };

  const { data, error } = await supabaseClient
    .from('profiles')
    .update(updates)
    .eq('id', state.currentUser.id)
    .select()
    .single();

  if (error) return showToast(error.message, 'error');
  state.currentProfile = { ...state.currentProfile, ...data };
  updateAuthUI();
  populateAccountProfileForm();
  showToast('My Profile saved successfully!');
}

// =========================================================
// MULTI-ADDRESS BOOK (HOME / OFFICE / OTHER)
// =========================================================
export function renderSavedAddressesList() {
  const container = document.getElementById('saved-addresses-list');
  if (!container) return;

  const list = getUserSavedAddresses();
  if (!list.length) {
    container.innerHTML = `<div style="padding:1rem;background:#f8fafc;border:1px dashed var(--border);border-radius:8px;text-align:center;font-size:0.82rem;color:var(--muted);margin-bottom:1rem;">No saved addresses yet. Add your Home or Office address below!</div>`;
    return;
  }

  container.innerHTML = list.map(a => `
    <div style="border:1.5px solid ${a.is_default ? 'var(--primary)' : 'var(--border)'};background:${a.is_default ? '#f0fdf4' : '#ffffff'};border-radius:8px;padding:0.85rem 1rem;margin-bottom:0.65rem;display:flex;justify-content:space-between;align-items:flex-start;gap:0.75rem;flex-wrap:wrap;">
      <div style="min-width:0;flex:1;">
        <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;margin-bottom:0.25rem;">
          <span class="badge ${a.label === 'Office' ? 'ship-paid' : 'seller'}">${getAddressLabelIcon(a.label)} ${escapeHtml(a.label || 'Home')}</span>
          ${a.is_default ? '<span class="badge status-delivered">Default</span>' : ''}
          <strong style="font-size:0.88rem;">${escapeHtml(a.recipient_name || 'Recipient')}</strong>
          <span style="font-size:0.8rem;color:var(--muted);">(${escapeHtml(a.phone || '')})</span>
        </div>
        <div style="font-size:0.83rem;color:var(--text-secondary);">
          📍 <strong>${escapeHtml(a.barangay)}</strong> — ${escapeHtml(a.address)}
        </div>
      </div>
      <div style="display:flex;gap:0.35rem;flex-wrap:wrap;flex-shrink:0;">
        ${!a.is_default ? `<button type="button" class="secondary sm" onclick="setDefaultSavedAddress('${escapeHtml(a.id)}')">Set Default</button>` : ''}
        <button type="button" class="secondary sm" onclick="editSavedAddress('${escapeHtml(a.id)}')">✏️ Edit</button>
        <button type="button" class="danger-outline sm" onclick="deleteSavedAddress('${escapeHtml(a.id)}')">🗑️</button>
      </div>
    </div>
  `).join('');
}

export function selectAddressLabelPreset(labelVal) {
  const sel = document.getElementById('addr-book-label');
  if (sel) sel.value = labelVal;
  document.querySelectorAll('.addr-label-pill').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.label === labelVal);
  });
}

export async function saveAddressBookEntry(e) {
  e.preventDefault();
  if (!state.currentUser) return;

  const editId = document.getElementById('addr-book-edit-id')?.value || '';
  const label = document.getElementById('addr-book-label')?.value || 'Home';
  const recipient_name = document.getElementById('addr-book-name')?.value.trim() || '';
  const phone = document.getElementById('addr-book-phone')?.value.trim() || '';
  const barangay = document.getElementById('addr-book-barangay')?.value.trim() || '';
  const address = document.getElementById('addr-book-street')?.value.trim() || '';
  const zone_id = document.getElementById('addr-book-zone')?.value || 'zone1';
  const is_default = Boolean(document.getElementById('addr-book-is-default')?.checked);

  if (!recipient_name || !phone || !barangay || !address) {
    return showToast('Please complete Name, Phone, Barangay, and Street Address.', 'warning');
  }

  let list = getUserSavedAddresses();
  if (is_default || !list.length) {
    list = list.map(a => ({ ...a, is_default: false }));
  }

  if (editId) {
    list = list.map(a => String(a.id) === String(editId)
      ? { ...a, label, recipient_name, phone, barangay, address, zone_id, is_default: is_default || a.is_default }
      : a);
  } else {
    list.push({
      id: `addr_${Date.now()}`,
      label,
      recipient_name,
      phone,
      barangay,
      address,
      zone_id,
      is_default: is_default || list.length === 0
    });
  }

  await persistUserAddresses(list);
  resetAddressBookForm();
  renderSavedAddressesList();
  showToast(editId ? 'Address updated!' : `Saved "${label}" address!`);
}

export function autoSelectAddressBookZone() {
  const brgyVal = document.getElementById('addr-book-barangay')?.value || '';
  const detectedZone = getZoneIdForBarangay(brgyVal);
  const zEl = document.getElementById('addr-book-zone');
  if (detectedZone && zEl) {
    zEl.value = detectedZone;
  }
}

export function editSavedAddress(addrId) {
  const list = getUserSavedAddresses();
  const item = list.find(a => String(a.id) === String(addrId));
  if (!item) return;

  document.getElementById('addr-book-edit-id').value = item.id;
  selectAddressLabelPreset(item.label || 'Home');
  document.getElementById('addr-book-name').value = item.recipient_name || '';
  document.getElementById('addr-book-phone').value = item.phone || '';
  document.getElementById('addr-book-barangay').value = item.barangay || '';
  document.getElementById('addr-book-street').value = item.address || '';
  if (document.getElementById('addr-book-zone')) document.getElementById('addr-book-zone').value = item.zone_id || 'zone1';
  document.getElementById('addr-book-is-default').checked = Boolean(item.is_default);
  document.getElementById('addr-book-submit-btn').textContent = '💾 Update Address';
  document.getElementById('addr-book-cancel-btn')?.classList.remove('hidden');
}

export function resetAddressBookForm() {
  document.getElementById('addr-book-edit-id').value = '';
  selectAddressLabelPreset('Home');
  const prof = state.currentProfile || {};
  document.getElementById('addr-book-name').value = prof.full_name || '';
  document.getElementById('addr-book-phone').value = prof.phone || '';
  document.getElementById('addr-book-barangay').value = '';
  document.getElementById('addr-book-street').value = '';
  if (document.getElementById('addr-book-zone')) document.getElementById('addr-book-zone').value = 'zone1';
  document.getElementById('addr-book-is-default').checked = false;
  document.getElementById('addr-book-submit-btn').textContent = '➕ Save New Address';
  document.getElementById('addr-book-cancel-btn')?.classList.add('hidden');
}

export async function setDefaultSavedAddress(addrId) {
  let list = getUserSavedAddresses();
  list = list.map(a => ({ ...a, is_default: String(a.id) === String(addrId) }));
  await persistUserAddresses(list);
  renderSavedAddressesList();
  showToast('Default delivery address updated!');
}

export async function deleteSavedAddress(addrId) {
  if (!confirm('Remove this saved address?')) return;
  let list = getUserSavedAddresses().filter(a => String(a.id) !== String(addrId));
  await persistUserAddresses(list);
  renderSavedAddressesList();
  showToast('Address removed.');
}

export async function changeUserPassword(e) {
  e.preventDefault();
  if (!supabaseClient || !state.currentUser) return;
  const p1 = document.getElementById('acct-new-pass').value;
  const p2 = document.getElementById('acct-confirm-pass').value;
  if (p1.length < 6) return showToast('Password must be at least 6 characters.', 'warning');
  if (p1 !== p2) return showToast('Passwords do not match.', 'error');

  const { error } = await supabaseClient.auth.updateUser({ password: p1 });
  if (error) return showToast(error.message, 'error');
  document.getElementById('acct-new-pass').value = '';
  document.getElementById('acct-confirm-pass').value = '';
  showToast('Password updated successfully!');
}

export async function loadAvailableVouchersWallet() {
  const grid = document.getElementById('acct-vouchers-grid');
  if (!grid || !supabaseClient) return;

  const { data, error } = await supabaseClient
    .from('vouchers')
    .select('*')
    .eq('is_active', true)
    .order('created_at', { ascending: false });

  if (error) {
    grid.innerHTML = `<div class="empty-state">Could not load vouchers right now.</div>`;
    return;
  }

  const now = new Date();
  const active = (data || []).filter(v => {
    if (v.expires_at && new Date(v.expires_at) < now) return false;
    if (Number(v.used_count || 0) >= Number(v.usage_limit || 0)) return false;
    return true;
  });

  if (!active.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No active shop vouchers available right now. Check back soon!</div>`;
    return;
  }

  grid.innerHTML = active.map(v => {
    const isFreeShip = v.discount_type === 'free_shipping';
    const isPercent = v.discount_type === 'percent';
    const stubClass = isFreeShip ? 'type-freeship' : (isPercent ? 'type-percent' : 'type-fixed');
    const stubIcon = isFreeShip ? '🚚' : (isPercent ? '🏷️' : '💵');
    const stubLabel = isFreeShip ? 'FREE\nSHIP' : (isPercent ? `${Number(v.discount_value)}%\nOFF` : `${formatPeso(v.discount_value)}\nOFF`);
    const headline = isFreeShip
      ? (Number(v.discount_value || 0) > 0 ? `Free Shipping (Up to ${formatPeso(v.discount_value)})` : '100% Free Shipping')
      : (isPercent ? `${Number(v.discount_value)}% OFF Discount` : `${formatPeso(v.discount_value)} OFF Voucher`);
    const leftCount = Math.max(0, Number(v.usage_limit || 0) - Number(v.used_count || 0));

    return `
      <div class="voucher-ticket">
        <div class="voucher-stub ${stubClass}">
          <div class="voucher-stub-icon">${stubIcon}</div>
          <div class="voucher-stub-label" style="white-space:pre-line;">${stubLabel}</div>
        </div>
        <div class="voucher-body">
          <div style="min-width:0;">
            <span class="badge seller" style="margin-bottom:0.25rem;display:inline-block;font-size:0.64rem;">🏪 ${escapeHtml(v.shop_name)}</span>
            <div style="font-size:0.9rem;font-weight:800;color:var(--text);">${headline}</div>
            <div style="font-size:0.74rem;color:var(--text-secondary);margin-top:0.12rem;">
              Min. Spend: <strong>${formatPeso(v.min_spend)}</strong> • ${leftCount} left
            </div>
            <div style="font-size:0.7rem;color:var(--muted);margin-top:0.12rem;">
              Code: <strong style="color:var(--primary-deep);">${escapeHtml(v.code)}</strong>
              ${v.expires_at ? ` • Until ${new Date(v.expires_at).toLocaleDateString()}` : ''}
            </div>
          </div>
          <button type="button" class="shop-cta sm" style="flex-shrink:0;" onclick="copyVoucherCode('${escapeHtml(v.code)}')">📋 Copy</button>
        </div>
      </div>
    `;
  }).join('');
}

export function copyVoucherCode(code) {
  navigator.clipboard?.writeText(code).catch(() => {});
  showToast(`Voucher code "${code}" copied! Paste it at Cart Checkout.`);
}

function getUnratedDeliveredCount() {
  if (!state.currentUser) return 0;
  let count = 0;
  const myReviews = (state.allReviews || []).filter(r => r.buyer_id === state.currentUser.id);
  (state.buyerOrders || []).forEach(o => {
    if (o.status !== 'delivered') return;
    const items = Array.isArray(o.items) ? o.items : [];
    const hasUnrated = items.some(it =>
      !myReviews.some(r => String(r.order_id) === String(o.id) && String(r.product_id) === String(it.product_id))
    );
    if (hasUnrated) count += 1;
  });
  return count;
}

export function renderMeHubStats() {
  const orders = state.buyerOrders || [];
  const toPay = orders.filter(o => o.status === 'pending').length;
  const toShip = orders.filter(o => o.status === 'confirmed').length;
  const toReceive = orders.filter(o => ['shipped', 'out_for_delivery'].includes(o.status)).length;
  const toRate = getUnratedDeliveredCount();

  const setBadge = (id, n) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = n;
    el.classList.toggle('hidden', n <= 0);
  };

  setBadge('badge-to-pay', toPay);
  setBadge('badge-to-ship', toShip);
  setBadge('badge-to-receive', toReceive);
  setBadge('badge-to-rate', toRate);
  setBadge('purch-badge-to-pay', toPay);
  setBadge('purch-badge-to-ship', toShip);
  setBadge('purch-badge-to-receive', toReceive);
  setBadge('purch-badge-to-rate', toRate);

  const rolePill = document.getElementById('me-header-role-pill');
  if (rolePill) {
    const role = String(state.currentProfile?.role || 'buyer').toUpperCase();
    rolePill.textContent = state.currentSellerRecord?.status === 'approved' ? 'SELLER' : role;
  }

  const pushBanner = document.getElementById('me-review-push-banner');
  const pushText = document.getElementById('me-review-push-text');
  const pushBtn = document.getElementById('me-review-push-action');
  if (pushBanner && pushText && pushBtn) {
    if (!('Notification' in window)) {
      pushBanner.classList.remove('hidden');
      pushText.textContent = 'On iPhone/iPad: tap Share → Add to Home Screen, then open MarketHub from your home screen to enable mobile notifications.';
      pushBtn.textContent = 'Check';
      pushBtn.dataset.mode = 'notif';
    } else if (Notification.permission === 'default') {
      pushBanner.classList.remove('hidden');
      pushText.textContent = 'Allow notifications to get instant CP alerts for orders, delivery status, chat & shop vouchers.';
      pushBtn.textContent = 'Allow';
      pushBtn.dataset.mode = 'notif';
    } else if (Notification.permission === 'denied') {
      pushBanner.classList.remove('hidden');
      pushText.textContent = 'Notifications are blocked in your browser/phone settings. Please allow them in Site Settings → Notifications, then tap Retry.';
      pushBtn.textContent = 'Retry';
      pushBtn.dataset.mode = 'notif';
    } else if (toRate > 0) {
      pushBanner.classList.remove('hidden');
      pushText.textContent = `You have ${toRate} delivered order${toRate > 1 ? 's' : ''} waiting for a product review!`;
      pushBtn.textContent = '⭐ Rate Now';
      pushBtn.dataset.mode = 'rate';
    } else {
      pushBanner.classList.add('hidden');
      const checkUid = state.currentUser?.id;
      isCurrentAccountPushRegistered().then((isReg) => {
        if (state.currentUser?.id !== checkUid) return;
        if (isReg) {
          pushBanner.classList.add('hidden');
        } else {
          pushText.textContent = '🔔 Register this shop/account for CP notifications.';
          pushBtn.textContent = 'Notif Reg';
          pushBtn.dataset.mode = 'notif';
          pushBanner.classList.remove('hidden');
        }
      });
    }
  }
}

export async function handleMeNotifBannerAction() {
  const pushBanner = document.getElementById('me-review-push-banner');
  const btn = document.getElementById('me-review-push-action');
  const pushText = document.getElementById('me-review-push-text');
  const mode = btn?.dataset?.mode || 'rate';
  if (mode === 'rate') {
    filterBuyerOrdersByStage('to-rate');
  } else {
    if (pushText) pushText.textContent = '⏳ Registering device for push notifications...';
    const perm = await requestMobileNotifPermission(true);
    if (perm === 'granted') {
      const { subscribeToWebPush } = await import('./chat.js');
      const res = await subscribeToWebPush();
      if (res?.ok) {
        if (pushBanner) pushBanner.classList.add('hidden');
        showToast('✅ Device registered! You will now receive notifications even when the app is closed.');
      } else if (pushText) {
        pushText.textContent = `⚠️ Registration failed: ${res?.reason || 'Unknown error'}`;
      }
    }
    renderMeHubStats();
  }
}

export function filterBuyerOrdersByStage(stage = 'all') {
  activePurchaseStage = stage;
  openAccountTab('purchases');
  ['to-pay', 'to-ship', 'to-receive', 'to-rate'].forEach(s => {
    document.getElementById(`purch-pill-${s}`)?.classList.toggle('active', stage === s);
  });
  renderBuyerOrders();
}

export function renderMeRecommendedProducts() {
  const grid = document.getElementById('me-you-may-also-like-grid');
  if (!grid) return;
  const approvedSellerIds = new Set((state.allSellers || []).map(s => s.user_id));
  const prods = (state.allProducts || []).filter(p => approvedSellerIds.has(p.seller_id)).slice(0, 8);

  if (!prods.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">No products available yet.</div>`;
    return;
  }

  grid.innerHTML = prods.map(p => {
    const imgs = getProductImages(p);
    const stockNum = Number(p.stock ?? 99);
    const outOfStock = stockNum <= 0;
    const freeShip = p.is_free_shipping === true || Number(p.shipping_fee || 0) === 0;
    const liveShopName = state.allSellers.find(s => s.user_id === p.seller_id)?.shop_name;
    const shopName = liveShopName || p.shop_name || 'Verified Shop';

    return `
      <div class="card" onclick="openExpandedProduct('${escapeHtml(p.id)}')">
        <div class="card-img-wrap">
          <img src="${escapeHtml(imgs[0])}" alt="${escapeHtml(p.title)}" loading="lazy" />
          ${outOfStock
            ? `<span class="card-top-badge soldout">SOLD OUT</span>`
            : `<span class="card-top-badge">Stock: ${stockNum}</span>`}
          <div class="card-bottom-overlay">🏪 ${escapeHtml(shopName)}</div>
        </div>
        <div class="card-pure-body">
          <h3 class="card-pure-title">${escapeHtml(p.title)}</h3>
          <div class="card-pure-footer">
            <span class="card-pure-price">${formatPeso(p.price)}</span>
            <span class="card-pure-sold">${Number(p.sold_count || 0)} sold</span>
          </div>
          <div style="font-size:0.68rem;color:${freeShip ? '#15803d' : 'var(--muted)'};font-weight:600;">
            ${freeShip ? '🚚 Free Delivery' : `🚚 Delivery ${formatPeso(p.shipping_fee)}`}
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
}

export async function loadBuyerOrders() {
  if (!supabaseClient || !state.currentUser) return;
  populateAccountProfileForm();
  const { data, error } = await supabaseClient
    .from('orders')
    .select('*')
    .eq('buyer_id', state.currentUser.id)
    .eq('hidden_for_buyer', false)
    .order('created_at', { ascending: false });

  if (error) return showToast(error.message, 'error');
  state.buyerOrders = data || [];
  renderMeHubStats();
  renderMeRecommendedProducts();
  renderBuyerOrders();
}

export function renderBuyerOrders() {
  const container = document.getElementById('buyer-orders-list');
  if (!container) return;

  const myReviews = (state.allReviews || []).filter(r => r.buyer_id === state.currentUser?.id);
  let filteredOrders = state.buyerOrders;
  if (activePurchaseStage === 'to-pay') filteredOrders = state.buyerOrders.filter(o => o.status === 'pending');
  else if (activePurchaseStage === 'to-ship') filteredOrders = state.buyerOrders.filter(o => o.status === 'confirmed');
  else if (activePurchaseStage === 'to-receive') filteredOrders = state.buyerOrders.filter(o => ['shipped', 'out_for_delivery'].includes(o.status));
  else if (activePurchaseStage === 'to-rate') {
    filteredOrders = state.buyerOrders.filter(o => {
      if (o.status !== 'delivered') return false;
      const items = Array.isArray(o.items) ? o.items : [];
      return items.some(it => !myReviews.some(r => String(r.order_id) === String(o.id) && String(r.product_id) === String(it.product_id)));
    });
  }

  if (!filteredOrders.length) {
    const emptyMsg = activePurchaseStage === 'all'
      ? 'You have no orders yet. Start shopping in the Marketplace!'
      : 'No orders in this status right now.';
    container.innerHTML = `<div class="empty-state">${emptyMsg}</div>`;
    return;
  }

  const steps = ['pending', 'confirmed', 'shipped', 'out_for_delivery', 'delivered'];
  const deletableCount = filteredOrders.filter(o => canDeleteOrderHistory(o)).length;

  const historyToolbarHtml = `
    <div class="row-between" style="margin-bottom:0.75rem;padding:0.65rem 0.9rem;background:#f8fafc;border:1px solid var(--border);border-radius:8px;gap:0.5rem;flex-wrap:wrap;">
      <div style="font-size:0.78rem;color:var(--text-secondary);">
        <strong>Purchase History:</strong> You can remove <strong>Delivered</strong> and <strong>Cancelled</strong> orders from your view. Ongoing orders are locked.
      </div>
      <button
        type="button"
        class="danger-outline sm"
        ${deletableCount === 0 ? 'disabled style="opacity:0.5;cursor:not-allowed;"' : ''}
        onclick="clearCompletedOrCancelledPurchaseHistory()"
      >
        🧹 Clear History (${deletableCount})
      </button>
    </div>
  `;

  const ordersHtml = filteredOrders.map(o => {
    const isCancelled = o.status === 'cancelled';
    const curIdx = steps.indexOf(o.status);
    const itemsList = Array.isArray(o.items) ? o.items : [];
    const canDelete = canDeleteOrderHistory(o);

    return `
      <div class="panel">
        <div class="row-between">
          <div>
            <strong>Order #${escapeHtml(String(o.id).slice(0, 8).toUpperCase())}</strong>
            <span class="badge status-${escapeHtml(o.status)}" style="margin-left:0.4rem;">${escapeHtml(String(o.status).replace(/_/g, ' '))}</span>
            <div style="font-size:0.78rem;color:var(--muted);margin-top:0.2rem;">
              🏪 <strong>${escapeHtml(o.shop_name || 'Seller')}</strong> • ${new Date(o.created_at).toLocaleString()}
            </div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:1.05rem;font-weight:800;color:var(--primary-dark);">${formatPeso(o.total_amount)}</div>
            <div style="font-size:0.74rem;color:var(--muted);">Payment: ${escapeHtml(o.payment_method || 'COD')} (${escapeHtml(o.payment_status || 'pending')})</div>
          </div>
        </div>

        ${o.status === 'out_for_delivery'
          ? `<div style="background:#fff7ed;border:1px solid #fdba74;color:#c2410c;padding:0.55rem 0.85rem;border-radius:8px;font-size:0.82rem;font-weight:700;margin:0.65rem 0;">🛵 Parcel Out for Delivery — ${o.rider_name ? `Rider: ${escapeHtml(o.rider_name)}${o.rider_phone ? ` (${escapeHtml(o.rider_phone)})` : ''} is on the way!` : 'Your rider is on the way with your order!'}</div>`
          : (o.delivery_mode === 'platform_rider' && !['delivered', 'cancelled'].includes(o.status)
            ? `<div style="background:#f0fdf4;border:1px solid #86efac;color:#166534;padding:0.45rem 0.75rem;border-radius:8px;font-size:0.78rem;font-weight:600;margin:0.55rem 0;">${o.rider_name ? `🛵 Assigned MarketHub Rider: <strong>${escapeHtml(o.rider_name)}</strong>${o.rider_phone ? ` (${escapeHtml(o.rider_phone)})` : ''}` : '⏳ Seller requested a MarketHub Rider for parcel pickup.'}</div>`
            : (o.rider_name && !['delivered', 'cancelled'].includes(o.status)
              ? `<div style="background:#f8fafc;border:1px solid var(--border);color:var(--text-secondary);padding:0.45rem 0.75rem;border-radius:8px;font-size:0.78rem;font-weight:600;margin:0.55rem 0;">🛵 Seller Rider: <strong>${escapeHtml(o.rider_name)}</strong>${o.rider_phone ? ` (${escapeHtml(o.rider_phone)})` : ''}</div>`
              : ''))}
        ${isCancelled
          ? `<div class="cancelled-banner">This order was cancelled.</div>`
          : `<div class="order-stepper">
              ${steps.map((st, idx) => `
                <div class="step-item ${idx < curIdx ? 'done' : (idx === curIdx ? 'current' : '')}">
                  <div class="step-dot">${idx < curIdx ? '✓' : idx + 1}</div>
                  <div style="text-transform:capitalize;">${st.replace(/_/g, ' ')}</div>
                </div>
              `).join('')}
            </div>`}

        <div style="margin:0.65rem 0;">
          ${itemsList.map(it => `
            <div class="row-between" style="padding:0.45rem 0;border-bottom:1px solid #f1f5f9;">
              <div>
                <span style="font-weight:600;">${escapeHtml(it.title)}</span>
                <span style="color:var(--muted);font-size:0.8rem;"> × ${it.qty}</span>
              </div>
              <div style="display:flex;align-items:center;gap:0.5rem;">
                <strong>${formatPeso(Number(it.price) * Number(it.qty))}</strong>
                ${o.status === 'delivered'
                  ? (myReviews.some(r => String(r.order_id) === String(o.id) && String(r.product_id) === String(it.product_id))
                    ? `<span class="badge status-delivered" style="font-size:0.68rem;">✓ Rated</span>`
                    : `<button class="secondary sm" onclick="openReviewModal('${escapeHtml(it.product_id)}', '${escapeHtml(o.id)}', '${escapeHtml(it.title)}')">⭐ Rate</button>`)
                  : ''}
              </div>
            </div>
          `).join('')}
        </div>

        <div class="row-between" style="margin-top:0.75rem;gap:0.5rem;flex-wrap:wrap;">
          <div style="font-size:0.78rem;color:var(--text-secondary);">
            📍 Deliver to: <strong>${escapeHtml(o.delivery_address || '')}</strong>
          </div>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;align-items:center;">
            ${o.proof_of_delivery_url ? `<button class="secondary sm" onclick="openQrZoom('Proof of Delivery', '${escapeHtml(o.proof_of_delivery_url)}')">📸 Proof of Delivery</button>` : ''}
            <button class="secondary sm" onclick="openReceiptModal('${escapeHtml(o.id)}', 'buyer')">🧾 View Receipt</button>
            <button class="secondary sm" onclick="openDirectChat('${escapeHtml(o.seller_id)}', '${escapeHtml(o.shop_name || 'Seller')}')">💬 Chat Seller</button>
            ${['shipped', 'out_for_delivery'].includes(o.status) ? `<button class="success-btn sm" onclick="confirmBuyerOrderReceived('${escapeHtml(o.id)}')">✓ Order Received</button>` : ''}
            ${o.status === 'pending' ? `<button class="danger-outline sm" onclick="cancelBuyerOrder('${escapeHtml(o.id)}')">Cancel Order</button>` : ''}
            ${canDelete
              ? `<button class="danger-outline sm" onclick="deletePurchaseHistoryOrder('${escapeHtml(o.id)}')">🗑️ Delete</button>`
              : `<button class="secondary sm" disabled title="Order is still ongoing and cannot be deleted yet" style="opacity:0.5;cursor:not-allowed;">🔒 Ongoing</button>`}
          </div>
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = historyToolbarHtml + ordersHtml;
}

export async function deletePurchaseHistoryOrder(orderId) {
  if (!supabaseClient || !state.currentUser || !orderId) return;
  const order = state.buyerOrders.find(o => String(o.id) === String(orderId));
  if (!order || !canDeleteOrderHistory(order)) {
    return showToast('This order is still ongoing and cannot be deleted yet.', 'warning');
  }
  if (!confirm('Remove this order record from your purchase history?')) return;

  const { data: updatedRows, error } = await supabaseClient
    .from('orders')
    .update({ hidden_for_buyer: true })
    .eq('id', orderId)
    .eq('buyer_id', state.currentUser.id)
    .in('status', DELETABLE_ORDER_STATUSES)
    .select('id');

  if (error) return showToast(error.message || 'Could not update purchase history.', 'error');
  if (!updatedRows || updatedRows.length === 0) {
    return showToast('No records were updated. Please check your orders table policy.', 'warning');
  }

  state.buyerOrders = state.buyerOrders.filter(o => String(o.id) !== String(orderId));
  renderBuyerOrders();
  showToast('Order removed from your purchase history.');
}

export async function clearCompletedOrCancelledPurchaseHistory() {
  if (!supabaseClient || !state.currentUser) return;
  const deletable = state.buyerOrders.filter(o => canDeleteOrderHistory(o));
  if (!deletable.length) {
    return showToast('No Delivered or Cancelled orders available to clear.', 'warning');
  }
  if (!confirm(`Remove ${deletable.length} Delivered/Cancelled order(s) from your purchase history?`)) return;

  const { data: updatedRows, error } = await supabaseClient
    .from('orders')
    .update({ hidden_for_buyer: true })
    .eq('buyer_id', state.currentUser.id)
    .in('status', DELETABLE_ORDER_STATUSES)
    .select('id');

  if (error) return showToast(error.message || 'Could not clear purchase history.', 'error');
  if (!updatedRows || updatedRows.length === 0) {
    return showToast('No records were updated. Please check your orders table policy.', 'warning');
  }

  const hiddenIds = new Set(updatedRows.map(r => String(r.id)));
  state.buyerOrders = state.buyerOrders.filter(o => !hiddenIds.has(String(o.id)));
  renderBuyerOrders();
  showToast('Completed and cancelled purchase history cleared.');
}

export async function confirmBuyerOrderReceived(orderId) {
  if (!supabaseClient || !state.currentUser || !orderId) return;
  const orderObj = state.buyerOrders.find(o => String(o.id) === String(orderId));
  if (!orderObj || !['shipped', 'out_for_delivery'].includes(orderObj.status)) {
    return showToast('Only shipped or out-for-delivery orders can be confirmed.', 'warning');
  }
  if (!confirm('Have you received this order in good condition? Once confirmed as Delivered, it can no longer be cancelled.')) {
    return;
  }

  const updates = { status: 'delivered', payment_status: 'paid' };
  if (orderObj.delivery_mode === 'platform_rider') {
    updates.pickup_status = 'delivered';
  }

  const { data: updatedRows, error } = await supabaseClient
    .from('orders')
    .update(updates)
    .eq('id', orderId)
    .eq('buyer_id', state.currentUser.id)
    .in('status', ['shipped', 'out_for_delivery'])
    .select('id');

  if (error) return showToast(error.message || 'Could not confirm order.', 'error');
  if (!updatedRows || !updatedRows.length) {
    return showToast('Order status could not be updated. Check Supabase RLS policy for buyers.', 'warning');
  }

  if (orderObj.seller_id) {
    const code = String(orderId).slice(0, 8).toUpperCase();
    await createNotification(
      orderObj.seller_id,
      '✅ Buyer Confirmed Order Received',
      `${orderObj.buyer_name || 'Buyer'} confirmed receipt of Order #${code}.`
    );
  }

  showToast('Order marked as Delivered! You can now rate your item.');
  await loadBuyerOrders();
}

export async function cancelBuyerOrder(orderId) {
  if (!confirm('Cancel this pending order?')) return;
  const orderObj = state.buyerOrders.find(o => String(o.id) === String(orderId));
  const wasAlreadyCancelled = orderObj?.status === 'cancelled';

  const { error } = await supabaseClient.from('orders').update({ status: 'cancelled' }).eq('id', orderId);
  if (error) return showToast(error.message, 'error');

  if (orderObj?.seller_id) {
    const orderCode = String(orderId).slice(0, 8).toUpperCase();
    await createNotification(
      orderObj.seller_id,
      '❌ Order Cancelled by Buyer',
      `${orderObj.buyer_name || 'Buyer'} cancelled pending Order #${orderCode}.`
    );
  }

  if (!wasAlreadyCancelled && orderObj) {
    await restoreStockForOrder(orderObj);
    await loadMarketplaceData();
  }

  showToast('Order cancelled and stock restored.');
  await loadBuyerOrders();
}

export function openReviewModal(productId, orderId, title) {
  document.getElementById('review-product-id').value = productId;
  document.getElementById('review-order-id').value = orderId;
  document.getElementById('review-product-title').textContent = title;
  document.getElementById('review-comment').value = '';
  selectReviewStars(5);
  document.getElementById('review-modal').classList.remove('hidden');
}

export function closeReviewModal() {
  document.getElementById('review-modal').classList.add('hidden');
}

export function selectReviewStars(n) {
  state.selectedReviewStars = n;
  document.querySelectorAll('#star-picker-row .star-btn').forEach((btn, idx) => {
    btn.classList.toggle('selected', idx < n);
  });
}

export async function submitProductReview() {
  if (!supabaseClient || !state.currentUser) return;
  const productId = document.getElementById('review-product-id').value;
  const orderId = document.getElementById('review-order-id').value;
  const comment = document.getElementById('review-comment').value.trim();

  const alreadyRated = (state.allReviews || []).some(
    r => r.buyer_id === state.currentUser.id && String(r.order_id) === String(orderId) && String(r.product_id) === String(productId)
  );
  if (alreadyRated) {
    closeReviewModal();
    return showToast('You have already rated this item for this order.', 'warning');
  }

  const buyerName = state.currentProfile?.full_name || 'Verified Buyer';
  const { error } = await supabaseClient.from('reviews').insert({
    product_id: productId,
    order_id: orderId,
    buyer_id: state.currentUser.id,
    buyer_name: buyerName,
    rating: state.selectedReviewStars,
    comment
  });

  if (error) return showToast(error.message, 'error');

  const prod = (state.allProducts || []).find(p => String(p.id) === String(productId));
  if (prod?.seller_id) {
    await createNotification(
      prod.seller_id,
      '⭐ New Product Review!',
      `${buyerName} rated "${prod.title}" ${state.selectedReviewStars}/5 stars.`
    );
  }

  closeReviewModal();
  showToast('Thank you for your product review!');
  await loadMarketplaceData();
  renderMeHubStats();
  renderBuyerOrders();
}

let activeReceiptOrder = null;

export function openReceiptModal(orderId, source = 'buyer') {
  const pool = source === 'seller' ? state.sellerOrders : (source === 'admin' ? state.adminOrders : state.buyerOrders);
  const o = pool.find(x => String(x.id) === String(orderId));
  if (!o) return;
  activeReceiptOrder = o;

  const items = Array.isArray(o.items) ? o.items : [];
  const sub = Number(o.subtotal_amount ?? (Number(o.total_amount) - Number(o.shipping_fee || 0)));
  const ship = Number(o.shipping_fee || 0);

  document.getElementById('receipt-content').innerHTML = `
    <div class="receipt-header">
      <div style="font-size:1.18rem;font-weight:800;letter-spacing:0.02em;">🌿 MARKETHUB DELIVERY RECEIPT</div>
      <div style="font-size:0.76rem;opacity:0.92;margin-top:0.15rem;">Official Order Waybill &amp; Customer Proof of Purchase</div>
      <div style="font-size:0.8rem;font-weight:700;margin-top:0.38rem;display:inline-block;background:rgba(255,255,255,0.18);padding:0.2rem 0.65rem;border-radius:999px;">
        Order #${escapeHtml(String(o.id).slice(0, 8).toUpperCase())} • ${new Date(o.created_at).toLocaleString()}
      </div>
    </div>

    <div class="receipt-grid-2">
      <div>
        <div style="font-size:0.72rem;font-weight:700;color:#15803d;text-transform:uppercase;">🏪 Seller / Merchant</div>
        <strong style="color:#0f3d22;">${escapeHtml(o.shop_name || 'Verified Seller')}</strong>
      </div>
      <div>
        <div style="font-size:0.72rem;font-weight:700;color:#15803d;text-transform:uppercase;">📍 Deliver To (Buyer)</div>
        <strong style="color:#0f3d22;">${escapeHtml(o.buyer_name)}</strong> (${escapeHtml(o.buyer_phone)})<br/>
        <span style="color:#334155;">${escapeHtml(o.delivery_address)}</span>
      </div>
    </div>

    <table class="receipt-table">
      <thead>
        <tr>
          <th>Item Description</th>
          <th style="text-align:center;">Qty</th>
          <th style="text-align:right;">Unit Price</th>
          <th style="text-align:right;">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${items.map(i => `
          <tr>
            <td>${escapeHtml(i.title)}</td>
            <td style="text-align:center;">${i.qty}</td>
            <td style="text-align:right;">${formatPeso(i.price)}</td>
            <td style="text-align:right;">${formatPeso(Number(i.price) * Number(i.qty))}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>

    <div class="receipt-total-box">
      <div class="row-between"><span>Items Subtotal:</span><strong>${formatPeso(sub)}</strong></div>
      <div class="row-between"><span>Delivery Fee:</span><strong>${formatPeso(ship)}</strong></div>
      <div class="row-between" style="font-size:1.05rem;margin-top:0.4rem;padding-top:0.4rem;border-top:1px solid #fb923c;color:#c2410c;">
        <strong>TOTAL AMOUNT (${escapeHtml(o.payment_method || 'COD')}):</strong>
        <strong style="font-size:1.15rem;color:#ea580c;">${formatPeso(o.total_amount)}</strong>
      </div>
      <div style="font-size:0.75rem;margin-top:0.35rem;color:#334155;">
        Payment Status: <strong>${escapeHtml((o.payment_status || 'pending').toUpperCase())}</strong> • Ref #: <strong>${escapeHtml(o.payment_reference || 'COD')}</strong>
      </div>
    </div>
  `;

  document.getElementById('receipt-modal').classList.remove('hidden');
}

export function closeReceiptModal() {
  document.getElementById('receipt-modal').classList.add('hidden');
}

export function downloadReceiptAsImage() {
  const o = activeReceiptOrder;
  if (!o) return showToast('No receipt selected.', 'warning');

  const scale = 2;
  const width = 380;
  const pad = 18;
  const contentW = width - pad * 2;
  const items = Array.isArray(o.items) ? o.items : [];
  const sub = Number(o.subtotal_amount ?? (Number(o.total_amount) - Number(o.shipping_fee || 0)));
  const ship = Number(o.shipping_fee || 0);
  const orderCode = String(o.id).slice(0, 8).toUpperCase();

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  const wrapText = (ctx, text, maxW) => {
    const words = String(text || '').split(/\s+/);
    const lines = [];
    let line = '';
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  };

  mctx.font = '11px "Courier New", monospace';
  const addrLines = wrapText(mctx, o.delivery_address || '', contentW);
  const itemRows = items.map(it => {
    const titleLines = wrapText(mctx, `${it.title} x${it.qty}`, contentW - 88);
    return {
      titleLines,
      amt: formatPeso(Number(it.price || 0) * Number(it.qty || 1))
    };
  });

  const itemsHeight = itemRows.reduce((h, r) => h + r.titleLines.length * 14 + 6, 0);
  const totalHeight = 205 + addrLines.length * 14 + itemsHeight + 135;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = totalHeight * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, totalHeight);

  const grad = ctx.createLinearGradient(0, 0, width, 96);
  grad.addColorStop(0, '#0f4c29');
  grad.addColorStop(1, '#16a34a');
  ctx.fillStyle = grad;
  ctx.fillRect(6, 6, width - 12, 88);

  ctx.strokeStyle = '#86efac';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(4, 4, width - 8, totalHeight - 8);
  ctx.setLineDash([]);

  const drawDashLine = (yPos) => {
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(pad, yPos);
    ctx.lineTo(width - pad, yPos);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  let y = 28;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = 'bold 15px "Courier New", monospace';
  ctx.fillText('MARKETHUB RECEIPT', width / 2, y);
  y += 16;
  ctx.font = '10px "Courier New", monospace';
  ctx.fillStyle = '#dcfce7';
  ctx.fillText('Official Store Delivery Waybill', width / 2, y);
  y += 14;
  ctx.fillStyle = '#fde047';
  ctx.font = 'bold 11px "Courier New", monospace';
  ctx.fillText(`ORDER #${orderCode}`, width / 2, y);
  y += 13;
  ctx.fillStyle = '#ffffff';
  ctx.font = '10px "Courier New", monospace';
  ctx.fillText(new Date(o.created_at).toLocaleString(), width / 2, y);
  y += 20;

  y += 10;

  ctx.fillStyle = '#0f3d22';
  ctx.textAlign = 'left';
  ctx.font = 'bold 11px "Courier New", monospace';
  ctx.fillText(`SHOP: ${String(o.shop_name || 'Verified Seller').slice(0, 32)}`, pad, y);
  y += 15;
  ctx.fillText(`BUYER: ${String(o.buyer_name || '').slice(0, 31)}`, pad, y);
  y += 14;
  ctx.font = '11px "Courier New", monospace';
  ctx.fillText(`PHONE: ${o.buyer_phone || 'N/A'}`, pad, y);
  y += 14;
  addrLines.forEach(line => {
    ctx.fillText(line, pad, y);
    y += 14;
  });
  y += 4;

  drawDashLine(y);
  y += 15;

  ctx.fillStyle = '#15803d';
  ctx.fillRect(pad - 4, y - 12, contentW + 8, 18);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 11px "Courier New", monospace';
  ctx.textAlign = 'left';
  ctx.fillText('ITEM / QTY', pad, y);
  ctx.textAlign = 'right';
  ctx.fillText('AMOUNT', width - pad, y);
  ctx.fillStyle = '#0f172a';
  y += 18;

  ctx.font = '11px "Courier New", monospace';
  itemRows.forEach(row => {
    row.titleLines.forEach((line, idx) => {
      ctx.textAlign = 'left';
      ctx.fillText(line, pad, y);
      if (idx === 0) {
        ctx.textAlign = 'right';
        ctx.fillText(row.amt, width - pad, y);
      }
      y += 14;
    });
    y += 4;
  });

  drawDashLine(y);
  y += 16;

  ctx.textAlign = 'left';
  ctx.fillText('Subtotal:', pad, y);
  ctx.textAlign = 'right';
  ctx.fillText(formatPeso(sub), width - pad, y);
  y += 15;

  ctx.textAlign = 'left';
  ctx.fillText('Delivery Fee:', pad, y);
  ctx.textAlign = 'right';
  ctx.fillText(formatPeso(ship), width - pad, y);
  y += 12;

  drawDashLine(y);
  y += 18;

  ctx.fillStyle = '#ea580c';
  ctx.font = 'bold 14px "Courier New", monospace';
  ctx.textAlign = 'left';
  ctx.fillText(`TOTAL (${o.payment_method || 'COD'}):`, pad, y);
  ctx.textAlign = 'right';
  ctx.fillText(formatPeso(o.total_amount), width - pad, y);
  ctx.fillStyle = '#0f172a';
  y += 18;

  ctx.font = '10px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#334155';
  ctx.fillText(`Payment: ${String(o.payment_status || 'pending').toUpperCase()} | Ref: ${o.payment_reference || 'COD'}`, width / 2, y);
  y += 18;
  ctx.fillText('Thank you for shopping at MarketHub!', width / 2, y);

  const link = document.createElement('a');
  link.download = `MarketHub-Receipt-${orderCode}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
  showToast('Store receipt image downloaded! Ready to insert in Word.');
}

Object.assign(window, {
  openAccountTab,
  filterBuyerOrdersByStage,
  handleMeNotifBannerAction,
  handleProfileAvatarUpload,
  saveUserProfile,
  selectAddressLabelPreset,
  saveAddressBookEntry,
  autoSelectAddressBookZone,
  editSavedAddress,
  resetAddressBookForm,
  setDefaultSavedAddress,
  deleteSavedAddress,
  changeUserPassword,
  loadAvailableVouchersWallet,
  copyVoucherCode,
  confirmBuyerOrderReceived,
  cancelBuyerOrder,
  deletePurchaseHistoryOrder,
  clearCompletedOrCancelledPurchaseHistory,
  openReviewModal,
  closeReviewModal,
  selectReviewStars,
  submitProductReview,
  openReceiptModal,
  downloadReceiptAsImage,
  closeReceiptModal
});
