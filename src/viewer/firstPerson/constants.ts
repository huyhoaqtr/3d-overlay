/** Model có bán kính (cạnh lớn nhất của hộp bao, m) từ ngần này trở lên thì coi là công trình cỡ thật (người = 1.65 m);
 *  model nhỏ hơn thì người, tốc độ, bậc leo… co tỉ lệ theo (xem `fpScaleFor`) để đi bộ không "ảo". */
export const FP_REF_RADIUS = 20;
export const FP_MIN_SCALE = 1e-4;
/** Hệ số co theo cỡ model (≤ 1). */
export const fpScaleFor = (modelRadius: number) => Math.min(1, Math.max(FP_MIN_SCALE, modelRadius / FP_REF_RADIUS));

/** Các hằng bên dưới là kích thước ở cỡ thật (m); nhân với `c.state.fpScale` khi dùng. */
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
export const FP_NEAR = 0.1;   // độ phân giải độ sâu tỉ lệ với near: 0.05 → 0.1 giảm nửa chớp mặt ở sát tường
/** Độ nhạy quay đầu (rad / pixel) và giới hạn ngẩng/cúi (rad). */
export const FP_LOOK_SENS = 0.004;
export const FP_PITCH_LIMIT = 1.5;
