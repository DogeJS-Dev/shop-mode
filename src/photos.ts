/**
 * Item photos (0.8, optional): a picture taken or picked on the device is cut to a square, drawn at PHOTO_PX
 * and saved as a JPEG small enough for MAX_PHOTO (quality steps down until it fits). Photos are kept in the
 * shop's database on this device (store "photos", by item id) and in backup files; they are not in CSV files or
 * transfer codes. At most MAX_PHOTOS. Without the database (a browser that blocks it) photos are not offered.
 */
import { MAX_PHOTO } from './store.js';

export const PHOTO_PX = 320;

/** The picked file as a square JPEG data URL of at most MAX_PHOTO characters, or '' when it cannot be used. */
export function photoFrom(file: Blob, px = PHOTO_PX): Promise<string> {
  return new Promise((resolve) => {
    if (file.size > 25 * 1024 * 1024) return resolve('');
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const w0 = img.naturalWidth || px;
        const h0 = img.naturalHeight || px;
        const side = Math.min(w0, h0);
        const c = document.createElement('canvas');
        c.width = px;
        c.height = px;
        const g = c.getContext('2d');
        if (!g) return resolve('');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, px, px);
        g.drawImage(img, (w0 - side) / 2, (h0 - side) / 2, side, side, 0, 0, px, px);
        for (const q of [0.82, 0.72, 0.6, 0.5, 0.4]) {
          const out = c.toDataURL('image/jpeg', q);
          if (out.startsWith('data:image/jpeg') && out.length <= MAX_PHOTO) return resolve(out);
        }
        resolve('');
      } catch {
        resolve('');
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve('');
    };
    img.src = url;
  });
}
