import 'reflect-metadata';
import { BookingNotifications } from './booking/booking-notifications';
import { createApp } from './bootstrap';

async function main() {
  // No development dotenv files or AWS instance credentials on Hetzner.
  if (!process.env.CALENDAR_STORAGE_URL || !process.env.CALENDAR_STORAGE_TOKEN) {
    throw new Error('Hetzner storage must be configured');
  }
  const app = await createApp();
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 9471), '0.0.0.0');
  if (process.env.BOOKING_WORKER === 'enabled') {
    const notices = app.get(BookingNotifications);
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try { await notices.drain(); }
      catch { console.error('[Booking] Scheduled delivery needs review'); }
      finally { running = false; }
    };
    setInterval(tick, 60_000).unref();
    void tick();
    console.log('[Booking] Minute worker enabled');
  }
  console.log('Cloud Calendars API ready');
}
void main();
