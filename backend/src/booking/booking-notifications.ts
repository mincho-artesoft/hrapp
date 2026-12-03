import { Injectable } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { EmailService } from '../email/email.service';
import { PushService, bookingPushState } from '../push/push.service';
import { bookingNotice, NoticeKind, preferences } from './booking-notice';
import type { BookCalendar, Booking } from './booking-calendars.controller';
import { hashKey } from '../util/ids';

const hour = 3600000, day = 24*hour;
const prefix = 'booking-notices/due/';
const settings = (id:string) => `principal/${id}/booking-notices.json`;
const retries = 'booking-notices/mail-retry/';
const delays = [1, 3, 4, 5, 15, 40, 120, 360].map(minutes => minutes*60000);
type MailRetry = {calendar:string; request:string; state:string; kind:NoticeKind; host:boolean;
  expires:number; at:number; attempt:number};
type Timed = 'day'|'hour'|'past';
type Scheduled = {calendar:string; request:string; state:string; kind:Timed; at:number; expires:number};

@Injectable()
export class BookingNotifications {
  constructor(private readonly store:StoreService, private readonly email:EmailService, private readonly push:PushService) {}

  async remember(req:any) {
    const prefs = req.body?.notificationPreferences;
    if (!prefs || typeof prefs.language !== 'string') return;
    await this.store.putJSON(settings(req.principal.principalId), preferences(prefs))
      .catch(() => console.warn('[Booking] Preferences unavailable'));
  }

  // The calendar write has already committed. Delivery failures cannot undo it.
  async changed(c:BookCalendar, r:Booking, kind:NoticeKind) {
    await Promise.allSettled([this.schedule(c,r),this.notify(c,r,kind)]).then(checkResults);
  }

  private async notify(c:BookCalendar, r:Booking, kind:NoticeKind, expiresAt = Date.now()+day, now = Date.now()) {
    const results = await Promise.allSettled([true,false].map(async host => {
      const principalId = host ? c.owner : r.guestId;
      const prefs = preferences(await this.store.getJSON(settings(principalId)));
      const n = bookingNotice(c,r,kind,host,prefs);
      const sendMail = async () => {
        try { await this.deliver(principalId,n); }
        catch {
          const job:MailRetry = {calendar:c.id,request:r.id,state:bookingPushState(r),kind,host,
            expires:expiresAt,at:now+delays[0],attempt:0};
          if (job.at < expiresAt) {
            await this.store.putJSONIfAbsent(retries+hashKey(JSON.stringify([c.id,r.id,job.state,kind,host]))+'.json',job);
          }
          console.warn('[Booking] Email delivery failed', {kind,host});
        }
      };
      checkResults(await Promise.allSettled([sendMail(), this.push.enqueueBooking({
        principalId, calendarId:c.id, requestId:r.id, title:n.heading, body:n.detail.slice(0,500),
        mode:n.mode, state:bookingPushState(r), expiresAt,
      })]));
    }));
    checkResults(results);
  }

  private async deliver(principalId:string, notice:ReturnType<typeof bookingNotice>) {
    const account = await this.store.getJSON(this.store.keys.principal(principalId));
    const to = account?.accountEmail || Object.values(account?.identities ?? {}).map((i:any) => i.email).find(Boolean);
    if (to) await this.email.bookingNotification(to,notice);
  }

  // Store identifiers only. Rebuild each message from the latest account and booking.
  private async retryMail(key:string, now:number) {
    const row = await this.store.getJSONWithETag(key);
    if (!row) return;
    const job:MailRetry = row.value;
    if (job.at > now) return;
    if (job.expires <= now || job.attempt >= delays.length) {
      await this.store.del(key);
      return;
    }
    const c:BookCalendar = await this.store.getJSON('booking-calendars/'+job.calendar+'.json');
    const r = c?.requests.find(item => item.id === job.request);
    if (!r || c.archived || bookingPushState(r) !== job.state ||
        (['pending','automatic','accepted','changed','proposed'].includes(job.kind) &&
          Date.parse((r.proposal ?? r).end) <= now)) {
      await this.store.del(key);
      return;
    }
    const principalId = job.host ? c.owner : r.guestId;
    const prefs = preferences(await this.store.getJSON(settings(principalId)));
    const notice = bookingNotice(c,r,job.kind,job.host,prefs);
    // Claim and persist the next attempt atomically before contacting the provider.
    const attempt = job.attempt+1;
    const at = Math.min(job.expires,now+(delays[attempt] ?? 60000));
    if (!await this.store.putJSONIfMatch(key,{...job,attempt,at},row.etag)) return;
    try { await this.deliver(principalId,notice); }
    catch {
      console.warn('[Booking] Email retry failed', {attempt,kind:job.kind,exhausted:at>=job.expires || attempt>=delays.length});
      return;
    }
    await this.store.del(key);
  }

  private async schedule(c:BookCalendar, r:Booking) {
    if (r.decision === 'declined') return;
    const start = Date.parse(r.start), end = Date.parse((r.proposal ?? r).end);
    const pending: Promise<boolean>[] = [];
    const queue = (kind:Timed, at:number, expires:number) => {
      if (at <= Date.now()) return;
      const job:Scheduled = {calendar:c.id, request:r.id, state:bookingPushState(r), kind, at, expires};
      const key = prefix + new Date(at).toISOString() + '/' + hashKey(JSON.stringify(job)) + '.json';
      pending.push(this.store.putJSONIfAbsent(key,job));
    };
    if (r.decision === 'accepted' && !r.proposal) {
      queue('day',start-day,start-day+10*60000);
      queue('hour',start-hour,start-hour+10*60000);
    }
    queue('past',end,end+day);
    await Promise.all(pending);
  }

  // A scheduled invocation only reads due entries. Recheck the canonical state
  // before claiming, including cancellations and replacement proposals.
  async drain(now = Date.now()) {
    const cutoff = new Date(now).toISOString();
    for (const key of await this.store.listKeys(prefix)) {
      if (key.slice(prefix.length,prefix.length+24) > cutoff) continue;
      const row = await this.store.getJSONWithETag(key);
      if (!row) continue;
      const job:Scheduled = row.value;
      if (job.at > now) continue;
      if (row.value.claimed || job.expires <= now) { await this.store.del(key); continue; }
      const c:BookCalendar = await this.store.getJSON('booking-calendars/'+job.calendar+'.json');
      const r = c?.requests.find(item => item.id === job.request);
      if (!c?.archived && r && r.decision !== 'declined' && job.state === bookingPushState(r)) {
        if (!await this.store.putJSONIfMatch(key,{...job,claimed:true},row.etag)) continue;
        await this.notify(c,r,job.kind,job.expires,now);
      }
      await this.store.del(key);
    }
    for (const key of await this.store.listKeys(retries)) {
      try { await this.retryMail(key,now); }
      catch { console.warn('[Booking] Could not process queued email'); }
    }
  }
}
function checkResults(results:PromiseSettledResult<unknown>[]) {
  if (results.some(result => result.status === 'rejected')) console.warn('[Booking] Notification delivery needs review');
}
