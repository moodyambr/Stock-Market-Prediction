// JWT sparas endast i minnet och försvinner när sidan laddas om.
let token = null;
const $ = id => document.getElementById(id);
let features = [];

// Standardvärden för auto-fill (fallback)
const defaultValues = {
    Open: 150,
    High: 155,
    Low: 148,
    Close: 152,
    'Adj Close': 152,
    Volume: 50000000,
    Previous_Adj_Close: 151,
    Daily_Return: 0.01,
    MA_20: 150.5,
    MA_50: 149.8,
    Volatility_20: 0.015
};

// Skapa ett numeriskt fält för varje feature i modellen.
function renderFeatureFields() {
    features.forEach(name => {
        const label = document.createElement('label');
        label.textContent = name;
        const input = document.createElement('input');
        input.id = name;
        input.type = 'number';
        input.step = 'any';
        input.required = true;
        input.value = defaultValues[name];
        label.append(input);
        $('features').append(label);
    });
}

// Hämta aktuell data från Yahoo Finance
async function loadCurrentData(ticker) {
    try {
        $('requestStatus').textContent = `Hämtar data för ${ticker}...`;
        $('requestStatus').className = '';
        
        const response = await fetch(`/current-data?ticker=${ticker}`);
        const data = await response.json();
        
        if (!response.ok) {
            throw new Error(data.error || 'Kunde inte hämta data');
        }
        
        // Fyll alla celler med verklig data
        features.forEach(name => {
            if (data[name] !== undefined) {
                $(name).value = data[name];
            }
        });
        
        $('requestStatus').textContent = `✅ Senaste tillgängliga stängningskurs för ${ticker} (${data.timestamp.slice(0, 10)})`;
        $('requestStatus').className = 'success';
    } catch (error) {
        $('requestStatus').textContent = `⚠️ Kunde inte hämta data: ${error.message} - använder standardvärden`;
        $('requestStatus').className = 'error';
        resetFeatures();
    }
}

// Reset-knapp för att återställa till standardvärden
function resetFeatures() {
    features.forEach(name => {
        $(name).value = defaultValues[name];
    });
}
$('resetFeatures').onclick = resetFeatures;

// Ladda data när sidan startar
window.addEventListener('load', () => {
    run(async () => {
        const response = await fetch('/model-info');
        if (!response.ok) throw new Error('Kunde inte läsa modellens indata.');
        const modelInfo = await response.json();
        features = modelInfo.features.filter(name => name !== 'Ticker');
        renderFeatureFields();
        setToken(token);
        await loadCurrentData($('ticker').value);
    });
});

// Uppdatera data när aktie byter
$('ticker').addEventListener('change', (event) => {
    loadCurrentData(event.target.value);
});

function setToken(value) {
    token = value;
    $('authStatus').textContent = token ? 'Inloggad' : 'Inte inloggad';
    $('predictForm').querySelector('button').disabled = !token || features.length === 0;
}
setToken(null);

// Gemensam funktion för alla API-anrop.
async function api(path, method = 'GET', body = null, protectedRoute = false) {
    const headers = {};
    if (body !== null) headers['Content-Type'] = 'application/json';
    if (protectedRoute) {
        if (!token) throw new Error('Logga in först.');
        headers.Authorization = `Bearer ${token}`;
    }
    $('requestStatus').textContent = `${method} ${path} – skickar...`;
    $('requestStatus').className = '';
    const response = await fetch(path, {
        method, headers,
        body: body === null ? undefined : JSON.stringify(body)
    });
    const data = await response.json();
    // Visa inte JWT-token i svarsrutan.
    const visible = { ...data };
    if (visible.access_token) visible.access_token = '[dold]';
    $('response').textContent = JSON.stringify(visible, null, 2);
    
    // Färgkodning: grön för success, röd för error
    if (response.ok) {
        $('requestStatus').textContent = `${method} ${path} – HTTP ${response.status} ✅`;
        $('requestStatus').className = 'success';
    } else {
        $('requestStatus').textContent = `${method} ${path} – HTTP ${response.status} ❌`;
        $('requestStatus').className = 'error';
        // Logga ut endast vid 401 för skyddade endpoints
        if (response.status === 401 && protectedRoute) {
            setToken(null);
        }
    }
    
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
}

// Hantera fel utan att sidan laddas om.
async function run(action) {
    try { await action(); }
    catch (error) { 
        $('requestStatus').textContent += ` | ${error.message}`;
        $('requestStatus').className = 'error';
    }
}

$('loginForm').addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
        setToken(null);
        const data = await api('/login', 'POST', {
            username: $('username').value,
            password: $('password').value
        });
        setToken(data.access_token);
        $('password').value = '';
        scrollToElement('price-prediction');
    });
});
$('logout').onclick = () => { setToken(null); $('response').textContent = '{}'; $('prediction').textContent = '— USD'; $('requestStatus').textContent = 'Utloggad lokalt.'; };
$('health').onclick = () => run(async () => {
  await api('/health');
  scrollToElement('response-section');
});

$('modelInfo').onclick = () => run(async () => {
  await api('/model-info');
  scrollToElement('response-section');
});

// Läs formuläret och omvandla värden till tal.
function observation() {
    if (!$('predictForm').reportValidity()) throw new Error('Fyll i alla features.');
    const data = { Ticker: $('ticker').value };
    features.forEach(name => { data[name] = $(name).valueAsNumber; });
    return data;
}
$('predictForm').addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
        $('prediction').textContent = '— USD';
        const data = await api('/predict', 'POST', observation(), true);
        $('prediction').textContent = `${data.predicted_next_adj_close} ${data.currency}`;
        scrollToElement('result-box');
    });
});

// JÄMFÖR AKTIER MED GRAFER 
let predictionHistory = JSON.parse(localStorage.getItem('predictionHistory')) || [];
let chart = null;

// Spara prediktion i localStorage
function savePrediction(ticker, data) {
    const prediction = {
        ticker: ticker,
        timestamp: new Date().toLocaleString('sv-SE'),
        predicted_price: data.predicted_next_adj_close,
        features: { ...data.features }
    };
    predictionHistory.unshift(prediction); // Lägg längst fram
    if (predictionHistory.length > 20) predictionHistory.pop(); // Behål bara 20 senaste
    localStorage.setItem('predictionHistory', JSON.stringify(predictionHistory));
    renderHistory();
}

// Spara features när vi hämtar data från Yahoo Finance
function saveFeaturesToPrediction(ticker, features) {
    if (predictionHistory.length === 0 || predictionHistory[0].ticker !== ticker) {
        return;
    }
    predictionHistory[0].features = features;
    localStorage.setItem('predictionHistory', JSON.stringify(predictionHistory));
}

// Uppdatera predict-formuläret för att spara historik
const originalPredictSubmit = $('predictForm').onsubmit;
$('predictForm').addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
        $('prediction').textContent = '— USD';
        const data = await api('/predict', 'POST', observation(), true);
        $('prediction').textContent = `${data.predicted_next_adj_close} ${data.currency}`;
        
        // Spara prediktion med features
        const currentFeatures = {};
        features.forEach(name => {
            currentFeatures[name] = $(name).valueAsNumber;
        });
        
        savePrediction(data.ticker, {
            predicted_next_adj_close: data.predicted_next_adj_close,
            features: currentFeatures
        });
    });
});

// Nödvändiga features för aktie-jämförelse
const keyFeatures = ['Adj Close', 'MA_20', 'MA_50', 'Volume', 'Daily_Return', 'Volatility_20'];

// Visualisera två aktiers performance som scoreboard
async function compareActies() {
    const tickerA = $('compareTickerA').value;
    const tickerB = $('compareTickerB').value;
    
    if (tickerA === tickerB) {
        alert('Välj två olika aktier!');
        return;
    }
    
    try {
        $('requestStatus').textContent = `Hämtar data för ${tickerA} och ${tickerB}...`;
        
        // Hämta data för båda aktierna
        const [resA, resB] = await Promise.all([
            fetch(`/current-data?ticker=${tickerA}`).then(r => r.json()),
            fetch(`/current-data?ticker=${tickerB}`).then(r => r.json())
        ]);
        
        if (resA.error || resB.error) {
            throw new Error(resA.error || resB.error);
        }
        
        // Beräkna performance metrics
        const metricsA = getPerformanceMetrics(resA);
        const metricsB = getPerformanceMetrics(resB);
        
        // Rita performance scoreboard
        $('chartsContainer').style.display = 'block';
        renderPerformanceBoard(tickerA, tickerB, metricsA, metricsB);
        
        $('requestStatus').textContent = `✅ Jämföring färdig: ${tickerA} vs ${tickerB}`;
        $('requestStatus').className = 'success';
        
    } catch (error) {
        $('requestStatus').textContent = `❌ Kunde inte hämta data: ${error.message}`;
        $('requestStatus').className = 'error';
    }
}

function getPerformanceMetrics(data) {
    const price = data['Adj Close'];
    const ma20 = data['MA_20'];
    const ma50 = data['MA_50'];
    const volume = data['Volume'];
    const dailyReturn = data['Daily_Return'];
    const volatility = data['Volatility_20'];
    
    // Trend: upp/ned/stabil baserat på MA
    let trend = 'Stabil';
    if (ma20 > ma50) trend = '📈 Upptrend';
    else if (ma20 < ma50) trend = '📉 Nedtrend';
    
    // Volatilitet-nivå
    let volatilityLevel = 'Låg';
    if (volatility > 0.03) volatilityLevel = 'Hög';
    else if (volatility > 0.015) volatilityLevel = 'Medel';
    
    // Daglig avkastning
    const returnStr = (dailyReturn * 100).toFixed(2);
    const returnColor = dailyReturn > 0 ? '#34d399' : '#ef4444';
    
    return {
        price: price.toFixed(2),
        trend,
        volatilityLevel,
        volatility: (volatility * 100).toFixed(3),
        volume: (volume / 1000000).toFixed(1),
        dailyReturn: returnStr,
        returnColor,
        ma20: ma20.toFixed(2),
        ma50: ma50.toFixed(2),
        priceForChart: price,
        volumeForChart: volume,
        volatilityForChart: volatility * 100
    };
}

function renderPerformanceBoard(tickerA, tickerB, metricsA, metricsB) {
    // Normalisera för jämförelse i grafen
    const maxPrice = Math.max(parseFloat(metricsA.price), parseFloat(metricsB.price));
    const maxVolume = Math.max(metricsA.volumeForChart, metricsB.volumeForChart);
    
    const priceA = (parseFloat(metricsA.price) / maxPrice) * 100;
    const priceB = (parseFloat(metricsB.price) / maxPrice) * 100;
    const volumeA = (metricsA.volumeForChart / maxVolume) * 100;
    const volumeB = (metricsB.volumeForChart / maxVolume) * 100;
    
    const boardHTML = `
        <div style="margin-top: 20px;">
            <div style="background: white; border: 1px solid var(--border); border-radius: 12px; padding: 24px; margin-bottom: 24px;">
                <h3 style="margin: 0 0 20px; font-size: 18px;">📊 Jämförelse: ${tickerA} vs ${tickerB}</h3>
                
                <!-- Pris jämförelse -->
                <div style="margin-bottom: 24px;">
                    <strong style="display: block; margin-bottom: 12px; font-size: 14px;">Aktiekurs</strong>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 20px;">
                        <div>
                            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px;">
                                <span style="font-weight: 600; width: 50px;">${tickerA}</span>
                                <div style="background: #0071e3; height: 24px; border-radius: 4px; width: ${priceA}%; min-width: 20px;"></div>
                                <span style="font-size: 12px; white-space: nowrap;">$${metricsA.price}</span>
                            </div>
                        </div>
                        <div>
                            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px;">
                                <span style="font-weight: 600; width: 50px;">${tickerB}</span>
                                <div style="background: #f59e0b; height: 24px; border-radius: 4px; width: ${priceB}%; min-width: 20px;"></div>
                                <span style="font-size: 12px; white-space: nowrap;">$${metricsB.price}</span>
                            </div>
                        </div>
                    </div>
                </div>
                
                <!-- Volym jämförelse -->
                <div style="margin-bottom: 24px;">
                    <strong style="display: block; margin-bottom: 12px; font-size: 14px;">Handelsvolym</strong>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 20px;">
                        <div>
                            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px;">
                                <span style="font-weight: 600; width: 50px;">${tickerA}</span>
                                <div style="background: #0071e3; height: 20px; border-radius: 4px; width: ${volumeA}%; min-width: 20px;"></div>
                                <span style="font-size: 12px; white-space: nowrap;">${metricsA.volume}M</span>
                            </div>
                        </div>
                        <div>
                            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px;">
                                <span style="font-weight: 600; width: 50px;">${tickerB}</span>
                                <div style="background: #f59e0b; height: 20px; border-radius: 4px; width: ${volumeB}%; min-width: 20px;"></div>
                                <span style="font-size: 12px; white-space: nowrap;">${metricsB.volume}M</span>
                            </div>
                        </div>
                    </div>
                </div>
                
                <!-- Info cards -->
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-top: 20px;">
                    <div style="background: #f0f9ff; border-left: 3px solid #0071e3; padding: 12px; border-radius: 6px;">
                        <strong style="display: block; margin-bottom: 8px;">${tickerA}</strong>
                        <div style="font-size: 12px; line-height: 1.6;">
                            <div>Trend: ${metricsA.trend}</div>
                            <div>Volatilitet: ${metricsA.volatilityLevel}</div>
                            <div style="color: ${metricsA.returnColor};">Daglig förändring: ${metricsA.dailyReturn}%</div>
                        </div>
                    </div>
                    <div style="background: #fffbf0; border-left: 3px solid #f59e0b; padding: 12px; border-radius: 6px;">
                        <strong style="display: block; margin-bottom: 8px;">${tickerB}</strong>
                        <div style="font-size: 12px; line-height: 1.6;">
                            <div>Trend: ${metricsB.trend}</div>
                            <div>Volatilitet: ${metricsB.volatilityLevel}</div>
                            <div style="color: ${metricsB.returnColor};">Daglig förändring: ${metricsB.dailyReturn}%</div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
    
    $('chartsContainer').innerHTML = boardHTML;
}

// Visa prediktionshistorik
function renderHistory() {
    if (predictionHistory.length === 0) {
        $('historyContainer').style.display = 'none';
        return;
    }
    
    $('historyContainer').style.display = 'block';
    const historyHTML = predictionHistory.map((pred, idx) => `
        <div class="history-item">
            <strong>${pred.ticker}</strong> - ${pred.timestamp}<br>
            Prognos: <strong>$${pred.predicted_price.toFixed(2)}</strong>
        </div>
    `).join('');
    
    $('history').innerHTML = historyHTML;
}

$('compareLoad').onclick = compareActies;
$('clearHistory').onclick = () => {
    if (confirm('Rensa all prediktionshistorik?')) {
        predictionHistory = [];
        localStorage.removeItem('predictionHistory');
        renderHistory();
        $('requestStatus').textContent = '✅ Historik raderad';
        $('requestStatus').className = 'success';
        scrollToElement('history-section');
    }
};

// Scroll to element helper function
function scrollToElement(elementId) {
    const element = $(elementId);
    if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}

// Visa historik när sidan laddar
renderHistory();
