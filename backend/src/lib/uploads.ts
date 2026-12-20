import fs from 'fs';
import path from 'path';

// Files people upload (social images and videos, documents...).
// On Railway the server's own disk is wiped on every deploy, so every file is also kept in the
// database (lib/fileStore.ts) and comes back from there. A Railway volume, if attached, is used as the disk.
const volume = process.env.RAILWAY_VOLUME_MOUNT_PATH;
export const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || volume || path.join(__dirname, '..', '..', 'uploads'));

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
