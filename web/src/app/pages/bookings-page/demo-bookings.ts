// Local fixtures only. No account, production identifiers or persisted changes.
export function demoBookings() {
  const sofia='София / Sofia', plovdiv='Пловдив / Plovdiv', varna='Варна / Varna';
  const today = new Date();
  return [
    {title:'Studio 12',hostName:'Mira',appointmentType:'Massage',cities:[sofia,plovdiv]},
    {title:'Forma',hostName:'Alex',appointmentType:'Yoga class',cities:[plovdiv,varna]},
    {title:'Atelier 8',hostName:'Eva',appointmentType:'Haircut',cities:[varna,sofia]},
  ].map(({cities,...calendar},index)=>({
    ...calendar,id:'demo-'+index,calendarDescription:cities.join(' · '),
    slots:Array.from({length:28},(_,i)=>{
      const start=new Date(today.getFullYear(),today.getMonth(),today.getDate()+1+Math.floor(i/2),i%2 ? 15 : 10);
      return {start:start.toISOString(),end:new Date(+start+3600000).toISOString(),
        title:calendar.title,location:cities[(i+Math.floor(i/2))%2]};
    }),
  }));
}
