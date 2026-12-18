// Dali Memory Bank
//
// Nutzt aus address.js: address_connectWebSocket(), address_send(), address_line, hasAnswer().
// Alle Dali-Skripte teilen sich einen globalen Scope, daher das Präfix memory_ / MEM_.

// ── DALI Befehle (IEC 62386-102) ──────────────────────────────────────────

const MEM_CMD = {
    QUERY_PRESENT: 0x91,
    ENABLE_WRITE_MEMORY: 0x81,  // Konfigurationsbefehl, zweimal senden
    READ_MEMORY_LOCATION: 0xC5  // liest DTR1:DTR0, danach DTR0 + 1
};

const MEM_DALI = {
    dtr0: v => address_send(0xA3, v),
    dtr1: v => address_send(0xC3, v),
    // WRITE MEMORY LOCATION (Spezialbefehl): schreibt nach DTR1:DTR0, danach DTR0 + 1
    write: v => address_send(0xC7, v, { answer: true }),
    cmd: (c, opts) => address_send((memory_addr << 1) | 1, c, opts),
    read: async () => {
        const r = await MEM_DALI.cmd(MEM_CMD.READ_MEMORY_LOCATION, { answer: true });
        return (r && r.result === 8) ? r.value : null;
    }
};

// Banks ab 1: Speicherstellen ab 0x03 sind nur beschreibbar, wenn das Lock Byte 0x55 ist
const MEM_LOCK_OFFSET = 0x02;
const MEM_UNLOCK = 0x55;

// ── Bedeutung der Speicherstellen ─────────────────────────────────────────

const MEM_BANK0 = {
    0x00: "Letzte Speicherstelle", 0x01: "Reserviert", 0x02: "Letzte Memory Bank",
    0x09: "Firmware Version (Major)", 0x0A: "Firmware Version (Minor)",
    0x13: "Hardware Version (Major)", 0x14: "Hardware Version (Minor)",
    0x15: "Version 101", 0x16: "Version 102", 0x17: "Version 103",
    0x18: "Anzahl Logical Control Devices", 0x19: "Anzahl Logical Control Gears",
    0x1A: "Index dieses Logical Control Gears"
};
for (let i = 0; i < 6; i++) MEM_BANK0[0x03 + i] = "GTIN Byte " + i;
for (let i = 0; i < 8; i++) MEM_BANK0[0x0B + i] = "Seriennummer Byte " + i;

const MEM_BANK1 = {};
for (let i = 0; i < 6; i++) MEM_BANK1[0x03 + i] = "OEM GTIN Byte " + i;
for (let i = 0; i < 8; i++) MEM_BANK1[0x09 + i] = "OEM Seriennummer Byte " + i;

function memory_describe(bank, offset) {
    if (bank === 0) {
        if (MEM_BANK0[offset]) return MEM_BANK0[offset];
        return offset >= 0x80 ? "Herstellerspezifisch" : "Reserviert";
    }
    if (offset === 0x00) return "Letzte Speicherstelle";
    if (offset === 0x01) return "Indikator Byte";
    if (offset === MEM_LOCK_OFFSET) return "Lock Byte (0x55 = entsperrt)";
    return (bank === 1 && MEM_BANK1[offset]) || "";
}

// ── Zustand ───────────────────────────────────────────────────────────────

const memory_el = id => document.getElementById(id);
const memory_hex = v => v.toString(16).toUpperCase().padStart(2, "0");

let memory_busy = false;
// Verbundene Kurzadresse, null = nicht verbunden
let memory_addr = null;
// Zuletzt ausgelesene Bank: { bank, values: [Byte oder null] }
let memory_data = null;

function memory_log(text) {
    console.log(text);
    memory_el("memoryResult").textContent = text;
}

// ── Auslesen ──────────────────────────────────────────────────────────────

// Liest Offset 0..last einer Bank. Nicht implementierte Stellen liefern keine Antwort (null).
async function memory_readBank(bank, progress) {
    await MEM_DALI.dtr1(bank);
    await MEM_DALI.dtr0(0);
    const last = await MEM_DALI.read();
    if (last === null) return null;

    const values = [last];
    let dtr0Ok = true;
    for (let offset = 1; offset <= last; offset++) {
        if (progress) progress(offset, last);
        // Nach fehlender Antwort DTR0 sicherheitshalber neu setzen
        if (!dtr0Ok) await MEM_DALI.dtr0(offset);
        const v = await MEM_DALI.read();
        values.push(v);
        dtr0Ok = v !== null;
    }
    return values;
}

async function memory_connect() {
    const addr = parseInt(memory_el("memAddr").value);
    memory_addr = null;
    memory_data = null;
    memory_el("bankRow").hidden = true;
    memory_renderTable();

    memory_log("Verbinde mit A" + addr + "...");
    memory_addr = addr;
    if (!hasAnswer(await MEM_DALI.cmd(MEM_CMD.QUERY_PRESENT, { answer: true }))) {
        memory_addr = null;
        throw new Error("A" + addr + " antwortet nicht");
    }

    // Bank 0, Offset 0x02: Nummer der letzten Memory Bank
    await MEM_DALI.dtr1(0);
    await MEM_DALI.dtr0(0x02);
    const lastBank = await MEM_DALI.read();
    if (lastBank === null) {
        memory_addr = null;
        throw new Error("Memory Bank 0 kann nicht gelesen werden");
    }

    const select = memory_el("bankSelect");
    select.innerHTML = "";
    for (let b = 0; b <= lastBank; b++)
        select.add(new Option("Bank " + b + (b === 0 ? " (nur lesen)" : ""), b));
    memory_el("bankRow").hidden = false;
    memory_log("Verbunden mit A" + addr + ": " + (lastBank + 1) + " Memory Bank" + (lastBank ? "s" : "") +
               " (0–" + lastBank + ").");
}

async function memory_readSelected() {
    const bank = parseInt(memory_el("bankSelect").value);
    memory_log("Lese Bank " + bank + "...");
    const values = await memory_readBank(bank, (o, last) => memory_log("Lese Bank " + bank + " (" + o + "/" + last + ")..."));
    if (values === null) {
        memory_data = null;
        memory_renderTable();
        throw new Error("Bank " + bank + " ist nicht implementiert");
    }
    memory_data = { bank, values };
    memory_renderTable();
    const missing = values.filter(v => v === null).length;
    memory_log("Bank " + bank + " gelesen: " + values.length + " Bytes" +
               (missing ? ", davon " + missing + " ohne Antwort" : "") + ".");
}

// ── Infos zu bekannten Banks ──────────────────────────────────────────────

// Mehrere Bytes (MSB zuerst) als Dezimalzahl, null wenn ein Byte fehlt
function memory_number(values, from, count) {
    let n = 0n;
    for (let i = 0; i < count; i++) {
        const v = values[from + i];
        if (v === null || v === undefined) return null;
        n = (n << 8n) | BigInt(v);
    }
    return n;
}

const memory_byte = (values, o) => (values[o] === null || values[o] === undefined) ? null : values[o];

function memory_version(major, minor) {
    return (major === null || minor === null) ? null : major + "." + minor;
}

// Versionsnummer der Normteile: Bits 7..2 = Major, Bits 1..0 = Minor
function memory_partVersion(v) {
    return (v === null || v === 0xFF) ? null : (v >> 2) + "." + (v & 0x03);
}

function memory_gtinInfo(values, from) {
    const n = memory_number(values, from, 6);
    if (n === null) return [null, null];
    const gtin = n.toString().padStart(13, "0");
    return [gtin, typeof manufacturerFromGtin === "function" ? manufacturerFromGtin(gtin) : null];
}

// Liefert [[Bezeichnung, Wert]] für die Infobox
function memory_bankInfo(bank, values) {
    const info = [];
    if (bank === 0) {
        const [gtin, manufacturer] = memory_gtinInfo(values, 0x03);
        const serial = memory_number(values, 0x0B, 8);
        info.push(["GTIN", gtin]);
        info.push(["Hersteller", manufacturer]);
        info.push(["Seriennummer", serial === null ? null : serial.toString()]);
        info.push(["Firmwareversion", memory_version(memory_byte(values, 0x09), memory_byte(values, 0x0A))]);
        info.push(["Hardwareversion", memory_version(memory_byte(values, 0x13), memory_byte(values, 0x14))]);
        info.push(["IEC 62386-101", memory_partVersion(memory_byte(values, 0x15))]);
        info.push(["IEC 62386-102", memory_partVersion(memory_byte(values, 0x16))]);
        info.push(["IEC 62386-103", memory_partVersion(memory_byte(values, 0x17))]);
        info.push(["Control Devices", memory_byte(values, 0x18)]);
        info.push(["Control Gears", memory_byte(values, 0x19)]);
        info.push(["Index Control Gear", memory_byte(values, 0x1A)]);
        info.push(["Letzte Memory Bank", memory_byte(values, 0x02)]);
    } else {
        if (bank === 1) {
            const [gtin, manufacturer] = memory_gtinInfo(values, 0x03);
            const serial = memory_number(values, 0x09, 8);
            info.push(["OEM GTIN", gtin]);
            info.push(["OEM Hersteller", manufacturer]);
            info.push(["OEM Seriennummer", serial === null ? null : serial.toString()]);
        }
        const lock = memory_byte(values, MEM_LOCK_OFFSET);
        if (lock !== null)
            info.push(["Lock Byte", "0x" + memory_hex(lock) + (lock === MEM_UNLOCK ? " (entsperrt)" : " (gesperrt)")]);
    }
    info.push(["Größe", values.length + " Bytes"]);
    return info.filter(([, v]) => v !== null && v !== undefined);
}

function memory_renderInfo() {
    const box = memory_el("bankInfo");
    const tbody = box.querySelector("tbody");
    tbody.innerHTML = "";
    if (!memory_data) {
        box.hidden = true;
        return;
    }
    for (const [label, value] of memory_bankInfo(memory_data.bank, memory_data.values)) {
        const row = tbody.insertRow();
        row.insertCell().textContent = label;
        row.insertCell().textContent = value;
    }
    box.querySelector("legend").textContent = "Infos Bank " + memory_data.bank;
    box.hidden = false;
}

// ── Tabelle ───────────────────────────────────────────────────────────────

function memory_ascii(v) {
    return (v !== null && v >= 0x20 && v < 0x7F) ? String.fromCharCode(v) : "";
}

function memory_renderTable() {
    const tbody = document.querySelector("#memoryTable tbody");
    tbody.innerHTML = "";
    memory_el("memoryTable").hidden = !memory_data;
    memory_renderInfo();
    if (!memory_data) {
        memory_updateButtons();
        return;
    }

    const { bank, values } = memory_data;
    values.forEach((v, offset) => {
        const row = tbody.insertRow();
        row.insertCell().textContent = "0x" + memory_hex(offset);

        const input = document.createElement("input");
        input.type = "text";
        input.maxLength = 2;
        input.className = "hexVal";
        input.id = "mem" + offset;
        input.value = v === null ? "" : memory_hex(v);
        if (v === null) input.placeholder = "--";
        // Bank 0 und Offset 0 (letzte Speicherstelle) sind nicht beschreibbar
        input.readOnly = bank === 0 || offset === 0;
        input.addEventListener("input", () => memory_inputChanged(offset));
        row.insertCell().appendChild(input);

        row.insertCell().textContent = v === null ? "" : v;
        row.insertCell().textContent = memory_ascii(v);
        row.insertCell().textContent = memory_describe(bank, offset);
    });
    memory_updateButtons();
}

// Eingabe prüfen: geänderte Bytes markieren, ungültige rot
function memory_inputChanged(offset) {
    const input = memory_el("mem" + offset);
    const row = input.closest("tr");
    const text = input.value.trim();
    const valid = /^[0-9a-fA-F]{1,2}$/.test(text);
    const value = valid ? parseInt(text, 16) : null;

    row.classList.toggle("invalid", text !== "" && !valid);
    row.classList.toggle("changed", valid && value !== memory_data.values[offset]);
    row.cells[2].textContent = valid ? value : "";
    row.cells[3].textContent = valid ? memory_ascii(value) : "";
    memory_updateButtons();
}

// Geänderte Bytes: [{ offset, value }]; wirft bei ungültigen Eingaben
function memory_changes() {
    if (!memory_data) return [];
    const changes = [];
    memory_data.values.forEach((old, offset) => {
        const text = memory_el("mem" + offset).value.trim();
        if (text === "") return;
        if (!/^[0-9a-fA-F]{1,2}$/.test(text))
            throw new Error("Ungültiger Wert bei 0x" + memory_hex(offset) + ": " + text);
        const value = parseInt(text, 16);
        if (value !== old) changes.push({ offset, value });
    });
    return changes;
}

function memory_updateButtons() {
    let changed = false;
    try { changed = memory_changes().length > 0; } catch (e) { changed = true; }
    memory_el("readBankButton").disabled = memory_busy;
    memory_el("writeBankButton").disabled = memory_busy || !memory_data || memory_data.bank === 0 || !changed;
    memory_el("resetBankButton").disabled = memory_busy || !changed;
}

// ── Schreiben ─────────────────────────────────────────────────────────────

async function memory_writeChanges() {
    const { bank, values } = memory_data;
    const changes = memory_changes();
    if (!changes.length) return;
    if (!confirm(changes.length + " Byte(s) in Bank " + bank + " von A" + memory_addr + " schreiben?"))
        return;

    // Lock Byte: für Stellen ab 0x03 vorübergehend auf 0x55 setzen, danach zurück
    const lockChange = changes.find(c => c.offset === MEM_LOCK_OFFSET);
    const lockOrig = values[MEM_LOCK_OFFSET];
    const lockFinal = lockChange ? lockChange.value : lockOrig;
    const data = changes.filter(c => c.offset !== MEM_LOCK_OFFSET);
    const needUnlock = data.some(c => c.offset > MEM_LOCK_OFFSET) && lockOrig !== MEM_UNLOCK;

    const plan = [];
    if (needUnlock) plan.push({ offset: MEM_LOCK_OFFSET, value: MEM_UNLOCK });
    plan.push(...data);
    // Lock Byte zuletzt: gewünschter Wert bzw. ursprünglicher Wert nach dem Entsperren
    if (needUnlock ? (lockFinal !== null && lockFinal !== MEM_UNLOCK) : !!lockChange)
        plan.push({ offset: MEM_LOCK_OFFSET, value: lockFinal });

    // DTR1 und DTR0 heben den Schreibschutz nicht wieder auf, andere Befehle schon
    await MEM_DALI.dtr1(bank);
    await MEM_DALI.cmd(MEM_CMD.ENABLE_WRITE_MEMORY, { twice: true });
    let next = -1;
    for (let i = 0; i < plan.length; i++) {
        const c = plan[i];
        memory_log("Schreibe 0x" + memory_hex(c.offset) + " = 0x" + memory_hex(c.value) +
                   " (" + (i + 1) + "/" + plan.length + ")...");
        if (c.offset !== next) await MEM_DALI.dtr0(c.offset);
        await MEM_DALI.write(c.value);
        next = c.offset + 1;
    }

    // Kontrolle: Bank neu lesen und mit den gewünschten Werten vergleichen
    memory_log("Prüfe...");
    const check = await memory_readBank(bank);
    const wanted = changes.map(c => ({ offset: c.offset, value: c.offset === MEM_LOCK_OFFSET ? lockFinal : c.value }));
    const failed = wanted.filter(c => !check || check[c.offset] !== c.value);
    if (check) {
        memory_data = { bank, values: check };
        memory_renderTable();
    }
    if (failed.length)
        throw new Error("Nicht geschrieben: " + failed.map(c => "0x" + memory_hex(c.offset)).join(", ") +
                        " (schreibgeschützt oder gesperrt?)");
    memory_log(changes.length + " Byte(s) geschrieben und geprüft.");
}

// ── Allgemein ─────────────────────────────────────────────────────────────

function memory_setBusy(busy) {
    memory_busy = busy;
    document.querySelectorAll(".dali-memory button").forEach(b => b.disabled = busy);
    if (!busy) memory_updateButtons();
}

// Bus-Aktionen nacheinander ausführen, Fehler unter den Buttons anzeigen
function memory_run(fn) {
    return async () => {
        if (memory_busy) return;
        memory_setBusy(true);
        try {
            address_line = parseInt(memory_el("optLine").value) || 0;
            await fn();
        } catch (e) {
            memory_log("Fehler: " + e.message);
        } finally {
            memory_setBusy(false);
        }
    };
}

// Andere Adresse/Linie: erst neu verbinden
function memory_disconnect() {
    memory_addr = null;
    memory_data = null;
    memory_el("bankRow").hidden = true;
    memory_log("");
    memory_renderTable();
}

function memory_init() {
    for (let a = 0; a < 64; a++) memory_el("memAddr").add(new Option("A" + a, a));

    memory_el("memAddr").addEventListener("change", memory_disconnect);
    memory_el("optLine").addEventListener("change", memory_disconnect);
    memory_el("bankSelect").addEventListener("change", () => { memory_data = null; memory_renderTable(); });
    memory_el("connectButton").addEventListener("click", memory_run(memory_connect));
    memory_el("readBankButton").addEventListener("click", memory_run(memory_readSelected));
    memory_el("writeBankButton").addEventListener("click", memory_run(memory_writeChanges));
    memory_el("resetBankButton").addEventListener("click", memory_renderTable);

    memory_renderTable();
    address_connectWebSocket(); // inkl. Linienauswahl aus der info-Nachricht
}

// Nach DOMContentLoaded, damit base.js (window.OpenKNX) sicher geladen ist
if (window.location.pathname == "/dali-memory")
    document.addEventListener("DOMContentLoaded", memory_init);
