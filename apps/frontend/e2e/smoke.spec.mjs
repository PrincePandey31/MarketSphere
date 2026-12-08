import { test, expect } from '@playwright/test';
const api = 'http://localhost:5010/api/v1';

test('storefront and sign-in navigation', async ({page}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', {name:/Find your next.*favorite thing/i})).toBeVisible();
  await expect(page.getByRole('heading', {name:'Explore products'})).toBeVisible();
  await page.getByRole('button', {name:'Sign in', exact:true}).click();
  await expect(page.getByRole('heading', {name:'Welcome back'})).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByLabel('Password')).toBeVisible();
});

test('live catalog responds and anonymous cart is denied', async ({request}) => {
  const products = await request.get(`${api}/catalog/products`);
  expect(products.status()).toBe(200);
  expect(Array.isArray((await products.json()).data.items)).toBe(true);
  expect((await request.get(`${api}/commerce/cart`)).status()).toBe(401);
});

test('mobile storefront can access search', async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  const search = page.getByRole('textbox', {name:'Search products'});
  await expect(search).toBeVisible();
  const response = page.waitForResponse(r=>r.url().includes('/catalog/products') && r.url().includes('q=phase13-smoke'));
  await search.fill('phase13-smoke');
  await page.getByRole('button', {name:'Search', exact:true}).click();
  expect((await response).status()).toBe(200);
});
