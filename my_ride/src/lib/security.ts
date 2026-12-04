import crypto from "crypto";
import axios from "axios";

/**
 * Cryptographically secure numeric OTP generator.
 */
export function generateNumericOtp(digits: 4 | 6 = 6): string {
  const min = 10 ** (digits - 1);
  const max = 10 ** digits;
  return crypto.randomInt(min, max).toString();
}

/**
 * Cryptographically random room identifier for WebRTC Video KYC.
 */
export function generateSecureRoomId(prefix = "kyc"): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

/**
 * Constant-time string comparison for hex digests and secrets.
 */
export function timingSafeEqualStr(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Escape regex metacharacters before passing user input to MongoDB $regex.
 */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Escape HTML entities before interpolating strings into HTML emails.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Validate that an external URL uses http(s) before rendering in links/iframes.
 */
export function isSafeHttpUrl(url?: string | null): boolean {
  if (!url || typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Validate GeoJSON [longitude, latitude] coordinates.
 */
export function isValidCoordinates(coords: unknown): coords is [number, number] {
  if (!Array.isArray(coords) || coords.length !== 2) return false;
  const [lon, lat] = coords;
  return (
    typeof lon === "number" &&
    typeof lat === "number" &&
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    lon >= -180 &&
    lon <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

/**
 * Compute straight-line Haversine distance in kilometers.
 */
export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Compute driving distance (km) via OSRM with Haversine fallback,
 * then calculate fare strictly from server-side vehicle pricing.
 */
export async function computeServerFare(
  baseFare: number | undefined,
  pricePerKM: number | undefined,
  pickUpCoords: [number, number],
  dropCoords: [number, number]
): Promise<{ distanceKm: number; fare: number }> {
  const [pLon, pLat] = pickUpCoords;
  const [dLon, dLat] = dropCoords;

  let distanceKm = Math.max(0.5, haversineKm(pLat, pLon, dLat, dLon) * 1.2);
  try {
    const { data } = await axios.get(
      `https://router.project-osrm.org/route/v1/driving/${pLon},${pLat};${dLon},${dLat}?overview=false`,
      { timeout: 2500 }
    );
    const meters = data?.routes?.[0]?.distance;
    if (typeof meters === "number" && Number.isFinite(meters) && meters >= 0) {
      distanceKm = +(meters / 1000).toFixed(2);
    }
  } catch {
    // Fall back to Haversine road-factor estimate if OSRM is temporarily unreachable
  }

  const safeBase = typeof baseFare === "number" && baseFare > 0 ? baseFare : 30;
  const safePerKm =
    typeof pricePerKM === "number" && pricePerKM > 0 ? pricePerKM : 10;
  const fare = Math.max(1, Math.round(safeBase + safePerKm * distanceKm));
  return { distanceKm, fare };
}

export const IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export const DOC_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

/**
 * Validate uploaded file size, declared MIME type, and file magic bytes.
 */
export async function validateUploadFile(
  file: Blob,
  allowedMimes: Set<string>,
  maxBytes = 5 * 1024 * 1024
): Promise<{ valid: true } | { valid: false; message: string }> {
  if (!file || typeof file.size !== "number" || file.size <= 0) {
    return { valid: false, message: "Empty file uploaded" };
  }
  if (file.size > maxBytes) {
    return {
      valid: false,
      message: `File exceeds maximum size of ${Math.round(maxBytes / (1024 * 1024))}MB`,
    };
  }
  if (!allowedMimes.has(file.type)) {
    return { valid: false, message: "Unsupported file type" };
  }

  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const isJpeg =
    header.length >= 3 &&
    header[0] === 0xff &&
    header[1] === 0xd8 &&
    header[2] === 0xff;
  const isPng =
    header.length >= 4 &&
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47;
  const isWebp =
    header.length >= 12 &&
    header[0] === 0x52 &&
    header[1] === 0x49 &&
    header[2] === 0x46 &&
    header[3] === 0x46 &&
    header[8] === 0x57 &&
    header[9] === 0x45 &&
    header[10] === 0x42 &&
    header[11] === 0x50;
  const isPdf =
    header.length >= 4 &&
    header[0] === 0x25 &&
    header[1] === 0x50 &&
    header[2] === 0x44 &&
    header[3] === 0x46;

  if (file.type === "application/pdf" && !isPdf) {
    return { valid: false, message: "Invalid PDF file signature" };
  }
  if (file.type !== "application/pdf" && !isJpeg && !isPng && !isWebp) {
    return { valid: false, message: "Invalid image file signature" };
  }

  return { valid: true };
}

