import {ChangeDetectionStrategy, Component, ElementRef, inject, OnDestroy} from '@angular/core';
import {InteractivityChecker} from '@angular/cdk/a11y';

/** Keep each layer in its calendar's language, theme and direction context.
 * Only the foremost layer owns the keyboard, even during sign-in over a booking. */
@Component({
  selector: 'cc-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {role: 'dialog', tabindex: '-1'},
  template: '<ng-content />',
})
export class CalendarDialogComponent implements OnDestroy {
  readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly checker = inject(InteractivityChecker);
  private static readonly stack: CalendarDialogComponent[] = [];
  private static readonly blocked = new Set<HTMLElement>();
  private previous: HTMLElement | null = null;
  private shade?: HTMLElement;
  get open() { return !!this.shade; }

  private static isolate() {
    for (const node of this.blocked) node.inert = false;
    this.blocked.clear();
    const top = this.stack.at(-1);
    if (!top) return;
    for (let branch = top.element; branch.parentElement && branch !== document.body; branch = branch.parentElement) {
      for (const sibling of Array.from(branch.parentElement.children)) {
        if (sibling instanceof HTMLElement && sibling !== branch && sibling !== top.shade && !sibling.inert) {
          sibling.inert = true;
          this.blocked.add(sibling);
        }
      }
    }
  }

  show() {
    if (this.open) return;
    const el = this.element;
    this.previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const menu = el.getAttribute('role') === 'menu';
    this.shade = document.createElement('div');
    this.shade.className = menu ? 'cc-shade menu-shade' : 'cc-shade';
    this.shade.setAttribute('aria-hidden','true');
    this.shade.onclick = event => { event.stopPropagation(); this.cancel(); };
    el.before(this.shade);
    const stack = CalendarDialogComponent.stack;
    const index = Number(stack.at(-1)?.element.style.zIndex || 100000) + 2;
    stack.push(this);
    this.shade.style.zIndex = String(index - 1);
    el.style.zIndex = String(index);
    if (!menu) el.setAttribute('aria-modal','true');
    el.setAttribute('open','');
    CalendarDialogComponent.isolate();
    document.addEventListener('keydown', this.keys, true);
    queueMicrotask(() => {
      if (stack.at(-1) !== this || el.contains(document.activeElement)) return;
      (el.querySelector<HTMLElement>('[autofocus]') ?? el).focus({preventScroll:true});
    });
  }

  private readonly keys = (event: KeyboardEvent) => {
    if (CalendarDialogComponent.stack.at(-1) !== this || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.cancel();
    } else if (event.key === 'Tab' && this.element.getAttribute('role') !== 'menu') {
      const items = Array.from(this.element.querySelectorAll<HTMLElement>('button,a[href],input,select,textarea,[tabindex],[contenteditable]'))
        .filter(item => !item.closest('[inert]') && this.checker.isTabbable(item) && this.checker.isVisible(item));
      const at = items.indexOf(document.activeElement as HTMLElement);
      if (at < 0 || (event.shiftKey ? at === 0 : at === items.length-1)) {
        event.preventDefault();
        (items[event.shiftKey ? items.length-1 : 0] ?? this.element).focus();
      }
    }
  };

  private cancel() {
    if (this.element.dispatchEvent(new Event('cancel',{cancelable:true}))) this.close();
  }
  close() {
    if (!this.open) return;
    this.detach();
    this.element.dispatchEvent(new Event('close'));
  }
  private detach() {
    if (!this.open) return;
    document.removeEventListener('keydown', this.keys, true);
    this.shade?.remove();
    this.shade = undefined;
    this.element.removeAttribute('open');
    this.element.removeAttribute('aria-modal');
    const stack = CalendarDialogComponent.stack;
    const top = stack.at(-1) === this;
    stack.splice(stack.indexOf(this),1);
    CalendarDialogComponent.isolate();
    if (top) {
      const target = this.previous?.isConnected && !this.previous.closest('[inert]') ? this.previous : stack.at(-1)?.element;
      target?.focus({preventScroll:true});
    }
    this.previous = null;
  }
  ngOnDestroy() { this.detach(); }
}
