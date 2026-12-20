# Slovní fotbal (Word Football)

Real-time hra pro dva a více hráčů. Hráči se střídají a píší slova začínající posledním písmenem předchozího slova.
Každý má 3 životy, život ztrácí za vypršení časového limitu nebo neplatné slovo. Vyhrává poslední hráč ve hře.

## Spuštění

```bash
npm install
npm start          # http://localhost:3000
npm test           # jednotkové + integrační testy
```

Proměnné prostředí: `PORT` (výchozí 3000), `DATA_FILE` (výchozí `data/data.json`).

## Technologie

- Node.js 22+, Express 5 (REST, statické soubory), `ws` (WebSocket), `bcryptjs` (hashování hesel)
- Frontend: čisté HTML/CSS/JS moduly bez buildu (`public/`)
- Data pouze v paměti (Map, Set, pole); uživatelé a seznam slov se průběžně ukládají do JSON souboru

## Struktura

| Soubor | Účel |
| --- | --- |
| `src/store/userStore.js` | uživatelé, registrace (atomická kontrola kolize + vložení), bcrypt |
| `src/store/sessionStore.js` | tokeny přihlášených uživatelů (v paměti) |
| `src/store/wordLog.js` | seznam všech odeslaných slov a jejich filtrování |
| `src/store/jsonStorage.js` | ukládání do JSON (debounce, atomický zápis přes dočasný soubor) |
| `src/game/roomManager.js` | vytváření a výpis místností |
| `src/game/room.js` | místnost: připojení, fronta zpráv, časovač, slovník, notifikace, ban |
| `src/game/game.js` | čistý herní stav (hráči, životy, pořadí, použitá slova) |
| `src/game/wordRules.js` | normalizace, validace a navazování slov |
| `src/game/dictionaryService.js` | dictionaryapi.dev a české Wiktionary s timeoutem |
| `src/ws/gameSocketServer.js` | WebSocket endpoint s autentizací |
| `src/http/*` | REST endpointy a autentizační middleware |

## Rozhodnutí

- **Uživatelská jména** nerozlišují velikost písmen – „Jan“ a „jan“ je stejný účet (klíč mapy je jméno malými písmeny, pro zobrazení se drží původní zápis). Hash bcryptu je asynchronní, proto se po něm provede ještě jednou kontrola a vložení v jednom synchronním kroku, který nemůže být přerušen jiným požadavkem.
- **Autentizace**: po přihlášení klient dostane náhodný token (uložený v paměti serveru). REST jej čte z hlavičky `Authorization: Bearer <token>`, WebSocket z query parametru `token` (případně z cookie `token`). Bez platného tokenu vrací REST `401` a WebSocket je ihned zavřen kódem `4001`.
- **Diakritika**: slova se ukládají malými písmeny s diakritikou, takže „pas“ a „pás“ jsou různá slova. Pro navazování se diakritika ignoruje („kolotoč“ → další slovo na „c“, „kůň“ → „n“).
- **„ch“** je v češtině jedno písmeno: po „prach“ musí následovat slovo na „ch“ (např. „chata“), slovo „hrad“ ani „cesta“ neprojde. V angličtině se „ch“ nijak nezpracovává.
- **Validace formátu**: jen písmena dané abecedy (čeština včetně diakritiky / anglické a–z), délka 2–40. Slovo, které neprojde formátem, se odmítne jako překlep – hráč dostane chybu, nepřijde o život a slovo se nezapisuje.
- **Neplatný tah** (špatné písmeno, duplicita, odpověď po limitu, zamítnutí slovníkem) i vypršení času stojí život a tah přechází na dalšího hráče, který navazuje na poslední platné slovo.
- **Časovač** běží jen na serveru (`setTimeout`), klient dostává čas konce tahu `turnEndsAt` a `serverTime` pro dopočet odchylky hodin. Výpadek klienta časovač nezastaví.
- **Sekvenční zpracování**: každá místnost má vlastní frontu (řetězec promise). Zprávy, vypršení časovače i volání slovníku jedné místnosti se zpracují postupně; ostatní místnosti běží nezávisle, protože čekání na API neblokuje event loop.
- **Slovníková kontrola** se volá až po kontrole pravidel. Timeout 3 s. Výsledky:
  - existuje → `ACCEPTED`
  - neexistuje → `REJECTED_DICTIONARY`, hráč ztrácí život a vlastník dostane `moderation_alert`
  - chyba / timeout / neočekávaná odpověď → `UNVERIFIED`, slovo se přijme a vlastník nic nedostane
- **Čeština** – Wiktionary obsahuje i cizí jazyky, proto se stahuje obsah stránky a slovo se uzná jen tehdy, když má sekci `== čeština ==`. Neexistující stránka má v odpovědi klíč `missing`. Wiktionary nemá všechny ohnuté tvary, proto může být správné slovo zamítnuto – vlastník pak notifikaci jednoduše ignoruje.
- **Notifikace**: když vlastník není připojen, upozornění se uloží do fronty místnosti (`pendingNotifications`) a doručí se při jeho dalším připojení.
- **Ban**: vlastník může zabanovat libovolného hráče (z upozornění i ze seznamu hráčů). Hráč je okamžitě odpojen (kód `4005`), vypadne ze hry a nemůže se vrátit (WebSocket i REST stav vrací zamítnutí).
- **Start hry**: spouští vlastník, hrají všichni právě připojení (nezabanovaní) uživatelé, minimálně dva. Kdo přijde později, sleduje hru jako divák. Po skončení lze spustit novou hru.
- **Skončený zápas** zmizí ze seznamu místností (`GET /api/rooms`). Dokud je v místnosti někdo připojen, může vlastník spustit odvetu a místnost se v seznamu znovu objeví; po odchodu posledního hráče se místnost smaže. Výjimkou je místnost s nedoručenými upozorněními pro vlastníka: ta se nesmaže a vlastník ji v seznamu vidí (s počtem čekajících upozornění), dokud se nepřipojí a upozornění nepřevezme. Odeslaná slova zůstávají v `/api/words`.
- **Soukromé místnosti** vidí a mohou do nich vstoupit jen vlastník a vybraní uživatelé.

## REST API

Vše pod `/api` kromě registrace a přihlášení vyžaduje token, jinak vrací `401`.

| Metoda | Cesta | Popis |
| --- | --- | --- |
| POST | `/api/auth/register` | `{ username, password }` → `201`, při kolizi jmen `409` |
| POST | `/api/auth/login` | `{ username, password }` → `{ token, user }` |
| POST | `/api/auth/logout` | zneplatní token |
| GET | `/api/auth/me` | aktuální uživatel |
| GET | `/api/users` | seznam uživatelů (id, jméno) |
| GET | `/api/rooms` | místnosti viditelné pro uživatele |
| POST | `/api/rooms` | `{ name, visibility: "public"\|"private", allowedUsers: [jména], language: "cs"\|"en", dictionaryCheck, turnSeconds }` |
| GET | `/api/rooms/{id}` | detail místnosti |
| GET | `/api/rooms/{id}/state` | aktuální stav hry (fallback při výpadku WebSocketu) |
| GET | `/api/words` | všechna slova; volitelné a libovolně kombinovatelné parametry `roomId`, `userId`, `username`, `contains`, `status` |
| GET | `/api/rooms/{id}/words` | zkratka pro `/api/words?roomId={id}` (přijímá i ostatní filtry) |
| GET | `/api/users/{id}/words` | zkratka pro `/api/words?userId={id}` (přijímá i ostatní filtry) |

`contains` se porovnává bez ohledu na velikost písmen (obě strany se převedou na malá písmena).
Záznam slova: `{ id, word, userId, username, roomId, roomName, status, reason, createdAt }`, kde `status` je
`ACCEPTED`, `REJECTED_RULES`, `REJECTED_DICTIONARY` nebo `UNVERIFIED`.

Příklad:

```bash
TOKEN=$(curl -s -XPOST localhost:3000/api/auth/login -H 'content-type: application/json' \
  -d '{"username":"alice","password":"secret1"}' | jq -r .token)
curl -H "Authorization: Bearer $TOKEN" "localhost:3000/api/words?roomId=<id>&contains=CH"
```

## WebSocket

Připojení: `ws://host/ws?token=<token>&roomId=<id>` – jedno spojení patří jedné místnosti.

Kódy zavření: `4001` neautentizováno, `4003` soukromá místnost, `4004` místnost neexistuje, `4005` zabanován.

Zprávy klient → server:

| `type` | data | kdo |
| --- | --- | --- |
| `start_game` | – | vlastník |
| `submit_word` | `{ word }` | hráč na tahu |
| `update_settings` | `{ dictionaryCheck: boolean }` | vlastník |
| `ban_user` | `{ userId }` | vlastník |
| `get_state` | – | kdokoli |
| `ping` | – | kdokoli |

Zprávy server → klient: `room_state` (kompletní stav místnosti a hry), `game_started`, `word_checking`, `word_result`,
`life_lost`, `turn_timeout`, `player_eliminated`, `game_over`, `moderation_alert` (jen vlastníkovi),
`user_banned`, `banned`, `error`, `pong`.

## Fallback při výpadku WebSocketu (bonus)

Při `onclose` / `onerror` klient přepne do režimu jen pro čtení, každé 2 s načítá `GET /api/rooms/{id}/state`
a souběžně se pokouší o znovupřipojení s rostoucí prodlevou (1 s, 2 s, 4 s … max. 30 s). Po obnovení spojení
polling zastaví a server pošle aktuální `room_state`. Časovač na serveru mezitím běží dál.

## Data

`data/data.json` obsahuje uživatele (jen bcrypt hash hesla) a seznam slov. Zapisuje se průběžně (s krátkým
odložením) a načítá při startu. Tokeny a místnosti se po restartu neobnovují.
