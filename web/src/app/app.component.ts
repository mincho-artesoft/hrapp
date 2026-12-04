import { CalendarLocalization, CalendarNativeTextPipe } from './core/calendar-localization';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  afterNextRender,
  computed,
  inject,
  signal,
  type Signal,
  type TemplateRef,
} from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs/operators';

import { HeaderComponent } from './components/header/header.component';
import { FooterComponent } from './components/footer/footer.component';
import { AppStoreBridgeComponent } from './components/app-store-bridge/app-store-bridge.component';
import { ActiveLocaleService } from './core/active-locale.service';
import { AdsenseService } from './core/adsense.service';
import { APP_STORE_URL } from './core/app-facts';
import { storeUrl } from './core/locales';
import { isBrowser } from './core/motion';

declare global {
  interface Window {
    gtag?: (
      command: string,
      name: string,
      params?: Record<string, string | number | boolean>,
    ) => void;
  }
}

function isTextEditor(element: Element | null): element is HTMLElement {
  if (element instanceof HTMLInputElement) {
    return ['text', 'number', 'search', 'tel', 'email', 'url', 'password'].includes(element.type);
  }
  return element instanceof HTMLTextAreaElement || (element instanceof HTMLElement && element.isContentEditable);
}

function dismissOutsideEditor(event: MouseEvent) {
  // A click follows a completed tap, unlike pointerdown during a scroll or selection.
  if (!event.detail || event.button !== 0) return;
  const editor = document.activeElement;
  if (!isTextEditor(editor)) return;
  for (const node of event.composedPath()) {
    if (node === editor || (node instanceof Element && isTextEditor(node))) return;
    if (node instanceof HTMLLabelElement && isTextEditor(node.control)) return;
  }
  editor.blur();
}

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CalendarNativeTextPipe, RouterOutlet, HeaderComponent, FooterComponent, AppStoreBridgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
  host: {
    '(document:click)': 'onDocumentClick($event)',
  },
})
export class AppComponent {
  readonly activePage = signal<{ headerAction?: Signal<TemplateRef<unknown> | undefined> } | null>(null);
  private readonly active = inject(ActiveLocaleService);
  private readonly router = inject(Router);
  private readonly browser = isBrowser();
  readonly isCalendarWorkspace = this.active.calendarSection;
  readonly mainHref = computed(() => `${this.active.currentPath()}#main`);
  private readonly adsense = inject(AdsenseService);

  private readonly localization = inject(CalendarLocalization);

  constructor() {
    afterNextRender(() => {
      this.tagStoreAnchors();
    });
    if (this.browser) {
      // Capture also reaches dialogs and calendar controls that stop propagation.
      document.addEventListener('click', dismissOutsideEditor, true);
      inject(DestroyRef).onDestroy(() => document.removeEventListener('click', dismissOutsideEditor, true));
      this.router.events
        .pipe(filter((e) => e instanceof NavigationEnd))
        .subscribe(() => {
          if (!this.isCalendarWorkspace()) void this.localization.loadLanguage(this.active.locale().hreflang);
          setTimeout(() => this.tagStoreAnchors(), 0);
        });
    }
  }

  onDocumentClick(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest('a[href*="id6744690319"]') as HTMLAnchorElement | null;
    if (!anchor) return;

    const { campaign, storefront } = this.applyAnchorAttribution(anchor);
    if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
      window.gtag('event', 'store_click', {
        campaign,
        storefront,
        host: window.location.hostname,
      });
    }
  }

  private tagStoreAnchors(): void {
    if (typeof document === 'undefined') return;
    const anchors = document.querySelectorAll<HTMLAnchorElement>('a[href*="id6744690319"]');
    anchors.forEach((anchor) => {
      this.applyAnchorAttribution(anchor);
    });
  }

  private applyAnchorAttribution(anchor: HTMLAnchorElement): {
    campaign: string;
    storefront: string;
  } {
    const locale = this.active.locale();
    const campaign = this.active.tagged(this.active.pageCampaign());
    const rawHref = anchor.getAttribute('href') || APP_STORE_URL;
    const taggedHref = storeUrl(locale, rawHref, campaign);
    if (anchor.getAttribute('href') !== taggedHref) {
      anchor.setAttribute('href', taggedHref);
    }
    return { campaign, storefront: locale.storefront };
  }
}
