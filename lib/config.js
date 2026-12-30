"use strict";
// Checks the module config once and turns it into what the rest needs.

const T = require("./time");
const { WIND } = require("./screen");
const { TEXT } = require("./words");

const VERSION = "1.0";

function language (own, mirror) {
	for (const l of [own, mirror]) {
		const short = String(l || "").toLowerCase().slice(0, 2);
		if (short === "en" || short === "pl") return short;
	}
	return "en";
}

const whole = (x, min, max, otherwise) => (Number.isFinite(Number(x)) && x !== null && x !== "" ? Math.min(max, Math.max(min, Math.round(Number(x)))) : otherwise);

/** { error } or { place, options }. */
function check (config, mirrorLanguage) {
	const lang = language(config.language, mirrorLanguage);
	const coordinate = (x, max) => (x === null || x === undefined || x === "" || !Number.isFinite(Number(x)) || Math.abs(Number(x)) > max ? null : Math.round(Number(x) * 1000) / 1000);
	const lat = coordinate(config.lat, 90);
	const lon = coordinate(config.lon, 180);
	const contact = String(config.contact || "").replace(/[^\x20-\x7e]/g, "").trim();
	if (!T.zonesWork()) return { error: TEXT[lang].zones };
	const missing = [];
	if (lat === null) missing.push("lat");
	if (lon === null) missing.push("lon");
	if (!T.validZone(config.timezone)) missing.push("timezone");
	if (!contact) missing.push("contact");
	if (missing.length) return { error: TEXT[lang].missing(missing.join(", ")) };
	return {
		place: { lat, lon, timezone: config.timezone, userAgent: `MMM-weathermoe/${VERSION} (${contact})` },
		options: {
			lang,
			moe: config.moe !== false,
			compact: Boolean(config.compact),
			chart: Boolean(config.showChart),
			name: String(config.name || ""),
			days: whole(config.days, 1, 6, 5),
			windUnit: Object.hasOwn(WIND, config.windUnit) ? config.windUnit : "kmh",
			showHours: Boolean(config.showHours),
			hours: whole(config.hours, 1, 12, 6),
			showWind: Boolean(config.showWind),
			showSun: Boolean(config.showSun)
		}
	};
}

module.exports = { check, VERSION };
