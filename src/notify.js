// Daily practice reminder (works while the app tab/PWA is open; a closed browser can't notify
// without a push server). The notification text is fixed: no user data, no key.
import { localDate, isClockTime } from "./dates.js";

/** Pure decision: should the reminder fire right now? */
export function shouldFire({ now, time, enabled, practicedToday, lastFiredDate }) {
  if (!enabled || practicedToday) return false;
  if (!isClockTime(time)) return false;
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  const target = Number(m[1]) * 60 + Number(m[2]);
  const current = now.getHours() * 60 + now.getMinutes();
  return current >= target && lastFiredDate !== localDate(now);
}

export function permission() {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

/** Must be called from a user gesture (button click). */
export async function requestPermission() {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.requestPermission();
}

export function startReminder({ getSettings, hasPracticedToday, markFired, intervalMs = 30_000 }) {
  const tick = () => {
    const s = getSettings();
    const now = new Date();
    if (
      shouldFire({
        now,
        time: s.reminderTime,
        enabled: s.reminderEnabled,
        practicedToday: hasPracticedToday(),
        lastFiredDate: s.lastReminderDate,
      })
    ) {
      markFired(localDate(now));
      if (permission() === "granted") {
        new Notification("Time for your Japanese practice", {
          body: "Complete at least one scenario today to keep your streak going.",
          tag: "daily-japanese-practice",
        });
      }
    }
  };
  tick();
  const id = setInterval(tick, intervalMs);
  return () => clearInterval(id);
}
