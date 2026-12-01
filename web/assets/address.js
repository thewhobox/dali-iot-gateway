// is already defined in index.js
// let socket;
// let reconnectAttempts = 0;

// ── Websocket ───────────────────────────────────────────────────────────

// Es läuft immer nur ein Befehl gleichzeitig. Die Gateway-Antworten tragen keine
// Referenz, daher wird strikt nacheinander gesendet und auf die Antwort gewartet.
let address_pending = null;

function address_connectWebSocket() {
    socket = new WebSocket("ws://" + window.location.hostname + "/");

    socket.onopen = function() {
        document.getElementById("status").textContent = "Verbunden";
        reconnectAttempts = 0;
    };

    socket.onerror = function(error) {
        console.error("WebSocket Fehler:", error);
        document.getElementById("status").textContent = "Fehler";
    };

    socket.onclose = function() {
        document.getElementById("status").textContent = "Getrennt - Wiederverbindung...";
        if (address_pending) address_pending.reject(new Error("Verbindung getrennt"));
        let timeout = Math.min(5000 * Math.pow(2, reconnectAttempts), 60000);
        setTimeout(address_connectWebSocket, timeout);
        reconnectAttempts++;
    };

    socket.onmessage = function(event) {
        let msg;
        try {
            msg = JSON.parse(event.data);
        } catch (error) {
            console.error("Fehler bei Nachricht:", error);
            return;
        }
        if (msg.type === "info" && msg.data) {
            address_applyInfo(msg.data);
            return;
        }
        if (!address_pending || !msg.data) return;
        const p = address_pending;

        if (msg.type === "daliFrame") {
            if (msg.data.result !== 0) {
                p.reject(new Error("Senden fehlgeschlagen (Code " + msg.data.result + ")"));
                return;
            }
            // Bei Abfragen kommt danach noch daliAnswer
            if (!p.waitForAnswer && --p.framesLeft <= 0) p.resolve(null);
        } else if (msg.type === "daliAnswer" && p.waitForAnswer) {
            // 0 = keine Antwort, 8 = Antwort, 63 = Framing Error (mehrere Antworten)
            p.resolve({ result: msg.data.result, value: msg.data.daliData });
        }
    };
}

// Info-Nachricht des Gateways auswerten: Linienauswahl nur bei mehr als einer Linie
function address_applyInfo(info) {
    console.log("Gateway:", info.name, info.version, info);
    const lines = (info.descriptor && info.descriptor.lines) || 1;
    const select = document.getElementById("optLine");
    const current = select.value;

    select.innerHTML = "";
    for (let i = 0; i < lines; i++)
        select.add(new Option("Linie " + i, i));
    if (current < lines) select.value = current; // Auswahl über Reconnects behalten

    document.getElementById("lineRow").hidden = lines <= 1;
}

function address_send(a, b, { twice = false, answer = false } = {}) {
    return new Promise((resolve, reject) => {
        if (!socket || socket.readyState !== WebSocket.OPEN) {
            reject(new Error("Nicht verbunden"));
            return;
        }
        const timer = setTimeout(() => done(reject, new Error("Zeitüberschreitung")), 2000);
        const done = (fn, val) => {
            clearTimeout(timer);
            address_pending = null;
            fn(val);
        };
        address_pending = {
            waitForAnswer: answer,
            framesLeft: twice ? 2 : 1,
            resolve: v => done(resolve, v),
            reject: e => done(reject, e)
        };
        socket.send(JSON.stringify({
            type: "daliFrame",
            data: {
                line: address_line,
                numberOfBits: 16,
                daliData: [a, b],
                mode: { priority: 1, sendTwice: twice, waitForAnswer: answer }
            }
        }));
    });
}

// ── DALI Befehle (IEC 62386-102) ──────────────────────────────────────────

let address_line = 0;
let address_searchCache = [null, null, null];

const DALI = {
    terminate:      ()  => address_send(0xA1, 0x00),
    dtr0:           (v) => address_send(0xA3, v),
    initialise:     (v) => address_send(0xA5, v, { twice: true }),
    randomise:      ()  => address_send(0xA7, 0x00, { twice: true }),
    compare:        ()  => address_send(0xA9, 0x00, { answer: true }),
    withdraw:       ()  => address_send(0xAB, 0x00),
    programShort:   (v) => address_send(0xB7, v),
    verifyShort:    (v) => address_send(0xB9, v, { answer: true }),
    queryShort:     ()  => address_send(0xBB, 0x00, { answer: true }),
    // Broadcast: DTR0 als Kurzadresse übernehmen
    setShortFromDtr:()  => address_send(0xFF, 0x80, { twice: true }),
    // QUERY CONTROL GEAR PRESENT auf Kurzadresse
    queryPresent:   (a) => address_send((a << 1) | 1, 0x91, { answer: true }),
    off:            (a) => address_send((a << 1) | 1, 0x00),
    recallMax:      (a) => address_send((a << 1) | 1, 0x05),
    queryActualLevel:(a) => address_send((a << 1) | 1, 0xA0, { answer: true }),
    dtr1:           (v) => address_send(0xC3, v),
    // DTR0 als Kurzadresse übernehmen (an eine Kurzadresse)
    setShortFromDtrAt:(a) => address_send((a << 1) | 1, 0x80, { twice: true }),
    // READ MEMORY LOCATION: Bank = DTR1, Offset = DTR0, DTR0 wird danach erhöht
    readMemory:     (a) => address_send((a << 1) | 1, 0xC5, { answer: true })
};

// Antwort vorhanden? Ein Framing Error heißt: mehrere Geräte haben geantwortet.
const hasAnswer = r => r && (r.result === 8 || r.result === 63);

async function setSearchAddress(addr) {
    const bytes = [(addr >> 16) & 0xFF, (addr >> 8) & 0xFF, addr & 0xFF];
    const cmds = [0xB1, 0xB3, 0xB5]; // SEARCHADDRH/M/L
    for (let i = 0; i < 3; i++) {
        if (address_searchCache[i] === bytes[i]) continue;
        await address_send(cmds[i], bytes[i]);
        address_searchCache[i] = bytes[i];
    }
}

// Binäre Suche nach der kleinsten Langadresse aller noch nicht zurückgezogenen Geräte
async function findLowest() {
    await setSearchAddress(0xFFFFFF);
    if (!hasAnswer(await DALI.compare())) return null;

    let low = 0, high = 0xFFFFFF;
    while (low < high) {
        const mid = Math.floor((low + high) / 2);
        await setSearchAddress(mid);
        if (hasAnswer(await DALI.compare())) high = mid;
        else low = mid + 1;
    }
    await setSearchAddress(low);
    return low;
}

// ── Suche ─────────────────────────────────────────────────────────────────

// Zeigt immer nur den aktuellen Schritt bzw. das Ergebnis unter dem Button an
function log(text) {
    console.log(text);
    document.getElementById("scanResult").textContent = text;
}

// Ergebnis der letzten Suche, Grundlage für "Infos auslesen"
let address_devices = [];
// Läuft gerade eine Aktion auf dem Bus?
let address_busy = false;
// Ist A63 frei, um EVGs ohne Kurzadresse temporär zu adressieren?
let address_a63Free = false;
const TEMP_ADDR = 63;

const ICON_EDIT = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
const ICON_LOCATE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2Z"/></svg>';
const ICON_DELETE ='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>';

// Spaltenindizes der Gerätetabelle
const COL = { LONG: 0, SHORT: 1, STATUS: 2, MANUFACTURER: 3, FIRMWARE: 4, ACTIONS: 5 };

function addDeviceRow(longAddr, shortAddr, note, level = null) {
    const row = document.querySelector("#deviceTable tbody").insertRow();
    for (let i = 0; i <= COL.ACTIONS; i++) row.insertCell();
    row.cells[COL.LONG].textContent = longAddr.toString(16).padStart(6, "0").toUpperCase();
    row.cells[COL.ACTIONS].className = "actions";
    if (note === "Kollision") {
        // Nicht über die Langadresse ansprechbar, daher keine Aktionen
        row.cells[COL.SHORT].textContent = "- (Kollision)";
        return;
    }
    const dev = { longAddr, shortAddr, row };
    address_devices.push(dev);
    updateDeviceRow(dev, note);
    setDeviceLevel(dev, level);
}

// Status-Spalte: "An (x%)" / "Aus (0%)", 255 = unbekannt (MASK)
function setDeviceLevel(dev, level) {
    const cell = dev.row.cells[COL.STATUS];
    if (level === null || level === undefined || level === 0xFF) {
        cell.textContent = "-";
        return;
    }
    const percent = arcToPercent(level); // logarithmische Kurve, aus index.js
    const text = percent >= 10 ? Math.round(percent) : percent;
    cell.textContent = (level === 0 ? "Aus" : "An") + " (" + text + "%)";
}

// QUERY ACTUAL LEVEL, liefert den Arc-Wert oder null
async function queryLevel(addr) {
    const r = await DALI.queryActualLevel(addr);
    return (r && r.result === 8) ? r.value : null;
}

// Kurzadresse und Aktions-Buttons einer Zeile neu aufbauen
function updateDeviceRow(dev, note) {
    const cells = dev.row.cells;
    cells[COL.SHORT].textContent = (dev.shortAddr === null ? "-" : "A" + dev.shortAddr) + (note ? " (" + note + ")" : "");

    const actions = cells[COL.ACTIONS];
    actions.innerHTML = "";
    const button = (icon, title, cls, fn, keepLocate = false) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "actionBtn " + cls;
        b.title = title;
        b.innerHTML = icon;
        b.disabled = address_busy; // Zeilen entstehen auch während einer laufenden Suche
        b.addEventListener("click", address_run(() => fn(dev), keepLocate));
        actions.appendChild(b);
    };
    button(ICON_LOCATE, "Blinken (lokalisieren)", "locate", toggleLocate, true);
    button(ICON_EDIT, "Adresse ändern", "edit", changeAddress);
    if (dev.shortAddr !== null)
        button(ICON_DELETE, "Adresse löschen", "delete", deleteAddress);
}

// ── Lokalisieren (Blinken) ────────────────────────────────────────────────

// Aktiver Blinkvorgang: { dev, addr, temp, active, done }
let address_locate = null;
const BLINK_INTERVAL = 500;

async function locateLoop(state) {
    let on = false;
    while (state.active) {
        on = !on;
        try {
            await (on ? DALI.recallMax(state.addr) : DALI.off(state.addr));
        } catch (e) {
            console.warn("Blinken:", e.message); // z.B. Verbindung kurz weg, weiter versuchen
        }
        await new Promise(r => setTimeout(r, BLINK_INTERVAL));
    }
}

async function startLocate(dev) {
    let addr = dev.shortAddr;
    let temp = false;
    if (addr === null) {
        if (!address_a63Free) throw new Error("A63 ist belegt - EVG ohne Kurzadresse kann nicht blinken");
        if (!(await assignTemp(dev.longAddr))) throw new Error("EVG konnte nicht temporär adressiert werden");
        addr = TEMP_ADDR;
        temp = true;
    }

    const state = { dev, addr, temp, active: true };
    state.done = locateLoop(state);
    address_locate = state;
    dev.row.classList.add("locating");
    log("Lokalisiere " + (temp ? "EVG ohne Kurzadresse (temporär A63)" : "A" + addr) + "...");
}

// Blinken beenden: Leuchte aus, temporäre Adresse wieder entfernen
async function stopLocate() {
    const state = address_locate;
    if (!state) return;
    state.active = false;
    await state.done; // laufenden Befehl abwarten, sonst überschneiden sich die Antworten
    address_locate = null;
    state.dev.row.classList.remove("locating");
    try {
        await DALI.off(state.addr);
        setDeviceLevel(state.dev, 0);
    } finally {
        if (state.temp) await removeTemp();
    }
    log("Lokalisieren beendet.");
}

// Klick auf dasselbe EVG beendet, Klick auf ein anderes wechselt
async function toggleLocate(dev) {
    const same = address_locate && address_locate.dev === dev;
    await stopLocate();
    if (!same) await startLocate(dev);
}

// ── Adresse ändern / löschen ──────────────────────────────────────────────

// Kurzadresse über die Langadresse programmieren. value: (a << 1) | 1 oder 0xFF zum Löschen.
// Ablauf: INITIALISE, SEARCH = Langadresse-1, COMPARE, WITHDRAW, SEARCH = Langadresse, PROGRAM
async function programViaLongAddress(longAddr, value) {
    address_searchCache = [null, null, null];
    await DALI.initialise(0x00); // alle, das Gerät hat evtl. schon eine Kurzadresse
    try {
        if (longAddr > 0) {
            await setSearchAddress(longAddr - 1);
            await DALI.compare();
            await DALI.withdraw();
        }
        await setSearchAddress(longAddr);
        if (!hasAnswer(await DALI.compare()))
            throw new Error("Gerät " + longAddr.toString(16).toUpperCase() + " antwortet nicht");

        await DALI.programShort(value);

        // Kontrolle: das ausgewählte Gerät meldet seine Kurzadresse
        const q = await DALI.queryShort();
        if (!q || q.result !== 8) throw new Error("Keine Antwort auf QUERY SHORT ADDRESS");
        if (q.value !== value) throw new Error("Adresse wurde nicht übernommen");
    } finally {
        await DALI.terminate().catch(() => {});
    }
}

async function changeAddress(dev) {
    const input = prompt("Neue Kurzadresse (0-63):", dev.shortAddr !== null ? dev.shortAddr : "");
    if (input === null || input.trim() === "") return;
    const addr = Number(input);
    if (!Number.isInteger(addr) || addr < 0 || addr > 63) {
        alert("Ungültige Adresse: " + input);
        return;
    }
    if (addr === dev.shortAddr) return;

    log("Prüfe ob A" + addr + " frei ist...");
    if (hasAnswer(await DALI.queryPresent(addr)) &&
        !confirm("A" + addr + " ist bereits belegt. Trotzdem setzen?\nDann sind zwei Geräte auf derselben Adresse.")) {
        log("Abgebrochen.");
        return;
    }

    log("Setze A" + addr + "...");
    await programViaLongAddress(dev.longAddr, (addr << 1) | 1);
    dev.shortAddr = addr;
    if (addr === TEMP_ADDR) address_a63Free = false;
    updateDeviceRow(dev);
    log("A" + addr + " gesetzt.");
}

async function deleteAddress(dev) {
    if (!confirm("Kurzadresse A" + dev.shortAddr + " löschen?")) return;
    log("Lösche A" + dev.shortAddr + "...");
    await programViaLongAddress(dev.longAddr, 0xFF);
    dev.shortAddr = null;
    updateDeviceRow(dev);
    log("Adresse gelöscht.");
}

// ── Hersteller aus GTIN ───────────────────────────────────────────────────

// GS1-Firmenpräfixe bekannter Hersteller (vereinfacht, längster Treffer gewinnt)
const MANUFACTURERS = {
    "4008321": "OSRAM",
    "4052899": "OSRAM / LEDVANCE",
    "4062172": "OSRAM",
    "9008709": "Tridonic",
    "9010342": "Lunatone",
    "8710163": "Philips / Signify",
    "8718291": "Philips / Signify",
    "8718696": "Philips / Signify",
    "8719514": "Philips / Signify",
    "8720169": "Philips / Signify"
};

// Fallback: GS1-Länderpräfix (sagt nur, wo die Nummer vergeben wurde)
const GS1_COUNTRIES = [
    [400, 440, "DE"], [900, 919, "AT"], [870, 879, "NL"], [760, 769, "CH"],
    [800, 839, "IT"], [300, 379, "FR"], [500, 509, "UK"], [540, 549, "BE/LU"],
    [570, 579, "DK"], [640, 649, "FI"], [730, 739, "SE"], [590, 590, "PL"],
    [471, 471, "TW"], [690, 699, "CN"], [880, 880, "KR"], [450, 459, "JP"], [490, 499, "JP"]
];

function manufacturerFromGtin(gtin) {
    for (const [prefix, name] of Object.entries(MANUFACTURERS))
        if (gtin.startsWith(prefix)) return name;
    const p = parseInt(gtin.substring(0, 3));
    const c = GS1_COUNTRIES.find(([from, to]) => p >= from && p <= to);
    return c ? "unbekannt (" + c[2] + ")" : "unbekannt";
}

// ── Infos auslesen ────────────────────────────────────────────────────────

// Liest Speicherbank 0 ab 0x03: GTIN (6 Byte) + Firmware major/minor
async function readBank0Info(shortAddr) {
    await DALI.dtr1(0x00);
    await DALI.dtr0(0x03);
    const bytes = [];
    for (let i = 0; i < 8; i++) {
        const r = await DALI.readMemory(shortAddr);
        if (!r || r.result !== 8) return null;
        bytes.push(r.value);
    }
    let gtinNum = 0;
    for (let i = 0; i < 6; i++) gtinNum = gtinNum * 256 + bytes[i]; // 48 Bit passen in Number
    return {
        gtin: gtinNum.toString().padStart(13, "0"),
        firmware: bytes[6] + "." + bytes[7]
    };
}

// EVG ohne Kurzadresse temporär auf A63 setzen
async function assignTemp(longAddr) {
    address_searchCache = [null, null, null];
    await DALI.initialise(0xFF); // nur Geräte ohne Kurzadresse
    try {
        await setSearchAddress(longAddr);
        if (!hasAnswer(await DALI.compare())) return false;
        const v = (TEMP_ADDR << 1) | 1;
        await DALI.programShort(v);
        return hasAnswer(await DALI.verifyShort(v));
    } finally {
        await DALI.terminate().catch(() => {});
    }
}

// Temporäre Adresse wieder entfernen
async function removeTemp() {
    await DALI.dtr0(0xFF);
    await DALI.setShortFromDtrAt(TEMP_ADDR);
}

async function runInfo() {
    if (address_devices.length === 0) {
        log("Keine Geräte - bitte zuerst suchen.");
        return;
    }

    let ok = 0;
    for (let i = 0; i < address_devices.length; i++) {
        const dev = address_devices[i];
        const cells = dev.row.cells;
        const name = dev.longAddr.toString(16).padStart(6, "0").toUpperCase();
        log("Lese Gerät " + (i + 1) + "/" + address_devices.length + "...");

        let addr = dev.shortAddr;
        let temp = false;
        if (addr === null) {
            if (!address_a63Free) {
                cells[COL.MANUFACTURER].textContent = "A63 belegt";
                continue;
            }
            if (!(await assignTemp(dev.longAddr))) {
                cells[COL.MANUFACTURER].textContent = "nicht adressierbar";
                continue;
            }
            addr = TEMP_ADDR;
            temp = true;
        }

        try {
            const info = await readBank0Info(addr);
            if (!info) {
                cells[COL.MANUFACTURER].textContent = "keine Antwort";
                continue;
            }
            const manufacturer = manufacturerFromGtin(info.gtin);
            console.log("EVG " + name + " (A" + addr + (temp ? " temporär" : "") + "): GTIN " + info.gtin +
                        ", Hersteller " + manufacturer + ", Firmware " + info.firmware);
            cells[COL.MANUFACTURER].textContent = manufacturer;
            cells[COL.MANUFACTURER].title = "GTIN " + info.gtin;
            cells[COL.FIRMWARE].textContent = info.firmware;
            ok++;
        } finally {
            if (temp) await removeTemp();
        }
    }
    log("Fertig, Infos von " + ok + " Gerät(en) gelesen.");
}

async function runScan() {
    const onlyUnaddressed = document.getElementById("optOnlyUnaddressed").checked;
    const newRandom       = document.getElementById("optNewRandom").checked;
    const deleteShort     = document.getElementById("optDeleteShort").checked;
    const autoAssign      = document.getElementById("optAutoAssign").checked;
    address_line = parseInt(document.getElementById("optLine").value) || 0;

    if (deleteShort && !confirm("Alle Kurzadressen auf Linie " + address_line + " werden gelöscht. Fortfahren?"))
        return;

    document.querySelector("#deviceTable tbody").innerHTML = "";
    address_devices = [];
    address_a63Free = false;
    log("");
    address_searchCache = [null, null, null];

    // Belegte Kurzadressen merken, damit automatische Vergabe nichts doppelt vergibt
    const used = new Set();

    if (deleteShort) {
        log("Lösche alle Kurzadressen...");
        await DALI.dtr0(0xFF);
        await DALI.setShortFromDtr();
    } else if (autoAssign) {
        log("Ermittle belegte Kurzadressen...");
        for (let a = 0; a < 64; a++) {
            if (hasAnswer(await DALI.queryPresent(a))) used.add(a);
        }
        log("Belegt: " + ([...used].map(a => "A" + a).join(", ") || "keine"));
    } else if (hasAnswer(await DALI.queryPresent(TEMP_ADDR))) {
        // Nur A63 prüfen, wird für "Infos auslesen" als temporäre Adresse gebraucht
        used.add(TEMP_ADDR);
    }

    // Nach dem Löschen sind ohnehin alle ohne Kurzadresse
    const initParam = (onlyUnaddressed && !deleteShort) ? 0xFF : 0x00;
    log("Suche nach Geräten...");
    await DALI.initialise(initParam);

    if (newRandom) {
        await DALI.randomise();
        await new Promise(r => setTimeout(r, 100)); // Gerät braucht bis zu 100 ms
    }

    let count = 0;
    try {
        while (true) {
            const longAddr = await findLowest();
            if (longAddr === null) break;

            const q = await DALI.queryShort();
            if (q && q.result === 63) {
                // Zwei Geräte mit identischer Langadresse: nicht trennbar ohne RANDOMISE
                log("Kollision bei " + longAddr.toString(16).toUpperCase() + " - bitte mit 'Langadresse neu generieren' wiederholen");
                addDeviceRow(longAddr, null, "Kollision");
                await DALI.withdraw();
                continue;
            }

            let shortAddr = (q && q.result === 8 && q.value !== 0xFF) ? (q.value >> 1) & 0x3F : null;
            let note = "";

            if (autoAssign && shortAddr === null) {
                let free = 0;
                while (free < 64 && used.has(free)) free++;
                if (free < 64) {
                    const v = (free << 1) | 1;
                    await DALI.programShort(v);
                    if (hasAnswer(await DALI.verifyShort(v))) {
                        shortAddr = free;
                        used.add(free);
                        note = "neu";
                    } else {
                        note = "Vergabe fehlgeschlagen";
                    }
                } else {
                    note = "keine freie Adresse";
                }
            }

            // Status auslesen. Ohne Kurzadresse kurz A63 vergeben: das Gerät ist gerade
            // über die Suchadresse ausgewählt, PROGRAM SHORT ADDRESS wirkt nur auf es.
            let level = null;
            if (shortAddr !== null) {
                level = await queryLevel(shortAddr);
            } else if (!used.has(TEMP_ADDR)) {
                await DALI.programShort((TEMP_ADDR << 1) | 1);
                try {
                    level = await queryLevel(TEMP_ADDR);
                } finally {
                    await DALI.programShort(0xFF);
                }
            }

            addDeviceRow(longAddr, shortAddr, note, level);
            count++;
            await DALI.withdraw();
        }
    } finally {
        await DALI.terminate().catch(() => {});
    }
    address_a63Free = !used.has(TEMP_ADDR) && !address_devices.some(d => d.shortAddr === TEMP_ADDR);
    log("Fertig, " + count + " Gerät(e) gefunden.");
}

// Alle Buttons sperren, solange eine Aktion auf dem Bus läuft
function address_setBusy(busy) {
    address_busy = busy;
    document.querySelectorAll(".dali-address button").forEach(b => b.disabled = busy);
    if (!busy)
        document.getElementById("infoButton").disabled = address_devices.length === 0;
    document.getElementById("locateStopButton").hidden = !address_locate;
}

// keepLocate: Blinken nicht vorher beenden (nur für die Blink-Aktion selbst)
function address_run(fn, keepLocate = false) {
    return async () => {
        address_setBusy(true);
        try {
            // Jede andere Aktion braucht den Bus exklusiv
            if (!keepLocate) await stopLocate();
            await fn();
        } catch (e) {
            log("Fehler: " + e.message);
        } finally {
            address_setBusy(false);
        }
    };
}

function address_init() {
    const onlyUnaddressed = document.getElementById("optOnlyUnaddressed");
    const deleteShort = document.getElementById("optDeleteShort");

    // "Nur ohne Kurzadresse" ist sinnlos, wenn vorher alle gelöscht werden
    deleteShort.addEventListener("change", () => {
        onlyUnaddressed.disabled = deleteShort.checked;
    });

    document.getElementById("scanButton").addEventListener("click", address_run(runScan));
    document.getElementById("infoButton").addEventListener("click", address_run(runInfo));
    // stopLocate läuft bereits in address_run
    document.getElementById("locateStopButton").addEventListener("click", address_run(async () => {}));

    address_connectWebSocket();
}

if (window.location.pathname == "/dali-addr")
    address_init();
