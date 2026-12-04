import { bookingDays } from '../../core/booking-days';
import { CalendarDialogComponent } from '../../components/calendar-native/calendar-dialog.component';
import { ChangeDetectionStrategy, Component, HostListener, OnDestroy, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import catalog from '../../../../../native/Calendar/BookingTypes.json';
import { CalendarSymbolComponent } from '../../components/calendar-native/calendar-symbol.component';
import { CalendarGuestBookingGridComponent } from '../../components/calendar-native/calendar-guest-booking-grid.component';
import { CalendarSectionPickerComponent } from '../../components/calendar-native/calendar-section-picker.component';
import { calendarWeekStart } from '../../core/calendar-format-preferences';
import { bookingRange, CalendarGuestBookingActionComponent } from '../../components/calendar-native/calendar-guest-booking-action.component';
import { PlatformAuthCardComponent } from '../../components/platform-auth-card/platform-auth-card.component';
import { appointmentLabel, DirectoryEntry, searchDirectory, withBookingLocation } from '../../core/booking-directory';
import { bookingParticipantName } from '../../core/booking-status';
import { bookingID, bookingPreferences, type Availability, type BookingSlot } from '../../core/booking-workspace';
import { CalendarLocalization, CalendarNativeTextPipe } from '../../core/calendar-localization';
import { CALENDAR_API_BASE, CalendarPlatformApiService, CalendarApiError } from '../../core/calendar-platform-api.service';
import { localePath } from '../../core/locales';
import { SeoService } from '../../core/seo.service';

type Time = Pick<BookingSlot,'start'|'end'|'allDay'|'timeZone'|'location'|'title'|'capacity'|'remaining'>;
type Times = {slots:Time[]; nextFrom:string|null};

@Component({
  selector: 'app-bookings-page',
  standalone: true,
  imports: [CalendarDialogComponent, CalendarNativeTextPipe, CalendarSymbolComponent, CalendarGuestBookingGridComponent, CalendarSectionPickerComponent,
    CalendarGuestBookingActionComponent, PlatformAuthCardComponent],
  templateUrl: './bookings-page.component.html',
  styleUrl: './bookings-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BookingsPageComponent implements OnDestroy {
  private readonly api = inject(CALENDAR_API_BASE) + '/public-bookings';
  private readonly account = inject(CalendarPlatformApiService);
  readonly profile = computed(() => this.account.isSignedInWithAccount() ? this.account.profile() : null);
  readonly identity = computed(() => {
    const profile = this.profile();
    return profile?.email || profile?.verifiedEmails[0] || profile?.displayName || '';
  });
  readonly isOwner = signal(false);
  readonly checking = signal(false);
  readonly checkFailed = signal(false);
  readonly retry = signal(0);
  readonly choice = signal<{slot:Time; trigger:HTMLButtonElement}|null>(null);
  readonly saving = signal(false);
  readonly signingIn = signal(false);
  readonly notice = signal('');
  readonly revision = signal(0);
  readonly locale = inject(CalendarLocalization);
  readonly groups = catalog;
  readonly query = signal('');
  readonly venue = signal('');
  readonly demo = inject(ActivatedRoute).snapshot.queryParamMap.get('demo') === '1';
  private demoData?: ReturnType<typeof import('./demo-bookings').demoBookings>;
  private venueTimer?: ReturnType<typeof setTimeout>;
  changeVenue(value:string) {
    this.venue.set(value);
    clearTimeout(this.venueTimer);
    this.directoryRequest?.abort();
    this.entries.set([]); this.loading.set(true);
    this.venueTimer=setTimeout(()=>void this.load(),250);
  }
  demoTimes(id:string) {
    return this.demoData?.slots(id,this.venue()) ?? [];
  }

  readonly category = signal('');
  readonly type = signal('');
  readonly entries = signal<DirectoryEntry[]>([]);
  readonly loading = signal(true);
  readonly failed = signal(false);
  readonly selected = signal<DirectoryEntry|null>(null);
  readonly mode = signal<'grid'|'list'>('grid');
  readonly modes = [{value:'list',label:'List'},{value:'grid',label:'MultiDay'}] as const;
  readonly firstWeekday = computed(() => calendarWeekStart(this.locale.preferences()['firstWeekday']));
  readonly offer = computed(() => {
    const row = this.selected();
    return row ? {...row,isOwner:this.isOwner(),slots:this.asSlots(this.times().slots)} : null;
  });
  private asSlots(times:Time[]):BookingSlot[] {
    return times.map((slot,index) => ({...slot,id:slot.start+'/'+slot.end+'/'+index}));
  }
  readonly publicSlots = async (id:string, range:URLSearchParams, signal:AbortSignal) => {
    if (this.demo) return this.asSlots(this.demoTimes(id).filter(s=>Date.parse(s.start)<Date.parse(range.get('to')!) && Date.parse(s.end)>Date.parse(range.get('from')!)));
    const response = await fetch(withBookingLocation(this.api+'/'+id+'?'+range,this.venue()),{signal,credentials:'omit'});
    if (!response.ok) throw new CalendarApiError(response.status,'Data unavailable');
    const page:Times = await response.json();
    return this.asSlots(page.slots);
  };
  readonly times = signal<Times>({slots:[],nextFrom:null});
  readonly slotDays = computed(() => bookingDays(this.times().slots,this.locale));
  readonly fetching = signal(false);
  readonly timeError = signal(false);
  readonly types = computed(() => this.groups.filter(g => !this.category() || g.title === this.category()).flatMap(g => g.types));
  readonly results = computed(() => {
    const text = this.query().trim();
    let rows = this.entries();
    if (text.startsWith('https://')) {
      try {
        const url = new URL(text);
        const id = url.searchParams.get('bookingCalendar') ?? '';
        if (['www.cloud-calendars.com','cloud-calendars.com'].includes(url.hostname) && bookingID.test(id)) {
          return rows.filter(row => row.id === id);
        }
      } catch { /* Continue matching partial input. */ }
    }
    return searchDirectory(rows,text,this.category(),this.type(),this.locale);
  });
  private directoryRequest?: AbortController;
  private timesRequest?: AbortController;

  constructor() {
    effect(onCleanup => {
      const calendar = this.selected(), token = this.demo ? null : this.account.token();
      this.retry();
      let active = true;
      onCleanup(() => { active = false; });
      this.checkFailed.set(false);
      this.isOwner.set(false);
      this.checking.set(!!calendar && !!token);
      if (!calendar || !token) return;
      // Only check the active account after the visitor has opened a calendar.
      untracked(async () => {
        try {
          await this.account.ensureInitialized();
          if (!active || token !== this.account.token()) return;
          if (!this.account.profile()) throw new Error();
          if (!this.profile()) return;
          const access = await this.account.nativeCalendarRequest<{isOwner:boolean}>('/booking-calendars/'+calendar.id+'/booking-access');
          if (!active || token !== this.account.token()) return;
          this.isOwner.set(access.isOwner);
          if (access.isOwner) this.choice.set(null);
        } catch {
          if (active && token === this.account.token()) this.checkFailed.set(true);
        } finally {
          if (active) this.checking.set(false);
        }
      });
    });
    const route = inject(ActivatedRoute), site = route.snapshot.data['locale'];
    inject(SeoService).apply({title:'Bookings — Cloud Calendars',description:'Bookings',locale:site,path:localePath(site,'/catalog'),noindex:true});
    route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(params => {
      void this.locale.usePageLanguage(site,params.get('lang'));
    });
    afterNextRender(() => { this.locale.readPreferences(); void this.load(); });
  }

  @HostListener('window:storage', ['$event'])
  preferences(event:StorageEvent) {
    if (!event.key || event.key === 'cc.mac.preferences') this.locale.readPreferences();
  }
  ngOnDestroy() { clearTimeout(this.venueTimer); this.directoryRequest?.abort(); this.timesRequest?.abort(); }
  label(type:string) { return appointmentLabel(type,this.locale); }
  purpose(row:DirectoryEntry) {
    return row.appointmentType === 'Other' && row.customType ? row.customType : this.label(row.appointmentType || 'General appointment');
  }
  host(row:DirectoryEntry) { return bookingParticipantName(row.hostName, key => this.locale.text(key)); }
  seats(time:Time) {
    return time.capacity && time.remaining ? this.locale.text('Spots left')+' · '+this.locale.integer().format(time.remaining)+' / '+this.locale.integer().format(time.capacity) : '';
  }
  range(time:Time) { return bookingRange(time,this.locale); }
  choose(slot:Time, trigger:HTMLButtonElement) {
    if (this.saving() || this.checking() || this.checkFailed() || this.isOwner()) return;
    this.notice.set('');
    this.choice.set({slot,trigger});
  }
  finishLogin(dialog:CalendarDialogComponent, success:boolean) {
    if (!success) this.choice.set(null);
    dialog.close();
    this.signingIn.set(false);
  }
  async confirm(login:CalendarDialogComponent) {
    const choice = this.choice(), calendar = this.selected();
    if (!choice || !calendar || this.saving() || this.checking() || this.checkFailed() || this.isOwner()) return;
    const {slot} = choice;
    this.saving.set(true);
    try {
      if (this.demo) {
        const receipt=this.demoData?.book(calendar.id,slot.start,slot.end);
        if (!receipt) { this.notice.set('This time slot is no longer available.'); return; }
        this.removeTime(slot);
        this.notice.set(this.locale.text('Product demonstration')+' · '+this.locale.text(receipt.status==='pending'?'Pending':'Accepted')+' · '+this.range(slot));
        return;
      }
      const profile = this.profile();
      if (!profile) {
        this.signingIn.set(true);
        login.show();
        return;
      }
      // Anonymous times have no booking ID. Resolve this exact occurrence again
      // with the signed-in account before sending the reservation.
      const path = '/booking-calendars/' + calendar.id;
      const range = new URLSearchParams({from:slot.start,to:new Date(Date.parse(slot.start)+1000).toISOString()});
      const page = await this.account.nativeCalendarRequest<Availability>(withBookingLocation(path+'?'+range,this.venue()));
      if (this.choice() !== choice) return;
      if (this.profile()?.principalId !== profile.principalId) return;
      const match = page.slots.find(item => item.start === slot.start && item.end === slot.end &&
        !!item.allDay === !!slot.allDay && (!slot.allDay || item.timeZone === slot.timeZone));
      if (page.isOwner) {
        this.isOwner.set(true);
      } else if (!match) {
        this.notice.set('This time slot is no longer available.');
        this.removeTime(slot);
      } else {
        const receipt = await this.account.nativeCalendarRequest<{status:string}>(path+'/requests/'+crypto.randomUUID(),'PUT',{
          slotId:match.id,notificationPreferences:bookingPreferences(this.locale),
        });
        if (this.choice() !== choice) return;
        this.removeTime(slot);
        this.notice.set(this.locale.text(receipt.status === 'accepted' ? 'Accepted' : 'Pending')+' · '+this.range(slot));
      }
    } catch (error) {
      if (this.choice() !== choice) return;
      if (error instanceof CalendarApiError && error.status === 401) {
        this.signingIn.set(true);
        login.show();
      } else if (error instanceof CalendarApiError && error.status === 409) {
        this.removeTime(slot);
        this.notice.set('This time slot is no longer available.');
      } else {
        this.notice.set('Data unavailable');
      }
    } finally {
      this.saving.set(false);
      if (!this.signingIn()) this.choice.set(null);
    }
  }
  private removeTime(slot:Time) {
    this.times.update(page => ({...page,slots:page.slots.filter(item => item.start !== slot.start || item.end !== slot.end)}));
    this.revision.update(value => value+1);
  }
  reset() { if (this.venue()) this.changeVenue(''); this.query.set(''); this.category.set(''); this.type.set(''); }
  async load() {
    this.directoryRequest?.abort();
    const {signal} = this.directoryRequest = new AbortController();
    this.loading.set(true); this.failed.set(false); this.entries.set([]);
    try {
      if (this.demo) {
        const {demoBookings} = await import('./demo-bookings');
        if (signal.aborted) return;
        this.demoData ??= demoBookings();
        this.entries.set(this.demoData.directory.filter(row=>this.demoTimes(row.id).length));
        return;
      }
      let after:string|null = null;
      do {
        const response = await fetch(withBookingLocation(this.api + (after ? '?after='+encodeURIComponent(after) : ''),this.venue()),{signal,credentials:'omit'});
        if (!response.ok) throw Error();
        const page: {calendars:DirectoryEntry[];next:string|null} = await response.json();
        if (signal.aborted) return;
        this.entries.update(rows => [...rows,...page.calendars]);
        after = page.next;
      } while (after);
    } catch { if (!signal.aborted) this.failed.set(true); }
    finally { if (!signal.aborted) this.loading.set(false); }
  }
  open(row:DirectoryEntry, dialog:CalendarDialogComponent) {
    this.times.set({slots:[],nextFrom:null});
    this.notice.set('');
    this.mode.set('grid');
    this.selected.set(row);
    dialog.show();
    void this.loadTimes();
  }
  close() {
    this.timesRequest?.abort();
    this.choice.set(null);
    this.selected.set(null);
    if (this.demo) void this.load();
  }
  async loadTimes() {
    this.timesRequest?.abort();
    const {signal} = this.timesRequest = new AbortController();
    this.fetching.set(true); this.timeError.set(false);
    try {
      if (this.demo) {
        this.times.set({slots:this.demoTimes(this.selected()!.id),nextFrom:null});
        return;
      }
      const from = this.times().nextFrom;
      const response = await fetch(withBookingLocation(this.api+'/'+this.selected()!.id+(from ? '?from='+encodeURIComponent(from) : ''),this.venue()),{signal,credentials:'omit'});
      if (!response.ok) throw Error();
      const page:Times = await response.json();
      if (!signal.aborted) this.times.update(data => ({slots:[...data.slots,...page.slots],nextFrom:page.nextFrom}));
    } catch { if (!signal.aborted) this.timeError.set(true); }
    finally { if (!signal.aborted) this.fetching.set(false); }
  }
}
