// =========================================================
// MULTI-SELLER CHECKOUT, PER-SHOP VOUCHERS, ZONE & WEIGHT FARES
// =========================================================
import { supabaseClient, getSellerCommissionRate, state } from './config.js';
import { escapeHtml, formatPeso, adjustOrderStock, parseProductVariantsFromDesc, showToast } from './utils.js';
import {
  saveCartToStorage,
  closeCartModal,
  computeShippingBreakdownForSellerGroup,
  toggleCheckoutAddressEdit,
  ensureShopReadyForBuyer
} from './cart.js';
import { loadMarketplaceData } from './marketplace.js';
import { switchView } from './navigation.js';
import { createNotification } from './chat.js';

export function selectPaymentMethod(method) {
  state.selectedPaymentMethod = method;
  document.getElementById('pay-card-cod')?.classList.toggle('active', method === 'COD');
  document.getElementById('pay-card-qr')?.classList.toggle('active', method === 'QR');
  document.getElementById('checkout-qr-panel')?.classList.toggle('hidden', method !== 'QR');
}

export function renderCheckoutQrSellers() {
  const box = document.getElementById('checkout-qr-sellers-list');
  if (!box) return;
  const uniqueSellerIds = [...new Set(state.cart.map(c => c.seller_id))];
  box.innerHTML = uniqueSellerIds.map(sid => {
    const seller = state.allSellers.find(s => s.user_id === sid);
    const shopName = seller?.shop_name || 'Seller Shop';
    const qrImg = seller?.qr_image_url;
    const qrAcct = seller?.qr_account_info || seller?.phone || 'Ask seller in chat for QR details';
    return `
      <div class="qr-preview-box" style="margin-bottom:0.5rem;">
        ${qrImg ? `<img src="${escapeHtml(qrImg)}" alt="QR" onclick="openQrZoom('${escapeHtml(shopName)}', '${escapeHtml(qrImg)}')" />` : ''}
        <div>
          <div style="font-weight:700;font-size:0.84rem;">🏪 ${escapeHtml(shopName)}</div>
          <div style="font-size:0.8rem;color:var(--text-secondary);margin-top:0.15rem;">${escapeHtml(qrAcct)}</div>
          ${qrImg ? `<div style="font-size:0.72rem;color:var(--primary-dark);margin-top:0.2rem;">Tap QR image to enlarge</div>` : ''}
        </div>
      </div>
    `;
  }).join('');
}

export function openQrZoom(title, src) {
  document.getElementById('qr-zoom-title').textContent = title;
  document.getElementById('qr-zoom-img').src = src;
  document.getElementById('qr-zoom-modal').classList.remove('hidden');
}

export async function placeOrder() {
  if (!ensureShopReadyForBuyer(true)) {
    closeCartModal();
    return;
  }
  if (!state.cart.length) return;

  const addressLabel = document.getElementById('checkout-address-label')?.value || 'Home';
  const recipientName = document.getElementById('checkout-name')?.value.trim() || '';
  const recipientPhone = document.getElementById('checkout-phone')?.value.trim() || '';
  const barangay = document.getElementById('checkout-barangay')?.value.trim() || '';
  const address = document.getElementById('checkout-address')?.value.trim() || '';
  const zoneId = document.getElementById('checkout-zone')?.value || 'zone1';
  const qrRef = document.getElementById('checkout-qr-ref')?.value.trim() || '';

  if (!recipientName || !recipientPhone || !barangay || !address) {
    toggleCheckoutAddressEdit(true);
    return showToast('Please complete your delivery address first.', 'error');
  }
  if (state.selectedPaymentMethod === 'QR' && !qrRef) {
    return showToast('Please enter your QR / E-Wallet payment reference number.', 'error');
  }

  if (!supabaseClient) {
    state.cart = [];
    saveCartToStorage();
    closeCartModal();
    return showToast('Demo Mode: Order placed successfully!');
  }

  const btn = document.getElementById('place-order-btn');
  if (btn) btn.disabled = true;

  try {
    // Verify live product stock from Supabase before creating any order
    const cartProductIds = [...new Set(state.cart.map(i => i.product_id).filter(Boolean))];
    if (cartProductIds.length) {
      const { data: freshProducts, error: stockFetchErr } = await supabaseClient
        .from('products')
        .select('id, title, stock, description, sold_count')
        .in('id', cartProductIds);

      if (stockFetchErr) throw stockFetchErr;

      const freshById = {};
      (freshProducts || []).forEach(p => {
        freshById[String(p.id)] = p;
        const localProd = state.allProducts.find(lp => String(lp.id) === String(p.id));
        if (localProd) {
          localProd.stock = p.stock;
          localProd.description = p.description;
          localProd.sold_count = p.sold_count;
        }
      });

      const requestedByProd = {};
      for (const item of state.cart) {
        const pid = String(item.product_id);
        const qty = Number(item.qty || 0);
        if (qty <= 0) {
          showToast(`Invalid quantity for "${item.title}".`, 'error');
          return;
        }
        const fp = freshById[pid];
        if (!fp) {
          showToast(`"${item.title}" is no longer available.`, 'error');
          return;
        }
        requestedByProd[pid] = (requestedByProd[pid] || 0) + qty;
        if (requestedByProd[pid] > Number(fp.stock || 0)) {
          showToast(`Not enough stock for "${fp.title}" (only ${Number(fp.stock || 0)} left).`, 'error');
          return;
        }
        if (item.variant_name && fp.description) {
          const parsed = parseProductVariantsFromDesc(fp.description);
          if (parsed.variants.length) {
            const rawTarget = String(item.variant_name).trim();
            const parts = rawTarget.split(' • ').map(s => s.trim());
            const matchedVar = parsed.variants.find(v => {
              const vName = String(v.name).trim();
              return vName === rawTarget || parts.includes(vName);
            });
            if (matchedVar && Number(matchedVar.stock ?? 0) < qty) {
              showToast(`Not enough stock for "${fp.title}" (${rawTarget}) — only ${Number(matchedVar.stock ?? 0)} left.`, 'error');
              return;
            }
          }
        }
      }
    }

    const shopNotesMap = {};
    document.querySelectorAll('.shop-order-note-input').forEach(inp => {
      const sid = inp.getAttribute('data-seller-id');
      if (sid) shopNotesMap[sid] = inp.value.trim();
    });

    const grouped = {};
    state.cart.forEach(item => {
      if (!grouped[item.seller_id]) grouped[item.seller_id] = [];
      grouped[item.seller_id].push(item);
    });

    const voucherMap = state.appliedCheckoutVouchers || {};
    const voucherIds = [];
    Object.values(voucherMap).forEach(entry => {
      if (entry?.discount?.id) voucherIds.push(entry.discount.id);
      if (entry?.free_shipping?.id) voucherIds.push(entry.free_shipping.id);
    });

    const freshVouchersById = {};
    if (voucherIds.length) {
      const { data: freshList } = await supabaseClient
        .from('vouchers')
        .select('*')
        .in('id', voucherIds);
      (freshList || []).forEach(v => {
        freshVouchersById[String(v.id)] = v;
      });
    }

    const now = new Date();

    for (const [sellerId, items] of Object.entries(grouped)) {
      const rawSubtotal = items.reduce((s, i) => s + Number(i.price) * Number(i.qty), 0);
      const shipInfo = computeShippingBreakdownForSellerGroup(sellerId, items, barangay, zoneId);
      const rawShippingFee = shipInfo.buyerShipping;
      const notes = shopNotesMap[sellerId] || '';

      const shopVoucherEntry = voucherMap[sellerId] || {};
      const candidateVouchers = [shopVoucherEntry.discount, shopVoucherEntry.free_shipping].filter(Boolean);

      let itemDiscount = 0;
      let shippingDiscount = 0;
      const usedVouchersForOrder = [];
      const voucherNoteTags = [];

      for (const rawV of candidateVouchers) {
        const v = freshVouchersById[String(rawV.id)] || rawV;
        const currentUsed = Number(v?.used_count || 0);
        const maxUses = Number(v?.usage_limit ?? Infinity);
        const hasUsageLeft = currentUsed < maxUses;
        const notExpired = !v?.expires_at || new Date(v.expires_at) >= now;
        const isActive = v?.is_active !== false;

        if (
          v &&
          v.seller_id === sellerId &&
          isActive &&
          notExpired &&
          hasUsageLeft &&
          rawSubtotal >= Number(v.min_spend || 0)
        ) {
          if (v.discount_type === 'free_shipping') {
            const cap = Number(v.discount_value || 0);
            const disc = cap > 0 ? Math.min(rawShippingFee, cap) : rawShippingFee;
            shippingDiscount = Math.min(rawShippingFee, shippingDiscount + disc);
            voucherNoteTags.push(`[Voucher ${v.code}: Free Shipping -${formatPeso(disc)}]`);
          } else if (v.discount_type === 'percent') {
            const calc = rawSubtotal * (Number(v.discount_value) / 100);
            const disc = Math.min(rawSubtotal - itemDiscount, Number(calc.toFixed(2)));
            itemDiscount += disc;
            voucherNoteTags.push(`[Voucher ${v.code}: -${formatPeso(disc)}]`);
          } else {
            const disc = Math.min(rawSubtotal - itemDiscount, Number(v.discount_value));
            itemDiscount += disc;
            voucherNoteTags.push(`[Voucher ${v.code}: -${formatPeso(disc)}]`);
          }
          usedVouchersForOrder.push({ v, currentUsed, maxUses });
        }
      }

      const discountedSubtotal = Math.max(0, rawSubtotal - itemDiscount);
      const finalShippingFee = Math.max(0, rawShippingFee - shippingDiscount);
      const totalAmount = discountedSubtotal + finalShippingFee;
      const sellerCommRate = getSellerCommissionRate(sellerId);
      const adminCommission = Number((discountedSubtotal * sellerCommRate).toFixed(2));
      const sellerNet = Number((totalAmount - adminCommission).toFixed(2));
      const shopName = items[0]?.shop_name || 'Seller Shop';

      const weightZoneTag = `[Weight: ${shipInfo.totalWeightKg}kg | Fair Rider Fare: ${formatPeso(shipInfo.riderFairFare)}]`;
      const combinedNotes = [notes, weightZoneTag, ...voucherNoteTags].filter(Boolean).join(' ').trim();

      const orderPayload = {
        buyer_id: state.currentUser.id,
        buyer_name: recipientName,
        buyer_phone: recipientPhone,
        delivery_barangay: barangay,
        delivery_address: `[${addressLabel}] ${barangay} — ${address}`,
        delivery_notes: combinedNotes,
        seller_id: sellerId,
        shop_name: shopName,
        items: items,
        subtotal_amount: discountedSubtotal,
        shipping_fee: finalShippingFee,
        total_amount: totalAmount,
        admin_commission: adminCommission,
        seller_net_earnings: sellerNet,
        payment_method: state.selectedPaymentMethod,
        payment_reference: state.selectedPaymentMethod === 'QR' ? qrRef : 'COD',
        payment_status: state.selectedPaymentMethod === 'QR' ? 'submitted' : 'unpaid',
        status: 'pending',
        delivery_mode: 'own_rider',
        pickup_status: 'none'
      };

      const { error: ordErr } = await supabaseClient.from('orders').insert(orderPayload);
      if (ordErr) throw ordErr;

      for (const { v, currentUsed, maxUses } of usedVouchersForOrder) {
        const nextUsedCount = currentUsed + 1;
        await supabaseClient
          .from('vouchers')
          .update({ used_count: nextUsedCount })
          .eq('id', v.id)
          .lt('used_count', maxUses);
        v.used_count = nextUsedCount;
      }

      await adjustOrderStock(items, -1, state.allProducts);

      const usedCodesStr = usedVouchersForOrder.map(x => x.v.code).join(', ');
      await createNotification(
        sellerId,
        `🛒 New Order — ${shopName}`,
        `${recipientName} ordered ${items.length} item(s) (${shipInfo.totalWeightKg}kg) totaling ${formatPeso(totalAmount)} (${state.selectedPaymentMethod})${usedCodesStr ? ` using voucher(s): ${usedCodesStr}` : ''}.`
      );
      await createNotification(
        state.currentUser.id,
        '🛍️ Order Placed Successfully',
        `Your order from ${shopName} (${items.length} item(s), ${formatPeso(totalAmount)}) is now Pending.`
      );
    }

    state.appliedCheckoutVoucher = null;
    state.appliedCheckoutVouchers = {};
    state.cart = [];
    const qrRefEl = document.getElementById('checkout-qr-ref');
    if (qrRefEl) qrRefEl.value = '';
    const voucherCodeEl = document.getElementById('checkout-voucher-code');
    if (voucherCodeEl) voucherCodeEl.value = '';
    const voucherMsgEl = document.getElementById('checkout-voucher-msg');
    if (voucherMsgEl) voucherMsgEl.textContent = '';
    saveCartToStorage();
    closeCartModal();
    showToast('Order placed! You can track it in My Purchases.');
    await loadMarketplaceData();
    switchView('orders', 'purchases');
  } catch (err) {
    showToast(err.message || 'Failed to place order', 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

Object.assign(window, {
  selectPaymentMethod,
  openQrZoom,
  placeOrder
});
