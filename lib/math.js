"use strict";
// Consensus, confidence and days (guide, sections 5 and 6). Plain functions only.
//
// A forecast is { source, kind: "model" | "member", vars: { temp: { t0, v: [..] }, ... } }.
// t0 is the UTC second of v[0], one value per hour, null = no value.

const { HOUR, local } = require("./time");

const K_HOUR = { temp: 6, feels: 7, wind: 12, cloud: 60, precip: 2, pressure: 6 };
const K_DAY = { wind: 15, cloud: 50, pressure: 6 };
const VARS = ["temp", "feels", "precip", "wind", "cloud", "pressure", "code"];

function at (forecast, name, t) {
	const s = forecast.vars[name];
	if (!s) return null;
	const v = s.v[(t - s.t0) / HOUR];
	return v === undefined ? null : v;
}

/** 5.1. Returns the forecasts that stay. The hours are the whole 7-day window. */
function dropClones (forecasts, hours) {
	const kept = [];
	const temps = new Map();
	return forecasts.filter((f) => {
		if (f.kind !== "model") return true;
		const mine = hours.map((t) => at(f, "temp", t));
		if (mine.every((x) => x === null)) return true;
		const clone = kept.some((k) => {
			const other = temps.get(k);
			let n = 0;
			let sum = 0;
			let max = 0;
			for (let i = 0; i < mine.length; i++) {
				if (mine[i] === null || other[i] === null) continue;
				const d = Math.abs(mine[i] - other[i]);
				n++;
				sum += d;
				if (d > max) max = d;
			}
			return n >= 12 && sum / n < 0.25 && max < 0.35;
		});
		if (clone) return false;
		kept.push(f);
		temps.set(f, mine);
		return true;
	});
}

/** 5.2. votes: [{ f, value }] with real values only. An ensemble is one vote in total. */
function weigh (votes) {
	const runs = new Map();
	for (const { f } of votes) if (f.kind === "member") runs.set(f.source, (runs.get(f.source) || 0) + 1);
	return votes.map(({ f, value }) => ({ value, w: f.kind === "member" ? 1 / runs.get(f.source) : 1 }));
}

/** 5.3 */
function quantiles (weighted, qs) {
	const s = [...weighted].sort((a, b) => a.value - b.value);
	const total = s.reduce((sum, x) => sum + x.w, 0);
	let before = 0;
	const x = s.map(({ w }) => {
		const mid = (before + w / 2) / total;
		before += w;
		return mid;
	});
	const last = s.length - 1;
	return qs.map((q) => {
		if (q <= x[0]) return s[0].value;
		if (q >= x[last]) return s[last].value;
		let i = 1;
		while (x[i] < q) i++;
		return s[i - 1].value + (s[i].value - s[i - 1].value) * (q - x[i - 1]) / (x[i] - x[i - 1]);
	});
}

function pool (votes) {
	const weighted = weigh(votes);
	const [p10, p50, p90] = quantiles(weighted, [0.1, 0.5, 0.9]);
	return { p10, p50, p90, weighted };
}

function shareOf (weighted, test) {
	let yes = 0;
	let total = 0;
	for (const { value, w } of weighted) {
		total += w;
		if (test(value)) yes += w;
	}
	return yes / total;
}

function votesAt (forecasts, name, t) {
	const votes = [];
	for (const f of forecasts) {
		const value = at(f, name, t);
		if (value !== null) votes.push({ f, value });
	}
	return votes;
}

/** 5.4, one variable at one hour. null when nobody has a value. */
function hour (forecasts, name, t) {
	const votes = votesAt(forecasts, name, t);
	if (!votes.length) return null;
	const { p10, p50, p90, weighted } = pool(votes);
	const out = { p10, p50, p90, conf: 100 * Math.exp(-(p90 - p10) / K_HOUR[name]) };
	if (name === "precip") {
		out.share = shareOf(weighted, (v) => v >= 0.1);
		out.conf = 0.7 * 100 * Math.abs(2 * out.share - 1) + 0.3 * out.conf;
	}
	if (votes.length < 2) out.conf = null;
	return out;
}

/** 5.4, the shares of the weather codes. */
function codes (forecasts, t) {
	const votes = votesAt(forecasts, "code", t);
	if (!votes.length) return { drizzle: 0, snow: null, storm: 0 };
	const w = weigh(votes);
	return {
		drizzle: shareOf(w, (c) => c >= 51 && c <= 57),
		snow: shareOf(w, (c) => (c >= 71 && c <= 77) || c === 85 || c === 86),
		storm: shareOf(w, (c) => c >= 95)
	};
}

/** 5.5 */
function level (conf) {
	if (conf === null || conf === undefined) return "none";
	return conf >= 70 ? "high" : conf >= 40 ? "medium" : "low";
}

function tempConf (width) {
	if (width <= 3) return 70 + 30 * (1 - width / 3);
	if (width <= 5) return 70 - 30 * (width - 3) / 2;
	return 40 * Math.exp(-(width - 5) / 2);
}

const AGGREGATE = {
	high: ["temp", (v) => Math.max(...v)],
	low: ["temp", (v) => Math.min(...v)],
	feelsHigh: ["feels", (v) => Math.max(...v)],
	feelsLow: ["feels", (v) => Math.min(...v)],
	wind: ["wind", (v) => Math.max(...v)],
	rain: ["precip", (v) => v.reduce((a, b) => a + b, 0)],
	cloud: ["cloud", (v) => v.reduce((a, b) => a + b, 0) / v.length],
	pressure: ["pressure", (v) => v.reduce((a, b) => a + b, 0) / v.length]
};

/**
 * Section 6 for one bucket of hours. readings: the hours of temp, wind and so on,
 * sums: the hours of rain and codes. They only differ for Tonight.
 */
function bucket (forecasts, readings, sums = readings) {
	const own = {};
	for (const name of VARS) {
		const hours = name === "precip" || name === "code" ? sums : readings;
		own[name] = [];
		for (const f of forecasts) {
			if (!f.vars[name]) continue;
			const v = [];
			const ts = [];
			for (const t of hours) {
				const x = at(f, name, t);
				if (x !== null) {
					v.push(x);
					ts.push(t);
				}
			}
			if (!v.length) continue;
			let step = HOUR;
			if (ts.length > 1) {
				step = Infinity;
				for (let i = 1; i < ts.length; i++) step = Math.min(step, ts[i] - ts[i - 1]);
			}
			own[name].push({ f, v, ts, span: ts[ts.length - 1] - ts[0] + step });
		}
	}

	// The hours of the day, over all variables and sources. 06:00 of Tonight is not one of them.
	const countable = new Set(sums);
	const seen = new Set();
	for (const name of VARS) for (const o of own[name]) for (const t of o.ts) if (countable.has(t)) seen.add(t);
	const out = { hours: seen.size };

	for (const name of VARS) {
		const longest = Math.max(0, ...own[name].map((o) => o.span));
		const most = Math.max(0, ...own[name].map((o) => o.v.length));
		own[name] = own[name].filter((o) => o.span >= 0.75 * longest && (name !== "precip" || o.v.length >= 0.8 * most));
	}

	for (const [key, [name, fold]] of Object.entries(AGGREGATE)) {
		const votes = own[name].map((o) => ({ f: o.f, value: fold(o.v) }));
		if (!votes.length) {
			out[key] = null;
			continue;
		}
		const { p10, p50, p90, weighted } = pool(votes);
		const r = { p10, p50, p90 };
		if (key === "rain") {
			const limit = Math.max(0.2, out.hours / 24);
			r.share = shareOf(weighted, (v) => v >= limit);
			r.conf = 100 * Math.abs(2 * r.share - 1);
		} else if (name === "temp" || name === "feels") r.conf = tempConf(p90 - p10);
		else r.conf = 100 * Math.exp(-(p90 - p10) / K_DAY[name]);
		if (votes.length < 2) r.conf = null;
		out[key] = r;
	}

	const wet = out.rain ? out.rain.share : 0;
	const parts = [
		[out.high && out.high.conf, 1],
		[out.low && out.low.conf, 1],
		[out.rain && out.rain.conf, Math.min(1, wet / 0.2)]
	].filter(([conf]) => conf !== null && conf !== undefined);
	const weight = parts.reduce((s, [, w]) => s + w, 0);
	out.overall = weight > 0 ? parts.reduce((s, [c, w]) => s + c * w, 0) / weight : null;
	return out;
}

/** Every hour from `from` to `to`, `to` not included. */
function range (from, to) {
	const out = [];
	for (let t = from; t < to; t += HOUR) out.push(t);
	return out;
}

/** Section 6: the local days from now_hour on. Today needs 3 hours, later days 20. */
function days (forecasts, tz, hours) {
	const byDate = new Map();
	for (const t of hours) {
		const { date } = local(tz, t);
		if (!byDate.has(date)) byDate.set(date, []);
		byDate.get(date).push(t);
	}
	const out = [];
	let first = true;
	for (const [date, list] of byDate) {
		const b = bucket(forecasts, list);
		if (b.hours >= (first ? 3 : 20)) out.push({ day: date, list, ...b });
		first = false;
	}
	return out;
}

/** Section 6: Tonight. The 06:00 readings belong to it, the rain filed under 06:00 does not. */
const tonight = (forecasts, from, to) => bucket(forecasts, range(from, to + HOUR), range(from, to));

module.exports = { VARS, at, dropClones, hour, codes, level, bucket, days, tonight, range };
