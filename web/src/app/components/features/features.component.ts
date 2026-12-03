import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';

import { ActiveLocaleService } from '../../core/active-locale.service';
import { CalendarDetailTimelineComponent } from '../calendar-native/calendar-detail-timeline.component';
import { CalendarLocalization } from '../../core/calendar-localization';
import { ThemeService } from '../../core/theme.service';
import { TiltDirective } from '../../core/tilt.directive';

@Component({
  selector: 'app-features',
  standalone: true,
  imports: [TiltDirective, CalendarDetailTimelineComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './features.component.html',
  styleUrl: './features.component.scss',
})
export class FeaturesComponent {
  private readonly active = inject(ActiveLocaleService);
  readonly copy = computed(() => this.active.copy().features);

  readonly calendar = inject(CalendarLocalization);
  readonly theme = inject(ThemeService);
  readonly visibleWindow = {start: Date.UTC(2026, 10, 30, 8, 45), hours: 4, hourHeight: 64};
  private readonly gesture = viewChild.required<ElementRef<HTMLElement>>('gesture');
  private readonly phase = signal(0);
  readonly events = computed(() => [{
    id: 'workshop', title: this.calendar.text('Workshop'), color: '#38E0F0',
    start: '2026-11-30T09:00:00Z', end: '2026-11-30T09:45:00Z',
  }]);
  readonly review = computed(() => ({
    id: 'review', title: this.calendar.text('Design consultation'), color: '#0A84FF',
    start: this.phase() === 0 ? '2026-11-30T10:00:00Z' : '2026-11-30T11:00:00Z',
    end: ['2026-11-30T11:00:00Z', '2026-11-30T12:00:00Z', '2026-11-30T12:30:00Z'][this.phase()],
  }));

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const motion = matchMedia('(prefers-reduced-motion: reduce)');
      let timer: ReturnType<typeof setInterval> | undefined;
      let visible = false;
      const update = () => {
        clearInterval(timer);
        if (motion.matches) this.phase.set(0);
        else if (visible && this.phase() < 2) {
          timer = setInterval(() => this.phase.update(phase => {
            if (phase === 1) clearInterval(timer);
            return Math.min(phase + 1, 2);
          }), 1800);
        }
      };
      const observer = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        update();
      }, {threshold: 0.5});
      observer.observe(this.gesture().nativeElement);
      motion.addEventListener('change', update);
      destroy.onDestroy(() => {
        observer.disconnect();
        clearInterval(timer);
        motion.removeEventListener('change', update);
      });
    });
  }

  /** Sources shown orbiting in the "one place" tile. The names are brands and
   *  stay as they are; only the note beside each one is translated. */
  readonly sources = computed(() => {
    const n = this.copy().sourceNotes;
    return [
      { id: 'icloud', name: 'iCloud', note: n.twoWay },
      { id: 'google', name: 'Google', note: n.twoWay },
      { id: 'microsoft', name: 'Microsoft', note: n.premium },
    ];
  });

  readonly smallTiles = computed(() => this.copy().tiles);
}
