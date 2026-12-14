// =========================================================
// NOTIFICATIONS, REALTIME MOBILE ALERTS, LIVE CHAT & APP BOOTSTRAP
// =========================================================
import { supabaseClient, state, VAPID_PUBLIC_KEY } from './config.js';
import { escapeHtml, uploadCompressedImageToBucket, showToast } from './utils.js';
import { openAuthModal, loadUserSession } from './auth.js';
import { initPwaHandlers } from './navigation.js';
import { initCategoriesUI, loadMarketplaceData } from './marketplace.js';
import './productDetail.js';
import './cart.js';
import './checkout.js';
import './orders.js';
import './seller.js';
import './admin.js';

let pendingChatImageFile = null;
let pendingChatPreviewUrl = '';
let chatPollTimer = null;
let realtimeNotifChannel = null;
let realtimeMsgChannel = null;

function normalizeChannel(ch) {
  return ch === 'seller_admin' ? 'seller_admin' : 'buyer_seller';
}

function isMessageHiddenForMe(m) {
  if (!state.currentUser || !m) return true;
  if (m.sender_id === state.currentUser.id && m.hidden_for_sender === true) return true;
  if (m.receiver_id === state.currentUser.id && m.hidden_for_receiver === true) return true;
  return false;
}

function getVisibleMessages(channel = null) {
  const list = (state.chatMessages || []).filter(m => !isMessageHiddenForMe(m));
  if (!channel) return list;
  const target = normalizeChannel(channel);
  return list.filter(m => normalizeChannel(m.chat_channel) === target);
}

// =========================================================
// DEVICE / MOBILE PWA NOTIFICATION HELPER
// =========================================================
export async function showDeviceNotification(title, body, url = './index.html', tag = 'markethub-notif') {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const options = {
    body: body || '',
    icon: './icon-192.png',
    badge: './badge-96.png',
    tag,
    renotify: true,
    vibrate: [200, 100, 200],
    data: { url }
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title || 'MarketHub', options);
        return;
      }
    }
    new Notification(title || 'MarketHub', options);
  } catch (err) {
    console.warn('Device notification skipped:', err?.message || err);
  }
}


function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function subscribeToWebPush() {
  if (!supabaseClient || !state.currentUser) return { ok: false, reason: 'Please sign in first.' };
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ok: false, reason: 'PushManager not supported (use Chrome/Edge or Add to Home Screen on iOS).' };
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return { ok: false, reason: 'Notification permission not granted.' };
  }
  if (!VAPID_PUBLIC_KEY || VAPID_PUBLIC_KEY.includes('PASTE_YOUR_VAPID')) {
    return { ok: false, reason: 'VAPID_PUBLIC_KEY missing in config.js.' };
  }

  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
      });
    }
    const json = sub.toJSON();
    if (!json?.endpoint || !json?.keys?.p256dh || !json?.keys?.auth) {
      return { ok: false, reason: 'Incomplete push subscription keys from browser.' };
    }

    const { error } = await supabaseClient.from('push_subscriptions').upsert(
      {
        user_id: state.currentUser.id,
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
        user_agent: navigator.userAgent?.slice(0, 240) || '',
        updated_at: new Date().toISOString()
      },
      { onConflict: 'user_id,endpoint' }
    );
    if (error) {
      console.warn('push_subscriptions upsert error:', error.message);
      return { ok: false, reason: `DB error: ${error.message}` };
    }
    return { ok: true };
  } catch (err) {
    console.warn('subscribeToWebPush error:', err?.message || err);
    return { ok: false, reason: err?.message || 'Push subscription failed.' };
  }
}

export async function isCurrentAccountPushRegistered() {
  if (!supabaseClient || !state.currentUser) return false;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub?.endpoint) return false;
    const { data, error } = await supabaseClient
      .from('push_subscriptions')
      .select('endpoint')
      .eq('user_id', state.currentUser.id)
      .eq('endpoint', sub.endpoint)
      .maybeSingle();
    if (error) return false;
    return Boolean(data?.endpoint);
  } catch (_) {
    return false;
  }
}

export async function unsubscribeFromWebPush() {
  if (!supabaseClient || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await supabaseClient
        .from('push_subscriptions')
        .delete()
        .eq('endpoint', sub.endpoint)
        .catch(() => {});
    }
  } catch (_) {}
}

export async function requestMobileNotifPermission(showConfirmAlert = true) {
  if (!('Notification' in window)) {
    if (showConfirmAlert) showToast('Notifications are not supported on this browser.', 'warning');
    return 'unsupported';
  }

  const perm = await Notification.requestPermission();
  if (perm === 'granted') {
    const pushRes = await subscribeToWebPush();
    if (showConfirmAlert) {
      if (pushRes?.ok) {
        showToast('Mobile notifications enabled & device registered!');
      } else {
        showToast(`Notifications are ON, but push DB registration failed: ${pushRes?.reason || 'Unknown error'}`, 'warning');
      }
      await showDeviceNotification(
        '🔔 MarketHub Notifications Active',
        'You will now receive alerts for orders, delivery status, chat messages, and shop vouchers.',
        './index.html',
        'markethub-notif-enabled'
      );
    }
  } else if (perm === 'denied' && showConfirmAlert) {
    showToast('Notifications blocked. Enable them in your browser/phone Settings.', 'warning');
  }
  return perm;
}

// =========================================================
// SUPABASE REALTIME SUBSCRIPTIONS (NOTIFICATIONS & CHAT)
// =========================================================
export function stopRealtimeNotifications() {
  if (!supabaseClient) return;
  if (realtimeNotifChannel) {
    supabaseClient.removeChannel(realtimeNotifChannel);
    realtimeNotifChannel = null;
  }
  if (realtimeMsgChannel) {
    supabaseClient.removeChannel(realtimeMsgChannel);
    realtimeMsgChannel = null;
  }
}

export function initRealtimeNotifications() {
  if (!supabaseClient || !state.currentUser) return;
  stopRealtimeNotifications();
  subscribeToWebPush();

  const uid = state.currentUser.id;

  realtimeNotifChannel = supabaseClient
    .channel(`mh-notifs-${uid}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` },
      (payload) => {
        const n = payload?.new;
        if (!n) return;

        const alreadyExists = (state.notifications || []).some(item => String(item.id) === String(n.id));
        if (!alreadyExists) {
          state.notifications = [n, ...(state.notifications || [])].slice(0, 25);
          renderNotifications();
        }

        showToast(`🔔 ${n.title || 'New Notification'}`);
        showDeviceNotification(
          n.title || 'MarketHub Alert',
          n.message || '',
          './index.html',
          `mh-notif-${n.id || Date.now()}`
        );
      }
    )
    .subscribe();

  realtimeMsgChannel = supabaseClient
    .channel(`mh-msgs-${uid}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'messages', filter: `receiver_id=eq.${uid}` },
      (payload) => {
        const m = payload?.new;
        if (!m) return;

        const alreadyExists = (state.chatMessages || []).some(item => String(item.id) === String(m.id));
        if (!alreadyExists) {
          state.chatMessages = [...(state.chatMessages || []), m];
          updateChatBadge();
          renderChatThreads();
        }

        const chatModalOpen = !document.getElementById('chat-modal')?.classList.contains('hidden');
        const viewingSamePartner = chatModalOpen && String(state.activeChatPartnerId) === String(m.sender_id);

        if (viewingSamePartner) {
          renderActiveChatFeed(true);
        } else {
          const sender = m.sender_name || 'MarketHub Member';
          const body = m.content ? m.content.slice(0, 120) : '📷 Sent an image / receipt';
          showToast(`💬 ${sender}: ${body}`);
          showDeviceNotification(
            `💬 New Message from ${sender}`,
            body,
            './index.html',
            `mh-chat-${m.sender_id}`
          );
        }
      }
    )
    .subscribe();
}

// =========================================================
// NOTIFICATIONS
// =========================================================
function getNotifClearedAtKey() {
  return state.currentUser?.id
    ? `markethub_notif_cleared_at_${state.currentUser.id}`
    : null;
}

export async function createNotification(userId, title, message, url = './index.html') {
  if (!supabaseClient || !userId) return;
  try {
    await supabaseClient.from('notifications').insert({
      user_id: userId,
      title,
      message,
      is_read: false
    });

    // Trigger background Web Push via Supabase Edge Function (works even when app is closed)
    supabaseClient.functions
      .invoke('send-push', {
        body: { user_id: userId, title, body: message, url }
      })
      .catch(() => {});
  } catch (err) {
    console.warn('createNotification error:', err?.message || err);
  }
}

export async function loadNotifications() {
  if (!supabaseClient || !state.currentUser) {
    state.notifications = [];
    renderNotifications();
    return;
  }

  const { data } = await supabaseClient
    .from('notifications')
    .select('*')
    .eq('user_id', state.currentUser.id)
    .order('created_at', { ascending: false })
    .limit(25);

  const clearedKey = getNotifClearedAtKey();
  const clearedAtStr = clearedKey ? localStorage.getItem(clearedKey) : null;
  const clearedAtMs = clearedAtStr ? new Date(clearedAtStr).getTime() : 0;

  state.notifications = (data || []).filter(n => {
    if (!clearedAtMs) return true;
    return new Date(n.created_at).getTime() > clearedAtMs;
  });

  renderNotifications();
}

export function renderNotifications() {
  const unread = state.notifications.filter(n => !n.is_read).length;
  ['notif-badge', 'mobile-notif-badge', 'me-notif-badge'].forEach(id => {
    const b = document.getElementById(id);
    if (b) {
      b.textContent = unread;
      b.classList.toggle('hidden', unread === 0);
    }
  });

  const htmlContent = !state.notifications.length
    ? `<div style="padding:1rem;text-align:center;color:var(--muted);font-size:0.82rem;">No notifications yet.</div>`
    : state.notifications.map(n => `
        <div class="notif-item ${n.is_read ? '' : 'unread'}" onclick="markNotificationRead('${escapeHtml(n.id)}')">
          <div class="notif-item-top">
            <span class="notif-title">${escapeHtml(n.title)}</span>
            <span class="notif-time">${new Date(n.created_at).toLocaleDateString()}</span>
          </div>
          <div class="notif-desc">${escapeHtml(n.message)}</div>
        </div>
      `).join('');

  const list = document.getElementById('notif-list');
  if (list) list.innerHTML = htmlContent;
  const mobileList = document.getElementById('mobile-notif-list');
  if (mobileList) mobileList.innerHTML = htmlContent;
}

export function openMobileNotifModal() {
  if (!state.currentUser) return openAuthModal('signin');
  loadNotifications();
  document.getElementById('mobile-notif-modal')?.classList.remove('hidden');
}

export function closeMobileNotifModal() {
  document.getElementById('mobile-notif-modal')?.classList.add('hidden');
}

export function toggleNotifDropdown(e) {
  e.stopPropagation();
  document.getElementById('notif-dropdown')?.classList.toggle('hidden');
}

export async function markNotificationRead(id) {
  if (!supabaseClient) return;
  await supabaseClient.from('notifications').update({ is_read: true }).eq('id', id);
  await loadNotifications();
}

export async function markAllNotificationsRead() {
  if (!supabaseClient || !state.currentUser) return;
  await supabaseClient.from('notifications').update({ is_read: true }).eq('user_id', state.currentUser.id);
  await loadNotifications();
}

export async function clearAllNotifications() {
  if (!supabaseClient || !state.currentUser) return;
  if (!state.notifications.length) {
    return showToast('Notification history is already empty.', 'warning');
  }
  if (!confirm('Clear all your notification history permanently?')) return;

  // Save cleared timestamp locally so old items never reappear even if DB DELETE RLS is missing
  const clearedKey = getNotifClearedAtKey();
  if (clearedKey) {
    localStorage.setItem(clearedKey, new Date().toISOString());
  }

  const { data: deletedRows, error } = await supabaseClient
    .from('notifications')
    .delete()
    .eq('user_id', state.currentUser.id)
    .select('id');

  if (error) {
    console.warn('Notification delete error:', error.message);
  }

  // Fallback: if RLS blocked DELETE (0 rows deleted), mark all as read in DB
  if (error || !deletedRows || deletedRows.length === 0) {
    await supabaseClient
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', state.currentUser.id)
      .catch(() => {});
  }

  state.notifications = [];
  renderNotifications();
  showToast('Notification history cleared!');
}

// =========================================================
// LIVE CHAT BADGES, CHANNEL TABS & POLLING
// =========================================================
export function updateChatBadge() {
  const visible = getVisibleMessages();
  const unreadBuyerSeller = state.currentUser
    ? visible.filter(m => m.receiver_id === state.currentUser.id && m.is_read === false && normalizeChannel(m.chat_channel) === 'buyer_seller').length
    : 0;
  const unreadSellerAdmin = state.currentUser
    ? visible.filter(m => m.receiver_id === state.currentUser.id && m.is_read === false && normalizeChannel(m.chat_channel) === 'seller_admin').length
    : 0;
  const totalUnread = unreadBuyerSeller + unreadSellerAdmin;

  const badge = document.getElementById('header-chat-badge');
  if (badge) {
    badge.textContent = totalUnread;
    badge.classList.toggle('hidden', totalUnread === 0);
  }

  const bsBadge = document.getElementById('chat-tab-badge-buyer-seller');
  if (bsBadge) {
    bsBadge.textContent = unreadBuyerSeller;
    bsBadge.classList.toggle('hidden', unreadBuyerSeller === 0);
  }

  const saBadge = document.getElementById('chat-tab-badge-seller-admin');
  if (saBadge) {
    saBadge.textContent = unreadSellerAdmin;
    saBadge.classList.toggle('hidden', unreadSellerAdmin === 0);
  }
}

function updateChatChannelTabsUI() {
  const ch = normalizeChannel(state.activeChatChannel);
  document.getElementById('chat-tab-buyer-seller')?.classList.toggle('active', ch === 'buyer_seller');
  document.getElementById('chat-tab-seller-admin')?.classList.toggle('active', ch === 'seller_admin');

  const role = String(state.currentProfile?.role || 'buyer').toLowerCase();
  const isAdmin = role === 'admin' || (state.currentUser?.email || '').toLowerCase() === 'giboaniel@gmail.com';
  const isSeller = state.currentSellerRecord?.status === 'approved' || role === 'seller';
  const hasAdminMsgs = getVisibleMessages('seller_admin').length > 0;

  const adminTabBtn = document.getElementById('chat-tab-seller-admin');
  if (adminTabBtn) {
    adminTabBtn.classList.toggle('hidden', !(isAdmin || isSeller || hasAdminMsgs || ch === 'seller_admin'));
  }

  const subEl = document.getElementById('chat-modal-sub');
  if (subEl) {
    subEl.textContent = ch === 'seller_admin'
      ? 'Seller ↔ Admin Support Channel'
      : 'Buyer ↔ Seller Store Chat';
  }
}

function startChatPolling() {
  stopChatPolling();
  chatPollTimer = setInterval(() => {
    const modal = document.getElementById('chat-modal');
    if (modal && !modal.classList.contains('hidden') && state.currentUser) {
      loadChatMessages();
    }
  }, 5000);
}

function stopChatPolling() {
  if (chatPollTimer) {
    clearInterval(chatPollTimer);
    chatPollTimer = null;
  }
}

async function markThreadMessagesRead(partnerId, channel = state.activeChatChannel) {
  if (!supabaseClient || !state.currentUser || !partnerId) return;
  const targetChannel = normalizeChannel(channel);
  const hasUnread = (state.chatMessages || []).some(
    m =>
      !isMessageHiddenForMe(m) &&
      m.sender_id === partnerId &&
      m.receiver_id === state.currentUser.id &&
      m.is_read === false &&
      normalizeChannel(m.chat_channel) === targetChannel
  );
  if (!hasUnread) return;

  await supabaseClient
    .from('messages')
    .update({ is_read: true })
    .eq('sender_id', partnerId)
    .eq('receiver_id', state.currentUser.id)
    .eq('chat_channel', targetChannel)
    .eq('is_read', false);

  state.chatMessages = (state.chatMessages || []).map(m =>
    (m.sender_id === partnerId &&
      m.receiver_id === state.currentUser.id &&
      normalizeChannel(m.chat_channel) === targetChannel)
      ? { ...m, is_read: true }
      : m
  );
  updateChatBadge();
}

export async function loadChatMessages() {
  if (!supabaseClient || !state.currentUser) return;
  const { data, error } = await supabaseClient
    .from('messages')
    .select('*')
    .or(`sender_id.eq.${state.currentUser.id},receiver_id.eq.${state.currentUser.id}`)
    .order('created_at', { ascending: true });

  if (error) {
    console.error('loadChatMessages error:', error);
    return;
  }

  state.chatMessages = data || [];
  updateChatBadge();
  updateChatChannelTabsUI();
  renderChatThreads();

  if (state.activeChatPartnerId) {
    await markThreadMessagesRead(state.activeChatPartnerId, state.activeChatChannel);
    renderActiveChatFeed(false);
  }
}

// =========================================================
// OPEN / SWITCH / CLOSE CHAT
// =========================================================
export async function openChatHub(channel = null) {
  if (!state.currentUser) return openAuthModal('signin');
  if (channel) {
    state.activeChatChannel = normalizeChannel(channel);
  } else if (!state.activeChatChannel) {
    state.activeChatChannel = 'buyer_seller';
  }

  document.getElementById('chat-modal')?.classList.remove('hidden');
  updateChatChannelTabsUI();
  await loadChatMessages();

  if (!state.activeChatPartnerId) {
    const channelMsgs = getVisibleMessages(state.activeChatChannel);
    if (channelMsgs.length) {
      const latest = channelMsgs[channelMsgs.length - 1];
      const otherId = latest.sender_id === state.currentUser.id ? latest.receiver_id : latest.sender_id;
      const otherName = latest.sender_id === state.currentUser.id
        ? (latest.receiver_name || 'User')
        : (latest.sender_name || 'User');
      await selectChatThread(otherId, otherName);
    } else {
      renderActiveChatFeed();
    }
  }

  startChatPolling();
}

export async function openDirectChat(partnerId, partnerName, productContext = '', channel = 'buyer_seller') {
  if (!state.currentUser) return openAuthModal('signin');
  if (!partnerId) {
    return showToast('Cannot start chat: recipient account ID is missing.', 'warning');
  }
  if (partnerId === state.currentUser.id) {
    return showToast('You cannot chat with yourself.', 'warning');
  }

  state.activeChatChannel = normalizeChannel(channel);
  state.activeChatPartnerId = partnerId;
  state.activeChatPartnerName = partnerName || 'User';

  const titleEl = document.getElementById('chat-modal-title');
  if (titleEl) {
    titleEl.textContent = state.activeChatChannel === 'seller_admin'
      ? `🛡️ Admin Support: ${state.activeChatPartnerName}`
      : `💬 Chat with ${state.activeChatPartnerName}`;
  }

  const inputEl = document.getElementById('chat-message-input');
  if (inputEl && productContext) {
    inputEl.value = `Hi! Is "${productContext}" still available?`;
  }

  document.getElementById('chat-modal')?.classList.remove('hidden');
  updateChatChannelTabsUI();
  await loadChatMessages();
  renderChatThreads();
  renderActiveChatFeed();
  startChatPolling();
}

export async function openSellerToAdminChat() {
  if (!state.currentUser) return openAuthModal('signin');
  if (!supabaseClient) return showToast('Supabase is not configured.', 'error');

  let { data: adminProf, error } = await supabaseClient
    .from('profiles')
    .select('id, full_name, username, email')
    .eq('role', 'admin')
    .neq('id', state.currentUser.id)
    .limit(1)
    .maybeSingle();

  if (!adminProf && !error) {
    const fallback = await supabaseClient
      .from('profiles')
      .select('id, full_name, username, email')
      .eq('email', 'giboaniel@gmail.com')
      .maybeSingle();
    adminProf = fallback.data;
  }

  if (!adminProf?.id) {
    return showToast('No Admin account found yet. Ask the admin to sign in once.', 'warning');
  }

  if (adminProf.id === state.currentUser.id) {
    return openChatHub('seller_admin');
  }

  const adminName = adminProf.full_name || adminProf.username || 'MarketHub Admin';
  await openDirectChat(adminProf.id, adminName, '', 'seller_admin');
}

export async function switchChatChannel(channel) {
  state.activeChatChannel = normalizeChannel(channel);
  state.activeChatPartnerId = null;
  state.activeChatPartnerName = '';
  clearChatAttachment();
  updateChatChannelTabsUI();

  const channelMsgs = getVisibleMessages(state.activeChatChannel);
  if (channelMsgs.length) {
    const latest = channelMsgs[channelMsgs.length - 1];
    const otherId = latest.sender_id === state.currentUser.id ? latest.receiver_id : latest.sender_id;
    const otherName = latest.sender_id === state.currentUser.id
      ? (latest.receiver_name || 'User')
      : (latest.sender_name || 'User');
    await selectChatThread(otherId, otherName);
  } else {
    const titleEl = document.getElementById('chat-modal-title');
    if (titleEl) {
      titleEl.textContent = state.activeChatChannel === 'seller_admin'
        ? '🛡️ Seller ↔ Admin Support'
        : '💬 MarketHub Messages';
    }
    renderChatThreads();
    renderActiveChatFeed();
  }
}

export function closeChatModal() {
  stopChatPolling();
  document.getElementById('chat-modal')?.classList.add('hidden');
}

// =========================================================
// RENDER THREADS & MESSAGE FEED
// =========================================================
export function renderChatThreads() {
  const col = document.getElementById('chat-threads-list');
  if (!col || !state.currentUser) return;

  const ch = normalizeChannel(state.activeChatChannel);
  const channelMsgs = getVisibleMessages(ch);
  const partners = new Map();

  channelMsgs.forEach(m => {
    const otherId = m.sender_id === state.currentUser.id ? m.receiver_id : m.sender_id;
    const rawName = m.sender_id === state.currentUser.id ? m.receiver_name : m.sender_name;
    const shopMatch = ch === 'buyer_seller' ? state.allSellers.find(s => s.user_id === otherId) : null;
    const fallbackName = ch === 'seller_admin' ? 'Admin / Seller' : (shopMatch?.shop_name || 'Member');
    const existing = partners.get(otherId);
    const resolvedName = (rawName && rawName !== 'Member') ? rawName : (existing?.name || fallbackName);

    const previewText = m.content
      ? m.content
      : (m.attachment_url ? '📷 Sent an image / receipt' : '');

    const prevUnread = existing?.unread || 0;
    const addUnread = (m.receiver_id === state.currentUser.id && m.is_read === false) ? 1 : 0;

    partners.set(otherId, {
      id: otherId,
      name: resolvedName,
      lastMsg: previewText,
      unread: prevUnread + addUnread
    });
  });

  if (state.activeChatPartnerId && !partners.has(state.activeChatPartnerId)) {
    const shop = ch === 'buyer_seller' ? state.allSellers.find(s => s.user_id === state.activeChatPartnerId) : null;
    partners.set(state.activeChatPartnerId, {
      id: state.activeChatPartnerId,
      name: state.activeChatPartnerName || shop?.shop_name || (ch === 'seller_admin' ? 'MarketHub Admin' : 'Member'),
      lastMsg: 'Start a conversation',
      unread: 0
    });
  }

  if (!partners.size) {
    col.innerHTML = ch === 'seller_admin'
      ? `<div style="padding:0.9rem;font-size:0.78rem;color:var(--muted);">No Seller ↔ Admin messages yet.</div>`
      : `<div style="padding:0.9rem;font-size:0.78rem;color:var(--muted);">No Buyer ↔ Seller conversations yet.</div>`;
    return;
  }

  col.innerHTML = Array.from(partners.values()).map(p => `
    <div
      class="chat-thread-item ${state.activeChatPartnerId === p.id ? 'active' : ''}"
      data-partner-id="${escapeHtml(p.id)}"
      data-partner-name="${escapeHtml(p.name)}"
      onclick="selectChatThread(this.dataset.partnerId, this.dataset.partnerName)"
    >
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.35rem;">
        <strong style="font-size:0.83rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(p.name)}</strong>
        ${p.unread > 0 ? `<span class="notif-badge" style="flex-shrink:0;">${p.unread}</span>` : ''}
      </div>
      <span style="font-size:0.73rem;color:var(--muted);display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:0.12rem;">${escapeHtml(p.lastMsg)}</span>
    </div>
  `).join('');
}

export async function selectChatThread(partnerId, partnerName) {
  if (!partnerId) return;
  state.activeChatPartnerId = partnerId;
  state.activeChatPartnerName = partnerName || 'User';

  const titleEl = document.getElementById('chat-modal-title');
  if (titleEl) {
    titleEl.textContent = normalizeChannel(state.activeChatChannel) === 'seller_admin'
      ? `🛡️ Admin Support: ${state.activeChatPartnerName}`
      : `💬 Chat with ${state.activeChatPartnerName}`;
  }

  await markThreadMessagesRead(partnerId, state.activeChatChannel);
  renderChatThreads();
  renderActiveChatFeed(true);
}

export function renderActiveChatFeed(forceScroll = true) {
  const feed = document.getElementById('chat-messages-feed');
  const toolbar = document.getElementById('chat-thread-toolbar');
  const activeNameEl = document.getElementById('chat-active-partner-label');
  if (!feed || !state.currentUser) return;

  const ch = normalizeChannel(state.activeChatChannel);

  if (!state.activeChatPartnerId) {
    if (toolbar) toolbar.classList.add('hidden');
    feed.innerHTML = `<div style="text-align:center;color:var(--muted);font-size:0.82rem;margin-top:2rem;">Select a conversation on the left to start messaging.</div>`;
    return;
  }

  if (toolbar) toolbar.classList.remove('hidden');
  if (activeNameEl) {
    const channelLabel = ch === 'seller_admin' ? 'Seller ↔ Admin' : 'Buyer ↔ Seller';
    activeNameEl.textContent = `${state.activeChatPartnerName || 'Conversation'} (${channelLabel})`;
  }

  const threadMsgs = getVisibleMessages(ch).filter(m =>
    (m.sender_id === state.currentUser.id && m.receiver_id === state.activeChatPartnerId) ||
    (m.sender_id === state.activeChatPartnerId && m.receiver_id === state.currentUser.id)
  );

  if (!threadMsgs.length) {
    feed.innerHTML = `<div style="text-align:center;color:var(--muted);font-size:0.82rem;margin-top:2rem;">No messages yet. Send a message or attach a receipt photo below!</div>`;
    return;
  }

  const wasNearBottom = (feed.scrollHeight - feed.scrollTop - feed.clientHeight) < 80;
  const prevScrollTop = feed.scrollTop;

  feed.innerHTML = threadMsgs.map(m => {
    const isMine = m.sender_id === state.currentUser.id;
    const imgHtml = m.attachment_url
      ? `<img src="${escapeHtml(m.attachment_url)}" alt="Attachment" class="chat-attachment-img" data-img-src="${escapeHtml(m.attachment_url)}" onclick="openQrZoom('Chat Image / Receipt', this.dataset.imgSrc)" />`
      : '';
    const textHtml = m.content
      ? `<div style="white-space:pre-wrap;">${escapeHtml(m.content)}</div>`
      : '';

    return `
      <div class="chat-bubble ${isMine ? 'mine' : 'theirs'}">
        ${imgHtml}
        ${textHtml}
        <span class="chat-bubble-meta">${new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      </div>
    `;
  }).join('');

  if (forceScroll || wasNearBottom) {
    feed.scrollTop = feed.scrollHeight;
  } else {
    feed.scrollTop = prevScrollTop;
  }
}

// =========================================================
// IMAGE ATTACHMENT IN LIVE CHAT (RECEIPTS / PHOTOS)
// =========================================================
export function triggerChatImagePicker() {
  document.getElementById('chat-image-input')?.click();
}

export function handleChatImageSelect(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  if (pendingChatPreviewUrl) {
    URL.revokeObjectURL(pendingChatPreviewUrl);
  }
  pendingChatImageFile = file;
  pendingChatPreviewUrl = URL.createObjectURL(file);

  const previewWrap = document.getElementById('chat-attachment-preview');
  const previewImg = document.getElementById('chat-attachment-thumb');
  const previewName = document.getElementById('chat-attachment-name');

  if (previewImg) previewImg.src = pendingChatPreviewUrl;
  if (previewName) previewName.textContent = file.name || 'Receipt image ready';
  previewWrap?.classList.remove('hidden');
}

export function clearChatAttachment() {
  if (pendingChatPreviewUrl) {
    URL.revokeObjectURL(pendingChatPreviewUrl);
  }
  pendingChatImageFile = null;
  pendingChatPreviewUrl = '';
  const input = document.getElementById('chat-image-input');
  if (input) input.value = '';
  document.getElementById('chat-attachment-preview')?.classList.add('hidden');
}

// =========================================================
// SEND MESSAGE (WITH OPTIONAL IMAGE ATTACHMENT)
// =========================================================
export async function sendChatMessage(e) {
  e.preventDefault();
  if (!supabaseClient || !state.currentUser) return openAuthModal('signin');
  if (!state.activeChatPartnerId) {
    return showToast('Please select a conversation first.', 'warning');
  }

  const input = document.getElementById('chat-message-input');
  const sendBtn = document.getElementById('chat-send-btn');
  const content = (input?.value || '').trim();

  if (!content && !pendingChatImageFile) return;

  if (sendBtn) sendBtn.disabled = true;

  try {
    let attachmentUrl = null;
    if (pendingChatImageFile) {
      showToast('Uploading image attachment...', 'success');
      attachmentUrl = await uploadCompressedImageToBucket(
        pendingChatImageFile,
        `chat/${state.currentUser.id}`,
        1100,
        0.82
      );
    }

    const ch = normalizeChannel(state.activeChatChannel);
    const role = String(state.currentProfile?.role || 'buyer').toLowerCase();
    const isAdmin = role === 'admin' || (state.currentUser.email || '').toLowerCase() === 'giboaniel@gmail.com';

    let myName = state.currentProfile?.full_name || state.currentProfile?.username || state.currentUser.email.split('@')[0];
    if (ch === 'buyer_seller' && state.currentSellerRecord?.status === 'approved') {
      const partnerIsSeller = state.allSellers.some(s => s.user_id === state.activeChatPartnerId);
      if (!partnerIsSeller || state.currentSellerRecord?.shop_name) {
        myName = state.currentSellerRecord?.shop_name || myName;
      }
    } else if (ch === 'seller_admin') {
      myName = isAdmin
        ? 'MarketHub Admin'
        : (state.currentSellerRecord?.shop_name || myName);
    }

    const shop = state.allSellers.find(s => s.user_id === state.activeChatPartnerId);
    const receiverName = state.activeChatPartnerName || shop?.shop_name || (ch === 'seller_admin' ? 'MarketHub Admin' : 'Buyer');

    const payload = {
      sender_id: state.currentUser.id,
      sender_name: myName,
      receiver_id: state.activeChatPartnerId,
      receiver_name: receiverName,
      content: content || '',
      attachment_url: attachmentUrl,
      chat_channel: ch
    };

    const { error } = await supabaseClient.from('messages').insert(payload);
    if (error) throw error;

    await createNotification(
      state.activeChatPartnerId,
      `💬 New Message from ${myName}`,
      content ? content.slice(0, 120) : '📷 Sent an image / receipt.'
    );

    if (input) input.value = '';
    clearChatAttachment();
    await loadChatMessages();
    renderActiveChatFeed(true);
  } catch (err) {
    showToast(err.message || 'Failed to send message.', 'error');
  } finally {
    if (sendBtn) sendBtn.disabled = false;
  }
}

// =========================================================
// PER-USER DELETE CHAT HISTORY (KANYA-KANYA)
// =========================================================
export async function deleteActiveChatHistory() {
  if (!supabaseClient || !state.currentUser || !state.activeChatPartnerId) return;

  const ch = normalizeChannel(state.activeChatChannel);
  const partnerName = state.activeChatPartnerName || 'this user';

  if (!confirm(`Delete your chat history with "${partnerName}"?\n\nNote: This only deletes the conversation from YOUR view—the other person keeps their own copy.`)) {
    return;
  }

  try {
    const me = state.currentUser.id;
    const them = state.activeChatPartnerId;

    const { error: err1 } = await supabaseClient
      .from('messages')
      .update({ hidden_for_sender: true })
      .eq('sender_id', me)
      .eq('receiver_id', them)
      .eq('chat_channel', ch);

    if (err1) throw err1;

    const { error: err2 } = await supabaseClient
      .from('messages')
      .update({ hidden_for_receiver: true })
      .eq('sender_id', them)
      .eq('receiver_id', me)
      .eq('chat_channel', ch);

    if (err2) throw err2;

    state.chatMessages = (state.chatMessages || []).map(m => {
      if (normalizeChannel(m.chat_channel) !== ch) return m;
      if (m.sender_id === me && m.receiver_id === them) return { ...m, hidden_for_sender: true };
      if (m.sender_id === them && m.receiver_id === me) return { ...m, hidden_for_receiver: true };
      return m;
    });

    updateChatBadge();
    renderChatThreads();
    renderActiveChatFeed();
    showToast('Chat history deleted from your view!');
  } catch (err) {
    showToast(err.message || 'Failed to delete chat history.', 'error');
  }
}

Object.assign(window, {
  showDeviceNotification,
  requestMobileNotifPermission,
  isCurrentAccountPushRegistered,
  subscribeToWebPush,
  unsubscribeFromWebPush,
  toggleNotifDropdown,
  openMobileNotifModal,
  closeMobileNotifModal,
  markNotificationRead,
  markAllNotificationsRead,
  clearAllNotifications,
  openChatHub,
  openDirectChat,
  openSellerToAdminChat,
  switchChatChannel,
  closeChatModal,
  selectChatThread,
  triggerChatImagePicker,
  handleChatImageSelect,
  clearChatAttachment,
  sendChatMessage,
  deleteActiveChatHistory
});

// =========================================================
// BOOTSTRAP APPLICATION
// =========================================================
initPwaHandlers();
initCategoriesUI();
loadMarketplaceData();
loadUserSession({ skipMarketplaceReload: true });
