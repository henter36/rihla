// Exact positive labels only, not substrings or mailbox-name guesses.
// These are published purpose observations, not permission to dispatch.
const purposes=new Set(['reservation','reservations','booking','bookings','reservation email','reservations email','booking email','bookings email','reservation phone','reservations phone','booking phone','reservations telephone','reservar','reserva','reservas','correo de reservas','teléfono de reservas','reserves','correu de reserves','telèfon de reserves','réservation','réservations','réserver','email de réservation','prenotazione','prenotazioni','reservierung','reservierungen','حجز','الحجز','الحجوزات','للحجز','احجز','بريد الحجوزات','هاتف الحجوزات']);
export function reservationPurpose(label){
 if(typeof label!=='string'||label.length>100){return {}}
 const normalized=label.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
 return purposes.has(normalized)?{purpose:'reservation_explicit',purposeEvidence:label.trim()}:{};
}
export function keepContactCandidate(map,c){
 const key=JSON.stringify([c.kind,c.value]),previous=map.get(key);
 if(!previous||c.purpose==='reservation_explicit'&&previous.purpose!=='reservation_explicit'){map.set(key,c)}
}
