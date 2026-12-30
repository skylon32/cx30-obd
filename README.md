# CX-30 OBD

Dashboard za ELM327 OBD adapter u pregledniku, prilagođen Mazdi CX-30 (2021, e-Skyactiv X). Bez instalacije i bez slanja podataka: sve ostaje na uređaju.

Otvori: https://skylon32.github.io/cx30-obd/

## Što radi

- **Vožnja**: brzina, okretaji, potrošnja, način rada motora (normalna ili siromašna smjesa), sažetak vožnje; pločice se biraju dodirom, HUD za odraz u vjetrobranu, cijeli zaslon
- **Stanje**: svi statusi auta na jednom mjestu, i bez veze (zadnje očitanje); izvještaj za kopiranje ili slanje, bez broja šasije
- **Podaci**: svi parametri uživo, grafovi do 15 minuta
- **Povijest**: vožnje se snimaju same; grafovi, usporedba dviju vožnji, izvoz u CSV i izvoz za analizu; log veze sprema se uz vožnju
- **Dijagnostika**: greške s opisima, rezultati testova (mode 06), provjera akumulatora i punjenja, brzina prema GPS-u, popis modula, istraživanje sirovih podataka i vlastiti senzori s formulom
- Upozorenja s podesivim granicama, tamna, svijetla i noćna crvena tema, rad bez interneta

Dashboard samo čita. Jedina naredba koja mijenja stanje auta je brisanje grešaka (mode 04), uz potvrdu.

## Uređaji

| Adapter | Preglednik |
|---|---|
| Bluetooth 3.0 (SPP), npr. Vgate iCar | Chrome 138+ na Androidu, Chrome ili Edge na računalu |
| Bluetooth LE | Chrome na Androidu, Bluefy na iPhoneu (nije isprobano na uređaju) |

Klasični Bluetooth 3.0 adapter ne radi s iPhoneom.

## Razvoj

Nema ovisnosti ni builda. Prije objave pokreni:

    node tools/build-sw.mjs
    node --test test/*.test.js

## Izvori

- Mazdini podaci (oznake i formule u `js/mazda.js`): [OBDb/Mazda-CX-30](https://github.com/OBDb/Mazda-CX-30), licenca [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), prilagođeno. `js/mazda.js` je pod istom licencom.
- Ideje za HUD, pločice, vlastite senzore i provjere: Bord i Torque Deck (oba MIT). Kod je napisan zasebno.
- Font Barlow Semi Condensed, SIL Open Font License (`fonts/LICENSE`)
