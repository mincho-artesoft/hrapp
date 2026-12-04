declare module '*/BookingDemo.js' {
  export default function createBookingDemo(groups: {title:string; types:string[]}[]): {
    directory: (import('./app/core/booking-workspace').BookingListing & {
      slots:(import('./app/core/booking-workspace').BookingSlot & {location:string})[];
    })[];
    request(path:string, method:string, body?:unknown):unknown;
  };
}
