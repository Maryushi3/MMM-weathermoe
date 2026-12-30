"use strict";
// One parser per source (guide, section 3). Every answer becomes a list of forecasts, see math.js.

const { HOUR, toUtc } = require("./time");

/** The answer does not look as described: a failure worth logging. */
class FormatError extends Error {}
/** The source has nothing for this place: normal. */
class NotCovered extends Error {}

const OM_VARS = {
	temperature_2m: "temp",
	apparent_temperature: "feels",
	precipitation: "precip",
	wind_speed_10m: "wind",
	cloud_cover: "cloud",
	pressure_msl: "pressure",
	weather_code: "code"
};
const END_OF_HOUR = new Set(["precip", "code"]);

const need = (ok, what) => {
	if (!ok) throw new FormatError(what);
};

/** Missing values are never 0. */
const num = (x) => {
	if (x === null || x === undefined || x === "") return null;
	const n = Number(x);
	return Number.isFinite(n) ? n : null;
};

/** Collects readings by UTC hour and turns them into arrays. */
class Builder {
	constructor () {
		this.maps = {};
	}

	/** Readings that are not on a full UTC hour have no place in the hourly grid. */
	put (name, t, value, factor = 1) {
		const n = num(value);
		if (n === null || t % HOUR !== 0) return;
		if (!this.maps[name]) this.maps[name] = new Map();
		if (!this.maps[name].has(t)) this.maps[name].set(t, n * factor);
	}

	/** A total over several hours, split evenly. Hours that already have a value keep it. */
	split (name, start, hours, total) {
		const n = num(total);
		if (n === null || !(hours >= 1)) return;
		for (let i = 0; i < hours; i++) this.put(name, start + i * HOUR, n / hours);
	}

	vars () {
		const out = {};
		for (const [name, map] of Object.entries(this.maps)) {
			const ts = [...map.keys()];
			const t0 = Math.min(...ts);
			const v = new Array((Math.max(...ts) - t0) / HOUR + 1).fill(null);
			for (const [t, x] of map) v[(t - t0) / HOUR] = Math.round(x * 1000) / 1000;
			out[name] = { t0, v };
		}
		return out;
	}
}

function forecast (source, kind, builder) {
	return { source, kind, vars: builder.vars() };
}

function mustHaveTemp (f) {
	need(f.vars.temp, "no temperatures in the answer");
	return [f];
}

const seconds = (text) => {
	const ms = Date.parse(text);
	need(Number.isFinite(ms), `bad time ${text}`);
	return ms / 1000;
};

function omColumns (hourly, suffix) {
	const b = new Builder();
	for (const [column, name] of Object.entries(OM_VARS)) {
		const values = hourly[column + suffix];
		if (!Array.isArray(values)) continue;
		hourly.time.forEach((t, i) => b.put(name, END_OF_HOUR.has(name) ? t - HOUR : t, values[i]));
	}
	return b;
}

function omHourly (answer) {
	need(answer && answer.hourly && Array.isArray(answer.hourly.time), "no hourly.time");
	need(answer.hourly.time.every((t) => typeof t === "number"), "times are not unix seconds");
	return answer.hourly;
}

/** 3.1. A model without votes gives an entry without vars. */
function models (answer, ids) {
	const hourly = omHourly(answer);
	return ids.map((id) => forecast(id, "model", omColumns(hourly, ids.length === 1 ? "" : `_${id}`)));
}

/** 3.1, the next sunrise and sunset come from the first model that has them. */
function sunTimes (answer, ids) {
	const daily = answer.daily || {};
	for (const id of ids) {
		const suffix = ids.length === 1 ? "" : `_${id}`;
		const rise = daily[`sunrise${suffix}`];
		const set = daily[`sunset${suffix}`];
		if (!Array.isArray(rise) || !Array.isArray(set) || !rise.some((x) => num(x) !== null)) continue;
		const out = { rise: [], set: [] };
		rise.forEach((r, i) => {
			const s = set[i];
			// Polar night: both the same. Polar day: exactly 24 hours apart.
			if (num(r) === null || num(s) === null || r === s || Math.abs(s - r) === 24 * HOUR) return;
			out.rise.push(r);
			out.set.push(s);
		});
		return out;
	}
	return { rise: [], set: [] };
}

/** 3.2. The plain columns are the control run, also a member. */
function ensemble (answer, source) {
	const hourly = omHourly(answer);
	const suffixes = [""];
	for (const key of Object.keys(hourly)) {
		const m = /^temperature_2m(_member\d+)$/.exec(key);
		if (m) suffixes.push(m[1]);
	}
	const out = suffixes.map((s) => forecast(source, "member", omColumns(hourly, s))).filter((f) => f.vars.temp);
	if (!out.length) throw new NotCovered("no values");
	return out;
}

function metno (answer) {
	const rows = answer && answer.properties && answer.properties.timeseries;
	need(Array.isArray(rows) && rows.length, "no properties.timeseries");
	const b = new Builder();
	const later = [];
	for (const row of rows) {
		const t = seconds(row.time);
		const d = row.data && row.data.instant && row.data.instant.details;
		need(d, "no instant.details");
		b.put("temp", t, d.air_temperature);
		b.put("wind", t, d.wind_speed, 3.6);
		b.put("cloud", t, d.cloud_area_fraction);
		b.put("pressure", t, d.air_pressure_at_sea_level);
		const one = row.data.next_1_hours;
		const six = row.data.next_6_hours;
		if (one) b.put("precip", t, one.details && one.details.precipitation_amount);
		else if (six) later.push([t, six.details && six.details.precipitation_amount]);
	}
	for (const [t, total] of later) b.split("precip", t, 6, total);
	return mustHaveTemp(forecast("metno", "model", b));
}

function wttr (answer, tz) {
	const days = answer && answer.weather;
	need(Array.isArray(days) && days.length, "no weather");
	const b = new Builder();
	for (const day of days) {
		need(Array.isArray(day.hourly) && (/^\d{4}-\d\d-\d\d$/).test(day.date), "no hourly");
		for (const h of day.hourly) {
			// In half-hour zones the times fall between two UTC hours: the nearest one, :30 goes up.
			const t = Math.floor(toUtc(tz, day.date, Math.floor(Number(h.time) / 100)) / HOUR + 0.5) * HOUR;
			b.put("temp", t, h.tempC);
			b.put("feels", t, h.FeelsLikeC);
			b.put("wind", t, h.windspeedKmph);
			b.put("cloud", t, h.cloudcover);
			b.put("pressure", t, h.pressure);
			// mm per hour, not a total: the same value for each of the 3 hours.
			for (let i = 0; i < 3; i++) b.put("precip", t + i * HOUR, h.precipMM);
		}
	}
	return mustHaveTemp(forecast("wttr", "model", b));
}

function brightsky (answer) {
	need(answer && Array.isArray(answer.weather) && Array.isArray(answer.sources), "no weather or sources");
	const good = new Set(answer.sources.filter((s) => s.observation_type === "forecast").map((s) => s.id));
	const b = new Builder();
	for (const row of answer.weather) {
		if (!good.has(row.source_id)) continue;
		const t = seconds(row.timestamp);
		b.put("temp", t, row.temperature);
		b.put("precip", t - HOUR, row.precipitation);
		b.put("wind", t, row.wind_speed);
		b.put("cloud", t, row.cloud_cover);
		b.put("pressure", t, row.pressure_msl);
	}
	const f = forecast("brightsky", "model", b);
	if (!f.vars.temp) throw new NotCovered("no forecast station near");
	return [f];
}

function smhi (answer) {
	const rows = answer && answer.timeSeries;
	need(Array.isArray(rows) && rows.length, "no timeSeries");
	const b = new Builder();
	for (const row of rows) {
		const t = seconds(row.time);
		const d = row.data;
		need(d, "no data");
		b.put("temp", t, d.air_temperature);
		b.put("wind", t, d.wind_speed, 3.6);
		if (num(d.cloud_area_fraction) >= 0) b.put("cloud", t, d.cloud_area_fraction, 12.5);
		if (num(d.air_pressure_at_mean_sea_level) > 0) b.put("pressure", t, d.air_pressure_at_mean_sea_level);
		const rain = num(d.precipitation_amount_mean);
		if (rain !== null && rain >= 0) {
			const start = seconds(row.intervalParametersStartTime);
			b.split("precip", start, (t - start) / HOUR, rain);
		}
	}
	return mustHaveTemp(forecast("smhi", "model", b));
}

function fmi (xml) {
	need(typeof xml === "string", "no text");
	if (xml.includes("ExceptionReport")) throw new NotCovered("no data here");
	const names = {
		Temperature: ["temp", 1, 0],
		FeelsLike: ["feels", 1, 0],
		WindSpeedMS: ["wind", 3.6, 0],
		TotalCloudCover: ["cloud", 1, 0],
		Precipitation1h: ["precip", 1, HOUR],
		Pressure: ["pressure", 1, 0]
	};
	const b = new Builder();
	const elements = xml.match(/<BsWfs:BsWfsElement[\s\S]*?<\/BsWfs:BsWfsElement>/g) || [];
	const tag = (text, name) => (new RegExp(`<BsWfs:${name}>\\s*([^<]*?)\\s*</BsWfs:${name}>`).exec(text) || [])[1];
	need(elements.length || xml.includes("FeatureCollection"), "no elements");
	for (const e of elements) {
		const spec = names[tag(e, "ParameterName")];
		if (!spec) continue;
		b.put(spec[0], seconds(tag(e, "Time")) - spec[2], tag(e, "ParameterValue"), spec[1]);
	}
	const f = forecast("fmi", "model", b);
	if (!f.vars.temp) throw new NotCovered("no values here");
	return [f];
}

function duration (text) {
	const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?)?$/.exec(text);
	need(m && (m[1] || m[2]), `bad interval ${text}`);
	return Number(m[1] || 0) * 24 + Number(m[2] || 0);
}

function nws (answer) {
	const p = answer && answer.properties;
	need(p && p.temperature && Array.isArray(p.temperature.values), "no properties.temperature");
	const b = new Builder();
	const each = (key, use) => {
		if (!p[key] || !Array.isArray(p[key].values)) return;
		for (const { validTime, value } of p[key].values) {
			const [start, length] = validTime.split("/");
			use(seconds(start), duration(length), value);
		}
	};
	const repeat = (name) => (t, hours, value) => {
		for (let i = 0; i < hours; i++) b.put(name, t + i * HOUR, value);
	};
	each("temperature", repeat("temp"));
	each("apparentTemperature", repeat("feels"));
	each("windSpeed", repeat("wind"));
	each("skyCover", repeat("cloud"));
	each("quantitativePrecipitation", (t, hours, value) => b.split("precip", t, hours, value));
	return mustHaveTemp(forecast("nws", "model", b));
}

module.exports = { FormatError, NotCovered, models, sunTimes, ensemble, metno, wttr, brightsky, smhi, fmi, nws, OM_VARS };
