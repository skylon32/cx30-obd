# Mazda CX-30 OBD dashboard: dizajn

## Namjena
Osobni alat umjesto nepouzdanih aplikacija. Mazda CX-30 2021, e-Skyactiv X, AWD. Android i iPhone.

## Pristupi
- A: samo BLE adapter. Radi na oba sustava, ali traži kupnju.
- B: postojeći Vgate iCar BT 3.0. Samo Android.
- C (odabran): oba transporta iza istog sučelja.
  - Android: Web Serial preko Bluetooth RFCOMM (Chrome 138+)
  - iPhone/Android: Web Bluetooth BLE (Bluefy / Chrome)

## Opseg
Spajanje s logom; live PID-ovi (samo podržani); DTC (pohranjeni, pending, trajni), freeze frame,
brisanje uz potvrdu; snimanje u CSV; demo način.

## Nije u opsegu
ABS/airbag, tvornički Mazda PID-ovi, MS-CAN, kodiranje modula, izvorna mobilna aplikacija.

## Ograničenja
Statički HTML/JS bez ovisnosti, HTTPS, hrvatsko sučelje. BLE se ne može provjeriti na stvarnom adapteru.
