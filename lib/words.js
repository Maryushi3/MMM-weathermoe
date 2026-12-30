"use strict";
// Icons and words (guide, section 7), English and Polish.

const EPS = 1e-9; // sums of weights like 1/51 miss a round limit by a hair

/** Halves go up, and never "-0". */
function round (x) {
	const r = Math.floor(x + 0.5);
	return r === 0 ? 0 : r;
}
const deg = (x) => `${round(x)}°`;

// The guide names icons by emoji, the mirror draws these files.
const ICON_FILE = {
	"⛈️": "storm",
	"🌨️": "snow",
	"🌧️": "rain",
	"🌦️": "showers",
	"💧": "drizzle",
	"🌤️": "mostly-sunny",
	"⛅": "partly",
	"☀️": "sun",
	"🌙": "moon",
	"☁️": "cloud"
};

const CONFIDENCE = {
	high: { en: "experts agree", pl: "eksperci zgodni" },
	medium: { en: "experts roughly agree", pl: "eksperci mniej więcej zgodni" },
	low: { en: "experts disagree", pl: "eksperci się kłócą" },
	none: { en: "agreement unknown", pl: "zgodność nieznana" }
};

/** 7.1 */
function icon ({ cloud, wet, drizzle, snow, storm, temp, day }) {
	const known = snow !== null && snow !== undefined;
	const snowy = known ? snow >= 0.25 - EPS : temp !== null && temp !== undefined && temp <= 0.5;
	const make = (kind, emoji, en, pl) => ({ icon: emoji, kind, en, pl });
	if (storm >= 0.25 - EPS) return make("storm", "⛈️", "Thunderstorms possible", "Możliwe burze");
	if (wet >= 0.6 - EPS) {
		return snowy ? make("snow", "🌨️", "Snow likely", "Prawdopodobny śnieg") : make("rain", "🌧️", "Rain likely", "Prawdopodobny deszcz");
	}
	if (wet >= 0.3 - EPS) {
		return snowy
			? make("snow", "🌨️", "Snow possible", "Możliwy śnieg")
			: make("rain", day ? "🌦️" : "🌧️", "Showers possible", "Możliwe przelotne opady");
	}
	if (known && snow >= 0.1 - EPS) return make("snow", "🌨️", "Snow possible", "Możliwy śnieg");
	if (drizzle >= 0.25 - EPS) return make("drizzle", "💧", "Drizzle possible", "Możliwa mżawka");
	if (cloud === null || cloud === undefined) return make("partly", day ? "🌤️" : "🌙", "", "");
	if (cloud < 20) return day ? make("sunny", "☀️", "Sunny", "Słonecznie") : make("sunny", "🌙", "Clear", "Bezchmurnie");
	if (cloud < 45) {
		return day
			? make("partly", "🌤️", "Mostly sunny", "Przeważnie słonecznie")
			: make("partly", "🌙", "Mostly clear", "Przeważnie bezchmurnie");
	}
	if (cloud < 75) return make("partly", day ? "⛅" : "☁️", "Partly cloudy", "Pochmurno z przejaśnieniami");
	return make("cloudy", "☁️", "Cloudy", "Pochmurno");
}

/** 7.2 */
function verdict ({ wet, drizzle, snow }) {
	const sn = snow || 0;
	const snowy = sn >= 0.5 - EPS;
	const make = (emoji, en, pl) => ({ icon: emoji, en, pl });
	if (wet >= 0.7 - EPS) return snowy ? make("🌨️", "Snow expected", "Spodziewany śnieg") : make("🌧️", "Rain expected", "Spodziewany deszcz");
	if (wet >= 0.4 - EPS) return make("🌦️", "Maybe, forecasts split", "Być może, prognozy podzielone");
	if (wet >= 0.15 - EPS) {
		if (drizzle >= 0.1 - EPS) return make("🌦️", "Small risk of rain or drizzle", "Małe ryzyko deszczu lub mżawki");
		if (snowy) return make("🌨️", "Small risk of snow", "Małe ryzyko śniegu");
		return make("🌤️", "Probably dry, small risk", "Raczej sucho, małe ryzyko");
	}
	if (sn >= 0.1 - EPS) return make("🌨️", "Small risk of snow", "Małe ryzyko śniegu");
	if (drizzle >= 0.1 - EPS) return make("💧", "No real rain, drizzle possible", "Bez prawdziwego deszczu, możliwa mżawka");
	return make("☀️", "Dry", "Sucho");
}

const RAIN = {
	en: {
		what: { rain: "rain", snow: "snow", mix: "rain or snow" },
		dry: "dry",
		from: (t) => `from ${t}`,
		now: "from now",
		drizzle: (when) => `drizzle possible ${when}`,
		little: (when) => `a little rain ${when}`,
		likely: (what, when) => `${RAIN.en.what[what]} ${when}`,
		maybe: (what, when) => `maybe ${RAIN.en.what[what]} ${when}`,
		small: (what, t) => `small risk of ${RAIN.en.what[what]} ${t === null ? "right now" : `around ${t}`}`,
		amount: (mm) => `, about ${mm} mm`,
		count: (n) => ` (${n} of 10 forecasts)`,
		storms: (when) => `, storms possible ${when}`
	},
	pl: {
		dry: "sucho",
		from: (t) => `od ${t}`,
		now: "od teraz",
		drizzle: (when) => `możliwa mżawka ${when}`,
		little: (when) => `trochę deszczu ${when}`,
		likely: (what, when) => `${{ rain: "deszcz", snow: "śnieg", mix: "deszcz lub śnieg" }[what]} ${when}`,
		maybe: (what, when) => `${{ rain: "możliwy deszcz", snow: "możliwy śnieg", mix: "możliwy deszcz lub śnieg" }[what]} ${when}`,
		small: (what, t) => `małe ryzyko ${{ rain: "deszczu", snow: "śniegu", mix: "deszczu lub śniegu" }[what]} ${t === null ? "teraz" : `około ${t}`}`,
		amount: (mm) => `, około ${mm} mm`,
		count: (n) => ` (${n} na 10 prognoz)`,
		storms: (when) => `, możliwe burze ${when}`
	}
};

/** 7.3. rows: [{ label: "HH:MM", now, wet, drizzle, snow, storm, mm }] */
function rainWords (kind, rows, lang) {
	const w = RAIN[lang];
	const when = (row) => (row.now ? w.now : w.from(row.label));
	const wetIcon = kind === "rain" || kind === "snow" || kind === "storm";
	let peak = rows[0];
	for (const r of rows) if (r.wet > peak.wet + EPS) peak = r;

	if (peak.wet < 0.15 - EPS && !wetIcon) {
		const d = rows.find((r) => r.drizzle >= 0.1 - EPS);
		return d ? w.drizzle(when(d)) : w.dry;
	}
	const what = (peak.snow || 0) >= 0.5 - EPS ? "snow" : kind === "snow" ? "mix" : "rain";
	const start = rows.find((r) => r.wet >= Math.max(0.4, 0.8 * peak.wet) - EPS) || peak;
	let text;
	if (!wetIcon && peak.wet >= 0.4 - EPS) text = w.little(when(start));
	else if (peak.wet >= 0.7 - EPS) text = w.likely(what, when(start));
	else if (peak.wet >= 0.4 - EPS) text = w.maybe(what, when(start));
	else text = w.small(what, start.now ? null : start.label);

	const amount = rows.reduce((s, r) => s + (r.wet >= 0.4 - EPS ? r.mm : 0), 0);
	if (amount >= 0.2 - EPS) text += w.amount((Math.floor(amount * 10 + 0.5 + EPS) / 10).toFixed(1));
	const n = round(10 * peak.wet + EPS);
	if (n > 0) text += w.count(n);
	if (kind === "storm") {
		const s = rows.find((r) => r.storm >= 0.25 - EPS);
		if (s) text += w.storms(when(s));
	}
	return text;
}

const TREND = {
	en: {
		now: (x) => `${x}° now`,
		up: (x, t, last) => `up to ${x}° ${last ? "by" : "at"} ${t}`,
		down: (x, t, last) => `down to ${x}° ${last ? "by" : "at"} ${t}`,
		end: (x, t) => `${x}° by ${t}`,
		around: (x) => `around ${x}°`,
		whole: (lo, hi, t) => `${lo}° to ${hi}°, warmest at ${t}`
	},
	pl: {
		now: (x) => `teraz ${x}°`,
		up: (x, t) => `wzrost do ${x}° o ${t}`,
		down: (x, t) => `spadek do ${x}° o ${t}`,
		end: (x, t) => `${x}° o ${t}`,
		around: (x) => `około ${x}°`,
		whole: (lo, hi, t) => `od ${lo}° do ${hi}°, najcieplej o ${t}`
	}
};

/** 7.4, a line that starts now. points: [{ temp, label }] from now_hour on, the end included. */
function trendWords (points, lang) {
	const w = TREND[lang];
	const v = points.map((p) => round(p.temp));
	const last = v.length - 1;
	const hi = v.indexOf(Math.max(...v));
	const lo = v.indexOf(Math.min(...v));
	let prev = v[0];
	let step = 0;
	const parts = [];
	for (const i of [hi, lo].filter((x) => x !== 0).sort((a, b) => a - b)) {
		if (Math.abs(v[i] - prev) < 2) continue;
		parts.push(w[v[i] > prev ? "up" : "down"](v[i], points[i].label, i === last));
		prev = v[i];
		step = i;
	}
	if (!parts.length) return w.around(v[0]);
	if (step < last && Math.abs(v[last] - prev) >= 2) parts.push(w.end(v[last], points[last].label));
	return [w.now(v[0]), ...parts].join(", ");
}

/** 7.4, a whole day. */
function wholeDayWords (low, high, warmest, lang) {
	const lo = round(low);
	const hi = round(high);
	return lo === hi ? TREND[lang].around(hi) : TREND[lang].whole(lo, hi, warmest);
}

const NAMES = {
	today: { en: "Today", pl: "Dziś" },
	evening: { en: "This evening", pl: "Dziś wieczorem" },
	tonight: { en: "Tonight", pl: "Dziś w nocy" },
	tomorrow: { en: "Tomorrow", pl: "Jutro" }
};

/** The table of 7.4. until: "midnight" | "six" | "day" */
function lines (localHour) {
	const night = localHour >= 21 || localHour < 4;
	const first = night ? ["tonight", "six"] : localHour >= 17 ? ["evening", "midnight"] : ["today", "midnight"];
	const second = localHour < 4 ? ["today", "midnight"] : ["tomorrow", "day"];
	return [first, second].map(([name, until]) => ({ name, until }));
}

const SKY_LEVEL = {
	"Drizzle possible": 1,
	"Showers possible": 2,
	"Snow possible": 2,
	"Thunderstorms possible": 2,
	"Rain likely": 3,
	"Snow likely": 3
};
const RAIN_LEVEL = { "probably dry": 0, "drizzle possible": 1, "maybe rain": 2, "snow possible": 2, "rain expected": 3, "snow expected": 3 };

/** 7.6: may these short rain words (English) stand beside these sky words (English)? */
function rainWordsAdd (sky, rain) {
	if (rain === "dry") return false;
	const s = SKY_LEVEL[sky];
	if (s === undefined) return true;
	return RAIN_LEVEL[rain] > s
		|| (rain.includes("snow") && !sky.includes("Snow"))
		|| (rain === "rain expected" && sky.includes("Snow"));
}

const TEXT = {
	en: {
		weather: "Weather",
		feels: (x) => `feels like ${x}°`,
		day: "24 h",
		dry: "dry",
		ofTen: (n) => `${n} of 10`,
		old: (h) => `${h} h old`,
		noData: "no data",
		waiting: "waiting for the forecast",
		experts: (a, b) => `Only ${a} of your ${b} experts answered.`,
		count: (n, snowy) => `${snowy ? "snow" : "rain"} ${n} of 10`,
		drizzle: "drizzle?",
		wind: (x, max, u) => `wind ${x} ${u}, max ${max} ${u} in 24 h`,
		windShort: (x, max, u) => `wind ${x}, max ${max} ${u}`,
		sunrise: (t) => `sunrise ${t}`,
		sunset: (t) => `sunset ${t}`,
		missing: (list) => `MMM-weathermoe: please set ${list} in config.js`,
		zones: "MMM-weathermoe: this system has no time zone support"
	},
	pl: {
		weather: "Pogoda",
		feels: (x) => `odczuwalna ${x}°`,
		day: "24 h",
		dry: "sucho",
		ofTen: (n) => `${n} na 10`,
		old: (h) => `sprzed ${h} h`,
		noData: "brak danych",
		waiting: "czekam na prognozę",
		experts: (a, b) => `Odpowiedziało tylko ${a} z ${b} twoich ekspertów.`,
		count: (n, snowy) => `${snowy ? "śnieg" : "deszcz"} ${n} z 10`,
		drizzle: "mżawka?",
		wind: (x, max, u) => `wiatr ${x} ${u}, maks. ${max} ${u} w 24 h`,
		windShort: (x, max, u) => `wiatr ${x}, maks. ${max} ${u}`,
		sunrise: (t) => `wschód słońca ${t}`,
		sunset: (t) => `zachód słońca ${t}`,
		missing: (list) => `MMM-weathermoe: ustaw ${list} w config.js`,
		zones: "MMM-weathermoe: ten system nie obsługuje stref czasowych"
	}
};

module.exports = { EPS, round, deg, ICON_FILE, CONFIDENCE, icon, verdict, rainWords, trendWords, wholeDayWords, lines, NAMES, rainWordsAdd, TEXT };
