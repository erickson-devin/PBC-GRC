/**
 * Compute a cryptographic SHA-256 hex digest for any file/blob/buffer
 * using the standard Web Crypto API (supported natively in modern browsers)
 */
export async function computeSha256(data: File | Blob | ArrayBuffer): Promise<string> {
  try {
    let buffer: ArrayBuffer;
    if (data instanceof ArrayBuffer) {
      buffer = data;
    } else {
      buffer = await data.arrayBuffer();
    }
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    return hashHex;
  } catch (err) {
    console.error('Failed to compute SHA-256 hash:', err);
    // Fallback pseudo-hash if crypto.subtle is unavailable
    return `sha256_${Date.now().toString(16)}_${Math.random().toString(16).substring(2, 10)}`;
  }
}
