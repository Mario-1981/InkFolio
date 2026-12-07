#![no_std]

//! OneNode Ink Engine (Rust -> WebAssembly)
//! Exports linear-memory geometry kernels for variable-width pressure ribbon tessellation
//! and fast segment hit-testing for stroke eraser & lasso tools.
//! Build with: `cargo build --target wasm32-unknown-unknown --release`

use core::panic::PanicInfo;

#[panic_handler]
fn panic(_info: &PanicInfo) -> ! {
    loop {}
}

#[inline(always)]
fn sqrt_f32(x: f32) -> f32 {
    if x <= 0.0 {
        return 0.0;
    }
    // Fast Newton-Raphson square root (compatible with no_std wasm32)
    let mut g = x * 0.5 + 0.5;
    g = 0.5 * (g + x / g);
    g = 0.5 * (g + x / g);
    g = 0.5 * (g + x / g);
    g = 0.5 * (g + x / g);
    g
}

/// Tessellates input stroke points `[x, y, pressure]` at `in_ptr` into a triangle-strip
/// ribbon of 2D vertices `[x, y]` at `out_ptr`, ready for direct WebGPU vertex buffer upload.
/// Returns the number of generated 2D vertices (`count * 2`).
#[no_mangle]
pub unsafe extern "C" fn tessellate_ribbon(
    in_ptr: *const f32,
    count: usize,
    base_width: f32,
    out_ptr: *mut f32,
) -> usize {
    if count < 2 {
        return 0;
    }

    let mut out_idx = 0usize;

    for i in 0..count {
        let cx = *in_ptr.add(i * 3);
        let cy = *in_ptr.add(i * 3 + 1);
        let cp = *in_ptr.add(i * 3 + 2);

        let prev_i = if i == 0 { 0 } else { i - 1 };
        let next_i = if i + 1 >= count { count - 1 } else { i + 1 };

        let px = *in_ptr.add(prev_i * 3);
        let py = *in_ptr.add(prev_i * 3 + 1);
        let nx = *in_ptr.add(next_i * 3);
        let ny = *in_ptr.add(next_i * 3 + 1);

        let dx = nx - px;
        let dy = ny - py;
        let len = sqrt_f32(dx * dx + dy * dy);

        let (norm_x, norm_y) = if len > 0.0001 {
            (-dy / len, dx / len)
        } else {
            (0.0, 1.0)
        };

        let clamped_p = if cp < 0.15 {
            0.15
        } else if cp > 1.0 {
            1.0
        } else {
            cp
        };
        let half_w = base_width * 0.5 * (0.35 + 0.85 * clamped_p);

        // Left vertex
        *out_ptr.add(out_idx) = cx + norm_x * half_w;
        *out_ptr.add(out_idx + 1) = cy + norm_y * half_w;
        // Right vertex
        *out_ptr.add(out_idx + 2) = cx - norm_x * half_w;
        *out_ptr.add(out_idx + 3) = cy - norm_y * half_w;

        out_idx += 4;
    }

    count * 2
}

/// Checks if point `(qx, qy)` is within squared radius `radius_sq` of any segment
/// in `[x, y, pressure]` buffer at `in_ptr`. Returns 1 if hit, 0 otherwise.
#[no_mangle]
pub unsafe extern "C" fn hit_test_segments(
    in_ptr: *const f32,
    count: usize,
    qx: f32,
    qy: f32,
    radius_sq: f32,
) -> i32 {
    if count == 0 {
        return 0;
    }
    if count == 1 {
        let dx = qx - *in_ptr;
        let dy = qy - *in_ptr.add(1);
        return if dx * dx + dy * dy <= radius_sq { 1 } else { 0 };
    }

    for i in 0..(count - 1) {
        let ax = *in_ptr.add(i * 3);
        let ay = *in_ptr.add(i * 3 + 1);
        let bx = *in_ptr.add((i + 1) * 3);
        let by = *in_ptr.add((i + 1) * 3 + 1);

        let abx = bx - ax;
        let aby = by - ay;
        let ab_len_sq = abx * abx + aby * aby;

        let t = if ab_len_sq <= 0.00001 {
            0.0
        } else {
            let proj = ((qx - ax) * abx + (qy - ay) * aby) / ab_len_sq;
            if proj < 0.0 {
                0.0
            } else if proj > 1.0 {
                1.0
            } else {
                proj
            }
        };

        let closest_x = ax + abx * t;
        let closest_y = ay + aby * t;
        let dx = qx - closest_x;
        let dy = qy - closest_y;
        if dx * dx + dy * dy <= radius_sq {
            return 1;
        }
    }

    0
}
