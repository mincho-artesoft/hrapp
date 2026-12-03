import headings from './notice-headings.json';
import labels from './notice-labels.json';
import type { Booking, BookCalendar } from './booking-calendars.controller';
import type { Occurrence } from './booking-schedule';

export const noticeKinds = ['pending','accepted','automatic','declined','cancelled','proposed','changed','changeDeclined','day','hour','past'] as const;
export type NoticeKind = typeof noticeKinds[number];
export type NoticePreferences = {language:string; zone:string; time?:string; date?:string};
export function preferences(input:any): NoticePreferences {
  let language = 'en', zone = 'UTC';
  try {
    const locale = new Intl.Locale(String(input?.language || 'en').replace(/_/g,'-'));
    language = [locale.baseName,
      locale.language === 'zh' ? 'zh-' + locale.maximize().script : locale.language === 'no' ? 'nb' : '',
      [locale.language,locale.script].filter(Boolean).join('-'), locale.language]
      .find(key => Object.prototype.hasOwnProperty.call(labels,key)) ?? 'en';
  } catch {}
  try { if (typeof input?.zone === 'string') zone = new Intl.DateTimeFormat('en',{timeZone:input.zone}).resolvedOptions().timeZone; } catch {}
  return {language, zone, time:input?.time === '12' || input?.time === '24' ? input.time : undefined,
    date:typeof input?.date === 'string' ? input.date.slice(0,32) : undefined};
}

const patterns = {
  dmy:'dd/MM/yyyy', mdy:'MM/dd/yyyy', ymd:'yyyy-MM-dd',
  dayMonthYear:'dd/MM/yyyy', monthDayYear:'MM/dd/yyyy', yearMonthDay:'yyyy-MM-dd',
  dayMonthYearDot:'dd.MM.yyyy', monthDayYearDot:'MM.dd.yyyy', yearMonthDayDot:'yyyy.MM.dd',
  dayMonthYearDash:'dd-MM-yyyy', monthDayYearDash:'MM-dd-yyyy', yearMonthDaySlash:'yyyy/MM/dd',
  dayAbbreviatedMonthYear:'d MMM yyyy', abbreviatedMonthDayYear:'MMM d, yyyy', yearAbbreviatedMonthDay:'yyyy MMM d',
  dayFullMonthYear:'d MMMM yyyy', fullMonthDayYear:'MMMM d, yyyy', yearFullMonthDay:'yyyy MMMM d',
};
function when(slot:Occurrence, prefs:NoticePreferences) {
  const timeZone = slot.allDay ? slot.timeZone || 'UTC' : prefs.zone;
  const locale = new Intl.Locale(prefs.language,{calendar:'gregory', ...(prefs.language==='ar' && {numberingSystem:'arab'})});
  const pattern:string = Object.prototype.hasOwnProperty.call(patterns,prefs.date) ? patterns[prefs.date] : '';
  const date = (value:number) => {
    if (!pattern) {
      const style = prefs.date === 'long' || prefs.date === 'full' ? prefs.date : prefs.date === 'system' ? 'short' : 'medium';
      return new Intl.DateTimeFormat(locale,{timeZone,dateStyle:style}).format(value);
    }
    const fields = new Intl.DateTimeFormat(locale,{timeZone,year:'numeric',day:pattern.includes('dd')?'2-digit':'numeric',
      month:pattern.includes('MMMM')?'long':pattern.includes('MMM')?'short':'2-digit'});
    const parts = Object.fromEntries(fields.formatToParts(value).map(p => [p.type,p.value]));
    return pattern.replace(/yyyy|M{2,4}|dd?/g, token => token==='yyyy'?parts.year:token.startsWith('M')?parts.month:parts.day);
  };
  const start = Date.parse(slot.start), end = Date.parse(slot.end) - (slot.allDay ? 1 : 0);
  const first = date(start), last = date(end);
  if (slot.allDay) return first + (last===first?'':' – '+last) + ' · ' + labels[prefs.language]['All-day'];
  const clock = new Intl.DateTimeFormat(locale,{timeZone,hour:'numeric',minute:'2-digit',
    ...(prefs.time && {hourCycle:prefs.time==='12'?'h12':'h23'})});
  return first+' · '+clock.format(start)+' – '+(first===last?'':last+' · ')+clock.format(end)+' ('+timeZone+')';
}

export function bookingNotice(c:BookCalendar, r:Booking, kind:NoticeKind, host:boolean, prefs:NoticePreferences) {
  const t: typeof labels.en = labels[prefs.language];
  const status = {
    pending:t.Pending, accepted:t.Accepted, automatic:t.Accepted, declined:t.Declined, cancelled:t.Cancelled,
    proposed:host?t['Awaiting guest response']:t['Proposed change'],
    changed:t['Proposed change']+' · '+t.Accepted, changeDeclined:t['Proposed change']+' · '+t.Declined,
    day:t['1 day before'], hour:t['1 hour before'], past:t.Past,
  }[kind];
  const name = host ? r.guestName : c.hostName;
  const participant = name && !name.includes('@') ? name : 'Cloud Calendars';
  const titles: typeof headings.en = headings[prefs.language];
  const variants = titles[kind];
  const heading = kind === 'cancelled' && r.cancelledByHost
    ? [t.Booking, t.Cancelled, host ? t['Booking calendars'] : participant].join(' · ')
    : typeof variants === 'string' ? variants : variants[host ? 0 : 1];
  const slot = r.proposal ?? r;
  const detail = [c.title,participant,when(slot,prefs)].join(' · ');
  return {heading, status, detail, participant, calendarId:c.id, requestId:r.id, title:c.title, when:when(r,prefs),
    proposed:r.proposal ? t['Proposed change']+' · '+when(r.proposal,prefs) : undefined,
    calendarDescription:c.calendarDescription, slotDescription:slot.description,
    location:slot.location, slotTitle:slot.title, mode:host?'availability':'appointments',
    action:host?t['Booking calendars']:t['My bookings'], language:prefs.language,
    rtl:['ar','he','ur'].includes(prefs.language)};
}
export type BookingNotice = ReturnType<typeof bookingNotice>;
