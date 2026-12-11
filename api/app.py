import os
from math import isfinite
import json
from pathlib import Path
from datetime import datetime, timedelta, timezone
from functools import wraps

import joblib 
import jwt  
import pandas as pd  
from flask import Flask, request, jsonify, send_from_directory  
import yfinance as yf  

app = Flask(__name__)

JWT_SECRET = os.environ["JWT_SECRET"]
API_USERNAME = os.environ["API_USERNAME"]
API_PASSWORD = os.environ["API_PASSWORD"]

if len(JWT_SECRET) < 32 or not API_USERNAME.strip() or not API_PASSWORD.strip():
    raise ValueError("Ange en JWT-hemlighet på minst 32 tecken och giltiga inloggningsuppgifter.")

ROOT = Path(__file__).resolve().parents[1]
@app.get("/")
def frontend():
    return send_from_directory(ROOT / "frontend", "index.html")

# Endpoints för frontend-filer
@app.get("/frontend/<path:filename>")
def frontend_assets(filename):
    return send_from_directory(ROOT / "frontend", filename)


MODEL_PATH = ROOT / "models/stock_prediction_pipeline.joblib"
METADATA_PATH = ROOT / "models/model_metadata.json"

if not MODEL_PATH.exists() or not METADATA_PATH.exists():
    raise FileNotFoundError("Kör notebooken först så att modellfilerna skapas.")

model = joblib.load(MODEL_PATH)

with open(METADATA_PATH, "r", encoding="utf-8") as file:
    metadata = json.load(file)
# Funktioner och konstanter för modellens funktionalitet
FEATURES = metadata["features"]
TICKERS = metadata["tickers"]
NUMERIC_FEATURES = [name for name in FEATURES if name != "Ticker"]


def create_token(username):
    
    
    payload = {
        "sub": username,
        "exp": datetime.now(timezone.utc) + timedelta(hours=1)
    }
    return jwt.encode(payload, JWT_SECRET, algorithm="HS256")


def token_required(function):
    @wraps(function)
    def wrapper(*args, **kwargs):
        header = request.headers.get("Authorization", "")

        if not header.startswith("Bearer "):
            return jsonify({"error": "Bearer-token saknas."}), 401

        token = header.split(" ", 1)[1]

        try:
            jwt.decode(token, JWT_SECRET, algorithms=["HS256"])
        except jwt.ExpiredSignatureError:
            return jsonify({"error": "Token har gått ut."}), 401
        except jwt.InvalidTokenError:
            return jsonify({"error": "Ogiltig token."}), 401

        return function(*args, **kwargs)
    return wrapper


def validate_observation(data):
    if not isinstance(data, dict):
        return None, "Observationen måste vara ett JSON-objekt."
# Kontrollera att alla nödvändiga fält finns i observationen
    missing = [feature for feature in ["Ticker", *NUMERIC_FEATURES] if feature not in data]
    if missing:
        return None, f"Saknade fält: {missing}"

    if data["Ticker"] not in TICKERS:
        return None, f"Ticker måste vara någon av: {TICKERS}"

    row = {"Ticker": data["Ticker"]}

    for feature in NUMERIC_FEATURES:
        value = data[feature]

        if isinstance(value, bool):
            return None, f"Fältet '{feature}' måste vara numeriskt."

        try:
            number = float(value)
        except (TypeError, ValueError):
            return None, f"Fältet '{feature}' måste vara numeriskt."

        if not pd.notna(number) or number in (float("inf"), float("-inf")):
            return None, f"Fältet '{feature}' måste vara ett ändligt tal."

        row[feature] = number

    return row, None


@app.get("/health")
def health():
    return jsonify({"status": "ok", "model_loaded": True})


def completed_daily_history(hist, metadata, now):
    regular_end = metadata.get("currentTradingPeriod", {}).get("regular", {}).get("end")
    if regular_end is None:
        return hist

    regular_end = pd.Timestamp(regular_end)
    session_day = regular_end.normalize()
    if now < regular_end:
        return hist.loc[hist.index < session_day]

    market_time = metadata.get("regularMarketTime")
    market_price = metadata.get("regularMarketPrice")
    if market_time is None or market_price is None or session_day not in hist.index:
        return hist

    market_time = pd.Timestamp(market_time)
    if (
        market_time.normalize() == session_day
        and market_time >= regular_end
        and isfinite(market_price)
        and market_price > 0
        and not isfinite(hist.at[session_day, "Adj Close"])
    ):
        hist = hist.copy()
        hist.at[session_day, "Adj Close"] = market_price
    return hist


@app.get("/current-data")
def current_data():
    ticker = request.args.get("ticker", "AAPL").upper()
    
    if ticker not in TICKERS:
        return jsonify({"error": f"Ticker måste vara någon av: {TICKERS}"}), 400
    
    try:
        stock = yf.Ticker(ticker)
        for period in ("3mo", "6mo"):
            hist = stock.history(period=period, interval="1d", auto_adjust=False, timeout=8)
            if hist.empty:
                continue

            hist = completed_daily_history(hist, stock.history_metadata, pd.Timestamp.now(tz="UTC"))
            close = hist["Adj Close"]
            valid_close = (close > 0) & (close < float("inf"))
            hist = hist.loc[valid_close].sort_index()
            if len(hist) >= 3:
                break
        else:
            return jsonify({
                "error": f"Yahoo Finance saknar tillräcklig kursdata för {ticker} just nu."
            }), 502
        # Extrahera den senaste kursinformationen och beräkna relevanta indikatorer
        close = hist["Adj Close"]
        latest = hist.iloc[-1]
        adj_close = float(close.iloc[-1])
        prev_adj_close = float(close.iloc[-2])
        daily_return = (adj_close - prev_adj_close) / prev_adj_close

        # Beräkna avkastning i tidsordning, med 21 kurser för 20 förändringar.
        volatility = float(close.tail(21).pct_change().std())
        values = {
            "Adj Close": adj_close,
            "Volume": float(latest["Volume"]),
            "Daily_Return": round(daily_return, 6),
            "MA_20": round(float(close.tail(20).mean()), 2),
            "MA_50": round(float(close.tail(50).mean()), 2),
            "Volatility_20": round(volatility, 6),
        }
        if not all(isfinite(value) for value in values.values()):
            return jsonify({"error": f"Ofullständiga kursdata för {ticker}."}), 502

        values["Volume"] = int(values["Volume"])
        return jsonify({"ticker": ticker, **values, "timestamp": str(latest.name)})

    except Exception as e:
        return jsonify({"error": f"Kunde inte hämta data: {str(e)}"}), 500


@app.get("/model-info")
def model_info():
    return jsonify(metadata)


@app.post("/login")
def login():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Skicka ett JSON-objekt."}), 400

    if (data.get("username") != API_USERNAME or
            data.get("password") != API_PASSWORD):
        return jsonify({"error": "Fel användarnamn eller lösenord."}), 401

    return jsonify({
        "access_token": create_token(API_USERNAME),
        "token_type": "Bearer",
        "expires_in": 3600
    })


@app.post("/predict")
@token_required
def predict():
    data = request.get_json(silent=True)

    if data is None:
        return jsonify({"error": "Skicka giltig JSON."}), 400

    row, error = validate_observation(data)
    if error:
        return jsonify({"error": error}), 400

    input_data = pd.DataFrame([row], columns=FEATURES)
    result = float(model.predict(input_data)[0])

    return jsonify({
        "ticker": row["Ticker"],
        "predicted_next_adj_close": round(result, 4),
        "currency": "USD",
        "model": metadata["model_name"],
        "target": metadata["target"]
    })


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
