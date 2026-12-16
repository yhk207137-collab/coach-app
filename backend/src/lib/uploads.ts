import fs from 'fs';
import path from 'path';

// Files people upload (social images and videos, documents...).
// On Railway the server's own disk is wiped on every deploy; a volume (a disk that stays) keeps them.
// When a volume is attached, Railway names its path in RAILWAY_VOLUME_MOUNT_PATH and the files go there.
const volume = process.env.RAILWAY_VOLUME_MOUNT_PATH;
export const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || volume || path.join(__dirname, '..', '..', 'uploads'));
/** False when the files live on a disk that a deploy wipes. */
export const uploadsKept = !!(process.env.UPLOAD_DIR || volume || !process.env.RAILWAY_ENVIRONMENT);

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
