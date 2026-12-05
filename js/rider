// =========================================================
// MARKETHUB RIDER PWA: PICKUPS, ACTIVE DELIVERIES & EARNINGS
// =========================================================
import { supabaseClient } from './config.js';
import { escapeHtml, formatPeso, uploadCompressedImageToBucket, showToast } from './utils.js';

let currentRiderUser = null;
let currentRiderRecord = null;
let availablePickups = [];
let myActiveOrders = [];
let myCompletedOrders = [];
let sellerMap = {};
let riderPollTimer = null;
let pendingPodOrderId = null;
let deferredRiderInstallPrompt = null;

async function notifyUser(userId, title, message) {
  if (!supabaseClient || !userId) return;
  await supabaseClient.from('notifications').insert({
    user_id: userId,
    title,
    message,
    is_read: false
  }).catch(() => {});
}

// =========================================================
// PWA INSTALL & SERVICE WORKER
// =========================================================
function initRiderPwa() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredRiderInstallPrompt = e;
    document.getElementById('rider-install-btn')?.classList.remove('hidden');
  });

  window.addEventListener('appinstalled', () => {
    deferredRiderInstallPrompt = null;
    document.getElementById('rider-install-btn')?.classList.add('hidden');
    showToast('MarketHub Rider App installed!');
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(r => r.update().catch(() => {})).catch(() => {});
  }
}

export async function triggerRiderPwaInstall() {
  if (deferredRiderInstallPrompt) {
    deferredRiderInstallPrompt.prompt();
    await deferredRiderInstallPrompt.userChoice;
    deferredRiderInstallPrompt = null;
    document.getElementById('rider-install-btn')?.classList.add('hidden');
  } else {
    showToast('Use browser menu -> "Add to Home screen" or "Install app".');
  }
}

// =========================================================
// AUTHENTICATION & RIDER SESSION
// =========================================================
export async function riderSignInWithGoogle() {
  if (!supabaseClient) return showToast('Supabase not configured.', 'error');
  const { error } = await supabaseClient.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin + window.location.pathname }
  });
  if (error) showToast(error.message, 'error');
}

let riderAuthMode = window.__riderAuthMode || 'signin';

function showRiderAuthMsg(text, type = 'error') {
  const box = document.getElementById('rider-auth-msg');
  if (!box) return;
  if (!text) {
    box.classList.add('hidden');
    box.textContent = '';
    return;
  }
  box.classList.remove('hidden');
  if (type === 'success') {
    box.style.cssText = 'padding:0.65rem 0.8rem;border-radius:8px;margin-bottom:0.8rem;font-size:0.81rem;line-height:1.4;background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;';
  } else {
    box.style.cssText = 'padding:0.65rem 0.8rem;border-radius:8px;margin-bottom:0.8rem;font-size:0.81rem;line-height:1.4;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;';
  }
  box.textContent = text;
}

export function switchRiderAuthTab(mode) {
  riderAuthMode = mode;
  window.__riderAuthMode = mode;
  document.getElementById('rider-tab-signin')?.classList.toggle('active', mode === 'signin');
  document.getElementById('rider-tab-signup')?.classList.toggle('active', mode === 'signup');
  document.getElementById('rider-signup-name-wrap')?.classList.toggle('hidden', mode !== 'signup');
  const nameInp = document.getElementById('rider-signup-name');
  if (nameInp) nameInp.required = (mode === 'signup');
  const btn = document.getElementById('rider-auth-submit-btn');
  if (btn) btn.textContent = mode === 'signin' ? 'Sign In to Rider App' : 'Create Rider Account';
  showRiderAuthMsg('');
}

export async function riderHandleAuthSubmit(e) {
  e.preventDefault();
  if (!supabaseClient) return showRiderAuthMsg('Supabase is not configured.');
  const email = document.getElementById('rider-login-email')?.value.trim() || '';
  const password = document.getElementById('rider-login-pass')?.value || '';
  const fullName = document.getElementById('rider-signup-name')?.value.trim() || '';
  const btn = document.getElementById('rider-auth-submit-btn');
  if (btn) btn.disabled = true;
  showRiderAuthMsg('');

  const activeMode = window.__riderAuthMode || riderAuthMode;
  try {
    if (activeMode === 'signup') {
      const { data, error } = await supabaseClient.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName || email.split('@')[0] } }
      });
      if (error) throw error;

      // Supabase returns identities: [] if email is already registered when email confirmation is on
      if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        switchRiderAuthTab('signin');
        showRiderAuthMsg('This email is already registered in MarketHub. Please Sign In instead.');
        return;
      }

      if (data?.session && data?.user) {
        await supabaseClient.from('profiles').upsert({
          id: data.user.id,
          email,
          full_name: fullName || email.split('@')[0],
          role: 'buyer'
        });
        showToast('Account created! Now fill out your Rider Application.');
        await loadRiderSession();
      } else {
        // Email confirmation is enabled in Supabase
        switchRiderAuthTab('signin');
        showRiderAuthMsg('Account created! Please check your email inbox/spam to confirm your email, then Sign In.', 'success');
        showToast('Check your email to confirm, then Sign In.');
      }
    } else {
      const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await loadRiderSession();
    }
  } catch (err) {
    const msg = err?.message || 'Authentication failed.';
    showRiderAuthMsg(msg);
    showToast(msg, 'error');
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function riderSignOut() {
  stopRiderPolling();
  if (supabaseClient) await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => {});
  currentRiderUser = null;
  currentRiderRecord = null;
  updateRiderAuthView();
  showToast('Signed out.');
}

function updateRiderAuthView() {
  const loggedIn = !!currentRiderUser;
  document.getElementById('rider-auth-section')?.classList.toggle('hidden', loggedIn);
  document.getElementById('rider-user-pill')?.classList.toggle('hidden', !loggedIn);
  document.getElementById('rider-signout-btn')?.classList.toggle('hidden', !loggedIn);

  if (!loggedIn) {
    document.getElementById('rider-apply-section')?.classList.add('hidden');
    document.getElementById('rider-dashboard-section')?.classList.add('hidden');
    document.getElementById('rider-online-toggle')?.classList.add('hidden');
    return;
  }

  const displayName =
    currentRiderRecord?.full_name ||
    currentRiderUser.user_metadata?.full_name ||
    currentRiderUser.email?.split('@')[0] ||
    'Rider';

  const nameEl = document.getElementById('rider-display-name');
  const initEl = document.getElementById('rider-avatar-initial');
  if (nameEl) nameEl.textContent = displayName;
  if (initEl) initEl.textContent = displayName.charAt(0).toUpperCase();

  const status = String(currentRiderRecord?.status || '').toLowerCase();
  const isApproved = status === 'approved';

  document.getElementById('rider-dashboard-section')?.classList.toggle('hidden', !isApproved);
  document.getElementById('rider-apply-section')?.classList.toggle('hidden', isApproved);
  document.getElementById('rider-online-toggle')?.classList.toggle('hidden', !isApproved);

  if (!isApproved) {
    renderRiderApplicationStatus();
  } else {
    renderOnlineToggleUI();
  }
}

function renderRiderApplicationStatus() {
  const banner = document.getElementById('rider-apply-banner');
  const form = document.getElementById('rider-apply-form');
  const btn = document.getElementById('apply-rider-submit-btn');
  if (!banner || !form) return;

  banner.classList.add('hidden');
  form.classList.remove('hidden');

  if (!currentRiderRecord) {
    const nameEl = document.getElementById('apply-rider-name');
    if (nameEl && !nameEl.value) {
      nameEl.value = currentRiderUser?.user_metadata?.full_name || '';
    }
    if (btn) btn.textContent = 'Submit Rider Application';
    return;
  }

  const st = String(currentRiderRecord.status || 'pending').toLowerCase();
  document.getElementById('apply-rider-name').value = currentRiderRecord.full_name || '';
  document.getElementById('apply-rider-phone').value = currentRiderRecord.phone || '';
  document.getElementById('apply-rider-vehicle').value = currentRiderRecord.vehicle_type || 'Motorcycle';
  document.getElementById('apply-rider-plate').value = currentRiderRecord.plate_number || '';
  document.getElementById('apply-rider-area').value = currentRiderRecord.service_area || '';

  if (st === 'pending') {
    banner.classList.remove('hidden');
    banner.style.cssText = 'padding:0.8rem;border-radius:8px;margin-bottom:0.9rem;font-size:0.83rem;background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;';
    banner.innerHTML = '<strong>⏳ Application Under Review</strong><br/>Your MarketHub Rider application is awaiting Admin approval.';
    if (btn) btn.textContent = 'Update Pending Application';
  } else if (st === 'rejected') {
    banner.classList.remove('hidden');
    banner.style.cssText = 'padding:0.8rem;border-radius:8px;margin-bottom:0.9rem;font-size:0.83rem;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;';
    banner.innerHTML = '<strong>❌ Application Rejected</strong><br/>Please update your details and re-submit.';
    if (btn) btn.textContent = 'Re-submit Rider Application';
  } else if (st === 'suspended') {
    banner.classList.remove('hidden');
    banner.style.cssText = 'padding:0.8rem;border-radius:8px;margin-bottom:0.9rem;font-size:0.83rem;background:#fffbeb;border:1px solid #fde68a;color:#92400e;';
    banner.innerHTML = '<strong>⏸ Rider Account Suspended</strong><br/>Please contact the MarketHub Admin.';
    form.classList.add('hidden');
  }
}

export async function submitRiderApplication(e) {
  e.preventDefault();
  if (!supabaseClient || !currentRiderUser) return;

  const payload = {
    user_id: currentRiderUser.id,
    full_name: document.getElementById('apply-rider-name')?.value.trim() || '',
    phone: document.getElementById('apply-rider-phone')?.value.trim() || '',
    vehicle_type: document.getElementById('apply-rider-vehicle')?.value || 'Motorcycle',
    plate_number: document.getElementById('apply-rider-plate')?.value.trim() || '',
    service_area: document.getElementById('apply-rider-area')?.value.trim() || '',
    status: 'pending'
  };

  const { error } = await supabaseClient.from('riders').upsert(payload, { onConflict: 'user_id' });
  if (error) return showToast(error.message, 'error');

  showToast('Rider application submitted! Awaiting admin approval.');
  await loadRiderSession();
}

function renderOnlineToggleUI() {
  const btn = document.getElementById('rider-online-toggle');
  if (!btn || !currentRiderRecord) return;
  const isOnline = currentRiderRecord.is_online !== false;
  btn.textContent = isOnline ? '🟢 Online' : '⚫ Offline';
  btn.className = isOnline ? 'success-btn sm' : 'secondary sm';
}

export async function toggleRiderOnlineStatus() {
  if (!supabaseClient || !currentRiderRecord) return;
  const next = !(currentRiderRecord.is_online !== false);
  const { error } = await supabaseClient
    .from('riders')
    .update({ is_online: next })
    .eq('user_id', currentRiderUser.id);

  if (error) return showToast(error.message, 'error');
  currentRiderRecord.is_online = next;
  renderOnlineToggleUI();
  showToast(next ? 'You are now Online for pickups!' : 'You are now Offline.');
}

// =========================================================
// LOAD DASHBOARD & POLLING
// =========================================================
export async function loadRiderSession() {
  if (!supabaseClient) return;
  const { data: { session } } = await supabaseClient.auth.getSession();
  currentRiderUser = session?.user || null;

  if (currentRiderUser) {
    const { data: rRec } = await supabaseClient
      .from('riders')
      .select('*')
      .eq('user_id', currentRiderUser.id)
      .maybeSingle();
    currentRiderRecord = rRec || null;
  } else {
    currentRiderRecord = null;
  }

  updateRiderAuthView();
  if (currentRiderRecord?.status === 'approved') {
    await loadRiderDashboard();
    startRiderPolling();
  } else {
    stopRiderPolling();
  }
}

function startRiderPolling() {
  stopRiderPolling();
  riderPollTimer = setInterval(() => {
    if (currentRiderUser && currentRiderRecord?.status === 'approved') {
      loadRiderDashboard();
    }
  }, 10000);
}

function stopRiderPolling() {
  if (riderPollTimer) {
    clearInterval(riderPollTimer);
    riderPollTimer = null;
  }
}

export function switchRiderTab(tab) {
  ['available', 'active', 'earnings'].forEach(t => {
    document.getElementById(`rtab-${t}`)?.classList.toggle('hidden', t !== tab);
    document.getElementById(`rtab-btn-${t}`)?.classList.toggle('active', t === tab);
  });
}

export async function loadRiderDashboard() {
  if (!supabaseClient || !currentRiderUser) return;

  const [{ data: sellers }, { data: avail }, { data: mine }] = await Promise.all([
    supabaseClient.from('sellers').select('user_id, shop_name, location, phone'),
    supabaseClient
      .from('orders')
      .select('*')
      .eq('delivery_mode', 'platform_rider')
      .eq('pickup_status', 'waiting_pickup')
      .neq('status', 'cancelled')
      .order('created_at', { ascending: false }),
    supabaseClient
      .from('orders')
      .select('*')
      .eq('rider_id', currentRiderUser.id)
      .order('created_at', { ascending: false })
  ]);

  sellerMap = {};
  (sellers || []).forEach(s => { sellerMap[s.user_id] = s; });

  availablePickups = avail || [];
  const mineAll = mine || [];
  myActiveOrders = mineAll.filter(o => !['delivered', 'cancelled'].includes(o.status));
  myCompletedOrders = mineAll.filter(o => o.status === 'delivered');

  const totalEarned = myCompletedOrders.reduce((sum, o) => sum + Number(o.shipping_fee || 0), 0);
  const codTotal = myCompletedOrders
    .filter(o => o.payment_method === 'COD')
    .reduce((sum, o) => sum + Number(o.total_amount || 0), 0);

  document.getElementById('rkpi-available').textContent = availablePickups.length;
  document.getElementById('rkpi-active').textContent = myActiveOrders.length;
  document.getElementById('rkpi-completed').textContent = myCompletedOrders.length;
  document.getElementById('rkpi-earnings').textContent = formatPeso(totalEarned);
  const codEl = document.getElementById('rider-cod-total');
  if (codEl) codEl.textContent = formatPeso(codTotal);

  renderAvailablePickups();
  renderActiveDeliveries();
  renderCompletedHistory();
}

function renderAvailablePickups() {
  const box = document.getElementById('rider-available-list');
  if (!box) return;

  if (!availablePickups.length) {
    box.innerHTML = `<div class="empty-state">No parcel pickup requests right now. Pull or tap Refresh to check again!</div>`;
    return;
  }

  box.innerHTML = availablePickups.map(o => {
    const seller = sellerMap[o.seller_id] || {};
    const items = Array.isArray(o.items) ? o.items : [];
    const qtySum = items.reduce((s, i) => s + Number(i.qty || 1), 0);

    return `
      <div style="border:1.5px solid #bbf7d0;background:#f0fdf4;border-radius:10px;padding:0.95rem;margin-bottom:0.75rem;">
        <div class="row-between">
          <div>
            <strong>Order #${escapeHtml(String(o.id).slice(0, 8).toUpperCase())}</strong>
            <span class="badge status-pending" style="margin-left:0.35rem;">WAITING PICKUP</span>
          </div>
          <div style="text-align:right;">
            <span style="font-size:0.75rem;color:var(--muted);">Delivery Fee Earn:</span>
            <strong style="font-size:1.05rem;color:var(--primary-deep);display:block;">${formatPeso(o.shipping_fee)}</strong>
          </div>
        </div>

        <div style="margin:0.55rem 0;font-size:0.82rem;line-height:1.5;background:#fff;padding:0.65rem;border-radius:8px;border:1px solid var(--border);">
          <div>🏪 <strong>Pickup From:</strong> ${escapeHtml(o.shop_name || seller.shop_name || 'Seller')} — <span style="color:var(--muted);">${escapeHtml(seller.location || 'Ask seller')}</span></div>
          <div>📍 <strong>Deliver To:</strong> ${escapeHtml(o.buyer_name)} — ${escapeHtml(o.delivery_address)}</div>
          <div>📦 <strong>Items:</strong> ${qtySum} pc(s) • <strong>Payment:</strong> ${o.payment_method === 'COD' ? `💵 Collect COD ${formatPeso(o.total_amount)}` : '✅ Paid via QR'}</div>
        </div>

        <div style="display:flex;justify-content:flex-end;">
          <button type="button" class="shop-cta" onclick="acceptPickupOrder('${escapeHtml(o.id)}')">✋ Accept Pickup</button>
        </div>
      </div>
    `;
  }).join('');
}

function renderActiveDeliveries() {
  const box = document.getElementById('rider-active-list');
  if (!box) return;

  if (!myActiveOrders.length) {
    box.innerHTML = `<div class="empty-state">You have no active deliveries. Accept a parcel in Available Pickups!</div>`;
    return;
  }

  box.innerHTML = myActiveOrders.map(o => {
    const seller = sellerMap[o.seller_id] || {};
    const isOut = o.status === 'out_for_delivery' || o.pickup_status === 'picked_up';

    return `
      <div style="border:1.5px solid var(--border);background:#ffffff;border-radius:10px;padding:0.95rem;margin-bottom:0.75rem;">
        <div class="row-between">
          <div>
            <strong>Order #${escapeHtml(String(o.id).slice(0, 8).toUpperCase())}</strong>
            <span class="badge status-${escapeHtml(o.status)}" style="margin-left:0.35rem;">${escapeHtml(String(o.status).replace(/_/g, ' '))}</span>
          </div>
          <strong style="color:var(--primary-dark);">Fee: ${formatPeso(o.shipping_fee)}</strong>
        </div>

        <div style="margin:0.6rem 0;font-size:0.82rem;line-height:1.5;background:#f8fbf9;padding:0.7rem;border-radius:8px;border:1px solid var(--border);">
          <div>🏪 <strong>Shop:</strong> ${escapeHtml(o.shop_name || seller.shop_name || 'Seller')} ${seller.phone ? `(<a href="tel:${escapeHtml(seller.phone)}">${escapeHtml(seller.phone)}</a>)` : ''}</div>
          <div style="color:var(--muted);font-size:0.78rem;">Pickup Address: ${escapeHtml(seller.location || 'See shop info')}</div>
          <hr style="border:none;border-top:1px dashed var(--border);margin:0.45rem 0;" />
          <div>👤 <strong>Buyer:</strong> ${escapeHtml(o.buyer_name)} ${o.buyer_phone ? `(<a href="tel:${escapeHtml(o.buyer_phone)}">${escapeHtml(o.buyer_phone)}</a>)` : ''}</div>
          <div>📍 <strong>Drop-off:</strong> ${escapeHtml(o.delivery_address)}</div>
          <div style="margin-top:0.25rem;">
            ${o.payment_method === 'COD'
              ? `<span class="badge" style="background:#fef3c7;color:#92400e;">💵 Collect Cash (COD): ${formatPeso(o.total_amount)}</span>`
              : `<span class="badge status-delivered">✅ Already Paid via QR</span>`}
          </div>
        </div>

        <div style="display:flex;gap:0.5rem;flex-wrap:wrap;justify-content:flex-end;">
          ${!isOut
            ? `<button type="button" class="shop-cta sm" onclick="markOrderOutForDelivery('${escapeHtml(o.id)}')">🛵 Picked Up &amp; Out for Delivery</button>`
            : `<button type="button" class="success-btn sm" onclick="triggerDeliveredWithPod('${escapeHtml(o.id)}', true)">📸 Upload Photo &amp; Mark Delivered</button>
               <button type="button" class="secondary sm" onclick="triggerDeliveredWithPod('${escapeHtml(o.id)}', false)">✓ Mark Delivered (No Photo)</button>`}
        </div>
      </div>
    `;
  }).join('');
}

function renderCompletedHistory() {
  const box = document.getElementById('rider-earnings-list');
  if (!box) return;

  if (!myCompletedOrders.length) {
    box.innerHTML = `<div class="empty-state">No completed deliveries yet.</div>`;
    return;
  }

  box.innerHTML = myCompletedOrders.map(o => `
    <div style="border-bottom:1px solid var(--border);padding:0.7rem 0;display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap;">
      <div>
        <strong>#${escapeHtml(String(o.id).slice(0, 8).toUpperCase())}</strong> • ${escapeHtml(o.shop_name)} → ${escapeHtml(o.buyer_name)}
        <div style="font-size:0.75rem;color:var(--muted);">${new Date(o.created_at).toLocaleString()} • ${escapeHtml(o.payment_method)}</div>
      </div>
      <div style="text-align:right;">
        <strong style="color:var(--primary-dark);">+${formatPeso(o.shipping_fee)}</strong>
        ${o.proof_of_delivery_url ? `<div style="font-size:0.72rem;"><a href="${escapeHtml(o.proof_of_delivery_url)}" target="_blank">📸 View POD</a></div>` : ''}
      </div>
    </div>
  `).join('');
}

// =========================================================
// RIDER ACTIONS (ACCEPT, OUT FOR DELIVERY, DELIVERED + POD)
// =========================================================
export async function acceptPickupOrder(orderId) {
  if (!supabaseClient || !currentRiderUser || !currentRiderRecord) return;

  const { data: updated, error } = await supabaseClient
    .from('orders')
    .update({
      rider_id: currentRiderUser.id,
      rider_name: currentRiderRecord.full_name,
      rider_phone: currentRiderRecord.phone,
      pickup_status: 'assigned',
      status: 'shipped'
    })
    .eq('id', orderId)
    .eq('pickup_status', 'waiting_pickup')
    .select();

  if (error) return showToast(error.message, 'error');
  if (!updated || !updated.length) {
    showToast('Sorry, another rider already claimed this pickup.', 'warning');
    await loadRiderDashboard();
    return;
  }

  const ord = updated[0];
  const code = String(orderId).slice(0, 8).toUpperCase();
  await notifyUser(ord.seller_id, 'Rider Assigned for Pickup!', `Rider ${currentRiderRecord.full_name} (${currentRiderRecord.phone}) accepted pickup for Order #${code}.`);
  await notifyUser(ord.buyer_id, 'Rider Assigned to Your Order', `Rider ${currentRiderRecord.full_name} will pick up your Order #${code} from ${ord.shop_name}.`);

  showToast('Pickup accepted! Check "My Deliveries" tab.');
  switchRiderTab('active');
  await loadRiderDashboard();
}

export async function markOrderOutForDelivery(orderId) {
  if (!supabaseClient || !currentRiderUser) return;
  const ord = myActiveOrders.find(o => String(o.id) === String(orderId));
  const { error } = await supabaseClient
    .from('orders')
    .update({
      pickup_status: 'picked_up',
      status: 'out_for_delivery'
    })
    .eq('id', orderId)
    .eq('rider_id', currentRiderUser.id);

  if (error) return showToast(error.message, 'error');

  if (ord) {
    const code = String(orderId).slice(0, 8).toUpperCase();
    await notifyUser(ord.buyer_id, 'Parcel Out for Delivery!', `Rider ${currentRiderRecord?.full_name || 'your rider'} is on the way with Order #${code}!`);
    await notifyUser(ord.seller_id, 'Parcel Picked Up by Rider', `Order #${code} has been picked up and is now Out for Delivery.`);
  }

  showToast('Marked as Picked Up & Out for Delivery!');
  await loadRiderDashboard();
}

export async function triggerDeliveredWithPod(orderId, withPhoto = true) {
  if (withPhoto) {
    pendingPodOrderId = orderId;
    const inp = document.getElementById('pod-file-input');
    if (inp) {
      inp.value = '';
      inp.click();
    }
    return;
  }

  if (!confirm('Confirm that this parcel has been delivered and any COD payment collected?')) return;
  await completeDelivery(orderId, null);
}

export async function handlePodFileSelected(event) {
  const file = event.target.files?.[0];
  const orderId = pendingPodOrderId;
  pendingPodOrderId = null;
  if (!file || !orderId) return;

  try {
    showToast('Uploading Proof of Delivery photo...', 'success');
    const podUrl = await uploadCompressedImageToBucket(file, `pod/${currentRiderUser.id}`, 900, 0.78);
    await completeDelivery(orderId, podUrl);
  } catch (err) {
    showToast(err.message || 'Failed to upload proof of delivery.', 'error');
  }
}

async function completeDelivery(orderId, podUrl) {
  if (!supabaseClient || !currentRiderUser) return;
  const ord = myActiveOrders.find(o => String(o.id) === String(orderId));

  const updates = {
    status: 'delivered',
    pickup_status: 'delivered',
    payment_status: 'paid'
  };
  if (podUrl) updates.proof_of_delivery_url = podUrl;

  const { error } = await supabaseClient
    .from('orders')
    .update(updates)
    .eq('id', orderId)
    .eq('rider_id', currentRiderUser.id);

  if (error) return showToast(error.message, 'error');

  if (ord) {
    const code = String(orderId).slice(0, 8).toUpperCase();
    await notifyUser(ord.buyer_id, 'Order Delivered — Rate Your Item', `Your Order #${code} has been delivered by ${currentRiderRecord?.full_name || 'your rider'}!`);
    await notifyUser(ord.seller_id, 'Order Delivered by Rider', `Order #${code} was successfully delivered to ${ord.buyer_name}.`);
  }

  showToast('Delivery completed! Shipping fee added to your earnings.');
  await loadRiderDashboard();
}

window.__riderSubmit = riderHandleAuthSubmit;
Object.assign(window, {
  triggerRiderPwaInstall,
  riderSignInWithGoogle,
  switchRiderAuthTab,
  riderHandleAuthSubmit,
  riderSignOut,
  submitRiderApplication,
  toggleRiderOnlineStatus,
  switchRiderTab,
  loadRiderDashboard,
  acceptPickupOrder,
  markOrderOutForDelivery,
  triggerDeliveredWithPod,
  handlePodFileSelected
});

initRiderPwa();
loadRiderSession();
