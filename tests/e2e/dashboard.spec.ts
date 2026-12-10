import { expect, test } from '@playwright/test';

test('previews a dry-run workflow through the dashboard', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Deployment workspace' })).toBeVisible();
  await page.getByRole('link', { name: 'Pipelines', exact: true }).click();
  await page.getByRole('button', { name: 'Preview workflow' }).click();
  await expect(page.getByRole('heading', { name: 'Workflow preview' })).toBeVisible();
  await expect(page.locator('pre')).toContainText('extensionbridge-extension');
  await expect(page.locator('pre')).not.toContainText('secrets.');
});

test('imports and registers a synthetic item', async ({ page }) => {
  await page.goto('/#items');
  const item = Array.from({ length: 32 }, () => 'abcdefghijklmnop'[Math.floor(Math.random() * 16)]).join('');
  await page.getByLabel('Developer Dashboard URL, listing URL, or item ID').fill('https://chrome.google.com/webstore/devconsole/example/' + item + '/edit');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByLabel('Publisher ID')).toHaveValue('example');
  await page.getByLabel('Display name').fill('Example ' + item);
  await page.getByRole('button', { name: 'Register item' }).click();
  await expect(page.getByText('Example ' + item, { exact: true })).toBeVisible();
});

test('shows a usable mobile setup and a local GitHub OAuth callback', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('link', { name: 'Connect GitHub', exact: true }).first().click();
  const registration = page.getByRole('link', { name: 'Open GitHub App registration' });
  await expect(registration).toBeVisible();
  const url = new URL((await registration.getAttribute('href'))!);
  expect(url.searchParams.get('callback_urls[]')).toBe('http://127.0.0.1:4318/oauth/github');
  await expect(page.getByRole('button', { name: 'Connect GitHub' })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
