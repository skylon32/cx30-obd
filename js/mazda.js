// Tvornički Mazda podaci (servis 22, samo čitanje).
// Izvor adresa i formula: OBDb/Mazda-CX-30, CC BY-SA 4.0, https://github.com/OBDb/Mazda-CX-30
// Dio je snimljen na CX-30 iz 2021., dio na drugim godištima. Auto se zato prvo ispita
// i prikazuju se samo podaci na koje stvarno odgovori.
const u16 = b => b[0] * 256 + b[1];
const s16 = b => (u16(b) + 0x8000) % 0x10000 - 0x8000;
const u24 = b => b[0] * 65536 + b[1] * 256 + b[2];
const psi = b => b[0] >= 254 ? undefined : b[0] / 5 * 0.0689476;
const tyre = b => b[0] >= 254 ? undefined : b[0] - 50;
const GEAR = { 50: 'N', 60: 'R', 70: 'P', 100: 'P' };

// every = koliko se često čita (s); 0 = samo uz status
const m = (req, did, n, g, label, unit, d, f, every = 0, extra) => ({ req, did, n, g, label, unit, d, f, every, ...extra });
const list = [
  m(0x7E0, 0x1310, 2, 'temp', 'Motorno ulje', '°C', 0, b => u16(b) / 100 - 40, 5),
  m(0x7E0, 0x0415, 2, 'motor', 'Tlak ulja', 'kPa', 0, s16, 5),
  m(0x7E0, 0x0522, 1, 'temp', 'Gorivo', '°C', 0, b => b[0] - 40, 60),
  m(0x7E0, 0x070D, 2, 'temp', 'Razdjelnik pogona (AWD)', '°C', 0, b => s16(b) / 16, 60),
  m(0x7E0, 0x046F, 1, 'motor', 'Način ubrizgavanja', '', 0, b => b[0], 5, { text: v => 'oznaka ' + v }),
  m(0x7E0, 0x0580, 1, 'motor', 'Rešetka hladnjaka', '%', 0, b => b[0] * 100 / 255, 60),
  m(0x7E0, 0x4028, 1, 'struja', 'Napunjenost 12 V baterije', '%', 0, b => b[0], 60),
  m(0x7E0, 0x4029, 1, 'struja', 'Temperatura 12 V baterije', '°C', 0, b => b[0] - 40, 60),
  m(0x7E0, 0x054B, 1, 'servis', 'Preostali vijek ulja', '%', 0, b => b[0]),
  m(0x7E0, 0x0519, 2, 'servis', 'Prijeđeno od zamjene ulja', 'km', 0, b => u16(b) * 4),
  m(0x7E0, 0x4195, 2, 'voznja', 'Domet prema autu', 'km', 0, b => u16(b) / 10, 60),
  m(0x7E0, 0xDD01, 3, 'servis', 'Kilometri, motor', 'km', 0, u24),
  m(0x7E1, 0x1E1C, 2, 'temp', 'Ulje mjenjača', '°C', 0, b => s16(b) / 16, 5),
  m(0x7E1, 0x1E12, 1, 'voznja', 'Stupanj prijenosa', '', 0, b => b[0], 5, { text: v => GEAR[v] ?? String(v) }),
  m(0x7E1, 0x1EE4, 2, 'motor', 'Moment na mjenjaču', 'Nm', 0, b => s16(b) / 50, 5),
  m(0x7E1, 0x1E24, 1, 'voznja', 'Blokada pretvarača', '', 0, b => b[0], 5, { text: v => 'oznaka ' + v }),
  m(0x723, 0xD914, 2, 'struja', 'Napunjenost hibridne baterije', '%', 0, b => u16(b) / 10, 60),
  m(0x723, 0x480D, 2, 'struja', 'Napon hibridne baterije', 'V', 1, b => u16(b) / 100, 60),
  m(0x723, 0xDCE2, 1, 'struja', 'Napunjenost 12 V (hibridni modul)', '%', 0, b => b[0] === 255 ? undefined : b[0] / 2, 60),
  m(0x726, 0xD922, 1, 'gume', 'Tlak, prednja lijeva', 'bar', 2, psi, 60),
  m(0x726, 0xD923, 1, 'gume', 'Tlak, prednja desna', 'bar', 2, psi, 60),
  m(0x726, 0xD924, 1, 'gume', 'Tlak, stražnja lijeva', 'bar', 2, psi, 60),
  m(0x726, 0xD925, 1, 'gume', 'Tlak, stražnja desna', 'bar', 2, psi, 60),
  m(0x726, 0xD926, 1, 'gume', 'Temperatura, prednja lijeva', '°C', 0, tyre, 60),
  m(0x726, 0xD927, 1, 'gume', 'Temperatura, prednja desna', '°C', 0, tyre, 60),
  m(0x726, 0xD928, 1, 'gume', 'Temperatura, stražnja lijeva', '°C', 0, tyre, 60),
  m(0x726, 0xD929, 1, 'gume', 'Temperatura, stražnja desna', '°C', 0, tyre, 60),
  m(0x726, 0xDD01, 3, 'servis', 'Kilometri, instrument ploča', 'km', 0, u24),
  // potvrđeno na CX-30 iz 2021.
  m(0x7E0, 0x0304, 2, 'struja', 'Zadani napon generatora', 'V', 1, b => u16(b) * 0.000488, 10),
  m(0x7E0, 0x16E9, 2, 'struja', 'Izlazni napon generatora', 'V', 1, b => u16(b) / 8, 10),
  m(0x7E0, 0x0378, 2, 'struja', 'Opterećenje generatora', '%', 0, b => u16(b) * 0.003052, 10),
  m(0x7E0, 0x099B, 1, 'klima', 'Kompresor klime', '', 0, b => b[0], 10, { text: v => v ? 'uključen' : 'isključen' }),
  m(0x7E0, 0x0393, 2, 'klima', 'Tlak klime', 'bar', 1, b => u16(b) * 245251 / 845473 * 0.0689476, 10),
  m(0x7E0, 0x03B9, 2, 'klima', 'Ventilator hladnjaka', '%', 0, b => u16(b) * 40 / 13107, 10),
  m(0x7E0, 0x03EC, 2, 'motor', 'Korekcija paljenja, cilindar 1', '°', 1, b => s16(b) / 512, 5),
  m(0x7E0, 0x03E8, 2, 'motor', 'Prilagodba oktanu (OAR)', '', 2, b => s16(b) / 16384, 60),
  m(0x760, 0x2B00, 1, 'voznja', 'Parkirna kočnica', '', 0, b => b[0] >> 7, 60, { text: v => v ? 'zategnuta' : 'otpuštena' }),
];
export const FACTORY = Object.fromEntries(list.map(x => [`x${x.req.toString(16)}${x.did.toString(16).padStart(4, '0')}`, x]));

export const MODULE_NAMES = {
  0x7E0: 'Motor (PCM)', 0x7E1: 'Mjenjač (TCM)', 0x720: 'Instrument ploča', 0x726: 'Karoserija (BCM)', 0x723: 'Mild hybrid / baterija',
  0x760: 'Kočnice (ABS/DSC)', 0x730: 'Servo upravljač (EPS)', 0x737: 'Zračni jastuci', 0x761: 'Pogon na sva četiri (AWD)',
  // prema brojevima dijelova pročitanima na CX-30 iz 2021. i javnim katalozima dijelova
  0x706: 'Prednja kamera (FSC)', 0x707: 'Karoserija (BCM)', 0x721: 'Upravljanje svjetlima', 0x733: 'Klima', 0x735: 'Upravljanje svjetlima',
  0x740: 'Električno napajanje, lijevo', 0x741: 'Električno napajanje, desno', 0x750: 'Karoserija (BCM)', 0x754: 'Podatkovna veza (DCM)',
  0x775: 'Električna vrata prtljažnika', 0x784: 'Mazda Connect', 0x7B7: 'Električno napajanje, straga', 0x7C2: 'Bežični ključ (LF)', 0x7C7: 'Upravljačka ploča klime',
};
