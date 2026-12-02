const webpush = require('web-push');

let settings = null;

function invalid(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function configure(nextSettings = {}) {
  const { vapidSubject = '', vapidPublicKey = '', vapidPrivateKey = '' } = nextSettings;
  if (!vapidSubject || !vapidPublicKey || !vapidPrivateKey) {
    settings = null;
    return false;
  }
  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  settings = { vapidPublicKey };
  return true;
}

function isEnabled() { return Boolean(settings); }
function publicKey() { return settings?.vapidPublicKey || null; }

function normalizeSubscription(subscription) {
  const endpoint = String(subscription?.endpoint || '').trim();
  const p256dh = String(subscription?.keys?.p256dh || '').trim();
  const auth = String(subscription?.keys?.auth || '').trim();
  if (!endpoint || endpoint.length > 4096 || !p256dh || p256dh.length > 512 || !auth || auth.length > 256) {
    throw invalid('This browser did not provide a valid phone-notification subscription.');
  }
  try {
    if (new URL(endpoint).protocol !== 'https:') throw new Error('not HTTPS');
  } catch {
    throw invalid('This browser provided an invalid phone-notification endpoint.');
  }
  return { endpoint, p256dh, auth };
}

async function saveSubscription(db, userId, subscription) {
  const { endpoint, p256dh, auth } = normalizeSubscription(subscription);
  await db.prepare(`INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth) VALUES(?,?,?,?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,updated_at=datetime('now')`)
    .run(userId, endpoint, p256dh, auth);
}

async function removeSubscription(db, userId, endpoint) {
  if (!endpoint || String(endpoint).length > 4096) throw invalid('Choose a valid phone-notification subscription.');
  await db.prepare('DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?').run(userId, String(endpoint));
}

async function sendExpenseAddedNotifications(db, expenseId) {
  if (!isEnabled()) return;
  try {
    const expense = await db.prepare(`SELECT e.title,u.display_name AS paid_by_name FROM expenses e
      JOIN users u ON u.id=e.paid_by WHERE e.id=?`).get(expenseId);
    if (!expense) return;
    const subscriptions = await db.prepare(`SELECT ps.id,ps.endpoint,ps.p256dh,ps.auth FROM push_subscriptions ps
      JOIN notifications n ON n.user_id=ps.user_id
      WHERE n.related_type='expense' AND n.related_id=? AND n.title='Expense needs your review'`).all(expenseId);
    const payload = JSON.stringify({
      title: 'Expense needs your review',
      body: `${expense.paid_by_name} submitted “${expense.title}” for approval.`,
      url: '/#approvals',
      tag: `expense-${expenseId}`
    });
    const sent = await Promise.allSettled(subscriptions.map(subscription => webpush.sendNotification({
      endpoint: subscription.endpoint,
      keys: { p256dh: subscription.p256dh, auth: subscription.auth }
    }, payload, { TTL: 60 * 60 * 24, urgency: 'high' })));
    await Promise.all(sent.map((result, index) => {
      if (result.status !== 'rejected' || ![404, 410].includes(result.reason?.statusCode)) return undefined;
      return db.prepare('DELETE FROM push_subscriptions WHERE id=?').run(subscriptions[index].id);
    }).filter(Boolean));
  } catch (error) {
    // Push is an optional delivery channel. The durable in-app notification was already saved.
    console.warn(`Phone notification delivery failed: ${error.statusCode || error.message}`);
  }
}

module.exports = { configure, isEnabled, publicKey, saveSubscription, removeSubscription, sendExpenseAddedNotifications };
