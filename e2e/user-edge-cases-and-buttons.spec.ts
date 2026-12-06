import { test as base, expect, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

type RuntimeDiagnostics = { pageErrors: string[]; consoleErrors: string[] };

const test = base.extend<{ diagnostics: RuntimeDiagnostics }>({
  diagnostics: [async ({ page }, use) => {
    const diagnostics: RuntimeDiagnostics = { pageErrors: [], consoleErrors: [] };
    page.on('pageerror', error => diagnostics.pageErrors.push(error.stack || error.message));
    page.on('console', message => {
      if (message.type() !== 'error') return;
      const text = message.text();
      // Browser-generated resource failures are expected for the suite's deliberate
      // 401/429/422 and offline simulations; application console.error stays fatal.
      if (/^(?:Failed to load resource:.*(?:status of (?:401|403|422|429)|ERR_FAILED|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED)|(?:net::)?ERR_FAILED|(?:net::)?ERR_INTERNET_DISCONNECTED)/i.test(text)) return;
      diagnostics.consoleErrors.push(text);
    });
    await use(diagnostics);
    expect(diagnostics.pageErrors, 'uncaught page errors').toEqual([]);
    expect(diagnostics.consoleErrors, 'console.error messages').toEqual([]);
  }, { auto: true }]
});

const password = 'BYOC-edge-case-password-123';
const sampleResume = [
  'Gowtham Candidate',
  'gowtham@example.test',
  'QA Analyst',
  'Professional Summary: Quality assurance professional with experience in test planning and automation.',
  'Experience: QA Analyst at Sample Company from 2022 to 2025.',
  'Created test plans, automated regression tests using Playwright and TypeScript, and reported defects.',
  'Skills: Playwright, TypeScript, JavaScript, SQL, API Testing, Manual Testing.',
  'Education: Bachelor degree.'
].join('\n');

async function register(page: Page) {
  await page.goto('/');
  await expect(page.getByText('BYOC', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Log In', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create Account', exact: true }).first()).toBeVisible();
  const aiStudioLink = page.getByRole('link', { name: /Get your free Gemini API Key from Google AI Studio/i });
  await expect(aiStudioLink).toHaveAttribute('href', 'https://aistudio.google.com/apikey');
  await expect(aiStudioLink).toHaveAttribute('target', '_blank');
  await expect(aiStudioLink).toHaveAttribute('rel', /noreferrer/);

  await page.getByPlaceholder('Your full name').fill('BYOC E2E Candidate');
  await page.getByPlaceholder('you@domain.com').fill(`e2e-${Date.now()}-${Math.floor(Math.random() * 10000)}@example.test`);
  await page.getByPlaceholder('Create a password').fill(password);
  await page.getByRole('button', { name: 'Create Account', exact: true }).last().click();

  const recovery = page.getByRole('status', { name: 'Recovery code' });
  await expect(recovery).toBeVisible({ timeout: 30_000 });
  const recoveryCode = (await recovery.textContent())?.trim() || '';
  expect(recoveryCode).toBeTruthy();
  await page.getByRole('button', { name: /I saved my recovery code/i }).click();
  await expect(page.getByRole('button', { name: 'Find Jobs', exact: true })).toBeVisible({ timeout: 30_000 });
  return recoveryCode;
}

async function saveResumeFromManualPaste(page: Page, resumeText = sampleResume) {
  await page.getByRole('button', { name: 'My Resume', exact: true }).click();
  const paste = page.getByPlaceholder(/Paste full resume text here/i);
  await paste.fill(resumeText);
  await page.getByRole('button', { name: 'Parse Pasted Content' }).click();
  await expect(page.getByText('Review Your Extracted Resume')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Approve & Save to Master Profile' }).click();
  await expect(page.getByText('Master Resume Saved ✓')).toBeVisible({ timeout: 10_000 });
}

async function addCustomJob(page: Page, role = 'QA Analyst', company = 'Edge Case Company', location = '') {
  await page.getByRole('button', { name: 'Find Jobs', exact: true }).click();
  // Always remove stale search state before creating a fixture; the UI also
  // clears these filters on save/import, but the test should isolate setup.
  const activeTitleFilter = page.getByPlaceholder('Enter job title');
  const activeCityFilter = page.getByPlaceholder('Enter preferred city');
  await activeTitleFilter.fill('');
  await activeCityFilter.fill('');
  await expect(activeTitleFilter).toHaveValue('');
  await expect(activeCityFilter).toHaveValue('');
  await page.getByRole('button', { name: 'Or paste job description text', exact: true }).click();
  const dialogForm = page.locator('form').filter({ has: page.getByPlaceholder('Or paste job description text') });
  await dialogForm.getByPlaceholder('Enter job title').fill(role);
  await dialogForm.getByPlaceholder('Enter company name').fill(company);
  await dialogForm.getByPlaceholder('Any city or Remote').fill(location);
  await dialogForm.getByPlaceholder('Paste a job link (URL)').fill('https://example.test/jobs/qa');
  await dialogForm.getByPlaceholder('Or paste job description text').fill(
    'Responsibilities include designing and executing manual and automated test cases for web applications, validating releases, documenting defects, collaborating with developers, and maintaining repeatable regression suites. Required qualifications include Playwright, TypeScript, SQL, API testing, test planning, bug triage, and clear written communication. Experience with CI pipelines and accessibility checks is preferred.'
  );
  await dialogForm.getByRole('button', { name: 'Save & Cache Opportunity' }).click();
  await expect(page.getByRole('heading', { name: role })).toBeVisible({ timeout: 10_000 });
}

test.describe('BYOC user-facing edge cases and interactive controls', () => {
  test('browser back closes a registered modal before leaving Find Jobs', async ({ page }) => {
    await register(page);
    await page.getByRole('button', { name: 'Find Jobs', exact: true }).click();
    await page.getByRole('button', { name: 'Or paste job description text', exact: true }).click();
    const modal = page.locator('[data-byoc-modal="true"]');
    await expect(modal).toBeVisible();
    await expect(modal).toHaveClass(/z-\[110\]/);
    await expect(modal.locator('[data-byoc-modal-close="true"]').first()).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new PopStateEvent('popstate')));
    await expect(modal).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Find Jobs', exact: true })).toBeVisible();
  });

  test('Tailor Resume closes without navigating Find Jobs back to My Resume', async ({ page }) => {
    await register(page);
    await saveResumeFromManualPaste(page);
    await addCustomJob(page);
    await page.route('https://example.test/**', route => route.abort());
    await page.getByRole('button', { name: 'Tailor Resume', exact: true }).last().click();
    const tailorView = page.locator('[data-byoc-tailor-resume="true"]');
    await expect(tailorView).toBeVisible();
    await expect(tailorView.getByRole('alert')).toBeVisible();
    await tailorView.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(tailorView).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Find Jobs', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'My Resume', exact: true })).toHaveCount(0);
  });

  test('Android share event opens a prefilled custom job description for plain shared text', async ({ page }) => {
    await register(page);
    const sharedDescription = [
      'Job Title: QA Analyst',
      'Company: Shared Opportunity Ltd',
      'Location: Chennai',
      'Responsibilities: Plan and execute software tests, create regression coverage, and report defects.',
      'Requirements: Playwright, TypeScript, SQL, and API testing.'
    ].join('\n');

    await page.evaluate((text) => {
      window.dispatchEvent(new CustomEvent('byoc-shared-text', { detail: { text } }));
    }, sharedDescription);

    const addJobDialog = page.locator('[data-byoc-modal="true"]');
    await expect(addJobDialog.getByRole('heading', { name: 'Add Custom Job Description' })).toBeVisible({ timeout: 10_000 });
    await expect(addJobDialog.getByPlaceholder('Enter job title')).toHaveValue('QA Analyst');
    await expect(addJobDialog.getByPlaceholder('Enter company name')).toHaveValue('Shared Opportunity Ltd');
    await expect(addJobDialog.getByPlaceholder('Or paste job description text')).toHaveValue(sharedDescription);
  });

  test('external API-key links are safe; Settings link and language control work', async ({ page, diagnostics }) => {
    await register(page);
    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(1);
    const quickSettings = page.getByRole('button', { name: 'Open quick settings', exact: true });
    if (await page.evaluate(() => window.innerWidth < 768)) {
      await expect(quickSettings).toBeHidden();
    } else {
      await expect(quickSettings).toHaveCount(1);
    }
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    const settingsLink = page.getByRole('link', { name: /Get your free Gemini API Key from Google AI Studio/i });
    await expect(settingsLink).toHaveAttribute('href', 'https://aistudio.google.com/apikey');
    await expect(settingsLink).toHaveAttribute('target', '_blank');
    await expect(settingsLink).toHaveAttribute('rel', /noreferrer/);

    const language = page.getByRole('button', { name: 'Language' });
    await language.click();
    await page.getByRole('menuitem', { name: 'தமிழ்' }).click();
    await expect(page.getByRole('heading', { name: 'அமைப்புகள்' })).toBeVisible();
    // The visible label is localized; the navigation aria-label remains stable across languages.
    await expect(page.getByRole('button', { name: 'Find Jobs', exact: true })).toBeVisible();
    await language.click();
    await page.getByRole('menuitem', { name: 'English' }).click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    expect(diagnostics.pageErrors).toEqual([]);
  });

  test('empty and oversized uploads fail gracefully; scanned PDF offers manual fallback; reviewed Master Resume exports', async ({ page }) => {
    await register(page);
    await page.getByRole('button', { name: 'My Resume', exact: true }).click();
    const fileInput = page.locator('input[type=file]').first();

    await fileInput.setInputFiles({ name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) });
    await expect(page.getByText(/uploaded file is empty \(0 bytes\)/i)).toBeVisible({ timeout: 10_000 });

    await fileInput.setInputFiles({ name: 'oversized.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
    await expect(page.getByText(/File size exceeds the 10MB limit/i)).toBeVisible({ timeout: 10_000 });

    const blankPdf = await PDFDocument.create();
    blankPdf.addPage();
    await fileInput.setInputFiles({ name: 'scanned-empty-text.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await blankPdf.save()) });
    await expect(page.getByText('Paste Resume Text', { exact: true })).toBeVisible();
    await expect(page.getByText('Extraction Unsupported', { exact: true })).toBeVisible();
    await expect(page.getByPlaceholder(/Paste full resume text here/i)).toBeVisible();

    await page.getByPlaceholder(/Paste full resume text here/i).fill(sampleResume);
    await page.getByRole('button', { name: 'Parse Pasted Content' }).click();
    await expect(page.getByText('Review Your Extracted Resume', { exact: true })).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Approve & Save to Master Profile' }).click();
    await expect(page.getByText('Master Resume Saved ✓')).toBeVisible({ timeout: 10_000 });

    for (const [buttonName, extension] of [
      ['Download Master Word (.DOCX)', '.docx'],
      ['Download Master PDF', '.pdf']
    ] as const) {
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: buttonName }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename().toLowerCase()).toContain(extension);
      const path = await download.path();
      expect(path).toBeTruthy();
      const fs = await import('node:fs/promises');
      expect((await fs.stat(path!)).size).toBeGreaterThan(0);
    }
  });

  test('occupation and city autocomplete return clean prefix-ranked suggestions without Gemini', async ({ page }) => {
    await register(page);
    const autocompleteResume = [
      'BYOC Candidate',
      'Finance Analyst',
      'Summary: Financial operations analyst with collections and reconciliation experience.',
      'Experience: Finance Analyst at Example Company from 2022 to 2025.',
      'Financial Performance & Retention: Maintained exceptional due-collection rates through proactive follow-ups.',
      'Skills: Excel, SQL, reconciliation.'
    ].join('\n');
    await saveResumeFromManualPaste(page, autocompleteResume);
    let geminiCalls = 0;
    await page.route('**/generativelanguage.googleapis.com/**', route => {
      geminiCalls++;
      return route.abort();
    });

    await page.getByRole('button', { name: 'Find Jobs', exact: true }).click();
    const occupation = page.getByPlaceholder('Enter job title');
    await occupation.fill('Fi');
    const roleOptions = page.locator('[role="listbox"] [role="option"]');
    await expect(roleOptions.first()).toBeVisible();
    await expect(roleOptions.filter({hasText:'Financial Analyst'})).toBeVisible();
    await expect(roleOptions.filter({hasText:'Financial Performance & Retention'})).toHaveCount(0);
    await expect(roleOptions.filter({hasText:'Maintained exceptional due-collection'})).toHaveCount(0);

    // Saved/imported city candidates are filtered locally before geocoding.
    await addCustomJob(page, 'City Fixture', 'City Fixture Co', 'Chennai, Tamil Nadu');
    const city = page.getByPlaceholder('Enter preferred city');
    await city.fill('Che');
    await expect(city).toHaveValue('Che');
    const cityOptions = page.getByRole('listbox', { name: 'City suggestions' }).getByRole('option');
    await expect(cityOptions.first()).toHaveText('Chennai, Tamil Nadu');
    await expect(cityOptions.filter({hasText:'Amadalavalasa'})).toHaveCount(0);
    await expect(cityOptions.filter({hasText:'Ranni'})).toHaveCount(0);
    await expect(cityOptions.filter({hasText:/^Che$/})).toHaveCount(0);
    expect(geminiCalls).toBe(0);

    // Clear both active search filters and wait for the first fixture to reappear
    // before adding the next one; otherwise a stale/debounced query can hide it.
    await occupation.fill('');
    await city.fill('');
    await expect(occupation).toHaveValue('');
    await expect(city).toHaveValue('');
    await expect(page.getByRole('heading', { name: 'City Fixture' })).toBeVisible({ timeout: 10_000 });

    await addCustomJob(page);
    const jobHeading = page.getByRole('heading', { name: 'QA Analyst' });
    const card = jobHeading.locator('xpath=../../..');
    await card.getByRole('button', { name: 'See Details' }).click();
    await expect(card.getByRole('heading', { name: 'Job Breakdown & Details' })).toBeVisible();
    await card.getByText('Full Raw Job Description').click();
    await expect(card.getByText(/Playwright/).first()).toBeVisible();
    const verifyLink = card.getByRole('link', { name: /Verify on Original Site/i });
    await expect(verifyLink).toHaveAttribute('href', 'https://example.test/jobs/qa');
    await expect(verifyLink).toHaveAttribute('target', '_blank');
    await expect(verifyLink).toHaveAttribute('rel', /noreferrer/);

    await card.getByRole('button', { name: 'Mark as Applied' }).click();
    await expect(page.getByRole('button', { name: 'Tracker', exact: true })).toBeVisible();
    expect(geminiCalls).toBe(0);
  });


  test('JSON-LD job URL imports with provenance and one-tap original verification', async ({ page }) => {
    await register(page);
    const description = ('Responsibilities include testing applications, writing clear test cases, collaborating with engineers, documenting defects and improving release quality. ').repeat(5);
    expect(description.length).toBeGreaterThan(220);
    const importUrl = 'https://schema.example.test/jobs/qa';
    const structuredHtml = `<html><script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'JobPosting',
      title: 'QA Engineer',
      hiringOrganization: { name: 'Schema Company' },
      jobLocation: { address: { addressLocality: 'Chennai', addressRegion: 'Tamil Nadu', addressCountry: 'IN' } },
      description: '<p>' + description + '</p><ul><li>Playwright testing</li></ul>'
    })}</script></html>`;
    // importJobFromUrl calls window.fetch(importUrl) directly. Stub that exact
    // browser fetch so this test exercises JSON-LD parsing without depending
    // on DNS, browser CORS policy, or Playwright's network interception layer.
    await page.evaluate(({ expectedUrl, html }) => {
      const nativeFetch = window.fetch.bind(window);
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const requestedUrl = input instanceof Request ? input.url : String(input);
        if (requestedUrl === expectedUrl) {
          (window as Window & { __byocStructuredResponseServed?: boolean }).__byocStructuredResponseServed = true;
          return new Response(html, {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8', 'access-control-allow-origin': '*' }
          });
        }
        return nativeFetch(input, init);
      };
    }, { expectedUrl: importUrl, html: structuredHtml });
    await page.getByRole('button', { name: 'Find Jobs', exact: true }).click();
    await page.getByPlaceholder(/Paste a job link/i).fill(importUrl);
    await page.getByRole('button', { name: 'Import Job', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as Window & { __byocStructuredResponseServed?: boolean }).__byocStructuredResponseServed === true)).toBe(true);
    await expect(page.getByText('Job Imported Automatically')).toBeVisible({ timeout: 15000 });
    const title = page.locator('h3').filter({ hasText: /^QA Engineer$/ });
    await expect(title).toBeVisible({ timeout: 15000 });
    const card = title.locator('xpath=../../..');
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'See Details' }).click();
    await expect(card.getByText('Verified from Official Job Schema')).toBeVisible();
    const verify = card.getByRole('link', { name: 'Verify on Original Site ↗' });
    await expect(verify).toHaveAttribute('href', 'https://schema.example.test/jobs/qa');
    await expect(verify).toHaveAttribute('target', '_blank');
    await expect(verify).toHaveAttribute('rel', /noreferrer/);
  });

  test('truncated or login-walled job import opens manual paste with the original URL and honest message', async ({ page }) => {
    await register(page);
    const url = 'https://blocked.example.test/jobs/partial';
    await page.route(url, route => route.fulfill({ status: 200, contentType: 'text/html', headers: { 'access-control-allow-origin': '*' }, body: '<html><body>No structured job data</body></html>' }));
    await page.route('https://r.jina.ai/**', route => route.fulfill({ status: 200, contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: '# Just a moment...\nEnable JavaScript and cookies' }));
    await page.getByRole('button', { name: 'Find Jobs', exact: true }).click();
    await page.getByPlaceholder(/Paste a job link/i).fill(url);
    await page.getByRole('button', { name: 'Import Job', exact: true }).click();
    await expect(page.getByText('We could only read part of this page. Please paste the full job description below so your match score is accurate.')).toBeVisible({ timeout: 15000 });
    const manualForm = page.locator('form').filter({ has: page.getByPlaceholder('Or paste job description text') });
    await expect(manualForm).toBeVisible();
    await expect(manualForm.getByPlaceholder('Paste a job link (URL)')).toHaveValue(url);
  });

  test('blocked job URL shows a calm fallback and the manual job form preserves user-entered text', async ({ page }) => {
    await register(page);
    const originalUrl = 'https://blocked.example.test/job/123';
    await page.route(originalUrl, route => route.fulfill({ status: 200, contentType: 'text/html', headers: { 'access-control-allow-origin': '*' }, body: '<html><body>No JobPosting schema</body></html>' }));
    await page.route('https://r.jina.ai/**', route => route.fulfill({ status: 403, headers: { 'access-control-allow-origin': '*' }, body: 'Access denied by source site' }));
    await page.getByRole('button', { name: 'Find Jobs', exact: true }).click();
    const urlInput = page.getByPlaceholder(/Paste a job link/i);
    await urlInput.fill(originalUrl);
    await page.getByRole('button', { name: 'Import Job', exact: true }).click();
    await expect(page.getByText('We could only read part of this page. Please paste the full job description below so your match score is accurate.')).toBeVisible({ timeout: 15_000 });

    const form = page.locator('form').filter({ has: page.getByPlaceholder(/Or paste job description text/i) });
    await expect(form).toBeVisible();
    await expect(form.getByPlaceholder('Paste a job link (URL)')).toHaveValue(originalUrl);
    const manualText = 'Manually pasted description survives the blocked source request. Required: SQL and test design.';
    await form.getByPlaceholder(/Or paste job description text/i).fill(manualText);
    await expect(form.getByPlaceholder(/Or paste job description text/i)).toHaveValue(manualText);
  });

  test('offline mode keeps login, main tabs, and backup export usable without reloading', async ({ page, context }) => {
    await register(page);
    await saveResumeFromManualPaste(page);

    await context.setOffline(true);

    // Stay on the loaded app: reload would navigate Chromium to its network error page
    // because vite preview has no service worker to serve the application offline.
    await page.locator('header').getByRole('button', { name: 'Log Out' }).click();
    await expect(page.getByPlaceholder('Enter your password')).toBeVisible();
    await expect(page.getByText('Offline Mode — your saved information is available on this device')).toBeVisible();
    await page.getByPlaceholder('Enter your password').fill(password);
    await page.getByRole('button', { name: 'Log In' }).last().click();
    await expect(page.getByRole('button', { name: 'Find Jobs', exact: true })).toBeVisible({ timeout: 30_000 });

    for (const tabName of ['My Resume', 'Find Jobs', 'Tracker', 'Settings']) {
      await page.getByRole('button', { name: tabName, exact: true }).click();
      await expect(page.locator('main')).toBeVisible();
    }

    await expect(page.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(1);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const backupDownload = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export Readable Snapshot (.json)' }).click();
    const download = await backupDownload;
    expect(download.suggestedFilename()).toMatch(/BYOC_Backup_.*\.json/);
    await context.setOffline(false);

    await page.locator('header').getByRole('button', { name: 'Log Out' }).click();
    await expect(page.getByPlaceholder('Enter your password')).toBeVisible();
    await page.getByPlaceholder('Enter your password').fill(password);
    await page.getByRole('button', { name: 'Log In' }).last().click();
    await expect(page.getByRole('button', { name: 'Find Jobs', exact: true })).toBeVisible({ timeout: 30_000 });
  });


  test('Gemini 401 and 429 connection errors are shown as recoverable Settings messages', async ({ page }) => {
    await register(page);
    let simulatedStatus = 401;
    await page.route('**/generativelanguage.googleapis.com/**', route => route.fulfill({
      status: simulatedStatus,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: simulatedStatus === 401 ? 'API key not valid' : 'Quota exceeded', status: simulatedStatus === 401 ? 'UNAUTHENTICATED' : 'RESOURCE_EXHAUSTED' } })
    }));

    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByPlaceholder('AIza...').fill('invalid-test-key');
    await page.getByRole('button', { name: 'Test Connection' }).click();
    await expect(page.getByText(/Verify the API key and network connection|API key not valid|invalid/i)).toBeVisible({ timeout: 15_000 });

    simulatedStatus = 429;
    await page.getByRole('button', { name: 'Test Connection' }).click();
    await expect(page.getByText(/Check your Gemini API quota and retry later\./i)).toBeVisible({ timeout: 15_000 });
  });

  test.skip('guided builder asks dynamic role questions and exports DOCX/PDF after review', async () => {
    // Intentionally skipped until the no-resume guided builder is implemented.
    // PR #30 explicitly documents this product gap; this is not a passing assertion.
  });

  test.skip('7-day and 14-day application check-in actions can be reached and completed', async () => {
    // Needs an application-age fixture or supported deterministic clock fixture.
    // Keep this as a visible coverage gap rather than fabricate a passing test.
  });
});
