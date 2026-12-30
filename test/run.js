"use strict";
// Runs every test case of the guide with plain node: node test/run.js

const M = require("../lib/math");
const T = require("../lib/time");
const W = require("../lib/words");
const parse = require("../lib/parse");
const { ask } = require("../lib/sources");
const { moodOf } = require("../lib/moe");
const { guide, cases } = require("./cases-1.0.json");

const NAME = { wcode: "code" };

function build (list, t0) {
	return list.map((entry, i) => {
		const vars = {};
		for (const [key, v] of Object.entries(entry)) if (key !== "ensemble") vars[NAME[key] || key] = { t0, v };
		return { source: entry.ensemble || `m${i}`, kind: entry.ensemble ? "member" : "model", vars };
	});
}
const spanOf = (list) => Math.max(...list.flatMap((f) => Object.values(f).filter(Array.isArray).map((v) => v.length)));

const pick = (r, keys) => r && Object.fromEntries(keys.map((k) => [k, r[k]]));
const Q = ["p10", "p50", "p90", "conf"];
const dayOut = (d) => ({ hours: d.hours, high: pick(d.high, Q), low: pick(d.low, Q), rain: pick(d.rain, ["p10", "p50", "p90", "share", "conf"]), overall: d.overall });
const both = (fn) => ({ en: fn("en"), pl: fn("pl") });
const labels = (first, i) => `${String((first + i) % 24).padStart(2, "0")}:00`;

/** A forecast's values as { variable: { UTC seconds: value } } */
function points ({ vars }, hours = null) {
	const out = {};
	for (const [name, { t0, v }] of Object.entries(vars)) {
		const map = {};
		v.forEach((x, i) => {
			const t = t0 + i * T.HOUR;
			if (x !== null && (!hours || hours.has(t))) map[t] = x;
		});
		out[name === "code" ? "wcode" : name] = map;
	}
	return out;
}
const SERVICE = { "MET Norway": "metno", "wttr.in": "wttr", "DWD MOSMIX": "brightsky", SMHI: "smhi", FMI: "fmi", NWS: "nws" };

const RUN = {
	/** Through the module's own requests and parsers. Only the internet is made up. */
	async service ({ service, place, now, answers }) {
		const left = [...answers];
		const http = async () => {
			const a = left.shift();
			return new Response(typeof a === "string" ? a : JSON.stringify(a), { status: 200 });
		};
		const id = SERVICE[service];
		const result = (await ask(id, { lat: place.lat, lon: place.lon, timezone: place.tz, userAgent: "test", now, http, memory: {} }))[id];
		if (!result.forecasts || left.length) throw new Error(JSON.stringify({ ...result, answersLeft: left.length }));
		const today = T.local(place.tz, now).date;
		const [from, to] = [0, 7].map((n) => T.toUtc(place.tz, T.addDays(today, n)));
		return points(result.forecasts[0], new Set(M.range(Math.ceil(from / T.HOUR) * T.HOUR, to)));
	},
	raw ({ models, answer }) {
		return Object.fromEntries(parse.models(answer, models).map((f) => [f.source, points(f)]));
	},
	mood: (i) => moodOf(i),
	hour: (i) => M.hour(build(i.forecasts, 0), i.var, 0),
	codes: (i) => M.codes(build(i.forecasts, 0), 0),
	clones (i) {
		const all = build(i.forecasts, 0);
		return M.dropClones(all, M.range(0, spanOf(i.forecasts) * T.HOUR)).map((f) => all.indexOf(f));
	},
	days (i) {
		const hours = M.range(i.from, i.start + spanOf(i.forecasts) * T.HOUR);
		return M.days(build(i.forecasts, i.start), i.tz, hours).map((d) => ({ day: d.day, ...dayOut(d) }));
	},
	tonight: (i) => dayOut(M.tonight(build(i.forecasts, i.start), i.from, i.to)),
	icon: (i) => W.icon(i),
	verdict: (i) => W.verdict(i),
	rain_words (i) {
		const rows = i.wet.map((wet, n) => ({
			label: labels(i.first_hour, n), now: i.now && n === 0, wet, drizzle: i.drizzle[n], snow: i.snow[n], storm: i.storm[n], mm: i.mm[n]
		}));
		return both((lang) => W.rainWords(i.kind, rows, lang));
	},
	trend (i) {
		const last = i.temps.length - 1;
		const points = i.temps.map((temp, n) => ({ temp, label: n === last && (i.first_hour + n) % 24 === 0 ? "24:00" : labels(i.first_hour, n) }));
		return both((lang) => W.trendWords(points, lang));
	},
	lines (i) {
		const l = W.lines(T.local(i.tz, i.time).hour);
		const covers = { midnight: "now to 24:00", six: "now to 06:00", day: "all day" };
		return { ...both((lang) => l.map((x) => W.NAMES[x.name][lang])), covers: l.map((x) => covers[x.until]) };
	},
	clash: (i) => i.pairs.map(([sky, rain]) => W.rainWordsAdd(sky, rain)),
	sun: (i) => T.sun(i.time, i.lat, i.lon)
};

/** Everything in `want` must be there. Numbers may differ by 0.01. */
function differ (got, want, where = "") {
	if (typeof want === "number" && typeof got === "number") return Math.abs(got - want) <= 0.01 ? null : `${where}: ${got}, expected ${want}`;
	if (want === null || typeof want !== "object") return got === want ? null : `${where}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`;
	if (got === null || typeof got !== "object") return `${where}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`;
	const strict = Array.isArray(want) || !Object.keys(want).length || Object.keys(want).every((k) => (/^\d+$/).test(k));
	if (strict && Object.keys(got).length !== Object.keys(want).length) return `${where}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`;
	for (const k of Object.keys(want)) {
		const d = differ(got[k], want[k], `${where}.${k}`);
		if (d) return d;
	}
	return null;
}

(async () => {
	let failed = 0;
	let passed = 0;
	let skipped = 0;
	if (!T.zonesWork()) {
		console.log("FAIL Intl ignores time zones here");
		failed++;
	}
	for (const c of cases) {
		if (c.in.skill) {
			console.log(`skip ${c.id}`);
			skipped++;
			continue;
		}
		let problem;
		try {
			problem = RUN[c.test] ? differ(await RUN[c.test](c.in), c.out) : `unknown test ${c.test}`;
		} catch (e) {
			problem = e.stack;
		}
		if (problem) {
			failed++;
			console.log(`FAIL ${c.test}: ${c.id}\n     ${problem}`);
		} else passed++;
	}
	console.log(`${guide}: ${passed} passed, ${failed} failed, ${skipped} skipped (Full level)`);
	process.exitCode = failed ? 1 : 0;
})();
