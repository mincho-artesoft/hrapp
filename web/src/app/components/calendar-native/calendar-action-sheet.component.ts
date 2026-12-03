import { CalendarDialogComponent } from './calendar-dialog.component';
import { afterNextRender, ChangeDetectionStrategy, Component, input, OnDestroy, output, viewChild } from '@angular/core';
import { CalendarNativeTextPipe } from '../../core/calendar-localization';

@Component({
  selector: 'cc-calendar-action-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CalendarDialogComponent, CalendarNativeTextPipe],
  styleUrl: './calendar-action-sheet.component.scss',
  template: `
    <cc-dialog #sheet class="action-sheet" [attr.aria-label]="heading() | nativeText"
      [attr.aria-describedby]="message() ? descriptionId : null"
      (cancel)="cancel($event)">
      <div class="action-sheet__body">
        <header [class.title-only]="!message()">
          <h2 tabindex="-1" autofocus>{{ heading() | nativeText }}</h2>
          @if (message()) { <p [id]="descriptionId">{{ message() | nativeText }}</p> }
        </header>
        <button type="button" [class.destructive]="destructive()" [disabled]="busy()" (click)="primary.emit()">{{ primaryLabel() | nativeText }}</button>
        @if (secondaryLabel()) {
          <button type="button" [class.destructive]="destructive()" [disabled]="busy()" (click)="secondary.emit()">{{ secondaryLabel() | nativeText }}</button>
        }
        <button type="button" class="action-sheet__cancel" [disabled]="busy()" (click)="dismiss()">{{ cancelLabel() | nativeText }}</button>
      </div>
    </cc-dialog>`,
})
export class CalendarActionSheetComponent implements OnDestroy {
  readonly heading = input.required<string>();
  readonly message = input('');
  readonly primaryLabel = input.required<string>();
  readonly secondaryLabel = input('');
  readonly cancelLabel = input('Cancel');
  readonly destructive = input(false);
  readonly busy = input(false);
  readonly anchor = input<HTMLElement>();
  readonly primary = output<void>();
  readonly secondary = output<void>();
  readonly dismissed = output<void>();
  private static nextId = 0;
  protected readonly descriptionId = 'calendar-action-description-' + CalendarActionSheetComponent.nextId++;
  private readonly dialog = viewChild.required<CalendarDialogComponent>('sheet');
  constructor() {
    afterNextRender(() => this.dialog().show());
  }

  protected cancel(event: Event) {
    event.preventDefault();
    event.stopPropagation();
    this.dismiss();
  }
  protected dismiss() {
    if (this.busy()) return;
    this.dialog().close();
    this.anchor()?.focus({preventScroll: true});
    this.dismissed.emit();
  }
  ngOnDestroy() {
    this.anchor()?.focus({preventScroll: true});
  }
}
