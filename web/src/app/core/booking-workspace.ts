import { sameCalendarSnapshot, temporaryCalendarFailure } from './calendar-refresh';
import { CalendarLocalization } from './calendar-localization';
import { calendarHourCycle } from './calendar-format-preferences';
import type { BookingDailyPattern } from '../../../../backend/src/booking/booking-daily-pattern';
import { DestroyRef, computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { CalendarPlatformApiService, CalendarRepeatRule, WebCalendarEventDetails } from './calendar-platform-api.service';

export interface BookingPurpose { calendarDescription?:string; appointmentType?:string; customType?:string }
export interface BookingVenue {
  location?: string;
  structuredLocation?: WebCalendarEventDetails['structuredLocation'];
  videoCallURL?: string;
  hasVideoCall?: boolean;
}
export interface BookingSlot extends BookingVenue {
  myBookingId?: string;
  capacity?: number; remaining?: number;
  title?:string; description?:string; excludedStarts?:string[]; hoursOfDay?:number[]; dailyPattern?:BookingDailyPattern; allDay?:boolean;
  id: string; start: string; end: string; timeZone?:string;
  rule?: Omit<CalendarRepeatRule,'frequency'> & {frequency:number};
}
export interface Appointment extends BookingSlot, BookingPurpose {
  noteCount?:number; unreadNoteCount?:number; cancelledByGuest?:boolean; cancelledByHost?:boolean;
  proposal?: BookingSlot; calendarId: string; slotId: string; hostName: string; guestName: string; calendarTitle: string;
  status: 'pending' | 'accepted' | 'declined' | 'past';
}
export function isBookingHistory(r: Appointment) {
  return r.status === 'declined' || r.status === 'past' || !!r.cancelledByGuest || Date.parse((r.proposal ?? r).end) <= Date.now();
}
export function bookingHistory(requests: readonly Appointment[]) {
  return requests.filter(isBookingHistory).sort((a, b) =>
    Date.parse((b.proposal ?? b).start) - Date.parse((a.proposal ?? a).start));
}
export interface BookingCalendar extends BookingPurpose { id: string; title: string; listed?: boolean; autoConfirm?: boolean; revision: number; slots: BookingSlot[]; requests: Appointment[] }
export interface BookingTimelineMove {
  calendarId: string;
  revision: number;
  slotId: string;
  requestId?: string;
  allDay?: boolean;
  timeZone?: string;
  start: string;
  end: string;
}
export interface BookingListing extends BookingPurpose { id: string; title: string; hostName: string; isOwner: boolean }
export interface Availability extends BookingListing { nextFrom?: string; slots: BookingSlot[]; busy?: BookingSlot[] }
export function guestBookingSlots(offer: Availability): BookingSlot[] {
  return [...offer.slots, ...(offer.busy ?? [])].sort((a,b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
}
export function isBusySlot(slot: BookingSlot) { return slot.id.startsWith('busy/'); }
interface Workspace { canHostBookings?: boolean; calendars: BookingCalendar[]; appointments: Appointment[] }
export const bookingID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export function bookingPreferences(locale: CalendarLocalization) {
  return {
    language: locale.locale(), date: locale.datePreference(),
    time: calendarHourCycle(locale.preferences()['time']) === 'h12' ? '12' : '24',
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

@Injectable()
export class BookingWorkspace {
  readonly api = inject(CalendarPlatformApiService);
  // Keep the demo account entirely inside bookings. No platform session is created.
  readonly demo = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('demo') === '1';
  readonly session = computed(() => this.demo ? 'booking-demo' : this.api.token());
  private readonly sample = this.demo
    ? import('../pages/bookings-page/demo-bookings').then(m => m.demoWorkspace()) : undefined;
  private readonly locale = inject(CalendarLocalization);
  private readonly confirmed = signal<Workspace>({ calendars: [], appointments: [] }, {equal:sameCalendarSnapshot});
  private readonly freePreviews = signal<Record<string, BookingCalendar>>({});
  private readonly freeWrites = new Map<string, Promise<void>>();
  readonly data = computed(() => {
    const confirmed = this.confirmed(), previews = this.freePreviews();
    return {...confirmed, calendars: confirmed.calendars.map(calendar => previews[calendar.id] ?? calendar)};
  });
  readonly pendingChanges = computed(() => this.data().appointments.filter(r =>
    r.proposal && r.calendarId && (r.status === 'accepted' || r.status === 'pending')));
  readonly upcoming = computed(() => this.data().appointments.filter(r => !isBookingHistory(r)).sort((a, b) =>
    Number(!!b.proposal) - Number(!!a.proposal) || Date.parse((a.proposal ?? a).start) - Date.parse((b.proposal ?? b).start)));
  readonly history = computed(() => bookingHistory(this.data().appointments));
  readonly error = signal('');
  readonly loaded = signal(false);
  readonly pendingMoves = signal<BookingTimelineMove[]>([]);
  private generation = 0;
  constructor() {
    effect(onCleanup => {
      const token = this.session();
      untracked(() => {
        ++this.generation;
        this.freeWrites.clear();
        this.freePreviews.set({});
        this.pendingMoves.set([]);
        this.confirmed.set({calendars: [], appointments: []});
        this.loaded.set(false);
        this.error.set('');
        if (!token) return;
        void this.refresh();
        if (typeof document === 'undefined') return;
        const refreshVisible = () => {
          if (document.visibilityState === 'visible') void this.refresh(true);
        };
        const timer = setInterval(refreshVisible, 30_000);
        document.addEventListener('visibilitychange', refreshVisible);
        onCleanup(() => {
          clearInterval(timer);
          document.removeEventListener('visibilitychange', refreshVisible);
        });
      });
    });
    inject(DestroyRef).onDestroy(() => ++this.generation);
  }
  async refresh(background = false) {
    if (!this.session()) return;
    const sequence = ++this.generation, token = this.session();
    try {
      const value = await this.request<Workspace>('');
      if (sequence === this.generation && token === this.session()) {
        this.confirmed.update(previous => ({...value, calendars: value.calendars.map(calendar => {
          const local = previous.calendars.find(c => c.id === calendar.id);
          return local && local.revision > calendar.revision ? local : calendar;
        })}));
        const moves = this.pendingMoves();
        const pending = moves.filter(move =>
          this.data().calendars.some(calendar => calendar.id === move.calendarId && calendar.revision === move.revision));
        if (pending.length !== moves.length) this.pendingMoves.set(pending);
        this.loaded.set(true);
        this.error.set('');
      }
    } catch (e) {
      if (sequence !== this.generation || token !== this.session()) return;
      if (background && this.loaded() && temporaryCalendarFailure(e)) return;
      this.error.set((e as Error).message);
    }
  }
  async moveOccurrence(move: BookingTimelineMove) {
    if (!move.requestId) return this.moveFreeSlot(move);
    if (this.pendingMoves().some(other => other.calendarId === move.calendarId && other.slotId === move.slotId)) return;
    const token = this.session();
    this.pendingMoves.update(moves => [...moves, move]);
    const discard = () => this.pendingMoves.update(moves => moves.filter(other => other !== move));
    try {
      const receipt = await this.request<{revision: number}>('/' + move.calendarId + '/occurrences/' + encodeURIComponent(move.slotId),
        'PUT', {revision: move.revision, start: move.start, end: move.end, allDay: move.allDay, timeZone: move.timeZone});
      if (receipt.revision === move.revision) discard();
    } catch (error) {
      discard();
      throw error;
    } finally {
      if (token === this.session()) void this.refresh();
    }
  }
  async moveFuture(move: BookingTimelineMove) {
    const token = this.session();
    const path = '/' + move.calendarId + '/future-occurrences/' + encodeURIComponent(move.slotId);
    try {
      const updated = await this.request<BookingCalendar>(path, 'PUT', {revision: move.revision, start: move.start, allDay: move.allDay, timeZone: move.timeZone,
        end: move.end, freeOnly: !move.requestId});
      if (token !== this.session()) return;
      this.confirmed.update(data => ({...data, calendars: data.calendars.map(calendar =>
        calendar.id === updated.id && calendar.revision <= updated.revision ? updated : calendar)}));
    } finally {
      if (token === this.session()) void this.refresh();
    }
  }
  private async moveFreeSlot(move: BookingTimelineMove) {
    const calendar = this.data().calendars.find(c => c.id === move.calendarId);
    const [baseId, occurrenceMillis] = move.slotId.split('@');
    const base = calendar?.slots.find(slot => slot.id === baseId);
    const conflict = 'This calendar changed. Refresh and try again.';
    if (!calendar || calendar.revision !== move.revision || !base) throw new Error(conflict);
    const detachedId = base.rule ? crypto.randomUUID() : undefined;
    const slot = {...base, id: detachedId ?? base.id, start: move.start, end: move.end, allDay: move.allDay, timeZone: move.timeZone ?? base.timeZone, rule: undefined, dailyPattern: undefined, hoursOfDay: undefined, excludedStarts: undefined};
    const slots = calendar.slots.filter(s => s.id !== base.id);
    if (detachedId) {
      const originalStart = occurrenceMillis ? new Date(Number(occurrenceMillis)).toISOString() : base.start;
      slots.push({...base, excludedStarts: [...(base.excludedStarts ?? []), originalStart]});
    }
    slots.push(slot);
    slots.sort((a, b) => a.start.localeCompare(b.start));
    const next = {...calendar, slots, revision: calendar.revision + 1};
    const token = this.session();
    this.freePreviews.update(previews => ({...previews, [calendar.id]: next}));
    // Each gesture is already visible. Persist in calendar revision order, including gestures on other slots.
    const previous = this.freeWrites.get(calendar.id);
    const write = (async () => {
      if (previous) await previous;
      if (token !== this.session()) throw new Error(conflict);
      const receipt = await this.transport<{revision: number}>('/' + calendar.id +
        '/occurrences/' + encodeURIComponent(move.slotId), 'PUT',
        {revision: move.revision, start: move.start, end: move.end, allDay: move.allDay, timeZone: move.timeZone, freeOnly: true, detachedId});
      if (receipt.revision !== next.revision || token !== this.session()) throw new Error(conflict);
      this.confirmed.update(data => ({...data, calendars: data.calendars.map(c =>
        c.id === calendar.id && c.revision < next.revision ? next : c)}));
    })();
    this.freeWrites.set(calendar.id, write);
    try {
      await write;
    } catch (error) {
      if (this.freeWrites.get(calendar.id) === write) throw error;
    } finally {
      if (this.freeWrites.get(calendar.id) === write) {
        this.freeWrites.delete(calendar.id);
        this.freePreviews.update(({[calendar.id]: done, ...remaining}) => remaining);
        void this.refresh();
      }
    }
  }
  async request<T>(suffix: string, method = 'GET', body?: unknown) {
    if (method !== 'GET') {
      const token = this.session(), queued = this.freeWrites.get(suffix.split('/')[1]);
      if (queued) await queued;
      if (token !== this.session()) throw new Error('Sign in to continue.');
    }
    if (method === 'PUT') {
      body = {...(body as object), notificationPreferences: bookingPreferences(this.locale)};
    }
    return this.transport<T>(suffix, method, body);
  }
  private async transport<T>(suffix:string, method:string, body?:unknown):Promise<T> {
    if (this.sample) {
      const result = (await this.sample).request(suffix,method,body);
      return structuredClone(result) as T;
    }
    return this.api.nativeCalendarRequest<T>('/booking-calendars' + suffix, method, body);
  }
  link(id: string) {
    const url = new URL('/calendar/bookings/', 'https://www.cloud-calendars.com');
    url.searchParams.set('bookingCalendar', id);
    url.searchParams.set('bookingServer', 'production');
    return url;
  }
}
