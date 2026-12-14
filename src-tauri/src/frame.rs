use std::sync::Mutex;
use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

const RADIUS: f64 = 20.0;
// NetEase Cloud Music opens at 1056x752 logical pixels (ratio 1.404:1) on
// ordinary 16:9 displays; keep at most 93% of the work area when it fits.
const DEFAULT_WIDTH: f64 = 1056.0;
const DEFAULT_HEIGHT: f64 = 752.0;
const MAX_FILL: f64 = 0.93;

#[derive(Debug, PartialEq)]
struct Bounds {
    size: PhysicalSize<u32>,
    minimum: PhysicalSize<u32>,
    origin: PhysicalPosition<i32>,
}

fn bounds(origin: PhysicalPosition<i32>, area: PhysicalSize<u32>, dpi: f64) -> Bounds {
    let (width, height) = (DEFAULT_WIDTH * dpi, DEFAULT_HEIGHT * dpi);
    let scale = 1.0_f64
        .min(area.width as f64 * MAX_FILL / width)
        .min(area.height as f64 * MAX_FILL / height);
    let size = PhysicalSize::new(
        (width * scale).round().max(1.) as u32,
        (height * scale).round().max(1.) as u32,
    );
    Bounds {
        size,
        minimum: PhysicalSize::new(
            size.width.min((820. * dpi).round() as u32),
            size.height.min((500. * dpi).round() as u32),
        ),
        origin: PhysicalPosition::new(
            origin.x + (area.width.saturating_sub(size.width) / 2) as i32,
            origin.y + (area.height.saturating_sub(size.height) / 2) as i32,
        ),
    }
}

pub fn fit_to_monitor(win: &WebviewWindow) -> tauri::Result<()> {
    let monitor = match win.current_monitor()? {
        Some(m) => m,
        None => match win.primary_monitor()? {
            Some(m) => m,
            None => return Ok(()),
        },
    };
    let work = monitor.work_area();
    if work.size.width == 0 || work.size.height == 0 {
        return Ok(());
    }
    let frame = bounds(work.position, work.size, monitor.scale_factor());
    win.set_min_size(Some(frame.minimum))?;
    win.set_size(frame.size)?;
    win.set_position(frame.origin)
}

#[link(name = "gdi32")]
extern "system" {
    fn CreateRoundRectRgn(
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
        width: i32,
        height: i32,
    ) -> isize;
    fn DeleteObject(object: isize) -> i32;
}
#[link(name = "user32")]
extern "system" {
    fn SetWindowRgn(hwnd: isize, region: isize, redraw: i32) -> i32;
}
pub fn attach(win: &WebviewWindow) {
    let w = win.clone();
    let last = Mutex::new(None);
    let refresh = move || {
        let (Ok(hwnd), Ok(size), Ok(scale), Ok(maximized)) =
            (w.hwnd(), w.outer_size(), w.scale_factor(), w.is_maximized())
        else {
            return;
        };
        if size.width == 0 || size.height == 0 {
            return;
        }
        let diameter = if maximized || w.is_fullscreen().unwrap_or(false) {
            0
        } else {
            (2. * RADIUS * scale).round() as i32
        };
        let key = (size.width, size.height, diameter);
        {
            let Ok(mut old) = last.lock() else { return };
            if *old == Some(key) {
                return;
            }
            *old = Some(key);
        }
        // Windows owns the region after success. A failed assignment leaves ownership here.
        unsafe {
            let r = if diameter == 0 {
                0
            } else {
                CreateRoundRectRgn(
                    0,
                    0,
                    size.width as i32 + 1,
                    size.height as i32 + 1,
                    diameter,
                    diameter,
                )
            };
            if SetWindowRgn(hwnd.0 as isize, r, 1) == 0 && r != 0 {
                DeleteObject(r);
            }
        }
    };
    refresh();
    win.on_window_event(move |e| {
        if matches!(
            e,
            WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
        ) {
            refresh()
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn opens_like_netease_and_centers_on_secondary_monitor() {
        let area = PhysicalSize::new(1920, 1020);
        let b = bounds(PhysicalPosition::new(-1920, 40), area, 1.25);
        assert_eq!(b.size, PhysicalSize::new(1320, 940));
        assert_eq!(b.origin, PhysicalPosition::new(-1620, 80));
        assert_eq!(b.minimum, PhysicalSize::new(1025, 625));
    }

    #[test]
    fn keeps_proportions_even_when_the_usual_minimum_wont_fit() {
        let ratio = DEFAULT_WIDTH / DEFAULT_HEIGHT;
        for (w, h, dpi) in [
            (1280, 672, 1.5),
            (1366, 728, 1.0),
            (3440, 1380, 1.25),
            (1080, 1860, 1.5),
            (3840, 2056, 2.0),
        ] {
            let b = bounds(PhysicalPosition::new(0, 0), PhysicalSize::new(w, h), dpi);
            assert!(b.minimum.width <= b.size.width && b.minimum.height <= b.size.height);
            assert!((b.size.width as f64 / b.size.height as f64 - ratio).abs() < 0.01);
            assert!(b.size.width as f64 <= w as f64 * MAX_FILL + 1.);
            assert!(b.size.height as f64 <= h as f64 * MAX_FILL + 1.);
            assert!(b.origin.x > 0 && b.origin.y > 0);
        }
    }

    #[test]
    fn stays_at_the_netease_size_on_a_1080p_screen() {
        let b = bounds(PhysicalPosition::new(0, 0), PhysicalSize::new(1920, 1040), 1.0);
        assert_eq!(b.size, PhysicalSize::new(1056, 752));
        assert_eq!(b.origin, PhysicalPosition::new(432, 144));
    }
}
