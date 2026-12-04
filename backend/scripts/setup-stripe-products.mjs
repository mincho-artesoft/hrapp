#!/usr/bin/env node
/**
 * Syncs Cloud Calendars Web Studio products, prices for Advanced and Premium,
 * and an isolated Billing Portal Configuration on the shared Stripe account.
 *
 * Usage:
 *   STRIPE_SECRET_KEY=sk_test_... node scripts/setup-stripe-products.mjs
 *   STRIPE_SECRET_KEY=sk_live_... node scripts/setup-stripe-products.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const CATALOG_OUT_PATH = path.join(ROOT_DIR, 'data', 'stripe-catalog.json');

const secretKey = (process.env.STRIPE_SECRET_KEY || '').trim();
if (!secretKey) {
  console.error(
    'Error: STRIPE_SECRET_KEY is required.\nUsage: STRIPE_SECRET_KEY=sk_test_... node scripts/setup-stripe-products.mjs',
  );
  process.exit(1);
}

function appendForm(out, prefix, value) {
  if (value === undefined || value === null) return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => appendForm(out, `${prefix}[${i}]`, v));
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      appendForm(out, `${prefix}[${k}]`, v);
    }
    return;
  }
  out.append(prefix, String(value));
}

async function stripe(method, endpoint, params, idempotencyKey) {
  let url = `https://api.stripe.com/v1${endpoint}`;
  const headers = { Authorization: `Bearer ${secretKey}` };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  let body;
  if (params) {
    const form = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) appendForm(form, k, v);
    if (method === 'GET') {
      url += (url.includes('?') ? '&' : '?') + form.toString();
    } else {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = form.toString();
    }
  }
  const res = await fetch(url, { method, headers, body });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Stripe HTTP ${res.status}`);
  }
  return data;
}

const tiers = {
  Advanced: { monthly: 99, yearly: 999 },
  Premium: { monthly: 499, yearly: 4999 },
};

async function main() {
  const plans = {};
  const portalProducts = [];
  for (const [tier, amounts] of Object.entries(tiers)) {
    const productId = 'cloud_calendars_' + tier.toLowerCase();
    const metadata = { app: 'cloud_calendars', tier };
    const products = await stripe('GET', '/products', { ids: [productId] });
    const product = products.data[0] ?? await stripe('POST', '/products', {
      id: productId, name: 'Cloud Calendars ' + tier, metadata,
    }, productId);
    if (!product.active || product.metadata?.app !== metadata.app || product.metadata?.tier !== tier) {
      throw new Error('Unexpected Stripe product: ' + productId);
    }
    const prices = [];
    for (const [plan, unitAmount] of Object.entries(amounts)) {
      const interval = plan === 'monthly' ? 'month' : 'year';
      const lookup = [productId, plan, 'usd', unitAmount].join('_');
      const existing = await stripe('GET', '/prices', { lookup_keys: [lookup] });
      const price = existing.data[0] ?? await stripe('POST', '/prices', {
        product: productId, currency: 'usd', unit_amount: unitAmount,
        recurring: { interval }, tax_behavior: 'exclusive', lookup_key: lookup,
        metadata: { ...metadata, plan },
      }, lookup);
      if (!price.active || price.currency !== 'usd' || price.unit_amount !== unitAmount ||
          price.product !== productId || price.recurring?.interval !== interval || price.recurring.interval_count !== 1) {
        throw new Error('Unexpected Stripe price: ' + lookup);
      }
      const key = tier === 'Advanced' ? plan : 'premium_' + plan;
      plans[key] = { tier, plan, productId, priceId: price.id, unitAmount, interval };
      prices.push(price.id);
      console.log(key, price.id, unitAmount, 'USD cents per', interval);
    }
    portalProducts.push({ product: productId, prices });
  }
  const livemode = /^(sk|rk)_live_/.test(secretKey);
  const old = JSON.parse(fs.readFileSync(CATALOG_OUT_PATH, 'utf8'));
  const portalConfigurationId = process.env.STRIPE_PORTAL_CONFIGURATION_ID ||
    (old.livemode === livemode && old.portalConfigurationId);
  if (!portalConfigurationId) throw new Error('Set STRIPE_PORTAL_CONFIGURATION_ID for this mode');
  const endpoint = '/billing_portal/configurations/' + portalConfigurationId;
  const portal = await stripe('GET', endpoint);
  if (!portal.active || portal.metadata?.app !== 'cloud_calendars' || portal.livemode !== livemode) {
    throw new Error('Expected the dedicated Cloud Calendars portal');
  }
  if (!process.argv.includes('--catalog-only')) {
    await stripe('POST', endpoint, { features: { subscription_update: { products: portalProducts } } });
  }
  fs.writeFileSync(CATALOG_OUT_PATH, JSON.stringify({ livemode, portalConfigurationId, plans }, null, 2) + '\n');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
