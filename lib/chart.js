"use strict";
// The chart that replaces the sentences about today and tomorrow: temperature and chance of rain for every hour until tomorrow's midnight.

const T = require("./time");
const W = require("./words");

const { HOUR } = T;
/** From this share of the forecasts on, rain counts as expected. */
const EXPECT = 0.4;
const AHEAD = 12;

/** Amount and share of one part of the chart, by the rules of the rain line. */
function sum (hours) {
	const rows = hours.filter((r) => r.precip);
	if (!rows.length) return { mm: "", count: 0 };
	const amount = rows.reduce((s, r) => s + (r.precip.share >= EXPECT - W.EPS ? r.precip.p50 : 0), 0);
	return {
		mm: amount >= 0.2 - W.EPS ? (Math.floor(amount * 10 + 0.5 + W.EPS) / 10).toFixed(1) : "",
		count: W.round(10 * Math.max(...rows.map((r) => r.precip.share)) + W.EPS)
	};
}

/** row: UTC seconds -> { temp, precip, code } or without temp where no forecast reaches. */
function chart (row, hour0, tz, lang) {
	const today = T.local(tz, hour0).date;
	const [midnight, end] = [1, 2].map((n) => T.toUtc(tz, T.addDays(today, n)));
	const rows = [];
	for (let t = hour0; t < end; t += HOUR) {
		const r = row(t);
		if (!r.temp) break;
		rows.push(r);
	}
	const parts = [rows.filter((r) => r.t < midnight), rows.filter((r) => r.t >= midnight)];
	const text = W.TEXT[lang];
	return {
		hours: rows.map((r) => ({
			hour: T.local(tz, r.t).hour,
			temp: r.temp.p50,
			wet: r.precip ? r.precip.share : 0,
			expected: Boolean(r.precip) && r.precip.share >= EXPECT - W.EPS,
			snow: (r.code.snow || 0) >= 0.5 - W.EPS
		})),
		today: parts[0].length,
		sums: parts.map((p, i) => ({ p, name: W.NAMES[i ? "tomorrow" : "today"][lang].toLowerCase() }))
			.filter(({ p }) => p.length)
			.map(({ p, name }) => {
				const { mm, count } = sum(p);
				return { name, amount: mm ? `${mm} mm` : count ? "" : text.dry, count: count ? text.ofTen(count) : "" };
			})
	};
}

/** What the next hours ask for: the wettest hour and the coldest feeling. */
function ahead (row, feelsAt, hour0) {
	const out = { wet: 0, snow: 0, feels: null };
	for (let t = hour0; t < hour0 + AHEAD * HOUR; t += HOUR) {
		const { precip, code } = row(t);
		if (precip && precip.share > out.wet + W.EPS) Object.assign(out, { wet: precip.share, snow: code.snow });
		const feels = feelsAt(t);
		if (feels !== null && (out.feels === null || feels < out.feels)) out.feels = feels;
	}
	return out;
}

module.exports = { chart, ahead };
