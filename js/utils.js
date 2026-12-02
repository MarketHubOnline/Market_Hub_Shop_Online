// =========================================================
// SHARED UTILITY, IMAGE COMPRESSION & BUCKET STORAGE HELPERS
// =========================================================
import { supabaseClient, PLACEHOLDER_IMG } from './config.js';

export const STORAGE_BUCKET = 'markethub-images';

export function showToast(msg, type = 'success') {
  const box = document.getElementById('toast-container');
  if (!box) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;

  const textSpan = document.createElement('span');
  textSpan.textContent = msg;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.style.cssText = 'background:transparent;padding:0;color:#fff;font-size:0.9rem;cursor:pointer;';
  closeBtn.textContent = '✕';
  closeBtn.addEventListener('click', () => el.remove());

  el.append(textSpan, closeBtn);
  box.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function formatPeso(num) {
  const n = Number(num || 0);
  return '₱' + n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function getProductImages(prod) {
  const imgs = [];
  if (prod?.image_url) imgs.push(prod.image_url);
  if (Array.isArray(prod?.extra_images)) {
    prod.extra_images.forEach(u => {
      if (u && !imgs.includes(u)) imgs.push(u);
    });
  }
  if (imgs.length === 0) imgs.push(PLACEHOLDER_IMG);
  return imgs.slice(0, 2);
}

export function compressImageToBlob(file, maxDim = 900, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas context unavailable'));
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('Image compression failed'))),
          'image/jpeg',
          quality
        );
      };
      img.onerror = reject;
      img.src = ev.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export async function uploadCompressedImageToBucket(file, folder = 'products', maxDim = 900, quality = 0.78) {
  if (!supabaseClient) throw new Error('Supabase is not configured.');
  const compressedBlob = await compressImageToBlob(file, maxDim, quality);
  const uniqueName = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;

  const { error: uploadError } = await supabaseClient.storage
    .from(STORAGE_BUCKET)
    .upload(uniqueName, compressedBlob, {
      contentType: 'image/jpeg',
      cacheControl: '3600',
      upsert: false
    });

  if (uploadError) throw uploadError;

  const { data } = supabaseClient.storage.from(STORAGE_BUCKET).getPublicUrl(uniqueName);
  return data.publicUrl;
}

export async function deleteImagesFromBucket(urls = []) {
  if (!supabaseClient || !Array.isArray(urls)) return;
  const marker = `/object/public/${STORAGE_BUCKET}/`;
  const filePaths = urls
    .filter(u => typeof u === 'string' && u.includes(marker))
    .map(u => decodeURIComponent(u.split(marker)[1].split('?')[0]));

  if (filePaths.length > 0) {
    await supabaseClient.storage.from(STORAGE_BUCKET).remove(filePaths).catch(() => {});
  }
}
