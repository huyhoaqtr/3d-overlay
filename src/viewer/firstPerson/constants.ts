/** Độ cao mắt so với sàn (m) = chiều cao người xem. */
export const FP_EYE = 1.65;
/** Bậc cao tới mức này (m) thì leo lên được (cầu thang): tia bám sàn bắn từ (chân + FP_STEP). */
export const FP_STEP = 0.6;
/** Chìm nông hơn mức này (m) so với mặt sàn rồi thả Q thì trồi lên sàn. */
export const FP_POP = 1.0;
/** Tốc độ đi bộ cơ bản (m/s) và tốc độ nâng/hạ bằng E/Q (m/s). Shift ×3, +/− đổi hệ số. */
export const FP_WALK_SPEED = 2.5;
export const FP_VERT_SPEED = 2;
/** Góc nhìn dọc và near của camera perspective ở chế độ 1st Person. */
export const FP_FOV = 60;
export const FP_NEAR = 0.05;
/** Độ nhạy quay đầu (rad / pixel) và giới hạn ngẩng/cúi (rad). */
export const FP_LOOK_SENS = 0.004;
export const FP_PITCH_LIMIT = 1.5;
