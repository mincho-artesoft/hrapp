import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ChangeDetectorRef,
  computed,
  ElementRef,
  effect,
  OnDestroy,
  ViewChild,
  inject,
  signal,
} from '@angular/core';

import { DeviceFrameComponent } from '../device-frame/device-frame.component';
import { TiltDirective } from '../../core/tilt.directive';
import { isBrowser } from '../../core/motion';
import { ActiveLocaleService } from '../../core/active-locale.service';
import {
  DaySample,
  DEFAULT_PLACE,
  Place,
  Snapshot,
  WeatherService,
} from '../../core/weather.service';

import { CalendarWeatherComponent } from '../calendar-native/calendar-weather.component';
import { CalendarSymbolComponent } from '../calendar-native/calendar-symbol.component';
import { CalendarLocalization, CalendarNativeTextPipe } from '../../core/calendar-localization';
import { calendarWeekStart, calendarHourCycle, calendarDateFormatter } from '../../core/calendar-format-preferences';

export type WeatherView = 'hourly' | 'daily' | 'weekend';

/** Where the last searched city is remembered between visits. */
const STORED_PLACE = 'cc.weather.place';

@Component({
  selector: 'app-weather-hub',
  standalone: true,
  imports: [DeviceFrameComponent, TiltDirective, CalendarWeatherComponent, CalendarSymbolComponent, CalendarNativeTextPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './weather-hub.component.html',
  styleUrl: './weather-hub.component.scss',
})
export class WeatherHubComponent implements AfterViewInit, OnDestroy {
  private readonly localeCopy = inject(ActiveLocaleService);
  readonly copy = computed(() => this.localeCopy.copy().weather);
  readonly liveFrom = computed(() => {
    const reading = this.snapshot();
    // Before a live reading arrives this caption is hidden, but still reserves
    // its wrapped height. Measure it with a full time in the selected locale.
    const time = reading ? this.clock(reading.observedIso) : this.hourClock().format(Date.UTC(2000, 0, 1, 11, 59));
    return this.copy().liveFrom.replace('{t}', time);
  });

  @ViewChild('root', { static: true }) private rootRef!: ElementRef<HTMLElement>;

  private readonly weather = inject(WeatherService);
  private readonly cdr = inject(ChangeDetectorRef);
  /** Captured here because a field initialiser is an injection context;
   *  method bodies are not. */
  private readonly browser = isBrowser();
  private observer?: IntersectionObserver;
  private searchTimer?: ReturnType<typeof setTimeout>;

  readonly place = signal<Place>(DEFAULT_PLACE);
  readonly snapshot = signal<Snapshot | null>(null);
  readonly loading = signal(false);

  readonly query = signal('');
  readonly results = signal<Place[]>([]);
  readonly searching = signal(false);
  readonly open = signal(false);

  readonly view = signal<WeatherView>('hourly');
  readonly views: { id: WeatherView }[] = [
    { id: 'hourly' }, { id: 'daily' }, { id: 'weekend' },
  ];

  readonly localization = inject(CalendarLocalization);
  readonly firstWeekday = computed(() => calendarWeekStart(this.localization.preferences()['firstWeekday']));
  private readonly sample = signal<Snapshot | null>(null);
  readonly forecast = computed(() => this.snapshot() ?? this.sample());
  readonly daily = computed(() => this.forecast()?.daily ?? []);
  readonly weekend = computed(() => {
    const days = this.daily();
    const first = days.findIndex(d => d.weekend);
    return first < 0 ? [] : days.slice(first, first + 2).filter(d => d.weekend);
  });
  private readonly units = computed(() => {
    const choice = this.localization.preferences()['units'];
    if (choice === 'metric' || choice === 'imperial') return choice;
    return this.browser && /-US$/i.test(navigator.language) ? 'imperial' : 'metric';
  });
  readonly ready = signal(false);
  private version = 0;
  private destroyed = false;

  constructor() {
    effect(() => {
      if (this.ready()) void this.fetch(this.place(), this.units());
    });
  }

  private readonly numbers = computed(() => new Intl.NumberFormat(this.localization.formattingLocale(), {maximumFractionDigits: 0}));
  number(value: string | number) {
    const n = typeof value === 'number' ? value : parseFloat(value);
    return Number.isFinite(n) ? this.numbers().format(n) : '—';
  }
  rangeLabel(key: string, value: string) { return this.localization.text(key).replace('%d', this.number(value)); }
  private readonly hourClock = computed(() => new Intl.DateTimeFormat(this.localization.formattingLocale(), {
    hour: 'numeric', minute: '2-digit', timeZone: 'UTC', hourCycle: calendarHourCycle(this.localization.preferences()['time']),
  }));
  clock(iso?: string) { return iso ? this.hourClock().format(new Date(iso + 'Z')) : '—'; }
  dayLabel(day: DaySample, full = false) {
    if (day === this.daily()[0] && !full) return this.localization.text('Today');
    const locale = this.localization.formattingLocale();
    const date = new Date(day.iso);
    return full ? calendarDateFormatter(locale, this.localization.datePreference(), {timeZone: 'UTC'})(date)
      : new Intl.DateTimeFormat(locale, {timeZone: 'UTC', weekday: 'short'}).format(date);
  }
  // ------------------------------------------------------------- lifecycle

  ngAfterViewInit(): void {
    if (!this.browser) return;

    const stored = this.restore();
    if (stored) this.place.set(stored);

    // Nothing is fetched until the section is actually approaching the
    // viewport: a visitor who reads the hero and leaves should not cost
    // anybody an API call.
    this.observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        this.observer?.disconnect();
        this.observer = undefined;
        this.ready.set(true);
      },
      { rootMargin: '400px 0px' },
    );
    this.observer.observe(this.rootRef.nativeElement);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.observer?.disconnect();
    clearTimeout(this.searchTimer);
  }

  // ---------------------------------------------------------------- search

  onQuery(value: string): void {
    this.query.set(value);
    clearTimeout(this.searchTimer);

    if (value.trim().length < 2) {
      this.searching.set(false);
      this.results.set([]);
      this.open.set(false);
      return;
    }

    // A keystroke is not a search. Wait for a pause, so typing "Amsterdam"
    // costs one request rather than nine.
    this.searching.set(true);
    this.searchTimer = setTimeout(() => void this.runSearch(value), 260);
  }

  choose(p: Place): void {
    this.place.set(p);
    this.query.set('');
    this.searching.set(false);
    this.results.set([]);
    this.open.set(false);
    this.remember(p);
  }

  closeResults(): void {
    this.open.set(false);
  }

  private async runSearch(value: string): Promise<void> {
    try {
      const found = await this.weather.search(value, this.localization.locale());
      if (this.query() !== value) return;
      this.apply(() => {
        this.results.set(found);
        this.open.set(true);
      });
    } catch (err) {
      // An abort is the expected outcome of typing, not a failure.
      if ((err as Error)?.name !== 'AbortError') this.apply(() => this.results.set([]));
    } finally {
      if (this.query() === value) this.apply(() => this.searching.set(false));
    }
  }

  private async fetch(p: Place, units: 'metric' | 'imperial') {
    const version = ++this.version;
    const current = () => !this.destroyed && this.version === version;
    this.loading.set(true);
    this.snapshot.set(null);
    void import('./weather-demo').then(({sampleForecast}) => {
      if (current() && !this.snapshot()) this.apply(() => this.sample.set(sampleForecast(this.weather, units)));
    });
    try {
      const forecast = await this.weather.load(p, units);
      if (current()) this.apply(() => this.snapshot.set(forecast));
    } catch {
      // Keep the explicitly labelled sample visible when the service is offline.
    } finally {
      if (current()) this.apply(() => this.loading.set(false));
    }
  }

  /**
   * Apply state and make sure the view actually redraws.
   *
   * This component's async work reaches Angular through neither of the paths
   * zone.js can see. `IntersectionObserver` is not patched, so the callback
   * that starts the fetch is already outside the zone; and the app compiles to
   * ES2022, so `async`/`await` is native, and native promise jobs do not run
   * through zone.js's patched `Promise` either. The result is that every
   * signal here updates correctly and nothing re-renders — the panel sits on
   * its fallback looking exactly as though the request had failed, until some
   * unrelated click ticks and the real data appears at once.
   *
   * `NgZone.run` is not enough on its own (re-entering a zone we are arguably
   * already in schedules nothing), so this asks for the render directly.
   * `detectChanges` rather than `markForCheck`: the latter only sets a flag
   * and still waits for a tick that is not coming.
   */
  private apply(fn: () => void): void {
    fn();
    if (!this.destroyed) this.cdr.detectChanges();
  }

  // ------------------------------------------------------------ persistence

  private restore(): Place | null {
    try {
      const raw = localStorage.getItem(STORED_PLACE);
      if (!raw) return null;
      const p = JSON.parse(raw) as Place;
      return Number.isFinite(p?.latitude) && Number.isFinite(p?.longitude) ? p : null;
    } catch {
      // Private mode, disabled storage, corrupt value — none of it is worth
      // failing the section over.
      return null;
    }
  }

  private remember(p: Place): void {
    try {
      localStorage.setItem(STORED_PLACE, JSON.stringify(p));
    } catch {
      /* not important enough to handle */
    }
  }

}
