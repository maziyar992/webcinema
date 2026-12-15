// ============================================================
// ابزارهای URL و اعتبارسنجی ورودی
// ============================================================

export const supportedExtensions = [".mp4", ".webm", ".mkv"];

/** فقط http/https قبول؛ پروتکل‌های خطرناک (javascript: و…) رد می‌شوند. */
export function safeUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

/** پسوند فایل ویدئو را از مسیر URL استخراج می‌کند. */
export function fileKind(url) {
  try {
    const path = new URL(url).pathname.toLowerCase();
    return supportedExtensions.find((ext) => path.endsWith(ext)) || "unknown";
  } catch {
    return "unknown";
  }
}

/** نام نمایشی: حذف فاصله‌های تکراری + سقف ۲۴ کاراکتر */
export function cleanName(value) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, 24);
}

/** کد اتاق تصادفی ۶ کاراکتری */
export function makeRoomId() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}
