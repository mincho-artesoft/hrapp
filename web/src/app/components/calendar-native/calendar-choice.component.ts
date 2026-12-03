import { CalendarDialogComponent } from './calendar-dialog.component';
import { CalendarAnchoredMenuDirective } from './calendar-anchored-menu.directive';
import { CalendarNativeTextPipe } from "../../core/calendar-localization";
import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
  signal,
  ElementRef,
  inject,
} from "@angular/core";
import { CalendarSymbolComponent } from "./calendar-symbol.component";
export interface CalendarChoice {
  value: string;
  label: string;
  symbol?: string;
  color?: string;
}

@Component({
  selector: "cc-choice",
  standalone: true,
  imports: [CalendarDialogComponent, CalendarAnchoredMenuDirective,CalendarSymbolComponent, CalendarNativeTextPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<button
      type="button"
      #trigger class="choice-value" [class.symbol-choice]="!!triggerSymbol()"
      [attr.aria-label]="label() | nativeText"
      [attr.aria-description]="selectedOption()?.color ? selectedLabel() : (selectedLabel() | nativeText)"
      [disabled]="disabled()"
      aria-haspopup="menu"
      [attr.aria-expanded]="open()"
      (click)="toggle(); $event.stopPropagation()"
      (keydown)="onTriggerKey($event)"
    >
      @if (rowLabel()) { <span class="row-label">{{ label() | nativeText }}</span> }
      @if(triggerSymbol()){<cc-symbol class="trigger-icon" [name]="triggerSymbol()!" /><cc-symbol name="chevron.down" />}
      @else if (selectedOption()?.color) {
        <i class="color-dot" [style.background]="selectedOption()?.color"></i><span class="calendar-name">{{ selectedLabel() }}</span><cc-symbol name="chevron.up.chevron.down" [pointSize]="11" />
      }
      @else { <span class="selection">{{ selectedLabel() | nativeText }}</span><cc-symbol name="chevron.up.chevron.down" [pointSize]="11" /> }
    </button>
    @if (open()) {
      <cc-dialog
        class="choice-menu calendar-scroll-list"
        role="menu"
        [ccAnchoredMenu]="trigger" (dismissMenu)="close()"
        (click)="$event.stopPropagation()"
      >
        @for (option of options(); track option.value) {
          <button
            type="button"
            role="menuitemradio"
            [attr.aria-checked]="value() === option.value"
            (click)="choose(option.value)"
          >
            <cc-symbol
              name="checkmark"
              [style.visibility]="
                value() === option.value ? 'visible' : 'hidden'
              "
            />
            @if (option.symbol) {
              <cc-symbol [name]="option.symbol" />
            }
            @if (option.color) { <i class="color-dot" [style.background]="option.color"></i><span>{{ option.label }}</span> }
            @else { <span>{{ option.label | nativeText }}</span> }
          </button>
        }
      </cc-dialog>
    }`,
  styles: [
    `
      :host {
        position: relative;
        display: inline-block;
        max-width: 100%;
      }
      .color-dot { width:18px; height:18px; flex:none; border-radius:50%; }
      .calendar-name { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .choice-value .color-dot { width:11px; height:11px; }
      .choice-menu button:has(.color-dot) { overflow-wrap:anywhere; }
      .choice-value {
        color: var(--choice-tint, var(--cal-muted));
        display: flex;
        align-items: center;
        gap: 4px;
        border: 0;
        background: none;
        font: inherit;
        cursor: pointer;
        padding: 8px 0;
      }
      :host:has(.row-label), .choice-value:has(.row-label) { width: 100%; }
      .choice-value:not(.symbol-choice) {
        max-width: 100%;
        min-height: 44px;
        padding: 0;
        font-size: 17px;
        font-weight: 400;
        line-height: 22px;
        text-align: end;
      }
      :host(.access-choice) .choice-value { font-size: 15px; font-weight: 600; }
      .selection, .row-label { min-width: 0; overflow-wrap: anywhere; }
      .choice-value cc-symbol { flex: none; }
      .row-label { flex: 1 0 40%; margin-inline-end: 4px; text-align: start; color: var(--cal-text); }
      .choice-value.symbol-choice { background: #1c1c1e; color:white; border-radius:15px; padding:6px; gap:4px; }
      .choice-value.symbol-choice .trigger-icon {width:20px; height:18px;}
      .choice-value:disabled {color:var(--cal-muted);cursor:default;}
      .choice-value:disabled cc-symbol {display:none;}
      .choice-value cc-symbol {
        width: 12px;
        height: 18px;
      }
      .choice-menu {
        position: fixed;
        z-index: 1490;
        width: 260px;
        min-width: 220px;
        max-height: min(400px, 60vh);
        overflow-y: auto;
        max-width: min(360px, 80vw);
        padding: 8px;
        border-radius: 18px;
        border: 1px solid var(--cal-line, #38383a);
        background: var(--cal-panel, #1c1c1e);
        box-shadow: 0 8px 28px #0004;
        backdrop-filter: blur(24px);
      }
      .choice-menu button {
        width: 100%;
        min-height: 44px;
        padding: 10px;
        border: 0;
        border-radius: 8px;
        display: flex;
        align-items: center;
        gap: 12px;
        text-align: start;
        font: inherit;
        font-size: 17px;
        color: var(--cal-text);
        background: transparent;
        cursor: pointer;
      }
      .choice-menu button:focus-visible {
        background: var(--cal-panel-2, #2c2c2e);
      }
      .choice-menu cc-symbol {
        width: 17px;
        height: 20px;
      }
      button:focus-visible {
        outline: 2px solid var(--cal-blue, #2168de);
        outline-offset: 2px;
      }
    `,
  ],
})
export class CalendarChoiceComponent {
  readonly rowLabel = input(false);
  readonly triggerSymbol = input<string>();
  readonly options = input.required<CalendarChoice[]>();
  readonly value = input.required<string>();
  readonly label = input("Choose");
  readonly disabled = input(false);
  readonly valueChange = output<string>();
  readonly open = signal(false);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  toggle() {
    if (this.disabled() || typeof window === "undefined") return;
    if (this.open()) {
      this.close();
      return;
    }
    this.open.set(true);
  }
  onTriggerKey(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!this.open()) this.toggle();
    }
  }
  choose(value: string) {
    this.valueChange.emit(value);
    this.escape();
  }
  selectedOption() { return this.options().find(option => option.value === this.value()); }
  selectedLabel() { return this.selectedOption()?.label ?? this.value(); }
  close() {
    this.open.set(false);
  }
  private escape() {
    if (this.open()) {
      this.open.set(false);
      this.host.nativeElement
        .querySelector<HTMLButtonElement>(".choice-value")
        ?.focus();
    }
  }
}
