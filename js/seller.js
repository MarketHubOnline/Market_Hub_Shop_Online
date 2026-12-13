// =========================================================
// SELLER APPLICATION, SELLER CENTRE (6 TABS), VOUCHERS & INCOME ANALYTICS
// =========================================================
import { supabaseClient, getSellerCommissionRate, CATEGORIES, state } from './config.js';
import {
  escapeHtml,
  formatPeso,
  getProductImages,
  uploadCompressedImageToBucket,
  deleteImagesFromBucket,
  parseProductVariantsFromDesc,
  buildDescriptionWithVariants,
  showToast
} from './utils.js';
import { restoreStockForOrder } from './orders.js';
import { openAuthModal, loadUserSession } from './auth.js';
import { createNotification } from './chat.js';
import { loadMarketplaceData } from './marketplace.js';

function getLocalDateKey(dateInput) {
  return new Date(dateInput).toLocaleDateString('en-CA');
}

function getLocalMonthKey(dateInput) {
  return getLocalDateKey(dateInput).slice(0, 7);
}

export function openSellerApplyModal() {
  if (!state.currentUser) return openAuthModal('signin');

  const banner = document.getElementById('seller-apply-status-banner');
  const form = document.getElementById('seller-apply-form');
  const submitBtn = document.getElementById('seller-apply-submit-btn');
  const rec = state.currentSellerRecord;

  if (banner) {
    banner.classList.add('hidden');
    banner.innerHTML = '';
  }
  if (form) form.classList.remove('hidden');
  if (submitBtn) submitBtn.textContent = 'Submit Seller Application';

  if (rec && banner) {
    if (rec.status === 'rejected') {
      banner.classList.remove('hidden');
      banner.style.background = '#fef2f2';
      banner.style.border = '1px solid #fecaca';
      banner.style.color = '#991b1b';
      banner.innerHTML = `
        <strong>❌ Your Previous Application Was Rejected</strong><br/>
        Your shop application for <strong>"${escapeHtml(rec.shop_name)}"</strong> was not approved by the admin. You may update your shop details below and submit a new application.
      `;
      const nameEl = document.getElementById('apply-shop-name');
      const phoneEl = document.getElementById('apply-shop-phone');
      const locEl = document.getElementById('apply-shop-location');
      const descEl = document.getElementById('apply-shop-desc');
      if (nameEl) nameEl.value = rec.shop_name || '';
      if (phoneEl) phoneEl.value = rec.phone || '';
      if (locEl) locEl.value = rec.location || '';
      if (descEl) descEl.value = rec.description || '';
      if (submitBtn) submitBtn.textContent = 'Re-submit Seller Application';
    } else if (rec.status === 'suspended') {
      banner.classList.remove('hidden');
      banner.style.background = '#fffbeb';
      banner.style.border = '1px solid #fde68a';
      banner.style.color = '#92400e';
      banner.innerHTML = `
        <strong>⏸ Shop Account Suspended</strong><br/>
        Your shop <strong>"${escapeHtml(rec.shop_name)}"</strong> is currently suspended due to unpaid admission/fees. All your products are hidden from buyers. Please contact the Admin to settle and reactivate your store.
      `;
      if (form) form.classList.add('hidden');
    } else if (rec.status === 'pending') {
      banner.classList.remove('hidden');
      banner.style.background = '#f0fdf4';
      banner.style.border = '1px solid #bbf7d0';
      banner.style.color = '#166534';
      banner.innerHTML = `
        <strong>⏳ Application Under Review</strong><br/>
        Your application for <strong>"${escapeHtml(rec.shop_name)}"</strong> is currently awaiting admin approval.
      `;
      const nameEl = document.getElementById('apply-shop-name');
      const phoneEl = document.getElementById('apply-shop-phone');
      const locEl = document.getElementById('apply-shop-location');
      const descEl = document.getElementById('apply-shop-desc');
      if (nameEl) nameEl.value = rec.shop_name || '';
      if (phoneEl) phoneEl.value = rec.phone || '';
      if (locEl) locEl.value = rec.location || '';
      if (descEl) descEl.value = rec.description || '';
      if (submitBtn) submitBtn.textContent = 'Update Pending Application';
    }
  }

  document.getElementById('seller-apply-modal')?.classList.remove('hidden');
}

export function closeSellerApplyModal() {
  document.getElementById('seller-apply-modal')?.classList.add('hidden');
}

export async function submitSellerApplication(e) {
  e.preventDefault();
  if (!supabaseClient || !state.currentUser) return;

  const payload = {
    user_id: state.currentUser.id,
    shop_name: document.getElementById('apply-shop-name')?.value.trim() || '',
    phone: document.getElementById('apply-shop-phone')?.value.trim() || '',
    location: document.getElementById('apply-shop-location')?.value.trim() || '',
    description: document.getElementById('apply-shop-desc')?.value.trim() || '',
    status: 'pending'
  };

  const { error } = await supabaseClient.from('sellers').upsert(payload, { onConflict: 'user_id' });
  if (error) return showToast(error.message, 'error');

  closeSellerApplyModal();
  showToast('Seller application submitted! Awaiting admin approval.');
  await loadUserSession();
}

export function switchSellerTab(tab) {
  ['home', 'my-products', 'products', 'vouchers', 'income', 'shipping'].forEach(t => {
    document.getElementById(`seller-tab-${t}`)?.classList.toggle('hidden', t !== tab);
    document.getElementById(`seller-nav-${t}`)?.classList.toggle('active', t === tab);
  });
  if (tab === 'my-products') renderSellerProductsTable();
  if (tab === 'vouchers') loadSellerVouchers();
  if (tab === 'income') renderSellerIncomeAnalytics();
}

async function checkSellerDailyReminders(activeVoucherCount) {
  if (!supabaseClient || !state.currentUser) return;
  const todayKey = getLocalDateKey(new Date());

  // 1. Reminder if seller has 0 active vouchers
  if (activeVoucherCount === 0) {
    const vKey = `markethub_rem_voucher_${state.currentUser.id}_${todayKey}`;
    if (!localStorage.getItem(vKey)) {
      localStorage.setItem(vKey, '1');
      await createNotification(
        state.currentUser.id,
        '💡 Shop Promo Reminder',
        'Wala ka pang active Shop Voucher! Mag-add ng Discount or Free Shipping voucher sa Seller Centre -> Shop Vouchers para mas dumami ang orders.'
      );
    }
  }

  // 2. Reminder if seller still has pending orders to process
  const pendingCount = (state.sellerOrders || []).filter(o => o.status === 'pending').length;
  if (pendingCount > 0) {
    const pKey = `markethub_rem_pending_${state.currentUser.id}_${todayKey}`;
    if (!localStorage.getItem(pKey)) {
      localStorage.setItem(pKey, '1');
      await createNotification(
        state.currentUser.id,
        '⏳ Pending Orders Reminder',
        `May ${pendingCount} pending order${pendingCount > 1 ? 's' : ''} ka pa na naghihintay ng confirmation sa Seller Centre.`
      );
    }
  }
}

export async function loadSellerDashboard() {
  if (!supabaseClient || !state.currentUser) return;

  const [{ data: sRec }, { data: sOrders }] = await Promise.all([
    supabaseClient.from('sellers').select('*').eq('user_id', state.currentUser.id).maybeSingle(),
    supabaseClient.from('orders').select('*').eq('seller_id', state.currentUser.id).order('created_at', { ascending: false })
  ]);

  state.currentSellerRecord = sRec || state.currentSellerRecord;
  state.sellerOrders = sOrders || [];

  if (state.currentSellerRecord) {
    const subEl = document.getElementById('seller-shop-subtitle');
    if (subEl) {
      subEl.textContent = `${state.currentSellerRecord.shop_name} • ${state.currentSellerRecord.location || ''}`;
    }
    const shipNameEl = document.getElementById('ship-shop-name');
    const shipPhoneEl = document.getElementById('ship-shop-phone');
    const shipLocEl = document.getElementById('ship-shop-location');
    const descEl = document.getElementById('ship-shop-desc');
    const defFeeEl = document.getElementById('ship-default-fee');
    const qrAccEl = document.getElementById('ship-qr-account');

    if (shipNameEl) shipNameEl.value = state.currentSellerRecord.shop_name || '';
    if (shipPhoneEl) shipPhoneEl.value = state.currentSellerRecord.phone || '';
    if (shipLocEl) shipLocEl.value = state.currentSellerRecord.location || '';
    if (descEl) descEl.value = state.currentSellerRecord.description || '';
    if (defFeeEl) defFeeEl.value = Number(state.currentSellerRecord.default_shipping_fee || 0);
    if (qrAccEl) qrAccEl.value = state.currentSellerRecord.qr_account_info || '';

    const rawBrgyRates = Array.isArray(state.currentSellerRecord.barangay_rates) ? state.currentSellerRecord.barangay_rates : [];
    const weightCfg = rawBrgyRates.find(r => r?.is_weight_config === true);
    const wtLimitEl = document.getElementById('ship-weight-limit');
    const wtExtraEl = document.getElementById('ship-extra-kg-fee');
    if (wtLimitEl) wtLimitEl.value = Number(weightCfg?.weight_limit_kg ?? 5);
    if (wtExtraEl) wtExtraEl.value = Number(weightCfg?.extra_fee_per_kg ?? 10);
    state.tempBarangayRules = rawBrgyRates.filter(r => !r?.is_weight_config);
    state.tempSellerQrUrl = state.currentSellerRecord.qr_image_url || '';
    state.tempShopLogoUrl = state.currentSellerRecord.shop_logo || '';
    renderBarangayRules();
    renderSellerQrPreview();
    refreshShopLogoPreview();
  }

  const myProds = state.allProducts.filter(p => p.seller_id === state.currentUser.id);
  const kpiPending = document.getElementById('seller-kpi-pending');
  const kpiActive = document.getElementById('seller-kpi-active');
  const kpiDelivered = document.getElementById('seller-kpi-delivered');
  const kpiListings = document.getElementById('seller-kpi-listings');

  if (kpiPending) kpiPending.textContent = state.sellerOrders.filter(o => o.status === 'pending').length;
  if (kpiActive) kpiActive.textContent = state.sellerOrders.filter(o => ['confirmed', 'shipped', 'out_for_delivery'].includes(o.status)).length;
  if (kpiDelivered) kpiDelivered.textContent = state.sellerOrders.filter(o => o.status === 'delivered').length;
  if (kpiListings) kpiListings.textContent = myProds.length;

  renderSellerOrders();
  renderSellerProductsTable();
  renderSellerIncomeAnalytics();
  const activeVoucherCount = await loadSellerVouchers();
  await checkSellerDailyReminders(activeVoucherCount);
}

let showHiddenSellerOrders = false;

export function toggleShowHiddenSellerOrders() {
  showHiddenSellerOrders = !showHiddenSellerOrders;
  renderSellerOrders();
}

export function renderSellerOrders() {
  const filter = document.getElementById('seller-order-status-filter')?.value || 'all';
  const list = document.getElementById('seller-orders-list');
  if (!list) return;

  const hiddenOrders = state.sellerOrders.filter(o => o.hidden_for_seller === true);
  const activeVisibleOrders = state.sellerOrders.filter(o => !o.hidden_for_seller);
  const pool = showHiddenSellerOrders ? hiddenOrders : activeVisibleOrders;
  const filtered = filter === 'all' ? pool : pool.filter(o => o.status === filter);
  const hideableCount = activeVisibleOrders.filter(o => ['delivered', 'cancelled'].includes(o.status)).length;
  const hiddenCount = hiddenOrders.length;

  const toolbarHtml = `
    <div class="row-between" style="margin-bottom:0.75rem;padding:0.6rem 0.85rem;background:${showHiddenSellerOrders ? '#fffbeb' : '#f8fafc'};border:1px solid ${showHiddenSellerOrders ? '#fde68a' : 'var(--border)'};border-radius:8px;gap:0.5rem;flex-wrap:wrap;">
      <span style="font-size:0.78rem;color:var(--text-secondary);">
        ${showHiddenSellerOrders
          ? `<strong>Hidden Orders (${hiddenCount}):</strong> These are your hidden Delivered/Cancelled orders. Click <strong>👁️ Unhide</strong> to restore them to your active list.`
          : `<strong>Order List:</strong> Hide completed <strong>Delivered</strong> or <strong>Cancelled</strong> orders to keep only ongoing orders visible (still counted in Income &amp; Profit).`}
      </span>
      <div style="display:flex;gap:0.4rem;flex-wrap:wrap;align-items:center;">
        ${!showHiddenSellerOrders ? `
          <button
            type="button"
            class="secondary sm"
            ${hideableCount === 0 ? 'disabled style="opacity:0.5;cursor:not-allowed;"' : ''}
            onclick="hideAllCompletedSellerOrders()"
          >
            🙈 Hide Delivered/Cancelled (${hideableCount})
          </button>
        ` : ''}
        <button
          type="button"
          class="${showHiddenSellerOrders ? 'shop-cta sm' : 'secondary sm'}"
          ${!showHiddenSellerOrders && hiddenCount === 0 ? 'disabled style="opacity:0.5;cursor:not-allowed;"' : ''}
          onclick="toggleShowHiddenSellerOrders()"
        >
          ${showHiddenSellerOrders ? '← Back to Active Orders' : `👁️ View Hidden (${hiddenCount})`}
        </button>
        ${showHiddenSellerOrders && hiddenCount > 0 ? `
          <button type="button" class="success-btn sm" onclick="unhideAllSellerOrders()">
            ♻️ Unhide All (${hiddenCount})
          </button>
        ` : ''}
      </div>
    </div>
  `;

  if (!filtered.length) {
    list.innerHTML = toolbarHtml + `<div class="empty-state">No ongoing or matching customer orders found.</div>`;
    return;
  }

  const ordersHtml = filtered.map(o => {
    const items = Array.isArray(o.items) ? o.items : [];
    const shipFee = Number(o.shipping_fee || 0);
    const prodSub = Number(o.subtotal_amount ?? Math.max(0, Number(o.total_amount || 0) - shipFee));
    const comm = Number(o.admin_commission ?? (prodSub * getSellerCommissionRate(o.seller_id || state.currentUser?.id)));
    const netOrder = Number(o.seller_net_earnings ?? (Number(o.total_amount || 0) - comm));
    const canHide = ['delivered', 'cancelled'].includes(o.status);

    return `
      <div style="border:1px solid var(--border);border-radius:8px;padding:0.9rem;margin-bottom:0.75rem;background:#fafdfb;">
        <div class="row-between">
          <div>
            <strong>Order #${escapeHtml(String(o.id).slice(0, 8).toUpperCase())}</strong>
            <span class="badge status-${escapeHtml(o.status)}" style="margin-left:0.35rem;">${escapeHtml(String(o.status).replace(/_/g, ' '))}</span>
            <div style="font-size:0.8rem;color:var(--text-secondary);margin-top:0.2rem;">
              Buyer: <strong>${escapeHtml(o.buyer_name)}</strong> (${escapeHtml(o.buyer_phone)})
            </div>
            <div style="font-size:0.78rem;color:var(--muted);">📍 ${escapeHtml(o.delivery_address)}</div>
          </div>
          <div style="text-align:right;">
            <div style="font-weight:800;font-size:1rem;color:var(--primary-dark);">Total: ${formatPeso(o.total_amount)}</div>
            <div style="font-size:0.74rem;color:var(--green);font-weight:700;">Net After Admin Fee: ${formatPeso(netOrder)}</div>
            <div style="font-size:0.72rem;color:var(--muted);">
              ${escapeHtml(o.payment_method)} • Ref: <strong>${escapeHtml(o.payment_reference || 'N/A')}</strong> (${escapeHtml(o.payment_status || 'unpaid')})
            </div>
          </div>
        </div>

        <div style="margin:0.55rem 0;padding:0.45rem 0.65rem;background:#fff;border-radius:6px;border:1px solid var(--border);font-size:0.81rem;">
          ${items.map(i => `<div>• ${escapeHtml(i.title)} × <strong>${i.qty}</strong> — ${formatPeso(Number(i.price) * Number(i.qty))}</div>`).join('')}
        </div>

        <div style="margin:0.5rem 0;padding:0.5rem 0.7rem;background:${o.delivery_mode === 'platform_rider' ? '#f0fdf4' : '#f8fafc'};border:1px solid ${o.delivery_mode === 'platform_rider' ? '#86efac' : 'var(--border)'};border-radius:6px;font-size:0.78rem;display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
          <div>
            ${o.delivery_mode === 'platform_rider'
              ? (o.rider_id
                ? `🛵 <strong>MarketHub Rider:</strong> ${escapeHtml(o.rider_name || 'Assigned Rider')} ${o.rider_phone ? `(${escapeHtml(o.rider_phone)})` : ''} <span class="badge status-${o.pickup_status === 'delivered' ? 'delivered' : 'confirmed'}" style="margin-left:0.3rem;">${escapeHtml(String(o.pickup_status || 'assigned').replace(/_/g, ' '))}</span>`
                : `⏳ <strong>Waiting for MarketHub Pickup Rider</strong> <span style="color:var(--muted);">(Visible in Rider App)</span>`)
              : (o.rider_name
                ? `🏠 <strong>Own Rider:</strong> ${escapeHtml(o.rider_name)} ${o.rider_phone ? `(${escapeHtml(o.rider_phone)})` : ''}`
                : `🏠 <strong>Delivery Mode:</strong> Own Rider / Self-Deliver`)}
          </div>
          ${!['delivered', 'cancelled'].includes(o.status) ? `
            <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
              ${o.delivery_mode === 'platform_rider'
                ? (!o.rider_id
                  ? `<button type="button" class="secondary sm" onclick="cancelPlatformPickupRequest('${escapeHtml(o.id)}')">Switch to Own Rider</button>`
                  : '')
                : `<button type="button" class="shop-cta sm" onclick="requestPlatformPickupRider('${escapeHtml(o.id)}')">🛵 Request Pickup Rider</button>
                   <button type="button" class="secondary sm" onclick="assignOwnRiderForOrder('${escapeHtml(o.id)}')">✏️ Set Own Rider</button>`}
            </div>
          ` : (o.proof_of_delivery_url
            ? `<button type="button" class="secondary sm" onclick="openQrZoom('Proof of Delivery', '${escapeHtml(o.proof_of_delivery_url)}')">📸 Proof of Delivery</button>`
            : '')}
        </div>

        <div class="row-between" style="margin-top:0.6rem;">
          <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
            ${o.payment_method === 'QR' && o.payment_status !== 'verified'
              ? `<button class="success-btn sm" onclick="verifyQrPayment('${escapeHtml(o.id)}')">✓ Verify QR Payment</button>`
              : ''}
            <button class="secondary sm" onclick="openReceiptModal('${escapeHtml(o.id)}', 'seller')">🧾 Delivery Receipt</button>
            <button class="secondary sm" data-chat-buyer-id="${escapeHtml(o.buyer_id || '')}" data-chat-buyer-name="${escapeHtml(o.buyer_name || 'Buyer')}" onclick="openDirectChat(this.dataset.chatBuyerId, this.dataset.chatBuyerName)">💬 Chat Buyer</button>
            ${o.hidden_for_seller
              ? `<button class="success-btn sm" onclick="unhideSellerOrderHistory('${escapeHtml(o.id)}')">👁️ Unhide</button>`
              : (canHide
                ? `<button class="secondary sm" onclick="hideSellerOrderHistory('${escapeHtml(o.id)}')">🙈 Hide</button>`
                : '')}
          </div>
          <div style="display:flex;gap:0.4rem;align-items:center;">
            ${['delivered', 'cancelled'].includes(o.status)
              ? `<span class="badge status-${escapeHtml(o.status)}" style="padding:0.35rem 0.65rem;">🔒 ${o.status === 'delivered' ? 'Delivered (Final)' : 'Cancelled (Final)'}</span>`
              : `<select onchange="updateSellerOrderStatus('${escapeHtml(o.id)}', this.value)" style="width:auto;padding:0.32rem 0.55rem;font-size:0.78rem;">
                  <option value="pending" ${o.status === 'pending' ? 'selected' : ''}>Pending</option>
                  <option value="confirmed" ${o.status === 'confirmed' ? 'selected' : ''}>Confirmed</option>
                  <option value="shipped" ${o.status === 'shipped' ? 'selected' : ''}>Shipped</option>
                  <option value="out_for_delivery" ${o.status === 'out_for_delivery' ? 'selected' : ''}>Out for Delivery</option>
                  <option value="delivered" ${o.status === 'delivered' ? 'selected' : ''}>Delivered</option>
                  ${!(o.delivery_mode === 'platform_rider' && ['picked_up', 'delivered'].includes(o.pickup_status))
                    ? `<option value="cancelled" ${o.status === 'cancelled' ? 'selected' : ''}>Cancelled</option>`
                    : ''}
                </select>`}
          </div>
        </div>
      </div>
    `;
  }).join('');

  list.innerHTML = toolbarHtml + ordersHtml;
}

export async function hideSellerOrderHistory(orderId) {
  if (!supabaseClient || !state.currentUser || !orderId) return;
  const { error } = await supabaseClient
    .from('orders')
    .update({ hidden_for_seller: true })
    .eq('id', orderId)
    .eq('seller_id', state.currentUser.id)
    .in('status', ['delivered', 'cancelled']);

  if (error) return showToast(error.message || 'Failed to hide order.', 'error');

  const target = state.sellerOrders.find(o => String(o.id) === String(orderId));
  if (target) target.hidden_for_seller = true;
  renderSellerOrders();
  showToast('Order hidden from list (still saved in Income & Profit).');
}

export async function unhideSellerOrderHistory(orderId) {
  if (!supabaseClient || !state.currentUser || !orderId) return;
  const { error } = await supabaseClient
    .from('orders')
    .update({ hidden_for_seller: false })
    .eq('id', orderId)
    .eq('seller_id', state.currentUser.id);

  if (error) return showToast(error.message || 'Failed to unhide order.', 'error');

  const target = state.sellerOrders.find(o => String(o.id) === String(orderId));
  if (target) target.hidden_for_seller = false;
  if (!state.sellerOrders.some(o => o.hidden_for_seller === true)) {
    showHiddenSellerOrders = false;
  }
  renderSellerOrders();
  showToast('Order restored to your active list!');
}

export async function unhideAllSellerOrders() {
  if (!supabaseClient || !state.currentUser) return;
  const hidden = state.sellerOrders.filter(o => o.hidden_for_seller === true);
  if (!hidden.length) return showToast('No hidden orders to restore.', 'warning');

  const { error } = await supabaseClient
    .from('orders')
    .update({ hidden_for_seller: false })
    .eq('seller_id', state.currentUser.id)
    .eq('hidden_for_seller', true);

  if (error) return showToast(error.message || 'Failed to unhide orders.', 'error');

  state.sellerOrders.forEach(o => { o.hidden_for_seller = false; });
  showHiddenSellerOrders = false;
  renderSellerOrders();
  showToast('All hidden orders restored!');
}

export async function hideAllCompletedSellerOrders() {
  if (!supabaseClient || !state.currentUser) return;
  const hideable = state.sellerOrders.filter(o => !o.hidden_for_seller && ['delivered', 'cancelled'].includes(o.status));
  if (!hideable.length) return showToast('No Delivered or Cancelled orders to hide.', 'warning');

  const { error } = await supabaseClient
    .from('orders')
    .update({ hidden_for_seller: true })
    .eq('seller_id', state.currentUser.id)
    .in('status', ['delivered', 'cancelled']);

  if (error) return showToast(error.message || 'Failed to hide orders.', 'error');

  state.sellerOrders.forEach(o => {
    if (['delivered', 'cancelled'].includes(o.status)) o.hidden_for_seller = true;
  });
  renderSellerOrders();
  showToast('All Delivered & Cancelled orders hidden from list!');
}

export async function verifyQrPayment(orderId) {
  const existingOrder = state.sellerOrders.find(o => String(o.id) === String(orderId));
  const { error } = await supabaseClient.from('orders').update({ payment_status: 'verified' }).eq('id', orderId);
  if (error) return showToast(error.message, 'error');

  if (existingOrder?.buyer_id) {
    const orderCode = String(orderId).slice(0, 8).toUpperCase();
    await createNotification(
      existingOrder.buyer_id,
      '💳 QR Payment Verified',
      `Your QR payment for Order #${orderCode} at ${existingOrder.shop_name || 'the shop'} has been verified!`
    );
  }

  showToast('QR Payment verified!');
  await loadSellerDashboard();
}

export async function updateSellerOrderStatus(orderId, newStatus) {
  const existingOrder = state.sellerOrders.find(o => String(o.id) === String(orderId));
  const prevStatus = existingOrder?.status;

  if (prevStatus === 'delivered' || prevStatus === 'cancelled') {
    showToast(`Order is already ${prevStatus} and locked. It cannot be changed.`, 'error');
    renderSellerOrders();
    return;
  }

  if (
    existingOrder?.delivery_mode === 'platform_rider' &&
    ['picked_up', 'delivered'].includes(existingOrder?.pickup_status) &&
    newStatus === 'cancelled'
  ) {
    showToast('Cannot cancel an order already picked up by a MarketHub Rider.', 'error');
    renderSellerOrders();
    return;
  }

  const updates = { status: newStatus };
  if (newStatus === 'delivered') updates.payment_status = 'paid';
  const { error } = await supabaseClient.from('orders').update(updates).eq('id', orderId);
  if (error) return showToast(error.message, 'error');

  if (existingOrder?.buyer_id) {
    const orderCode = String(orderId).slice(0, 8).toUpperCase();
    if (newStatus === 'confirmed') {
      await createNotification(
        existingOrder.buyer_id,
        '✅ Order Confirmed by Seller',
        `Your order #${orderCode} from ${existingOrder.shop_name || 'the seller'} has been confirmed and is being prepared.`
      );
    } else if (newStatus === 'out_for_delivery') {
      await createNotification(
        existingOrder.buyer_id,
        '🛵 Parcel Out for Delivery!',
        `Your order #${orderCode} from ${existingOrder.shop_name || 'the seller'} is now out for delivery. Please get ready to receive your item.`
      );
    } else if (newStatus === 'shipped') {
      await createNotification(
        existingOrder.buyer_id,
        '📦 Order Shipped',
        `Your order #${orderCode} has been shipped by ${existingOrder.shop_name || 'the seller'}.`
      );
    } else if (newStatus === 'delivered') {
      await createNotification(
        existingOrder.buyer_id,
        '⭐ Order Delivered — Rate Your Item',
        `Your order #${orderCode} has been delivered! Tap My Purchases -> To Rate to leave a review.`
      );
    } else if (newStatus === 'cancelled') {
      await createNotification(
        existingOrder.buyer_id,
        '❌ Order Cancelled by Seller',
        `Your order #${orderCode} from ${existingOrder.shop_name || 'the seller'} was marked as Cancelled.`
      );
    }
  }

  if (newStatus === 'cancelled' && prevStatus !== 'cancelled' && existingOrder) {
    await restoreStockForOrder(existingOrder);
    await loadMarketplaceData();
  }

  showToast(`Order marked as ${newStatus.replace(/_/g, ' ')}.`);
  await loadSellerDashboard();
}

// =========================================================
// SELLER SHOP VOUCHER GENERATOR (DISCOUNT & FREE SHIPPING)
// =========================================================
export function toggleVoucherValueInput() {
  const type = document.getElementById('voucher-type-select')?.value;
  const valInput = document.getElementById('voucher-value-input');
  const label = document.getElementById('voucher-value-label');
  if (!valInput || !label) return;

  if (type === 'free_shipping') {
    label.textContent = 'Max Shipping Cap (₱) — 0 = 100% Free Shipping';
    valInput.value = 0;
    valInput.placeholder = '0 = Full Free Shipping';
  } else if (type === 'percent') {
    label.textContent = 'Percentage Discount (% OFF) *';
    valInput.value = '';
    valInput.placeholder = 'e.g. 10';
  } else {
    label.textContent = 'Fixed Discount Amount (₱ OFF) *';
    valInput.value = '';
    valInput.placeholder = 'e.g. 50';
  }
}

export function generateRandomVoucherCode() {
  const prefix = (state.currentSellerRecord?.shop_name || 'SHOP')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 5) || 'SAVE';
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  const input = document.getElementById('voucher-code-input');
  if (input) input.value = `${prefix}${rand}`;
}

export async function loadSellerVouchers() {
  const tbody = document.getElementById('seller-vouchers-tbody');
  if (!supabaseClient || !state.currentUser) return 0;

  const { data, error } = await supabaseClient
    .from('vouchers')
    .select('*')
    .eq('seller_id', state.currentUser.id)
    .order('created_at', { ascending: false });

  if (error) {
    if (tbody) tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--muted);">Run the SQL setup first to enable vouchers.</td></tr>`;
    return 0;
  }

  const list = data || [];
  const activeCount = list.filter(v => v.is_active && (!v.expires_at || new Date(v.expires_at) >= new Date())).length;

  if (!tbody) return activeCount;

  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:1.25rem;">No shop vouchers created yet. Create a Discount or Free Shipping voucher above!</td></tr>`;
    return activeCount;
  }

  tbody.innerHTML = list.map(v => {
    let discLabel = '';
    let badgeClass = 'seller';
    if (v.discount_type === 'free_shipping') {
      badgeClass = 'ship-free';
      discLabel = Number(v.discount_value || 0) > 0
        ? `🚚 Free Ship (up to ${formatPeso(v.discount_value)})`
        : '🚚 100% FREE SHIPPING';
    } else if (v.discount_type === 'percent') {
      discLabel = `${Number(v.discount_value)}% OFF`;
    } else {
      discLabel = `${formatPeso(v.discount_value)} OFF`;
    }

    const isExpired = v.expires_at ? new Date(v.expires_at) < new Date() : false;
    const expiryText = v.expires_at
      ? `${new Date(v.expires_at).toLocaleDateString()}${isExpired ? ' <span class="badge" style="background:#fee2e2;color:#991b1b;">Expired</span>' : ''}`
      : 'No Expiry';

    return `
      <tr>
        <td><strong style="color:var(--primary-deep);letter-spacing:0.04em;">${escapeHtml(v.code)}</strong></td>
        <td><span class="badge ${badgeClass}">${discLabel}</span></td>
        <td>${formatPeso(v.min_spend)}</td>
        <td><strong>${v.used_count || 0}</strong> / ${v.usage_limit}</td>
        <td>${expiryText}</td>
        <td>
          <div style="display:flex;gap:0.35rem;">
            <button type="button" class="sm ${v.is_active ? 'success-btn' : 'secondary'}" onclick="toggleSellerVoucher('${escapeHtml(v.id)}', ${!v.is_active})">
              ${v.is_active ? 'Active' : 'Paused'}
            </button>
            <button type="button" class="danger-outline sm" onclick="deleteSellerVoucher('${escapeHtml(v.id)}')">Delete</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  return activeCount;
}

export async function createSellerVoucher(e) {
  e.preventDefault();
  if (!supabaseClient || !state.currentUser) return;

  const code = document.getElementById('voucher-code-input')?.value.trim().toUpperCase().replace(/\s+/g, '') || '';
  const discountType = document.getElementById('voucher-type-select')?.value || 'fixed';
  const discountValue = Number(document.getElementById('voucher-value-input')?.value || 0);
  const minSpend = Number(document.getElementById('voucher-min-spend')?.value || 0);
  const usageLimit = parseInt(document.getElementById('voucher-usage-limit')?.value, 10) || 50;
  const expiryDate = document.getElementById('voucher-expiry-date')?.value || '';

  if (!code) return showToast('Enter a valid voucher code.', 'warning');
  if (discountType !== 'free_shipping' && discountValue <= 0) {
    return showToast('Enter a valid discount amount.', 'warning');
  }
  if (discountType === 'percent' && discountValue > 90) {
    return showToast('Percentage discount cannot exceed 90%.', 'warning');
  }

  const shopName = state.currentSellerRecord?.shop_name || 'Verified Shop';
  const payload = {
    seller_id: state.currentUser.id,
    shop_name: shopName,
    code,
    discount_type: discountType,
    discount_value: discountValue,
    min_spend: minSpend,
    usage_limit: usageLimit,
    expires_at: expiryDate ? new Date(`${expiryDate}T23:59:59`).toISOString() : null,
    is_active: true
  };

  const { error } = await supabaseClient.from('vouchers').insert(payload);
  if (error) return showToast(error.message.includes('duplicate') ? 'Voucher code already exists. Generate another code.' : error.message, 'error');

  // Notify recent buyers of this shop about the new voucher promo
  const offerLabel = discountType === 'free_shipping'
    ? (discountValue > 0 ? `Free Shipping up to ${formatPeso(discountValue)}` : '100% Free Shipping')
    : (discountType === 'percent' ? `${discountValue}% OFF` : `${formatPeso(discountValue)} OFF`);

  const pastBuyerIds = [...new Set((state.sellerOrders || []).map(o => o.buyer_id).filter(Boolean))].slice(0, 50);
  for (const buyerId of pastBuyerIds) {
    if (buyerId === state.currentUser.id) continue;
    await createNotification(
      buyerId,
      `🎟️ New Voucher from ${shopName}!`,
      `Use code ${code} (${offerLabel}${minSpend > 0 ? `, min. spend ${formatPeso(minSpend)}` : ''}) at ${shopName} checkout!`
    );
  }

  e.target.reset();
  toggleVoucherValueInput();
  showToast(`Shop voucher "${code}" published!`);
  await loadSellerVouchers();
}

export async function toggleSellerVoucher(id, nextState) {
  const { error } = await supabaseClient.from('vouchers').update({ is_active: nextState }).eq('id', id);
  if (error) return showToast(error.message, 'error');
  showToast(nextState ? 'Voucher activated!' : 'Voucher paused.');
  await loadSellerVouchers();
}

export async function deleteSellerVoucher(id) {
  if (!confirm('Delete this shop voucher permanently?')) return;
  const { error } = await supabaseClient.from('vouchers').delete().eq('id', id);
  if (error) return showToast(error.message, 'error');
  showToast('Voucher deleted.');
  await loadSellerVouchers();
}

// =========================================================
// INCOME MONITORING: CAPITAL + NET PROFIT (LESS ADMIN FEE),
// SEPARATE RIDER SHIPPING, & DAILY TO MONTHLY PRODUCT SALES
// =========================================================
let incomeGroupMode = 'daily';

export function handleIncomePeriodChange() {
  const period = document.getElementById('income-period-filter')?.value || 'all';
  const dateInput = document.getElementById('income-custom-date');
  const monthInput = document.getElementById('income-custom-month');

  dateInput?.classList.toggle('hidden', period !== 'custom');
  monthInput?.classList.toggle('hidden', period !== 'custom');

  if (period === 'custom') {
    if (dateInput && !dateInput.value) {
      dateInput.value = getLocalDateKey(new Date());
    }
  }
  renderSellerIncomeAnalytics();
}

export function setIncomeGroupMode(mode) {
  incomeGroupMode = mode;
  const btnDaily = document.getElementById('btn-group-daily');
  const btnMonthly = document.getElementById('btn-group-monthly');
  if (btnDaily && btnMonthly) {
    btnDaily.className = mode === 'daily' ? 'shop-cta sm' : 'secondary sm';
    btnMonthly.className = mode === 'monthly' ? 'shop-cta sm' : 'secondary sm';
  }
  renderSellerIncomeAnalytics();
}

function filterOrdersBySelectedPeriod(orders) {
  const period = document.getElementById('income-period-filter')?.value || 'all';
  const now = new Date();
  const todayStr = getLocalDateKey(now);
  const currentMonthStr = todayStr.slice(0, 7);

  if (period === 'today') {
    return orders.filter(o => getLocalDateKey(o.created_at) === todayStr);
  }
  if (period === '7days') {
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    return orders.filter(o => new Date(o.created_at) >= sevenDaysAgo);
  }
  if (period === 'month') {
    return orders.filter(o => getLocalDateKey(o.created_at).startsWith(currentMonthStr));
  }
  if (period === 'custom') {
    const customDate = document.getElementById('income-custom-date')?.value;
    const customMonth = document.getElementById('income-custom-month')?.value;
    return orders.filter(o => {
      const dStr = getLocalDateKey(o.created_at);
      if (customDate) return dStr === customDate;
      if (customMonth) return dStr.startsWith(customMonth);
      return true;
    });
  }
  return orders;
}

export function renderSellerIncomeAnalytics() {
  const nonCancelledOrders = state.sellerOrders.filter(o => o.status !== 'cancelled');
  const activeOrders = filterOrdersBySelectedPeriod(nonCancelledOrders);
  const myProds = state.allProducts.filter(p => p.seller_id === state.currentUser?.id);

  const prodCatalogMap = new Map();
  myProds.forEach(p => prodCatalogMap.set(String(p.id), p));

  const getProdReviewStats = (prodId) => {
    const revs = (state.allReviews || []).filter(r => String(r.product_id) === String(prodId));
    const ratingCount = revs.length;
    const ratingAvg = ratingCount
      ? revs.reduce((sum, r) => sum + Number(r.rating || 5), 0) / ratingCount
      : 0;
    return { ratingAvg, ratingCount };
  };

  const productPerfMap = new Map();
  myProds.forEach(p => {
    const revStats = getProdReviewStats(p.id);
    productPerfMap.set(String(p.id), {
      id: String(p.id),
      title: p.title || 'Unnamed Product',
      ratingAvg: revStats.ratingAvg,
      ratingCount: revStats.ratingCount,
      unitsSold: 0,
      productSales: 0,
      totalCapital: 0,
      adminFee: 0,
      netProfit: 0,
      sellerPayout: 0
    });
  });

  const periodSummaryMap = new Map();

  let totalProductSales = 0;
  let totalCapitalCost = 0;
  let totalRiderShipping = 0;
  let totalAdminFee = 0;
  let totalNetProfit = 0;
  let totalSellerPayout = 0;

  let deliveredPayout = 0;
  let deliveredNetProfit = 0;
  let pendingPayout = 0;
  let pendingNetProfit = 0;

  const orderRowsHtml = activeOrders.map(o => {
    const items = Array.isArray(o.items) ? o.items : [];
    const riderShipFee = Number(o.shipping_fee || 0);
    const grossTotal = Number(o.total_amount || 0);
    const voucherDiscount = Number(o.discount_amount ?? o.voucher_discount ?? 0);
    const rawItemsSales = items.reduce((sum, item) => sum + (Number(item.price || 0) * Number(item.qty || 1)), 0);
    const prodSales = Number(o.subtotal_amount ?? Math.max(0, grossTotal - riderShipFee));
    const netProdSales = Math.max(0, prodSales - voucherDiscount);
    const defaultSellerRate = getSellerCommissionRate(state.currentUser?.id);
    const orderAdminFee = Number(o.admin_commission ?? (netProdSales * defaultSellerRate));
    const effectiveOrderRate = netProdSales > 0 ? (orderAdminFee / netProdSales) : defaultSellerRate;

    let orderCapital = 0;
    items.forEach(item => {
      const qty = Number(item.qty || 1);
      const itemPrice = Number(item.price || 0);
      const itemLineSales = itemPrice * qty;

      const catalogProd = prodCatalogMap.get(String(item.product_id || item.id));
      let matchedVariantCost;
      if (catalogProd?.description && item.variant_name) {
        const parsedVar = parseProductVariantsFromDesc(catalogProd.description);
        const foundVar = parsedVar.variants.find(v => String(v.name).trim() === String(item.variant_name).trim());
        if (foundVar && foundVar.cost_price !== undefined) {
          matchedVariantCost = Number(foundVar.cost_price);
        }
      }
      const unitCost = Number(item.cost_price ?? matchedVariantCost ?? catalogProd?.cost_price ?? 0);
      const itemLineCost = unitCost * qty;
      const shareRatio = rawItemsSales > 0 ? (itemLineSales / rawItemsSales) : (1 / Math.max(1, items.length));
      const effectiveItemSales = Math.max(0, itemLineSales - (voucherDiscount * shareRatio));
      const itemLineComm = effectiveItemSales * effectiveOrderRate;
      const itemLineNetProfit = effectiveItemSales - itemLineCost - itemLineComm;
      const itemLineSellerPayout = itemLineCost + itemLineNetProfit;

      orderCapital += itemLineCost;

      const key = String(item.product_id || item.id || item.title);
      if (!productPerfMap.has(key)) {
        const revStats = getProdReviewStats(key);
        productPerfMap.set(key, {
          id: key,
          title: item.title || 'Product',
          ratingAvg: revStats.ratingAvg,
          ratingCount: revStats.ratingCount,
          unitsSold: 0,
          productSales: 0,
          totalCapital: 0,
          adminFee: 0,
          netProfit: 0,
          sellerPayout: 0
        });
      }
      const perf = productPerfMap.get(key);
      perf.unitsSold += qty;
      perf.productSales += effectiveItemSales;
      perf.totalCapital += itemLineCost;
      perf.adminFee += itemLineComm;
      perf.netProfit += itemLineNetProfit;
      perf.sellerPayout += itemLineSellerPayout;
    });

    const orderNetProfit = netProdSales - orderCapital - orderAdminFee;
    const orderSellerPayout = netProdSales - orderAdminFee;

    totalProductSales += netProdSales;
    totalCapitalCost += orderCapital;
    totalRiderShipping += riderShipFee;
    totalAdminFee += orderAdminFee;
    totalNetProfit += orderNetProfit;
    totalSellerPayout += orderSellerPayout;

    if (o.status === 'delivered') {
      deliveredPayout += orderSellerPayout;
      deliveredNetProfit += orderNetProfit;
    } else {
      pendingPayout += orderSellerPayout;
      pendingNetProfit += orderNetProfit;
    }

    const dObj = new Date(o.created_at);
    const periodKey = incomeGroupMode === 'monthly'
      ? dObj.toLocaleDateString('en-US', { year: 'numeric', month: 'long' })
      : dObj.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    const sortStamp = incomeGroupMode === 'monthly'
      ? getLocalMonthKey(dObj)
      : getLocalDateKey(dObj);

    if (!periodSummaryMap.has(periodKey)) {
      periodSummaryMap.set(periodKey, {
        label: periodKey,
        sortStamp,
        orderCount: 0,
        capital: 0,
        netProfit: 0,
        adminFee: 0,
        sellerPayout: 0,
        riderShipping: 0,
        itemQtyMap: {}
      });
    }
    const bucket = periodSummaryMap.get(periodKey);
    bucket.orderCount += 1;
    bucket.capital += orderCapital;
    bucket.netProfit += orderNetProfit;
    bucket.adminFee += orderAdminFee;
    bucket.sellerPayout += orderSellerPayout;
    bucket.riderShipping += riderShipFee;
    items.forEach(it => {
      const t = it.title || 'Item';
      bucket.itemQtyMap[t] = (bucket.itemQtyMap[t] || 0) + Number(it.qty || 1);
    });

    return `
      <tr>
        <td><strong>#${escapeHtml(String(o.id).slice(0, 8).toUpperCase())}</strong></td>
        <td>${dObj.toLocaleDateString()}</td>
        <td><span class="badge status-${escapeHtml(o.status)}">${escapeHtml(o.status)}</span></td>
        <td>${formatPeso(netProdSales)}</td>
        <td style="color:#475569;">${formatPeso(orderCapital)}</td>
        <td style="color:var(--danger);">-${formatPeso(orderAdminFee)}</td>
        <td style="color:${orderNetProfit >= 0 ? 'var(--primary-dark)' : 'var(--danger)'};font-weight:700;">${formatPeso(orderNetProfit)}</td>
        <td style="background:#f0fdf4;color:var(--primary-deep);font-weight:800;">${formatPeso(orderSellerPayout)}</td>
        <td style="color:#0284c7;font-weight:600;">${formatPeso(riderShipFee)}</td>
      </tr>
    `;
  });

  const grossCollectedFromBuyers = totalProductSales + totalRiderShipping;

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setText('inc-kpi-seller-payout', formatPeso(totalSellerPayout));
  setText('inc-kpi-capital', formatPeso(totalCapitalCost));
  setText('inc-kpi-net-tubo', formatPeso(totalNetProfit));
  setText('inc-kpi-commission', '-' + formatPeso(totalAdminFee));
  setText('inc-kpi-shipping', formatPeso(totalRiderShipping));

  setText('ledger-product-sales', formatPeso(totalProductSales));
  setText('ledger-commission-deduct', '-' + formatPeso(totalAdminFee));
  setText('ledger-seller-payout', formatPeso(totalSellerPayout));
  setText('ledger-capital-cost', formatPeso(totalCapitalCost));
  setText('ledger-net-tubo', formatPeso(totalNetProfit));
  setText('ledger-shipping-sales', formatPeso(totalRiderShipping));
  setText('ledger-gross-total', formatPeso(grossCollectedFromBuyers));
  setText('ledger-delivered-payout', formatPeso(deliveredPayout));
  setText('ledger-delivered-net', formatPeso(deliveredNetProfit));
  setText('ledger-pending-payout', formatPeso(pendingPayout));
  setText('ledger-pending-net', formatPeso(pendingNetProfit));

  const ctx = document.getElementById('seller-income-pie-chart');
  if (ctx && window.Chart) {
    if (state.incomePieChartInstance) state.incomePieChartInstance.destroy();
    const safeNetProfit = Math.max(0, totalNetProfit);
    const hasData = (safeNetProfit + totalCapitalCost + totalAdminFee + totalRiderShipping) > 0;
    state.incomePieChartInstance = new Chart(ctx, {
      type: 'pie',
      data: {
        labels: ['Net Profit', 'Capital Cost', 'Admin Fee (10%)', 'Rider Shipping (Separate)'],
        datasets: [{
          data: hasData ? [safeNetProfit, totalCapitalCost, totalAdminFee, totalRiderShipping] : [1, 0, 0, 0],
          backgroundColor: ['#16a34a', '#64748b', '#f59e0b', '#0ea5e9'],
          borderWidth: 2,
          borderColor: '#ffffff'
        }]
      },
      options: {
        responsive: true,
        plugins: {
          legend: { position: 'bottom', labels: { font: { size: 11 } } }
        }
      }
    });
  }

  const periodTbody = document.getElementById('seller-period-summary-tbody');
  if (periodTbody) {
    const sortedPeriods = Array.from(periodSummaryMap.values()).sort((a, b) => b.sortStamp.localeCompare(a.sortStamp));

    if (!sortedPeriods.length) {
      periodTbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted);">No sales recorded for the selected date or month.</td></tr>`;
    } else {
      periodTbody.innerHTML = sortedPeriods.map(row => {
        const topEntry = Object.entries(row.itemQtyMap).sort((a, b) => b[1] - a[1])[0];
        const topProdLabel = topEntry ? `${escapeHtml(topEntry[0])} (${topEntry[1]} sold)` : '—';
        return `
          <tr>
            <td><strong>${escapeHtml(row.label)}</strong></td>
            <td>${row.orderCount}</td>
            <td><span class="badge ship-free">🔥 ${topProdLabel}</span></td>
            <td style="color:#475569;">${formatPeso(row.capital)}</td>
            <td style="color:${row.netProfit >= 0 ? 'var(--primary-dark)' : 'var(--danger)'};font-weight:700;">${formatPeso(row.netProfit)}</td>
            <td style="color:var(--danger);">-${formatPeso(row.adminFee)}</td>
            <td style="background:#f0fdf4;color:var(--primary-deep);font-weight:800;">${formatPeso(row.sellerPayout)}</td>
            <td style="color:#0284c7;font-weight:600;">${formatPeso(row.riderShipping)}</td>
          </tr>
        `;
      }).join('');
    }
  }

  const rateTbody = document.getElementById('seller-product-rate-tbody');
  if (rateTbody) {
    const rankedProducts = Array.from(productPerfMap.values()).sort((a, b) => b.unitsSold - a.unitsSold || b.netProfit - a.netProfit);

    if (!rankedProducts.length) {
      rateTbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:var(--muted);">No products or sales data available yet.</td></tr>`;
    } else {
      rateTbody.innerHTML = rankedProducts.map((p, idx) => {
        const rankBadge = idx === 0 && p.unitsSold > 0
          ? '<span class="badge seller">🥇 #1 Best Seller</span>'
          : idx === 1 && p.unitsSold > 0
            ? '<span class="badge">🥈 #2</span>'
            : idx === 2 && p.unitsSold > 0
              ? '<span class="badge">🥉 #3</span>'
              : `#${idx + 1}`;
        const starDisplay = p.ratingCount > 0
          ? `<strong style="color:#d97706;">${p.ratingAvg.toFixed(1)} ★</strong> <span style="font-size:0.72rem;color:var(--muted);">(${p.ratingCount})</span>`
          : `<span style="font-size:0.74rem;color:var(--muted);">No ratings</span>`;

        return `
          <tr>
            <td>${rankBadge}</td>
            <td><strong>${escapeHtml(p.title)}</strong></td>
            <td>${starDisplay}</td>
            <td><strong>${p.unitsSold}</strong> sold</td>
            <td>${formatPeso(p.productSales)}</td>
            <td style="color:#475569;">${formatPeso(p.totalCapital)}</td>
            <td style="color:var(--danger);">-${formatPeso(p.adminFee)}</td>
            <td style="color:${p.netProfit >= 0 ? 'var(--primary-dark)' : 'var(--danger)'};font-weight:700;">${formatPeso(p.netProfit)}</td>
            <td style="background:#f0fdf4;color:var(--primary-deep);font-weight:800;">${formatPeso(p.sellerPayout)}</td>
          </tr>
        `;
      }).join('');
    }
  }

  const tbody = document.getElementById('seller-income-table-body');
  if (tbody) {
    if (!orderRowsHtml.length) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:var(--muted);">No orders found for the selected filter.</td></tr>`;
    } else {
      tbody.innerHTML = orderRowsHtml.join('');
    }
  }
}

// =========================================================
// PRODUCT POST, CAPITAL/PROFIT CALCULATOR, STOCKS & FREE SHIP
// =========================================================
export function toggleProductShippingFeeInput() {
  const isFree = document.getElementById('prod-is-free-ship')?.value === 'true';
  const feeInput = document.getElementById('prod-shipping-fee');
  const feeWrap = document.getElementById('prod-shipping-fee-wrap');
  if (!feeInput || !feeWrap) return;

  if (isFree) {
    feeInput.value = 0;
    feeInput.disabled = true;
    feeWrap.style.opacity = '0.55';
  } else {
    feeInput.disabled = false;
    feeWrap.style.opacity = '1';
  }
}

function computeSuggestedPriceForMargin(cost, profitAmount, rate) {
  const denom = Math.max(0.1, 1 - Number(rate || 0));
  return Math.ceil(((Number(cost || 0) + Number(profitAmount || 0)) / denom) * 100) / 100;
}

export function updateProductProfitPreview() {
  const price = Number(document.getElementById('prod-price')?.value || 0);
  const cost = Number(document.getElementById('prod-cost-price')?.value || 0);
  const rate = getSellerCommissionRate(state.currentUser?.id);
  const comm = price * rate;
  const netProfit = price - cost - comm;

  const sellEl = document.getElementById('prev-sell-price');
  const costEl = document.getElementById('prev-cost-price');
  const commLabelEl = document.getElementById('prev-comm-label');
  const commEl = document.getElementById('prev-comm-fee');
  const netEl = document.getElementById('prev-net-unit');

  if (sellEl) sellEl.textContent = formatPeso(price);
  if (costEl) costEl.textContent = formatPeso(cost);
  if (commLabelEl) commLabelEl.textContent = rate === 0 ? '0% Admin Fee (Exempt)' : `${Math.round(rate * 100)}% Admin Fee`;
  if (commEl) commEl.textContent = formatPeso(comm);
  if (netEl) {
    netEl.textContent = formatPeso(netProfit);
    netEl.style.color = netProfit >= 0 ? 'var(--primary-dark)' : 'var(--danger)';
  }

  const setSugg = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = formatPeso(val);
  };
  const breakEven = computeSuggestedPriceForMargin(cost, 0, rate);
  const p20 = computeSuggestedPriceForMargin(cost, cost * 0.20, rate);
  const p30 = computeSuggestedPriceForMargin(cost, cost * 0.30, rate);
  const p50 = computeSuggestedPriceForMargin(cost, cost * 0.50, rate);
  const targetProfit = Math.max(0, Number(document.getElementById('prod-target-profit')?.value || 0));
  const pTarget = computeSuggestedPriceForMargin(cost, targetProfit, rate);

  setSugg('sugg-breakeven', breakEven);
  setSugg('sugg-price-20', p20);
  setSugg('sugg-price-30', p30);
  setSugg('sugg-price-50', p50);
  setSugg('sugg-target-price', pTarget);
}

export function applySuggestedPrice(marginPct) {
  const cost = Number(document.getElementById('prod-cost-price')?.value || 0);
  if (cost <= 0) return showToast('Enter your Capital Cost first.', 'warning');
  const rate = getSellerCommissionRate(state.currentUser?.id);
  const suggested = Math.ceil(computeSuggestedPriceForMargin(cost, cost * marginPct, rate));
  const priceInp = document.getElementById('prod-price');
  if (priceInp) {
    priceInp.value = suggested;
    updateProductProfitPreview();
    showToast(`Applied +${Math.round(marginPct * 100)}% profit price (${formatPeso(suggested)})!`);
  }
}

export function applyTargetProfitPrice() {
  const cost = Number(document.getElementById('prod-cost-price')?.value || 0);
  const targetProfit = Math.max(0, Number(document.getElementById('prod-target-profit')?.value || 0));
  if (cost <= 0 && targetProfit <= 0) return showToast('Enter Capital Cost or Target Profit first.', 'warning');
  const rate = getSellerCommissionRate(state.currentUser?.id);
  const suggested = Math.ceil(computeSuggestedPriceForMargin(cost, targetProfit, rate));
  const priceInp = document.getElementById('prod-price');
  if (priceInp) {
    priceInp.value = suggested;
    updateProductProfitPreview();
    showToast(`Selling Price set to ${formatPeso(suggested)}!`);
  }
}

export function triggerSlotFile(slotIdx) {
  document.getElementById(`slot-file-${slotIdx}`)?.click();
}

export async function handleSlotFileChange(slotIdx, event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    showToast('Compressing & uploading photo...', 'success');
    const folder = `products/${state.currentUser?.id || 'seller'}`;
    const publicUrl = await uploadCompressedImageToBucket(file, folder, 900, 0.78);
    state.productPhotoSlots[slotIdx] = publicUrl;
    refreshPhotoSlotsUI();
    showToast('Photo uploaded to Storage!');
  } catch (err) {
    showToast(err.message || 'Could not upload image.', 'error');
  }
}

export function removePhotoSlot(slotIdx, event) {
  event?.stopPropagation();
  state.productPhotoSlots[slotIdx] = null;
  const fileEl = document.getElementById(`slot-file-${slotIdx}`);
  if (fileEl) fileEl.value = '';
  refreshPhotoSlotsUI();
}

export function refreshPhotoSlotsUI() {
  [0, 1].forEach(idx => {
    const val = state.productPhotoSlots[idx];
    const imgEl = document.getElementById(`slot-preview-${idx}`);
    const rmBtn = document.getElementById(`slot-remove-${idx}`);
    const phEl = document.getElementById(`slot-placeholder-${idx}`);
    if (val) {
      if (imgEl) { imgEl.src = val; imgEl.classList.remove('hidden'); }
      rmBtn?.classList.remove('hidden');
      phEl?.classList.add('hidden');
    } else {
      imgEl?.classList.add('hidden');
      rmBtn?.classList.add('hidden');
      phEl?.classList.remove('hidden');
    }
  });
}

export { parseProductVariantsFromDesc };

export function renderVariantRowsUI(variants = [], groupLabel = '') {
  const groupEl = document.getElementById('prod-variant-group');
  const container = document.getElementById('prod-variants-rows');
  if (!container) return;
  if (groupEl) groupEl.value = groupLabel || '';

  if (!variants.length) {
    container.innerHTML = `<div style="font-size:0.75rem;color:var(--muted);">No options added. Click <strong>"+ Add Option"</strong> for 1kg/1/2kg, sizes, or colors.</div>`;
    return;
  }

  container.innerHTML = variants.map((v, idx) => `
    <div class="variant-row-item" style="display:grid;grid-template-columns:1.8fr 1fr 1fr 0.9fr 0.9fr auto;gap:0.35rem;align-items:center;background:#fff;padding:0.45rem;border:1px solid var(--border);border-radius:6px;">
      <input type="text" class="var-name-inp" placeholder="Size / Pack (e.g. M, XL, 1kg)" value="${escapeHtml(v.name || '')}" />
      <input type="number" class="var-price-inp" step="0.01" min="1" placeholder="Price ₱" value="${v.price ?? ''}" />
      <input type="number" class="var-cost-inp" step="0.01" min="0" placeholder="Cost ₱" value="${v.cost_price ?? 0}" />
      <input type="number" class="var-stock-inp" min="0" placeholder="Stock" value="${v.stock ?? 10}" />
      <input type="number" class="var-weight-inp" step="0.1" min="0.1" placeholder="Kg" title="Shipping weight in kg (optional)" value="${v.weight_kg ?? ''}" />
      <button type="button" class="danger-outline sm" onclick="removeProductVariantRow(${idx})">✕</button>
    </div>
  `).join('');
}

function collectVariantsFromUI() {
  const groupLabel = (document.getElementById('prod-variant-group')?.value || '').trim();
  const rows = Array.from(document.querySelectorAll('#prod-variants-rows .variant-row-item'));
  const variants = rows.map(r => {
    const wRaw = r.querySelector('.var-weight-inp')?.value;
    return {
      name: r.querySelector('.var-name-inp')?.value.trim() || '',
      price: Number(r.querySelector('.var-price-inp')?.value || 0),
      cost_price: Number(r.querySelector('.var-cost-inp')?.value || 0),
      stock: Math.max(0, parseInt(r.querySelector('.var-stock-inp')?.value, 10) || 0),
      weight_kg: wRaw ? Math.max(0.1, Number(wRaw)) : undefined
    };
  }).filter(v => v.name && v.price > 0);
  return { groupLabel, variants };
}

export function addProductVariantRow() {
  const current = collectVariantsFromUI().variants;
  current.push({ name: '', price: '', cost_price: 0, stock: 10 });
  renderVariantRowsUI(current, document.getElementById('prod-variant-group')?.value || '');
}

export function removeProductVariantRow(idx) {
  const current = collectVariantsFromUI().variants;
  current.splice(idx, 1);
  renderVariantRowsUI(current, document.getElementById('prod-variant-group')?.value || '');
}

export async function saveProduct(e) {
  e.preventDefault();
  if (!supabaseClient || !state.currentUser) return;

  const editId = document.getElementById('edit-product-id')?.value || '';
  const validPhotos = state.productPhotoSlots.filter(Boolean);
  const isFreeShip = document.getElementById('prod-is-free-ship')?.value === 'true';
  const shipFeeVal = isFreeShip ? 0 : Number(document.getElementById('prod-shipping-fee')?.value || 0);

  const payload = {
    seller_id: state.currentUser.id,
    shop_name:
      state.currentSellerRecord?.shop_name ||
      document.getElementById('ship-shop-name')?.value.trim() ||
      'Verified Shop',
    title: document.getElementById('prod-title')?.value.trim() || '',
    category: document.getElementById('prod-category')?.value || CATEGORIES[1],
    cost_price: Number(document.getElementById('prod-cost-price')?.value || 0),
    price: Number(document.getElementById('prod-price')?.value || 0),
    stock: parseInt(document.getElementById('prod-stock')?.value, 10) || 0,
    delivery_area: document.getElementById('prod-area')?.value.trim() || state.currentSellerRecord?.location || 'All Areas',
    is_free_shipping: isFreeShip,
    shipping_fee: shipFeeVal,
    description: (() => {
      const { groupLabel, variants } = collectVariantsFromUI();
      const rawColors = document.getElementById('prod-colors-input')?.value || '';
      const colors = rawColors.split(',').map(c => c.trim()).filter(Boolean);
      const weight_kg = Math.max(0.1, Number(document.getElementById('prod-weight-kg')?.value || 0.5));
      const bulky_tier = document.getElementById('prod-bulky-tier')?.value || 'standard';
      return buildDescriptionWithVariants(
        document.getElementById('prod-desc')?.value.trim() || '',
        groupLabel,
        variants,
        { colors, weight_kg, bulky_tier }
      );
    })(),
    image_url: validPhotos[0] || '',
    extra_images: validPhotos.slice(1)
  };

  const btn = document.getElementById('save-product-btn');
  if (btn) btn.disabled = true;

  try {
    if (editId) {
      const { error } = await supabaseClient.from('products').update(payload).eq('id', editId);
      if (error) throw error;
      showToast('Product updated!');
    } else {
      const { error } = await supabaseClient.from('products').insert(payload);
      if (error) throw error;
      showToast('New product published!');
    }
    resetProductForm();
    await loadMarketplaceData();
    await loadSellerDashboard();
    switchSellerTab('my-products');
  } catch (err) {
    showToast(err.message || 'Failed to save product', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function editSellerProduct(productId) {
  const prod = state.allProducts.find(p => String(p.id) === String(productId));
  if (!prod) return;

  switchSellerTab('products');

  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
  };

  setVal('edit-product-id', prod.id);
  setVal('prod-title', prod.title || '');
  setVal('prod-category', prod.category || CATEGORIES[1]);
  setVal('prod-cost-price', prod.cost_price ?? 0);
  setVal('prod-price', prod.price || '');
  setVal('prod-stock', prod.stock ?? 0);
  setVal('prod-area', prod.delivery_area || '');

  const isFree = prod.is_free_shipping === true;
  setVal('prod-is-free-ship', isFree ? 'true' : 'false');
  setVal('prod-shipping-fee', isFree ? 0 : (prod.shipping_fee ?? 0));
  toggleProductShippingFeeInput();

  const { cleanDesc, groupLabel, variants, colors, weight_kg, bulky_tier } = parseProductVariantsFromDesc(prod.description || '');
  setVal('prod-desc', cleanDesc);
  setVal('prod-colors-input', (colors || []).join(', '));
  setVal('prod-weight-kg', weight_kg || 0.5);
  setVal('prod-bulky-tier', bulky_tier || 'standard');
  renderVariantRowsUI(variants, groupLabel);

  const rawImgs = [];
  if (prod.image_url) rawImgs.push(prod.image_url);
  if (Array.isArray(prod.extra_images)) rawImgs.push(...prod.extra_images);
  state.productPhotoSlots = [rawImgs[0] || null, rawImgs[1] || null];
  refreshPhotoSlotsUI();
  updateProductProfitPreview();

  const headingEl = document.getElementById('product-form-heading');
  const cancelBtn = document.getElementById('cancel-edit-btn');
  const saveBtn = document.getElementById('save-product-btn');
  if (headingEl) headingEl.textContent = '✏️ Edit Product Listing';
  cancelBtn?.classList.remove('hidden');
  if (saveBtn) saveBtn.textContent = '💾 Update Product';
  document.getElementById('seller-product-form-panel')?.scrollIntoView({ behavior: 'smooth' });
}

export function resetProductForm() {
  document.getElementById('product-form')?.reset();
  renderVariantRowsUI([], '');

  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
  };

  setVal('edit-product-id', '');
  setVal('prod-cost-price', 0);
  setVal('prod-weight-kg', 0.5);
  setVal('prod-bulky-tier', 'standard');
  setVal('prod-colors-input', '');
  setVal('prod-is-free-ship', 'false');
  toggleProductShippingFeeInput();
  state.productPhotoSlots = [null, null];
  refreshPhotoSlotsUI();
  updateProductProfitPreview();

  const headingEl = document.getElementById('product-form-heading');
  const cancelBtn = document.getElementById('cancel-edit-btn');
  const saveBtn = document.getElementById('save-product-btn');
  if (headingEl) headingEl.textContent = '➕ Post New Product';
  cancelBtn?.classList.add('hidden');
  if (saveBtn) saveBtn.textContent = '💾 Save & Publish Product';
}

export async function adjustProductStock(productId, delta) {
  const prod = state.allProducts.find(p => String(p.id) === String(productId));
  if (!prod) return;
  const newStock = Math.max(0, Number(prod.stock || 0) + delta);
  const { error } = await supabaseClient.from('products').update({ stock: newStock }).eq('id', productId);
  if (error) return showToast(error.message, 'error');
  prod.stock = newStock;
  renderSellerProductsTable();
  showToast(`Stock updated to ${newStock}.`);
}

export async function setDirectProductStock(productId, rawVal) {
  const newStock = Math.max(0, parseInt(rawVal, 10) || 0);
  const { error } = await supabaseClient.from('products').update({ stock: newStock }).eq('id', productId);
  if (error) return showToast(error.message, 'error');
  const prod = state.allProducts.find(p => String(p.id) === String(productId));
  if (prod) prod.stock = newStock;
  renderSellerProductsTable();
  showToast(`Stock set to ${newStock}.`);
}

export async function toggleProductFreeShipping(productId) {
  const prod = state.allProducts.find(p => String(p.id) === String(productId));
  if (!prod) return;

  const currentlyFree = prod.is_free_shipping === true;
  const makeFree = !currentlyFree;
  const fallbackFee = Number(state.currentSellerRecord?.default_shipping_fee || 50);
  const newFee = makeFree ? 0 : (fallbackFee > 0 ? fallbackFee : 50);

  const { error } = await supabaseClient
    .from('products')
    .update({ is_free_shipping: makeFree, shipping_fee: newFee })
    .eq('id', productId);

  if (error) return showToast(error.message, 'error');
  prod.is_free_shipping = makeFree;
  prod.shipping_fee = newFee;
  renderSellerProductsTable();
  showToast(makeFree ? 'Item set to Free Shipping!' : `Item set to With Shipping Fee (${formatPeso(newFee)}).`);
}

export async function deleteSellerProduct(productId) {
  const prod = state.allProducts.find(p => String(p.id) === String(productId));
  const title = prod?.title || 'this product';
  if (!confirm(`Permanently delete "${title}" from your store and database?`)) return;

  try {
    const urlsToRemove = [prod?.image_url, ...(Array.isArray(prod?.extra_images) ? prod.extra_images : [])].filter(Boolean);

    const { error } = await supabaseClient
      .from('products')
      .delete()
      .eq('id', productId)
      .eq('seller_id', state.currentUser.id);

    if (error) throw error;

    await deleteImagesFromBucket(urlsToRemove);

    showToast('Product permanently deleted from database!');
    await loadMarketplaceData();
    await loadSellerDashboard();
  } catch (err) {
    showToast(err.message || 'Failed to delete product.', 'error');
  }
}

export async function quickUpdateProductShippingMeta(productId, nextWeightKg, nextBulkyTier) {
  const prod = state.allProducts.find(p => String(p.id) === String(productId));
  if (!prod || !supabaseClient) return;

  const parsed = parseProductVariantsFromDesc(prod.description || '');
  const updatedDesc = buildDescriptionWithVariants(
    parsed.cleanDesc,
    parsed.groupLabel,
    parsed.variants,
    {
      colors: parsed.colors,
      weight_kg: Math.max(0.1, Number(nextWeightKg ?? parsed.weight_kg ?? 0.5)),
      bulky_tier: nextBulkyTier || parsed.bulky_tier || 'standard'
    }
  );

  const { error } = await supabaseClient
    .from('products')
    .update({ description: updatedDesc })
    .eq('id', productId);

  if (error) return showToast(error.message, 'error');
  prod.description = updatedDesc;
  showToast('Product shipping weight / bulky tier updated!');
}

export function renderSellerProductsTable() {
  const tbody = document.getElementById('seller-products-tbody');
  if (!tbody) return;

  const shipFilter = document.getElementById('seller-prod-ship-filter')?.value || 'all';
  const searchTerm = (document.getElementById('seller-prod-search')?.value || '').trim().toLowerCase();
  let myProds = state.allProducts.filter(p => p.seller_id === state.currentUser?.id);

  if (shipFilter === 'free') {
    myProds = myProds.filter(p => p.is_free_shipping === true);
  } else if (shipFilter === 'paid') {
    myProds = myProds.filter(p => p.is_free_shipping !== true);
  }

  if (searchTerm) {
    myProds = myProds.filter(p => `${p.title || ''} ${p.category || ''}`.toLowerCase().includes(searchTerm));
  }

  const countBadge = document.getElementById('seller-products-count');
  if (countBadge) countBadge.textContent = `${myProds.length} Item${myProds.length === 1 ? '' : 's'}`;

  if (!myProds.length) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:1.5rem;">No products found. Click <strong>"➕ Add New Product"</strong> to publish your first item!</td></tr>`;
    return;
  }

  tbody.innerHTML = myProds.map(p => {
    const price = Number(p.price || 0);
    const cost = Number(p.cost_price || 0);
    const comm = price * getSellerCommissionRate(state.currentUser?.id);
    const netProfit = price - cost - comm;
    const isFree = p.is_free_shipping === true;
    const stockVal = Number(p.stock ?? 0);

    return `
      <tr>
        <td><img src="${escapeHtml(getProductImages(p)[0])}" alt="" style="width:46px;height:46px;object-fit:cover;border-radius:6px;border:1px solid var(--border);" /></td>
        <td>
          <strong>${escapeHtml(p.title)}</strong>
          <div style="font-size:0.72rem;color:var(--muted);">${escapeHtml(p.category || '')}</div>
        </td>
        <td style="color:#475569;">${formatPeso(cost)}</td>
        <td><strong>${formatPeso(price)}</strong></td>
        <td style="color:${netProfit >= 0 ? 'var(--primary-dark)' : 'var(--danger)'};font-weight:700;">${formatPeso(netProfit)}</td>
        <td>
          <div style="display:flex;flex-direction:column;gap:0.3rem;align-items:flex-start;">
            <button type="button" class="sm ${isFree ? 'success-btn' : 'secondary'}" onclick="toggleProductFreeShipping('${escapeHtml(p.id)}')" title="Click to switch between Free Shipping and With Shipping Fee">
              ${isFree ? '🚚 Free Shipping' : (Number(p.shipping_fee || 0) > 0 ? `📦 With Fee (${formatPeso(p.shipping_fee)})` : '📦 Zone Rate')}
            </button>
            <div style="display:flex;gap:0.25rem;align-items:center;">
              <input type="number" step="0.1" min="0.1" value="${parseProductVariantsFromDesc(p.description || '').weight_kg}" onchange="quickUpdateProductShippingMeta('${escapeHtml(p.id)}', this.value, null)" title="Weight (kg)" style="width:54px;padding:0.18rem 0.3rem;font-size:0.72rem;" />
              <span style="font-size:0.7rem;color:var(--muted);">kg</span>
              <select onchange="quickUpdateProductShippingMeta('${escapeHtml(p.id)}', null, this.value)" title="Bulky Size" style="width:auto;padding:0.18rem 0.25rem;font-size:0.72rem;">
                <option value="standard" ${parseProductVariantsFromDesc(p.description || '').bulky_tier === 'standard' ? 'selected' : ''}>Std</option>
                <option value="medium" ${parseProductVariantsFromDesc(p.description || '').bulky_tier === 'medium' ? 'selected' : ''}>Bulky +₱25</option>
                <option value="heavy" ${parseProductVariantsFromDesc(p.description || '').bulky_tier === 'heavy' ? 'selected' : ''}>Heavy +₱50</option>
              </select>
            </div>
          </div>
        </td>
        <td>
          <div style="display:flex;align-items:center;gap:0.25rem;">
            <button type="button" class="secondary sm" style="padding:0.2rem 0.5rem;" onclick="adjustProductStock('${escapeHtml(p.id)}', -1)">−</button>
            <input type="number" min="0" value="${stockVal}" onchange="setDirectProductStock('${escapeHtml(p.id)}', this.value)" style="width:58px;text-align:center;padding:0.22rem;font-size:0.8rem;" />
            <button type="button" class="secondary sm" style="padding:0.2rem 0.5rem;" onclick="adjustProductStock('${escapeHtml(p.id)}', 1)">+</button>
          </div>
        </td>
        <td>
          <div style="display:flex;gap:0.35rem;">
            <button class="secondary sm" onclick="shareProductLink('${escapeHtml(p.id)}')" title="Share Product Link">🔗 Share</button>
            <button class="secondary sm" onclick="editSellerProduct('${escapeHtml(p.id)}')">✏️ Edit</button>
            <button class="danger-outline sm" onclick="deleteSellerProduct('${escapeHtml(p.id)}')">🗑️ Delete</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

export function addBarangayRate() {
  const nameEl = document.getElementById('new-brgy-name');
  const feeEl = document.getElementById('new-brgy-fee');
  if (!nameEl || !feeEl) return;

  const name = nameEl.value.trim();
  const fee = Number(feeEl.value || 0);
  if (!name) return showToast('Enter a barangay or town name.', 'warning');

  const existingIdx = state.tempBarangayRules.findIndex(r => r.name.toLowerCase() === name.toLowerCase());
  if (existingIdx >= 0) state.tempBarangayRules[existingIdx].fee = fee;
  else state.tempBarangayRules.push({ name, fee });

  nameEl.value = '';
  feeEl.value = '';
  renderBarangayRules();
}

export function removeBarangayRate(idx) {
  state.tempBarangayRules.splice(idx, 1);
  renderBarangayRules();
}

export function renderBarangayRules() {
  const box = document.getElementById('brgy-rules-list');
  if (!box) return;

  if (!state.tempBarangayRules.length) {
    box.innerHTML = `<div style="font-size:0.78rem;color:var(--muted);">No custom barangay rates added yet.</div>`;
    return;
  }
  box.innerHTML = state.tempBarangayRules.map((r, i) => `
    <div class="brgy-rule-card">
      <div>
        <strong style="font-size:0.83rem;">📍 ${escapeHtml(r.name)}</strong>
        <div style="font-size:0.76rem;color:var(--primary-dark);font-weight:700;">${Number(r.fee) === 0 ? 'Free Delivery' : formatPeso(r.fee)}</div>
      </div>
      <button type="button" class="danger-outline sm" onclick="removeBarangayRate(${i})">✕</button>
    </div>
  `).join('');
}

export async function handleShopLogoUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    showToast('Uploading shop logo...', 'success');
    const folder = `shops/${state.currentUser?.id || 'seller'}`;
    state.tempShopLogoUrl = await uploadCompressedImageToBucket(file, folder, 500, 0.85);
    refreshShopLogoPreview();
    showToast('Shop logo ready! Click Save to apply.');
  } catch (err) {
    showToast(err.message || 'Could not upload shop logo.', 'error');
  }
}

export function clearShopLogoImage() {
  state.tempShopLogoUrl = '';
  const f = document.getElementById('shop-logo-file');
  if (f) f.value = '';
  refreshShopLogoPreview();
}

export function refreshShopLogoPreview() {
  const img = document.getElementById('shop-logo-preview-img');
  const initEl = document.getElementById('shop-logo-preview-initial');
  const rmBtn = document.getElementById('shop-logo-remove-btn');
  const nameVal = document.getElementById('ship-shop-name')?.value.trim() || state.currentSellerRecord?.shop_name || 'S';

  if (state.tempShopLogoUrl) {
    if (img) { img.src = state.tempShopLogoUrl; img.classList.remove('hidden'); }
    if (initEl) initEl.classList.add('hidden');
    if (rmBtn) rmBtn.classList.remove('hidden');
  } else {
    if (img) img.classList.add('hidden');
    if (initEl) { initEl.textContent = nameVal.charAt(0).toUpperCase(); initEl.classList.remove('hidden'); }
    if (rmBtn) rmBtn.classList.add('hidden');
  }
}

export async function handleSellerQrUpload(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    showToast('Uploading QR image...', 'success');
    const folder = `qr/${state.currentUser?.id || 'seller'}`;
    state.tempSellerQrUrl = await uploadCompressedImageToBucket(file, folder, 650, 0.85);
    renderSellerQrPreview();
    showToast('QR image uploaded!');
  } catch (err) {
    showToast(err.message || 'Could not upload QR image.', 'error');
  }
}

export function clearSellerQrImage() {
  state.tempSellerQrUrl = '';
  const qrInput = document.getElementById('ship-qr-file');
  if (qrInput) qrInput.value = '';
  renderSellerQrPreview();
}

export function renderSellerQrPreview() {
  const wrap = document.getElementById('seller-qr-preview-wrap');
  const img = document.getElementById('seller-qr-preview-img');
  if (!wrap || !img) return;

  if (state.tempSellerQrUrl) {
    img.src = state.tempSellerQrUrl;
    wrap.classList.remove('hidden');
  } else {
    wrap.classList.add('hidden');
  }
}

export async function saveSellerShippingAndQr(e) {
  e.preventDefault();
  if (!supabaseClient || !state.currentUser) return;

  const newShopName = document.getElementById('ship-shop-name')?.value.trim() || '';
  if (!newShopName) return showToast('Please enter a shop name.', 'warning');

  const payload = {
    user_id: state.currentUser.id,
    shop_name: newShopName,
    phone: document.getElementById('ship-shop-phone')?.value.trim() || '',
    location: document.getElementById('ship-shop-location')?.value.trim() || '',
    description: document.getElementById('ship-shop-desc')?.value.trim() || '',
    shop_logo: state.tempShopLogoUrl || null,
    default_shipping_fee: Number(document.getElementById('ship-default-fee')?.value || 0),
    barangay_rates: [
      ...state.tempBarangayRules,
      {
        is_weight_config: true,
        weight_limit_kg: Math.max(0.5, Number(document.getElementById('ship-weight-limit')?.value || 5)),
        extra_fee_per_kg: Math.max(0, Number(document.getElementById('ship-extra-kg-fee')?.value || 10))
      }
    ],
    qr_account_info: document.getElementById('ship-qr-account')?.value.trim() || '',
    qr_image_url: state.tempSellerQrUrl
  };

  const { data: updatedSeller, error } = await supabaseClient
    .from('sellers')
    .upsert(payload, { onConflict: 'user_id' })
    .select()
    .single();

  if (error) return showToast(error.message, 'error');

  if (updatedSeller) {
    state.currentSellerRecord = updatedSeller;
  }

  const { error: prodError } = await supabaseClient
    .from('products')
    .update({ shop_name: newShopName })
    .eq('seller_id', state.currentUser.id);

  if (prodError) {
    console.warn('Products shop_name sync warning:', prodError.message);
  }

  showToast('Shop profile, shipping rates & QR settings saved!');
  await loadUserSession();
  await loadMarketplaceData();
  await loadSellerDashboard();
}

export function shareSellerShopLink() {
  if (!state.currentUser) return;
  if (typeof window.shareShopLink === 'function') {
    window.shareShopLink(state.currentUser.id);
  }
}

export async function requestPlatformPickupRider(orderId) {
  if (!supabaseClient || !state.currentUser) return;
  const order = state.sellerOrders.find(o => String(o.id) === String(orderId));
  if (!order) return;

  const nextStatus = order.status === 'pending' ? 'confirmed' : order.status;
  const { error } = await supabaseClient
    .from('orders')
    .update({
      delivery_mode: 'platform_rider',
      pickup_status: 'waiting_pickup',
      rider_id: null,
      rider_name: null,
      rider_phone: null,
      status: nextStatus
    })
    .eq('id', orderId)
    .eq('seller_id', state.currentUser.id);

  if (error) return showToast(error.message || 'Failed to request pickup rider.', 'error');

  if (order.buyer_id) {
    const orderCode = String(orderId).slice(0, 8).toUpperCase();
    await createNotification(
      order.buyer_id,
      '🛵 MarketHub Rider Requested',
      `${order.shop_name || 'The seller'} requested a MarketHub Rider to pick up your Order #${orderCode}.`
    );
  }

  showToast('Pickup request sent to MarketHub Riders!');
  await loadSellerDashboard();
}

export async function cancelPlatformPickupRequest(orderId) {
  if (!supabaseClient || !state.currentUser) return;
  const { error } = await supabaseClient
    .from('orders')
    .update({
      delivery_mode: 'own_rider',
      pickup_status: 'none',
      rider_id: null,
      rider_name: null,
      rider_phone: null
    })
    .eq('id', orderId)
    .eq('seller_id', state.currentUser.id);

  if (error) return showToast(error.message || 'Failed to switch to own rider.', 'error');
  showToast('Switched to Own Rider / Self-Deliver.');
  await loadSellerDashboard();
}

export async function assignOwnRiderForOrder(orderId) {
  if (!supabaseClient || !state.currentUser) return;
  const order = state.sellerOrders.find(o => String(o.id) === String(orderId));
  const riderName = window.prompt('Enter your Own Rider Name (e.g. Kuya Juan):', order?.rider_name || '');
  if (riderName === null) return;
  const riderPhone = window.prompt('Enter Rider Mobile Number (optional):', order?.rider_phone || '');
  if (riderPhone === null) return;

  const { error } = await supabaseClient
    .from('orders')
    .update({
      delivery_mode: 'own_rider',
      pickup_status: 'none',
      rider_id: null,
      rider_name: riderName.trim() || null,
      rider_phone: riderPhone.trim() || null
    })
    .eq('id', orderId)
    .eq('seller_id', state.currentUser.id);

  if (error) return showToast(error.message || 'Failed to save own rider.', 'error');

  if (order?.buyer_id && riderName.trim()) {
    const orderCode = String(orderId).slice(0, 8).toUpperCase();
    await createNotification(
      order.buyer_id,
      '🛵 Delivery Rider Assigned',
      `Rider ${riderName.trim()}${riderPhone.trim() ? ` (${riderPhone.trim()})` : ''} is assigned to deliver your Order #${orderCode}.`
    );
  }

  showToast('Own rider details saved!');
  await loadSellerDashboard();
}

Object.assign(window, {
  requestPlatformPickupRider,
  cancelPlatformPickupRequest,
  assignOwnRiderForOrder,
  shareSellerShopLink,
  openSellerApplyModal,
  closeSellerApplyModal,
  submitSellerApplication,
  switchSellerTab,
  loadSellerDashboard,
  renderSellerOrders,
  toggleShowHiddenSellerOrders,
  hideSellerOrderHistory,
  hideAllCompletedSellerOrders,
  unhideSellerOrderHistory,
  unhideAllSellerOrders,
  verifyQrPayment,
  updateSellerOrderStatus,
  toggleVoucherValueInput,
  generateRandomVoucherCode,
  loadSellerVouchers,
  createSellerVoucher,
  toggleSellerVoucher,
  deleteSellerVoucher,
  handleIncomePeriodChange,
  setIncomeGroupMode,
  renderSellerIncomeAnalytics,
  toggleProductShippingFeeInput,
  updateProductProfitPreview,
  applySuggestedPrice,
  applyTargetProfitPrice,
  triggerSlotFile,
  handleSlotFileChange,
  removePhotoSlot,
  addProductVariantRow,
  removeProductVariantRow,
  saveProduct,
  editSellerProduct,
  resetProductForm,
  adjustProductStock,
  setDirectProductStock,
  toggleProductFreeShipping,
  quickUpdateProductShippingMeta,
  deleteSellerProduct,
  renderSellerProductsTable,
  addBarangayRate,
  removeBarangayRate,
  handleShopLogoUpload,
  clearShopLogoImage,
  refreshShopLogoPreview,
  handleSellerQrUpload,
  clearSellerQrImage,
  saveSellerShippingAndQr
});
