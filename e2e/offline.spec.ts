import { expect, test } from '@playwright/test'

/**
 * The app kept in the browser (feature/20261223-offline-building-blocks.md §3): once opened, the
 * local app starts again without a connection.
 */

// The one spec that needs the service worker (playwright.config.ts blocks it elsewhere).
test.use({ serviceWorkers: 'allow' })

// Playwright's WebKit cannot reload a page offline through a service worker ("WebKit encountered
// an internal error"): this runs on Chrome and Edge only.
test.skip(
  ({ browserName }) => browserName === 'webkit',
  'reloading offline through a service worker is not supported by Playwright WebKit',
)

test('the app starts offline once it has been opened', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.getByTestId('new-project')).toBeVisible()
  // The worker has kept the build's files and controls the page.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (navigator.serviceWorker.controller) return
    await new Promise<void>((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true }),
    )
  })

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByTestId('new-project')).toBeVisible()

  // A project made offline opens too: nothing the app needs comes from a server.
  await page.getByTestId('new-project').click()
  await page.getByTestId('new-project-name').fill('Offline')
  await page.getByTestId('create-project').click()
  await expect(page.getByTestId('save-status')).toBeVisible()
  await context.setOffline(false)
})
