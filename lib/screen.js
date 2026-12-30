"use strict";
// Series in, finished numbers and words out (guide, sections 6 and 7). The front end only draws this.

const T = require("./time");
const M = require("./math");
const W = require("./words");
const { decorate } = require("./moe");
const { chart, ahead } = require("./chart");

const { HOUR } = T;
const OLD = 3 * HOUR;
const TOO_OLD = 24 * HOUR;

const WIND = { kmh: ["km/h", 1], ms: ["m/s", 1 / 3.6], mph: ["mph", 1 / 1.609344], kn: ["kn", 1 / 1.852] };

const shape = (conf, lang) => ({ level: M.level(conf), words: W.CONFIDENCE[M.level(conf)][lang] });
const file = (emoji) => W.ICON_FILE[emoji];

/** The heavy part: everything that does not depend on language and options. */
function calculate (snapshot, { timezone, lat, lon }, now) {
	const hour0 = T.nowHour(now);
	const today = T.local(timezone, hour0).date;
	const midnight = (n) => T.toUtc(timezone, T.addDays(today, n));
	// In half-hour zones midnight falls between two UTC hours, the day starts with the next one.
	const wholeDay = (from, to = from + 1) => M.range(Math.ceil(midnight(from) / HOUR) * HOUR, midnight(to));
	const windowHours = wholeDay(0, 7);
	const kept = M.dropClones(snapshot.forecasts, windowHours);
	const keptModels = new Set(kept.map((f) => f.source));
	const answered = snapshot.answered.filter((id) => keptModels.has(id)).length;

	const rows = new Map();
	const row = (t) => {
		if (!rows.has(t)) {
			const temp = M.hour(kept, "temp", t);
			const precip = M.hour(kept, "precip", t);
			const cloud = M.hour(kept, "cloud", t);
			const code = M.codes(kept, t);
			const icon = W.icon({
				cloud: cloud && cloud.p50, wet: precip ? precip.share : 0, ...code, temp: temp && temp.p50, day: T.sun(t, lat, lon).up
			});
			rows.set(t, { t, temp, precip, code, icon });
		}
		return rows.get(t);
	};

	/** A day or a part of one, with its icon. */
	const period = (readings, sums = readings, day = () => true) => {
		const b = M.bucket(kept, readings, sums);
		const shares = sums.map((t) => row(t).code);
		const snows = shares.map((s) => s.snow).filter((s) => s !== null);
		b.icon = W.icon({
			cloud: b.cloud && b.cloud.p50,
			wet: b.rain ? b.rain.share : 0,
			drizzle: Math.max(0, ...shares.map((s) => s.drizzle)),
			snow: snows.length ? Math.max(...snows) : null,
			storm: Math.max(0, ...shares.map((s) => s.storm)),
			temp: b.high && b.high.p50,
			day: day()
		});
		b.sums = sums;
		return b;
	};

	const l = T.local(timezone, now);
	const lines = [];
	for (const { name, until } of W.lines(l.hour)) {
		if (until === "day") {
			const p = period(wholeDay(1));
			if (p.hours >= 20 && p.high) lines.push({ name, whole: true, p });
			continue;
		}
		let stop = midnight(1);
		if (until === "six") stop = T.toUtc(timezone, l.hour < 4 ? today : T.addDays(today, 1), 6);
		const hours = M.range(hour0, stop);
		const p = until === "six" ? period(M.range(hour0, stop + 1), hours, () => false) : period(hours);
		if (!p.high || (name !== "tonight" && p.hours < 3)) continue;
		// The reading at the end belongs to the temperature line: 24:00, or 06:00 for tonight.
		const points = M.range(hour0, stop + 1).filter((t) => row(t).temp).map((t) => ({ temp: row(t).temp.p50, t, end: t === stop && until === "midnight" }));
		if (points.length) lines.push({ name, whole: false, p, points });
	}

	const days = [];
	for (let n = 1; n <= 6; n++) {
		const p = period(wholeDay(n));
		if (p.hours >= 20 && p.high && p.low) days.push({ date: T.addDays(today, n), p });
	}

	const next24 = M.bucket(kept, M.range(hour0, hour0 + 24 * HOUR));
	const feelsAt = (t) => {
		const f = M.hour(kept, "feels", t);
		return f && f.p50;
	};
	return { hour0, row, lines, days, next24, ahead: ahead(row, feelsAt, hour0), feels: M.hour(kept, "feels", hour0), wind: M.hour(kept, "wind", hour0), answered, couldHave: answered + snapshot.silent.length };
}

function rainLine (line, calc, tz, lang) {
	const rows = line.p.sums.map((t) => calc.row(t)).filter((r) => r.precip).map((r) => ({
		label: T.clock(tz, r.t), now: r.t === calc.hour0,
		wet: r.precip.share, mm: r.precip.p50, drizzle: r.code.drizzle, snow: r.code.snow, storm: r.code.storm
	}));
	return rows.length ? W.rainWords(line.p.icon.kind, rows, lang) : "";
}

function tempLine (line, calc, tz, lang) {
	if (!line.whole) return W.trendWords(line.points.map((p) => ({ temp: p.temp, label: p.end ? "24:00" : T.clock(tz, p.t) })), lang);
	let warm = null;
	for (const t of line.p.sums) {
		const { temp } = calc.row(t);
		if (temp && (!warm || temp.p50 > warm.p50)) warm = { t, p50: temp.p50 };
	}
	return W.wholeDayWords(line.p.low.p50, line.p.high.p50, T.clock(tz, warm.t), lang);
}

/** Compact: leaves out what the screen says elsewhere, and what a small one can do without: the temperature now, tomorrow's warmest hour, the count of forecasts. */
function shorten ({ whole }, { name, temp, rain }) {
	const parts = temp.split(", ");
	return { name, temp: whole ? parts[0] : parts.slice(parts.length > 1 ? 1 : 0).join(", "), rain: rain.replace(/ \([^)]*\)/, "") };
}

function weekday (date, lang, tz) {
	const at = date.includes("T") ? new Date(date) : new Date(`${date}T12:00:00Z`);
	return new Intl.DateTimeFormat(lang, { weekday: "short", timeZone: tz || "UTC" }).format(at).replace(/\.$/, "");
}

function sunLine (sun, now, tz, lang) {
	const text = W.TEXT[lang];
	const next = (list) => list.find((t) => t > now);
	return [["sunrise", next(sun.rise)], ["sunset", next(sun.set)]]
		.filter(([, t]) => t !== undefined)
		.sort((a, b) => a[1] - b[1])
		.map(([name, t]) => ({
			name,
			time: `${t - now >= 24 * HOUR ? `${weekday(new Date(t * 1000).toISOString(), lang, tz)} ` : ""}${T.clock(tz, t)}`
		}))
		.map(({ name, time }) => ({ icon: name, text: text[name](time) }));
}

/** The finished screen for one module instance. */
function screen (snapshot, place, options, now, calc = null) {
	const { lang } = options;
	const text = W.TEXT[lang];
	const base = { title: options.name || text.weather, timezone: place.timezone, lang };
	const age = snapshot.at ? Math.max(0, now - snapshot.at) : null;
	if (age === null) return { ...base, state: "message", message: snapshot.tried ? text.noData : text.waiting };
	if (age >= TOO_OLD) return { ...base, state: "message", message: text.noData };

	const c = calc || calculate(snapshot, place, now);
	const { temp, icon } = c.row(c.hour0);
	if (!temp) return { ...base, state: "message", message: text.noData };

	const out = {
		...base,
		state: "ok",
		age: age >= OLD ? text.old(Math.floor(age / HOUR)) : "",
		now: {
			icon: file(icon.icon),
			temp: W.deg(temp.p50),
			sky: icon[lang],
			feels: c.feels ? text.feels(W.round(c.feels.p50)) : "",
			period: text.day,
			conf: shape(c.next24.overall, lang)
		},
		lines: c.lines.map((l) => ({ name: W.NAMES[l.name][lang], temp: tempLine(l, c, place.timezone, lang), rain: rainLine(l, c, place.timezone, lang) }))
			.map((line, i) => (options.compact ? shorten(c.lines[i], line) : line)),
		days: c.days.slice(0, options.days).map(({ date, p }) => ({
			name: weekday(date, lang), icon: file(p.icon.icon), low: W.deg(p.low.p50), high: W.deg(p.high.p50), level: M.level(p.overall)
		})),
		warning: c.answered < 5 && c.answered < c.couldHave ? text.experts(c.answered, c.couldHave) : ""
	};
	if (options.chart) out.chart = chart(c.row, c.hour0, place.timezone, lang);
	if (options.showWind && c.wind && c.next24.wind) {
		const [unit, factor] = WIND[options.windUnit];
		const speeds = [W.round(c.wind.p50 * factor), W.round(c.next24.wind.p50 * factor), unit];
		out.wind = { icon: "wind", text: text.wind(...speeds), short: text.windShort(...speeds) };
	}
	if (options.showSun) out.sun = sunLine(snapshot.sun, now, place.timezone, lang);
	if (options.showHours) {
		out.hours = M.range(c.hour0 + HOUR, c.hour0 + (options.hours + 1) * HOUR).map((t) => c.row(t)).filter((r) => r.temp).map((r) => {
			const wet = r.precip ? r.precip.share : 0;
			const snowy = r.code.snow !== null && r.code.snow >= 0.25 - W.EPS;
			let rain = "";
			if (wet >= 0.1 - W.EPS) rain = text.count(W.round(10 * wet + W.EPS), snowy);
			else if (r.code.drizzle >= 0.1 - W.EPS) rain = text.drizzle;
			return { time: T.clock(place.timezone, r.t), icon: file(r.icon.icon), temp: W.deg(r.temp.p50), level: M.level(r.temp.conf), rain };
		});
	}
	if (options.moe) {
		let wet24 = 0;
		let snow24 = 0;
		for (const { precip, code } of M.range(c.hour0, c.hour0 + 24 * HOUR).map(c.row)) {
			if (!precip || precip.share <= wet24 + W.EPS) continue;
			wet24 = precip.share;
			snow24 = code.snow;
		}
		const sky = { kind: icon.kind, night: !T.sun(c.hour0, place.lat, place.lon).up, feels: c.feels && c.feels.p50, wet24, snow24, ahead: options.chart ? c.ahead : null };
		decorate(out, sky, T.local(place.timezone, now).hour, `${snapshot.dice}|${options.name}`);
	}
	return out;
}

module.exports = { calculate, screen, WIND };
