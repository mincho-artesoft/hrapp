// Bundled in the app and loaded by the web demo. One in-memory workspace per
// launch. Never use a real account, persistence, networking or notifications.
function createBookingDemo(groups) {
  const today = new Date();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const iso = (day, hour) => new Date(today.getFullYear(), today.getMonth(), today.getDate()+day, hour).toISOString();
  let serial = 0;
  const id = () => 'de000000-0000-4000-8000-' + String(++serial).padStart(12,'0');
  const sofia='София / Sofia', plovdiv='Пловдив / Plovdiv', varna='Варна / Varna';
  const cities=['Бургас / Burgas','Русе / Ruse','Велико Търново / Veliko Tarnovo','London','Berlin','Paris'];
  const names=['Mira Ivanova','Alex Petrov','Eva Novak','Nora Lee','Max Smith','Daniel Kim'];
  const slot = (title, day, hour, location, extra={}) => ({
    id:id(), title, start:iso(day,hour), end:iso(day,hour+1), timeZone:zone, location, ...extra
  });
  const calendar = (title,appointmentType,hostName,calendarDescription,autoConfirm=false) =>
    ({id:id(),title,appointmentType,hostName,calendarDescription,autoConfirm,listed:true,revision:1,slots:[],requests:[]});
  const featured=[
    ['Studio 12','Massage',sofia,plovdiv],
    ['Forma','Yoga class',plovdiv,varna],
    ['Atelier 8','Haircut',varna,sofia]
  ];
  const types = groups.flatMap(g=>g.types).filter(t=>!featured.some(row=>row[1]===t));
  const directory=[...featured,...types.map((type,i)=>[
    ['Aurora','Luna','Nova','Vista','Orion','Olive'][i%6]+' '+(i+1),type,cities[i%6],cities[(i+1)%6]
  ])].map(([title,type,a,b],i)=>{
    const row=calendar(title,type,names[i%names.length],a+' · '+b,i%2===0);
    if(type==='Other') row.customType='Ceramics';
    row.slots=Array.from({length:i<3?28:8},(_,n)=>{
      const day=1+Math.floor(n/2), place=(n+day)%2?a:b;
      const extra=type==='Yoga class'?{capacity:8,remaining:2+n%6}:type==='Workshop'?{capacity:12,remaining:5}:{};
      if(type==='Language lesson') extra.hasVideoCall=true;
      if(type==='Photo session' && n===0) Object.assign(extra,{allDay:true,start:iso(1,0),end:iso(2,0)});
      return slot(title,day,n%2?15:10,place,extra);
    });
    return row;
  });
  const appointments=[],threads=new Map();
  function reserve(c,s,status,guestName,extra={},mine=false) {
    const r={...s,id:id(),slotId:s.id,calendarId:c.id,calendarTitle:c.title,calendarDescription:c.calendarDescription,
      appointmentType:c.appointmentType,hostName:c.hostName,guestName,status,...extra};
    if(status==='accepted' && !r.proposal) {
      const messages=['Is the entrance on the main street?', 'Yes, next to the café.', 'Thank you!'];
      const notes=messages.map((text,j)=>({id:id(),author:(j===1)!==mine?'host':'guest',text,
        createdAt:new Date(+today-(20-j*5)*60000).toISOString()}));
      threads.set(r.id,notes); r.noteCount=notes.length; r.unreadNoteCount=1;
    }
    (mine?appointments:c.requests).push(r);
    return r;
  }
  const studio=calendar('Studio Verde','Workshop',names[0],sofia+' · Art Lab');
  const practice=calendar('Forma Flow','Yoga class',names[0],plovdiv+' · Hall B',true);
  const online=calendar('Lingua Live','Language lesson',names[0],'English · Français',true);
  const privateCal=calendar('Atelier Nord','Photo session',names[0],varna);
  privateCal.listed=false;
  const calendars=[studio,practice,online,privateCal];
  const scenarios=[
    ['accepted',1,9,{}],['pending',1,11,{}],['accepted',2,10,{proposal:slot('Ceramics',3,14,plovdiv)}],
    ['declined',2,16,{}],['declined',3,11,{cancelledByGuest:true}],['declined',4,12,{cancelledByHost:true}],
    ['past',-2,14,{}]
  ];
  scenarios.forEach(([status,day,hour,extra],i)=>{
    const s=slot('Ceramics',day,hour,i%2?plovdiv:sofia,{description:'Studio Verde · Room 2'});
    studio.slots.push(s);
    reserve(studio,s,status,names[1+i%5],extra);
    const guestExtra=extra.proposal?{proposal:slot('Massage',3,14,plovdiv)}:extra;
    reserve(directory[0],slot('Massage',day,hour,i%2?plovdiv:sofia),status,names[3],guestExtra,true);
  });
  for (const [day,capacity,count] of [[1,8,4],[2,4,4],[3,10,0]]) {
    const s=slot('Vinyasa',day,17,plovdiv,{capacity});
    practice.slots.push(s);
    for(let n=0;n<count;n++) reserve(practice,s,n===2?'pending':'accepted',names[n+1]);
  }
  studio.slots.push(slot('Clay & glaze',1,15,sofia),slot('Ceramics',2,13,plovdiv));
  const video=slot('Conversation',1,13,'',{hasVideoCall:true,videoCallURL:'https://example.com/room/demo'});
  online.slots.push(video,slot('English B2',2,18,'',{hasVideoCall:true,videoCallURL:video.videoCallURL,
    rule:{frequency:1,interval:1,occurrenceCount:8}}));
  reserve(online,video,'accepted',names[2]);
  privateCal.slots.push(slot('Portraits',2,0,varna,{allDay:true,end:iso(3,0)}));
  reserve(directory[1],slot('Vinyasa',1,17,plovdiv,{capacity:8}),'accepted',names[3],{},true);
  reserve(directory.find(c=>c.appointmentType==='Language lesson'),video,'accepted',names[3],{},true);
  reserve(directory.find(c=>c.appointmentType==='Photo session'),privateCal.slots[0],'pending',names[3],{},true);
  const active=r=>['accepted','pending'].includes(r.status);
  const fold=s=>(s||'').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').trim().replace(/\s+/g,' ');
  function request(path,method='GET',body={}) {
    const [base,q='']=path.split('?');
    const query={};
    for(const part of q.split('&')) {
      const [key,value='']=part.split('='); query[key]=decodeURIComponent(value);
    }
    const [calendarId,kind,item,action,noteId]=base.split('/').slice(1).map(decodeURIComponent);
    const matches=s=>!query.location || [s.location,s.structuredLocation?.title].some(v=>fold(v).includes(fold(query.location)));
    const mine=c=>appointments.filter(r=>r.calendarId===c.id && active(r));
    const free=c=>c.slots.filter(s=>matches(s) && !mine(c).some(r=>r.slotId===s.id));
    if(method==='GET' && !calendarId) return {calendars,appointments};
    if(method==='GET' && calendarId==='directory') return {calendars:directory.filter(c=>free(c).length).map(({slots,requests,...c})=>({...c,isOwner:false}))};
    const foreign=directory.find(c=>c.id===calendarId);
    const own=calendars.find(c=>c.id===calendarId);
    const c=own||foreign;
    if(method==='GET' && !kind && c) {
      const inRange=s=>(!query.from||Date.parse(s.end)>Date.parse(query.from))&&(!query.to||Date.parse(s.start)<Date.parse(query.to));
      const busy=query.location?[]:mine(c).filter(inRange).map(r=>({id:'busy/'+r.id,start:r.start,end:r.end,myBookingId:r.id}));
      return {...c,isOwner:!!own,slots:free(c).filter(inRange),busy};
    }
    if(!kind && method==='DELETE' && own) {calendars.splice(calendars.indexOf(own),1);return {id:calendarId};}
    if(!kind && method==='PUT' && !foreign) {
      const record=own||{id:calendarId,requests:[],slots:[],revision:0,hostName:names[0]};
      const rev=record.revision+1;
      Object.assign(record,body,{revision:rev});if(!own) calendars.push(record);
      return record;
    }
    if(kind==='requests' && c) {
      const rows=own?c.requests:appointments;
      const r=rows.find(r=>r.id===item && r.calendarId===c.id);
      if(!action && method==='PUT' && foreign) {
        const s=free(c).find(s=>s.id===body.slotId);
        if(s) return reserve(c,s,c.autoConfirm?'accepted':'pending',names[3],{id:item},true);
      }
      if(r && action==='notes-read'){r.unreadNoteCount=0;return {id:item,unreadNoteCount:0};}
      if(r && action==='notes' && r.status==='accepted') {
        const notes=threads.get(item)||[];
        if(noteId && method==='PUT' && !notes.some(n=>n.id===noteId)){
          notes.push({id:noteId,text:body.text,author:own?'host':'guest',createdAt:new Date().toISOString()});
          threads.set(item,notes);r.noteCount=notes.length;r.unreadNoteCount=0;
        }
        return {notes,hostName:r.hostName,guestName:r.guestName,unreadNoteCount:r.unreadNoteCount||0};
      }
      if(r && method==='PUT' && ['decision','change-response','cancel','host-cancel'].includes(action)){
        if(action==='decision') r.status=body.status;
        if(action==='change-response' && r.proposal && body.status==='accepted'){
          Object.assign(r,r.proposal,{id:item});r.status='accepted';
        }
        if(action.endsWith('cancel')){r.status='declined';r[own?'cancelledByHost':'cancelledByGuest']=true;}
        delete r.proposal;c.revision++;return r;
      }
    }
    if(own && method==='PUT' && ['occurrences','future-occurrences'].includes(kind)) {
      const s=own.slots.find(s=>s.id===item.split('@')[0]);
      if(s) {
        const held=own.requests.filter(r=>r.slotId===item&&active(r));
        if(body.remove) own.slots.splice(own.slots.indexOf(s),1);
        else if(held.length) for(const r of held) r.proposal={...s,...body,id:id()};
        else Object.assign(s,body);
        own.revision++;return own;
      }
    }
    throw new Error('No matching calendars.');
  }
  return {request,directory};
}
if(typeof module!=='undefined') module.exports=createBookingDemo;
