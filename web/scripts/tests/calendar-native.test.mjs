import {readFile, readdir} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';

async function sourceModule(path) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const {outputText} = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
  return import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);
}
const {webEventDetails,nativeEventDetails,canShareEvent}=await sourceModule('../../src/app/core/calendar-native-model.ts');

const {calendarForecastSeries, appleConditionSymbol} = await sourceModule('../../src/app/core/weatherkit-forecast.ts');
test('WeatherKit timeline keeps wind, hail and sun showers distinct', () => {
  assert.equal(appleConditionSymbol('Windy', true, 'sun.max'), 'wind');
  assert.equal(appleConditionSymbol('Hail', true, 'cloud.sleet'), 'cloud.hail');
  assert.equal(appleConditionSymbol('SunShowers', false, 'cloud.rain'), 'cloud.moon.rain');
  assert.equal(appleConditionSymbol('PartlyCloudy', true, 'cloud.sun'), 'cloud.sun');
});

test('WeatherKit hourly and solar entries follow the selected city across UTC midnight', () => {
  const midnight = '2026-11-17T22:00:00Z';
  const reading = {
    asOf: midnight, forecastStart: midnight, conditionCode: 'PartlyCloudy', daylight: false,
    temperature: 10, temperatureApparent: 8, temperatureDewPoint: 6, humidity: 0.6,
    cloudCover: 0.5, pressure: 1015, windSpeed: 16.09344, windGust: 19, windDirection: 30,
    visibility: 10000, uvIndex: 0, precipitationAmount: 0, precipitationChance: 0.15,
  };
  const day = {
    ...reading, temperatureMax: 15, temperatureMin: 5, maxUvIndex: 3, windSpeedMax: 18,
    sunrise: '2026-11-18T05:22:00Z', moonPhase: 'firstQuarter',
  };
  const forecast = {currentWeather: reading, forecastHourly: {hours: [reading]}, forecastDaily: {days: [day]}};
  const metric = calendarForecastSeries(forecast, 'Europe/Sofia', false);
  assert.equal(metric.current.time, '2026-11-18T00:00');
  assert.deepEqual(metric.daily.time, ['2026-11-18']);
  assert.deepEqual(metric.daily.sunrise, ['2026-11-18T07:22']);
  assert.deepEqual(metric.daily.moonrise, [null]);
  assert.deepEqual(metric.daily.moon_phase, [0.25]);
  assert.deepEqual(metric.hourly.precipitation_probability, [15]);
  const imperial = calendarForecastSeries(forecast, 'Europe/Sofia', true);
  assert.equal(imperial.current.temperature_2m, 50);
  assert.equal(imperial.current.wind_speed_10m, 10);
});

test('native details survive web editing without dropping recurrence or attachments',()=>{
  const native={availability:2,alarms:[{relativeOffset:-900},{relativeOffset:-3600}],recurrenceRules:[{frequency:1,interval:2,daysOfTheWeek:[{weekday:2,weekNumber:0}],occurrenceCount:12}],attachments:[{id:'test',fileName:'notes.txt',contentType:'public.plain-text',dataBase64:'aGVsbG8='}],travelTime:900,attendees:[{email:'test@example.com'}]};
  assert.deepEqual(nativeEventDetails(webEventDetails(native)),native);
  assert.equal(webEventDetails(native).recurrenceRules[0].frequency,'weekly');
  assert.equal(webEventDetails(native).availability,'tentative');
});
test('only owners may expose sharing actions on received data',()=>{
  const event={id:'test',title:'Test',start:'2026-11-17T10:00:00Z',end:'2026-11-17T11:00:00Z'};
  assert.equal(canShareEvent(event),true);
  for(const receivedAccess of ['reader','writer'])assert.equal(canShareEvent({...event,receivedAccess}),false);
  assert.equal(canShareEvent({...event,receivedAccess:'owner'}),true);
  assert.equal(canShareEvent({...event,readOnly:true,receivedAccess:'owner'}),false);
  assert.equal(canShareEvent({...event,sourceKind:'external'}),false);
});

const recurrenceSource=await readFile(new URL('../../src/app/core/calendar-recurrence.ts',import.meta.url),'utf8');
const {createRequire}=await import('node:module');const {pathToFileURL}=await import('node:url');
const require=createRequire(import.meta.url);
const {outputText:recurrenceJS}=ts.transpileModule(recurrenceSource,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
const dailySource = await readFile(new URL('../../../backend/src/booking/booking-daily-pattern.ts',import.meta.url),'utf8');
const dailyModule = 'data:text/javascript;base64,'+Buffer.from(ts.transpileModule(dailySource,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText).toString('base64');
const recurrenceModule=recurrenceJS.replace('../../../../backend/src/booking/booking-daily-pattern',dailyModule).replace(/import \{ RRule, Weekday \} from ['"]rrule['"];[ \n]*/,`import rrule from '${pathToFileURL(require.resolve('rrule')).href}'; const {RRule,Weekday}=rrule;`);
const {calendarOccurrences,calendarSeries,wallDate,instant}=await import(`data:text/javascript;base64,${Buffer.from(recurrenceModule).toString('base64')}`);
test('recurrence keeps event wall time across daylight-saving changes',()=>{
  const event={id:'series',title:'Standup',start:'2026-03-27T07:00:00Z',end:'2026-03-27T08:00:00Z',details:{timeZone:'Europe/Sofia',recurrenceRules:[{frequency:'daily',interval:1,occurrenceCount:5}]}};
  const values=calendarOccurrences(event,new Date('2026-03-27'),new Date('2026-04-02'));
  assert.equal(values.length,5);assert.equal(values[2].start,'2026-03-29T06:00:00.000Z');
  assert.equal(values[2].occurrenceOf,'series');assert.equal(event.start,'2026-03-27T07:00:00Z');
});
test('hourly booking slots keep their own IDs on the last weekday of each month', () => {
  const rule = {frequency:'monthly', interval:1, setPositions:[-1],
    daysOfTheWeek:[2,3,4,5,6].map(weekday=>({weekday,weekNumber:0}))};
  const event = {id:'group', start:'2027-01-29T09:00:00.000Z', end:'2027-01-29T09:30:00.000Z',
    details:{timeZone:'UTC', recurrenceRules:[rule], excludedStarts:['2027-02-26T10:00:00Z']}};
  const results = calendarOccurrences(event,new Date('2027-01-01'),new Date('2027-03-01'),[9,10,11]);
  assert.deepEqual(results.map(o=>o.start.slice(5,16)),['01-29T09:00','01-29T10:00','01-29T11:00','02-26T09:00','02-26T11:00']);
  assert.equal(new Set(results.map(o=>o.id)).size,5);
});
test('all-day booking spans the first valid local instant when midnight is skipped', () => {
  const slot = {id:'day',allDay:true,start:'2027-09-02T04:00:00Z',end:'2027-09-03T04:00:00Z',
    details:{timeZone:'America/Santiago',recurrenceRules:[{frequency:'daily',interval:1,occurrenceCount:6}]}};
  const days = calendarOccurrences(slot,new Date('2027-09-01'),new Date('2027-09-09'));
  assert.equal(days.length,6);
  assert.deepEqual(days.slice(0,-1).map(day=>day.end),days.slice(1).map(day=>day.start));
  assert(days.some(day=>Date.parse(day.end)-Date.parse(day.start)===23*3600000));
});
test('custom booking grid skips overlapping breaks and starts on a selected weekday', () => {
  const weekdays = [2,3,4,5,6].map(weekday => ({weekday,weekNumber:0}));
  const event = {id:'practice',start:'2027-03-27T07:00:00Z',end:'2027-03-27T07:45:00Z',
    details:{timeZone:'Europe/Sofia',recurrenceRules:[{frequency:'weekly',interval:1,daysOfTheWeek:weekdays}]}};
  const pattern = {first:540,last:1035,step:55,breaks:[{start:720,end:765},{start:900,end:915}]};
  const values = calendarOccurrences(event,new Date('2027-03-27'),new Date('2027-03-30'),undefined,pattern);
  assert.deepEqual(values.map(slot => wallDate(new Date(slot.start),'Europe/Sofia').toISOString().slice(0,16)),
    ['09:00','09:55','10:50','13:35','15:25','16:20','17:15'].map(clock => '2027-03-29T'+clock));
  assert(values.every(slot => Date.parse(slot.end)-Date.parse(slot.start) === 45*60000));
  assert.equal(new Set(values.map(slot => slot.id)).size,values.length);
});
const {bookingStatus, slotStatus} = await sourceModule('../../src/app/core/booking-status.ts');
test('booking markers follow the occurrence status and ignore legacy calendar colors', () => {
  const slot = {id: 'slot', end: '2099-01-01T11:00:00Z'};
  const calendar = {color: '#123456', requests: []};
  assert.equal(new Set(Object.values(bookingStatus).map(s => s.color)).size, 5);
  assert.equal(slotStatus(calendar, slot), 'available');
  const request = {...slot, slotId: slot.id, status: 'pending'};
  calendar.requests.push(request);
  assert.equal(slotStatus(calendar, slot), 'pending');
  request.status = 'accepted';
  assert.equal(slotStatus(calendar, slot), 'accepted');
  assert.equal(slotStatus(calendar, {...slot, rule: {frequency: 0}}), 'available');
  request.status = 'declined';
  assert.equal(slotStatus(calendar, slot), 'available');
  calendar.requests.push({...slot, slotId: slot.id, status: 'accepted'});
  assert.equal(slotStatus(calendar, slot), 'accepted');
  assert.equal(slotStatus(calendar, {...slot, end: '2099-02-01T11:00:00Z'}), 'available');
  assert.equal(slotStatus(calendar, {id: 'expired', end: '2000-01-01T11:00:00Z'}), 'past');
});
test('recurring bookings retain the server occurrence ID for fractional-second starts', () => {
  const start = '2026-10-24T06:00:00.275Z';
  const next = '2026-10-25T07:00:00.275Z';
  const slot = {id: 'slot', title: '', start, end: '2026-10-24T07:00:00.275Z',
    details: {timeZone: 'Europe/Sofia', recurrenceRules: [{frequency: 'daily', occurrenceCount: 2}]}};
  const occurrences = calendarOccurrences(slot, new Date('2026-10-24'), new Date('2026-10-26'));
  assert.deepEqual(occurrences.map(o => o.id), ['slot', 'slot@' + Date.parse(next)]);
  assert.deepEqual(occurrences.map(o => o.start), [start, next]);
});
test('monthly recurrence skips dates that do not exist',()=>{
  const event={id:'month',title:'Month end',start:'2026-01-31T10:00:00Z',end:'2026-01-31T11:00:00Z',details:{timeZone:'UTC',recurrenceRules:[{frequency:'monthly',interval:1,occurrenceCount:3}]}};
  const values=calendarOccurrences(event,new Date('2026-01-01'),new Date('2026-07-01'));
  assert.deepEqual(values.map(v=>v.start.slice(0,10)),['2026-01-31','2026-03-31','2026-05-31']);
});
test('all-day recurrence preserves calendar days across DST',()=>{
 const event={id:'day',title:'All day',allDay:true,start:'2026-03-28T22:00:00Z',end:'2026-03-29T21:00:00Z',details:{timeZone:'Europe/Sofia',recurrenceRules:[{frequency:'daily',occurrenceCount:2}]}};
 const values=calendarOccurrences(event,new Date('2026-03-28'),new Date('2026-04-01'));
 assert.equal(values[1].start,'2026-03-29T21:00:00.000Z');assert.equal(values[1].end,'2026-03-30T21:00:00.000Z');
});

test('sharing a later occurrence preserves the series identity and dates',()=>{
  const master={id:'native.calendar.event',title:'Daily',start:'2026-11-17T10:00:00Z',end:'2026-11-17T11:00:00Z',details:{timeZone:'UTC',recurrenceRules:[{frequency:'daily',occurrenceCount:3}]}};
  const later=calendarOccurrences(master,new Date('2026-11-18'),new Date('2026-11-20'))[0];
  assert.notEqual(later.id,master.id);
  assert.deepEqual(calendarSeries(later),master);
});

const {nativeTimelineLayout}=await sourceModule('../../src/app/core/calendar-timeline-layout.ts');
const block=(id,startMinutes,endMinutes)=>({id,startMinutes,endMinutes,data:{title:id}});
test('timeline nests contained events while keeping equal-start siblings side by side',()=>{
 const result=nativeTimelineLayout([block('parent',60,300),block('a',120,180),block('b',120,150)]);
 const parent=result.find(v=>v.id==='parent'),a=result.find(v=>v.id==='a'),b=result.find(v=>v.id==='b');
 assert.equal(parent.depth,0);assert.equal(parent.widthPct,100);assert.equal(parent.contentEndMinutes,120);
 assert.equal(a.depth,1);assert.equal(b.depth,1);assert.ok(a.leftPct+a.widthPct<=b.leftPct);assert.ok(b.leftPct+b.widthPct<=100);
});
test('timeline partial overlaps remain siblings and separated intervals regain full width',()=>{
 const result=nativeTimelineLayout([block('a',0,60),block('b',30,90),block('c',120,180)]);
 assert.ok(result.find(v=>v.id==='a').widthPct<50);assert.equal(result.find(v=>v.id==='b').depth,0);assert.equal(result.find(v=>v.id==='c').widthPct,100);
});
test('event editor converts wall times and rejects daylight-saving gaps',()=>{
 assert.equal(instant(new Date('2026-11-17T09:00:00Z'),'Europe/Sofia').toISOString(),'2026-11-17T07:00:00.000Z');
 assert.equal(instant(new Date('2026-03-29T03:30:00Z'),'Europe/Sofia'),null);
 assert.equal(wallDate(new Date('2026-11-17T07:00:00Z'),'Europe/Sofia').toISOString(),'2026-11-17T09:00:00.000Z');
});
test('custom monthly repeat follows native weekday and set-position fields',()=>{
 const event={id:'last-friday',title:'Review',start:'2026-01-30T10:00:00Z',end:'2026-01-30T11:00:00Z',details:{timeZone:'UTC',recurrenceRules:[{frequency:'monthly',daysOfTheWeek:[{weekday:6}],setPositions:[-1],occurrenceCount:3}]}};
 assert.deepEqual(calendarOccurrences(event,new Date('2026-01-01'),new Date('2026-04-01')).map(v=>v.start.slice(0,10)),['2026-01-30','2026-02-27','2026-03-27']);
});

const {timelinePlacement, minuteOnDay, timelineDay} = await sourceModule('../../src/app/core/calendar-timeline-gesture.ts');

test('timeline creation is one hour, centered on the pointer, in the destination column', () => {
  const day = new Date(2026, 10, 17), next = timelineDay(day, 1);
  const original = {start: +day, end: +next, allDay: true};
  const created = timelinePlacement('create', original, day, next, 567 - 30, false);
  assert.equal(created.start, +new Date(2026, 10, 18, 9));
  assert.equal(created.end, +new Date(2026, 10, 18, 10));
  assert.equal(timelinePlacement('create', original, day, next, 1430, false).end, +timelineDay(next, 1));
  assert.deepEqual(timelinePlacement('create', original, day, next, 0, true), {start:+next, end:+timelineDay(next,1), allDay:true});
});

test('moving an overnight event by its continuation preserves the whole interval', () => {
  const start = new Date(2026, 10, 17, 23), end = new Date(2026, 10, 18, 2);
  const day = timelineDay(end), target = timelineDay(day, 1);
  const original = {start:+start, end:+end, allDay:false};
  const moved = timelinePlacement('move', original, day, target, 0, false);
  assert.equal(moved.start, +new Date(2026, 10, 18, 23));
  assert.equal(moved.end, +new Date(2026, 10, 19, 2));
  const allDay = timelinePlacement('move', original, day, target, 0, true);
  assert.equal(allDay.start, +day);
  assert.equal(allDay.end, +timelineDay(day, 2));
  assert.equal(timelinePlacement('move', allDay, day, target, 600, false).end, +new Date(2026, 10, 19, 11));
  assert.equal(timelinePlacement('resize-end', original, day, target, 80, false).start, +start);
  assert.deepEqual(timelinePlacement('resize-start', original, day, target, 0, false), original);
  assert.equal(timelinePlacement('resize-start', original, day, target, 0, true), null);
  assert.equal(minuteOnDay(+timelineDay(day, 1), day), 1440);
});

const {forecastGrid, gridCoversViewport, gridCoordinates, makeMapField, mapFrame, mapReading, mapColor, worldY, latitudeAt} =
  await sourceModule('../../src/app/core/weather-map-field.ts');
test('wind map interpolates WeatherKit vectors, temperatures and the local timeline across the date line', () => {
  const now = Date.UTC(2026, 10, 19, 13, 25);
  const hour = Math.floor(now / 3_600_000) * 3_600_000;
  const grid = forecastGrid({x: 0.99, y: worldY(44), width: 0.02, height: worldY(40) - worldY(44)}, 3);
  const coordinates = gridCoordinates(grid);
  assert.equal(coordinates.length, 9);
  assert.ok(coordinates.some(p => p.longitude < 0) && coordinates.some(p => p.longitude > 0));
  const points = coordinates.map(() => Array.from({length: 20}, (_, i) => ({
    forecastStart: new Date(hour + (i - 5) * 3_600_000).toISOString(),
    windSpeed: 36, windDirection: i % 2 ? 350 : 10, temperature: i
  })));
  const field = makeMapField(grid, points, now);
  assert.equal(field.dates.length, 17);
  assert.equal(field.dates[4], hour);
  const wind = mapReading(grid, mapFrame(field, 4.5), grid.latitude, 179.7);
  assert.ok(Math.abs(wind.east) < 1e-8);
  assert.ok(wind.north < -9, 'a northerly wind travels south');
  assert.equal(wind.temperature, 5.5);
  assert.equal(mapReading(grid, field.frames[0], 0, 0), undefined);
  assert.deepEqual(mapColor(25, 'wind'), [10,148,186]);
  assert.deepEqual(mapColor(55, 'temperature'), [107,8,28]);
  assert.ok(Math.abs(latitudeAt(worldY(70)) - 70) < 1e-8);
});

test('preview and fullscreen forecast grids cover every visible edge after resize, pan and zoom', () => {
  for (const [latitude, longitude, width, height] of [
    [42.7, 23.3, 0.04, 0.019], [42.7, 23.3, 0.11, 0.03], [68, 179.8, 0.2, 0.6], [0, -179.8, 1, 1]
  ]) {
    const view = {x: longitude / 360 + 0.5 - width / 2, y: Math.min(1 - height, Math.max(0, worldY(latitude) - height / 2)), width, height};
    for (const side of [3, 7]) {
      const grid = forecastGrid(view, side);
      assert.equal(grid.side, side);
      assert.ok(gridCoversViewport(grid, view));
      const frame = Array(side ** 2).fill({east: 1, north: 2, temperature: 12});
      for (const fx of [0, 0.25, 0.5, 0.75, 1]) {
        for (const fy of [0, 0.5, 1]) {
          assert.ok(mapReading(grid, frame, latitudeAt(view.y + height * fy), (view.x + width * fx) * 360 - 180));
        }
      }
      if (width < 0.5) assert.equal(gridCoversViewport(grid, {...view, x: view.x + 0.5}), false);
    }
  }
});

test('the lunar calendar keeps the native phase boundaries and advances past an exact new or full moon', async () => {
  const {lunarFraction, lunarIllumination, moonPhaseInfo, nextLunarEvent} = await sourceModule('../../src/app/core/weather-moon.ts');
  const reference = 947182440000;
  const period = 29.530588853 * 86400000;
  assert.equal(lunarIllumination(reference), 0);
  assert.equal(lunarIllumination(reference + period / 2), 1);
  assert.equal(moonPhaseInfo(lunarFraction(reference - period / 8)).name, 'Waning Crescent');
  assert.equal(moonPhaseInfo(0.0625).name, 'Waxing Crescent');
  assert.equal(moonPhaseInfo(0.9375).name, 'New Moon');
  assert.equal(moonPhaseInfo(null), undefined);
  for (const phase of [0, 0.5]) {
    const event = nextLunarEvent(Date.UTC(2026, 10, 19), phase);
    assert.equal(nextLunarEvent(event - 1, phase), event);
    assert.ok(Math.abs(nextLunarEvent(event, phase) - event - period) < 1);
  }
});

test('weather details use each metric, preserve local time gaps and exclude the following day from daily totals', async () => {
  const {weatherChart}=await sourceModule('../../src/app/core/weather-detail-chart.ts');
  const day='2026-10-25';
  // In Sofia the 03:00 hour repeats when daylight-saving time ends.
  const start=Date.parse('2026-10-24T21:00Z');
  const times=['00','01','02','03','03','04','05','06','07','08','09','10','11','12','13','14','15','16','17','18','19','20','21','22','23','00'];
  const hours=times.map((h,i)=>({iso:(i===25?'2026-10-26':day)+'T'+h+':00', instant:new Date(start+i*3600000).toISOString(),wind:10,gust:21,temperature:12,feelsLike:8,precipitation:25.4,snowfall:2.54,precipitationChance:40,humidity:55,pressure:1000,visibility:5,uv:3}));
  const snapshot={windUnit:'mph',visibilityUnit:'mi',daily:[{iso:day,instant:hours[0].instant},{iso:'2026-10-26',instant:hours[25].instant}],forecastHours:hours};
  const chart=(metric,feels=false)=>weatherChart(snapshot,day,metric,feels);
  assert.deepEqual([chart('temp').max,chart('temp',true).max],[12,8]);
  assert.deepEqual(chart('wind').points.slice(3,5).map(p=>p.x),[12,16]);
  assert.equal(chart('wind').extra[0].value,21);
  assert.equal(chart('temp').points.at(-1).x,100);
  assert.equal(chart('precip').points.length,25);
  assert.equal(chart('precip').points[0].value,1);
  assert.equal(chart('precip').extra[0].value,.1);
  assert.equal(chart('chance').unit,'%');assert.equal(chart('chance').max,40);
  assert.equal(chart('pressure').unit,'inHg');assert.ok(Math.abs(chart('pressure').avg-29.53)<1e-8);
  assert.equal(chart('humidity').high,100);assert.equal(chart('uv').high,12);assert.equal(chart('visibility').unit,'mi');
  hours.splice(5,2);
  assert.equal(chart('temp').paths.length,2);
  assert.equal(weatherChart(snapshot,'2026-10-28','temp'),null);
});

const {calendarDateChoices, calendarFormattingLocale, calendarDateFormatter, calendarWeekStart, systemWeekStart, calendarHourCycle} =
  await sourceModule('../../src/app/core/calendar-format-preferences.ts');

test('date picker exposes every iOS date format in order and applies it to event dates', () => {
  const date = new Date('2026-12-31T13:45:00Z');
  const labels = calendarDateChoices.map(preference => calendarDateFormatter('en-US', preference, {timeZone: 'UTC'})(date));
  assert.deepEqual(labels, [
    new Intl.DateTimeFormat(undefined, {dateStyle: 'short', timeZone: 'UTC'}).format(date),
    'Dec 31, 2026', 'December 31, 2026', 'Thursday, December 31, 2026',
    '31/12/2026', '12/31/2026', '2026-12-31', '31.12.2026', '12.31.2026', '2026.12.31',
    '31-12-2026', '12-31-2026', '2026/12/31', '31 Dec 2026', 'Dec 31, 2026', '2026 Dec 31',
    '31 December 2026', 'December 31, 2026', '2026 December 31',
  ]);
  assert.equal(calendarDateFormatter('en-US', 'yearMonthDayDot', {timeZone: 'Asia/Tokyo'})(Date.parse('2026-12-31T23:00Z')), '2027.01.01');
  assert.equal(calendarDateFormatter('en-US', 'yearMonthDayDot', {includeYear: false, weekday: 'short', timeZone: 'UTC'})(date), 'Thu, 12.31');
});

test('first weekday and clock settings preserve explicit choices and follow the browser in System mode', () => {
  assert.deepEqual(Array.from({length: 7}, (_, day) => calendarWeekStart(String(day))), [0,1,2,3,4,5,6]);
  assert.equal(systemWeekStart('en-US'), 0);
  assert.equal(systemWeekStart('bg-BG'), 1);
  assert.equal(systemWeekStart('ar-EG'), 6);
  assert.equal(calendarWeekStart('system'), systemWeekStart());
  assert.equal(calendarWeekStart(), systemWeekStart());
  assert.equal(calendarHourCycle('12'), 'h12');
  assert.equal(calendarHourCycle('24'), 'h23');
  assert.equal(calendarHourCycle('system'), new Intl.DateTimeFormat(undefined, {hour:'numeric'}).resolvedOptions().hour12 ? 'h12' : 'h23');
});

test('calendar display uses the chosen numerals and Gregorian dates across system and explicit formats', () => {
  const date = Date.parse('2026-12-31T23:00:00Z');
  const arabic = calendarFormattingLocale('ar-SA');
  assert.equal(new Intl.DateTimeFormat(arabic).resolvedOptions().calendar, 'gregory');
  assert.match(calendarDateFormatter(arabic, 'system', {timeZone:'UTC'})(date), /[٠-٩]/);
  assert.equal(calendarDateFormatter(arabic, 'ymd', {timeZone:'Asia/Tokyo'})(date), '٢٠٢٧-٠١-٠١');
  assert.equal(calendarDateFormatter(calendarFormattingLocale('th'), 'ymd', {timeZone:'UTC'})(date), '2026-12-31');
});

test('every supported calendar language covers the English dictionary and booking categories', async () => {
  const directory = new URL('../../public/calendar-locales/', import.meta.url);
  const dictionary = async name => JSON.parse(await readFile(new URL(name, directory), 'utf8'));
  const english = await dictionary('en.json');
  const catalog = JSON.parse(await readFile(new URL('../../../native/Calendar/BookingTypes.json', import.meta.url), 'utf8'));
  const languages = JSON.parse(await readFile(new URL('../../src/app/components/calendar-native/native-languages.json', import.meta.url), 'utf8'));
  const files = new Set(await readdir(directory));
  const keys = new Set([...Object.keys(english), ...catalog.flatMap(group => [group.title, ...group.types])]);
  const calendar = new URL('../../src/app/components/calendar-native/', import.meta.url);
  for (const file of await readdir(calendar)) {
    if (!file.endsWith('.ts') && !file.endsWith('.html')) continue;
    const source = await readFile(new URL(file, calendar), 'utf8');
    for (const match of source.matchAll(/\b(?:aria-label|placeholder)="([A-Za-z][^"{\n]*)"/g)) keys.add(match[1]);
    for (const match of source.matchAll(/(?:\.error\.set\(|\.notice\.set\(|\.showToast\()(["'])([A-Z][^"'\n]+)\1/g)) keys.add(match[2]);
  }
  for (const {value} of languages) {
    assert.ok(files.has(value + '.json'), value);
    const translations = await dictionary(value + '.json');
    for (const key of keys) assert.ok(translations[key]?.trim(), value + ': ' + key);
  }
});

test('booking validation errors match the app and web in every language', async () => {
  const root = new URL('../../../', import.meta.url);
  const messages = new Set();
  for (const file of ['booking-calendars.controller','booking-schedule','booking-daily-pattern']) {
    const source = await readFile(new URL('backend/src/booking/'+file+'.ts',root),'utf8');
    for (const [,message] of source.matchAll(/(?:fail\(\d+,|error:)\s*['"]([^'"\n]+)['"]/g)) messages.add(message);
  }
  assert.ok(messages.has('Invalid confirmation setting.'));
  const locales = new URL('web/public/calendar-locales/',root);
  for (const file of await readdir(locales)) {
    if (!file.endsWith('.json')) continue;
    const code = file.slice(0,-5);
    const web = JSON.parse(await readFile(new URL(file,locales),'utf8'));
    const app = await readFile(new URL('native/Calendar/'+code+'.lproj/Localizable.strings',root),'utf8');
    const native = new Map([...app.matchAll(/^"([^"]+)"\s*=\s*"(.+)";/gm)].map(([,key,value]) => [key,value]));
    for (const message of messages) {
      assert.ok(web[message]?.trim() && native.get(message)?.trim(),code+' '+message);
      if (!code.startsWith('en')) {
        assert.notEqual(web[message],message,code+' web '+message);
        assert.notEqual(native.get(message),message,code+' native '+message);
      }
    }
  }
});

test('calendar refresh skips identical JSON but applies content and order changes',async()=>{
  const {sameCalendarSnapshot,temporaryCalendarFailure}=await sourceModule('../../src/app/core/calendar-refresh.ts');
  const previous = [{id:1,notes:[{id:'a',text:'Hello'}]}, {id:2,notes:[]}];
  assert.ok(sameCalendarSnapshot(previous,[{notes:[{text:'Hello',id:'a'}],id:1},{notes:[],id:2}]));
  assert.ok(!sameCalendarSnapshot(previous,previous.slice().reverse()));
  assert.ok(!sameCalendarSnapshot(previous,[{id:1,notes:[{id:'a',text:'Changed'}]},previous[1]]));
  for (const status of [401,403,404,409,410]) assert.ok(!temporaryCalendarFailure({status}));
  for (const status of [408,429,502,503]) assert.ok(temporaryCalendarFailure({status}));
  assert.ok(temporaryCalendarFailure(new TypeError('Failed to fetch')));
  assert.ok(temporaryCalendarFailure(new DOMException('Timed out','TimeoutError')));
});

test('provider refresh keeps visible rows in place even when responses arrive in reverse order',async()=>{
  const {replaceProviderRows}=await sourceModule('../../src/app/core/calendar-refresh.ts');
  const g={provider:'google',id:'g',title:'First'},m={provider:'microsoft',id:'m',title:'Second'};
  const rows=[g,m];
  assert.equal(replaceProviderRows(rows,'microsoft',[{...m}]),rows);
  assert.equal(replaceProviderRows(rows,'google',[{...g}]),rows);
  const changed=replaceProviderRows(rows,'google',[{...g,title:'Edited'},{...g,id:'g2'}]);
  assert.deepEqual(changed.map(r=>r.id),['g','g2','m']);
  assert.equal(changed[2],m);
  assert.equal(changed[0].title,'Edited');
  assert.deepEqual(replaceProviderRows(changed,'google',[]),[m]);
  assert.deepEqual(replaceProviderRows([m],'google',[g]),[m,g]);
});

test('booking demo covers every type, isolates changes, and keeps group decisions and notes per participant', async () => {
  const {default: createDemo} = await import('../../../native/Calendar/BookingDemo.js');
  const groups = JSON.parse(await readFile(new URL('../../../native/Calendar/BookingTypes.json',import.meta.url),'utf8'));
  const demo=createDemo(groups), {request}=demo;
  const {calendars,appointments}=request('');
  assert.deepEqual(new Set(demo.directory.map(c=>c.appointmentType)),new Set(groups.flatMap(g=>g.types)));
  assert.deepEqual(new Set(appointments.map(r=>r.status)),new Set(['pending','accepted','declined','past']));
  for(const key of ['proposal','cancelledByGuest','cancelledByHost','allDay','hasVideoCall','unreadNoteCount'])
    assert.ok(appointments.some(r=>r[key]),key);
  const group=calendars.find(c=>c.slots.some(s=>s.capacity>1));
  const pending=group.requests.find(r=>r.status==='pending');
  const peer=group.requests.find(r=>r.slotId===pending.slotId && r.id!==pending.id);
  const path='/'+group.id+'/requests/';
  request(path+pending.id+'/decision','PUT',{status:'accepted'});
  assert.equal(pending.status,'accepted');
  request(path+pending.id+'/notes/one','PUT',{text:'Demo'});
  assert.equal(request(path+pending.id+'/notes').notes.length,1);
  assert.ok(request(path+peer.id+'/notes').notes.every(n=>n.text!=='Demo'));
  request(path+pending.id+'/host-cancel','PUT');
  assert.equal(peer.status,'accepted');
  assert.equal(pending.cancelledByHost,true);
  const found=request('/directory?location=Sofia').calendars;
  assert.equal(found.length,2);
  const filtered=request('/'+found[0].id+'?includeBusy=true&location=Sofia');
  assert.ok(filtered.slots.length && filtered.slots.every(s=>s.location.includes('Sofia')));
  const booked=request('/'+found[0].id+'/requests/test','PUT',{slotId:filtered.slots[0].id});
  assert.equal(booked.status,'accepted');
  assert.equal(createDemo(groups).request('').appointments.length,appointments.length-1);
});
