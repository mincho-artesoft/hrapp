import createBookingDemo from '../../../../../native/Calendar/BookingDemo.js';
import groups from '../../../../../native/Calendar/BookingTypes.json';
import type { Appointment, Availability } from '../../core/booking-workspace';

// Keep bookings made in the catalogue when navigating to My bookings in the
// same demo tab. Reloading the document resets the demonstration.
let sample: ReturnType<typeof createBookingDemo> | undefined;
export function demoWorkspace() {
  return sample ??= createBookingDemo(groups);
}

export function demoBookings() {
  const workspace = demoWorkspace();
  return {
    directory: workspace.directory,
    slots(id: string, location: string) {
      const offer = workspace.request('/'+id+'?location='+encodeURIComponent(location.trim()),'GET') as Availability;
      return offer.slots;
    },
    book(id: string, start: string, end: string) {
      const slot = this.slots(id,'').find(s=>s.start===start && s.end===end);
      if (!slot) return;
      return workspace.request('/'+id+'/requests/'+crypto.randomUUID(),'PUT',{slotId:slot.id}) as Appointment;
    },
  };
}
