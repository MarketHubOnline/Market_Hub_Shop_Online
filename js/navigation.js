// =========================================================
// VIEW ROUTING, ACCOUNT CENTER ROUTING & PWA HANDLERS
// =========================================================
import { state } from './config.js';
import { showToast } from './utils.js';
import { loadSellerDashboard } from './seller.js';
import { loadAdminDashboard } from './admin.js';
import { loadBuyerOrders, openAccountTab } from './orders.js';
import { renderProducts } from './marketplace.js';

function isMobilePhoneDevice() {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
}

function isPwaInstalled() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true ||
    localStorage.getItem('markethub_pwa_installed') === '1'
  );
}

export function updatePwaInstallBtnVisibility() {
  const btn = document.getElementById('pwa-install-btn');
  if (!btn) return;
  const shouldShow = isMobilePhoneDevice() && !isPwaInstalled();
  btn.classList.toggle('hidden', !shouldShow);
}

export function initPwaHandlers() {
  updatePwaInstallBtnVisibility();

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    localStorage.removeItem('markethub_pwa_installed');
    updatePwaInstallBtnVisibility();
  });

  window.addEventListener('appinstalled', () => {
    state.deferredInstallPrompt = null;
    localStorage.setItem('markethub_pwa_installed', '1');
    updatePwaInstallBtnVisibility();
    showToast('MarketHub app installed!');
  });

  if ('serviceWorker' in navigator) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    navigator.serviceWorker.register('sw.js').then((reg) => {
      reg.update().catch(() => {});
    }).catch(() => {});
  }

  document.addEventListener('click', () => {
    document.getElementById('notif-dropdown')?.classList.add('hidden');
  });
}

export function closePwaInstallGuide() {
  document.getElementById('pwa-install-guide-modal')?.classList.add('hidden');
}

export async function triggerPwaInstall() {
  if (state.deferredInstallPrompt) {
    state.deferredInstallPrompt.prompt();
    const choice = await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    if (choice?.outcome === 'accepted') {
      localStorage.setItem('markethub_pwa_installed', '1');
      updatePwaInstallBtnVisibility();
    }
    return;
  }

  const body = document.getElementById('pwa-install-guide-body');
  const modal = document.getElementById('pwa-install-guide-modal');
  if (!body || !modal) return;

  const ua = navigator.userAgent || '';
  const isInAppBrowser = /FBAN|FBAV|Messenger|Instagram|TikTok/i.test(ua);
  const isIos = /iPhone|iPad|iPod/i.test(ua);

  if (isInAppBrowser) {
    body.innerHTML = `
      <div style="background:#fffbeb;border:1px solid #fde68a;padding:0.75rem;border-radius:8px;margin-bottom:0.65rem;color:#92400e;">
        You are currently using the <strong>Messenger / Facebook in-app browser</strong>.
      </div>
      <ol style="padding-left:1.2rem;margin:0;display:flex;flex-direction:column;gap:0.45rem;">
        <li>Tap <strong>⋯</strong> or <strong>⋮</strong> at the top or bottom of the screen.</li>
        <li>Select <strong>"Open in Chrome"</strong> or <strong>"Open in Safari"</strong>.</li>
        <li>Once opened in Chrome or Safari, tap the <strong>📲 Install</strong> button next to the search bar again.</li>
      </ol>
    `;
  } else if (isIos) {
    body.innerHTML = `
      <ol style="padding-left:1.2rem;margin:0;display:flex;flex-direction:column;gap:0.5rem;">
        <li>Tap the <strong>Share</strong> icon (<strong>⬆️</strong>) at the bottom of Safari.</li>
        <li>Scroll down and select <strong>"Add to Home Screen"</strong>.</li>
        <li>Tap <strong>"Add"</strong> in the top-right corner to add MarketHub to your home screen.</li>
      </ol>
    `;
  } else {
    body.innerHTML = `
      <ol style="padding-left:1.2rem;margin:0;display:flex;flex-direction:column;gap:0.5rem;">
        <li>Tap <strong>⋮</strong> (3-dots menu) in the top-right corner of Chrome.</li>
        <li>Select <strong>"Install app"</strong> or <strong>"Add to Home screen"</strong>.</li>
        <li>Tap <strong>"Install"</strong> to add the MarketHub app to your phone.</li>
      </ol>
    `;
  }

  modal.classList.remove('hidden');
}

export async function switchView(viewName, subTab = null) {
  ['view-marketplace', 'view-product-detail', 'view-seller', 'view-admin', 'view-orders'].forEach(id => {
    document.getElementById(id)?.classList.add('hidden');
  });
  document.getElementById(`view-${viewName}`)?.classList.remove('hidden');
  document.body.classList.toggle('me-tab-active', viewName === 'orders');

  document.querySelectorAll('[data-mobile-view]').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-mobile-view') === viewName);
  });

  window.scrollTo({ top: 0, behavior: 'smooth' });

  try {
    if (viewName === 'marketplace' && state.allProducts?.length) renderProducts();
    if (viewName === 'seller') await loadSellerDashboard();
    if (viewName === 'admin') await loadAdminDashboard();
    if (viewName === 'orders') {
      openAccountTab(subTab || 'hub');
      await loadBuyerOrders();
    }
  } catch (err) {
    console.error(`Error loading ${viewName}:`, err);
    showToast(`Failed to load ${viewName} view.`, 'error');
  }
}

Object.assign(window, {
  triggerPwaInstall,
  closePwaInstallGuide,
  switchView
});
