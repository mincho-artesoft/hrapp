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

  private async notify(c:BookCalendar, r:Booking, kind:NoticeKind, expiresAt = Date.now()+day) {
    const results = await Promise.allSettled([true,false].map(async host => {
      const principalId = host ? c.owner : r.guestId;
      const prefs = preferences(await this.store.getJSON(settings(principalId)));
      const n = bookingNotice(c,r,kind,host,prefs);
      const sendMail = async () => {
        const account = await this.store.getJSON(this.store.keys.principal(principalId));
        const to = account?.accountEmail || Object.values(account?.identities ?? {}).map((i:any) => i.email).find(Boolean);
        if (to) await this.email.bookingNotification(to,n);
      };
      checkResults(await Promise.allSettled([sendMail(), this.push.enqueueBooking({
        principalId, calendarId:c.id, requestId:r.id, title:n.heading, body:n.detail.slice(0,500),
        mode:n.mode, state:bookingPushState(r), expiresAt,
      })]));
    }));
    checkResults(results);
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
        await this.notify(c,r,job.kind,job.expires);
      }
      await this.store.del(key);
    }
  }
}
function checkResults(results:PromiseSettledResult<unknown>[]) {
  if (results.some(result => result.status === 'rejected')) console.warn('[Booking] Notification delivery needs review');
}
