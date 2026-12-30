// Računski dio provjera (akumulator, brzina prema GPS-u, usporedba vožnji), bez sučelja.
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
export const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Okvirne granice za olovni akumulator od 12 V
export function batteryReport({ rest = [], crank = [], run = [] }) {
  const out = [];
  if (rest.length) {
    const v = median(rest);
    if (v > 13) out.push({ label: 'Mirovanje, motor ugašen', value: v, level: 'none', note: 'Akumulator se puni ili je tek napunjen, pa ovo nije napon mirovanja. Ponovi nakon nekoliko sati stajanja.' });
    else out.push({ label: 'Mirovanje, motor ugašen', value: v, level: v >= 12.4 ? 'ok' : v >= 12 ? 'warn' : 'bad',
      note: v >= 12.4 ? '' : 'Akumulator je djelomično prazan ili oslabljen. Ponovi nakon dulje vožnje i nekoliko sati stajanja.' });
  }
  if (crank.length) {
    const v = Math.min(...crank);
    if (rest.length && v > median(rest) - 0.5) out.push({ label: 'Najniže pri pokretanju', value: undefined, level: 'none', note: 'Pad napona nije uhvaćen, jer pokretanje traje kraće od razmaka mjerenja. Ponovi provjeru.' });
    else out.push({ label: 'Najniže pri pokretanju', value: v, level: v >= 9.6 ? 'ok' : 'warn',
      note: v >= 9.6 ? 'Adapter mjeri nekoliko puta u sekundi, pa je stvarni minimum mogao biti niži.' : 'Velik pad napona. Provjeri akumulator na ispitivaču pod opterećenjem.' });
  }
  if (run.length) {
    const v = median(run);
    out.push({ label: 'Punjenje, motor radi', value: v, level: v >= 13.2 && v <= 15 ? 'ok' : 'warn',
      note: v < 13.2 ? 'Auto namjerno mijenja napon punjenja, pa jedno niže očitanje nije dokaz kvara. Ponovi s upaljenim svjetlima i grijačem stakla.' : v > 15 ? 'Napon je viši od uobičajenog.' : '' });
  }
  return out;
}

// Parovi brzina iz auta i s GPS-a; računa se samo mirna vožnja iznad 30 km/h
export class SpeedCheck {
  car = [];
  gps = [];
  #last = [];
  add(t, car, gps, accuracy) {
    this.#last = [...this.#last.filter(x => t - x.t < 4000), { t, car }];
    const steady = t - this.#last[0].t >= 2500 && this.#last.every(x => Math.abs(x.car - car) <= 2);
    if (!steady || !(car > 30) || !(gps > 5) || !(accuracy <= 20)) return false;
    this.car.push(car);
    this.gps.push(gps);
    return true;
  }
  get count() { return this.car.length; }
  get result() {
    if (this.count < 20) return null;
    const car = mean(this.car), gps = mean(this.gps);
    return { car, gps, percent: (car / gps - 1) * 100 };
  }
}

// Redovi usporedbe dviju vožnji: [naziv, prva, druga, decimale, jedinica]
export function compareTrips(a, b) {
  const row = (label, f, d, unit) => ({ label, a: f(a), b: f(b), d, unit });
  return [
    row('Prosječna potrošnja', t => t.average, 1, 'L/100 km'),
    row('Udaljenost', t => t.km, 1, 'km'),
    row('Prosječna brzina', t => t.speed, 0, 'km/h'),
    row('Najveća brzina', t => t.maxSpeed, 0, 'km/h'),
    row('Siromašan rad', t => t.moving > 60 ? t.lean / t.moving * 100 : undefined, 0, '%'),
    row('Prazni hod', t => t.seconds > 60 ? t.idle / t.seconds * 100 : undefined, 0, '% vremena'),
    row('Motor ugašen', t => t.seconds > 60 ? t.off / t.seconds * 100 : undefined, 0, '% vremena'),
  ];
}
