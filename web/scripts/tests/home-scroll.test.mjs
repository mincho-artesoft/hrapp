import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright';
import { serveSite } from './serve-built-site.mjs';

const origin = 'https://www.cloud-calendars.com';
const forecast = await readFile(new URL('../../src/app/components/weather-hub/sample-forecast.json', import.meta.url), 'utf8');

test('scrolling through the tour and loading weather keeps the following sections stable', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel: process.env.CHROME_CHANNEL} : {});
  try {
    for (const [width, language] of [[320, 'ar'], [1440, 'bg']]) {
      const page = await browser.newPage({viewport: {width, height: 840}, locale: language});
      let releaseForecast;
      const pending = new Promise(resolve => { releaseForecast = resolve; });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) return serveSite(route, url);
        if (url.hostname !== 'api.open-meteo.com') return route.abort();
        await pending;
        return route.fulfill({contentType: 'application/json', body: forecast});
      });

      try {
        await page.goto(origin + '/' + language + '/', {waitUntil: 'domcontentloaded'});
        await page.waitForFunction(lang => document.querySelector('#features .gesture')?.lang === lang, language);
        const sectionTop = () => page.locator('#features').evaluate(el => el.getBoundingClientRect().top + scrollY);
        const initial = await sectionTop();

        await page.locator('#showcase').evaluate(el => {
          const range = el.offsetHeight - el.querySelector('.showcase__sticky').offsetHeight;
          window.scrollTo({top: scrollY + el.getBoundingClientRect().top + range * 0.3, behavior: 'instant'});
        });
        const second = page.locator('.showcase__panels .panel:nth-child(2).is-active');
        await second.waitFor();
        assert.equal(await second.evaluate(el => getComputedStyle(el).opacity), '1');
        assert.equal(await second.locator('li').first().evaluate(el => getComputedStyle(el).opacity), '1');

        await page.locator('.weather__panels').evaluate(el => el.scrollIntoView({behavior: 'instant', block: 'start'}));
        await page.locator('.preview-readings .metric').first().waitFor();
        assert.ok(Math.abs(await sectionTop() - initial) <= 2, 'sample forecast shifted the following section');
        releaseForecast();
        await page.waitForFunction(() => document.querySelector('.forecast-status .shown')?.textContent.includes('Open-Meteo'));
        assert.ok(Math.abs(await sectionTop() - initial) <= 2, 'live forecast shifted the following section');
      } finally {
        releaseForecast();
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
});
