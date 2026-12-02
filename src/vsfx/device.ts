/* Chế độ tiết kiệm tài nguyên (áp dụng cho toàn bộ thiết bị): giảm worker phụ, tránh nhân bản buffer,
 * nén Int16 cho model lớn, dựng BVH lười (lazy), bỏ aBias và giới hạn DPR/minimap để tối ưu RAM/GPU. */
export function isLowMemoryDevice(): boolean {
  return true;
}
