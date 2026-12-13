// =========================================================
// AUTHENTICATION, USER SESSION & ROLE BADGES
// =========================================================
import { supabaseClient, state } from './config.js';
import { showToast } from './utils.js';
import { loadMarketplaceData, loadDemoFallbackData } from './marketplace.js';
import { updateCartBadge, loadCartForCurrentUser } from './cart.js';
import {
  loadNotifications,
  loadChatMessages,
  renderNotifications,
  updateChatBadge,
  initRealtimeNotifications,
  stopRealtimeNotifications,
  unsubscribeFromWebPush
} from './chat.js';
import { switchView } from './navigation.js';

const SUPER_ADMIN_EMAILS = ['giboaniel@gmail.com'];
let authMode = 'signin';
var authListenerAttached = false;

export function openAuthModal(mode = 'signin') {
  switchAuthTab(mode);
  document.getElementById('auth-modal')?.classList.remove('hidden');
}

export function closeAuthModal() {
  document.getElementById('auth-modal')?.classList.add('hidden');
}

export function switchAuthTab(mode) {
  authMode = mode;
  document.getElementById('tab-signin')?.classList.toggle('active', mode === 'signin');
  document.getElementById('tab-signup')?.classList.toggle('active', mode === 'signup');
  document.getElementById('signup-name-wrap')?.classList.toggle('hidden', mode !== 'signup');
  const btn = document.getElementById('auth-submit-btn');
  if (btn) btn.textContent = mode === 'signin' ? 'Sign In' : 'Create Account';
}

export async function signInWithGoogle() {
  if (!supabaseClient) return showToast('Configure Supabase URL & Key first.', 'error');
  const { error } = await supabaseClient.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin + window.location.pathname }
  });
  if (error) showToast(error.message, 'error');
}

export async function handleAuthSubmit(e) {
  e.preventDefault();
  if (!supabaseClient) return showToast('Configure Supabase URL & Key first.', 'error');
  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value;
  const fullName = document.getElementById('auth-fullname').value.trim();
  const btn = document.getElementById('auth-submit-btn');
  btn.disabled = true;

  try {
    if (authMode === 'signup') {
      const { data, error } = await supabaseClient.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName || email.split('@')[0] } }
      });
      if (error) throw error;
      const defaultRole = SUPER_ADMIN_EMAILS.includes(email.toLowerCase()) ? 'admin' : 'buyer';
      if (data.user) {
        await supabaseClient.from('profiles').upsert({
          id: data.user.id,
          email,
          full_name: fullName || email.split('@')[0],
          role: defaultRole
        });
      }
      showToast('Account created! You are now signed in.');
      closeAuthModal();
      await loadUserSession();
    } else {
      const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (error) throw error;
      showToast('Welcome back to MarketHub!');
      closeAuthModal();
      await loadUserSession();
    }
  } catch (err) {
    showToast(err.message || 'Authentication failed', 'error');
  } finally {
    btn.disabled = false;
  }
}

function clearSupabaseAuthStorage() {
  try {
    Object.keys(localStorage).forEach((k) => {
      if (k.startsWith('sb-') && k.includes('auth-token')) {
        localStorage.removeItem(k);
      }
    });
    Object.keys(sessionStorage).forEach((k) => {
      if (k.startsWith('sb-') && k.includes('auth-token')) {
        sessionStorage.removeItem(k);
      }
    });
  } catch (_) {}
}

export async function signOut() {
  stopRealtimeNotifications();
  await unsubscribeFromWebPush();

  if (supabaseClient) {
    await supabaseClient.auth.signOut({ scope: 'global' }).catch(() => {});
    await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => {});
  }
  clearSupabaseAuthStorage();

  state.currentUser = null;
  state.currentProfile = null;
  state.currentSellerRecord = null;
  state.notifications = [];
  state.chatMessages = [];
  state.buyerOrders = [];
  state.sellerOrders = [];
  state.adminSellers = [];
  state.adminRiders = [];
  state.adminOrders = [];
  state.appliedCheckoutVoucher = null;
  state.appliedCheckoutVouchers = {};

  loadCartForCurrentUser();
  renderNotifications();
  updateChatBadge();
  updateAuthUI();
  switchView('marketplace');
  showToast('Signed out.');
}

function attachAuthStateWatcher() {
  if (!supabaseClient || authListenerAttached) return;
  authListenerAttached = true;

  supabaseClient.auth.onAuthStateChange(async (event, session) => {
    if (event === 'TOKEN_REFRESHED' && session?.user) {
      state.currentUser = session.user;
    } else if (event === 'SIGNED_OUT') {
      stopRealtimeNotifications();
      clearSupabaseAuthStorage();
      state.currentUser = null;
      state.currentProfile = null;
      state.currentSellerRecord = null;
      state.notifications = [];
      state.chatMessages = [];
      state.appliedCheckoutVoucher = null;
      state.appliedCheckoutVouchers = {};
      loadCartForCurrentUser();
      renderNotifications();
      updateChatBadge();
      updateAuthUI();
    }
  });
}

export async function loadUserSession({ skipMarketplaceReload = false } = {}) {
  if (!supabaseClient) {
    loadCartForCurrentUser();
    loadDemoFallbackData();
    return;
  }

  attachAuthStateWatcher();

  const { data: { session }, error: sessionErr } = await supabaseClient.auth.getSession();

  if (sessionErr) {
    await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => {});
    clearSupabaseAuthStorage();
    state.currentUser = null;
    state.currentProfile = null;
    state.currentSellerRecord = null;
    loadCartForCurrentUser();
    updateAuthUI();
    if (!skipMarketplaceReload) await loadMarketplaceData();
    return;
  }

  state.currentUser = session?.user || null;

  if (state.currentUser) {
    const { data: userData, error: userErr } = await supabaseClient.auth.getUser();
    if (userErr || !userData?.user) {
      const { data: refreshed, error: refreshErr } = await supabaseClient.auth.refreshSession();
      if (refreshErr || !refreshed?.user) {
        await supabaseClient.auth.signOut({ scope: 'local' }).catch(() => {});
        clearSupabaseAuthStorage();
        state.currentUser = null;
        state.currentProfile = null;
        state.currentSellerRecord = null;
        loadCartForCurrentUser();
        updateAuthUI();
        showToast('Session expired. Please sign in again.', 'warning');
        if (!skipMarketplaceReload) await loadMarketplaceData();
        return;
      }
      state.currentUser = refreshed.user;
    }

    const userEmail = (state.currentUser.email || '').toLowerCase();
    const isSuperAdmin = SUPER_ADMIN_EMAILS.includes(userEmail);

    let { data: prof } = await supabaseClient
      .from('profiles')
      .select('*')
      .eq('id', state.currentUser.id)
      .maybeSingle();

    if (!prof) {
      const newProf = {
        id: state.currentUser.id,
        email: state.currentUser.email,
        full_name:
          state.currentUser.user_metadata?.full_name ||
          state.currentUser.user_metadata?.name ||
          state.currentUser.email.split('@')[0],
        role: isSuperAdmin ? 'admin' : 'buyer'
      };
      await supabaseClient.from('profiles').upsert(newProf);
      prof = newProf;
    } else if (isSuperAdmin && prof.role !== 'admin') {
      await supabaseClient.from('profiles').update({ role: 'admin' }).eq('id', state.currentUser.id);
      prof.role = 'admin';
    }

    state.currentProfile = prof;

    const { data: sellerRec } = await supabaseClient
      .from('sellers')
      .select('*')
      .eq('user_id', state.currentUser.id)
      .maybeSingle();
    state.currentSellerRecord = sellerRec || null;

    loadCartForCurrentUser();
    await Promise.all([loadNotifications(), loadChatMessages()]);
    initRealtimeNotifications();
  } else {
    stopRealtimeNotifications();
    state.currentProfile = null;
    state.currentSellerRecord = null;
    loadCartForCurrentUser();
  }

  updateAuthUI();
  if (!skipMarketplaceReload) await loadMarketplaceData();
}

export function updateAuthUI() {
  const loggedIn = !!state.currentUser;
  document.getElementById('auth-btn')?.classList.toggle('hidden', loggedIn);
  document.getElementById('user-pill')?.classList.toggle('hidden', !loggedIn);
  document.getElementById('role-badge')?.classList.toggle('hidden', !loggedIn);
  document.getElementById('nav-orders-btn')?.classList.toggle('hidden', !loggedIn);
  document.getElementById('nav-chat-btn')?.classList.toggle('hidden', !loggedIn);
  document.getElementById('mnav-chat')?.classList.toggle('hidden', !loggedIn);
  document.getElementById('mnav-notif')?.classList.toggle('hidden', !loggedIn);
  document.getElementById('notif-wrapper')?.classList.toggle('hidden', !loggedIn);

  const userEmail = (state.currentUser?.email || '').toLowerCase();
  const role = String(state.currentProfile?.role || 'buyer').trim().toLowerCase();
  const sellerStatus = state.currentSellerRecord?.status;

  const isApprovedSeller = sellerStatus === 'approved' || (role === 'seller' && sellerStatus !== 'suspended' && sellerStatus !== 'rejected');
  const isAdmin = role === 'admin' || SUPER_ADMIN_EMAILS.includes(userEmail);

  document.getElementById('nav-seller-btn')?.classList.toggle('hidden', !(loggedIn && (isApprovedSeller || isAdmin)));
  document.getElementById('mnav-seller')?.classList.toggle('hidden', !(loggedIn && (isApprovedSeller || isAdmin)));
  document.getElementById('nav-apply-seller-btn')?.classList.toggle('hidden', !(loggedIn && !isApprovedSeller && !isAdmin));
  document.getElementById('mobile-nav-apply-seller-btn')?.classList.toggle('hidden', !(loggedIn && !isApprovedSeller && !isAdmin));
  document.getElementById('nav-admin-btn')?.classList.toggle('hidden', !(loggedIn && isAdmin));
  document.getElementById('mnav-admin')?.classList.toggle('hidden', !(loggedIn && isAdmin));

  const applyBtn = document.getElementById('nav-apply-seller-btn');
  const mobileApplyBtn = document.getElementById('mobile-nav-apply-seller-btn');
  if (loggedIn && !isApprovedSeller && !isAdmin) {
    if (applyBtn) {
      if (sellerStatus === 'rejected') {
        applyBtn.innerHTML = '⚠️ Start Selling <span style="background:#ef4444;color:#fff;padding:1px 5px;border-radius:4px;font-size:0.65rem;margin-left:3px;">Rejected</span>';
      } else if (sellerStatus === 'suspended') {
        applyBtn.innerHTML = '⏸ Shop Suspended';
      } else if (sellerStatus === 'pending') {
        applyBtn.innerHTML = '⏳ Application Pending';
      } else {
        applyBtn.textContent = 'Start Selling';
      }
    }
    if (mobileApplyBtn) {
      if (sellerStatus === 'rejected') {
        mobileApplyBtn.innerHTML = '<span>⚠️</span><span>Rejected</span>';
      } else if (sellerStatus === 'suspended') {
        mobileApplyBtn.innerHTML = '<span>⏸</span><span>Suspended</span>';
      } else if (sellerStatus === 'pending') {
        mobileApplyBtn.innerHTML = '<span>⏳</span><span>Pending</span>';
      } else {
        mobileApplyBtn.innerHTML = '<span>🏪</span><span>Sell</span>';
      }
    }
  }

  if (loggedIn) {
    const prof = state.currentProfile || {};
    const display =
      (prof.username && prof.username.trim()) ||
      (prof.full_name && prof.full_name.trim()) ||
      state.currentUser.user_metadata?.full_name ||
      state.currentUser.user_metadata?.name ||
      state.currentUser.email.split('@')[0];

    const nameEl = document.getElementById('user-display-name');
    const avatarEl = document.getElementById('user-avatar-initial');
    if (nameEl) nameEl.textContent = display;
    if (avatarEl) {
      if (prof.avatar_url) {
        avatarEl.innerHTML = `<img src="${prof.avatar_url}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" />`;
      } else {
        avatarEl.textContent = display.charAt(0).toUpperCase();
      }
    }

    const badge = document.getElementById('role-badge');
    if (badge) {
      badge.textContent = isAdmin ? 'ADMIN' : (isApprovedSeller ? 'SELLER' : (sellerStatus === 'suspended' ? 'SUSPENDED' : 'BUYER'));
      badge.className = `badge ${isAdmin ? 'admin' : (isApprovedSeller ? 'seller' : '')}`;
    }
  }
  updateCartBadge();
}

Object.assign(window, {
  openAuthModal,
  closeAuthModal,
  switchAuthTab,
  signInWithGoogle,
  handleAuthSubmit,
  signOut,
  updateAuthUI
});
