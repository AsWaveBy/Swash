// Creates the two products and prices in the sandbox, or finds them if they are already there.
// Run from the folder that holds .dev.vars:  node scripts/paddle_setup.mjs
// Prints ids only. The key is read from .dev.vars and never shown. Live keys are refused.
import { readFileSync } from 'node:fs';
import { CURRENCY, PRODUCTS, paddle } from '../paddle.js';

const file = process.argv[2] ?? '.dev.vars';
const env = Object.fromEntries(readFileSync(file, 'utf8').split(/\r?\n/).map(line => line.match(/^\s*(\w+)\s*=\s*"?([^"]*?)"?\s*$/)).filter(Boolean).map(match => match.slice(1)));
if (!/_sdbx/.test(env.PADDLE_API_KEY ?? '')) throw new Error(`${file} has no sandbox PADDLE_API_KEY (it contains _sdbx).`);

const about = {
  pro: { name: 'Swash Pro', description: '40 reviews a month, up to 3,000 words each, structure and tone notes, sync across devices.', price: 'Monthly', cycle: { interval: 'month', frequency: 1 } },
  pack: { name: 'Swash Review Pack', description: '30 reviews, up to 3,000 words each, valid for 12 months from purchase. Does not renew.', price: 'One-time', cycle: null }
};

async function ask(method, path, body) {
  const { data, code } = await paddle(env, method, path, body);
  if (!data) throw new Error(`${method} ${path.split('?')[0]}: ${code}`);
  return data;
}

const products = await ask('GET', '/products?status=active&per_page=200');
for (const [key, { name, description, price: label, cycle }] of Object.entries(about)) {
  // Tax: "saas" is available to every account. Whether prices include tax is left to the account setting
  // until that is decided together with the wording on the website.
  const product = products.find(item => item.custom_data?.swash === key)
    ?? await ask('POST', '/products', { name, description, tax_category: 'saas', custom_data: { swash: key } });
  const prices = await ask('GET', `/prices?status=active&product_id=${product.id}&per_page=200`);
  const fits = item => item.unit_price.amount === String(PRODUCTS[key].amount) && item.unit_price.currency_code === CURRENCY
    && (item.billing_cycle?.interval ?? null) === (cycle?.interval ?? null) && (item.billing_cycle?.frequency ?? 1) === 1
    && item.quantity.maximum === 1 && !item.trial_period && !item.unit_price_overrides.length;
  const price = prices.find(fits) ?? await ask('POST', '/prices', { product_id: product.id, name: label, description: `${name}, ${label.toLowerCase()}`,
    unit_price: { amount: String(PRODUCTS[key].amount), currency_code: CURRENCY }, billing_cycle: cycle, trial_period: null, tax_mode: 'account_setting', quantity: { minimum: 1, maximum: 1 } });
  console.log(`PADDLE_PRICE_${key.toUpperCase()}=${price.id}`);
}
const { data: tax } = await paddle(env, 'GET', '/settings/tax');
console.log('Account tax setting: ' + (tax?.default_tax_mode ?? 'unknown (the key lacks tax_settings.read)'));
