import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { StoreService } from '../store/store.service';
import { directoryPage, publicBookingTimes } from './booking-calendars.controller';

// Only expose the fields used by the public listing and free-time preview.
// Existing private links and older records without a visibility flag stay account-only.
@Controller('public-bookings')
export class PublicBookingsController {
  constructor(private readonly store: StoreService) {}

  @Header('Cache-Control', 'no-store')
  @Get('')
  async directory(@Query('after') after?: string, @Query('location') location?: string) {
    const page = await directoryPage(this.store, after, undefined, location);
    return {next:page.next, calendars:page.calendars.map(({id,title,calendarDescription,hostName,appointmentType,customType}) =>
      ({id,title,calendarDescription,hostName,appointmentType,...(appointmentType === 'Other' && {customType})}))};
  }

  @Header('Cache-Control', 'no-store')
  @Get(':id')
  async times(@Param('id') id: string, @Query('from') from?: string, @Query('to') to?: string, @Query('location') location?: string) {
    return publicBookingTimes(this.store,id,from,to,location);
  }
}
