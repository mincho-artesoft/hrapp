// A link only selects a record. Both clients resolve it in their signed-in workspace.
const query = new URLSearchParams(location.search);
const mode = query.get('bookingMode') === 'availability' ? 'availability' : 'appointments';
const language = query.get('lang') || 'en';
const lang = /^[a-z]{2}(?:-[A-Za-z0-9]{2,4})?$/.test(language) ? language : 'en';
const record = new URLSearchParams(location.hash.slice(1));
const calendar = record.get('calendar'), request = record.get('request');
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const web = new URL('/calendar/bookings/', location.origin);
web.search = new URLSearchParams({bookingMode:mode, lang}).toString();
if (uuid.test(calendar) && uuid.test(request)) {
  web.hash = new URLSearchParams({calendar, request}).toString();
  const app = document.getElementById('app');
  app.href = 'cloudcalendars://booking?' + new URLSearchParams({mode, calendar, request});
  app.hidden = false;
}
document.getElementById('web').href = web.href;
const title = mode === 'availability' ? 'Booking calendars' : 'My bookings';
const heading = document.querySelector('h1');
heading.textContent = title;
document.title = title + ' · Cloud Calendars';
if (lang !== 'en') {
  fetch('/calendar-locales/' + lang + '.json').then(response => response.json()).then(labels => {
    document.documentElement.lang = lang;
    document.documentElement.dir = ['ar','he','ur'].includes(lang) ? 'rtl' : 'ltr';
    heading.textContent = labels[title] || title;
    document.title = heading.textContent + ' · Cloud Calendars';
    for (const link of document.links) link.textContent = labels[link.textContent] || link.textContent;
  }).catch(() => { /* Keep the working default links offline. */ });
}
