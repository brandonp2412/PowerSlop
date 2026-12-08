// Public inputs for retailers that pass wholesale prices through. Network
// charges are Vector's distribution prices from 1 April 2026, before GST; both
// Auckland networks pay the same. Transmission is Ecosmart's published rate,
// including GST. Energy is the $/kWh average at Otahuhu (OTA2201), refreshed
// with scripts/refresh-wholesale-reference.mjs.
export const wholesaleReference={
 checked:'2026-12-09',
 validUntil:'2027-04-01',
 source:'https://media.vector.co.nz/production/documents/electricitypricescheduleseffectivefrom1april2026.pdf',
 energy:{from:'2025-12-01',to:'2026-11-30',peak:0.08807,offPeak:0.06064},
 lossFactor:{VECT:1.0476,UNET:1.0659},
 network:{
  standard:{daily:1.922,peak:0.1047,offPeak:0},
  low:{daily:0.9,peak:0.1513,offPeak:0.0466},
 },
 transmission:0.0391,
 meterDaily:0.4945,
};
