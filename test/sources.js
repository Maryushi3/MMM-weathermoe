"use strict";
// Asks every real source and compares each with all the others, where a wrong unit or a shifted hour stands out.
// node test/sources.js "https://your.contact" LAT LON ZONE [LAT LON ZONE ...]

const { ask, GROUPS } = require("../lib/sources");
const { empty } = require("../lib/store");
const { nowHour, HOUR } = require("../lib/time");
const M = require("../lib/math");

const [contact, ...rest] = process.argv.slice(2);
if (!contact || !rest.length || rest.length % 3) {
	console.log("usage: node test/sources.js CONTACT LAT LON ZONE [LAT LON ZONE ...]");
	process.exit(1);
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const show = (x, digits, width) => (x === null || Number.isNaN(x) ? "-" : x.toFixed(digits)).padStart(width);

/** The source's own middle at an hour: the value, or the mean of the runs. */
function own (forecasts, name, t) {
	const v = forecasts.map((f) => M.at(f, name, t)).filter((x) => x !== null);
	return v.length ? mean(v) : null;
}

(async () => {
	for (let i = 0; i < rest.length; i += 3) {
		const [lat, lon, timezone] = [Number(rest[i]), Number(rest[i + 1]), rest[i + 2]];
		const now = Date.now() / 1000;
		const ctx = { lat, lon, timezone, now, userAgent: `MMM-weathermoe/1.0 (${contact})`, memory: empty(), log: console };
		const all = Object.assign({}, ...await Promise.all(GROUPS.map((g) => ask(g, ctx))));
		const hours = M.range(nowHour(now) + HOUR, nowHour(now) + 49 * HOUR);
		const good = Object.entries(all).filter(([, r]) => r.forecasts);
		const others = (id, name, t) => {
			const v = good.filter(([o]) => o !== id).map(([, r]) => own(r.forecasts, name, t)).filter((x) => x !== null).sort((a, b) => a - b);
			return v.length ? v[Math.floor(v.length / 2)] : null;
		};
		const othersMean = (id, name, t) => {
			const v = good.filter(([o]) => o !== id).map(([, r]) => own(r.forecasts, name, t)).filter((x) => x !== null);
			return v.length ? mean(v) : null;
		};
		const pairs = (id, f, name, lag, ref) => hours.map((t) => [own(f, name, t + lag * HOUR), ref(id, name, t)]).filter(([a, b]) => a !== null && b !== null);
		const diff = (id, f, name) => {
			const p = pairs(id, f, name, 0, others);
			return p.length ? mean(p.map(([a, b]) => a - b)) : null;
		};
		/** The shift that fits the others best. 0 is right. */
		const lag = (id, f, name, ref) => {
			let best = null;
			for (const l of [0, 1, -1, 2, -2, 3, -3]) {
				const p = pairs(id, f, name, l, ref);
				if (p.length < 12) return null;
				const [ma, mb] = [mean(p.map((x) => x[0])), mean(p.map((x) => x[1]))];
				const cov = mean(p.map(([a, b]) => (a - ma) * (b - mb)));
				const c = cov / Math.sqrt(mean(p.map(([a]) => (a - ma) ** 2)) * mean(p.map(([, b]) => (b - mb) ** 2)));
				if (Number.isFinite(c) && (!best || c > best.c + 1e-6)) best = { l, c };
			}
			return best && best.l;
		};
		console.log(`\n${lat}, ${lon}, ${timezone}: next 48 h, each source against the others`);
		console.log(`${"source".padEnd(30)}runs   °C diff  lag   km/h ratio  cloud diff  hPa diff   mm own  mm others  lag`);
		for (const [id, { forecasts: f }] of good) {
			const wind = pairs(id, f, "wind", 0, others);
			const rain = pairs(id, f, "precip", 0, othersMean);
			console.log(id.padEnd(30) + String(f.length).padStart(4)
				+ show(diff(id, f, "temp"), 1, 10) + show(lag(id, f, "temp", others), 0, 5)
				+ show(wind.length ? mean(wind.map((p) => p[0])) / mean(wind.map((p) => p[1])) : null, 2, 13)
				+ show(diff(id, f, "cloud"), 0, 12) + show(diff(id, f, "pressure"), 1, 10)
				+ show(rain.length ? rain.reduce((s, p) => s + p[0], 0) : null, 1, 9) + show(rain.length ? rain.reduce((s, p) => s + p[1], 0) : null, 1, 11)
				+ show(lag(id, f, "precip", othersMean), 0, 5));
		}
		// Services that repackage the same parent model must fit best at shift 0.
		for (const [a, b] of [["metno", "metno_nordic"], ["smhi", "metno_nordic"], ["fmi", "metno_nordic"], ["dmi_harmonie_arome_europe", "metno_nordic"], ["brightsky", "icon_seamless"], ["nws", "ncep_nbm_conus"], ["wttr", "ens:ecmwf_ifs025"]]) {
			if (!all[a].forecasts || !all[b] || !all[b].forecasts) continue;
			const miss = (name, l) => {
				const p = hours.map((t) => [own(all[a].forecasts, name, t + l * HOUR), own(all[b].forecasts, name, t)]).filter(([x, y]) => x !== null && y !== null);
				return p.length > 8 ? mean(p.map(([x, y]) => Math.abs(x - y))) : NaN;
			};
			const line = (name) => [-2, -1, 0, 1, 2].map((l) => show(miss(name, l), 2, 6)).join("");
			console.log(`shift -2..2 h, mean difference: ${a} / ${b}`.padEnd(75) + `  °C ${line("temp")}   mm ${line("precip")}`);
		}
		for (const [id, r] of Object.entries(all)) if (!r.forecasts) console.log(`${id.padEnd(30)}${r.uncovered ? "not covered here" : `FAILED ${r.error}`}`);
	}
})();
