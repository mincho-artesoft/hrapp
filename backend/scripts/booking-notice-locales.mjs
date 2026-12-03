import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
const dir = new URL('../../web/public/calendar-locales/', import.meta.url);
const keys = ['Booking','My bookings','Booking calendars','Pending','Accepted','Declined','Cancelled','Past',
  'Proposed change','Awaiting guest response','1 hour before','1 day before','All-day','Automatically confirm bookings'];
const labels = {};
for (const file of readdirSync(dir).sort().filter(name => name.endsWith('.json'))) {
  const source = JSON.parse(readFileSync(new URL(file,dir),'utf8'));
  labels[file.slice(0,-5)] = Object.fromEntries(keys.map(key => {
    if (!source[key]) throw Error(file + ' missing ' + key);
    return [key,source[key]];
  }));
}
writeFileSync(new URL('../src/booking/notice-labels.json',import.meta.url), JSON.stringify(labels,null,2)+'\n');
