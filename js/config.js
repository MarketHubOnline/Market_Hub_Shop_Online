// =========================================================
// SUPABASE CONFIGURATION, CONSTANTS & SHARED STATE
// =========================================================
export const SUPABASE_URL = 'https://bitgjlitbtntueoemukz.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_oabcYDwri95eL_BCmMEqvA_A-1XfaQB';

// Replace with your generated VAPID Public Key (keep Private Key only in Supabase Edge Function Secrets)
export const VAPID_PUBLIC_KEY = 'BEw49duPSncuR80iu0nZYIadoFKLKLsncxImeDrAlrERX9W62b4pl40jmO_XdqPTS7nT88OoqYQ8E_QNNI8DlIk';

export const supabaseClient = (window.supabase && SUPABASE_URL.startsWith('https://'))
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

export const COMMISSION_RATE = 0.10;
export const COMMISSION_EXEMPT_SELLER_IDS = [];

export const DELIVERY_ZONES = [
  {
    id: 'zone1',
    label: 'Zone 1 — Roxas Public Market / Poblacion & Nearby (0–3.5 km • Base ₱40)',
    baseFee: 40,
    barangays: ['Paclasan', 'Bagumbayan', 'San Isidro', 'Dangay', 'Odiong']
  },
  {
    id: 'zone2',
    label: 'Zone 2 — Mid-Distance Roxas Barangays (4–9 km from Market • Base ₱65)',
    baseFee: 65,
    barangays: ['Cantil', 'San Jose', 'San Aquilino', 'Victoria', 'San Miguel', 'Libertad', 'Libtong', 'Uyao']
  },
  {
    id: 'zone3',
    label: 'Zone 3 — Far / Upland Roxas Barangays (10–14 km from Market • Base ₱95)',
    baseFee: 95,
    barangays: ['Little Tanauan', 'Mabuhay', 'Maraska', 'San Mariano']
  },
  {
    id: 'zone4',
    label: 'Zone 4 — Remote Upland & Neighboring Towns (15+ km from Market • Base ₱130)',
    baseFee: 130,
    barangays: ['San Rafael', 'Happy Valley', 'San Vicente', 'Mansalay', 'Bongabong']
  }
];

export const ROXAS_BARANGAYS = [
  { name: 'Paclasan (Poblacion)', zoneId: 'zone1', km: 0.5 },
  { name: 'Bagumbayan (Poblacion)', zoneId: 'zone1', km: 1.0 },
  { name: 'San Isidro', zoneId: 'zone1', km: 2.0 },
  { name: 'Dangay', zoneId: 'zone1', km: 2.2 },
  { name: 'Odiong', zoneId: 'zone1', km: 3.5 },
  { name: 'Cantil', zoneId: 'zone2', km: 4.5 },
  { name: 'San Jose', zoneId: 'zone2', km: 5.0 },
  { name: 'San Aquilino', zoneId: 'zone2', km: 5.1 },
  { name: 'Victoria', zoneId: 'zone2', km: 5.9 },
  { name: 'San Miguel', zoneId: 'zone2', km: 7.4 },
  { name: 'Libertad', zoneId: 'zone2', km: 7.7 },
  { name: 'Libtong', zoneId: 'zone2', km: 8.4 },
  { name: 'Uyao', zoneId: 'zone2', km: 8.4 },
  { name: 'Little Tanauan', zoneId: 'zone3', km: 10.0 },
  { name: 'Mabuhay', zoneId: 'zone3', km: 11.0 },
  { name: 'Maraska', zoneId: 'zone3', km: 13.6 },
  { name: 'San Mariano', zoneId: 'zone3', km: 13.7 },
  { name: 'San Rafael', zoneId: 'zone4', km: 17.7 },
  { name: 'Happy Valley', zoneId: 'zone4', km: 17.7 },
  { name: 'San Vicente', zoneId: 'zone4', km: 19.7 }
];

export function getZoneIdForBarangay(barangayInput = '') {
  const clean = String(barangayInput || '').trim().toLowerCase();
  if (!clean) return null;
  for (const z of DELIVERY_ZONES) {
    if (z.barangays.some(b => clean.includes(b.toLowerCase()))) {
      return z.id;
    }
  }
  return null;
}

export const WEIGHT_FREE_LIMIT_KG = 3;
export const WEIGHT_EXTRA_FEE_PER_KG = 10;
export const BULKY_SURCHARGES = {
  standard: 0,
  medium: 25,
  heavy: 50
};

export function getDeliveryZoneById(zoneId = 'zone1') {
  return DELIVERY_ZONES.find(z => z.id === zoneId) || DELIVERY_ZONES[0];
}

export function getSellerCommissionRate(sellerId) {
  if (!sellerId) return COMMISSION_RATE;
  if (COMMISSION_EXEMPT_SELLER_IDS.includes(String(sellerId))) return 0;
  const sellerRec =
    (state.currentSellerRecord && String(state.currentSellerRecord.user_id) === String(sellerId)
      ? state.currentSellerRecord
      : null) ||
    (state.allSellers || []).find(s => String(s.user_id) === String(sellerId)) ||
    (state.adminSellers || []).find(s => String(s.user_id) === String(sellerId));
  if (sellerRec?.is_commission_exempt === true) return 0;
  return COMMISSION_RATE;
}

export const CATEGORIES = [
  'All Categories',
  'Fresh Produce & Farm',
  'Groceries & Pantry',
  'Frozen Food & Meat',
  'Snacks & Pasalubong',
  'Home & Living',
  'Health & Beauty'
];

export const PLACEHOLDER_IMG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='400' viewBox='0 0 400 400'%3E%3Crect width='400' height='400' fill='%23f0fdf4'/%3E%3Ctext x='50%25' y='48%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='44'%3E🌿📦%3C/text%3E%3Ctext x='50%25' y='62%25' dominant-baseline='middle' text-anchor='middle' font-family='sans-serif' font-size='15' fill='%2315803d'%3EMarketHub Item%3C/text%3E%3C/svg%3E";

export const state = {
  currentUser: null,
  currentProfile: null,
  currentSellerRecord: null,
  allProducts: [],
  allSellers: [],
  allReviews: [],
  sellerOrders: [],
  buyerOrders: [],
  adminSellers: [],
  adminRiders: [],
  adminOrders: [],
  notifications: [],
  chatMessages: [],
  activeChatChannel: 'buyer_seller',
  activeChatPartnerId: null,
  activeChatPartnerName: '',
  cart: JSON.parse(localStorage.getItem('markethub_cart_guest') || '[]'),
  appliedCheckoutVoucher: null,
  appliedCheckoutVouchers: {},
  selectedCategory: 'All Categories',
  selectedShopId: 'all',
  sortMode: 'popular',
  priceSortMode: '',
  activePdpProduct: null,
  reviewStarFilter: 'all',
  selectedReviewStars: 5,
  selectedPaymentMethod: 'COD',
  productPhotoSlots: [null, null],
  tempBarangayRules: [],
  tempSellerQrUrl: '',
  tempShopLogoUrl: '',
  incomePieChartInstance: null,
  deferredInstallPrompt: null
};
