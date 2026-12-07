import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
  type TemplateRef,
  viewChild,
} from '@angular/core';
import { Location, NgTemplateOutlet } from '@angular/common';
import { Router } from '@angular/router';

import { ScrollService } from '../../core/scroll.service';
import { CalendarLocalization } from '../../core/calendar-localization';
import { ActiveLocaleService, isBookingMode } from '../../core/active-locale.service';
import { ThemeService } from '../../core/theme.service';
import { linkPath } from '../../core/locales';
import { storeCta } from '../../core/store-cta';
import { LanguageSwitcherComponent } from '../language-switcher/language-switcher.component';

interface NavItem {
  label: string;
  href: string;
  key: string;
  isRoute?: boolean;
  nofollow?: boolean;
}

@Component({
  selector: 'app-header',
  host: {'[class.calendar-workspace]': '!!calendarSection()'},
  standalone: true,
  imports: [LanguageSwitcherComponent, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
})
export class HeaderComponent {
  readonly pageAction = input<TemplateRef<unknown>>();
  private readonly scroll = inject(ScrollService);
  private readonly themeService = inject(ThemeService);
  readonly localization = inject(CalendarLocalization);
  private readonly active = inject(ActiveLocaleService);
  private readonly router = inject(Router);

  readonly calendarSection = this.active.calendarSection;
  readonly theme = this.themeService.theme;

  toggleTheme(): void {
    this.themeService.toggle();
  }

  /** Follows the language of the page being read, not the site default. */
  readonly appStoreUrl = this.active.storeHref;
  readonly homePath = computed(() => {
    const home = this.active.path('/');
    return home.endsWith('/') ? home : `${home}/`;
  });
  readonly isScrolled = this.scroll.isScrolled;
  readonly progress = this.scroll.progress;
  readonly menuOpen = signal(false);
  readonly compact = signal(false);
  readonly showCalendarLinks = signal(false);
  private readonly calendarLinks = viewChild.required<ElementRef<HTMLElement>>('calendarLinks');
  private readonly navSpace = viewChild.required<ElementRef<HTMLElement>>('navSpace');
  private readonly links = viewChild.required<ElementRef<HTMLElement>>('links');
  private readonly menuButton = viewChild.required<ElementRef<HTMLButtonElement>>('menuButton');

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const space = this.navSpace().nativeElement;
      const links = this.links().nativeElement;
      const calendarLinks = this.calendarLinks().nativeElement;
      const button = this.menuButton().nativeElement;
      const fit = () => {
        // Compare against the space available with the menu button removed.
        const buttonWidth = button.getBoundingClientRect().width;
        const extra = buttonWidth ? buttonWidth + parseFloat(getComputedStyle(button.parentElement!).columnGap) : 0;
        const required = links.getBoundingClientRect().width;
        const compact = !required || required > space.getBoundingClientRect().width + extra;
        this.compact.set(compact);
        this.showCalendarLinks.set(compact && calendarLinks.offsetWidth > 0 && calendarLinks.offsetWidth <= space.clientWidth);
        if (!compact) this.closeMenu();
      };
      fit();
      const observer = new ResizeObserver(fit);
      observer.observe(space);
      observer.observe(links);
      observer.observe(calendarLinks);
      destroy.onDestroy(() => observer.disconnect());
    });
  }

  readonly copy = this.active.copy;
  readonly storeCta = computed(() => storeCta(this.active.locale().code));
  readonly isArticlesRoute = computed(() => this.active.currentPath().includes('/articles/'));
  readonly isCompareRoute = computed(() => this.active.currentPath().startsWith('/compare/'));
  readonly isCalendarRoute = computed(() => this.active.currentPath().endsWith('/calendar/'));
  isActivePage(key: string): boolean {
    switch (key) {
      case 'articles': return this.isArticlesRoute();
      case 'compare': return this.isCompareRoute();
      case 'about': return this.active.currentPath().startsWith('/about/');
      case 'catalog': return this.calendarSection() === '/catalog';
      case 'calendar': return this.isCalendarRoute();
      case 'appointments':
      case 'availability': return this.active.calendarSection() === '/calendar/bookings' && this.active.bookingMode() === key;
      default: return false;
    }
  }

  /** Labels come from the active language; the fragments never change. */
  readonly nav = computed<NavItem[]>(() => {
    const n = this.copy().nav;
    const base = this.homePath();
    const locale = this.active.locale();
    const articlesHref = linkPath(locale, '/articles');
    const calendarHref = this.active.calendarHref('/calendar');
    const items: NavItem[] = [
      { label: this.localization.text('Web Calendar'), href: calendarHref, key: 'calendar', isRoute: true, nofollow: true },
      { label: this.localization.text('Bookings'), href: this.active.calendarHref('/catalog'), key: 'catalog', isRoute: true, nofollow: true },
      { label: this.active.calendarSection() ? this.localization.text('My bookings') : n.myBookings,
        href: this.active.calendarHref('/calendar/bookings', locale, undefined, 'appointments'), key: 'appointments', isRoute: true, nofollow: true },
      { label: this.active.calendarSection() ? this.localization.text('Booking calendars') : n.bookingCalendars,
        href: this.active.calendarHref('/calendar/bookings', locale, undefined, 'availability'), key: 'availability', isRoute: true, nofollow: true },
      { label: n.widgets, href: `${base}#widgets`, key: 'widgets' },
      { label: n.features, href: `${base}#features`, key: 'features' },
      { label: n.pricing, href: `${base}#pricing`, key: 'pricing' },
    ];
    if (locale.code === 'en-US') {
      items.push({ label: 'Tools', href: '/tools/', key: 'tools', isRoute: true });
      items.push({ label: 'Compare', href: '/compare/', key: 'compare', isRoute: true });
    }
    items.push({ label: n.articles, href: articlesHref, key: 'articles', isRoute: true });
    if (locale.code === 'en-US') {
      items.push({ label: 'About', href: '/about/', key: 'about', isRoute: true });
    }
    return items;
  });

  followLink(event: MouseEvent, item: NavItem): void {
    this.closeMenu();
    if (item.key !== 'calendar' && item.key !== 'catalog' && !isBookingMode(item.key)) return;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    event.preventDefault();
    if (isBookingMode(item.key) || !this.isActivePage(item.key)) void this.router.navigateByUrl(Location.stripTrailingSlash(item.href));
  }

  toggleMenu(): void {
    this.menuOpen.update((v) => !v);
    document.body.style.overflow = this.menuOpen() ? 'hidden' : '';
  }

  closeMenu(): void {
    if (!this.menuOpen()) return;
    this.menuOpen.set(false);
    document.body.style.overflow = '';
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closeMenu();
  }
}
