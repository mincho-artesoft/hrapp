import type { CalendarLocalization } from './calendar-localization';
import type { BookingSlot } from './booking-workspace';
import { calendarDateFormatter } from './calendar-format-preferences';
import { wallDate } from './calendar-recurrence';

type SlotTime = Pick<BookingSlot,'start'|'end'|'allDay'|'timeZone'>;

export function localDay(date: Date) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}
export function dayForSlot(slot: SlotTime, date: Date) {
  return slot.allDay && slot.timeZone ? wallDate(date,slot.timeZone).toISOString().slice(0,10) : localDay(date);
}

// Timed appointments follow the viewer's clock. All-day boundaries belong
// to the calendar's zone, just as in the MultiDay grid.
export function bookingDays<T extends SlotTime>(slots: readonly T[], locale: CalendarLocalization) {
  const today = localDay(new Date());
  const label = calendarDateFormatter(locale.formattingLocale(), locale.datePreference(), {weekday:'long',includeYear:true});
  const clock = locale.shortTime();
  type Day = {key:string; title:string; today:boolean; rows:{slot:T; label:string}[]};
  const groups = new Map<string,Day>();
  for (const slot of [...slots].sort((a,b) => Date.parse(a.start)-Date.parse(b.start))) {
    const start = new Date(slot.start), end = new Date(slot.end);
    const key = dayForSlot(slot,start);
    let day = groups.get(key);
    if (!day) {
      const title = label(new Date(key+'T12:00:00'));
      day = {key,title:key === today ? locale.text('Today')+' · '+title : title,today:key === today,rows:[]};
      groups.set(key,day);
    }
    if (slot.allDay) {
      const last = dayForSlot(slot,new Date(+end-1));
      day.rows.push({slot,label:locale.text('All-day')+(key===last?'':' – '+label(new Date(last+'T12:00:00')))});
    } else {
      const date = key === localDay(end) ? '' : locale.shortDate()(end)+', ';
      day.rows.push({slot,label:clock.format(start)+' – '+date+clock.format(end)});
    }
  }
  return [...groups.values()].sort((a,b)=>a.key.localeCompare(b.key));
}
