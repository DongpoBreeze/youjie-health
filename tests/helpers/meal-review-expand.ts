import { expect, type Page } from '@playwright/test';

export async function ensureDishReferenceExpanded(page: Page, dishIndex: number) {
  const toggle = page.getByTestId(`review-dish-${dishIndex}-toggle-reference`);
  await expect(toggle).toHaveAttribute('aria-expanded', /^(true|false)$/);
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}
