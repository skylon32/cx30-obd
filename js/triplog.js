// Log koji se sprema uz vožnju. Početak veze ide cijeli, a poslije samo ono što nije
// redovito čitanje, jer su te vrijednosti ionako u snimci vožnje.
const FULL = 2000, CAP = 6000;
const ROUTINE = /^> (01|22|ATRV|ATSH|ATCRA|ATAR|ATFC)/;
const TROUBLE = /ERROR|STOPPED|UNABLE|RESET|FULL|\?|nema odgovora/i;

export class TripLog {
  lines = [];
  #count = 0;
  #command = null;     // redovita naredba koja čeka odgovor
  start() { this.#count = 0; this.#command = null; }
  add(line, now = new Date()) {
    this.#count++;
    if (this.#count > FULL && !line.startsWith('#')) {
      if (ROUTINE.test(line)) { this.#command = this.#stamp(line, now); return; }
      if (!line.startsWith('>') && this.#command) {
        if (!TROUBLE.test(line)) return;
        this.#push(this.#command);
      }
    }
    this.#command = null;
    this.#push(this.#stamp(line, now));
  }
  #stamp(line, now) { return /^[>#]/.test(line) ? `${now.toTimeString().slice(0, 8)} ${line}` : line; }
  #push(line) {
    this.lines.push(line);
    if (this.lines.length > CAP) this.lines.splice(0, 1000);   // dugo bez vožnje
  }
  // Preuzmi ono što još nije spremljeno
  take() { const out = this.lines; this.lines = []; return out; }
}
