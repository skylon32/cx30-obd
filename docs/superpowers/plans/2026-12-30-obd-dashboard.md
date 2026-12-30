# OBD Dashboard Implementation Plan

**Goal:** Web dashboard za Mazda CX-30 preko ELM327 (Web Serial i BLE).
**Architecture:** statički ES moduli; čisti parser (elm.js), sesija s redom naredbi (session.js),
tri transporta (serial, ble, demo), UI (app.js).
**Tech Stack:** HTML/CSS/JS bez ovisnosti, `node --test`.
**Spec:** docs/design.md

## Global Constraints
HTTPS; hrvatsko sučelje; Chrome Android 138+ / Bluefy; samo CAN; brisanje grešaka samo uz potvrdu.

## Review Focus
- NO DATA / UNABLE TO CONNECT (kontakt isključen): jasna poruka, bez pada.
- Dva ECU-a (7E8, 7E9) i višeokvirni DTC odgovor: svi kodovi, po modulu.
- Prekid veze tijekom očitavanja: stop petlje, snimljeni podaci ostaju.
- Zakašnjeli odgovor nakon timeouta: ne smije se pripisati sljedećoj naredbi.
- Negativan odgovor na brisanje (7F 04 22): ne prikazati kao uspjeh.

## Tasks
1. elm.js: parseFrames(text) -> [{ecu, data:number[]}], supportedPids, PIDS, decodeDtcs, NO DATA/greške. test/elm.test.js
2. session.js: Elm(transport).send(cmd,timeout), init(), readPid, readDtcs, freezeFrame, clearDtcs. test/session.test.js (demo transport)
3. transports.js: SerialTransport, BleTransport, DemoTransport {connect, write, disconnect, onData, onClose}
4. index.html, styles.css, app.js: spajanje, log, uživo, greške, CSV. Provjera Playwrightom u demo načinu.
