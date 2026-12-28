# Termínomat

Jednoduchá webová aplikace pro evidenci úkolů, termínů a rychlých foto poznámek bez backendu.

## Funkce
- Ukládání textových úkolů s prioritou a termínem splnění
- Hlasové zadávání v češtině (Web Speech API)
- Rychlé foto úkoly s kompresí obrázku a **manuálním OCR** (Tesseract.js) v archivu
- Filtrování a vyhledávání v archivu
- Export do kalendáře (`.ics`), tisk celé stránky i jednotlivé karty
- Lokální úložiště (IndexedDB s `localStorage` fallbackem) + JSON záloha / import

## Struktura projektu
- `index.html` – struktura obrazovek
- `styles.css` – vzhled, responzivita a tiskové styly
- `app.js` – úložiště, OCR, `.ics` export a události

## Spuštění
Statický projekt bez nutnosti build kroku – stačí otevřít přes lokální server nebo nasadit na GitHub Pages.

## Známé limity
- Fotky se ukládají jako komprimované base64 řetězce v IndexedDB (u velkého počtu fotek roste velikost zálohy).
- OCR a hlasové zadávání závisí na podpoře prohlížeče a dostupnosti sítě.
