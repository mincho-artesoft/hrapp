import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { dist, serveSite } from './serve-built-site.mjs';
import { chromium } from 'playwright';

const origin = 'https://www.cloud-calendars.com';
const apiOrigin = 'https://api.cloud-calendars.com';

test('Apple sign-in opens the existing calendar workspace even when profile loading needs a retry', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel: process.env.CHROME_CHANNEL} : {});
  try {
    const context = await browser.newContext({viewport: {width: 1200, height: 850}});
    const page = await context.newPage();
    let profileRequests = 0, calendarRequests = 0, signOutRequests = 0;
    await page.context().route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin === origin) {
        return serveSite(route, url);
      }
      if (url.origin !== apiOrigin) return route.abort();
      const path = url.pathname;
      if (path === '/auth/providers') return route.fulfill({json: {appleWebClientId: 'calendar-test-client'}});
      if (path === '/identities/apple' && request.method() === 'DELETE') {
        return route.fulfill({status: 409, json: {error: 'Keep the test account connected'}});
      }
      if (path === '/auth/web-session') {
        signOutRequests++;
        assert.equal(request.method(), 'DELETE');
        assert.equal(request.headers().authorization, 'Bearer test-apple-session');
        return route.fulfill({json: {signedOut: true}});
      }
      if (path === '/resolve') {
        assert.equal(request.postDataJSON().provider, 'apple');
        assert.equal(request.headers().authorization, undefined);
        return route.fulfill({json: {deviceToken: 'test-apple-session', calendarId: 'account-calendar'}});
      }
      if (path === '/me/profile') {
        assert.equal(request.headers().authorization, 'Bearer test-apple-session');
        if (++profileRequests === 1) return route.fulfill({status: 503, json: {error: 'Temporary error'}});
        return route.fulfill({json: {principalId: 'existing-account', calendarId: 'account-calendar',
          email: 'calendar@example.invalid', verifiedEmails: ['calendar@example.invalid'], identities: [{provider:'apple'}]}});
      }
      if (path === '/web-calendar/state') {
        calendarRequests++;
        assert.equal(request.headers().authorization, 'Bearer test-apple-session');
        const start = new Date(Date.now() + 3600000), end = new Date(+start + 3600000);
        return route.fulfill({json: {calendar: {id: 'account-calendar'}, calendars: [
          {id: 'existing-local', title: 'Local calendar', source: 'Local Calendars', accountLocal:true, allowsChanges: true}],
          events: [{id: 'native.existing-local.example', calendarId: 'existing-local', title: 'Existing native event', start, end}]}});
      }
      return route.fulfill({json: {}});
    });
    await page.addInitScript(() => {
      let options;
      window.AppleID = {auth: {
        init(config) { options = config; },
        async signIn() {
          const payload = btoa(JSON.stringify({nonce: options.nonce})).replace(/=/g, '');
          return {authorization: {state: options.state, id_token: 'test.' + payload + '.test'}};
        },
      }};
    });
    await page.goto(origin + '/calendar/', {waitUntil: 'domcontentloaded'});
    await page.getByRole('button', {name: 'Sign in with Apple', exact: true}).click();
    await page.getByRole('button', {name: 'Try Again'}).click();
    await page.locator('.up-next', {hasText: 'Existing native event'}).waitFor();
    assert.equal(profileRequests, 2);
    assert.equal(calendarRequests, 1);

    const header = page.locator('app-header');
    const signOut = header.getByRole('button', {name: 'Sign Out', exact: true});
    const account = header.getByRole('button', {name: 'Cloud Calendars account', exact: true});
    const dialog = page.getByRole('dialog', {name: 'Cloud Calendars account', exact: true});
    const burger = header.locator('.hdr__burger');
    const links = header.locator('.hdr__nav');
    await page.setViewportSize({width: 2200, height: 850});
    await links.waitFor();
    await checkNoHover(page, links.locator('a:not(.is-active)').first());
    await checkNoHover(page, header.locator('.theme-btn'));
    await checkNoHover(page, header.locator('.lang__btn'));
    const fitWidth = await links.evaluate(nav =>
      Math.ceil(innerWidth - nav.parentElement.getBoundingClientRect().width + nav.getBoundingClientRect().width));
    await page.setViewportSize({width: fitWidth - 1, height: 850});
    await burger.click();
    await header.locator('#mobile-nav').getByRole('link', {name: 'My bookings'}).waitFor();
    assert.equal(await links.isVisible(), false);
    await page.setViewportSize({width: fitWidth, height: 850});
    await links.waitFor();
    assert.equal(await burger.isVisible(), false);
    assert.equal(await burger.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.evaluate(() => document.body.style.overflow), '');
    await account.click();
    await dialog.getByText('Connected', {exact: true}).waitFor();
    for (const name of ['Google Connect', 'Microsoft Connect']) {
      await dialog.getByRole('button', {name, exact: true}).waitFor();
    }
    await page.keyboard.press('Escape');
    await dialog.waitFor({state: 'hidden'});
    assert.equal(await account.evaluate(el => el === document.activeElement), true);
    await page.locator('.desktop-menu').click();
    const menu = page.locator('cc-calendar-menu').first();
    await menu.getByRole('button', {name: 'Sharing', exact: true}).click();
    await menu.getByText('Pending invitations', {exact: true}).waitFor();
    assert.equal(await menu.getByText('Web Sign-In & Authenticator', {exact: true}).count(), 0);
    assert.equal(await menu.getByText('Cloud Calendars account', {exact: true}).count(), 0);
    await signOut.click({trial: true});
    for (const width of [1440, 768, 375, 320]) {
      await page.setViewportSize({width, height: 850});
      await account.click();
      const google = dialog.getByRole('button', {name: 'Google Connect', exact: true});
      const unlink = dialog.getByRole('button', {name: 'Sign Out', exact: true});
      const row = await unlink.boundingBox();
      const connect = await google.boundingBox();
      assert.ok(row && connect && Math.abs(connect.width - row.width) < 1);
      await google.click({position: {x: 4, y: connect.height / 2}});
      await dialog.getByRole('alert').filter({hasText: 'Google Web OAuth Client ID'}).waitFor();
      await unlink.click({position: {x: row.width - 4, y: row.height / 2}});
      await dialog.getByRole('alert').filter({hasText: 'Keep the test account connected'}).waitFor();
      await dialog.getByRole('button', {name: 'Close', exact: true}).click();
      await signOut.click({trial: true});
      const accountBounds = await account.boundingBox();
      const bounds = await signOut.boundingBox();
      const trigger = await burger.boundingBox();
      assert.ok(trigger && trigger.x >= 0 && trigger.x + trigger.width <= width);
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
      assert.ok(accountBounds && accountBounds.x >= 0 && accountBounds.x + accountBounds.width <= bounds.x);
    }
    const sibling = await page.context().newPage();
    await sibling.goto(origin + '/calendar/', {waitUntil:'domcontentloaded'});
    const siblingAccount = sibling.getByRole('button', {name:'Cloud Calendars account', exact:true});
    await siblingAccount.click();
    await sibling.getByRole('dialog').getByText('Connected', {exact:true}).waitFor();
    await page.setViewportSize({width: fitWidth - 1, height: 850});
    await burger.waitFor();
    await signOut.click();
    await sibling.getByRole('button', {name:'Sign in with Apple', exact:true}).waitFor();
    assert.equal(await sibling.getByRole('dialog').count(), 0);
    assert.equal(signOutRequests, 1);
    const signIn = page.getByRole('button', {name: 'Sign in with Apple', exact: true});
    await signIn.waitFor();
    await links.waitFor();
    assert.equal(await signOut.count(), 0);
    assert.equal(await account.count(), 0);
    assert.equal(await page.locator('.cal-shell').count(), 0);
    assert.equal(await page.evaluate(() => localStorage.getItem('cc_web_session_v1')), null);
    await page.reload({waitUntil: 'domcontentloaded'});
    await signIn.waitFor();
    assert.equal(await signOut.count(), 0);
    assert.equal(profileRequests, 3);
  } finally {
    await browser.close();
  }
});

test('calendar controls stay aligned, and only web provider connections appear in Calendar', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel: process.env.CHROME_CHANNEL} : {});
  try {
    const page = await browser.newPage({viewport: {width: 1440, height: 900}, locale: 'en-US'});
    const connected = {google: true, microsoft: true};
    const statuses = () => Object.fromEntries(Object.entries(connected).map(([name, value]) =>
      [name, {connected: value, accountEmail: value ? name + '@example.invalid' : null}]));
    const disconnects = [];
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return serveSite(route, url);
      if (url.origin !== apiOrigin) return route.abort();
      const path = url.pathname;
      if (path === '/me/profile') return route.fulfill({json: {principalId: 'test', identities: [{provider:'apple'}],
        verifiedEmails: ['calendar@example.invalid'], connectedProviders: statuses()}});
      if (path === '/web-calendar/state') return route.fulfill({json: {calendar: {}, calendars: [
        {id: 'local', source: 'Local Calendars', accountLocal:true, title: 'My local calendar', allowsChanges:true},
        {id:'old-device-copy', source:'Local Calendars', title:'Provider device copy'},
        {id: 'subscription', source: 'Subscribed Calendars', title: 'Device subscription'},
        {id: 'legacy-mirror', source: 'Google · mobile@example.invalid', title: 'Mobile Google copy'},
        {id: 'mirror', source: 'Microsoft · mobile@example.invalid', providerMirrorID: 'mirror-key', title: 'Mobile Microsoft copy'},
      ], events: []}});
      if (path.startsWith('/web-calendar/providers/')) {
        const provider = path.split('/').pop();
        return route.fulfill({json: {calendars: [{provider, id: provider + '-web', source: provider,
          title: provider + ' web calendar', allowsChanges: true}], events: []}});
      }
      if (path === '/web-calendar/sync-provider') {
        const {provider, disconnect} = route.request().postDataJSON();
        assert.equal(disconnect, true);
        connected[provider] = false;
        disconnects.push(provider);
        return route.fulfill({json: {events: [], sources: {}, connectedProviders: statuses()}});
      }
      return route.fulfill({json: {}});
    });
    await page.addInitScript(() => {
      localStorage.setItem('cc_web_session_v1', 'isolated-test-session');
      localStorage.setItem('cc.mac.view', 'day');
      localStorage.setItem('cc.mac.preferences', JSON.stringify({time:'12'}));
    });
    await page.goto(origin + '/calendar/', {waitUntil: 'domcontentloaded'});
    const toolbar = page.locator('.cal-toolbar__right');
    await toolbar.getByRole('button', {name: 'Calendar views'}).waitFor();
    const centers = await toolbar.locator('button').evaluateAll(buttons => buttons.map(button => {
      const icon = button.querySelector('cc-symbol').getBoundingClientRect(), rect = button.getBoundingClientRect();
      return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2,
        iconX: icon.x + icon.width / 2, iconY: icon.y + icon.height / 2};
    }));
    assert.equal(centers.length, 4);
    for (const c of centers) {
      assert.ok(Math.abs(c.iconX - c.x) < 1 && Math.abs(c.iconY - c.y) < 1);
      assert.ok(Math.abs(c.y - centers[0].y) < 1);
    }
    assert.ok(await page.locator('.tl-hour-lbl').evaluateAll(labels => labels.length === 25 &&
      labels.every(el => el.clientHeight <= 15 && el.scrollWidth <= el.clientWidth)));
    assert.match(await page.locator('.tl-now-pill').innerText(), /[AP]M/);

    await toolbar.getByRole('button', {name: 'Menu', exact: true}).click();
    const menu = page.locator('cc-calendar-menu').first();
    await menu.getByText('My local calendar', {exact:true}).waitFor();
    assert.equal(await menu.getByText('Provider device copy', {exact:true}).count(),0);
    assert.equal(await menu.getByText(/Subscribed Calendars|mobile@example.invalid|Mobile (Google|Microsoft) copy/).count(), 0);
    for (const provider of ['google','microsoft']) {
      const group = menu.locator('details').filter({hasText: provider + '@example.invalid'});
      await group.getByText(provider + ' web calendar', {exact:true}).waitFor();
      await group.getByRole('button', {name: 'Sign out', exact: true}).click();
      await menu.getByRole('button', {name: new RegExp('^sign in with ' + provider + '$','i')}).waitFor();
      assert.equal(await menu.locator('cc-calendar-action-sheet').count(), 0);
    }
    assert.deepEqual(disconnects, ['google','microsoft']);
    await page.reload({waitUntil: 'domcontentloaded'});
    await page.locator('.desktop-menu').click();
    await menu.getByRole('button', {name:'Sign in with Google'}).waitFor();
    await menu.getByRole('button', {name:'Sign in with Microsoft'}).waitFor();
    assert.equal(await menu.getByText(/Subscribed Calendars|mobile@example.invalid/).count(), 0);
    assert.equal(await page.locator('app-header').getByRole('button', {name:'Sign Out', exact:true}).count(), 1);
  } finally {
    await browser.close();
  }
});

test('a restored session loads events during profile verification and displays them only after it succeeds', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel: process.env.CHROME_CHANNEL} : {});
  let releaseProfile, releaseBundle;
  const bundle = new Promise(resolve => { releaseBundle = resolve; });
  const verification = new Promise(resolve => { releaseProfile = resolve; });
  try {
    const page = await browser.newPage({viewport: {width: 1200, height: 850}});
    await page.clock.install();
    await page.addInitScript(() => localStorage.setItem('cc_web_session_v1', 'restored-test-session'));
    let stateRequests = 0;
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        if (/^\/main-[^/]+\.js$/.test(url.pathname)) await bundle;
        return serveSite(route, url);
      }
      if (url.origin !== apiOrigin) return route.abort();
      if (url.pathname === '/me/profile') {
        await verification;
        return route.fulfill({json: {principalId: 'alice', calendarId: 'cal', verifiedEmails: ['alice@example.invalid'], identities: []}});
      }
      if (url.pathname === '/web-calendar/state') {
        assert.equal(route.request().headers().authorization, 'Bearer restored-test-session');
        stateRequests++;
        const tag = 'W/"workspace-one"';
        if (stateRequests > 1) assert.equal(route.request().headers()['if-none-match'], tag);
        if (stateRequests === 2) return route.fulfill({status: 304, headers: {etag: tag}});
        return route.fulfill({headers: {etag: stateRequests === 1 ? tag : 'W/"workspace-two"', 'access-control-expose-headers': 'ETag'}, json: {
          calendar: {id: 'cal'}, calendars: [{id: 'local', title: 'Local calendar', accountLocal: true, allowsChanges: true}],
          events: [{id: 'native.local.example', calendarId: 'local', title: stateRequests === 1 ? 'Restored appointment' : 'Moved appointment',
            start: new Date(Date.now() + 3600000), end: new Date(Date.now() + 7200000)}],
        }});
      }
      return route.fulfill({json: {}});
    });
    const state = page.waitForResponse(response => new URL(response.url()).pathname === '/web-calendar/state');
    const navigation = page.goto(origin + '/calendar/', {waitUntil: 'domcontentloaded'});
    await state; // The real HTML starts the read before Angular's main bundle is allowed to load.
    releaseBundle();
    await navigation;
    assert.equal(await page.locator('.cal-shell').count(), 0);
    releaseProfile();
    await page.locator('.up-next', {hasText: 'Restored appointment'}).waitFor();
    assert.equal(stateRequests, 1);
    const unchanged = page.waitForResponse(r => r.status() === 304 && new URL(r.url()).pathname === '/web-calendar/state');
    await page.clock.fastForward(21000);
    await unchanged;
    await page.locator('.up-next', {hasText: 'Restored appointment'}).waitFor();
    await page.clock.fastForward(21000);
    await page.locator('.up-next', {hasText: 'Moved appointment'}).waitFor();
    assert.equal(stateRequests, 3);
  } finally {
    releaseBundle();
    releaseProfile();
    await browser.close();
  }
});

test('Arabic calendar settings mirror menus and update the visible clock immediately', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel: process.env.CHROME_CHANNEL} : {});
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 840}, locale: 'en-US'});
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return serveSite(route, url);
      if (url.origin !== apiOrigin) return route.abort();
      if (url.pathname === '/me/profile') return route.fulfill({json: {
        principalId: 'fixture', verifiedEmails: ['test@example.invalid'],
        identities: [{provider:'google', email:'test@example.invalid'}],
      }});
      if (url.pathname === '/web-calendar/state') return route.fulfill({json: {calendars: [], events: []}});
      return route.fulfill({json: {}});
    });
    await page.addInitScript(() => {
      localStorage.setItem('cc_web_session_v1', 'isolated-test-session');
      localStorage.setItem('cc.mac.view', 'day');
      localStorage.setItem('cc.mac.preferences', JSON.stringify({time: '24', date:'yearMonthDayDot', firstWeekday:'1'}));
    });
    await page.goto(origin + '/calendar/?lang=ar', {waitUntil: 'domcontentloaded'});
    await page.locator('.studio[dir=rtl] .tl-hour-lbl').first().waitFor();
    const toggleMenu = page.locator('.cal-toolbar__right button.desktop-menu');
    await toggleMenu.click();
    const menu = page.locator('cc-calendar-menu').filter({visible:true}).first();
    const translations = JSON.parse(await readFile(new URL('calendar-locales/ar.json', dist), 'utf8'));
    await menu.getByRole('button', {name:translations['Settings'], exact:true}).click();
    const clock = menu.getByRole('button', {name:translations['Time Format'], exact:true});
    await clock.click();
    const popup = menu.locator('cc-dialog[open]');
    await popup.waitFor();
    const bounds = await popup.boundingBox(), anchor = await clock.boundingBox();
    const expectedLeft = Math.max(8, Math.min(anchor.x, page.viewportSize().width - 8 - bounds.width));
    assert.ok(Math.abs(bounds.x - expectedLeft) < 2);
    await popup.getByRole('menuitemradio').nth(1).click();
    await toggleMenu.click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.tl-hour-lbl')).some(el => /[صم]/.test(el.textContent)));
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('cc.mac.preferences')).time), '12');
  } finally {
    await browser.close();
  }
});

test('Available times shows the selected host calendar’s booking history', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel: process.env.CHROME_CHANNEL} : {});
  const first = {id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', title: 'Studio', revision: 1, slots: []};
  const second = {id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', title: 'Workshop', revision: 1, slots: [], requests: []};
  const booking = (guestName, status, day) => ({
    id: guestName, slotId: guestName, guestName, status, hostName: 'Host', calendarId: first.id, calendarTitle: first.title,
    start: day + 'T13:00:00Z', end: day + 'T14:00:00Z',
  });
  first.requests = [
    booking('Ended', 'accepted', '2000-01-01'),
    booking('Upcoming', 'accepted', '2099-01-01'),
    {...booking('Cancelled', 'declined', '2099-02-01'), cancelledByGuest: true},
    booking('Awaiting response', 'pending', '2099-03-01'),
    booking('Declined', 'declined', '2099-01-10'),
  ];
  try {
    for (const [lang, width, time, dir] of [['bg', 1440, '24', 'ltr'], ['ar', 375, '12', 'rtl']]) {
      const page = await browser.newPage({viewport: {width, height: 850}});
      const labels = JSON.parse(await readFile(new URL('calendar-locales/' + lang + '.json', dist), 'utf8'));
      const cancellations = [];
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) return serveSite(route, url);
        if (url.origin !== apiOrigin) return route.abort();
        if (url.pathname === '/me/profile') return route.fulfill({json: {principalId:'host', verifiedEmails:[], identities:[{provider:'apple'}]}});
        if (url.pathname === '/booking-calendars/'+first.id+'/requests/Upcoming/host-cancel') {
          cancellations.push(route.request().postDataJSON().revision);
          return route.fulfill({json:{id:'Upcoming'}});
        }
        if (url.pathname === '/booking-calendars') return route.fulfill({json: {
          canHostBookings:true, calendars:[first, second], appointments:[booking('Personal history', 'past', '1999-01-01')],
        }});
        return route.fulfill({json: {calendars:[], events:[]}});
      });
      await page.addInitScript(time => {
        localStorage.setItem('cc_web_session_v1', 'isolated-test-session');
        localStorage.setItem('cc.mac.preferences', JSON.stringify({time, date:'yearMonthDayDot', firstWeekday:'1'}));
      }, time);
      await page.goto(origin + '/calendar/bookings/?bookingMode=availability&lang=' + lang);
      await checkNoHover(page, page.locator('.calendar-open').first(), 'strong');
      assert.equal(await page.locator('app-web-calendar-page button[title], app-header button[title]').count(),0);
      for (const calendar of [first, second]) {
        await page.getByRole('button', {name:calendar.title + ' · ' + labels['Multi-day calendar view']}).click();
        await page.getByRole('button', {name:labels['Available times'], exact:true}).click();
        const sheet = page.getByRole('dialog', {name:labels['Available times']});
        const history = sheet.getByRole('region', {name:labels.History});
        await history.waitFor();
        assert.equal(await history.evaluate(el => getComputedStyle(el).direction), dir);
        if (calendar === first) {
          assert.deepEqual(await history.locator('.details > strong:first-child').allTextContents(), ['Cancelled','Declined','Ended']);
          assert.equal(await history.locator('.status').first().innerText(), labels.Cancelled);
          assert.equal(await history.getByRole('button').count(), 0);
          const cancel = sheet.locator('cc-event-removal-button').getByRole('button',{name:labels['Cancel booking'],exact:true});
          assert.equal(await cancel.count(),1);
          await cancel.click();
          await page.getByRole('button',{name:labels['Keep booking'],exact:true}).click();
          assert.deepEqual(cancellations,[]);
          await cancel.click();
          const confirm = page.locator('cc-calendar-action-sheet').getByRole('button',{name:labels['Cancel booking'],exact:true});
          await Promise.all([
            page.waitForResponse(response=>response.url().endsWith('/requests/Upcoming/host-cancel')),
            confirm.click(),
          ]);
          await confirm.waitFor({state:'hidden'});
          assert.deepEqual(cancellations,[1]);
        } else {
          await history.getByText(labels['No bookings yet.'], {exact:true}).waitFor();
          assert.equal(await history.locator('.reservation-summary').count(), 0);
        }
        await sheet.getByRole('button', {name:labels.Close, exact:true}).click();
        await page.locator('.cal-toolbar').getByRole('button', {name:labels.Back, exact:true}).click();
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
});

test('Booking calendars default to manual confirmation and retain edits to automatic confirmation', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel: process.env.CHROME_CHANNEL} : {});
  try {
    for (const [lang, width, time, dir] of [['bg', 1440, '24', 'ltr'], ['ar', 375, '12', 'rtl']]) {
      const page = await browser.newPage({viewport:{width, height:850},hasTouch:width<600});
      page.setDefaultTimeout(12000);
      const labels = JSON.parse(await readFile(new URL('calendar-locales/' + lang + '.json', dist), 'utf8'));
      let calendar;
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) return serveSite(route, url);
        if (url.origin !== apiOrigin) return route.abort();
        if (url.pathname === '/me/profile') return route.fulfill({json:{principalId:'host', verifiedEmails:[], identities:[{provider:'apple'}]}});
        if (url.pathname === '/booking-calendars') return route.fulfill({json:{canHostBookings:true, calendars:calendar ? [calendar] : [], appointments:[]}});
        if (url.pathname.startsWith('/booking-calendars/') && route.request().method() === 'PUT') {
          const data = route.request().postDataJSON();
          calendar = {...data, id:url.pathname.split('/').pop(), requests:[], revision:data.revision + 1};
          return route.fulfill({json:{id:calendar.id, revision:calendar.revision}});
        }
        return route.fulfill({json:{calendars:[], events:[]}});
      });
      await page.addInitScript(time => {
        localStorage.setItem('cc_web_session_v1', 'isolated-test-session');
        localStorage.setItem('cc.mac.preferences', JSON.stringify({time, date:'yearMonthDayDot', firstWeekday:'1'}));
      }, time);
      await page.goto(origin + '/calendar/bookings/?bookingMode=availability&lang=' + lang);
      const sheet = page.getByRole('dialog');
      const toggle = sheet.getByRole('switch', {name:labels['Automatically confirm bookings']});
      const save = sheet.getByRole('button', {name:labels.Save, exact:true});
      const edit = page.getByRole('button', {name:labels['Edit Calendar'], exact:true});
      await page.getByRole('button', {name:labels['Create booking calendar']}).click();
      assert.equal(await toggle.isChecked(), false);
      assert.equal(await toggle.evaluate(el => getComputedStyle(el).direction), dir);
      const name = sheet.getByRole('textbox', {name:labels.Name});
      const press = target => width<600 ? target.tap() : target.click();
      const focused = target => target.evaluate(el=>el===document.activeElement);
      await name.fill('Studio');
      await press(name);
      assert.ok(await focused(name));
      const description = sheet.getByRole('textbox', {name:labels.Description, exact:true});
      await press(description);
      assert.ok(await focused(description));
      await description.fill('Studio\nДетайли · موعد');
      const heading = sheet.locator('#bookings-sheet-title');
      // Reproduce calendar controls that suppress native mouse focus and stop bubbling.
      await heading.evaluate(el=>{
        el.addEventListener('mousedown',e=>e.preventDefault(),{once:true});
        el.addEventListener('click',e=>e.stopPropagation(),{once:true});
      });
      await press(heading);
      assert.equal(await focused(description),false);
      assert.equal(await description.inputValue(),'Studio\nДетайли · موعد');
      await press(name);
      await press(heading);
      assert.equal(await focused(name),false);
      await press(description);
      await press(sheet.locator('.type-option'));
      await sheet.locator('.type-option[aria-pressed]').first().click();
      await toggle.click();
      await save.click();
      await edit.click();
      assert.equal(calendar.autoConfirm, true);
      assert.equal(await description.inputValue(),'Studio\nДетайли · موعد');
      await description.fill('');
      assert.equal(await toggle.isChecked(), true);
      await toggle.click();
      await save.click();
      await sheet.waitFor({state:'hidden'});
      assert.equal(calendar.autoConfirm, false);
      assert.equal(calendar.calendarDescription, '');
      await edit.click();
      assert.equal(await toggle.isChecked(), false);
      await sheet.getByRole('button',{name:labels.Close,exact:true}).click();
      await page.getByRole('button',{name:'Studio · '+labels['Multi-day calendar view']}).click();
      await page.getByRole('button',{name:labels['Available times'],exact:true}).click();
      const times = page.getByRole('dialog',{name:labels['Available times']});
      await times.getByRole('button',{name:labels['Add time slot'],exact:true}).click();
      const editor = page.locator('cc-dialog[open]').filter({has:page.locator('textarea.description-editor')});
      const notes = editor.getByRole('textbox',{name:labels.Description,exact:true});
      await notes.fill('Инструкции\nتفاصيل الموعد');
      await editor.getByRole('button',{name:labels.Save,exact:true}).click();
      await times.getByText('Инструкции تفاصيل الموعد',{exact:true}).click();
      assert.equal(await notes.inputValue(),'Инструкции\nتفاصيل الموعد');
      await page.close();
    }
  } finally { await browser.close(); }
});

async function checkNoHover(page, target, child) {
  await target.waitFor();
  const subject = child ? target.locator(child) : target;
  const style = () => subject.evaluate(el => {
    const s = getComputedStyle(el);
    return [s.color,s.backgroundColor,s.borderColor,s.transform,s.boxShadow];
  });
  await page.mouse.move(1,1);
  const before = await style();
  await target.hover();
  await subject.evaluate(async el => {
    getComputedStyle(el).color;
    await Promise.all(el.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished.catch(()=>{})));
  });
  assert.deepEqual(await style(),before);
  assert.equal(await target.getAttribute('title'),null);
}

test('signed-out booking controls follow the calendar language and direction', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel:process.env.CHROME_CHANNEL} : {});
  try {
    for (const [lang,dir,width] of [['bg','ltr',1200],['ar','rtl',375],['kk','ltr',320]]) {
      const page = await browser.newPage({viewport:{width,height:820}});
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        return url.origin === origin ? serveSite(route,url) : route.abort();
      });
      const labels = JSON.parse(await readFile(new URL('calendar-locales/'+lang+'.json',dist),'utf8'));
      await page.goto(origin+'/calendar/bookings/?lang='+lang);
      await page.locator('.studio[dir="'+dir+'"] app-platform-auth-card').waitFor({timeout:10000});
      await page.getByRole('button',{name:labels['Sign in with Apple'],exact:true}).waitFor({timeout:5000});
      await page.getByRole('button',{name:labels['Continue with Email'],exact:true}).waitFor({timeout:5000});
      assert.ok(await page.locator('app-platform-auth-card').evaluate(card => {
        const rect = card.getBoundingClientRect();
        return rect.left >= -1 && rect.right <= innerWidth + 1 && card.scrollWidth <= card.clientWidth + 1;
      }),lang);
      assert.equal(await page.locator('input[name=email]').getAttribute('placeholder'),labels['Email address (you@company.com)']);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('booking email landing offers the app, the matching signed-in request and the App Store', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel:process.env.CHROME_CHANNEL} : {});
  const calendar = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', request = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const record = {id:request,calendarId:calendar,calendarTitle:'Studio',guestName:'Guest',hostName:'Host',
    start:'2099-01-01T13:00:00Z',end:'2099-01-01T14:00:00Z',status:'pending',title:'Private lesson'};
  try {
    for (const [lang,mode,width,time,dir] of [['bg','availability',1280,'24','ltr'],['ar','appointments',320,'12','rtl']]) {
      const page = await browser.newPage({viewport:{width,height:820}});
      page.setDefaultTimeout(12000);
      const labels = JSON.parse(await readFile(new URL('calendar-locales/'+lang+'.json',dist),'utf8'));
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) return serveSite(route,url);
        if (url.origin !== apiOrigin) return route.abort();
        if (url.pathname === '/me/profile') return route.fulfill({json:{principalId:'person',verifiedEmails:[],identities:[{provider:'apple'}]}});
        if (url.pathname === '/booking-calendars') return route.fulfill({json:mode === 'availability'
          ? {canHostBookings:true, calendars:[{id:calendar,title:'Studio',slots:[],revision:1,requests:[record]}],appointments:[]}
          : {calendars:[],appointments:[record]}});
        return route.fulfill({json:{events:[],calendars:[]}});
      });
      await page.addInitScript(time => {
        localStorage.setItem('cc_web_session_v1','isolated-test-session');
        localStorage.setItem('cc.mac.preferences',JSON.stringify({time,date:'yearMonthDayDot',firstWeekday:'1'}));
      },time);
      const landing = origin+'/open/booking/?bookingMode='+mode+'&lang='+lang;
      await page.goto(landing+'#calendar='+calendar+'&request='+request);
      await page.getByRole('link',{name:labels['Open in Cloud Calendars']}).waitFor();
      assert.equal(await page.locator('html').getAttribute('dir'),dir);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.equal(await page.locator('#app').getAttribute('href'),'cloudcalendars://booking?mode='+mode+'&calendar='+calendar+'&request='+request);
      assert.equal(await page.locator('#store').getAttribute('href'),'https://apps.apple.com/app/id6744690319');
      assert.ok(!(await page.locator('body').innerText()).includes(record.title));
      await page.getByRole('link',{name:labels['Open Web Calendar']}).click();
      const sheet = page.getByRole('dialog',{name:labels[mode === 'availability' ? 'Booking' : 'My booking'],exact:true});
      await sheet.getByText(record.title,{exact:true}).waitFor();
      await sheet.getByText(mode === 'availability' ? 'Guest' : 'Studio',{exact:true}).waitFor();
      await page.goto(landing+'#calendar=bad&request=bad');
      assert.equal(await page.locator('#app').isVisible(),false);
      assert.equal(new URL(await page.locator('#web').getAttribute('href')).hash,'');
      await page.close();
    }
  } finally { await browser.close(); }
});

test('public Bookings catalog searches every page, shows free times and requires sign-in only to book', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel:process.env.CHROME_CHANNEL} : {});
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', second = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  try {
    for (const [lang,width,dir,time] of [['bg',1600,'ltr','24'],['ar',320,'rtl','12']]) {
      const page = await browser.newPage({viewport:{width,height:820},timezoneId:'Europe/Sofia'});
      page.setDefaultTimeout(10000);
      const labels = JSON.parse(await readFile(new URL('calendar-locales/'+lang+'.json',dist),'utf8'));
      const calls=[], writes=[];
      let available=true, owner=false;
      const profile={principalId:'guest',verifiedEmails:['guest@example.invalid'],identities:[]};
      const free={id:'real-slot',start:'2099-01-03T13:00:00Z',end:'2099-01-03T14:00:00Z'};
      if (lang==='ar') await page.addInitScript(()=>localStorage.setItem('cc_web_session_v1','isolated-test-session'));
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) return serveSite(route,url);
        if (url.origin !== apiOrigin) return route.abort();
        calls.push(url.pathname);
        if (url.pathname === '/public-bookings') {
          assert.equal(route.request().headers().authorization,undefined);
          return route.fulfill({json:url.searchParams.get('after')===id
            ? {calendars:[{id:second,title:'Salon',appointmentType:'Haircut',hostName:'Alex'}],next:null}
            : {calendars:[{id,title:'Studio',appointmentType:'Massage',hostName:'María',calendarDescription:'Relax'}],next:id}});
        }
        if (url.pathname === '/public-bookings/'+id) {
          if (url.searchParams.get('from')==='next') return route.fulfill({json:{nextFrom:null,slots:[
            {start:'2099-01-03T14:00:00Z',end:'2099-01-03T15:00:00Z'},
            {start:'2099-01-03T22:00:00Z',end:'2099-01-03T23:00:00Z'},
            {start:'2099-01-04T11:00:00Z',end:'2099-01-05T11:00:00Z',allDay:true,timeZone:'Pacific/Auckland'},
          ]}});
          return route.fulfill({json:{nextFrom:writes.length?null:'next',slots:writes.length?[]:[{start:free.start,end:free.end}]}});
        }
        if (url.pathname==='/booking-calendars/'+id+'/booking-access') return route.fulfill({json:{isOwner:owner}});
        if (url.pathname==='/me/profile') return route.fulfill({json:profile});
        if (url.pathname==='/auth/email/request-code') return route.fulfill({json:{sent:true,expiresInSeconds:60}});
        if (url.pathname==='/auth/email/verify-code') return route.fulfill({json:{deviceToken:'isolated-test',profile}});
        if (url.pathname==='/booking-calendars/'+id) return route.fulfill({json:{id,title:'Studio',isOwner:false,slots:available?[free]:[],busy:[]}});
        if (url.pathname.startsWith('/booking-calendars/'+id+'/requests/') && route.request().method()==='PUT') {
          writes.push(route.request().postDataJSON());
          return route.fulfill({json:{id:'test',status:lang==='bg'?'accepted':'pending'}});
        }
        return route.fulfill({json:{}});
      });
      await page.addInitScript(time => localStorage.setItem('cc.mac.preferences',JSON.stringify({time,date:'yearMonthDayDot',firstWeekday:'1'})),time);
      await page.goto(origin+'/catalog/?lang='+lang);
      const catalog=page.locator('app-bookings-page');
      await catalog.getByText('Salon',{exact:true}).waitFor();
      assert.equal(await catalog.locator('section').getAttribute('dir'),dir);
      assert.equal(await page.locator('app-platform-auth-card').count(),0);
      const header = page.locator('app-header');
      if (width < 500) await header.locator('.hdr__burger').click();
      const link = header.getByRole('link',{name:labels.Bookings,exact:true});
      await link.waitFor();
      assert.equal(await link.getAttribute('aria-current'),'page');
      if (width < 500) await header.locator('.hdr__burger').click();
      const search=catalog.getByRole('searchbox',{name:labels['Search by name, category, or link']});
      for (const value of ['maria','Relax',labels['Health and wellness'],labels.Massage,origin+'/calendar/bookings/?bookingCalendar='+id]) {
        await search.fill(value);
        await catalog.getByText('Salon',{exact:true}).waitFor({state:'hidden'});
        assert.equal(await catalog.locator('article').count(),1);
      }
      await search.fill('');
      await catalog.getByRole('combobox',{name:labels.Category}).selectOption('Health and wellness');
      await catalog.getByRole('combobox',{name:labels['Appointment type']}).selectOption('Massage');
      await catalog.getByText('Salon',{exact:true}).waitFor({state:'hidden'});
      assert.equal(await catalog.locator('.listing').count(),1);
      await catalog.locator('.listing').click();
      const viewer = catalog.getByRole('dialog',{name:'Studio'});
      const grid = viewer.locator('cc-guest-booking-grid');
      const slot = grid.locator('.day .block').first();
      await slot.waitFor();
      assert.equal(await grid.locator('.days .day').count(),width < 600 ? 3 : 7);
      assert.equal(await viewer.evaluate(el => getComputedStyle(el).direction),dir);
      assert.ok(await viewer.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert.equal(await viewer.getByText(labels.Book,{exact:true}).count(),0);
      const prompt=page.locator('cc-guest-booking-action cc-dialog[open]');
      const expected=time==='24'?/2099\.01\.03.*15:00/:/٢٠٩٩\.٠١\.٠٣.*٣:٠٠/;
      const cancel=async()=>{
        assert.match(await prompt.innerText(),expected);
        await prompt.getByRole('button',{name:labels.Cancel,exact:true}).click();
        await prompt.waitFor({state:'hidden'});
        assert.equal(writes.length,0);
      };
      await slot.click();
      await prompt.waitFor();
      assert.equal(await prompt.getAttribute('aria-modal'),'true');
      assert.ok(await page.evaluate(()=>[12,innerHeight-18].every(y=>{
        const top=document.elementFromPoint(innerWidth/2,y);
        return top?.closest('.cc-shade,cc-dialog[open]') && !top.closest('app-header,cc-app-store-bridge');
      })));
      assert.equal(await prompt.evaluate(el=>getComputedStyle(el).direction),dir);
      assert.equal(await catalog.locator('dialog').count(),0);
      assert.ok(await slot.evaluate(el=>!!el.closest('[inert]')));
      await page.keyboard.press('Shift+Tab');
      assert.ok(await prompt.getByRole('button',{name:labels.Cancel,exact:true}).evaluate(el=>el===document.activeElement));
      await page.keyboard.press('Tab');
      assert.ok(await prompt.getByRole('button',{name:labels.Book,exact:true}).evaluate(el=>el===document.activeElement));
      await page.keyboard.press('Escape');
      await prompt.waitFor({state:'hidden'});
      assert.ok(await slot.evaluate(el=>document.activeElement===el && !el.closest('[inert]')));
      await slot.click();
      await cancel();
      const date = grid.getByRole('button',{name:labels['Choose date range']});
      const initial = await date.innerText();
      await grid.getByRole('button',{name:labels['Next period']}).click();
      await grid.getByText(labels['No available times.'],{exact:true}).waitFor();
      assert.notEqual(await date.innerText(),initial);
      await grid.getByRole('button',{name:labels['Previous period']}).click();
      await slot.waitFor();
      await date.click();
      await viewer.locator('cc-date-grid').waitFor();
      await date.click();
      await viewer.getByRole('button',{name:labels.List,exact:true}).click();
      await viewer.locator('li').waitFor();
      const firstRow=viewer.locator('li button').first();
      assert.match(await firstRow.getAttribute('aria-label'),expected);
      assert.ok((await firstRow.innerText()).includes(labels.Book));
      assert.doesNotMatch(await firstRow.innerText(),/2099|٢٠٩٩/);
      await viewer.getByRole('button',{name:labels['More available times']}).click();
      const days=viewer.locator('.slot-day');
      await days.nth(2).waitFor();
      assert.equal(await days.count(),3);
      assert.equal(await days.first().locator('li').count(),2);
      for (const [index,day] of (lang==='bg'?['03','04','05']:['٠٣','٠٤','٠٥']).entries()) {
        assert.ok((await days.nth(index).locator('h4').innerText()).includes(day));
      }
      assert.ok((await days.last().innerText()).includes(labels['All-day']));
      assert.ok(await viewer.locator('.times').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      const changeClock=cycle=>page.evaluate(time=>{
        const key='cc.mac.preferences';
        localStorage.setItem(key,JSON.stringify({...JSON.parse(localStorage.getItem(key)),time}));
        window.dispatchEvent(new StorageEvent('storage',{key}));
      },cycle);
      await changeClock(time==='24'?'12':'24');
      await firstRow.filter({hasText:time==='24'?/3:00/:/١٥:٠٠/}).waitFor();
      await changeClock(time);
      await firstRow.filter({hasText:time==='24'?/15:00/:/٣:٠٠/}).waitFor();
      await firstRow.click();
      await cancel();
      await viewer.getByRole('button',{name:labels.Close,exact:true}).click();
      await viewer.waitFor({state:'hidden'});
      await catalog.locator('.listing').click();
      await slot.waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      if (lang==='bg') assert.ok(calls.every(path => path==='/public-bookings' || path==='/public-bookings/'+id));
      else assert.ok(calls.includes('/booking-calendars/'+id+'/booking-access'));
      await slot.click();
      const confirm=prompt.getByRole('button',{name:labels.Book,exact:true});
      if (lang==='ar') assert.ok((await prompt.innerText()).includes('guest@example.invalid'));
      await confirm.click();
      if (lang==='bg') {
        const auth=page.locator('app-platform-auth-card');
        await auth.locator('input[name=email]').fill('guest@example.invalid');
        await auth.locator('button[type=submit]').last().click();
        await auth.locator('input[name=otp]').fill('123456');
        await auth.locator('button[type=submit]').last().click();
        assert.match(await prompt.innerText(),expected);
        assert.ok((await prompt.innerText()).includes('guest@example.invalid'));
        assert.equal(writes.length,0);
        await confirm.click();
      }
      assert.ok((await viewer.locator('.receipt').innerText()).includes(labels[lang==='bg'?'Accepted':'Pending']));
      assert.equal(writes.length,1);
      assert.equal(writes[0].slotId,free.id);
      assert.ok(!(await viewer.innerText()).includes('guest@example.invalid'));
      assert.equal(writes[0].notificationPreferences.language,lang);
      await slot.waitFor({state:'hidden'});
      // A time may be claimed by someone else while the confirmation is open.
      await viewer.getByRole('button',{name:labels.Close,exact:true}).click();
      await viewer.waitFor({state:'hidden'});
      writes.length=0;
      await catalog.locator('.listing').click();
      await slot.waitFor();
      await viewer.getByRole('button',{name:labels.List,exact:true}).click();
      await firstRow.click();
      available=false;
      await confirm.click();
      assert.equal(await viewer.locator('.receipt').innerText(),labels['This time slot is no longer available.']);
      assert.ok(!(await viewer.innerText()).includes('guest@example.invalid'));
      assert.equal(writes.length,0);
      await viewer.getByRole('button',{name:labels.Close,exact:true}).click();
      await viewer.waitFor({state:'hidden'});
      owner=true;
      await catalog.locator('.listing').click();
      await viewer.locator('.notice').filter({hasText:labels['Your booking calendar']}).waitFor();
      assert.ok(!(await viewer.innerText()).includes('guest@example.invalid'));
      await slot.waitFor();
      assert.equal(await slot.isEnabled(),false);
      await viewer.getByRole('button',{name:labels.List,exact:true}).click();
      await firstRow.waitFor();
      assert.equal(await firstRow.isEnabled(),false);
      assert.equal(await viewer.getByText(labels.Book,{exact:true}).count(),0);
      assert.equal(writes.length,0);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('location demo filters individual appointments in both views and never submits a booking', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel:process.env.CHROME_CHANNEL} : {});
  try {
    for (const [lang,width,city] of [['bg',1280,'софия'],['ar',360,'SOFIA']]) {
      const page=await browser.newPage({viewport:{width,height:800}});
      const labels=JSON.parse(await readFile(new URL('calendar-locales/'+lang+'.json',dist),'utf8'));
      const calls=[];
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin===origin) return serveSite(route,url);
        if(url.origin===apiOrigin) calls.push(url.pathname);
        return route.abort();
      });
      await page.goto(origin+'/catalog/?demo=1&lang='+lang);
      const catalog=page.locator('app-bookings-page');
      await catalog.locator('.listing').nth(2).waitFor();
      assert.equal(await catalog.locator('h1').count(),0);
      const input=catalog.getByRole('searchbox',{name:labels.Location,exact:true});
      await input.fill(city);
      await catalog.locator('.listing').nth(1).waitFor();
      assert.equal(await catalog.locator('.listing').count(),2);
      await catalog.locator('.listing').filter({hasText:'Studio 12'}).click();
      const viewer=catalog.getByRole('dialog',{name:'Studio 12'});
      const blocks=viewer.locator('.block');
      await blocks.first().waitFor();
      assert.ok((await blocks.allTextContents()).every(s=>s.includes('Sofia')&&!s.includes('Plovdiv')));
      await viewer.getByRole('button',{name:labels.List,exact:true}).click();
      const times=viewer.locator('.time');
      await times.first().waitFor();
      assert.equal(await times.count(),14);
      assert.ok((await times.allTextContents()).every(s=>s.includes('Sofia')&&!s.includes('Plovdiv')));
      await times.first().click();
      await page.locator('cc-guest-booking-action cc-dialog[open]').getByRole('button',{name:labels.Book,exact:true}).click();
      await viewer.locator('.receipt').waitFor();
      assert.equal(await times.count(),13);
      await viewer.locator('button.close:visible').first().click();
      const mine=page.locator('a[href*="bookingMode=appointments"][href*="demo=1"]:visible');
      if(!await mine.count()) await page.locator('.hdr__burger').click();
      await mine.first().click();
      await page.locator('cc-bookings .reservation-summary span').filter({hasText:/^Studio 12$/}).first().waitFor();
      assert.deepEqual(calls.filter(p=>p.includes('booking')),[]);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('signed-in search preserves the location in the list and MultiDay',async()=>{
  const browser=await chromium.launch(process.env.CHROME_CHANNEL ? {channel:process.env.CHROME_CHANNEL} : {});
  try {
    const page=await browser.newPage({viewport:{width:1280,height:900}});
    const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', urls=[];
    const row={id,title:'Studio 12',hostName:'Mira',isOwner:false,appointmentType:'Massage'};
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin) return serveSite(route,url);
      if(url.origin!==apiOrigin) return route.abort();
      if(url.pathname==='/me/profile') return route.fulfill({json:{principalId:'guest',verifiedEmails:[],identities:[{provider:'apple'}]}});
      if(url.pathname==='/booking-calendars') return route.fulfill({json:{calendars:[],appointments:[]}});
      if(url.pathname==='/booking-calendars/directory') return route.fulfill({json:{calendars:url.searchParams.get('location')==='Sofia'?[row]:[],next:null}});
      if(url.pathname==='/booking-calendars/'+id) {
        urls.push(url);
        return route.fulfill({json:{...row,slots:[{id:'slot',location:'Sofia',start:'2099-01-03T13:00:00Z',end:'2099-01-03T14:00:00Z'}]}});
      }
      return route.fulfill({json:{calendars:[],events:[]}});
    });
    await page.addInitScript(()=>localStorage.setItem('cc_web_session_v1','isolated-test-session'));
    await page.goto(origin+'/calendar/bookings/?lang=en');
    await page.getByRole('button',{name:'Open booking calendar',exact:true}).click();
    await page.getByRole('searchbox',{name:'Location',exact:true}).fill('Sofia');
    await page.getByText('Studio 12',{exact:true}).click();
    await page.getByText('Sofia',{exact:true}).waitFor();
    await page.locator('cc-dialog[open] cc-section-picker button').last().click();
    await page.locator('cc-guest-booking-grid .block').first().waitFor();
    assert.ok(urls.some(url=>url.searchParams.has('to')));
    assert.ok(urls.every(url=>url.searchParams.get('location')==='Sofia'));
  } finally { await browser.close(); }
});

test('MultiDay cancels confirmed host and guest bookings only after confirmation', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel:process.env.CHROME_CHANNEL} : {});
  const calendarId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const date = new Date(Date.now() + 86400000).toISOString().slice(0,10);
  const next = new Date(Date.now() + 2*86400000).toISOString().slice(0,10);
  try {
    for (const [lang,width,time,dir] of [['bg',1440,'24','ltr'],['ar',375,'12','rtl']]) {
      const page = await browser.newPage({viewport:{width,height:850}, timezoneId:'UTC'});
      page.setDefaultTimeout(9000);
      const labels = JSON.parse(await readFile(new URL('calendar-locales/'+lang+'.json',dist),'utf8'));
      const request = {id:'confirmed',slotId:'studio',guestName:'Alex',hostName:'Daria',calendarId,calendarTitle:'Studio',
        status:'accepted',start:date+'T10:00:00Z',end:date+'T11:00:00Z',allDay:lang==='ar'};
      if (request.allDay) Object.assign(request,{start:date+'T00:00:00Z',end:next+'T00:00:00Z',timeZone:'UTC'});
      const calls = [];
      let host = true, cancelled = false;
      await page.route('**/*',route=>{
        const url = new URL(route.request().url());
        if (url.origin===origin) return serveSite(route,url);
        if (url.origin!==apiOrigin) return route.abort();
        if (url.pathname==='/me/profile') return route.fulfill({json:{principalId:host?'owner':'guest',verifiedEmails:[],identities:[{provider:'apple'}]}});
        if (url.pathname==='/booking-calendars') {
          const rows = cancelled ? [{...request,status:'declined',cancelledByHost:host,cancelledByGuest:!host}] : [request];
          return route.fulfill({json:{canHostBookings:host, calendars:host?[{id:calendarId,title:'Studio',revision:7,slots:[],requests:rows}]:[],appointments:host?[]:rows}});
        }
        if (url.pathname.startsWith('/booking-calendars/') && route.request().method()==='PUT') {
          calls.push([url.pathname,route.request().postDataJSON()?.revision]);
          cancelled = true;
          return route.fulfill({json:{id:request.id}});
        }
        return route.fulfill({json:{calendars:[],events:[]}});
      });
      await page.addInitScript(time=>{
        localStorage.setItem('cc_web_session_v1','isolated-test-session');
        localStorage.setItem('cc.mac.preferences',JSON.stringify({time,date:'yearMonthDayDot',firstWeekday:'1'}));
      },time);
      for (host of [true,false]) {
        cancelled = false;
        calls.length = 0;
        await page.goto(origin+'/calendar/bookings/?bookingMode='+(host?'availability':'appointments')+'&lang='+lang);
        if (host) await page.locator('.calendar-open').first().click();
        else await page.locator('cc-bookings cc-section-picker').getByRole('button',{name:labels.MultiDay,exact:true}).click();
        const tile = host ? page.locator(request.allDay?'.allday-pill':'.ev-block').filter({hasText:'Alex'}).first()
          : page.locator('cc-guest-booking-grid .block').filter({hasText:'Studio'}).first();
        const menu = page.locator('cc-dialog.native-context');
        const dialog = page.locator('cc-calendar-action-sheet');
        for (const keep of [true,false]) {
          await tile.click({button:width > 600 && (host || keep) ? 'right' : 'left'});
          await menu.waitFor();
          assert.equal(await menu.evaluate(el=>getComputedStyle(el).direction),dir);
          assert.equal(await menu.getByRole('menuitem',{name:labels.Delete,exact:true}).count(),0);
          await menu.getByRole('menuitem',{name:labels['Cancel booking'],exact:true}).click();
          await dialog.waitFor();
          assert.deepEqual(calls,[]);
          await dialog.getByRole('button',{name:labels[keep?'Keep booking':'Cancel booking'],exact:true}).click();
          await dialog.waitFor({state:'hidden'});
          if (keep) assert.deepEqual(calls,[]);
        }
        if (host) await tile.waitFor({state:'hidden'});
        else {
          await page.locator('cc-guest-booking-grid .block').filter({hasText:labels.Cancelled}).first().click();
          await menu.waitFor();
          assert.equal(await menu.getByRole('menuitem',{name:labels['Cancel booking'],exact:true}).count(),0);
        }
        assert.deepEqual(calls,[['/booking-calendars/'+calendarId+'/requests/confirmed/'+(host?'host-cancel':'cancel'),host?7:undefined]]);
      }
      await page.close();
    }
  } finally {await browser.close();}
});

test('Booking notes are available on confirmed requests in both roles and directions', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel:process.env.CHROME_CHANNEL} : {});
  try {
    const date = new Date(Date.now()+4*86400000).toISOString().slice(0,10);
    const calendarId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    for (const [lang,width,dir,time] of [['bg',1280,'ltr','24'],['ar',375,'rtl','12']]) {
      const labels = JSON.parse(await readFile(new URL('calendar-locales/'+lang+'.json',dist),'utf8'));
      for (const host of [false,true]) {
        const page = await browser.newPage({viewport:{width,height:830},timezoneId:'Europe/Sofia',colorScheme:host?'dark':'light'});
        page.setDefaultTimeout(15000);
        const r = {id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',slotId:'studio',guestName:'Cloud Calendars user',hostName:'Cloud Calendars user',calendarId,
          calendarTitle:'Студио 12',status:'accepted',start:date+'T13:00:00Z',end:date+'T14:00:00Z',noteCount:3,unreadNoteCount:host?2:1};
        const receipts=[];
        const notes = [
          {id:'1',author:'guest',text:'Здравейте! Кой вход да използвам за студиото?',createdAt:'2026-12-03T15:02:00Z'},
          {id:'2',author:'host',text:'Здравейте, Алекс! Влезте през вход Б. Студиото е на втория етаж.',createdAt:'2026-12-03T15:04:00Z'},
          {id:'3',author:'guest',text:'Благодаря! Ще бъда там в 15:00.',createdAt:'2026-12-03T15:05:00Z'}
        ];
        const checkRefresh = !host && lang === 'bg';
        if (checkRefresh) await page.clock.install();
        let readStatus = 200, workspaceStatus = 200, stale = false;
        const participants={guestName:'Алекс Иванов',hostName:'Мария Петрова'};
        const path = '/booking-calendars/'+calendarId+'/requests/'+r.id+'/notes';
        await page.route('**/*',route=>{
          const request = route.request(), url = new URL(request.url());
          if (url.origin===origin) return serveSite(route,url);
          if (url.origin!==apiOrigin) return route.abort();
          if (url.pathname==='/me/profile') return route.fulfill({json:{principalId:host?'owner':'guest',verifiedEmails:[],identities:[{provider:'apple'}]}});
          if (url.pathname==='/booking-calendars') {
            if (workspaceStatus !== 200) return route.fulfill({status:workspaceStatus,json:{message:'Temporary failure'}});
            const rows = [r,{...r,id:'pending',status:'pending'},{...r,id:'cancelled',status:'declined',cancelledByGuest:true}];
            return route.fulfill({json:{canHostBookings:host, calendars:host?[{id:calendarId,title:r.calendarTitle,revision:7,slots:[],requests:rows}]:[],appointments:host?[]:rows}});
          }
          if (url.pathname===path && request.method()==='GET') return route.fulfill({status:readStatus,json:readStatus===200?{...participants,notes:stale?[]:notes,unreadNoteCount:r.unreadNoteCount}:{message:'Unavailable'}});
          if (url.pathname===path+'-read' && request.method()==='PUT') {
            receipts.push(request.postDataJSON().noteId);
            r.unreadNoteCount=0;
            return route.fulfill({json:{unreadNoteCount:0}});
          }
          if (url.pathname.startsWith(path+'/') && request.method()==='PUT') {
            const body = request.postDataJSON();
            assert.equal(body.author,undefined);
            notes.push({id:url.pathname.split('/').at(-1),author:host?'host':'guest',text:body.text,createdAt:new Date().toISOString()});
            return route.fulfill({json:{notes}});
          }
          return route.fulfill({json:{calendars:[],events:[]}});
        });
        await page.addInitScript(({time,host})=>{
          localStorage.setItem('cc_theme',host?'dark':'light');
          localStorage.setItem('cc_web_session_v1','isolated-test-session');
          localStorage.setItem('cc.mac.preferences',JSON.stringify({time,date:'dayMonthYearDot',firstWeekday:'1'}));
        },{time,host});
        await page.goto(origin+'/calendar/bookings/?bookingMode='+(host?'availability':'appointments')+'&lang='+lang);
        const toggle = page.locator('.notes-button');
        const modal = page.locator('cc-dialog[open][aria-labelledby="booking-notes-title"]');
        const closeNotes = () => modal.getByRole('button',{name:labels.Close,exact:true}).click();
        const badge = toggle.locator('.unread-badge');
        await badge.waitFor();
        assert.deepEqual(receipts,[]);
        assert.equal(await badge.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 158, 41)');
        const displayed=(await badge.innerText()).replace(/[٠-٩]/g,d=>String(d.charCodeAt(0)-0x660));
        assert.equal(displayed.match(/[0-9]+/g)?.join(''),String(r.unreadNoteCount));
        await toggle.click();
        const thread = page.locator('cc-booking-notes');
        await thread.locator('article').first().waitFor();
        await modal.waitFor();
        await badge.waitFor({state:'detached'});
        assert.deepEqual(receipts,['3']);
        assert.equal(await page.locator('cc-dialog[open]').count(),1);
        assert.equal(await thread.evaluate(el=>getComputedStyle(el).direction),dir);
        assert.equal(await thread.locator('article.mine').count(),host?1:2);
        assert.equal(await thread.locator('header bdi').innerText(),host?participants.guestName:participants.hostName);
        assert.deepEqual(await thread.locator('article strong').allTextContents(),notes.map(n=>participants[n.author+'Name']));
        assert.equal(await thread.locator('.messages').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
        const send = thread.getByRole('button',{name:labels.Send,exact:true});
        assert.equal(await send.isDisabled(),true);
        await thread.getByRole('textbox',{name:labels.Notes,exact:true}).fill('  Fourth note  ');
        await send.click();
        await thread.locator('article.mine').filter({hasText:'Fourth note'}).waitFor();
        assert.equal(notes.length,4);
        assert.equal(notes.at(-1).text,'Fourth note');
        assert.equal(await thread.locator('textarea').inputValue(),'');
        if (checkRefresh) {
          const poll = async () => {
            const result = page.waitForResponse(response=>new URL(response.url()).pathname===path);
            await page.clock.fastForward(8100);
            await (await result).finished();
            await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
          };
          const log = thread.getByRole('log'), draft = thread.getByRole('textbox');
          for (let i=0;i<18;i++) notes.push({...notes[1],id:'old-'+i});
          await poll();
          await thread.locator('article').nth(21).waitFor();
          await draft.fill('Неизпратена бележка');
          await log.evaluate(el=>el.scrollTop=90);
          const first = await log.locator('article').first().elementHandle();
          const row = await page.locator('.notes-button').elementHandle();
          await log.evaluate(el=>{
            window.removedMessages=0;
            new MutationObserver(changes=>{
              for (const change of changes) window.removedMessages+=change.removedNodes.length;
            }).observe(el,{childList:true});
          });
          await poll();
          const names={...participants};
          participants.hostName=''; participants.guestName='guest@example.com';
          await poll();
          assert.deepEqual(await log.locator('article strong').allTextContents().then(a=>a.slice(0,2)),[labels.Guest,labels.Owner]);
          Object.assign(participants,names);
          await poll();
          assert.equal(await thread.locator('header bdi').innerText(),participants.hostName);
          stale=true;
          await poll();
          stale=false;
          assert.equal(await log.locator('article').count(),22);
          assert.equal(await log.evaluate(el=>el.scrollTop),90);
          assert.equal(await page.evaluate(()=>window.removedMessages),0);
          workspaceStatus=503;
          readStatus=503;
          const background = page.waitForResponse(response=>new URL(response.url()).pathname==='/booking-calendars' && response.status()===503);
          await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
          await (await background).finished();
          await poll();
          assert.ok(await row.evaluate(el=>el.isConnected));
          assert.ok(await first.evaluate(el=>el.isConnected));
          assert.equal(await thread.getByRole('alert').count(),0);
          workspaceStatus=200;
          readStatus=200;
          r.unreadNoteCount=1;
          notes.push({...notes[1],id:'reply',text:'New reply'});
          await poll();
          await thread.getByText('New reply').waitFor();
          assert.equal(await log.evaluate(el=>el.scrollTop),90);
          assert.deepEqual(receipts,['3']);
          const marked=page.waitForResponse(response=>new URL(response.url()).pathname===path+'-read');
          await log.evaluate(el=>el.scrollTop=el.scrollHeight);
          await marked;
          assert.deepEqual(receipts,['3','reply']);
          assert.equal(await draft.inputValue(),'Неизпратена бележка');
          assert.ok(await first.evaluate(el=>el.isConnected));
          const before=await log.locator('time').first().innerText();
          await page.evaluate(()=>{
            localStorage.setItem('cc.mac.preferences',JSON.stringify({time:'12',date:'yearMonthDayDot',firstWeekday:'6'}));
            dispatchEvent(new StorageEvent('storage',{key:'cc.mac.preferences'}));
          });
          await page.waitForFunction(old=>document.querySelector('cc-booking-notes time').innerText!==old,before);
          assert.ok(await first.evaluate(el=>el.isConnected));
          assert.equal(await draft.inputValue(),'Неизпратена бележка');
          readStatus=409;
          await poll();
          await thread.getByRole('alert').waitFor();
          assert.equal(await log.locator('article').count(),0);
          assert.equal(await send.isDisabled(),true);
        }
        await closeNotes();
        await thread.waitFor({state:'detached'});
        readStatus=200;
        await page.goto(origin+'/calendar/bookings/?lang='+lang+'&bookingMode='+(host?'availability':'appointments')+'#calendar='+calendarId+'&request='+r.id);
        const detail=page.locator('cc-dialog[open][aria-labelledby="bookings-sheet-title"]');
        await detail.locator('.notes-button').waitFor();
        assert.equal(await detail.locator('.unread-badge').count(),0);
        assert.equal(await page.locator('cc-booking-notes').count(),0);
        assert.ok(await detail.locator('.sheet-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        await detail.locator('.notes-button').click();
        await modal.getByRole('log',{name:labels.Notes,exact:true}).locator('article').first().waitFor();
        assert.equal(await page.locator('cc-dialog[open]').count(),2);
        await modal.getByRole('textbox',{name:labels.Notes,exact:true}).fill('Отговор');
        await modal.getByRole('button',{name:labels.Send,exact:true}).click();
        await modal.getByText('Отговор',{exact:true}).waitFor();
        await closeNotes();
        await thread.waitFor({state:'detached'});
        await detail.getByRole('button',{name:labels.Close,exact:true}).click();
        await page.close();
      }
    }
  } finally {await browser.close();}
});

test('Group bookings show one time, separate decisions per guest and only public seat counts',async()=>{
  const browser=await chromium.launch(process.env.CHROME_CHANNEL?{channel:process.env.CHROME_CHANNEL}:{});
  const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', date=new Date(Date.now()+86400000).toISOString().slice(0,10);
  try {
    for (const [lang,width,time,dir] of [['bg',1360,'24','ltr'],['ar',375,'12','rtl']]) {
      const labels=JSON.parse(await readFile(new URL('calendar-locales/'+lang+'.json',dist),'utf8'));
      const page=await browser.newPage({viewport:{width,height:850},timezoneId:'Europe/Sofia',reducedMotion:'reduce'});
      page.setDefaultTimeout(12000);
      const slot={id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',title:'Йога за начинаещи',capacity:6,start:date+'T13:00:00Z',end:date+'T14:00:00Z',location:'Студио 12'};
      const calendar={id,title:'Студио 12',slots:[slot],revision:7,requests:['Елена Колева','Алекс Иванов','Мария Петрова','Иван Василев'].map((guestName,i)=>({
        ...slot,id:'member'+i,slotId:slot.id,guestName,hostName:'Лора Маркова',calendarId:id,calendarTitle:'Студио 12',status:i%2?'accepted':'pending'
      }))};
      const checkDigits = async (field, previous) => {
        await field.focus();
        await field.press('End');
        await field.pressSequentially('eE+-.a');
        await page.keyboard.insertText('нн');
        assert.equal(await field.inputValue(),previous);
        assert.equal(await field.evaluate(el=>el.validity.badInput),false);
        for (const input of ['3нн','1e2','1.5','-6','2 5']) {
          const prevented=await field.evaluate((el,text)=>{
            const data=new DataTransfer();
            data.setData('text/plain',text);
            return !el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true,bubbles:true}));
          },input);
          assert.equal(prevented,true);
          assert.equal(await field.inputValue(),previous);
        }
        await field.press('ArrowUp');
        assert.equal(await field.inputValue(),String(Number(previous)+1));
        await field.press('ArrowDown');
        assert.equal(await field.inputValue(),previous);
      };
      const writes=[];
      await page.route('**/*',route=>{
        const req=route.request(),url=new URL(req.url());
        if(url.origin===origin) return serveSite(route,url);
        if(url.origin!==apiOrigin) return route.abort();
        if(url.pathname==='/me/profile') return route.fulfill({json:{principalId:'host',verifiedEmails:[],identities:[{provider:'apple'}]}});
        if(url.pathname==='/public-bookings') return route.fulfill({json:{calendars:[{id,title:calendar.title,appointmentType:'Personal training',hostName:'Лора Маркова'}],next:null}});
        if(url.pathname==='/public-bookings/'+id) return route.fulfill({json:{slots:[{start:slot.start,end:slot.end,capacity:6,remaining:2}],nextFrom:null}});
        if(url.pathname==='/booking-calendars') return route.fulfill({json:{canHostBookings:true, calendars:[calendar],appointments:[]}});
        if(req.method()==='GET' && url.pathname.endsWith('/notes')) {
          const member=url.pathname.split('/').at(-2);
          return route.fulfill({json:{notes:[{id:'first',author:'guest',text:'Private '+member,createdAt:slot.start}]}});
        }
        if(req.method()==='PUT' && url.pathname.startsWith('/booking-calendars/'+id)) {
          writes.push([url.pathname,req.postDataJSON()]);
          return route.fulfill({json:{id,revision:8}});
        }
        return route.fulfill({json:{calendars:[],events:[]}});
      });
      await page.addInitScript(time=>{
        localStorage.setItem('cc_theme','light');
        localStorage.setItem('cc.mac.preferences',JSON.stringify({time,date:'dayMonthYearDot',firstWeekday:'1'}));
        if(location.pathname.includes('/calendar/')) localStorage.setItem('cc_web_session_v1','isolated-test-session');
      },time);
      await page.goto(origin+'/catalog/?lang='+lang);
      await page.locator('app-bookings-page .listing').click();
      const viewer=page.locator('app-bookings-page cc-dialog[open]').first();
      await viewer.locator('.day .block').first().waitFor();
      await viewer.getByRole('button',{name:labels.List,exact:true}).click();
      await viewer.locator('li button').first().waitFor();
      assert.ok((await viewer.innerText()).includes(labels['Spots left']));
      assert.ok(!(await viewer.innerText()).includes('Елена'));
      await page.goto(origin+'/calendar/bookings/?bookingMode=availability&lang='+lang);
      await page.locator('.workspace .group-row').click();
      const sheet=page.locator('cc-dialog[aria-labelledby="people-title"]');
      await sheet.locator('.request').first().waitFor();
      assert.equal(await sheet.locator('.request').count(),4);
      await checkDigits(sheet.getByRole('spinbutton',{name:labels.Capacity}),'6');
      assert.ok(await sheet.locator('.capacity span').evaluate(el=>el.clientWidth>70 && el.clientHeight<65));
      assert.equal(await sheet.evaluate(el=>getComputedStyle(el).direction),dir);
      assert.equal(await sheet.locator('.notes-button').count(),2);
      const toggles=sheet.locator('.notes-button');
      const modal=page.locator('cc-dialog[open][aria-labelledby="booking-notes-title"]');
      const closeNotes=()=>modal.getByRole('button',{name:labels.Close,exact:true}).click();
      await toggles.first().click();
      await modal.getByText('Private member1',{exact:true}).waitFor();
      await modal.getByRole('textbox',{name:labels.Notes,exact:true}).fill('draft for first');
      await closeNotes();
      await toggles.last().click();
      await modal.getByText('Private member3',{exact:true}).waitFor();
      assert.equal(await modal.getByText('Private member1',{exact:true}).count(),0);
      assert.equal(await modal.getByRole('textbox',{name:labels.Notes,exact:true}).inputValue(),'');
      await closeNotes();
      await toggles.first().click();
      await modal.getByText('Private member1',{exact:true}).waitFor();
      assert.equal(await modal.getByRole('textbox',{name:labels.Notes,exact:true}).inputValue(),'draft for first');
      assert.equal(await page.locator('cc-dialog[open]').count(),2);
      await closeNotes();
      assert.ok(await sheet.locator('.sheet-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await sheet.getByRole('button',{name:labels.Close,exact:true}).click();
      await page.locator('.calendar-open').first().click();
      const tile=page.locator('.ev-block').filter({hasText:slot.title});
      await tile.first().waitFor();
      assert.equal(await tile.count(),1);
      const menu=page.locator('cc-dialog.native-context');
      for(const [action,member,decision] of [['Accept',2,'accepted'],['Decline',0,'declined'],['Cancel booking',3,'cancelled']]) {
        await tile.click({button:width>600?'right':'left'});
        await menu.getByRole('menuitem',{name:labels[action],exact:true}).click();
        await sheet.locator('.request').first().waitFor();
        assert.equal(await sheet.locator('.request').count(),2);
        const row=sheet.locator('.request').filter({hasText:calendar.requests[member].guestName});
        await row.getByRole('button',{name:labels[action],exact:true}).click();
        const confirmation=page.locator('cc-calendar-action-sheet');
        await confirmation.waitFor();
        assert.ok((await confirmation.innerText()).includes(calendar.requests[member].guestName));
        const refreshed=page.waitForResponse(res=>res.url()===apiOrigin+'/booking-calendars');
        await confirmation.getByRole('button',{name:labels[action],exact:true}).click();
        await confirmation.waitFor({state:'hidden'});
        await refreshed;
        const [path,body]=writes.at(-1);
        assert.equal(path,'/booking-calendars/'+id+'/requests/member'+member+'/'+(decision==='cancelled'?'host-cancel':'decision'));
        if(decision!=='cancelled') assert.equal(body.status,decision);
        await sheet.getByRole('button',{name:labels.Close,exact:true}).click();
      }
      assert.equal(writes.length,3);
      await page.getByRole('button',{name:labels['Available times'],exact:true}).click();
      const times=page.getByRole('dialog',{name:labels['Available times']});
      await times.getByRole('button',{name:labels['Add time slot'],exact:true}).click();
      const editor=page.locator('cc-dialog[open]').filter({has:page.locator('textarea.description-editor')});
      const capacity=editor.getByRole('spinbutton',{name:labels.Capacity});
      assert.equal(await capacity.inputValue(),'1');
      await checkDigits(capacity,'1');
      for(const invalid of ['', '0','1001']) {
        await capacity.fill(invalid);
        await editor.getByRole('button',{name:labels.Save,exact:true,disabled:true}).waitFor();
        assert.equal(await capacity.inputValue(),invalid);
      }
      await capacity.fill('6');
      await editor.getByRole('button',{name:labels.Save,exact:true}).click();
      await editor.waitFor({state:'hidden'});
      assert.equal(writes.at(-1)[1].slots.at(-1).capacity,6);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('demo flag opens both booking roles without a session or any booking API requests', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel:process.env.CHROME_CHANNEL} : {});
  try {
    for (const [lang,width,mode] of [['bg',1280,'availability'],['ar',375,'appointments']]) {
      const page = await browser.newPage({viewport:{width,height:850}});
      const calls=[];
      page.setDefaultTimeout(15000);
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin===origin) return serveSite(route,url);
        if(/booking-calendars|public-bookings/.test(url.pathname)) calls.push(url.pathname);
        return route.abort();
      });
      await page.goto(origin+'/calendar/bookings/?demo=1&lang='+lang+'&bookingMode='+mode);
      const panel=page.locator('cc-bookings');
      await panel.locator('.demo-caption').waitFor();
      if(mode==='availability') {
        await panel.locator('.booking-calendar-card').nth(3).waitFor();
        await panel.locator('.calendar-open').first().click();
        await page.waitForURL(/bookingSchedule=/);
      } else {
        await page.locator('.booking-header-row').click();
        const labels=JSON.parse(await readFile(new URL('calendar-locales/'+lang+'.json',dist),'utf8'));
        await page.getByRole('searchbox',{name:labels.Location,exact:true}).fill('Sofia');
        await panel.locator('.type-option').filter({hasText:'Studio 12'}).first().click();
        await panel.locator('cc-dialog[open] cc-section-picker button').last().click();
        await panel.locator('cc-guest-booking-grid .block').first().waitFor();
      }
      assert.deepEqual(calls,[]);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('mobile booking lists scroll clear of the bottom actions and drawer handle', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel:process.env.CHROME_CHANNEL} : {});
  try {
    for (const [lang, mode, width, height] of [['bg','appointments',375,667], ['ar','availability',1024,768]]) {
      const page = await browser.newPage({viewport:{width,height}, hasTouch:true});
      page.setDefaultTimeout(12000);
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        return url.origin === origin ? serveSite(route,url) : route.abort();
      });
      await page.goto(origin+'/calendar/bookings/?demo=1&lang='+lang+'&bookingMode='+mode);
      const panel = page.locator('cc-bookings');
      const last = panel.locator('.workspace article').last();
      await last.waitFor();
      await page.locator('.ios-drawer').waitFor();
      for (const viewport of [{width,height},{width:height,height:width}]) {
        await page.setViewportSize(viewport);
        await panel.evaluate(async el => {
          await document.fonts.ready;
          el.scrollTop = el.scrollHeight;
          await new Promise(requestAnimationFrame);
        });
        const list = await panel.boundingBox();
        const row = await last.boundingBox();
        const drawer = await page.locator('.ios-drawer').boundingBox();
        assert.ok(list.y + list.height <= drawer.y - 10, 'scroll viewport ends above the handle');
        assert.ok(row.y + row.height <= list.y + list.height + 1, 'last row can scroll fully into view');
      }
      await page.close();
    }
  } finally { await browser.close(); }
});

test('Base accounts see Advanced instead of the booking calendar manager, including saved schedule links', async () => {
  const browser = await chromium.launch(process.env.CHROME_CHANNEL ? {channel: process.env.CHROME_CHANNEL} : {});
  try {
    for (const [lang,width,time,dir] of [['bg',1440,'24','ltr'], ['ar',375,'12','rtl']]) {
      const page = await browser.newPage({viewport:{width,height:850},hasTouch:width<600});
      page.setDefaultTimeout(20000);
      const labels = JSON.parse(await readFile(new URL('calendar-locales/'+lang+'.json',dist),'utf8'));
      await page.addInitScript(time => {
        localStorage.setItem('cc_web_session_v1','isolated-test-session');
        localStorage.setItem('cc.mac.preferences',JSON.stringify({time,date:'yearMonthDayDot',firstWeekday:'1'}));
        localStorage.setItem('cc.bookings.mode','availability');
      }, time);
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) return serveSite(route,url);
        if (url.origin !== apiOrigin) return route.abort();
        if (url.pathname === '/me/profile') return route.fulfill({json:{principalId:'base',verifiedEmails:[],identities:[{provider:'apple'}]}});
        if (url.pathname === '/booking-calendars') return route.fulfill({json:{canHostBookings:false,
          calendars:[{id:'old',title:'Expired host calendar',slots:[],requests:[],revision:1}],appointments:[]}});
        return route.fulfill({json:{calendars:[],events:[],tier:'Base',canHostBookings:false}});
      });
      await page.goto(origin+'/calendar/bookings/?bookingMode=availability&bookingSchedule=old&lang='+lang);
      const active = page.locator('.subscription-content .plan-picker button.selected:visible').first();
      await active.waitFor();
      assert.equal((await active.innerText()).trim(),labels.Advanced);
      assert.equal(await active.evaluate(el=>getComputedStyle(el).direction),dir);
      assert.equal(await page.getByText('Expired host calendar').count(),0);
      assert.equal(await page.getByRole('button',{name:labels['Create booking calendar']}).count(),0);
      await page.goto(origin+'/calendar/bookings/?bookingMode=appointments&lang='+lang);
      await page.getByRole('button',{name:labels['Open booking calendar']}).waitFor();
      await page.close();
    }
  } finally { await browser.close(); }
});
