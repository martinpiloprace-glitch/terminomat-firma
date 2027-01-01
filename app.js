const DB_NAME = 'TerminomatDB';
const DB_VERSION = 1;
const STORE_NAME = 'terms';
const FALLBACK_KEY = 'terminomat_fallback_terms';
const TESSERACT_CDN_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';

let dbPromise = null;
let useFallbackStorage = false;
let tesseractScriptPromise = null;

function txDone(tx) {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    });
}

function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) {
            dbPromise = null;
            reject(new Error('IndexedDB není dostupné.'));
            return;
        }
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (ev) => {
            const db = ev.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            }
        };
        req.onsuccess = () => {
            const db = req.result;
            db.onclose = () => { dbPromise = null; };
            db.onversionchange = () => {
                db.close();
                dbPromise = null;
            };
            resolve(db);
        };
        req.onerror = () => {
            dbPromise = null;
            reject(req.error);
        };
    });
    return dbPromise;
}

function readFallback() {
    try {
        const parsed = JSON.parse(localStorage.getItem(FALLBACK_KEY) || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function writeFallback(items) {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(items));
}

function todayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function formatDateCS(isoDate) {
    if (!isoDate) return '';
    const parts = isoDate.split('-');
    if (parts.length !== 3) return isoDate;
    return `${Number(parts[2])}. ${Number(parts[1])}. ${parts[0]}`;
}

function normalizeRecord(item) {
    return {
        id: String(item.id),
        name: String(item.name),
        type: item.type === 'photo' ? 'photo' : 'text',
        value: typeof item.value === 'string' ? item.value : null,
        ocrText: typeof item.ocrText === 'string' ? item.ocrText : null,
        tag: typeof item.tag === 'string' ? item.tag : '',
        alertDate: typeof item.alertDate === 'string' && item.alertDate ? item.alertDate : todayISO(),
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now()
    };
}

async function migrateLocalStorageIfNeeded() {
    const raw = localStorage.getItem('myTerms');
    if (!raw) return;
    try {
        const oldItems = JSON.parse(raw);
        if (!Array.isArray(oldItems) || oldItems.length === 0) return;
        const db = await openDB();
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const item of oldItems) {
            if (!item || !item.id || !item.name) continue;
            store.put(normalizeRecord(item));
        }
        await txDone(tx);
        localStorage.removeItem('myTerms');
    } catch {}
}

async function getAllItems() {
    if (!useFallbackStorage) {
        try {
            await migrateLocalStorageIfNeeded();
            const db = await openDB();
            return await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, 'readonly');
                const req = tx.objectStore(STORE_NAME).getAll();
                req.onsuccess = () => {
                    const items = req.result || [];
                    items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
                    resolve(items);
                };
                req.onerror = () => reject(req.error);
            });
        } catch {
            useFallbackStorage = true;
        }
    }
    const items = readFallback().map(normalizeRecord);
    items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return items;
}

async function saveTerm(name, type, value, alertDate, ocrText = null, tag = '') {
    const record = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: name.trim(),
        type,
        value,
        ocrText,
        tag: tag || '',
        alertDate,
        createdAt: Date.now()
    };

    if (!useFallbackStorage) {
        try {
            await migrateLocalStorageIfNeeded();
            const db = await openDB();
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put(record);
            await txDone(tx);
            return record;
        } catch {
            useFallbackStorage = true;
        }
    }

    const items = readFallback();
    items.push(record);
    writeFallback(items);
    return record;
}

async function updateTerm(record) {
    if (!useFallbackStorage) {
        try {
            const db = await openDB();
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put(record);
            await txDone(tx);
            return;
        } catch {
            useFallbackStorage = true;
        }
    }
    const items = readFallback().map((x) => (x.id === record.id ? record : x));
    writeFallback(items);
}

async function deleteTerm(id) {
    if (!useFallbackStorage) {
        try {
            const db = await openDB();
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).delete(id);
            await txDone(tx);
            return;
        } catch {
            useFallbackStorage = true;
        }
    }
    const items = readFallback().filter((x) => x.id !== id);
    writeFallback(items);
}

async function importTerms(rawItems) {
    let count = 0;
    if (!useFallbackStorage) {
        try {
            const db = await openDB();
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            for (const item of rawItems) {
                if (!item || !item.id || !item.name) continue;
                store.put(normalizeRecord(item));
                count++;
            }
            await txDone(tx);
            return count;
        } catch {
            useFallbackStorage = true;
        }
    }
    const items = readFallback();
    for (const item of rawItems) {
        if (!item || !item.id || !item.name) continue;
        const norm = normalizeRecord(item);
        const idx = items.findIndex((x) => x.id === norm.id);
        if (idx >= 0) items[idx] = norm;
        else items.push(norm);
        count++;
    }
    writeFallback(items);
    return count;
}

function getSpeechRecognitionCtor() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function compressImage(file, maxWidth = 800, quality = 0.7) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = (ev) => {
            const result = ev.target?.result;
            if (typeof result !== 'string') return reject(new Error('Neplatný výstup FileReaderu.'));
            const img = new Image();
            img.onerror = () => reject(new Error('Chyba načtení obrázku.'));
            img.onload = () => {
                const scale = Math.min(1, maxWidth / img.width);
                const canvas = document.createElement('canvas');
                canvas.width = Math.round(img.width * scale);
                canvas.height = Math.round(img.height * scale);
                const ctx = canvas.getContext('2d');
                if (!ctx) return reject(new Error('Chybí 2D kontext canvasu.'));
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL('image/jpeg', quality));
            };
            img.src = result;
        };
        reader.readAsDataURL(file);
    });
}

function loadTesseractScript() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (tesseractScriptPromise) return tesseractScriptPromise;

    tesseractScriptPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = TESSERACT_CDN_URL;
        script.async = true;
        script.onload = () => {
            if (window.Tesseract) resolve(window.Tesseract);
            else {
                tesseractScriptPromise = null;
                reject(new Error('Tesseract není k dispozici.'));
            }
        };
        script.onerror = () => {
            tesseractScriptPromise = null;
            reject(new Error('Nepodařilo se načíst Tesseract.'));
        };
        document.head.appendChild(script);
    });

    return tesseractScriptPromise;
}

async function extractTextFromImage(source, lang = 'ces') {
    if (!navigator.onLine) return '';
    const Tesseract = await loadTesseractScript();
    const worker = await Tesseract.createWorker(lang);
    try {
        const res = await worker.recognize(source);
        return (res?.data?.text || '').replace(/\s+/g, ' ').trim();
    } finally {
        await worker.terminate();
    }
}

const textInput = document.getElementById('text-input');
const dateInput = document.getElementById('date-input');
const tagInput = document.getElementById('tag-input');
const photoInput = document.getElementById('photo-input');
const importInput = document.getElementById('import-input');
const saveBtn = document.getElementById('save-btn');
const voiceBtn = document.getElementById('voice-btn');
const archiveBtn = document.getElementById('archive-btn');
const printBtn = document.getElementById('print-btn');
const archivePrintBtn = document.getElementById('archive-print-btn');
const archiveFilterSelect = document.getElementById('archive-filter-select');
const archiveSearch = document.getElementById('archive-search');
const backBtn = document.getElementById('back-btn');
const exportBtn = document.getElementById('export-btn');
const statusEl = document.getElementById('status');
const mainScreen = document.getElementById('main-screen');
const archiveScreen = document.getElementById('archive-screen');
const listDiv = document.getElementById('list');

let recognition = null, isRecording = false, finalTranscript = '', statusTimer;
let itemsCache = [], activeTagFilter = '', searchQuery = '';

const TAG_META = {
    high:   { label: 'Hoří', color: '#d63031' },
    medium: { label: 'Brzy', color: '#e17055' },
    low:    { label: 'Klid', color: '#00b894' }
};

function setStatus(msg) {
    statusEl.textContent = msg;
    window.clearTimeout(statusTimer);
    if (msg) statusTimer = window.setTimeout(() => { statusEl.textContent = ''; }, 4000);
}

function escapeHTML(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function escapeICS(str) {
    return String(str || '')
        .replace(/\\/g, '\\\\')
        .replace(/\r?\n/g, '\\n')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,');
}

function nextDayISO(isoDate) {
    const [y, m, d] = isoDate.split('-').map(Number);
    return new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + 1)).toISOString().split('T')[0];
}

function downloadICSForItem(item) {
    const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(item.alertDate || '') ? item.alertDate : todayISO();
    const dtStart = baseDate.replace(/-/g, ''), dtEnd = nextDayISO(baseDate).replace(/-/g, '');
    const tagLabel = TAG_META[item.tag]?.label;
    const summary = tagLabel ? `[${tagLabel}] ${item.name}` : item.name;
    const description = item.ocrText
        ? `Termín: ${formatDateCS(baseDate)}\\nOCR: ${escapeICS(item.ocrText)}`
        : `Termín: ${formatDateCS(baseDate)}`;
    const ics = [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Terminomat//CS',
        'BEGIN:VEVENT',
        `UID:${escapeICS(item.id)}@terminomat`,
        `DTSTART;VALUE=DATE:${dtStart}`,
        `DTEND;VALUE=DATE:${dtEnd}`,
        `SUMMARY:${escapeICS(summary)}`,
        `DESCRIPTION:${description}`,
        'END:VEVENT', 'END:VCALENDAR'
    ].join('\r\n');
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `terminomat-${baseDate}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function saveTextTask() {
    const val = textInput.value.trim(), dateVal = dateInput.value;
    if (!val) { textInput.focus(); setStatus('⚠️ Nejdřív napiš nebo nadiktuj úkol.'); return; }
    if (!dateVal) { dateInput.focus(); setStatus('⚠️ Vyber termín splnění.'); return; }
    const saved = await saveTerm(val, 'text', null, dateVal, null, tagInput.value);
    if (!saved) { alert('Nepodařilo se uložit úkol.'); return; }
    textInput.value = ''; dateInput.value = ''; tagInput.value = '';
    setStatus(useFallbackStorage ? '✅ Úkol uložen (záložní úložiště).' : '✅ Úkol uložen do IndexedDB!');
}

function resetVoiceUI() {
    isRecording = false;
    voiceBtn.textContent = '🎤 Hlasové zadávání';
    voiceBtn.classList.remove('recording');
}

function toggleVoiceInput() {
    const SpeechRecognition = getSpeechRecognitionCtor();
    if (!SpeechRecognition) { alert('Tvůj prohlížeč nepodporuje hlasové zadávání.'); return; }
    if (isRecording && recognition) { recognition.stop(); return; }
    finalTranscript = textInput.value.trim();
    if (finalTranscript) finalTranscript += ' ';
    const rec = new SpeechRecognition();
    rec.lang = 'cs-CZ'; rec.continuous = true; rec.interimResults = true;
    rec.onstart = () => { isRecording = true; voiceBtn.textContent = '⏹ Zastavit nahrávání'; voiceBtn.classList.add('recording'); setStatus('🎙️ Poslouchám...'); };
    rec.onresult = (e) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
            const part = e.results[i][0].transcript;
            if (e.results[i].isFinal) finalTranscript += `${part} `; else interim += part;
        }
        textInput.value = `${finalTranscript}${interim}`.trim();
    };
    rec.onerror = (e) => setStatus(`⚠️ Chyba hlasového zadávání: ${e.error}`);
    rec.onend = () => { resetVoiceUI(); if (textInput.value.trim()) setStatus('✅ Přepsáno. Zkontroluj a klikni na Uložit.'); };
    recognition = rec; rec.start();
}

function toggleScreen() {
    mainScreen.classList.toggle('hidden');
    archiveScreen.classList.toggle('hidden');
    if (!archiveScreen.classList.contains('hidden')) {
        archiveFilterSelect.value = activeTagFilter;
        archiveSearch.value = searchQuery;
        renderList();
    }
}

async function printNotes() {
    const wasOnMain = !mainScreen.classList.contains('hidden');
    await renderList();
    if (wasOnMain) { mainScreen.classList.add('hidden'); archiveScreen.classList.remove('hidden'); }
    const restore = () => {
        if (wasOnMain) { archiveScreen.classList.add('hidden'); mainScreen.classList.remove('hidden'); }
        window.removeEventListener('afterprint', restore);
    };
    window.addEventListener('afterprint', restore);
    window.print();
    setTimeout(restore, 1000);
}

function printSingleNote(id) {
    const cards = listDiv.querySelectorAll('.card');
    let targetCard = null;
    cards.forEach((card) => {
        card.classList.remove('printing-single');
        if (card.querySelector(`[data-delete-id="${CSS.escape(id)}"]`)) targetCard = card;
    });
    if (!targetCard) return;
    targetCard.classList.add('printing-single');
    document.body.classList.add('printing-single');
    const cleanup = () => {
        document.body.classList.remove('printing-single');
        targetCard.classList.remove('printing-single');
        window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 1000);
}

function formatCardTitle(item) {
    const raw = String(item.name || '').trim();
    if (item.type === 'photo' && (!raw || raw.length > 80)) {
        return 'Foto úkol';
    }
    return raw || 'Úkol';
}

function renderCard(item) {
    const tagCfg = TAG_META[item.tag] || null;
    const borderStyle = tagCfg ? `border-left: 6px solid ${tagCfg.color};` : '';
    const tagBadge = tagCfg ? `<span style="display:inline-block; background:${tagCfg.color}; color:#fff; font-size:12px; font-weight:600; padding:2px 9px; border-radius:999px; white-space:nowrap;">${escapeHTML(tagCfg.label)}</span>` : '';
    const imgHtml = item.value ? `<img class="card-thumb" src="${escapeHTML(item.value)}" alt="Náhled úkolu" loading="lazy">` : '';
    const ocrHtml = item.ocrText
        ? `<details class="card-ocr"><summary>Rozpoznaný text (OCR)</summary><p>${escapeHTML(item.ocrText)}</p></details>`
        : '';
    const isOnline = navigator.onLine;
    const deadlineClass = item.alertDate && item.alertDate <= todayISO() ? 'deadline-due' : '';
    const ocrNote = item.value && !item.ocrText ? `<span class="ocr-note">${isOnline ? 'OCR zatím nespouštěno — klikni pro přečtení.' : 'OCR vyžaduje internet.'}</span>` : '';
    const ocrLabel = item.ocrText ? 'Znovu načíst OCR' : 'Přečíst text z fotky';
    const ocrBtn = item.value
        ? `<button type="button" class="btn-primary" data-ocr-id="${escapeHTML(item.id)}" ${isOnline ? '' : 'disabled'}>${isOnline ? ocrLabel : 'OCR vyžaduje internet'}</button>`
        : '';
    return `<div class="card" style="${borderStyle}">${imgHtml}<div class="card-header"><strong class="card-title">${escapeHTML(formatCardTitle(item))}</strong>${tagBadge}</div>${ocrHtml}<div class="card-meta"><span class="${deadlineClass}">Termín splnění: ${escapeHTML(formatDateCS(item.alertDate))}</span></div>${ocrNote}<div class="card-actions">${ocrBtn}<button type="button" class="btn-calendar" data-ics-id="${escapeHTML(item.id)}">📅 Do kalendáře (.ics)</button><button type="button" class="btn-dark" data-print-id="${escapeHTML(item.id)}">🖨️ Tisknout</button><button type="button" class="btn-danger" data-delete-id="${escapeHTML(item.id)}">Smazat</button></div></div>`;
}

function matchesSearch(item, q) {
    if (!q) return true;
    const tagLabel = TAG_META[item.tag]?.label || '';
    return `${item.name || ''} ${item.ocrText || ''} ${item.alertDate || ''} ${formatDateCS(item.alertDate)} ${tagLabel}`.toLowerCase().includes(q);
}

async function renderList() {
    listDiv.innerHTML = '<p>Načítám...</p>';
    const data = await getAllItems();
    itemsCache = data;
    const q = searchQuery.trim().toLowerCase();
    const filtered = data.filter((x) => (!activeTagFilter || x.tag === activeTagFilter) && matchesSearch(x, q));
    listDiv.innerHTML = filtered.length === 0
        ? '<div class="empty-state">Žádné úkoly pro tento filtr.</div>'
        : filtered.map(renderCard).join('');
}

async function exportBackup() {
    const items = await getAllItems();
    const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), items }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `terminomat-zaloha-${todayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
}

saveBtn.addEventListener('click', saveTextTask);
voiceBtn.addEventListener('click', toggleVoiceInput);
archiveBtn.addEventListener('click', toggleScreen);
printBtn.addEventListener('click', printNotes);
archivePrintBtn.addEventListener('click', printNotes);
backBtn.addEventListener('click', toggleScreen);
exportBtn.addEventListener('click', exportBackup);
archiveFilterSelect.addEventListener('change', () => { activeTagFilter = archiveFilterSelect.value; renderList(); });
archiveSearch.addEventListener('input', () => { searchQuery = archiveSearch.value; renderList(); });
window.addEventListener('online', () => { if (!archiveScreen.classList.contains('hidden')) renderList(); });
window.addEventListener('offline', () => { if (!archiveScreen.classList.contains('hidden')) renderList(); });
textInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveTextTask(); } });

photoInput.addEventListener('change', async () => {
    const file = photoInput.files?.[0]; if (!file) return;
    const manualLabel = textInput.value.trim(), selectedDate = dateInput.value, selectedTag = tagInput.value;
    if (!selectedDate) { dateInput.focus(); setStatus('⚠️ Nejdřív vyber termín splnění.'); photoInput.value = ''; return; }
    try {
        setStatus('🖼️ Ukládám fotku...');
        const compressed = await compressImage(file);
        const saved = await saveTerm(manualLabel || 'Foto úkol', 'photo', compressed, selectedDate, null, selectedTag);
        if (!saved) { alert('Nepodařilo se uložit fotku.'); return; }
        textInput.value = ''; dateInput.value = ''; tagInput.value = '';
        setStatus('✅ Foto uloženo. OCR spustíš v archivu.');
    } catch {
        setStatus('⚠️ Fotku se nepodařilo zpracovat.');
    } finally {
        photoInput.value = '';
    }
});

listDiv.addEventListener('click', async (e) => {
    const ocrBtn = e.target.closest('[data-ocr-id]');
    if (ocrBtn) {
        const item = itemsCache.find((x) => x.id === ocrBtn.dataset.ocrId);
        if (!item || !item.value) return;
        if (!navigator.onLine) { renderList(); return; }
        ocrBtn.disabled = true; ocrBtn.textContent = 'Načítám OCR...';
        try {
            const ocrText = await extractTextFromImage(item.value, 'ces');
            item.ocrText = ocrText || 'Nic nerozpoznáno';
            await updateTerm(item);
            await renderList();
        } catch {
            ocrBtn.disabled = false;
            ocrBtn.textContent = item.ocrText ? 'Znovu načíst OCR' : 'Přečíst text z fotky';
            alert('OCR se nepodařilo spustit.');
        }
        return;
    }
    const icsBtn = e.target.closest('[data-ics-id]');
    if (icsBtn) { const item = itemsCache.find((x) => x.id === icsBtn.dataset.icsId); if (item) downloadICSForItem(item); return; }
    const cardPrintBtn = e.target.closest('[data-print-id]');
    if (cardPrintBtn) { printSingleNote(cardPrintBtn.dataset.printId); return; }
    const delBtn = e.target.closest('[data-delete-id]');
    if (delBtn?.dataset.deleteId) { await deleteTerm(delBtn.dataset.deleteId); await renderList(); }
});

importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0]; if (!file) return;
    try {
        const parsed = JSON.parse(await file.text());
        const rawItems = Array.isArray(parsed) ? parsed : parsed?.items;
        if (!Array.isArray(rawItems)) { alert('Neplatný formát zálohy.'); return; }
        const count = await importTerms(rawItems);
        await renderList();
        alert(`Načteno položek: ${count}`);
    } catch {
        alert('Import se nepodařil (poškozený JSON).');
    } finally {
        importInput.value = '';
    }
});

openDB().catch(() => { useFallbackStorage = true; });
