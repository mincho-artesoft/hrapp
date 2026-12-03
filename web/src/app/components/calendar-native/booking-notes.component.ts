import {ChangeDetectionStrategy, Component, ElementRef, OnDestroy, OnInit, computed, effect, inject, input, output, signal, viewChild} from '@angular/core';
import {BookingWorkspace, type Appointment} from '../../core/booking-workspace';
import {CalendarLocalization, CalendarNativeTextPipe} from '../../core/calendar-localization';
import {bookingParticipantName} from '../../core/booking-status';
import {bookingRange} from './calendar-guest-booking-action.component';
import {CalendarProgressComponent} from './calendar-progress.component';

interface BookingNote {id: string; author: 'host'|'guest'; createdAt: string; text: string}

@Component({
  selector: 'cc-booking-notes',
  standalone: true,
  imports: [CalendarNativeTextPipe, CalendarProgressComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <strong dir="auto">{{request().calendarTitle}}</strong>
      <bdi>{{participant(!host())}}</bdi>
      <small>{{range()}}</small>
    </header>
    <div class="messages" role="log" [attr.aria-label]="'Notes' | nativeText" #messages>
      @if (notes(); as rows) {
        @for (note of rows; track note.id) {
          <article [class.mine]="(note.author==='host') === host()">
            <strong dir="auto">{{participant(note.author==='host')}}</strong>
            <p dir="auto">{{note.text}}</p>
            <time [attr.datetime]="note.createdAt">{{timestamp(note.createdAt)}}</time>
          </article>
        } @empty {
          <svg class="empty" viewBox="0 0 48 48" aria-hidden="true">
            <path d="M26 29H15l-8 6 2-9a12 12 0 0 1-4-9C5 9 12 4 21 4s16 5 16 13"/>
            <path d="M42 35l2 7-8-4a20 20 0 0 1-5 1c-8 0-14-4-14-10s6-11 14-11 14 5 14 11q0 4-3 6Z"/>
          </svg>
        }
      } @else if (!failed()) { <cc-calendar-progress /> }
    </div>
    @if (failed()) {
      <div role="alert">{{'Data unavailable' | nativeText}} <button type="button" (click)="update()">{{'Try Again' | nativeText}}</button></div>
    }
    <form (submit)="$event.preventDefault(); update(true)">
      <textarea rows="2" maxlength="2000" [disabled]="sending()" [attr.aria-label]="'Notes' | nativeText"
        [placeholder]="'Notes' | nativeText" [value]="draft()" (input)="edit($event)" dir="auto"></textarea>
      <button type="submit" [disabled]="!canSend()" [attr.aria-label]="'Send' | nativeText">
        <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="16" fill="currentColor"/>
          <path d="M16 24V8m-7 7 7-7 7 7" fill="none" stroke="white" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
    </form>`,
  styles: `
    :host { display:flex; flex:1; min-height:0; flex-direction:column; }
    header {display:grid; gap:4px; padding:12px; text-align:center; font-size:15px; border-bottom:1px solid var(--cal-line); overflow-wrap:anywhere}
    header strong { font-size:17px }
    small, time, article strong, [role=alert] {color:var(--cal-muted)}
    .messages {min-height:0; flex:1; overflow:auto; overscroll-behavior:contain; padding:16px}
    article {display:flex; flex-direction:column; align-items:flex-start; gap:5px; padding-inline-end:40px; overflow-wrap:anywhere}
    article + article {margin-top:16px}
    article.mine {align-items:flex-end; padding-inline:40px 0}
    p {padding:10px 14px; border-radius:18px; margin:0; background:var(--cal-panel); font-size:17px; line-height:1.35; white-space:pre-wrap; max-width:100%; box-sizing:border-box}
    .mine p {background:#1c5cd9; color:white}
    article strong, small {font-size:14px}
    time {font-size:12px}
    .empty {display:block; margin:36px auto; width:46px; fill:none; stroke:var(--cal-muted); stroke-width:2.5; stroke-linejoin:round}
    form {display:flex; gap:10px; padding:12px 12px max(12px,env(safe-area-inset-bottom)); align-items:center; border-top:1px solid var(--cal-line)}
    textarea {flex:1; min-width:0; font:inherit; color:inherit; background:var(--cal-panel); border:0; border-radius:18px; padding:12px; resize:none}
    button {min-width:44px; min-height:44px; border:0; background:none; color:var(--cal-blue); font:inherit; cursor:pointer}
    button svg {display:block; width:34px}
    button:disabled {color:var(--cal-muted); cursor:default}
    [role=alert] {padding:0 16px; font-size:15px}
    :focus-visible {outline:2px solid var(--cal-blue)}
  `,
})
export class BookingNotesComponent implements OnInit, OnDestroy {
  readonly request = input.required<Appointment>();
  readonly host = input.required<boolean>();
  readonly dismissed = output<void>();
  private readonly store = inject(BookingWorkspace);
  private readonly locale = inject(CalendarLocalization);
  private readonly session = this.store.api.token();
  private readonly messages = viewChild.required<ElementRef<HTMLElement>>('messages');
  readonly notes = signal<BookingNote[]|null>(null);
  readonly draft = signal('');
  readonly sending = signal(false);
  readonly failed = signal(false);
  readonly canSend = computed(() => this.notes() !== null && !this.sending() && !!this.draft().trim());
  readonly range = computed(() => bookingRange(this.request(),this.locale));
  private draftID = crypto.randomUUID();
  private generation = 0;
  private timer?: ReturnType<typeof setInterval>;

  constructor() {
    effect(() => {
      if (!this.session || this.store.api.token() !== this.session) this.dismissed.emit();
    });
  }
  ngOnInit() {
    void this.update();
    this.timer = setInterval(() => { if (!document.hidden) void this.update(); },8000);
  }
  ngOnDestroy() { ++this.generation; clearInterval(this.timer); }
  participant(host:boolean) {
    return bookingParticipantName(host ? this.request().hostName : this.request().guestName,key=>this.locale.text(key));
  }
  timestamp(value:string) {
    const date = new Date(value);
    return this.locale.shortDate()(date)+' · '+this.locale.shortTime().format(date);
  }
  edit(event:Event) {
    this.draft.set((event.target as HTMLTextAreaElement).value);
    this.draftID = crypto.randomUUID();
  }
  async update(send=false) {
    if (this.sending() || (send && !this.canSend()) || !this.session || this.session !== this.store.api.token()) return;
    const version = ++this.generation, r = this.request();
    const path = '/'+r.calendarId+'/requests/'+r.id+'/notes';
    this.sending.set(send);
    try {
      const {notes} = await this.store.request<{notes:BookingNote[]}>(send ? path+'/'+this.draftID : path,
        send ? 'PUT' : 'GET',send ? {text:this.draft().trim()} : undefined);
      if (version !== this.generation || this.session !== this.store.api.token()) return;
      const changed = notes.at(-1)?.id !== this.notes()?.at(-1)?.id;
      this.notes.set(notes);
      this.failed.set(false);
      if (send) { this.draft.set(''); this.draftID=crypto.randomUUID(); void this.store.refresh(); }
      if (changed) requestAnimationFrame(() => {
        if (version !== this.generation) return;
        const log=this.messages().nativeElement;
        log.scrollTop=log.scrollHeight;
      });
    } catch {
      if (version === this.generation) { this.notes.set(null); this.failed.set(true); }
    } finally { if (version === this.generation) this.sending.set(false); }
  }
}
