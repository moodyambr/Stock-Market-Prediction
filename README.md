# Aktiekursprognos: examensprojekt

## 1. Dataset och frågeställning

**Fråga:** Kan dagens justerade stängningskurs användas för att förutsäga nästa handelsdags justerade stängningskurs?

Datasetet är [S&P 500 Historical Data från Kaggle](https://www.kaggle.com/datasets/jacksaleeby/s-and-p500-historical-data). En rad motsvarar en aktie under en handelsdag. Kolumnerna är `Ticker`, `Date`, `Open`, `High`, `Low`, `Close`, `Adj Close` och `Volume`. Analysen omfattar Apple, Amazon, Microsoft, Nvidia och Tesla: 30 228 rader efter den första rensningen i den sparade körningen.

- **Problem:** regression, eftersom priset är ett kontinuerligt värde.
- **Indata X:** dagens `Adj Close`. Prognosen görs alltså efter att dagens stängningskurs är känd.
- **Mål y:** nästa handelsdags `Adj Close` för samma aktie.

## 2. Undersökning och förbehandling

Notebooken visar bland annat kurser över tid, genomsnittlig avkastning, korrelation mellan aktiernas avkastning och en boxplot över avvikande avkastningar.


## 3. Modeller och resultat

Fyra modeller jämförs med fem tidsbaserade valideringsperioder på träningsdata. Tabellen visar genomsnittligt MAE, där lägre är bättre:

| Modell | Validerings-MAE, USD |
|---|---:|
| Linjär regression | 0,324 |
| Gradient Boosting | 4,921 |
| Random Forest | 4,971 |
| Dummy, träningsmedelvärde | 18,478 |

Linjär regression väljs eftersom den hade lägst validerings-MAE. Random Forest och Gradient Boosting använder vardera `n_estimators=100` och `random_state=42`. Linjär regression använder standardinställningarna och lär sig från träningsdata.

På den senare testperioden:

| Prognos | MAE, USD | RMSE, USD | R² |
|---|---:|---:|---:|
| Linjär regression | 3,5025 | 5,7241 | 0,9975 |
| Dummy: träningsmedelvärde | 185,6683 | 217,6299 | -2,6183 |
| Dagens kurs som morgondagens prognos | 3,5008 | – | – |

**Tolkning:** Modellens genomsnittliga absoluta fel är cirka 3,50 USD. Den slår medelvärdesbaslinjen, men inte den mer relevanta baslinjen som använder dagens kurs. R² beskriver hur väl prisnivåernas variation förklaras; det är inte procentuell träffsäkerhet och bevisar inte att kursförändringar kan förutsägas.

Historiska samband kan förändras, och modellen använder inte exempelvis nyheter eller ekonomiska händelser. Resultaten gäller den aktuella datan och testperioden, inte en garanti för framtida resultat.

## 4. KMeans och PCA

KMeans tränas på sex standardiserade variabler: daglig avkastning, glidande medelvärden för 20 och 50 handelsdagar, volatilitet under 20 handelsdagar, handelsvolym och justerad stängningskurs (`Adj Close`).

Armbågsmetoden pekar på **3 kluster**. Silhouette på urvalet var högst för **2 kluster** (0,489 jämfört med 0,401 för tre kluster med samma standardisering). För hela klusterunderlaget var silhouette **0,491**.

Efter KMeans projicerar PCA observationerna och de färdiga klustercentrumen till tre dimensioner för visualisering. De tre huvudkomponenterna förklarar tillsammans **89,9 %** av variationen.

| Kluster | Observationer | Genomsnittlig `Adj Close` (USD) | Genomsnittlig handelsvolym |
|---|---:|---:|---:|
| 0 | 23 975 | 19,54 | 305,3 miljoner |
| 1 | 5 753 | 234,96 | 67,2 miljoner |

Kluster 0 har i genomsnitt lägre kurs och högre handelsvolym. Kluster 1 har högre kurs och lägre handelsvolym. Varje punkt är en aktie under en handelsdag, så samma aktie kan tillhöra olika kluster över tid. Silhouette mäter separationen mellan grupperna. Stabilitet över tid och eventuellt prognosvärde behöver utvärderas separat.

## 5. Körning och API

Kör kommandona från projektets rotmapp. Notebooken hämtar datasetet via `kagglehub`.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
pip install kagglehub
jupyter notebook
```

Öppna `notebooks/stock_market_analysis.ipynb` och kör cellerna uppifrån och ned. Den tränade pipelinen och metadata sparas i `models/`. Körningen kan kräva åtkomst till Kaggle.

Starta API:t i en terminal med miljön aktiverad:

```bash
export JWT_SECRET="$(python -c 'import secrets; print(secrets.token_hex(32))')"
export API_USERNAME="admin"
export API_PASSWORD="admin"
python -m flask --app api.app run

```
Eller:

```bash
python -m api.app

```

Exempelvärdena för inloggning är bara avsedda för lokal testning. Modellen laddas när servern startar. Endpoints: `GET /health`, `GET /model-info`, `GET /current-data?ticker=AAPL`, `POST /login` och `POST /predict`.

Hämta en token och använd den för en prognos:

```bash
curl -X POST http://127.0.0.1:5000/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin"}'

curl -X POST http://127.0.0.1:5000/predict \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer DIN_TOKEN" \
  -d '{"Ticker":"AAPL","Adj Close":231.0}'
```

`Ticker` krävs av API:t för validering och svar, men används inte som indata av den aktuella modellen. Svaret är JSON, exempelvis:

```json
{"ticker":"AAPL","predicted_next_adj_close":232.15,"currency":"USD","model":"Linear Regression","target":"Next trading day Adj Close"}
```

Prognosvärdet i exemplet är påhittat. Saknade eller felaktiga fält ger status 400; `/predict` kräver en giltig JWT-token.


