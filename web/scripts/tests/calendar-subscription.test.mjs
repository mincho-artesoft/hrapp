import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { dist, serveSite } from './serve-built-site.mjs';
import { chromium } from 'playwright';

const origin = 'https://www.cloud-calendars.com';
test('Booking creation opens Advanced, uses Stripe only for Base and recognizes the linked App Store plan',async()=>{
  const browser=await chromium.launch(process.env.CHROME_CHANNEL ? {channel:process.env.CHROME_CHANNEL} : {});
  try {
    for (const [lang,width,time,dir] of [['bg',1440,'24','ltr'],['ar',375,'12','rtl']]) {
      const page=await browser.newPage({viewport:{width,height:840},hasTouch:width<600});
      page.setDefaultTimeout(24000);
      const labels=JSON.parse(await readFile(new URL('calendar-locales/'+lang+'.json',dist),'utf8'));
      let paid=false;
      const plans=[];
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin===origin) return serveSite(route,url);
        if(url.origin!=='https://api.cloud-calendars.com') return route.abort();
        if(url.pathname==='/me/profile') return route.fulfill({json:{principalId:'host',verifiedEmails:[],identities:[{provider:'apple'}],
          webAccess:{tier:paid?'Advanced':'Base',source:paid?'apple':'none',canHostBookings:paid,pricing:{monthlyUsd:0.99,yearlyUsd:9.99}}}});
        if(url.pathname==='/booking-calendars') return route.fulfill({json:{canHostBookings:paid,calendars:[],appointments:[]}});
        if(url.pathname==='/billing/checkout') {
          const {tier,plan} = route.request().postDataJSON();
          plans.push([tier,plan]);
          return route.fulfill({status:503,json:{error:'test only'}});
        }
        return route.fulfill({json:{calendars:[],events:[]}});
      });
      await page.addInitScript(time=>{
        localStorage.setItem('cc_web_session_v1','isolated-test-session');
        localStorage.setItem('cc.mac.preferences',JSON.stringify({time,date:'yearMonthDayDot',firstWeekday:'1'}));
      },time);
      await page.goto(origin+'/calendar/bookings/?bookingMode=availability&lang='+lang);
      const entry=page.locator('.booking-header-row').filter({hasText:labels.Advanced});
      await entry.click();
      const panel=page.locator('.subscription-content:visible');
      await panel.waitFor();
      assert.equal(await panel.evaluate(el=>getComputedStyle(el).direction),dir);
      await panel.getByText(labels['Create booking calendar'],{exact:true}).waitFor();
      const buy=panel.getByRole('button',{name:/Stripe/});
      await panel.locator('.plan-card').first().click();
      await buy.click();
      await panel.getByRole('alert').waitFor();
      await panel.locator('.plan-picker button').last().click();
      await panel.locator('.plan-card').last().click();
      await buy.click();
      await panel.getByRole('alert').waitFor();
      assert.deepEqual(plans,[['Advanced','monthly'],['Premium','yearly']]);
      paid=true;
      await panel.getByText(labels['Restore Purchases'],{exact:true}).click();
      await panel.locator('.subscription-notice').filter({hasText:'App Store'}).waitFor();
      assert.equal(await buy.count(),0);
      assert.equal(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      await page.close();
    }
  } finally {await browser.close()}
});

test('Public pricing links open the selected Stripe tier and interval',async()=>{
  const browser=await chromium.launch(process.env.CHROME_CHANNEL ? {channel:process.env.CHROME_CHANNEL} : {});
  try {
    const page=await browser.newPage({viewport:{width:1280,height:820}});
    page.setDefaultTimeout(20000);
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin===origin) return serveSite(route,url);
      if(url.origin!== 'https://api.cloud-calendars.com') return route.abort();
      if(url.pathname==='/me/profile') return route.fulfill({json:{principalId:'host',verifiedEmails:[],identities:[{provider:'apple'}],
        webAccess:{tier:'Base',canHostBookings:false,pricing:{monthlyUsd:0.99,yearlyUsd:9.99}}}});
      return route.fulfill({json:{calendars:[],events:[],appointments:[]}});
    });
    await page.addInitScript(()=>localStorage.setItem('cc_web_session_v1','isolated-test-session'));
    await page.goto(origin+'/');
    const links = page.locator('#pricing a[href*="subscribe=monthly"]');
    await links.first().waitFor({state:'attached'});
    const urls = await links.evaluateAll(anchors => anchors.map(a => a.href));
    assert.equal(urls.length, 2);
    for (const url of urls) {
      const premium = new URL(url).searchParams.get('tier') === 'premium';
      await page.goto(url);
      const panel=page.locator('.subscription-content:visible');
      await panel.waitFor();
      assert.equal(await panel.locator('.plan-picker .selected').innerText(), premium ? 'Premium' : 'Advanced');
      assert.match(await panel.locator('.plan-card.selected').innerText(), premium ? /4\.99/ : /0\.99/);
      assert.match(await panel.locator('.plan-card').last().innerText(), premium ? /49\.99/ : /9\.99/);
    }
  } finally { await browser.close(); }
});
