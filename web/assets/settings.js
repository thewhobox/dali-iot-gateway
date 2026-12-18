// Dali Einstellungen
//
// Nutzt aus address.js: address_connectWebSocket(), address_send(), address_line, hasAnswer()
// und aus index.js: arcToPercent(). Alle Dali-Skripte werden global eingebunden,
// settings.js wird nach address.js geladen.

// ── Ziel ──────────────────────────────────────────────────────────────────

// Adressbyte für Befehle (Bit0 = 1) und für Direktwerte/DAPC (Bit0 = 0)
function settings_target() {
    const type = document.getElementById("targetType").value;
    if (type === "group") {
        const g = parseInt(document.getElementById("targetGroup").value);
        return { type, cmd: 0x81 | (g << 1), dapc: 0x80 | (g << 1) };
    }
    if (type === "single") {
        const a = parseInt(document.getElementById("targetAddr").value);
        return { type, cmd: (a << 1) | 1, dapc: a << 1 };
    }
    return { type: "bc", cmd: 0xFF, dapc: 0xFE };
}

// Befehl an das aktuelle Ziel
const cmd = (c, opts) => address_send(settings_target().cmd, c, opts);

// ── DALI Befehle (IEC 62386-102 / -209) ───────────────────────────────────

const SDALI = {
    dtr0:   v => address_send(0xA3, v),
    dtr1:   v => address_send(0xC3, v),
    dtr2:   v => address_send(0xC5, v),
    enableDT: t => address_send(0xC1, t),

    // Konfigurationsbefehle müssen zweimal gesendet werden
    config: c => cmd(c, { twice: true }),
    query: async c => {
        const r = await cmd(c, { answer: true });
        return (r && r.result === 8) ? r.value : null;
    }
};

const CMD = {
    OFF: 0x00, RECALL_MAX: 0x05, RECALL_MIN: 0x06, GOTO_LAST_ACTIVE: 0x0A, GOTO_SCENE: 0x10,
    SET_MAX: 0x2A, SET_MIN: 0x2B, SET_SYSFAIL: 0x2C, SET_POWERON: 0x2D,
    SET_FADE_TIME: 0x2E, SET_FADE_RATE: 0x2F,
    SET_SCENE: 0x40, REMOVE_SCENE: 0x50, ADD_GROUP: 0x60, REMOVE_GROUP: 0x70,
    QUERY_CONTENT_DTR0: 0x98, QUERY_DEVICE_TYPE: 0x99,
    QUERY_MAX: 0xA1, QUERY_MIN: 0xA2, QUERY_POWERON: 0xA3, QUERY_SYSFAIL: 0xA4,
    QUERY_FADE: 0xA5, QUERY_NEXT_DEVICE_TYPE: 0xA7, QUERY_SCENE: 0xB0,
    QUERY_GROUPS_0_7: 0xC0, QUERY_GROUPS_8_15: 0xC1
};

// DT8 (Farbe), nach ENABLE DEVICE TYPE 8
const DT8 = {
    SET_TEMP_X: 0xE0, SET_TEMP_Y: 0xE1, ACTIVATE: 0xE2, SET_TEMP_TC: 0xE7, SET_TEMP_RGB: 0xEB,
    STORE_TC_LIMIT: 0xF2, QUERY_FEATURES: 0xF9, QUERY_COLOUR_VALUE: 0xFA
};

// Antwort von QUERY COLOUR TYPE FEATURES auswerten
function parseColourFeatures(f) {
    return {
        xy:  (f & 0x01) !== 0,
        tc:  (f & 0x02) !== 0,
        rgb: ((f >> 5) & 0x07) >= 3 // mindestens 3 RGBWAF-Kanäle
    };
}

async function queryColourFeatures() {
    await SDALI.enableDT(8);
    const f = await SDALI.query(DT8.QUERY_FEATURES);
    return f === null ? null : parseColourFeatures(f);
}

// Selektoren für QUERY COLOUR VALUE (DTR0) bzw. STORE COLOUR TEMPERATURE LIMIT (DTR2)
// HINWEIS: aus dem Gedächtnis nach IEC 62386-209, bitte gegen die Norm prüfen.
const TC_LIMITS = [
    { key: "tcCoolest",     label: "Tc Coolest",  query: 128, store: 0 },
    { key: "tcWarmest",     label: "Tc Warmest",  query: 130, store: 1 },
    { key: "tcPhysCoolest", label: "LED Coolest", query: 129, store: 2 },
    { key: "tcPhysWarmest", label: "LED Warmest", query: 131, store: 3 }
];
const COLOUR_REPORT_TC = 226; // Farbe der letzten QUERY POWER ON / SYSTEM FAILURE LEVEL

async function dt8Command(c, opts) {
    await SDALI.enableDT(8);
    return cmd(c, opts);
}

// 16-Bit-Farbwert: Antwort = MSB, LSB steht danach in DTR0
async function queryColourValue(selector) {
    await SDALI.dtr0(selector);
    const msb = await dt8Command(DT8.QUERY_COLOUR_VALUE, { answer: true });
    if (!msb || msb.result !== 8) return null;
    const lsb = await SDALI.query(CMD.QUERY_CONTENT_DTR0);
    if (lsb === null) return null;
    const v = (msb.value << 8) | lsb;
    return v === 0xFFFF ? null : v; // MASK
}

// Temporäre Farbtemperatur setzen (noch ohne ACTIVATE), kelvin = null: MASK (0xFFFF)
async function setTempTc(kelvin) {
    const mirek = kelvin === null ? 0xFFFF : Math.round(1000000 / kelvin);
    await SDALI.dtr0(mirek & 0xFF);
    await SDALI.dtr1((mirek >> 8) & 0xFF);
    await dt8Command(DT8.SET_TEMP_TC);
}

// ── Umrechnungen ──────────────────────────────────────────────────────────

// Umkehrung von arcToPercent (logarithmische DALI-Kurve)
function percentToArc(p) {
    if (p <= 0) return 0;
    if (p >= 100) return 254;
    const arc = Math.round(1 + (Math.log10(p) + 1) * 253 / 3);
    return Math.min(254, Math.max(1, arc));
}

const mirekToKelvin = m => Math.round(1000000 / m);

// sRGB (0..255) -> CIE xy als 16-Bit-Werte (0..65534, 0xFFFF wäre MASK),
// wie ColorHelper::rgbToXY in OFM-Dali. Schwarz hat keine Farbort: null.
function rgbToXY(r8, g8, b8) {
    const lin = v => { v /= 255; return v > 0.04045 ? Math.pow((v + 0.055) / 1.055, 2.4) : v / 12.92; };
    const r = lin(r8), g = lin(g8), b = lin(b8);
    const X = r * 0.4124 + g * 0.3576 + b * 0.1805;
    const Y = r * 0.2126 + g * 0.7152 + b * 0.0722;
    const Z = r * 0.0193 + g * 0.1192 + b * 0.9505;
    const sum = X + Y + Z;
    if (sum <= 0) return null;
    const to16 = c => Math.max(0, Math.min(65534, Math.round(c * 65534)));
    return { x: to16(X / sum), y: to16(Y / sum) };
}

// DT8 RGB-Dimlevel: 255 ist MASK (Kanal bleibt unverändert), daher auf 254 begrenzen
const rgbLevel = v => Math.min(254, v);

// Fade Time: 0 = keine, sonst 0,5 * sqrt(2^n) s; Fade Rate: 506 / sqrt(2^n) Schritte/s
const fadeTimeLabel = n => n === 0 ? "0 (kein Fade)" : (0.5 * Math.sqrt(Math.pow(2, n))).toFixed(1) + " s";
const fadeRateLabel = n => (506 / Math.sqrt(Math.pow(2, n))).toFixed(1) + " Schritte/s";

// ── Tabelle ───────────────────────────────────────────────────────────────

// Ergebnis des letzten Auslesens (nur Einzel-EVG): { types, tc, rgb }
let settings_dev = null;

const LEVELS = [
    { key: "min",     label: "MIN Level",         query: CMD.QUERY_MIN,     set: CMD.SET_MIN },
    { key: "max",     label: "MAX Level",         query: CMD.QUERY_MAX,     set: CMD.SET_MAX },
    { key: "powerOn", label: "Power On Level",    query: CMD.QUERY_POWERON, set: CMD.SET_POWERON, mask: true },
    { key: "sysFail", label: "System Fail Level", query: CMD.QUERY_SYSFAIL, set: CMD.SET_SYSFAIL, mask: true }
];

const MASK = 0xFF;

const ICON_SEND = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4Z"/></svg>';

const el = id => document.getElementById(id);

const PCT_HINT = "Nur Werte zwischen 0 und 100 erlaubt";

function percentInput(id) {
    return '<input type="number" class="pct" id="' + id + '" min="0" max="100" step="any"> %' +
           '<span class="pctHint" id="' + id + '_hint" hidden>' + PCT_HINT + '</span>';
}

// Leer ist erlaubt (Zeile wird bei "Schreiben" übersprungen), gesperrte Felder werden nicht geprüft
function percentValid(input) {
    if (input.disabled) return true;
    if (input.validity.badInput) return false; // z. B. "abc" oder "1,2,3": value ist dann ""
    const v = input.value.trim();
    if (v === "") return true;
    const p = Number(v);
    return p >= 0 && p <= 100;
}

// Hinweis rechts neben dem Feld ein-/ausblenden
function checkPercent(input) {
    const ok = percentValid(input);
    input.classList.toggle("invalid", !ok);
    const hint = el(input.id + "_hint");
    if (hint) hint.hidden = ok;
    return ok;
}

// "aktiv"-Checkbox vor Power On / System Fail Level und Colour: nicht aktiv = Feld gesperrt, MASK senden
const activeBox = id => '<label class="mask"><input type="checkbox" id="' + id + '_on" checked> aktiv</label> ';

// def: Vorgabewert beim Aktivieren, wenn vorher nichts eingetragen war
function setActive(id, active, def = "") {
    const box = el(id + "_on");
    const val = el(id);
    if (!active && !val.disabled) {
        val.dataset.prev = val.value;
        val.value = "";
    } else if (active && val.disabled && val.value === "") {
        val.value = val.dataset.prev || def;
    }
    box.checked = active;
    val.disabled = !active;
    val.placeholder = active ? "" : "MASK";
    if (val.classList.contains("pct")) checkPercent(val);
}

const setLevelActive = (key, active) => setActive("val_" + key, active, 100);

function addActiveListener(id, def) {
    const box = el(id + "_on");
    box.addEventListener("change", () => setActive(id, box.checked, def));
}

// Alle Zeilen der aktuellen Tabelle mit ihrer Sendefunktion, für "Schreiben"
let settings_rows = [];

function addRow(label, valueHtml, sendFn, cls = "") {
    settings_rows.push({ label, send: sendFn });
    const row = document.querySelector("#settingsTable tbody").insertRow();
    if (cls) row.className = cls;
    row.insertCell().textContent = label;
    row.insertCell().innerHTML = valueHtml;
    const actions = row.insertCell();
    actions.className = "actions";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sendBtn";
    b.title = "Senden";
    b.innerHTML = ICON_SEND;
    b.disabled = settings_busy;
    b.addEventListener("click", settings_run(sendFn));
    actions.appendChild(b);
}

function renderTable() {
    const tbody = document.querySelector("#settingsTable tbody");
    tbody.innerHTML = "";
    settings_rows = [];
    const single = settings_target().type === "single";

    // Gruppen nur bei Einzel-EVG, als eine Zeile
    if (single) {
        // 2 Zeilen à 8 Gruppen, als Tabelle damit die Checkboxen übereinander stehen
        let html = '<table class="groups">';
        for (let r = 0; r < 2; r++) {
            html += "<tr>";
            for (let g = r * 8; g < r * 8 + 8; g++)
                html += '<td><label><input type="checkbox" id="grp' + g + '">' + g + '</label></td>';
            html += "</tr>";
        }
        addRow("Gruppen", html + "</table>", sendGroups);
    }

    for (const p of LEVELS) {
        addRow(p.label, (p.mask ? activeBox("val_" + p.key) : "") + percentInput("val_" + p.key), () => sendLevel(p));
        if (p.mask) addActiveListener("val_" + p.key, 100);
    }

    let opts = "";
    for (let n = 0; n <= 15; n++) opts += '<option value="' + n + '">' + fadeTimeLabel(n) + "</option>";
    addRow("Fade Time", '<select id="val_fadeTime">' + opts + "</select>",
           async () => { await SDALI.dtr0(parseInt(el("val_fadeTime").value)); await SDALI.config(CMD.SET_FADE_TIME); });

    opts = "";
    for (let n = 1; n <= 15; n++) opts += '<option value="' + n + '">' + fadeRateLabel(n) + "</option>";
    addRow("Fade Rate", '<select id="val_fadeRate">' + opts + "</select>",
           async () => { await SDALI.dtr0(parseInt(el("val_fadeRate").value)); await SDALI.config(CMD.SET_FADE_RATE); });

    for (let s = 0; s < 16; s++) {
        addRow("Szene " + s,
               '<label class="mask"><input type="checkbox" id="scn' + s + '_on"> aktiv</label> ' + percentInput("scn" + s),
               () => sendScene(s), "scene");
        setActive("scn" + s, false);
        addActiveListener("scn" + s, 100);
    }

    // Farbtemperatur nur bei Einzel-EVG mit DT8 Tc (erst nach dem Auslesen bekannt)
    if (single && settings_dev && settings_dev.tc) {
        for (const [key, id, label] of [["powerOn", "val_powerOnTc", "Power On Colour"],
                                        ["sysFail", "val_sysFailTc", "System Fail Colour"]]) {
            addRow(label, activeBox(id) + '<input type="number" class="kelvin" id="' + id + '"> K',
                   () => sendLevelColour(key, id));
            addActiveListener(id);
        }
        for (const l of TC_LIMITS)
            addRow(l.label, '<input type="number" class="kelvin" id="val_' + l.key + '"> K', () => sendTcLimit(l));
    }

    el("ctrlTcRow").hidden = !(single && settings_dev && settings_dev.tc);
    // Farbe per Color-Picker: gesendet wird per XY oder RGB, je nach EVG
    el("ctrlRgbRow").hidden = !(single && settings_dev && (settings_dev.xy || settings_dev.rgb));
}

// ── Werte lesen aus den Eingaben ──────────────────────────────────────────

// Leeres Feld: beim Einzelsenden ein Fehler, bei "Schreiben" wird die Zeile übersprungen
class EmptyValueError extends Error {}

function readPercent(id, name) {
    const input = el(id);
    if (!checkPercent(input)) throw new Error(name + ": " + PCT_HINT);
    const v = input.value.trim();
    if (v === "") throw new EmptyValueError(name + ": kein Wert eingetragen");
    return Number(v);
}

// Arc-Wert eines Levels, MASK (0xFF) wenn "aktiv" nicht gesetzt ist
function readLevelArc(p, name) {
    if (p.mask && !el("val_" + p.key + "_on").checked) return MASK;
    return percentToArc(readPercent("val_" + p.key, name));
}

function readKelvin(id, name) {
    if (el(id).value.trim() === "") throw new EmptyValueError(name + ": kein Wert eingetragen");
    const k = Number(el(id).value);
    if (!(k >= 1000 && k <= 20000)) throw new Error(name + ": Wert muss zwischen 1000 und 20000 K liegen");
    return k;
}

function setPercent(id, arc) {
    const input = el(id);
    if (arc === null || arc === 0xFF) {
        input.value = "";
        input.placeholder = "MASK";
    } else {
        input.value = arcToPercent(arc);
    }
    checkPercent(input);
}

// ── Senden ────────────────────────────────────────────────────────────────

async function sendLevel(p) {
    const arc = readLevelArc(p, p.label);
    await SDALI.dtr0(arc);
    await SDALI.config(p.set);
    settings_log(p.label + " gesendet (" + (arc === MASK ? "MASK" : "Arc " + arc) + ").");
}

async function sendScene(s) {
    if (el("scn" + s + "_on").checked) {
        const arc = percentToArc(readPercent("scn" + s, "Szene " + s));
        await SDALI.dtr0(arc);
        await SDALI.config(CMD.SET_SCENE + s);
    } else {
        await SDALI.config(CMD.REMOVE_SCENE + s);
    }
    settings_log("Szene " + s + " gesendet.");
}

async function sendGroups() {
    for (let g = 0; g < 16; g++)
        await SDALI.config((el("grp" + g).checked ? CMD.ADD_GROUP : CMD.REMOVE_GROUP) + g);
    settings_log("Gruppen gesendet.");
}

// DT8 speichert die temporäre Farbe zusammen mit SET POWER ON / SYSTEM FAILURE LEVEL
async function sendLevelColour(key, inputId) {
    const p = LEVELS.find(l => l.key === key);
    const k = el(inputId + "_on").checked ? readKelvin(inputId, p.label + " Colour") : null; // null = MASK
    const arc = readLevelArc(p, p.label + " (wird mitgesendet)");
    await setTempTc(k);
    await SDALI.dtr0(arc);
    await SDALI.config(p.set);
    settings_log(p.label + " mit " + (k === null ? "MASK" : k + " K") + " gesendet.");
}

async function sendTcLimit(l) {
    const mirek = Math.round(1000000 / readKelvin("val_" + l.key, l.label));
    await SDALI.dtr0(mirek & 0xFF);
    await SDALI.dtr1((mirek >> 8) & 0xFF);
    await SDALI.dtr2(l.store);
    await SDALI.enableDT(8);
    await SDALI.config(DT8.STORE_TC_LIMIT);
    settings_log(l.label + " gesendet.");
}

async function sendControl(what) {
    const t = settings_target();
    switch (what) {
        case "on":  await cmd(CMD.GOTO_LAST_ACTIVE); break;  // DALI-2
        case "off": await cmd(CMD.OFF); break;
        case "min": await cmd(CMD.RECALL_MIN); break;
        case "max": await cmd(CMD.RECALL_MAX); break;
        case "percent":
            await address_send(t.dapc, percentToArc(readPercent("ctrlPercent", "Prozent")));
            break;
        case "scene":
            await cmd(CMD.GOTO_SCENE + parseInt(el("ctrlScene").value));
            break;
        case "tc":
            await setTempTc(readKelvin("ctrlTc", "Farbtemperatur"));
            await dt8Command(DT8.ACTIVATE);
            break;
        case "rgb":
            await sendRgb(el("ctrlRgb").value);
            return; // sendRgb loggt selbst
    }
    settings_log("Gesendet.");
}

// Farbe aus dem Color-Picker (#rrggbb) senden. Vorher die Fähigkeiten des EVGs abfragen:
// XY bevorzugt, sonst RGBWAF.
async function sendRgb(hex) {
    const r = parseInt(hex.substr(1, 2), 16);
    const g = parseInt(hex.substr(3, 2), 16);
    const b = parseInt(hex.substr(5, 2), 16);

    const f = await queryColourFeatures();
    if (f === null) throw new Error("EVG antwortet nicht auf QUERY COLOUR TYPE FEATURES");

    if (f.xy) {
        const xy = rgbToXY(r, g, b);
        if (xy === null) throw new Error("Schwarz hat keinen Farbort und kann per XY nicht gesendet werden");
        await SDALI.dtr0(xy.x & 0xFF);
        await SDALI.dtr1((xy.x >> 8) & 0xFF);
        await dt8Command(DT8.SET_TEMP_X);
        await SDALI.dtr0(xy.y & 0xFF);
        await SDALI.dtr1((xy.y >> 8) & 0xFF);
        await dt8Command(DT8.SET_TEMP_Y);
        await dt8Command(DT8.ACTIVATE);
        settings_log("Farbe per XY gesendet (x=" + (xy.x / 65534).toFixed(4) + ", y=" + (xy.y / 65534).toFixed(4) + ").");
    } else if (f.rgb) {
        const [lr, lg, lb] = [rgbLevel(r), rgbLevel(g), rgbLevel(b)];
        await SDALI.dtr0(lr);
        await SDALI.dtr1(lg);
        await SDALI.dtr2(lb);
        await dt8Command(DT8.SET_TEMP_RGB);
        await dt8Command(DT8.ACTIVATE);
        settings_log("Farbe per RGB gesendet (" + lr + "/" + lg + "/" + lb + ").");
    } else {
        throw new Error("EVG unterstützt weder XY noch RGB");
    }
}

// ── Schreiben (alle Zeilen der Tabelle) ───────────────────────────────────

// Schreibt alle angezeigten Einstellungen. Die Tabelle enthält die speziellen
// Einstellungen (Gruppen, Farbe) ohnehin nur bei Einzel-EVGs.
async function writeAll() {
    const t = settings_target();
    const name = t.type === "bc" ? "alle EVGs (Broadcast)"
               : t.type === "group" ? "Gruppe G" + el("targetGroup").value
               : "A" + el("targetAddr").value;
    if (!confirm("Alle angezeigten Einstellungen an " + name + " schreiben?"))
        return;

    const skipped = [];
    for (let i = 0; i < settings_rows.length; i++) {
        const row = settings_rows[i];
        settings_log("Schreibe " + row.label + " (" + (i + 1) + "/" + settings_rows.length + ")...");
        try {
            await row.send();
        } catch (e) {
            if (!(e instanceof EmptyValueError)) throw e; // Busfehler: abbrechen
            skipped.push(row.label);
        }
    }
    settings_log("Geschrieben." + (skipped.length ? " Ohne Wert übersprungen: " + skipped.join(", ") : ""));
}

// ── Auslesen (nur Einzel-EVG) ─────────────────────────────────────────────

async function readDeviceTypes() {
    const first = await SDALI.query(CMD.QUERY_DEVICE_TYPE);
    if (first === null) throw new Error("EVG antwortet nicht");
    if (first !== 0xFF) return [first];
    // 255 = mehrere Gerätetypen, nacheinander abfragen bis 254
    const types = [];
    for (let i = 0; i < 16; i++) {
        const t = await SDALI.query(CMD.QUERY_NEXT_DEVICE_TYPE);
        if (t === null || t === 254) break;
        types.push(t);
    }
    return types;
}

async function readAll() {
    settings_log("Lese Gerätetyp...");
    const types = await readDeviceTypes();
    let dev = { types, xy: false, tc: false, rgb: false };

    if (types.includes(8)) {
        const f = await queryColourFeatures();
        if (f !== null) dev = { types, ...f };
    }

    // Tabelle passend zum Gerätetyp neu aufbauen, dann füllen
    settings_dev = dev;
    renderTable();

    settings_log("Lese Gruppen...");
    const g0 = await SDALI.query(CMD.QUERY_GROUPS_0_7);
    const g1 = await SDALI.query(CMD.QUERY_GROUPS_8_15);
    const groups = (g0 || 0) | ((g1 || 0) << 8);
    for (let g = 0; g < 16; g++) el("grp" + g).checked = (groups >> g) & 1;

    settings_log("Lese Parameter...");
    for (const p of LEVELS) {
        const arc = await SDALI.query(p.query);
        if (p.mask) {
            setLevelActive(p.key, arc !== MASK);
            if (arc !== MASK) el("val_" + p.key).value = arc === null ? "" : arcToPercent(arc);
            checkPercent(el("val_" + p.key));
        } else {
            setPercent("val_" + p.key, arc);
        }
    }

    const fade = await SDALI.query(CMD.QUERY_FADE);
    if (fade !== null) {
        el("val_fadeTime").value = (fade >> 4) & 0x0F;
        el("val_fadeRate").value = Math.max(1, fade & 0x0F);
    }

    settings_log("Lese Szenen...");
    for (let s = 0; s < 16; s++) {
        const arc = await SDALI.query(CMD.QUERY_SCENE + s);
        const on = arc !== null && arc !== 0xFF;
        setActive("scn" + s, on);
        if (on) setPercent("scn" + s, arc);
    }

    if (dev.tc) {
        settings_log("Lese Farbtemperatur...");
        for (const l of TC_LIMITS) {
            const m = await queryColourValue(l.query);
            el("val_" + l.key).value = m ? mirekToKelvin(m) : "";
        }
        // Nach QUERY POWER ON / SYSTEM FAILURE LEVEL enthält "report colour" die zugehörige Farbe
        for (const [key, input] of [["powerOn", "val_powerOnTc"], ["sysFail", "val_sysFailTc"]]) {
            await SDALI.query(LEVELS.find(l => l.key === key).query);
            const m = await queryColourValue(COLOUR_REPORT_TC); // null = MASK (oder keine Antwort)
            setActive(input, !!m);
            if (m) el(input).value = mirekToKelvin(m);
        }
    }

    const typeNames = { 0: "Leuchtstofflampe", 6: "LED", 7: "Schalter", 8: "Farbe" };
    const typeText = types.map(t => t + (typeNames[t] ? " (" + typeNames[t] + ")" : "")).join(", ");
    settings_log("Gelesen. Gerätetyp: " + typeText +
                 (dev.xy ? ", XY" : "") + (dev.tc ? ", Tunable White" : "") + (dev.rgb ? ", RGB" : ""));
}

// ── Allgemein ─────────────────────────────────────────────────────────────

let settings_busy = false;

function settings_log(text) {
    console.log(text);
    el("settingsResult").textContent = text;
}

function settings_setBusy(busy) {
    settings_busy = busy;
    document.querySelectorAll(".dali-settings button").forEach(b => b.disabled = busy);
}

// Bus-Aktionen nacheinander ausführen, Fehler unter dem Ziel anzeigen
function settings_run(fn) {
    return async () => {
        if (settings_busy) return;
        settings_setBusy(true);
        try {
            address_line = parseInt(el("optLine").value) || 0;
            await fn();
        } catch (e) {
            settings_log("Fehler: " + e.message);
        } finally {
            settings_setBusy(false);
        }
    };
}

function settings_targetChanged() {
    const type = el("targetType").value;
    el("targetGroupRow").hidden = type !== "group";
    el("targetAddrRow").hidden = type !== "single";
    el("readButton").hidden = type !== "single";
    settings_dev = null; // Gerätetyp gilt nur für das ausgelesene EVG
    settings_log("");
    renderTable();
}

function settings_init() {
    for (let g = 0; g < 16; g++) el("targetGroup").add(new Option("G" + g, g));
    for (let a = 0; a < 64; a++) el("targetAddr").add(new Option("A" + a, a));
    for (let s = 0; s < 16; s++) el("ctrlScene").add(new Option("Szene " + s, s));

    for (const id of ["targetType", "targetGroup", "targetAddr"])
        el(id).addEventListener("change", settings_targetChanged);

    // Prozentfeld unter "Steuern" kommt aus dem HTML: gleiche Prüfung und Hinweis wie in der Tabelle
    const ctrl = el("ctrlPercent");
    ctrl.classList.add("pct");
    ctrl.step = "any";
    const hint = document.createElement("span");
    hint.className = "pctHint";
    hint.id = "ctrlPercent_hint";
    hint.hidden = true;
    hint.textContent = PCT_HINT;
    ctrl.parentNode.appendChild(hint);

    // Live-Prüfung aller %-Felder (auch der bei renderTable neu erzeugten)
    document.querySelector(".dali-settings").addEventListener("input", e => {
        if (e.target.matches("input.pct")) checkPercent(e.target);
    });

    el("readButton").addEventListener("click", settings_run(readAll));
    el("writeButton").addEventListener("click", settings_run(writeAll));
    document.querySelectorAll("#settingsControl button[data-cmd]").forEach(b =>
        b.addEventListener("click", settings_run(() => sendControl(b.dataset.cmd))));

    settings_targetChanged();
    address_connectWebSocket(); // inkl. Linienauswahl aus der info-Nachricht
}

// Nach DOMContentLoaded, damit base.js (window.OpenKNX) sicher geladen ist
if (window.location.pathname == "/dali-settings")
    document.addEventListener("DOMContentLoaded", settings_init);
