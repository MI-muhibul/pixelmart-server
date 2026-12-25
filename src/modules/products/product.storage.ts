import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import { AppError } from "../../middlewares/errorHandler.js";

export const PRIVATE_UPLOAD_DIR = process.env.VERCEL
  ? path.join("/tmp", "private_uploads")
  : path.resolve(process.cwd(), "private_uploads");

const ALLOWED_EXTENSIONS = new Set([
  ".zip",
  ".rar",
  ".7z",
  ".pdf",
  ".fig",
  ".psd",
  ".ai",
  ".sketch",
  ".pptx",
  ".key",
  ".svg",
  ".json",
  ".html",
  ".mp4",
]);

function ensureUploadDir() {
  if (!fs.existsSync(PRIVATE_UPLOAD_DIR)) {
    fs.mkdirSync(PRIVATE_UPLOAD_DIR, { recursive: true });
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    ensureUploadDir();
    cb(null, PRIVATE_UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomUUID()}${ext}`);
  },
});

export const uploadProductFile = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB max
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(
        new AppError(
          400,
          `Unsupported file type (${ext}). Allowed: ${Array.from(ALLOWED_EXTENSIONS).join(", ")}`,
        ),
      );
      return;
    }
    cb(null, true);
  },
});

export function resolvePrivateFilePath(storageKey: string): string {
  // Prevent path traversal: only allow a single filename segment.
  const safeName = path.basename(storageKey);
  return path.join(PRIVATE_UPLOAD_DIR, safeName);
}
