// =========================================================
// VIEW ROUTING, ACCOUNT CENTER ROUTING & PWA HANDLERS
// =========================================================
import { state } from './config.js';
import { showToast } from './utils.js';
import { loadSellerDashboard } from './seller.js';
import { loadAdminDashboard } from './admin.js';
import { loadBuyerOrders, openAccountTab } from './orders.js';
import { renderProducts } from './marketplace.js';

export function initPwaHandlers() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    const btn = document.getElementById('pwa-install-btn');
    if (btn) btn.classList.remove('hidden');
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

export async function triggerPwaInstall() {
  if (!state.deferredInstallPrompt) return;
  state.deferredInstallPrompt.prompt();
  await state.deferredInstallPrompt.userChoice;
  state.deferredInstallPrompt = null;
  document.getElementById('pwa-install-btn')?.classList.add('hidden');
}

export async function switchView(viewName, subTab = null) {
  ['view-marketplace', 'view-product-detail', 'view-seller', 'view-admin', 'view-orders'].forEach(id => {
    document.getElementById(id)?.classList.add('hidden');
  });
  document.getElementById(`view-${viewName}`)?.classList.remove('hidden');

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
  switchView
});
