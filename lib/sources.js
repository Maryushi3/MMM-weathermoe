"use strict";
// Asks the sources politely (guide, sections 3.1 to 3.4). Returns forecasts, remembers nothing itself:
// everything worth keeping goes into the `memory` object that store.js saves.

const parse = require("./parse");
const { HOUR } = require("./time");

const TRY_MS = 12000;
const MINUTE = 60;

const WORLD = true;
const MODELS = [
	["ecmwf_ifs025", WORLD],
	["ecmwf_aifs025_single", WORLD],
	["gfs_seamless", WORLD],
	["icon_seamless", WORLD],
	["gem_seamless", WORLD],
	["meteofrance_seamless", WORLD],
	["ukmo_seamless", WORLD],
	["jma_seamless", WORLD],
	["knmi_harmonie_arome_europe", false],
	["dmi_harmonie_arome_europe", false],
	["metno_nordic", false],
	["cma_grapes_global", WORLD],
	["meteoswiss_icon_ch2", false],
	["italia_meteo_arpae_icon_2i", false],
	["ncep_nbm_conus", false]
];
const ENSEMBLES = ["ecmwf_ifs025", "ecmwf_aifs025", "gfs025", "icon_seamless", "gem_global_ensemble", "ukmo_global_ensemble_20km"];

const HOURLY = Object.keys(parse.OM_VARS).join(",");
const OM_COMMON = "timezone=GMT&timeformat=unixtime&past_days=1&forecast_days=8&wind_speed_unit=kmh";

class HttpError extends Error {
	constructor (code, body) {
		super(`HTTP ${code}`);
		this.code = code;
		this.body = body;
	}
}

const wait = (ms, signal) => new Promise((resolve, reject) => {
	const timer = setTimeout(resolve, ms);
	if (signal) {
		signal.addEventListener("abort", () => {
			clearTimeout(timer);
			reject(new Error("gave up waiting"));
		}, { once: true });
	}
});

/** At most `max` jobs at a time. */
function limiter (max) {
	let running = 0;
	const queue = [];
	const next = () => {
		if (running >= max || !queue.length) return;
		running++;
		const { job, resolve, reject } = queue.shift();
		job().then(resolve, reject).finally(() => {
			running--;
			next();
		});
	};
	return (job) => new Promise((resolve, reject) => {
		queue.push({ job, resolve, reject });
		next();
	});
}
// One for the whole process: several places share it.
const openMeteo = limiter(3);

/**
 * One GET with the retries of 3.4. Dropped connection or timeout: one more try.
 * 429 or 5xx: two more, after 1.5 s and 3 s. Other errors: none.
 */
async function get (url, { userAgent, signal, http = fetch, pauses = [1500, 3000] }) {
	let drops = 0;
	let busy = 0;
	for (;;) {
		if (signal && signal.aborted) throw new Error("gave up waiting");
		try {
			const limits = [AbortSignal.timeout(TRY_MS)];
			if (signal) limits.push(signal);
			const res = await http(url, { headers: { "User-Agent": userAgent }, signal: AbortSignal.any(limits) });
			const body = await res.text();
			if (res.ok) return { body, expires: res.headers.get("expires") };
			throw new HttpError(res.status, body);
		} catch (e) {
			if (e instanceof HttpError) {
				if ((e.code !== 429 && e.code < 500) || busy >= pauses.length) throw e;
				await wait(pauses[busy++], signal);
			} else if ((signal && signal.aborted) || drops++ >= 1) throw e;
		}
	}
}

function json (text) {
	try {
		return JSON.parse(text);
	} catch {
		throw new parse.FormatError("not JSON");
	}
}

const isDead = (memory, id, now) => memory.dead[id] > now;
const NO_DATA = "No data is available for this location";

/** The reason of an Open-Meteo 400. */
function reason (e) {
	if (!(e instanceof HttpError) || e.code !== 400) return null;
	try {
		return String(JSON.parse(e.body).reason || "");
	} catch {
		return "";
	}
}

function omModelUrl (ctx, ids) {
	return `https://api.open-meteo.com/v1/forecast?latitude=${ctx.lat}&longitude=${ctx.lon}&${OM_COMMON}&hourly=${HOURLY}&daily=sunrise,sunset&models=${ids.join(",")}`;
}

/** 3.1, with the way around retired ids. One result per model. */
async function askModels (ctx) {
	const { memory, now, log } = ctx;
	const out = {};
	let ids = MODELS.map(([id]) => id);
	for (const id of ids) if (isDead(memory, `model:${id}`, now)) out[id] = { error: "retired id" };
	ids = ids.filter((id) => !out[id]);

	const use = (body, asked) => {
		const answer = json(body);
		for (const f of parse.models(answer, asked)) out[f.source] = f.vars.temp ? { forecasts: [f] } : { uncovered: true };
		const sun = parse.sunTimes(answer, asked);
		if (sun.rise.length || sun.set.length) memory.sun = sun;
	};
	const one = (asked) => openMeteo(() => get(omModelUrl(ctx, asked), ctx));

	while (ids.length) {
		try {
			use((await one(ids)).body, ids);
			return out;
		} catch (e) {
			const why = reason(e);
			if (why === null) {
				for (const id of ids) out[id] = { error: e.message };
				return out;
			}
			if (why.includes(NO_DATA)) {
				for (const id of ids) out[id] = { uncovered: true };
				return out;
			}
			const words = new Set(why.split(/[^A-Za-z0-9_]+/));
			const named = ids.filter((id) => words.has(id));
			if (named.length !== 1) break;
			log.warn(`Open-Meteo does not know the model ${named[0]} any more, trying again tomorrow`);
			memory.dead[`model:${named[0]}`] = now + 24 * HOUR;
			out[named[0]] = { error: "retired id" };
			ids = ids.filter((id) => id !== named[0]);
		}
	}
	// No single culprit named: ask one by one, the limiter keeps it to 3 at a time.
	await Promise.all(ids.map(async (id) => {
		try {
			use((await one([id])).body, [id]);
		} catch (e) {
			out[id] = (reason(e) || "").includes(NO_DATA) ? { uncovered: true } : { error: e.message };
		}
	}));
	return out;
}

async function askEnsemble (ctx, id) {
	const key = `ens:${id}`;
	if (isDead(ctx.memory, key, ctx.now)) throw new Error("retired id");
	const url = `https://ensemble-api.open-meteo.com/v1/ensemble?latitude=${ctx.lat}&longitude=${ctx.lon}&${OM_COMMON}&hourly=${HOURLY}&models=${id}`;
	try {
		const { body } = await openMeteo(() => get(url, ctx));
		return { forecasts: parse.ensemble(json(body), key) };
	} catch (e) {
		const why = reason(e);
		if (why && why.includes(NO_DATA)) throw new parse.NotCovered(NO_DATA);
		if (why && why.includes("invalid String value")) ctx.memory.dead[key] = ctx.now + 24 * HOUR;
		throw e;
	}
}

const day = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);

/** 404 is how SMHI, Bright Sky and NWS say "not here". */
async function coveredOnly (job) {
	try {
		return await job;
	} catch (e) {
		if (e instanceof HttpError && e.code === 404) throw new parse.NotCovered("not covered");
		throw e;
	}
}

const SERVICES = {
	async metno (ctx) {
		const { body, expires } = await get(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${ctx.lat}&lon=${ctx.lon}`, ctx);
		const until = Date.parse(expires) / 1000;
		// Never ask again before Expires. The limit only guards against a nonsense date.
		return { forecasts: parse.metno(json(body)), notBefore: Number.isFinite(until) ? Math.min(until, ctx.now + 6 * HOUR) : 0 };
	},
	async wttr (ctx) {
		const { body } = await get(`https://wttr.in/${ctx.lat},${ctx.lon}?format=j1`, ctx);
		return { forecasts: parse.wttr(json(body), ctx.timezone) };
	},
	async brightsky (ctx) {
		const dates = `date=${day(ctx.now - 24 * HOUR)}&last_date=${day(ctx.now + 8 * 24 * HOUR)}`;
		const { body } = await coveredOnly(get(`https://api.brightsky.dev/weather?lat=${ctx.lat}&lon=${ctx.lon}&max_dist=40000&${dates}&tz=Etc/UTC`, ctx));
		return { forecasts: parse.brightsky(json(body)) };
	},
	async smhi (ctx) {
		const { body } = await coveredOnly(get(`https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/lon/${ctx.lon}/lat/${ctx.lat}/data.json`, ctx));
		return { forecasts: parse.smhi(json(body)) };
	},
	async fmi (ctx) {
		const url = `https://opendata.fmi.fi/wfs?service=WFS&version=2.0.0&request=getFeature&storedquery_id=fmi::forecast::harmonie::surface::point::simple&timestep=60&latlon=${ctx.lat},${ctx.lon}&parameters=Temperature,FeelsLike,WindSpeedMS,TotalCloudCover,Precipitation1h,Pressure`;
		try {
			return { forecasts: parse.fmi((await get(url, ctx)).body) };
		} catch (e) {
			// Outside its area FMI answers 400 with an ExceptionReport.
			if (e instanceof HttpError && e.code < 500 && e.body.includes("ExceptionReport")) throw new parse.NotCovered("not covered");
			throw e;
		}
	},
	async nws (ctx) {
		const point = json((await coveredOnly(get(`https://api.weather.gov/points/${ctx.lat},${ctx.lon}`, ctx))).body);
		const url = point.properties && point.properties.forecastGridData;
		if (typeof url !== "string" || !url.startsWith("https://api.weather.gov/")) throw new parse.FormatError("no forecastGridData");
		return { forecasts: parse.nws(json((await get(url, ctx)).body)) };
	}
};

// Where some services work (guide, 3.3): south, north, west, east. Outside they are not asked and not missed.
const AREA = { smhi: [50, 75, -18, 54], fmi: [51, 75, -9, 45], nws: [15, 72, -180, -60] };
function serves (group, lat, lon) {
	const a = AREA[group];
	return !a || (lat >= a[0] && lat <= a[1] && lon >= a[2] && lon <= a[3]);
}

// A "group" is what one request answers. Fetch order matters for the clone filter.
const GROUPS = ["models", ...Object.keys(SERVICES), ...ENSEMBLES.map((id) => `ens:${id}`)];
const EXPERTS = [
	...MODELS.map(([id, world]) => ({ id, group: "models", world })),
	// A service that fails counts as "could have answered" until it has said that it does not cover the place.
	...Object.keys(SERVICES).map((id) => ({ id, group: id, world: true })),
	...ENSEMBLES.map((id) => ({ id: `ens:${id}`, group: `ens:${id}`, world: true }))
];
/** Ensembles get new runs every 6 to 12 hours, so 2 hours lose nothing and save most of the quota. */
const interval = (group) => (group.startsWith("ens:") ? 120 * MINUTE : 30 * MINUTE);

/** One group. Always resolves, to { expertId: { forecasts } | { uncovered } | { error } }. */
async function ask (group, ctx) {
	if (group === "models") {
		try {
			return await askModels(ctx);
		} catch (e) {
			return Object.fromEntries(MODELS.map(([id]) => [id, { error: e.message }]));
		}
	}
	try {
		return { [group]: await (SERVICES[group] ? SERVICES[group](ctx) : askEnsemble(ctx, group.slice(4))) };
	} catch (e) {
		if (e instanceof parse.NotCovered) return { [group]: { uncovered: true } };
		const cause = e.cause && e.cause.code ? ` (${e.cause.code})` : "";
		return { [group]: { error: `${e instanceof parse.FormatError ? "the format changed: " : ""}${e.message}${cause}` } };
	}
}

module.exports = { MODELS, EXPERTS, GROUPS, serves, interval, ask, get, limiter, HttpError };
