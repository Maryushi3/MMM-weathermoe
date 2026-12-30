"use strict";
// Made-up weather in the shape of every real source, for tests and screenshots.

const { MODELS } = require("../lib/sources");
const { local, addDays, toUtc } = require("../lib/time");

const HOUR = 3600;
const iso = (t) => new Date(t * 1000).toISOString().replace(".000", "");
const reply = (status, body, headers = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });

/**
 * weather(t) -> { temp, feels, mm (falls from t to t + 1 h), wind, cloud, pressure, code (of that hour) }
 * spread: how far apart the sources are. tweak(source, t, w) may change what one source says.
 */
function fake ({ weather, clock, timezone, spread = 0.4, tweak = (s, t, w) => w, down = () => false, seen = [] }) {
	let running = 0;
	const stats = { most: 0, seen };
	const order = [];
	const say = (source, t) => {
		if (!order.includes(source)) order.push(source);
		const i = order.indexOf(source);
		const shift = ((i * 7) % 15 - 7) * spread;
		const w = weather(t);
		return tweak(source, t, { ...w, temp: w.temp + shift, feels: w.feels + shift }, i);
	};
	const omColumns = (hourly, source, suffix) => {
		const put = (name, f) => {
			hourly[name + suffix] = hourly.time.map(f);
		};
		put("temperature_2m", (t) => say(source, t).temp);
		put("apparent_temperature", (t) => say(source, t).feels);
		put("wind_speed_10m", (t) => say(source, t).wind);
		put("cloud_cover", (t) => say(source, t).cloud);
		put("pressure_msl", (t) => say(source, t).pressure);
		put("precipitation", (t) => say(source, t - HOUR).mm);
		put("weather_code", (t) => say(source, t - HOUR).code);
	};

	const answer = (url) => {
		const u = new URL(url);
		const q = u.searchParams;
		const now = Math.floor(clock() / HOUR) * HOUR;
		const start = Math.floor(now / 86400) * 86400 - 86400;
		const hours = Array.from({ length: 216 }, (x, i) => start + i * HOUR);
		const ahead = hours.filter((t) => t >= now);
		switch (u.hostname) {
			case "api.open-meteo.com": {
				const asked = q.get("models").split(",");
				const hourly = { time: hours };
				const daily = { time: [] };
				for (const id of asked) {
					if (!MODELS.find(([m]) => m === id)[1]) continue;
					omColumns(hourly, id, asked.length === 1 ? "" : `_${id}`);
				}
				for (let i = 0; i < 9; i++) daily.time.push(start + i * 86400);
				const suffix = asked.length === 1 ? "" : `_${asked[0]}`;
				daily[`sunrise${suffix}`] = daily.time.map((t) => t + 7.25 * HOUR);
				daily[`sunset${suffix}`] = daily.time.map((t) => t + 14.75 * HOUR);
				return reply(200, { hourly, daily });
			}
			case "ensemble-api.open-meteo.com": {
				const hourly = { time: hours };
				const id = `ens:${q.get("models")}`;
				omColumns(hourly, `${id}#0`, "");
				for (let i = 1; i <= 4; i++) omColumns(hourly, `${id}#${i}`, `_member0${i}`);
				return reply(200, { hourly });
			}
			case "api.met.no":
				return reply(200, {
					properties: {
						timeseries: ahead.filter((t, i) => i < 48 || t % (6 * HOUR) === 0).map((t) => {
							const w = say("metno", t);
							const data = { instant: { details: { air_temperature: w.temp, wind_speed: w.wind / 3.6, cloud_area_fraction: w.cloud, air_pressure_at_sea_level: w.pressure } } };
							if (t < ahead[48]) data.next_1_hours = { details: { precipitation_amount: w.mm } };
							let six = 0;
							for (let i = 0; i < 6; i++) six += say("metno", t + i * HOUR).mm;
							data.next_6_hours = { details: { precipitation_amount: six } };
							return { time: iso(t), data };
						})
					}
				}, { Expires: new Date((clock() + 1900) * 1000).toUTCString() });
			case "wttr.in": {
				const today = local(timezone, now).date;
				return reply(200, {
					weather: [0, 1, 2].map((n) => ({
						date: addDays(today, n),
						hourly: [0, 3, 6, 9, 12, 15, 18, 21].map((h) => {
							const t = toUtc(timezone, addDays(today, n), h);
							const w = say("wttr", t);
							const mm = [0, 1, 2].reduce((s, i) => s + say("wttr", t + i * HOUR).mm, 0) / 3; // mm per hour
							return { time: String(h * 100), tempC: String(w.temp), FeelsLikeC: String(w.feels), windspeedKmph: String(w.wind), cloudcover: String(w.cloud), pressure: String(w.pressure), precipMM: String(mm) };
						})
					}))
				});
			}
			case "api.brightsky.dev":
				return reply(200, {
					sources: [{ id: 1, observation_type: "current" }, { id: 2, observation_type: "forecast" }],
					weather: hours.map((t) => {
						const w = say("brightsky", t);
						const old = t < now;
						return { timestamp: iso(t), source_id: old ? 1 : 2, temperature: old ? 99 : w.temp, precipitation: say("brightsky", t - HOUR).mm, wind_speed: w.wind, cloud_cover: w.cloud, pressure_msl: w.pressure };
					})
				});
			case "opendata-download-metfcst.smhi.se": {
				const times = ahead.slice(1).filter((t, i) => i < 60 || t % (3 * HOUR) === 0);
				let before = now;
				return reply(200, {
					timeSeries: times.map((t) => {
						const w = say("smhi", t);
						let total = 0;
						for (let x = before; x < t; x += HOUR) total += say("smhi", x).mm;
						const row = {
							time: iso(t), intervalParametersStartTime: iso(before),
							data: { air_temperature: w.temp, wind_speed: w.wind / 3.6, cloud_area_fraction: w.cloud / 12.5, air_pressure_at_mean_sea_level: w.pressure, precipitation_amount_mean: total }
						};
						before = t;
						return row;
					})
				});
			}
			case "opendata.fmi.fi": {
				const one = (t, name, value) => `<wfs:member><BsWfs:BsWfsElement gml:id="x"><BsWfs:Time>${iso(t)}</BsWfs:Time><BsWfs:ParameterName>${name}</BsWfs:ParameterName><BsWfs:ParameterValue>${value}</BsWfs:ParameterValue></BsWfs:BsWfsElement></wfs:member>`;
				return reply(200, `<wfs:FeatureCollection>${ahead.slice(1, 51).map((t) => {
					const w = say("fmi", t);
					return one(t, "Temperature", w.temp) + one(t, "FeelsLike", w.feels) + one(t, "WindSpeedMS", w.wind / 3.6) + one(t, "TotalCloudCover", w.cloud)
						+ one(t, "Precipitation1h", say("fmi", t - HOUR).mm) + one(t, "Pressure", w.pressure);
				}).join("")}</wfs:FeatureCollection>`);
			}
			case "api.weather.gov": {
				if (u.pathname.startsWith("/points")) return reply(200, { properties: { forecastGridData: "https://api.weather.gov/gridpoints/XX/1,1" } });
				const each = (f, h = 1) => ({ values: ahead.filter((t) => t % (h * HOUR) === 0).map((t) => ({ validTime: `${iso(t).replace("Z", "+00:00")}/PT${h}H`, value: f(t) })) });
				return reply(200, {
					properties: {
						temperature: each((t) => say("nws", t).temp),
						apparentTemperature: each((t) => say("nws", t).feels),
						windSpeed: each((t) => say("nws", t).wind),
						skyCover: each((t) => say("nws", t).cloud),
						quantitativePrecipitation: each((t) => [0, 1].reduce((s, i) => s + say("nws", t + i * HOUR).mm, 0), 2)
					}
				});
			}
			default:
				throw new Error(`unexpected address ${u.hostname}`);
		}
	};

	const http = async (url, { headers }) => {
		const om = url.includes("open-meteo.com");
		seen.push({ url, userAgent: headers["User-Agent"] });
		if (om) stats.most = Math.max(stats.most, ++running);
		try {
			await new Promise((r) => setTimeout(r, 2));
			const problem = down(url);
			if (problem === true) throw new TypeError("fetch failed");
			if (problem) return problem;
			return answer(url);
		} finally {
			if (om) running--;
		}
	};
	return { http, stats };
}

module.exports = { fake, reply, HOUR };
