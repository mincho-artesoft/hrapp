import catalog from '../../../../native/Calendar/BookingTypes.json';
import type { BookingListing } from './booking-workspace';
import type { CalendarLocalization } from './calendar-localization';

export type DirectoryEntry = Omit<BookingListing, 'isOwner'>;

export function appointmentLabel(type: string, locale: CalendarLocalization) {
  return locale.text(type === 'Other' ? 'Other appointment type' : type);
}

export function searchDirectory<T extends DirectoryEntry>(rows: T[], search: string, category: string,
    filter: string, locale: CalendarLocalization): T[] {
  const language = locale.locale();
  const fold = (value: string) => value.toLocaleLowerCase(language).normalize('NFD').replace(/\p{M}/gu,'');
  const query = fold(search.trim());
  const allowed = catalog.find(group => group.title === category)?.types;
  const matches = new Set<string>();
  for (const group of catalog) {
    const groupMatches = [group.title,locale.text(group.title)].some(label => fold(label).includes(query));
    for (const type of group.types) {
      if (groupMatches || [type,appointmentLabel(type,locale)].some(label => fold(label).includes(query))) matches.add(type);
    }
  }
  return rows.filter(row => {
    const type = row.appointmentType || 'General appointment';
    return (!allowed || allowed.includes(type)) && (!filter || type === filter) &&
      (!query || matches.has(type) || [row.title,row.hostName,row.customType ?? '',row.calendarDescription ?? '']
        .some(value => fold(value).includes(query)));
  }).sort((a,b) => a.title.localeCompare(b.title,language));
}

// Keep the location on every directory, list, paging and grid request.
export function withBookingLocation(path:string, location:string) {
  const value = location.trim();
  return value ? path+(path.includes('?') ? '&' : '?')+'location='+encodeURIComponent(value) : path;
}
