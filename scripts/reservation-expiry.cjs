const { setTimeout: delay } = require('node:timers/promises');

const secret = process.env.RESERVATION_EXPIRY_SECRET;
const target = new URL('/api/internal/reservation-expiry', process.env.NEARSTOCK_APP_URL || 'http://127.0.0.1:3000');
const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname);
if (!secret || (!isLocal && target.protocol !== 'https:')) {
  console.error('Configure RESERVATION_EXPIRY_SECRET and an HTTPS or local NEARSTOCK_APP_URL.');
  process.exit(1);
}

async function run() {
  for (;;) {
    let ok = false;
    try {
      const response = await fetch(target, {
        method: 'POST', headers: { authorization: `Bearer ${secret}` },
        signal: AbortSignal.timeout(45_000), redirect: 'error',
      });
      const result = await response.json();
      ok = response.ok;
      if (!response.ok) console.error('Reservation expiry returned', response.status, result.error ?? result.failed);
      else if (result.expired > 0) console.log('Expired reservations:', result.expired);
    } catch (error) {
      console.error('Reservation expiry request failed:', error.message);
    }
    if (process.argv.includes('--once')) { process.exitCode = ok ? 0 : 1; break; }
    await delay(60_000);
  }
}
void run();
