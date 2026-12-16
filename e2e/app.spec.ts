import { expect, test, type Page } from '@playwright/test';

/** A stereo 16-bit WAV in memory: a chord plus a little noise, so the engine has real work. */
function testWav(seconds: number, level = 0.3): Buffer {
  const rate = 44100;
  const frames = Math.round(seconds * rate);
  const data = Buffer.alloc(frames * 4);
  let seed = 1;
  const noise = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  for (let i = 0; i < frames; i++) {
    const t = i / rate;
    const tone = Math.sin(2 * Math.PI * 220 * t) + 0.5 * Math.sin(2 * Math.PI * 330 * t) + 0.3 * Math.sin(2 * Math.PI * 1320 * t);
    const l = level * (0.5 * tone + 0.1 * noise());
    const r = level * (0.5 * tone + 0.1 * noise());
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, l)) * 32767), i * 4);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, r)) * 32767), i * 4 + 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** Collects console errors and uncaught exceptions for the whole test. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

async function chooseInStudio(page: Page, name: string, buffer: Buffer): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#studio-choose')]);
  await chooser.setFiles({ name, mimeType: name.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg', buffer });
}

test('home page loads with no errors and nothing wider than the screen', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('./');
  await expect(page.locator('#start-main')).toHaveText('Take the 5-minute test');
  await expect(page.locator('#start-main')).toBeEnabled();
  await page.waitForLoadState('networkidle');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('the whole game runs on the built-in song, from the first click to the score', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('./');
  await page.click('#start-main');

  await expect(page.locator('#screen-volume')).toBeVisible();
  await page.click('#volume-play');
  await page.click('#volume-done');

  // Headphone check: six trials, answered the same way every time.
  await expect(page.locator('#screen-tones')).toBeVisible();
  for (let trial = 0; trial < 6; trial++) {
    await page.click('#tones-play');
    await page.locator('[data-hp="0"]:not([disabled])').click();
  }
  await page.click('#tones-continue');

  // The odd-one-out test runs until the staircase stops (at most 30 questions).
  await expect(page.locator('#screen-test')).toBeVisible();
  let questions = 0;
  while (await page.locator('#screen-test').isVisible()) {
    await page.locator('[data-card="0"]:not([disabled])').waitFor();
    for (const card of [1, 2, 0]) await page.click(`[data-card="${card}"]`);
    await page.click('#test-submit');
    questions++;
    expect(questions).toBeLessThanOrEqual(30);
    await page.waitForTimeout(50);
  }

  await expect(page.locator('#screen-score')).toBeVisible();
  await expect(page.locator('#score-value')).toHaveText(/^\d{1,3}$/);
  await page.click('[data-go-studio="results"]');
  await expect(page.locator('#map-headline')).toContainText('% of the sound components are masked');
  await expect(page.locator('#result-stats')).toContainText('Demo track');
  expect(errors).toEqual([]);
});

test('Studio mode analyses a song, and a bad file does not replace it', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('./');
  await page.click('[data-go-studio]');
  await chooseInStudio(page, 'chord.wav', testWav(12));
  await expect(page.locator('#map-headline')).toContainText('% of the sound components are masked');
  await expect(page.locator('#studio-title')).toHaveText('chord');

  const cases: [string, Buffer, string][] = [
    ['broken.mp3', Buffer.from(Array.from({ length: 50_000 }, (_, i) => (i * 7919) % 256)), "didn't play here"],
    ['silent.wav', testWav(5, 0), 'silent'],
    ['blip.wav', testWav(1), 'too short'],
  ];
  for (const [name, buffer, message] of cases) {
    await page.evaluate(() => ((document.querySelector('#toast') as HTMLElement).hidden = true));
    await chooseInStudio(page, name, buffer);
    await expect(page.locator('#toast')).toContainText(message);
    // The song that was already open is still there.
    await expect(page.locator('#studio-title')).toHaveText('chord');
    await expect(page.locator('#map-headline')).toContainText('%');
  }
  expect(errors).toEqual([]);
});

test('the engine recovers after its script fails to load once', async ({ page }) => {
  let block = true;
  await page.route('**/worker-*.js', (route) => (block ? route.abort() : route.continue()));
  await page.goto('./');
  await page.click('[data-go-studio]');
  await page.click('#studio-demo');
  await expect(page.locator('#analysis-error')).toContainText("didn't load");
  block = false;
  await page.locator('#analysis-error button').click();
  await expect(page.locator('#map-headline')).toContainText('% of the sound components are masked');
});

test('the built-in song still works if the connection drops after the page loads', async ({ page, context }) => {
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  await context.setOffline(true);
  await page.click('[data-go-studio]');
  await page.click('#studio-demo');
  await expect(page.locator('#map-headline')).toContainText('% of the sound components are masked');
});
